// Pagos que entraron solos (Mercado Pago; después Galicia). 24/09/2026.
//
// Circuito que pidió Felipe: el sistema AVISA y SUGIERE → la oficina REVISA y lo pasa →
// Marcelo APRUEBA. Nada se aplica solo.
//   1. Entra el movimiento (mercadopago.service) → pagos_entrantes, estado 'nuevo'.
//   2. Este modelo sugiere de qué cliente es y a qué deuda iría.
//   3. La oficina abre la sugerencia, corrige si hace falta y guarda → se crea el recibo
//      INFORMADO (recibos.model.cargarPago con entrante_id) y el entrante pasa a 'revisado'.
//   4. Marcelo lo confirma en su bandeja (el mismo circuito de siempre).
// Si el recibo se elimina, el entrante vuelve a 'nuevo' para revisarlo de nuevo.
const { getDb } = require('../db');
const { tipoCambioPara } = require('./cuenta-corriente.model');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const err = (msg, status = 400) => Object.assign(new Error(msg), { status });
const soloDigitos = (s) => String(s || '').replace(/\D/g, '');
const ahora = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' });

// ── ¿De quién es? ───────────────────────────────────────────────────────────────────
// Sirve para cualquier fuente (Mercado Pago hoy, Galicia después): solo mira el CUIT o DNI y
// el nombre del que pagó. En orden, y se queda con el primero que da UN solo cliente:
//   1) una cuenta ya aprendida (cliente_cuentas): por CUIT/DNI o por nombre del que pagó;
//   2) el CUIT de alguna razón social o de la ficha del cliente;
//   3) un DNI que es el del medio de un CUIT cargado (20-DNI-9);
//   4) el nombre del que pagó igual al nombre o a una razón social del cliente.
// 1 a 3 son "seguros". El 4 es una pista: se muestra, pero hay que mirarlo antes de pasarlo.
// Si hay más de un cliente posible no adivina: devuelve los candidatos para elegir.
const SIN_PESO = new Set(['SA', 'SRL', 'SAS', 'SH', 'SACI', 'SAIC', 'SCS', 'LTD', 'LTDA', 'DE', 'DEL', 'LA', 'LAS', 'EL', 'LOS', 'Y', 'E']);
function palabras(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter((t) => t.length > 1 && !SIN_PESO.has(t));
}
const claveNombre = (s) => { const p = palabras(s).sort(); return p.length ? `N:${p.join(' ')}` : null; };
// Mismo nombre: las mismas palabras en cualquier orden, o todas las de uno dentro del otro
// cuando el más corto tiene al menos dos ("PEREZ JUAN" = "JUAN CARLOS PEREZ").
function mismoNombre(a, b) {
  const A = new Set(palabras(a)); const B = new Set(palabras(b));
  if (!A.size || !B.size) return false;
  const [chico, grande] = A.size <= B.size ? [A, B] : [B, A];
  if (chico.size < 2 && chico.size !== grande.size) return false;
  for (const t of chico) if (!grande.has(t)) return false;
  return true;
}
const NOMBRE_CLI = "COALESCE(NULLIF(cl.nombre_nova,''), cl.nombre)";
const LIMPIO = (col) => `REPLACE(REPLACE(REPLACE(COALESCE(${col},''),'-',''),' ',''),'.','')`;

