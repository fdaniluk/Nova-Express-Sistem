// Avisos al celular (14/12/2026): quién recibe qué aviso de pickups. Corre sobre una base
// NUEVA en una carpeta temporal (nunca la real) y sin mandar nada de verdad.
const fs = require('fs'); const os = require('os'); const path = require('path');
const crypto = require('crypto');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-push-'));
process.env.DB_PATH = path.join(tmp, 'nova.db');
process.env.NOVA_PUSH_NO_ENV = '1';
delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
const assert = require('assert');
const webpush = require('web-push');
const { initDb, getDb } = require('../src/db');
const push = require('../src/services/push.service');

(async () => {
  await initDb();
  const db = getDb();
  const crear = async (usuario, extra = {}) => {
    const r = await db.prepare('INSERT INTO usuarios (usuario, password_hash, rol, chofer, aviso_pickups_nuevos) VALUES (?, ?, ?, ?, ?)')
      .run(usuario, 'x', 'empleado', extra.chofer || null, extra.aviso || 0);
    return Number(r.lastInsertRowid);
  };
  const ricardo = await crear('ricardo_t', { aviso: 1 });
  const juanqui = await crear('juanqui_t', { chofer: 'Juanqui' });
  const marcelo = await crear('marcelo_t', { chofer: 'Marcelo' });
  const oficina = await crear('oficina_t');

  // Celulares: una suscripción con claves reales (para probar el cifrado) por usuario.
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const keys = { p256dh: ecdh.getPublicKey('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
  for (const [id, n] of [[ricardo, 'r'], [juanqui, 'j'], [marcelo, 'm'], [oficina, 'o']]) {
    await push.guardarSuscripcion(id, { endpoint: `https://push.example.com/${n}`, keys }, 'Android');
  }
  await assert.rejects(push.guardarSuscripcion(juanqui, { endpoint: 'http://x', keys }), /inválida/);
  // El mismo celular con otro usuario: pasa al nuevo, no se duplica.
  await push.guardarSuscripcion(oficina, { endpoint: 'https://push.example.com/o', keys }, 'iPhone');
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM push_suscripciones').get()).n, 4);

  // La clave pública se genera sola y el cifrado real funciona con ella.
  const clave = push.clavePublica();
  assert.ok(clave && clave.length > 60);
  const det = webpush.generateRequestDetails({ endpoint: 'https://push.example.com/j', keys }, 'hola');
  assert.equal(det.method, 'POST'); assert.ok(det.headers.Authorization.startsWith('vapid '));

  // Enviador falso: anota a quién le llega.
  let enviados = [];
  push._setEnviador(async (sub, payload) => { enviados.push({ ep: sub.endpoint.slice(-1), ...JSON.parse(payload) }); });
  const a = (lista) => lista.map((x) => `${x.ep}:${x.titulo}`).sort();

  const base = { id: 7, cliente_nombre: 'ACME', direccion: 'Corrientes 1234', fecha: '2026-12-15',
    hora_inicio: '10:00', hora_fin: '13:00', tipo_recoleccion: 'normal', recolector: null,
    confirmado_ricardo: null, visto_juanqui_at: null, confirmado_juanqui: null, llevar_plata: 1 };

  // 1) Pickup nuevo (lo carga la oficina o el bot) → solo Ricardo.
  await push.avisosDePickup(null, base, oficina);
  assert.deepEqual(a(enviados), ['r:Pickup nuevo para confirmar']);
  assert.match(enviados[0].cuerpo, /ACME · Corrientes 1234/);
  assert.match(enviados[0].cuerpo, /10:00 a 13:00 h/);
  assert.match(enviados[0].cuerpo, /Llevar plata/);
  assert.equal(enviados[0].url, '/pages/pickups.html?pickup=7');
  // ...y si lo cargó Ricardo, no se avisa a sí mismo.
  enviados = []; await push.avisosDePickup(null, base, ricardo); assert.deepEqual(enviados, []);

  // 2) Ricardo confirma y asigna a Juanqui → aviso a Juanqui, que marca visto al tocarlo.
  const asignado = { ...base, recolector: 'Juanqui', confirmado_ricardo: '2026-12-14 10:00:00' };
  enviados = []; await push.avisosDePickup(base, asignado, ricardo);
  assert.deepEqual(a(enviados), ['j:Tenés un pickup nuevo']);
  assert.equal(enviados[0].marcarVisto, true);

  // 3) Cambian el horario → "Cambió un pickup tuyo" a Juanqui. Un cambio que no le importa, nada.
  enviados = []; await push.avisosDePickup(asignado, { ...asignado, hora_inicio: '14:00', hora_fin: '17:00' }, oficina);
  assert.deepEqual(a(enviados), ['j:Cambió un pickup tuyo']);
  enviados = []; await push.avisosDePickup(asignado, { ...asignado, orden_manual: 3 }, oficina);
  assert.deepEqual(enviados, []);
  // Juanqui lo marca en la camioneta → a Ricardo "Pickup en la camioneta (Juanqui)".
  const enCamioneta = { ...asignado, confirmado_juanqui: '2026-12-14 11:00:00' };
  enviados = []; await push.avisosDePickup(asignado, enCamioneta, juanqui);
  assert.deepEqual(a(enviados), ['r:Pickup en la camioneta (Juanqui)']);
  // Si lo marca Ricardo mismo, no se avisa a sí mismo.
  enviados = []; await push.avisosDePickup(asignado, enCamioneta, ricardo);
  assert.deepEqual(enviados, []);
  // Ya en la camioneta, los cambios no le suenan.
  enviados = []; await push.avisosDePickup(enCamioneta, { ...enCamioneta, notas: 'x' }, oficina);
  assert.deepEqual(enviados, []);

  // 4) Se lo pasan a Marcelo → a Marcelo "nuevo", a Juanqui "te sacaron".
  const aMarcelo = { ...asignado, recolector: 'Marcelo' };
  enviados = []; await push.avisosDePickup(asignado, aMarcelo, ricardo);
  assert.deepEqual(a(enviados), ['j:Te sacaron un pickup', 'm:Tenés un pickup nuevo']);

  // 5) Desconfirmar (Ricardo saca la confirmación) → "te sacaron"; borrar → "se canceló".
  enviados = []; await push.avisosDePickup(aMarcelo, { ...base }, ricardo);
  assert.deepEqual(a(enviados), ['m:Te sacaron un pickup']);
  enviados = []; await push.avisosDePickup(aMarcelo, null, ricardo);
  assert.deepEqual(a(enviados), ['m:Se canceló un pickup']);

  // 6) Lo trae el cliente o lo levanta el courier: no hay chofer, no hay aviso al chofer.
  enviados = []; await push.avisosDePickup(base, { ...asignado, tipo_recoleccion: 'cliente' }, ricardo);
  assert.deepEqual(enviados, []);
  // Una impo sin recolección (Operaciones) no le avisa a Ricardo.
  enviados = []; await push.avisosDePickup(null, { ...base, tipo_recoleccion: 'ninguna' }, oficina);
  assert.deepEqual(enviados, []);

  // 7) Usuario inactivo: no recibe.
  await db.prepare('UPDATE usuarios SET activo = 0 WHERE id = ?').run(juanqui);
  enviados = []; await push.avisosDePickup(base, asignado, ricardo);
  assert.deepEqual(enviados, []);
  await db.prepare('UPDATE usuarios SET activo = 1 WHERE id = ?').run(juanqui);

  // 8) Celular que desinstaló la app (410): se borra la suscripción.
  push._setEnviador(async () => { const e = new Error('gone'); e.statusCode = 410; throw e; });
  await push.enviarAUsuarios([juanqui], { titulo: 't' });
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM push_suscripciones WHERE usuario_id = ?').get(juanqui)).n, 0);

  console.log('test-push: OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
