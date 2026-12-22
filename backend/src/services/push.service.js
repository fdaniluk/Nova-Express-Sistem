/**
 * Avisos al celular (14/12/2026) — Web Push para la app instalable del sistema.
 *
 * QUÉ AVISA
 *   - Al CHOFER (usuarios.chofer = 'Juanqui', 'Felipe'...): cuando le asignan un pickup
 *     (Ricardo confirma y elige chofer), cuando se lo pasan a otro o se lo sacan, y cuando
 *     cambian los datos de un pickup que ya tiene asignado (dirección, día, horario, notas).
 *   - A quien tenga usuarios.aviso_pickups_nuevos = 1 (Ricardo): cada pickup nuevo que entra,
 *     lo cargue el bot o cualquier persona, para que lo confirme; y cada pickup que alguien
 *     marca "en camioneta" (pedido de Felipe, 14/12/2026).
 *   Nunca se le avisa a quien hizo el cambio (si Ricardo se asigna un pickup a sí mismo,
 *   no le suena el celular).
 *
 * CÓMO
 *   El navegador de cada celular se suscribe (push_suscripciones) y el servidor le manda el
 *   aviso con las claves VAPID. Las claves van en el .env de la raíz (VAPID_PUBLIC_KEY,
 *   VAPID_PRIVATE_KEY). Si no están, se generan solas la primera vez y se agregan al .env:
 *   así el deploy no necesita un paso a mano. OJO: si se cambian las claves, todos los
 *   celulares tienen que volver a activar los avisos.
 *
 *   Nada de esto puede romper la operación: los avisos salen DESPUÉS de responder y
 *   cualquier error queda en el log.
 */
const fs = require('fs');
const path = require('path');
const webpush = require('web-push');
const { getDb } = require('../db');

const ROOT = path.resolve(__dirname, '../../..');
const ENV_PATH = path.join(ROOT, '.env');

let configurado = false;

function asegurarClaves() {
  if (configurado) return true;
  let pub = process.env.VAPID_PUBLIC_KEY;
  let priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    pub = k.publicKey;
    priv = k.privateKey;
    // En los tests no se escribe el .env de verdad.
    if (process.env.NOVA_PUSH_NO_ENV !== '1') {
      try {
        const previo = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
        const sep = previo && !previo.endsWith('\n') ? '\n' : '';
        fs.appendFileSync(ENV_PATH,
          `${sep}# Avisos al celular (Web Push). Generadas solas el ${new Date().toISOString().slice(0, 10)}. No cambiarlas.\n` +
          `VAPID_PUBLIC_KEY=${pub}\nVAPID_PRIVATE_KEY=${priv}\n`);
        console.log('[push] Claves VAPID nuevas agregadas al .env');
      } catch (e) {
        console.error('[push] No se pudieron guardar las claves VAPID en el .env:', e.message);
      }
    }
    process.env.VAPID_PUBLIC_KEY = pub;
    process.env.VAPID_PRIVATE_KEY = priv;
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://sistema.novaexpress.com.ar', pub, priv);
  configurado = true;
  return true;
}

function clavePublica() {
  asegurarClaves();
  return process.env.VAPID_PUBLIC_KEY;
}

async function guardarSuscripcion(usuarioId, sub, dispositivo) {
  if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint)
      || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
    const e = new Error('Suscripción inválida');
    e.status = 400;
    throw e;
  }
  const db = getDb();
  // Un celular que antes era de otro usuario (se cambió la sesión) pasa al usuario actual.
  await db.prepare(
    `INSERT INTO push_suscripciones (usuario_id, endpoint, p256dh, auth, dispositivo)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET usuario_id = excluded.usuario_id,
       p256dh = excluded.p256dh, auth = excluded.auth, dispositivo = excluded.dispositivo`
  ).run(usuarioId, sub.endpoint, sub.keys.p256dh, sub.keys.auth, (dispositivo || '').slice(0, 200) || null);
}

async function borrarSuscripcion(usuarioId, endpoint) {
  await getDb().prepare('DELETE FROM push_suscripciones WHERE usuario_id = ? AND endpoint = ?').run(usuarioId, endpoint);
}