async function reconocer(e, db = getDb()) {
  const doc = soloDigitos(e.cuit_emisor);
  if (doc.length >= 7) {
    const aprendida = await db.prepare(
      `SELECT cc.cliente_id AS id, ${NOMBRE_CLI} AS nombre FROM cliente_cuentas cc JOIN clientes cl ON cl.id = cc.cliente_id WHERE cc.cuit = ?`
    ).get(doc);
    if (aprendida) return { cliente: { ...aprendida, por: 'cuenta conocida', seguro: true }, candidatos: [] };
  }
  const clave = claveNombre(e.nombre_emisor);
  if (clave) {
    const aprendida = await db.prepare(
      `SELECT cc.cliente_id AS id, ${NOMBRE_CLI} AS nombre FROM cliente_cuentas cc JOIN clientes cl ON cl.id = cc.cliente_id WHERE cc.cuit = ?`
    ).get(clave);
    if (aprendida) return { cliente: { ...aprendida, por: 'ya pagó antes con este nombre', seguro: true }, candidatos: [] };
  }
  if (e.cuenta_emisor) {
    // Transferencia desde otra cuenta de Mercado Pago: no trae nombre, pero la cuenta se repite.
    const aprendida = await db.prepare(
      `SELECT cc.cliente_id AS id, ${NOMBRE_CLI} AS nombre FROM cliente_cuentas cc JOIN clientes cl ON cl.id = cc.cliente_id WHERE cc.cuit = ?`
    ).get(e.cuenta_emisor);
    if (aprendida) return { cliente: { ...aprendida, por: 'ya pagó antes desde esta cuenta de Mercado Pago; revisalo', seguro: false }, candidatos: [] };
  }
  if (doc.length >= 10) {
    const rows = await db.prepare(
      `SELECT DISTINCT cl.id, ${NOMBRE_CLI} AS nombre
       FROM clientes cl LEFT JOIN clientes_razones_sociales rs ON rs.cliente_id = cl.id AND rs.activa = 1
       WHERE ${LIMPIO('rs.cuit')} = ? OR ${LIMPIO('cl.cuit')} = ?`
    ).all(doc, doc);
    if (rows.length === 1) return { cliente: { ...rows[0], por: 'CUIT de la ficha', seguro: true }, candidatos: [] };
    if (rows.length > 1) return { cliente: null, candidatos: rows.map((r) => ({ ...r, por: 'mismo CUIT' })) };
  } else if (doc.length >= 7) {
    // Un DNI: es el del medio del CUIT de una persona (2 dígitos + DNI de 8 + 1 verificador).
    const dni = doc.padStart(8, '0');
    const rows = await db.prepare(
      `SELECT DISTINCT cl.id, ${NOMBRE_CLI} AS nombre
       FROM clientes cl LEFT JOIN clientes_razones_sociales rs ON rs.cliente_id = cl.id AND rs.activa = 1
       WHERE (LENGTH(${LIMPIO('rs.cuit')}) = 11 AND SUBSTR(${LIMPIO('rs.cuit')}, 3, 8) = ?)
          OR (LENGTH(${LIMPIO('cl.cuit')}) = 11 AND SUBSTR(${LIMPIO('cl.cuit')}, 3, 8) = ?)`
    ).all(dni, dni);
    if (rows.length === 1) return { cliente: { ...rows[0], por: 'DNI que coincide con el CUIT de la ficha', seguro: true }, candidatos: [] };
    if (rows.length > 1) return { cliente: null, candidatos: rows.map((r) => ({ ...r, por: 'mismo DNI' })) };
  }
  if (palabras(e.nombre_emisor).length) {
    const todos = await db.prepare(
      `SELECT cl.id, ${NOMBRE_CLI} AS nombre, cl.nombre AS n1, cl.nombre_nova AS n2, rs.razon_social AS n3
       FROM clientes cl LEFT JOIN clientes_razones_sociales rs ON rs.cliente_id = cl.id AND rs.activa = 1`
    ).all();
    const hallados = new Map();
    for (const r of todos) {
      if ([r.n1, r.n2, r.n3].some((n) => n && mismoNombre(e.nombre_emisor, n))) hallados.set(r.id, { id: r.id, nombre: r.nombre });
    }
    const lista = [...hallados.values()];
    if (lista.length === 1) return { cliente: { ...lista[0], por: 'el nombre del que pagó coincide; revisalo', seguro: false }, candidatos: [] };
    if (lista.length > 1) return { cliente: null, candidatos: lista.slice(0, 6).map((r) => ({ ...r, por: 'nombre parecido' })) };
  }
  return { cliente: null, candidatos: [] };
}

// Se mantiene para lo que ya la usaba: solo el cliente, por CUIT.
async function clientePorCuit(cuit, db = getDb()) {
  const r = await reconocer({ cuit_emisor: cuit, nombre_emisor: null }, db);
  return r.cliente;
}

