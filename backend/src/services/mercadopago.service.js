// Mercado Pago → pagos_entrantes (24/09/2026). Consulta los cobros que entraron a la cuenta
// de Nova. No transfiere ni mueve plata. Desde el 17/12/2026 también arma links de pago
// (crearPreferencia): un link con el monto cargado para que el cliente le pague a Nova.
//
// Credencial: MP_ACCESS_TOKEN en el .env del VPS (Access Token de PRODUCCIÓN de una
// aplicación creada con la cuenta de Nova en mercadopago.com.ar/developers). Sin token,
// todo esto queda apagado y la pantalla lo dice.
//
// Cómo decide qué es "plata que entró": pagos aprobados donde Nova es el que COBRA
// (collector_id = el usuario dueño del token). Lo que Nova paga a otros queda afuera.
// Cada cobro se guarda con su id de MP: aunque se consulte diez veces, entra una sola.
const { getDb } = require('../db');

// MP_API_BASE solo lo usan las pruebas, para apuntar a un Mercado Pago de mentira.
const API = (process.env.MP_API_BASE || 'https://api.mercadopago.com').replace(/\/$/, '');
const token = () => (process.env.MP_ACCESS_TOKEN || '').trim();
const configurado = () => Boolean(token());

async function llamar(path, cuerpo) {
  const res = await fetch(`${API}${path}`, cuerpo
    ? { method: 'POST', headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) }
    : { headers: { Authorization: `Bearer ${token()}` } });
  const txt = await res.text();
  let data = null;
  try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
  if (!res.ok) {
    const msg = (data && (data.message || data.error)) || `HTTP ${res.status}`;
    throw Object.assign(new Error(`Mercado Pago: ${msg}`), { status: res.status === 401 ? 502 : 502 });
  }
  return data;
}

let miId = null;
async function usuarioMp() {
  if (!miId) {
    const me = await llamar('/users/me');
    miId = me && me.id;
  }
  return miId;
}

const soloDigitos = (s) => String(s || '').replace(/\D/g, '');

// Fecha local AAAA-MM-DD del cobro (MP devuelve ISO con zona).
function fechaLocal(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso || '').slice(0, 10);
  return d.toLocaleDateString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' });
}

// ¿Es un CUIT/CUIL de verdad? (11 dígitos con su dígito verificador)
function esCuit(v) {
  const c = soloDigitos(v);
  if (c.length !== 11) return false;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = pesos.reduce((a, w, i) => a + w * Number(c[i]), 0);
  const dv = (11 - (suma % 11)) % 11;
  return dv === Number(c[10]);
}

// Quién pagó (revisado el 19/12/2026 contra los cobros reales de la cuenta de Nova):
//  · pago hecho con usuario de Mercado Pago: `payer` (nombre y documento, cuando los manda);
//  · transferencia desde un banco al CVU de Nova: bank_info.payer trae SOLO el nombre del
//    titular (long_name). No trae documento: `identification` viene vacío y `id` no es un CUIT
//    (comprobado el 19/12/2026 con el dígito verificador sobre los cobros reales);
//  · pago con tarjeta: card.cardholder trae el nombre y el DNI del titular;
//  · transferencia desde otra cuenta de Mercado Pago: no trae nombre ni documento, solo el
//    número de la cuenta que paga (payer_id). Sirve para reconocerla la próxima vez.
// `propio`: ingreso de plata a la cuenta hecho por el mismo titular (no es un cliente).
function pagadorDe(p) {
  p = p || {};
  const payer = p.payer || {};
  const banco = (p.point_of_interaction && p.point_of_interaction.transaction_data
    && p.point_of_interaction.transaction_data.bank_info) || {};
  const titular = banco.payer || {};
  const tarjeta = (p.card && p.card.cardholder) || {};
  const doc = soloDigitos((payer.identification || {}).number)
    || soloDigitos((titular.identification || {}).number) || soloDigitos(titular.identification_number)
    || soloDigitos((tarjeta.identification || {}).number) || null;
  const nombre = [payer.first_name, payer.last_name].filter(Boolean).join(' ').trim() || titular.long_name || tarjeta.name || null;
  const idCuenta = p.payer_id || payer.id;
  // La cuenta de Mercado Pago solo identifica a alguien cuando el pago salió de Mercado Pago:
  // en una transferencia de banco ese número no es del que pagó.
  const cuenta = idCuenta && !banco.payer && !tarjeta.name ? `MP:${idCuenta}` : null;
  const mismoDueno = banco.is_same_bank_account_owner === true
    || ((p.additional_info || {}).bank_info || {}).is_same_bank_account_owner === true;
  const propio = ['account_fund', 'operation_fund'].includes(p.operation_type) || mismoDueno
    || Boolean(idPaga(p) && idCobra(p) && Number(idPaga(p)) === Number(idCobra(p)));
  return { cuit: doc, nombre, cuenta, propio };
}

