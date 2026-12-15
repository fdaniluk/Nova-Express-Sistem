// Resumen del día al celular (15/12/2026): qué dice, a quién le llega y cuándo sale.
// Corre sobre una base NUEVA en una carpeta temporal y sin mandar nada de verdad.
const fs = require('fs'); const os = require('os'); const path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-resumen-'));
process.env.DB_PATH = path.join(tmp, 'nova.db');
process.env.NOVA_PUSH_NO_ENV = '1';
const assert = require('assert');
const { initDb, getDb } = require('../src/db');
const push = require('../src/services/push.service');
const resumen = require('../src/services/resumen-diario.service');

(async () => {
  await initDb();
  const db = getDb();
  const u = async (usuario, resumenDiario) => Number((await db.prepare(
    'INSERT INTO usuarios (usuario, password_hash, rol, resumen_diario) VALUES (?, ?, ?, ?)').run(usuario, 'x', 'admin', resumenDiario)).lastInsertRowid);
  const marcelo = await u('marcelo_t', 1);
  const otro = await u('otro_t', 0);
  const keys = { p256dh: 'BKx', auth: 'a' };
  await push.guardarSuscripcion(marcelo, { endpoint: 'https://push.example.com/m', keys }, 'iPhone');
  await push.guardarSuscripcion(otro, { endpoint: 'https://push.example.com/o', keys }, 'iPhone');
  let enviados = [];
  push._setEnviador(async (sub, payload) => { enviados.push({ ep: sub.endpoint.slice(-1), ...JSON.parse(payload) }); });

  const cli = Number((await db.prepare("INSERT INTO clientes (nombre, tarifa_pct, tipo_cobro) VALUES ('RESUMEN SA', 75, 'CC')").run()).lastInsertRowid);
  const F = '2026-12-15'; // martes
  const pick = (extra = {}) => db.prepare(
    `INSERT INTO pickups (cliente_id, cliente_nombre, direccion, fecha, hora_inicio, hora_fin, tipo_recoleccion, confirmado_juanqui, en_deposito_at)
     VALUES (?, 'RESUMEN SA', 'Calle 1', ?, '10:00', '12:00', ?, ?, ?)`
  ).run(cli, extra.fecha || F, extra.tipo || 'normal', extra.cam || null, extra.dep || null);

  // 1) Día sin nada: no se manda.
  let r = await resumen.enviar(F);
  assert.equal(r.vacio, true); assert.equal(r.enviados, 0); assert.deepEqual(enviados, []);

  // 2) Tres pickups (uno en camioneta, uno en depósito, uno pendiente). No cuentan: el que
  //    trae el cliente, la impo sin recolección ni el de otro día.
  await pick({ cam: `${F} 11:00:00` }); await pick({ cam: `${F} 11:00:00`, dep: `${F} 15:00:00` }); await pick();
  await pick({ tipo: 'cliente' }); await pick({ tipo: 'ninguna' }); await pick({ fecha: '2026-12-16' });
  r = await resumen.armar(F);
  assert.equal(r.titulo, 'Resumen del día 15/12');
  assert.match(r.cuerpo, /^3 pickups \(2 levantados, 1 pendiente\)\n0 envíos · 0 kg$/);

  // 3) Con envíos: kilos del día y valor del kilo, con los números del Dashboard.
  const envio = (guia, kg, venta) => db.prepare(
    `INSERT INTO envios (cliente_id, fecha, courier, tipo_envio, numero_guia, pais_destino, peso_real, peso_facturable, total_cobrado)
     VALUES (?, ?, 'DHL', 'exportacion', ?, 'Estados Unidos', ?, ?, ?)`).run(cli, F, guia, kg, kg, venta);
  await envio('1111111111', 10, 300); await envio('2222222222', 5.5, 150);
  const dash = (await require('../src/services/analitica.service').analitica({ periodo: 'rango', desde: F, hasta: F })).kpis;
  r = await resumen.armar(F);
  const lineas = r.cuerpo.split('\n');
  assert.equal(lineas[1], '2 envíos · 15,5 kg');
  assert.equal(r.datos.kg, dash.kg_fact);
  assert.equal(r.datos.venta_kg, dash.venta_kg);
  assert.match(lineas[2], /^Por kilo: compra USD [\d.,-]+ · venta USD 29,03 · dejó USD [\d.,-]+$/);

  // 4) Todos levantados.
  await db.prepare("UPDATE pickups SET confirmado_juanqui = ? WHERE fecha = ? AND confirmado_juanqui IS NULL AND tipo_recoleccion = 'normal'").run(`${F} 16:00:00`, F);
  assert.match((await resumen.armar(F)).cuerpo, /^3 pickups \(todos levantados\)/);

  // 5) El reloj: antes de las 19 no sale; a las 19 sale UNA vez y solo a Marcelo; sábado no.
  assert.equal(await resumen.revisar(new Date(2026, 11, 15, 18, 59)), null);
  enviados = [];
  const res = await resumen.revisar(new Date(2026, 11, 15, 19, 0));
  assert.equal(res.enviados, 1);
  assert.deepEqual(enviados.map((x) => `${x.ep}:${x.titulo}`), ['m:Resumen del día 15/12']);
  assert.equal(await resumen.revisar(new Date(2026, 11, 15, 19, 1)), null, 'no se repite');
  assert.equal(await resumen.revisar(new Date(2026, 11, 19, 20, 0)), null, 'sábado no');
  assert.equal((await db.prepare('SELECT enviados FROM resumen_diario_envios WHERE fecha = ?').get(F)).enviados, 1);

  console.log('test-resumen-diario: OK');
  console.log('  ejemplo:\n    ' + (await resumen.armar(F)).cuerpo.replace(/\n/g, '\n    '));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