// ── ¿A qué deuda iría? ──────────────────────────────────────────────────────────────
// Libro: si paga en pesos y tiene deuda con factura, CF; si no, SF (dólares, con el TC del
// día). Dentro del libro: si el importe coincide con una deuda (±1 % en SF por el TC), esa;
// si no, las más viejas primero hasta cubrir el pago. Es SOLO una sugerencia.
async function sugerirImputacion(clienteId, entrante, db = getDb(), link = null) {
  const abiertos = await db.prepare(
    `SELECT id, libro, tipo, numero, fecha, saldo, liquidacion_id, descripcion
     FROM cc_comprobantes WHERE cliente_id = ? AND anulado_at IS NULL AND tipo IN ('FA','LQ','ND') AND saldo > 0.005
     ORDER BY fecha, id`
  ).all(clienteId);
  // Lo que ya está reservado por otros pagos informados no se vuelve a sugerir.
  for (const a of abiertos) {
    const res = (await db.prepare(
      `SELECT COALESCE(SUM(i.importe),0) AS s FROM cc_recibo_imputaciones i
       JOIN cc_recibos r ON r.id = i.recibo_id JOIN cc_comprobantes rc ON rc.id = r.comprobante_id
       WHERE i.comprobante_id = ? AND i.estado = 'pendiente_valor' AND rc.anulado_at IS NULL`
    ).get(a.id)).s;
    a.disponible = r2(a.saldo - res);
  }
  const vivos = abiertos.filter((a) => a.disponible > 0.005);
  const cf = vivos.filter((a) => a.libro === 'CF');
  const sf = vivos.filter((a) => a.libro === 'SF');
  let libro;
  // Si vino de un link de pago, el libro y el tipo de cambio son los del link.
  if (link) libro = link.libro;
  else if (entrante.moneda === 'USD') libro = 'SF';
  else libro = cf.length || !sf.length ? 'CF' : 'SF';
  const deudas = libro === 'CF' ? cf : sf;

  let tc = null;
  let totalLibro = entrante.importe;
  if ((libro === 'SF' && entrante.moneda === 'ARS') || (libro === 'CF' && entrante.moneda === 'USD')) {
    const row = link && link.tc ? null : await tipoCambioPara(entrante.fecha, db);
    tc = link && link.tc ? link.tc : (row ? (row.venta || row.promedio) : null);
    totalLibro = tc ? r2(libro === 'SF' ? entrante.importe / tc : entrante.importe * tc) : null;
  }
  if (!deudas.length) return { libro, tc, imputaciones: [], motivo: 'No tiene deuda abierta: quedaría todo a favor.' };
  if (totalLibro == null) return { libro, tc: null, imputaciones: [], motivo: 'Paga en pesos y la deuda es en dólares: falta el tipo de cambio del día para sugerir.' };

  const tolerancia = libro === 'SF' && tc ? Math.max(0.01, totalLibro * 0.01) : 0.01;
  const exacta = deudas.find((d) => Math.abs(d.disponible - totalLibro) <= tolerancia);
  const ref = (d) => (d.tipo === 'LQ' && d.liquidacion_id ? `Liquidación #${d.liquidacion_id}` : `${d.tipo} ${d.numero || ''}`.trim());
  if (exacta) {
    return { libro, tc, exacta: true, imputaciones: [{ comprobante_id: exacta.id, importe: r2(Math.min(exacta.disponible, totalLibro)), ref: ref(exacta) }],
      motivo: `El importe coincide con ${ref(exacta)}.` };
  }
  let resto = totalLibro;
  const imps = [];
  for (const d of deudas) {
    if (resto <= 0.005) break;
    const imp = r2(Math.min(d.disponible, resto));
    imps.push({ comprobante_id: d.id, importe: imp, ref: ref(d) });
    resto = r2(resto - imp);
  }
  return { libro, tc, imputaciones: imps,
    motivo: `No coincide con ninguna deuda: se sugiere cancelar las más viejas primero${resto > 0.005 ? ' y el resto queda a favor' : ''}.` };
}