// Lo que se le muestra a la oficina de cada movimiento, como un comprobante de transferencia
// (19/12/2026). Solo datos que Mercado Pago manda; lo que no viene, no se inventa.
const MEDIOS_MP = { account_money: 'Dinero en cuenta de Mercado Pago', bank_transfer: 'Transferencia bancaria', credit_card: 'Tarjeta de crédito',
  debit_card: 'Tarjeta de débito', prepaid_card: 'Tarjeta prepaga', ticket: 'Efectivo (Rapipago / Pago Fácil)', digital_wallet: 'Billetera virtual' };
function detalleDe(p) {
  p = p || {};
  const banco = (p.point_of_interaction && p.point_of_interaction.transaction_data && p.point_of_interaction.transaction_data.bank_info) || {};
  const origen = banco.payer || {}; const destino = banco.collector || {};
  const tarjeta = p.card || {}; const payer = p.payer || {};
  const td = p.transaction_details || {};
  const { cuit, nombre, propio } = pagadorDe(p);
  let tipo;
  if (['account_fund', 'operation_fund'].includes(p.operation_type)) tipo = 'Ingreso de dinero a la cuenta';
  else if (origen.long_name || origen.external_account_id) tipo = 'Transferencia desde un banco o billetera';
  else if (tarjeta.cardholder || ['credit_card', 'debit_card', 'prepaid_card'].includes(p.payment_type_id)) tipo = 'Pago con tarjeta';
  else if (p.operation_type === 'money_transfer') tipo = 'Transferencia desde otra cuenta de Mercado Pago';
  else tipo = 'Cobro por Mercado Pago (link, QR o cobro)';
  const d = new Date(p.date_approved || p.date_created);
  const ok = !Number.isNaN(d.getTime());
  const hora = ok ? d.toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false }) : null;
  const plata = (n) => `$ ${Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const comision = Array.isArray(p.fee_details) ? p.fee_details.reduce((a, f) => a + (f.fee_payer === 'collector' ? Number(f.amount) || 0 : 0), 0) : 0;
  const filas = [
    ['Tipo', tipo],
    ['Fecha y hora', ok ? `${d.toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })} ${hora}` : null],
    ['Importe', p.transaction_amount != null ? plata(p.transaction_amount) : null],
    ['Comisión de Mercado Pago', comision > 0 ? plata(comision) : null],
    ['Neto que quedó en la cuenta', td.net_received_amount != null && Number(td.net_received_amount) !== Number(p.transaction_amount) ? plata(td.net_received_amount) : null],
    ['Titular que pagó', nombre],
    ['CUIT o DNI del que pagó', cuit],
    ['Mail del que pagó', payer.email],
    ['Cuenta de origen (CBU o CVU)', origen.external_account_id],
    ['Alias de origen', origen.account_alias],
    ['Tarjeta', tarjeta.last_four_digits ? `terminada en ${tarjeta.last_four_digits}` : null],
    ['Medio', MEDIOS_MP[p.payment_type_id] || null],
    ['Cuenta de destino', destino.long_name],
    ['Concepto', p.description],
    ['Referencia', p.external_reference],
    ['Nº de operación de Mercado Pago', p.id != null ? String(p.id) : null],
    ['Nº de transferencia bancaria', td.bank_transfer_id != null ? String(td.bank_transfer_id) : ((p.point_of_interaction || {}).transaction_data || {}).bank_transfer_id || null],
  ].filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '').map(([k, v]) => [k, String(v)]);
  return { tipo, hora, propio, filas };
}

// ¿La plata ENTRÓ a la cuenta de Nova? El que cobra viene en `collector_id` o, en las
// transferencias (money_transfer), en `collector.id`; el que paga en `payer_id` o `payer.id`.
// Hasta el 19/12/2026 solo se miraba `collector_id`: las transferencias que SALÍAN de la cuenta
// no lo traen y entraban como si fueran cobros (lo vio Felipe con unas de $ 1.000).
const idCobra = (p) => p.collector_id || (p.collector && p.collector.id) || null;
const idPaga = (p) => p.payer_id || (p.payer && p.payer.id) || null;
function entraANova(p, yo) {
  const cobra = idCobra(p); const paga = idPaga(p);
  if (cobra) return Number(cobra) === Number(yo);
  // No dice quién cobra: si el que paga es Nova, salió; si no, se muestra para que lo mire la oficina.
  return !(paga && Number(paga) === Number(yo));
}

// Pasa un "payment" de MP a una fila de pagos_entrantes (o null si no es plata que entró).
function aEntrante(p, collectorId) {
  if (!p || p.status !== 'approved') return null;
  if (collectorId && !entraANova(p, collectorId)) return null;
  const importe = Number(p.transaction_amount);
  if (!(importe > 0)) return null;
  const { cuit, nombre } = pagadorDe(p);
  return {
    fuente: 'mercadopago',
    id_externo: String(p.id),
    fecha: fechaLocal(p.date_approved || p.date_created),
    importe: Math.round(importe * 100) / 100,
    moneda: p.currency_id === 'USD' ? 'USD' : 'ARS',
    cuit_emisor: cuit,
    nombre_emisor: nombre,
    email_emisor: (p.payer && p.payer.email) || null,
    referencia: p.description || p.external_reference || null,
    link_ref: p.external_reference || null,
    medio_detalle: [p.operation_type, p.payment_method_id, p.payment_type_id].filter(Boolean).join(' · '),
    crudo: JSON.stringify(p).slice(0, 20000),
  };
}

// Trae los cobros de los últimos `dias` días y guarda los que no estaban.
async function sincronizar({ dias = 3 } = {}) {
  if (!configurado()) return { configurado: false, nuevos: 0, vistos: 0 };
  const db = getDb();
  const collector = await usuarioMp();
  const desde = new Date(Date.now() - dias * 86400000).toISOString();
  const hasta = new Date().toISOString();
  let offset = 0;
  let vistos = 0;
  let nuevos = 0;
  const LIMITE = 100;
  for (let pagina = 0; pagina < 50; pagina++) {
    const q = new URLSearchParams({
      sort: 'date_created', criteria: 'desc', range: 'date_created',
      begin_date: desde, end_date: hasta, limit: String(LIMITE), offset: String(offset),
    });
    const data = await llamar(`/v1/payments/search?${q}`);
    const resultados = (data && data.results) || [];
    for (const p of resultados) {
      vistos++;
      const e = aEntrante(p, collector);
      if (!e) continue;
      const r = await db.prepare(
        `INSERT OR IGNORE INTO pagos_entrantes (fuente, id_externo, fecha, importe, moneda, cuit_emisor, nombre_emisor,
           email_emisor, referencia, medio_detalle, crudo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(e.fuente, e.id_externo, e.fecha, e.importe, e.moneda, e.cuit_emisor, e.nombre_emisor,
        e.email_emisor, e.referencia, e.medio_detalle, e.crudo);
      if (r.changes) nuevos++;
      // Si el cobro viene de un link que armó la oficina, ya se sabe de qué cliente es.
      if (linkDe(e.link_ref)) await require('../models/mp-links.model').registrarCobro(linkDe(e.link_ref), e, db);
    }
    const total = data && data.paging ? Number(data.paging.total) : resultados.length;
    offset += LIMITE;
    if (!resultados.length || offset >= total) break;
  }
  const sacados = await sacarLoQueSalio(db, collector);
  const ahora = new Date().toLocaleString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' });
  await db.prepare(
    `INSERT INTO integraciones_estado (clave, valor, actualizado_at) VALUES ('mercadopago_ultima', ?, ?)
     ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_at = excluded.actualizado_at`
  ).run(JSON.stringify({ nuevos, vistos, sacados, ok: true }), ahora);
  return { configurado: true, nuevos, vistos, at: ahora };
}

