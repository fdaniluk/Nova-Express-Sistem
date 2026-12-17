// Links de pago de Mercado Pago con el monto ya cargado (17/12/2026, pedido de Felipe).
//
// La oficina abre la cuenta del cliente, elige qué deuda cobrar y el sistema arma un link de
// Mercado Pago por ese importe. Mercado Pago cobra en pesos: la deuda sin factura (dólares)
// se pasa a pesos con el tipo de cambio del día, que la oficina puede corregir.
// Cuando el cliente paga, el cobro entra a "Pagos que entraron" ya con su cliente; de ahí
// sigue el circuito de siempre (la oficina revisa, Marcelo confirma). Nada se aplica solo.
const { getDb } = require('../db');
const { hoyLocal } = require('../utils/fecha');
const cc = require('./cuenta-corriente.model');
const mp = require('../services/mercadopago.service');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const err = (msg, status = 400) => Object.assign(new Error(msg), { status });
const DIAS_VIGENCIA = 7;
const masDias = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

async function tcDeHoy(cliente, db) {
  const row = await cc.tipoCambioPara(hoyLocal(), db);
  if (!row) return null;
  return { valor: cliente.tipo_cambio === 'promedio' ? row.promedio : row.venta, fecha: row.fecha };
}

async function listarCliente(clienteId, db = getDb()) {
  const hoy = hoyLocal();
  const rows = await db.prepare(
    `SELECT id, libro, importe, tc, importe_ars, url, vence, pagado_at, creado_por, creado_at
     FROM mp_links WHERE cliente_id = ? AND url IS NOT NULL ORDER BY id DESC LIMIT 10`
  ).all(clienteId);
  return rows.map((l) => ({ ...l, estado: l.pagado_at ? 'pagado' : (l.vence < hoy ? 'vencido' : 'pendiente') }));
}

// Lo que necesita la pantalla para proponer el monto.
async function datos(clienteId) {
  const db = getDb();
  const cli = await db.prepare('SELECT id, nombre, nombre_nova, whatsapp, tipo_cambio FROM clientes WHERE id = ?').get(clienteId);
  if (!cli) throw err('El cliente no existe', 404);
  const pend = await cc.pendientesCliente(clienteId);
  const tc = await tcDeHoy(cli, db);
  return {
    configurado: mp.configurado(), dias_vigencia: DIAS_VIGENCIA,
    whatsapp: cli.whatsapp || null,
    CF: { saldo: Math.max(0, pend.saldo_cf) },
    SF: { saldo: Math.max(0, pend.saldo_sf), tc: tc ? tc.valor : null, tc_fecha: tc ? tc.fecha : null },
    links: await listarCliente(clienteId, db),
  };
}

async function crear({ cliente_id, libro, importe, tc, usuario }) {
  const db = getDb();
  if (!mp.configurado()) throw err('Mercado Pago todavía no está conectado (falta el token en el servidor)', 409);
  const cli = await db.prepare('SELECT id, nombre, nombre_nova FROM clientes WHERE id = ?').get(cliente_id);
  if (!cli) throw err('El cliente no existe', 404);
  if (!['CF', 'SF'].includes(libro)) throw err('Elegí qué deuda se cobra: con factura o sin factura');
  const imp = r2(importe);
  if (!(imp > 0)) throw err('El importe tiene que ser mayor a cero');
  let tcUsado = null;
  let ars = imp;
  if (libro === 'SF') {
    tcUsado = Number(tc);
    if (!(tcUsado > 0)) throw err('Falta el tipo de cambio para pasar los dólares a pesos');
    ars = r2(imp * tcUsado);
  }
  const vence = masDias(hoyLocal(), DIAS_VIGENCIA);
  const ins = await db.prepare(
    'INSERT INTO mp_links (cliente_id, libro, importe, tc, importe_ars, vence, creado_por) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(cliente_id, libro, imp, tcUsado, ars, vence, usuario || null);
  const id = ins.lastInsertRowid;
  const referencia = mp.refLink(cliente_id, id);
  try {
    const pref = await mp.crearPreferencia({ titulo: `Pago a Nova Express - ${cli.nombre || cli.nombre_nova}`, importeArs: ars, referencia, vence });
    await db.prepare('UPDATE mp_links SET referencia = ?, preferencia_id = ?, url = ? WHERE id = ?').run(referencia, pref.id, pref.url, id);
  } catch (e) {
    await db.prepare('DELETE FROM mp_links WHERE id = ?').run(id); // no quedó link: no se guarda nada
    throw e;
  }
  return (await listarCliente(cliente_id, db)).find((l) => l.id === id);
}

// Entró un cobro con la referencia de un link: el movimiento queda con su cliente y el
// link, pagado. Se puede llamar muchas veces con el mismo cobro.
async function registrarCobro({ cliente_id, link_id }, entrante, db = getDb()) {
  const link = await db.prepare('SELECT id, cliente_id FROM mp_links WHERE id = ? AND cliente_id = ?').get(link_id, cliente_id);
  if (!link) return;
  const e = await db.prepare("SELECT id FROM pagos_entrantes WHERE fuente = 'mercadopago' AND id_externo = ?").get(entrante.id_externo);
  if (!e) return;
  await db.prepare("UPDATE pagos_entrantes SET cliente_id = ? WHERE id = ? AND cliente_id IS NULL AND estado = 'nuevo'").run(link.cliente_id, e.id);
  await db.prepare("UPDATE mp_links SET entrante_id = ?, pagado_at = datetime('now','localtime') WHERE id = ? AND pagado_at IS NULL").run(e.id, link.id);
}

// Para la sugerencia de "Pagos que entraron": de qué link vino el movimiento.
async function deEntrante(entranteId, db = getDb()) {
  return db.prepare('SELECT id, libro, importe, tc FROM mp_links WHERE entrante_id = ?').get(entranteId);
}

module.exports = { datos, crear, listarCliente, registrarCobro, deEntrante, DIAS_VIGENCIA };