// Lo que dice el movimiento sobre quién pagó. El nombre y el documento se guardan al entrar,
// pero los que entraron antes de leerlos bien (y la cuenta de Mercado Pago que paga, que no
// tiene columna) se sacan de lo que mandó la fuente (crudo).
function completarEmisor(e) {
  if (!e.crudo || e.fuente !== 'mercadopago') return e;
  try {
    const mp = require('../services/mercadopago.service');
    const crudo = JSON.parse(e.crudo);
    const extra = mp.pagadorDe(crudo);
    return { ...e, cuit_emisor: e.cuit_emisor || extra.cuit, nombre_emisor: e.nombre_emisor || extra.nombre,
      cuenta_emisor: extra.cuenta, propio: extra.propio, detalle: mp.detalleDe(crudo) };
  } catch (x) { return e; } // el crudo viene recortado: puede no ser JSON válido
}

// Se puede pasar con un clic cuando no hay nada que decidir: el cliente es seguro y el pago
// cierra justo con una deuda (o vino de un link que armó la oficina). Lo demás, a mano.
const esRapido = (cliente, sug, delLink) => Boolean(cliente && cliente.seguro && sug && sug.imputaciones.length
  && (sug.exacta || delLink));

async function conSugerencia(e0, db = getDb()) {
  const e = completarEmisor(e0);
  let cliente = null;
  let candidatos = [];
  if (e.cliente_id) {
    cliente = await db.prepare(`SELECT id, COALESCE(NULLIF(nombre_nova,''), nombre) AS nombre, 'elegido por la oficina' AS por FROM clientes WHERE id = ?`).get(e.cliente_id);
    if (cliente) cliente.seguro = true;
  } else {
    ({ cliente, candidatos } = await reconocer(e, db));
  }
  const link = e.fuente === 'mercadopago' ? await db.prepare('SELECT id, libro, importe, tc, cliente_id FROM mp_links WHERE entrante_id = ?').get(e.id) : null;
  const delLink = link && cliente && link.cliente_id === cliente.id ? link : null;
  if (delLink) cliente.por = 'link de pago que le mandó la oficina';
  const sug = cliente ? await sugerirImputacion(cliente.id, e, db, delLink) : null;
  const { crudo, cuenta_emisor, ...resto } = e;
  resto.sin_datos = !e.cuit_emisor && !e.nombre_emisor; // no vino ni nombre ni documento
  return { ...resto, cliente_sugerido: cliente, candidatos, sugerencia: sug, rapido: esRapido(cliente, sug, delLink) };
}

// "Pasar así": arma el pago con lo que sugirió el sistema, sin abrir el formulario. Solo si
// sigue siendo un caso sin nada que decidir (se vuelve a calcular acá, no se confía en la pantalla).
// Queda igual que uno pasado a mano: informado, esperando la confirmación de siempre.
async function pasarRapido(id, usuario) {
  const e = await obtener(id);
  if (!e) throw err('Movimiento inexistente', 404);
  if (e.estado !== 'nuevo') throw err('Ese movimiento ya se revisó', 409);
  const s = await conSugerencia(e);
  if (!s.rapido) throw err('Este pago hay que revisarlo a mano: abrilo con "Revisar y pasar"', 409);
  const recibos = require('./recibos.model');
  const reciboId = await recibos.cargarPago({
    cliente_id: s.cliente_sugerido.id, libro: s.sugerencia.libro, entrante_id: e.id, tc_pago: s.sugerencia.tc,
    imputaciones: s.sugerencia.imputaciones.map((i) => ({ comprobante_id: i.comprobante_id, importe: i.importe })),
    observaciones: `Pasado con un clic: ${s.cliente_sugerido.por}. ${s.sugerencia.motivo}`.slice(0, 200),
  }, {}, usuario);
  return recibos.obtenerRecibo(reciboId);
}

async function listar({ estado = 'nuevo', limite = 200 } = {}) {
  const db = getDb();
  const rows = await db.prepare(
    `SELECT * FROM pagos_entrantes WHERE estado = ? ORDER BY fecha DESC, id DESC LIMIT ${Number(limite)}`
  ).all(estado);
  const out = [];
  for (const e of rows) out.push(await conSugerencia(e, db));
  return out;
}