// ── Links de pago ───────────────────────────────────────────────────────────────────
// La referencia viaja con el cobro: así, cuando entra, se sabe de qué link (y cliente) es.
const refLink = (clienteId, linkId) => `nova-c${clienteId}-l${linkId}`;
function linkDe(ref) {
  const m = /^nova-c(\d+)-l(\d+)$/.exec(String(ref || ''));
  return m ? { cliente_id: Number(m[1]), link_id: Number(m[2]) } : null;
}

const MEDIOS_EXCLUIDOS = ['credit_card', 'debit_card', 'prepaid_card', 'ticket'];

// Crea en Mercado Pago un link por `importeArs` pesos. Devuelve { id, url }.
async function crearPreferencia({ titulo, importeArs, referencia, vence }) {
  if (!configurado()) throw Object.assign(new Error('Mercado Pago todavía no está conectado (falta el token en el servidor)'), { status: 409 });
  const data = await llamar('/checkout/preferences', {
    items: [{ id: referencia, title: String(titulo).slice(0, 250), quantity: 1, unit_price: Math.round(importeArs * 100) / 100, currency_id: 'ARS' }],
    external_reference: referencia,
    statement_descriptor: 'NOVA EXPRESS',
    // Felipe (17/12/2026): por ahora sin tarjetas ni cuotas, hasta averiguar las comisiones.
    // Queda el dinero en cuenta de Mercado Pago (que no se puede sacar) y la transferencia.
    payment_methods: { excluded_payment_types: MEDIOS_EXCLUIDOS.map((id) => ({ id })), installments: 1 },
    expires: true,
    expiration_date_to: `${vence}T23:59:59.000-03:00`,
  });
  if (!data || !data.init_point) throw Object.assign(new Error('Mercado Pago no devolvió el link'), { status: 502 });
  return { id: data.id, url: data.init_point };
}