// Para los tests: reemplaza el envío real.
let enviarCrudo = (sub, payload) => webpush.sendNotification(sub, payload, { TTL: 60 * 60 * 12, urgency: 'high' });
function _setEnviador(fn) { enviarCrudo = fn; }

/** Manda un aviso a todos los celulares de esos usuarios. Devuelve cuántos salieron. */
async function enviarAUsuarios(usuarioIds, aviso) {
  const ids = [...new Set(usuarioIds.filter(Boolean))];
  if (!ids.length) return 0;
  asegurarClaves();
  const db = getDb();
  const subs = await db.prepare(
    `SELECT s.* FROM push_suscripciones s JOIN usuarios u ON u.id = s.usuario_id
     WHERE u.activo = 1 AND s.usuario_id IN (${ids.map(() => '?').join(',')})`
  ).all(...ids);
  const payload = JSON.stringify(aviso);
  let ok = 0;
  for (const s of subs) {
    try {
      await enviarCrudo({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
      ok++;
      await db.prepare("UPDATE push_suscripciones SET ultimo_ok = datetime('now','localtime') WHERE id = ?").run(s.id);
    } catch (e) {
      if (e && (e.statusCode === 404 || e.statusCode === 410)) {
        // El celular desinstaló la app o revocó el permiso: se borra.
        await db.prepare('DELETE FROM push_suscripciones WHERE id = ?').run(s.id);
      } else {
        console.error('[push] Falló un aviso:', e && (e.statusCode || e.message));
      }
    }
  }
  return ok;
}

// ── Pickups ──────────────────────────────────────────────────────────────────────────

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

function hoyAR() {
  // El servidor corre en hora argentina (datetime('now','localtime') en todo el sistema).
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function textoDia(fecha) {
  if (!fecha) return '';
  const hoy = hoyAR();
  if (fecha === hoy) return 'hoy';
  const [y, m, d] = fecha.split('-').map(Number);
  const f = new Date(y, m - 1, d);
  const [hy, hm, hd] = hoy.split('-').map(Number);
  const dif = Math.round((f - new Date(hy, hm - 1, hd)) / 86400000);
  if (dif === 1) return 'mañana';
  return `${DIAS[f.getDay()]} ${d}/${m}`;
}

function textoHorario(p) {
  if (p.horario_pendiente) return 'horario a confirmar';
  const franja = (a, b) => (a && b ? `${a} a ${b}` : a ? `desde ${a}` : b ? `hasta ${b}` : '');
  const h = [franja(p.hora_inicio, p.hora_fin), franja(p.hora2_inicio, p.hora2_fin)].filter(Boolean);
  return h.length ? `${h.join(' y ')} h` : '';
}

function cuerpoPickup(p) {
  const linea1 = [p.cliente_nombre, p.direccion].filter(Boolean).join(' · ');
  const linea2 = [textoDia(p.fecha), textoHorario(p)].filter(Boolean).join(', ');
  const extras = [];
  if (p.llevar_plata) extras.push('Llevar plata');
  if (p.tiene_cobro) extras.push('Hay que cobrar');
  if (p.entrega_impo) extras.push('Es una entrega');
  return [linea1, linea2, extras.join(' · ')].filter(Boolean).join('\n');
}

// El chofer "tiene" el pickup cuando Ricardo lo confirmó con un recolector y el pickup va
// por la cadena de chofer (no lo trae el cliente ni lo levanta el courier).
function choferAsignado(p) {
  if (!p || !p.confirmado_ricardo || !p.recolector) return null;
  const tipo = p.tipo_recoleccion || 'normal';
  if (tipo === 'courier' || tipo === 'cliente' || tipo === 'ninguna') return null;
  return p.recolector;
}

const CAMPOS_QUE_IMPORTAN = ['cliente_nombre', 'direccion', 'fecha', 'hora_inicio', 'hora_fin',
  'hora2_inicio', 'hora2_fin', 'horario_pendiente', 'notas', 'llevar_plata', 'tiene_cobro'];

async function usuariosDeChofer(nombre, actorId) {
  if (!nombre) return [];
  const rows = await getDb().prepare(
    'SELECT id FROM usuarios WHERE activo = 1 AND chofer = ? COLLATE NOCASE'
  ).all(nombre);
  return rows.map((r) => r.id).filter((id) => id !== actorId);
}

/**
 * Calcula qué avisos corresponden a un cambio de pickup y los manda.
 * antes = fila previa (null si es nuevo), despues = fila nueva (null si se borró).
 * Devuelve la lista de avisos { usuarios, aviso } (para los tests).
 */
async function avisosDePickup(antes, despues, actorId) {
  const salida = [];
  const id = (despues || antes).id;
  const url = `/pages/pickups.html?pickup=${id}`;
  const base = (titulo, p, extra = {}) => ({
    titulo, cuerpo: cuerpoPickup(p), url, tag: `pickup-${id}`, ...extra,
  });

  // Pickup nuevo → a quien confirma (Ricardo).
  if (!antes && despues && (despues.tipo_recoleccion || 'normal') !== 'ninguna') {
    const rows = await getDb().prepare(
      'SELECT id FROM usuarios WHERE activo = 1 AND aviso_pickups_nuevos = 1'
    ).all();
    const ids = rows.map((r) => r.id).filter((x) => x !== actorId);
    if (ids.length) salida.push({ usuarios: ids, aviso: base('Pickup nuevo para confirmar', despues) });
  }

  // Pickup "en camioneta" (el chofer, o cualquiera, marca que lo levantó) → a quien confirma
  // (Ricardo), para que sepa que ya está en viaje al depósito. Pedido de Felipe, 14/12/2026.
  if (antes && despues && !antes.confirmado_juanqui && despues.confirmado_juanqui) {
    const rows = await getDb().prepare(
      'SELECT id FROM usuarios WHERE activo = 1 AND aviso_pickups_nuevos = 1'
    ).all();
    const ids = rows.map((r) => r.id).filter((x) => x !== actorId);
    const quien = despues.recolector ? ` (${despues.recolector})` : '';
    if (ids.length) {
      salida.push({ usuarios: ids, aviso: base(`Pickup en la camioneta${quien}`, despues, { tag: `pickup-${id}-camioneta` }) });
    }
  }

  const choferAntes = choferAsignado(antes);
  const choferDespues = choferAsignado(despues);

  if (choferDespues && choferDespues !== choferAntes) {
    const ids = await usuariosDeChofer(choferDespues, actorId);
    if (ids.length) salida.push({ usuarios: ids, aviso: base('Tenés un pickup nuevo', despues, { marcarVisto: true }) });
  }
  if (choferAntes && choferAntes !== choferDespues) {
    // Si el pickup terminó (en depósito / entregado) no es "te lo sacaron": no se avisa.
    const ids = await usuariosDeChofer(choferAntes, actorId);
    const titulo = despues ? 'Te sacaron un pickup' : 'Se canceló un pickup';
    if (ids.length) salida.push({ usuarios: ids, aviso: { ...base(titulo, antes), url: '/pages/pickups.html' } });
  }
  if (choferDespues && choferDespues === choferAntes && !despues.confirmado_juanqui
      && CAMPOS_QUE_IMPORTAN.some((c) => String(antes[c] ?? '') !== String(despues[c] ?? ''))) {
    const ids = await usuariosDeChofer(choferDespues, actorId);
    if (ids.length) salida.push({ usuarios: ids, aviso: base('Cambió un pickup tuyo', despues) });
  }

  for (const s of salida) {
    const n = await enviarAUsuarios(s.usuarios, s.aviso);
    // Rastro en el log (22/12/2026): sin esto no se podía saber si un aviso había salido.
    console.log(`[push] pickup ${id}: "${s.aviso.titulo}" → usuarios ${s.usuarios.join(',')} · ${n} dispositivo(s) · lo hizo el usuario ${actorId ?? '?'}`);
  }
  return salida;
}

/** Igual que avisosDePickup, pero no espera ni tira errores: para llamar desde las rutas. */
function avisarPickup(antes, despues, actorId) {
  setImmediate(() => {
    avisosDePickup(antes, despues, actorId).catch((e) => console.error('[push] avisos de pickup:', e.message));
  });
}

module.exports = {
  clavePublica, guardarSuscripcion, borrarSuscripcion, enviarAUsuarios,
  avisosDePickup, avisarPickup, cuerpoPickup, choferAsignado, _setEnviador,
};