async function obtener(id, db = getDb()) {
  return db.prepare('SELECT * FROM pagos_entrantes WHERE id = ?').get(id);
}

async function sugerencia(id) {
  const e = await obtener(id);
  if (!e) throw err('Movimiento inexistente', 404);
  return conSugerencia(e);
}

// La oficina dice de qué cliente es (cuando el sistema no lo reconoció o se equivocó).
async function asignarCliente(id, clienteId) {
  const db = getDb();
  const e = await obtener(id, db);
  if (!e) throw err('Movimiento inexistente', 404);
  if (e.estado !== 'nuevo') throw err('Ese movimiento ya se revisó', 409);
  const c = await db.prepare('SELECT id FROM clientes WHERE id = ?').get(clienteId);
  if (!c) throw err('Cliente inexistente', 404);
  await db.prepare('UPDATE pagos_entrantes SET cliente_id = ? WHERE id = ?').run(clienteId, id);
  return sugerencia(id);
}

// No es plata de un cliente (reintegro, cobro de UPS, movimiento propio…).
async function descartar(id, motivo, usuario) {
  const db = getDb();
  motivo = String(motivo || '').trim();
  if (motivo.length < 3) throw err('Escribí por qué se descarta');
  const e = await obtener(id, db);
  if (!e) throw err('Movimiento inexistente', 404);
  if (e.estado !== 'nuevo') throw err('Ese movimiento ya se revisó', 409);
  await db.prepare(`UPDATE pagos_entrantes SET estado = 'descartado', descartado_por = ?, descartado_motivo = ?, descartado_at = ? WHERE id = ?`)
    .run(usuario ? usuario.usuario : null, motivo, ahora(), id);
  return obtener(id, db);
}

async function reabrir(id) {
  await getDb().prepare(`UPDATE pagos_entrantes SET estado = 'nuevo', descartado_por = NULL, descartado_motivo = NULL, descartado_at = NULL WHERE id = ? AND estado = 'descartado'`).run(id);
  return obtener(id);
}

// ── Enganches con recibos.model ─────────────────────────────────────────────────────
// Al revisar: el recibo informado queda atado al movimiento y el CUIT se aprende.
async function marcarRevisado(db, entranteId, reciboId, clienteId, usuario) {
  const e = await obtener(entranteId, db);
  const u = await db.prepare(`UPDATE pagos_entrantes SET estado = 'revisado', recibo_id = ?, cliente_id = ? WHERE id = ? AND estado = 'nuevo'`).run(reciboId, clienteId, entranteId);
  if (!u.changes) throw err('Otra persona ya revisó ese movimiento', 409);
  // Se aprende quién paga por este cliente: por su CUIT o DNI y, si no vino, por su nombre.
  const em = completarEmisor(e || {});
  const cuit = soloDigitos(em.cuit_emisor);
  const claves = [cuit.length >= 7 ? cuit : claveNombre(em.nombre_emisor), em.cuenta_emisor].filter(Boolean);
  for (const clave of claves) {
    await db.prepare(
      `INSERT OR IGNORE INTO cliente_cuentas (cliente_id, cuit, nombre, origen, vinculada_por) VALUES (?, ?, ?, ?, ?)`
    ).run(clienteId, clave, em.nombre_emisor || null, e.fuente, usuario ? usuario.usuario : null);
  }
}

// Al eliminar el recibo: el movimiento vuelve a la lista para revisarlo de nuevo.
async function liberarPorRecibo(db, reciboId) {
  await db.prepare(`UPDATE pagos_entrantes SET estado = 'nuevo', recibo_id = NULL WHERE recibo_id = ?`).run(reciboId);
}

async function contar() {
  const r = await getDb().prepare(`SELECT COUNT(*) AS n FROM pagos_entrantes WHERE estado = 'nuevo'`).get();
  return r.n;
}

module.exports = {
  listar, obtener, sugerencia, asignarCliente, descartar, reabrir, marcarRevisado, liberarPorRecibo,
  clientePorCuit, sugerirImputacion, contar, reconocer, pasarRapido, mismoNombre,
};