// Movimientos que ya estaban en la lista y en realidad salieron de la cuenta (entraron antes de
// corregir la lectura): se descartan solos, con el motivo a la vista. Solo los que nadie tocó.
async function sacarLoQueSalio(db, yo) {
  const filas = await db.prepare("SELECT id, crudo FROM pagos_entrantes WHERE fuente = 'mercadopago' AND estado = 'nuevo'").all();
  let n = 0;
  for (const f of filas) {
    let p = null;
    try { p = JSON.parse(f.crudo); } catch (e) { continue; }
    if (entraANova(p, yo)) continue;
    await db.prepare(`UPDATE pagos_entrantes SET estado = 'descartado', descartado_por = 'sistema',
      descartado_motivo = 'Salió de la cuenta de Mercado Pago: no es un cobro', descartado_at = datetime('now','localtime') WHERE id = ? AND estado = 'nuevo'`).run(f.id);
    n++;
  }
  return n;
}

async function estado() {
  const row = await getDb().prepare("SELECT valor, actualizado_at FROM integraciones_estado WHERE clave = 'mercadopago_ultima'").get();
  return { configurado: configurado(), ultima: row ? { ...JSON.parse(row.valor || '{}'), at: row.actualizado_at } : null };
}

async function registrarError(msg) {
  const ahora = new Date().toLocaleString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' });
  await getDb().prepare(
    `INSERT INTO integraciones_estado (clave, valor, actualizado_at) VALUES ('mercadopago_ultima', ?, ?)
     ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_at = excluded.actualizado_at`
  ).run(JSON.stringify({ ok: false, error: String(msg).slice(0, 300) }), ahora);
}

module.exports = { configurado, sincronizar, estado, registrarError, aEntrante, crearPreferencia, refLink, linkDe, pagadorDe, esCuit, entraANova, idCobra, idPaga, usuarioMp, detalleDe };
