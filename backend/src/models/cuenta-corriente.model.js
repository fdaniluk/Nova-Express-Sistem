// Cuenta corriente por cliente (módulo Cobranzas). Diseño: COBRANZAS-DISENO.md.
//
// Dos libros por cliente: CF (con factura, pesos) y SF (sin factura, dólares). Cada
// movimiento es una fila de cc_comprobantes; el signo lo da el tipo (FA/LQ/ND débito,
// NC/RC/AC crédito). `saldo` es lo que falta cancelar de un débito y se recalcula desde
// las imputaciones de recibos (etapa 2). Etapa 1 = débitos automáticos desde la
// liquidación confirmada + consultas de saldos, pendientes e historial.
const { getDb } = require('../db');
const { hoyLocal } = require('../utils/fecha');

const DEBITOS = ['FA', 'LQ', 'ND'];
const CREDITOS = ['NC', 'RC', 'AC'];
// Una NC (o un AC) con saldo > 0 es crédito SIN APLICAR: plata a favor del cliente que todavía
// no bajó ninguna factura. Así lo trae el GECOM (NC 170 de Fernando Gómez, 22/09) y así se
// muestra en "a favor". Cuando se imputa, su saldo baja a 0.
const LIBROS = ['CF', 'SF'];
const MONEDA_LIBRO = { CF: 'ARS', SF: 'USD' };

function r2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

// TC del día (o el último cargado antes de esa fecha). null si no hay ninguno.
async function tipoCambioPara(fecha, db = getDb()) {
  return db.prepare(
    'SELECT * FROM cc_tipo_cambio WHERE fecha <= ? ORDER BY fecha DESC LIMIT 1'
  ).get(fecha);
}

function equivalentes(moneda, importe, tc) {
  if (!tc) return { importe_usd: moneda === 'USD' ? importe : null, importe_ars: moneda === 'ARS' ? importe : null };
  return moneda === 'USD'
    ? { importe_usd: importe, importe_ars: r2(importe * tc) }
    : { importe_usd: r2(importe / tc), importe_ars: importe };
}

// Débito LQ por una liquidación confirmada. Se llama DENTRO de la transacción que
// confirma (recibe el db de la transacción). Idempotente por liquidacion_id.
async function registrarDebitoLiquidacion(db, liquidacionId, { usuario } = {}) {
  const ya = await db.prepare('SELECT id FROM cc_comprobantes WHERE liquidacion_id = ?').get(liquidacionId);
  if (ya) return ya.id;
  const liq = await db.prepare(
    `SELECT l.*, c.libro_default, c.plazo_pago_dias, c.tipo_cambio AS tc_pref
     FROM liquidaciones l JOIN clientes c ON c.id = l.cliente_id WHERE l.id = ?`
  ).get(liquidacionId);
  if (!liq || liq.estado !== 'confirmada') return null;

  const libro = LIBROS.includes(liq.libro_default) ? liq.libro_default : 'SF';
  const moneda = liq.moneda || 'USD';
  const fecha = liq.fecha_confirmacion || hoyLocal();
  const plazo = Number(liq.plazo_pago_dias) || 0;
  const venc = (await db.prepare("SELECT date(?, '+' || ? || ' days') AS v").get(fecha, plazo)).v;
  const tcRow = await tipoCambioPara(fecha, db);
  const tc = tcRow ? (liq.tc_pref === 'promedio' ? tcRow.promedio : tcRow.venta) : null;
  const eq = equivalentes(moneda, liq.total, tc);

  const rs = await db.prepare('SELECT id FROM clientes_razones_sociales WHERE cliente_id = ? AND activa = 1 ORDER BY principal DESC, id LIMIT 1').get(liq.cliente_id);
  const res = await db.prepare(
    `INSERT INTO cc_comprobantes (cliente_id, razon_social_id, libro, tipo, numero, fecha, vencimiento, moneda,
       importe, tc_dia, importe_usd, importe_ars, saldo, liquidacion_id, descripcion, origen, creado_por)
     VALUES (?, ?, ?, 'LQ', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sistema', ?)`
  ).run(
    liq.cliente_id, rs ? rs.id : null, libro, `LQ-${liq.id}`, fecha, venc, moneda,
    liq.total, tc, eq.importe_usd, eq.importe_ars, liq.total, liq.id,
    `Liquidación #${liq.id} (${liq.periodo_desde} a ${liq.periodo_hasta})`, usuario || null
  );
  return res.lastInsertRowid;
}

// Comprobante manual (FA, ND, NC o ajuste). NC/ND con referencia_id a la FA/LQ que corrigen.
async function crearComprobante({
  cliente_id, libro, tipo, letra = null, punto_venta = null, numero = null, fecha, moneda,
  importe, referencia_id = null, descripcion = null, origen = 'sistema', usuario = null, razon_social_id = null,
}) {
  const db = getDb();
  if (!LIBROS.includes(libro)) throw Object.assign(new Error('libro inválido'), { status: 400 });
  if (!['FA', 'ND', 'NC', 'AC'].includes(tipo)) throw Object.assign(new Error('tipo inválido para carga manual'), { status: 400 });
  const cli = await db.prepare('SELECT plazo_pago_dias, tipo_cambio FROM clientes WHERE id = ?').get(cliente_id);
  if (!cli) throw Object.assign(new Error('Cliente inexistente'), { status: 404 });
  moneda = moneda || MONEDA_LIBRO[libro];
  const plazo = Number(cli.plazo_pago_dias) || 0;
  const venc = DEBITOS.includes(tipo)
    ? (await db.prepare("SELECT date(?, '+' || ? || ' days') AS v").get(fecha, plazo)).v
    : null;
  const tcRow = await tipoCambioPara(fecha, db);
  const tc = tcRow ? (cli.tipo_cambio === 'promedio' ? tcRow.promedio : tcRow.venta) : null;
  const eq = equivalentes(moneda, importe, tc);

  if (!razon_social_id) {
    const rs = await db.prepare('SELECT id FROM clientes_razones_sociales WHERE cliente_id = ? AND activa = 1 ORDER BY principal DESC, id LIMIT 1').get(cliente_id);
    razon_social_id = rs ? rs.id : null;
  }
  // Nota de crédito sobre una deuda: baja esa deuda hasta donde alcanza y, si sobra, el resto
  // queda como saldo a favor en la propia NC (antes se perdía).
  let aplicaNc = 0;
  if (tipo === 'NC' && referencia_id) {
    const ref = await db.prepare('SELECT cliente_id, libro, tipo, saldo, anulado_at FROM cc_comprobantes WHERE id = ?').get(referencia_id);
    if (!ref || Number(ref.cliente_id) !== Number(cliente_id) || ref.libro !== libro || ref.anulado_at || !DEBITOS.includes(ref.tipo)) {
      throw Object.assign(new Error('La nota de crédito tiene que ir sobre una deuda vigente de este cliente y de este libro'), { status: 400 });
    }
    aplicaNc = Math.min(r2(importe), r2(ref.saldo));
  }
  return db.transaction(async () => {
    const res = await db.prepare(
      `INSERT INTO cc_comprobantes (cliente_id, razon_social_id, libro, tipo, letra, punto_venta, numero, fecha, vencimiento,
         moneda, importe, tc_dia, importe_usd, importe_ars, saldo, referencia_id, descripcion, origen, creado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(cliente_id, razon_social_id, libro, tipo, letra, punto_venta, numero, fecha, venc, moneda, importe, tc,
      eq.importe_usd, eq.importe_ars,
      DEBITOS.includes(tipo) ? importe : (tipo === 'NC' && referencia_id ? r2(importe - aplicaNc) : 0), referencia_id,
      descripcion, origen, usuario);
    // Una NC con referencia baja el saldo de la factura que corrige.
    if (tipo === 'NC' && referencia_id && aplicaNc > 0) {
      await db.prepare(
        'UPDATE cc_comprobantes SET saldo = MAX(0, ROUND(saldo - ?, 2)) WHERE id = ? AND tipo IN (\'FA\',\'LQ\',\'ND\')'
      ).run(aplicaNc, referencia_id);
    }
    return res.lastInsertRowid;
  });
}

// ── Vencimiento por plazo de pago (16/12/2026) ───────────────────────────────────────────────
// Una deuda vence a los N días de su fecha, con el plazo que el cliente tiene cargado HOY. No se
// usa el vencimiento guardado en el comprobante: lo importado del GECOM trae vencimiento = fecha
// (allá no se cargan plazos) y lo propio guardó el plazo del día en que se creó. Así, cargar o
// corregir el plazo de un cliente cambia en el acto qué está vencido, sin tocar comprobantes.
function vencePorPlazo(fecha, plazoDias) {
  const n = Number(plazoDias);
  if (!fecha || !(n > 0)) return null;
  const d = new Date(fecha + 'T12:00:00Z');
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Carga de plazos de a varios clientes (pantalla Cobranzas). dias vacío/null = sin plazo.
async function guardarPlazos(lista, db = getDb()) {
  const err = (m) => { const e = new Error(m); e.status = 400; return e; };
  if (!Array.isArray(lista) || !lista.length) throw err('No hay plazos para guardar');
  if (lista.length > 1000) throw err('Demasiados clientes de una vez');
  const limpios = lista.map((x) => {
    const id = Number(x && x.cliente_id);
    const vacio = x.dias === null || x.dias === undefined || x.dias === '';
    const dias = vacio ? null : Number(x.dias);
    if (!Number.isInteger(id) || id <= 0) throw err('Cliente inválido');
    if (dias !== null && (!Number.isInteger(dias) || dias < 0 || dias > 365)) throw err('El plazo tiene que ser en días enteros, entre 0 y 365');
    return { id, dias: dias === 0 ? null : dias };
  });
  let cambiados = 0;
  await db.transaction(async () => {
    for (const x of limpios) {
      const r = await db.prepare('UPDATE clientes SET plazo_pago_dias = ? WHERE id = ?').run(x.dias, x.id);
      if (!r.changes) throw err(`El cliente ${x.id} no existe`);
      cambiados += r.changes;
    }
  });
  return { guardados: cambiados };
}

// Pantalla 1: saldo por cliente en los dos libros + antigüedad + último reclamo.
async function saldosPorCliente({ libro = null, soloConSaldo = true, tipo_cobro = null } = {}) {
  const db = getDb();
  const hoy = hoyLocal();
  const rows = await db.prepare(
    `SELECT c.id AS cliente_id, COALESCE(NULLIF(c.nombre_nova,''), c.nombre) AS cliente, c.tipo_cobro,
            c.plazo_pago_dias,
            SUM(CASE WHEN cc.libro='CF' AND cc.tipo IN ('FA','LQ','ND') THEN cc.saldo ELSE 0 END) AS saldo_cf,
            SUM(CASE WHEN cc.libro='SF' AND cc.tipo IN ('FA','LQ','ND') THEN cc.saldo ELSE 0 END) AS saldo_sf,
            SUM(CASE WHEN cc.libro='CF' AND cc.tipo IN ('AC','NC') THEN cc.saldo ELSE 0 END) AS a_favor_cf,
            SUM(CASE WHEN cc.libro='SF' AND cc.tipo IN ('AC','NC') THEN cc.saldo ELSE 0 END) AS a_favor_sf,
            SUM(CASE WHEN cc.tipo IN ('FA','LQ','ND') AND cc.saldo > 0.005 THEN 1 ELSE 0 END) AS abiertos,
            MIN(CASE WHEN cc.tipo IN ('FA','LQ','ND') AND cc.saldo > 0.005 THEN cc.fecha END) AS fecha_mas_vieja,
            MIN(CASE WHEN cc.tipo IN ('FA','LQ','ND') AND cc.saldo > 0.005 THEN cc.vencimiento END) AS vencimiento_mas_viejo,
            (SELECT r.fecha || ' · ' || COALESCE(r.usuario,'') FROM cc_reclamos r WHERE r.cliente_id = c.id ORDER BY r.fecha DESC, r.id DESC LIMIT 1) AS ultimo_reclamo,
            (SELECT r.promesa_pago_fecha FROM cc_reclamos r WHERE r.cliente_id = c.id ORDER BY r.fecha DESC, r.id DESC LIMIT 1) AS promesa_pago,
            (SELECT COUNT(*) FROM cc_cheques ch WHERE ch.cliente_id = c.id AND ch.estado = 'recibido') AS cheques_en_cartera
     FROM clientes c
     LEFT JOIN cc_comprobantes cc ON cc.cliente_id = c.id AND cc.anulado_at IS NULL${SOLO_GECOM('cc')}
       ${libro ? 'AND cc.libro = ?' : ''}
     WHERE 1=1 ${tipo_cobro ? 'AND c.tipo_cobro = ?' : ''}
     GROUP BY c.id
     ORDER BY cliente COLLATE NOCASE`
  ).all(...[libro, tipo_cobro].filter(Boolean));
  const out = rows.map((r) => {
    const dias = (f) => (f ? Math.floor((new Date(hoy) - new Date(f)) / 86400000) : null);
    return {
      ...r,
      saldo_cf: r2(r.saldo_cf), saldo_sf: r2(r.saldo_sf),
      a_favor_cf: r2(r.a_favor_cf), a_favor_sf: r2(r.a_favor_sf),
      antiguedad_dias: dias(r.fecha_mas_vieja),
      // Vence a los N días de la fecha, con el plazo que el cliente tiene HOY (ver vencePorPlazo).
      vencimiento_mas_viejo: vencePorPlazo(r.fecha_mas_vieja, r.plazo_pago_dias) || r.vencimiento_mas_viejo,
      dias_vencido: (() => { const v = vencePorPlazo(r.fecha_mas_vieja, r.plazo_pago_dias); return v && v < hoy ? dias(v) : 0; })(),
    };
  });
  // Math.abs: un cliente que pagó de más tiene saldo negativo en el GECOM y también hay que verlo.
  return soloConSaldo ? out.filter((r) => Math.abs(r.saldo_cf) > 0.005 || Math.abs(r.saldo_sf) > 0.005 || r.a_favor_cf > 0.005 || r.a_favor_sf > 0.005) : out;
}

// ── Mientras la oficina carga en el GECOM, la deuda es la del GECOM (16/12/2026) ─────────────
// Cada liquidación confirmada deja sola su débito en la cuenta corriente. Pero los pagos se
// siguen cargando en el GECOM, que además tiene esa misma deuda (como FAB 1900 en dólares o
// como factura en pesos): el débito del sistema quedaría abierto para siempre y la deuda se
// contaría dos veces (al 16/12 eran 134 liquidaciones, USD 148.000 de más). Con la copia
// diaria del GECOM grabando (GECOM_APLICAR=1), saldos, pendientes e historial muestran solo
// lo del GECOM; los débitos propios de liquidaciones que el importador no pudo unir con el
// GECOM van a una lista de control aparte (liquidacionesSinGecom), no a la deuda.
// El día que los recibos se carguen en el sistema, se saca GECOM_APLICAR y vuelve todo.
const mandaGecom = () => process.env.GECOM_APLICAR === '1';
const SOLO_GECOM = (alias) => (mandaGecom() ? ` AND NOT (${alias}.origen = 'sistema' AND ${alias}.tipo = 'LQ' AND ${alias}.liquidacion_id IS NOT NULL)` : '');

async function liquidacionesSinGecom() {
  if (!mandaGecom()) return [];
  const hoy = hoyLocal();
  const rows = await getDb().prepare(
    `SELECT cc.id, cc.cliente_id, COALESCE(NULLIF(c.nombre_nova,''), c.nombre) AS cliente, c.tipo_cobro,
            cc.liquidacion_id, cc.fecha, cc.importe, cc.moneda,
            (SELECT COUNT(*) FROM cc_comprobantes g WHERE g.cliente_id = cc.cliente_id AND g.origen = 'gecom') AS movimientos_gecom
     FROM cc_comprobantes cc JOIN clientes c ON c.id = cc.cliente_id
     WHERE cc.origen = 'sistema' AND cc.tipo = 'LQ' AND cc.liquidacion_id IS NOT NULL AND cc.anulado_at IS NULL AND cc.saldo > 0.005
     ORDER BY cc.fecha DESC, cc.id DESC`
  ).all();
  return rows.map((r) => ({ ...r, dias: Math.floor((new Date(hoy) - new Date(r.fecha)) / 86400000), cliente_en_gecom: r.movimientos_gecom > 0 }));
}

// Pantalla 3: débitos abiertos del cliente, por libro, con envíos que los componen.
async function pendientesCliente(clienteId) {
  const db = getDb();
  const hoy = hoyLocal();
  const rows = await db.prepare(
    `SELECT cc.*, rs.razon_social, rs.cuit AS razon_social_cuit,
            (SELECT COUNT(*) FROM liquidacion_items li WHERE li.liquidacion_id = cc.liquidacion_id) AS envios
     FROM cc_comprobantes cc LEFT JOIN clientes_razones_sociales rs ON rs.id = cc.razon_social_id
     WHERE cc.cliente_id = ? AND cc.anulado_at IS NULL${SOLO_GECOM('cc')}
       AND ((cc.tipo IN ('FA','LQ','ND') AND cc.saldo > 0.005) OR (cc.tipo IN ('AC','NC') AND cc.saldo > 0.005))
     ORDER BY cc.libro, cc.fecha, cc.id`
  ).all(clienteId);
  const cli = await db.prepare('SELECT plazo_pago_dias FROM clientes WHERE id = ?').get(clienteId);
  const porLibro = { CF: [], SF: [] };
  for (const r of rows) {
    const venc = DEBITOS.includes(r.tipo) ? (vencePorPlazo(r.fecha, cli && cli.plazo_pago_dias) || r.vencimiento) : r.vencimiento;
    const mora = venc && venc < hoy ? Math.floor((new Date(hoy) - new Date(venc)) / 86400000) : 0;
    porLibro[r.libro].push({ ...r, vencimiento: venc, mora_dias: mora });
  }
  const tot = (arr) => r2(arr.filter((x) => DEBITOS.includes(x.tipo)).reduce((a, x) => a + x.saldo, 0)
    - arr.filter((x) => (x.tipo === 'AC' || x.tipo === 'NC')).reduce((a, x) => a + x.saldo, 0));
  return { CF: porLibro.CF, SF: porLibro.SF, saldo_cf: tot(porLibro.CF), saldo_sf: tot(porLibro.SF), manda_gecom: mandaGecom() };
}

// Pantalla 2: historial completo con débito / crédito / saldo acumulado.
async function historialCliente(clienteId, { libro = null, desde = null, hasta = null, incluirAnulados = false } = {}) {
  const db = getDb();
  const params = [clienteId];
  let where = 'cc.cliente_id = ?' + SOLO_GECOM('cc');
  if (!incluirAnulados) where += ' AND cc.anulado_at IS NULL';
  if (libro) { where += ' AND cc.libro = ?'; params.push(libro); }
  if (desde) { where += ' AND cc.fecha >= ?'; params.push(desde); }
  if (hasta) { where += ' AND cc.fecha <= ?'; params.push(hasta); }
  const rows = await db.prepare(
    `SELECT cc.*, ref.tipo AS ref_tipo, ref.numero AS ref_numero, rs.razon_social,
            (SELECT r.estado FROM cc_recibos r WHERE r.comprobante_id = cc.id) AS recibo_estado
     FROM cc_comprobantes cc LEFT JOIN cc_comprobantes ref ON ref.id = cc.referencia_id
       LEFT JOIN clientes_razones_sociales rs ON rs.id = cc.razon_social_id
     WHERE ${where} ORDER BY cc.libro, cc.fecha, cc.id`
  ).all(...params);
  const acum = { CF: 0, SF: 0 };
  return rows.map((r) => {
    const debito = DEBITOS.includes(r.tipo) ? r.importe : 0;
    const credito = CREDITOS.includes(r.tipo) ? r.importe : 0;
    if (!r.anulado_at) acum[r.libro] = r2(acum[r.libro] + debito - credito);
    return { ...r, debito, credito, acumulado: acum[r.libro] };
  });
}

async function obtenerComprobante(id) {
  return getDb().prepare('SELECT * FROM cc_comprobantes WHERE id = ?').get(id);
}

// Tipo de cambio: alta/actualización de un día.
async function guardarTipoCambio({ fecha, compra = null, venta = null, promedio = null, fuente = 'manual' }) {
  const db = getDb();
  if (promedio == null && compra != null && venta != null) promedio = r2((Number(compra) + Number(venta)) / 2);
  await db.prepare(
    `INSERT INTO cc_tipo_cambio (fecha, compra, venta, promedio, fuente) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(fecha) DO UPDATE SET compra = excluded.compra, venta = excluded.venta,
       promedio = excluded.promedio, fuente = excluded.fuente`
  ).run(fecha, compra, venta, promedio, fuente);
  return db.prepare('SELECT * FROM cc_tipo_cambio WHERE fecha = ?').get(fecha);
}

async function listarTipoCambio(limit = 60) {
  return getDb().prepare('SELECT * FROM cc_tipo_cambio ORDER BY fecha DESC LIMIT ?').all(limit);
}

// ── Reclamos de cobranza (16/12/2026) ───────────────────────────────────────────────
// Lo que Victoria hoy busca en WhatsApp: cuándo se le reclamó a un cliente, por dónde, qué
// contestó y para cuándo prometió pagar. No toca saldos: es la memoria del reclamo.
const MEDIOS_RECLAMO = ['whatsapp', 'telefono', 'mail', 'en_persona', 'otro'];
const esFechaIso = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const recortar = (s, n) => { const t = String(s == null ? '' : s).trim(); return t ? t.slice(0, n) : null; };

async function listarReclamos(clienteId, db = getDb()) {
  return db.prepare(
    `SELECT id, fecha, usuario, medio, texto, respuesta_cliente, promesa_pago_fecha, creado_at
     FROM cc_reclamos WHERE cliente_id = ? ORDER BY fecha DESC, id DESC`
  ).all(clienteId);
}

async function crearReclamo({ cliente_id, fecha, medio, texto, respuesta_cliente, promesa_pago_fecha, usuario }, db = getDb()) {
  const err = (m) => { const e = new Error(m); e.status = 400; return e; };
  const cli = await db.prepare('SELECT id FROM clientes WHERE id = ?').get(cliente_id);
  if (!cli) throw err('El cliente no existe');
  const f = fecha || hoyLocal();
  if (!esFechaIso(f)) throw err('La fecha del reclamo no es válida');
  if (f > hoyLocal()) throw err('La fecha del reclamo no puede ser futura');
  if (!MEDIOS_RECLAMO.includes(medio)) throw err('Elegí por dónde se hizo el reclamo');
  const promesa = promesa_pago_fecha ? String(promesa_pago_fecha) : null;
  if (promesa && !esFechaIso(promesa)) throw err('La fecha en que prometió pagar no es válida');
  if (promesa && promesa < f) throw err('La fecha en que prometió pagar no puede ser anterior al reclamo');
  const r = await db.prepare(
    `INSERT INTO cc_reclamos (cliente_id, fecha, usuario, medio, texto, respuesta_cliente, promesa_pago_fecha)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(cliente_id, f, usuario || null, medio, recortar(texto, 500), recortar(respuesta_cliente, 500), promesa);
  return db.prepare('SELECT * FROM cc_reclamos WHERE id = ?').get(r.lastInsertRowid);
}

// Observaciones de gestión (16/12/2026): notas libres de administración en la cuenta del
// cliente. No tocan saldos y no se borran: la que ya se atendió se marca como hecha.
async function listarObservaciones(clienteId, db = getDb()) {
  return db.prepare(
    `SELECT id, texto, usuario, creado_at, resuelta_at, resuelta_por
     FROM cc_observaciones WHERE cliente_id = ? ORDER BY (resuelta_at IS NOT NULL), creado_at DESC, id DESC`
  ).all(clienteId);
}

async function crearObservacion({ cliente_id, texto, usuario }, db = getDb()) {
  const err = (m) => { const e = new Error(m); e.status = 400; return e; };
  const cli = await db.prepare('SELECT id FROM clientes WHERE id = ?').get(cliente_id);
  if (!cli) throw err('El cliente no existe');
  const t = recortar(texto, 1000);
  if (!t) throw err('Escribí la observación');
  const r = await db.prepare('INSERT INTO cc_observaciones (cliente_id, texto, usuario) VALUES (?, ?, ?)').run(cliente_id, t, usuario || null);
  return db.prepare('SELECT * FROM cc_observaciones WHERE id = ?').get(r.lastInsertRowid);
}

async function marcarObservacion(id, hecha, usuario, db = getDb()) {
  const o = await db.prepare('SELECT id FROM cc_observaciones WHERE id = ?').get(id);
  if (!o) { const e = new Error('La observación no existe'); e.status = 404; throw e; }
  if (hecha) await db.prepare("UPDATE cc_observaciones SET resuelta_at = datetime('now','localtime'), resuelta_por = ? WHERE id = ?").run(usuario || null, id);
  else await db.prepare('UPDATE cc_observaciones SET resuelta_at = NULL, resuelta_por = NULL WHERE id = ?').run(id);
  return db.prepare('SELECT * FROM cc_observaciones WHERE id = ?').get(id);
}

module.exports = {
  listarObservaciones, crearObservacion, marcarObservacion,
  vencePorPlazo, guardarPlazos,
  MEDIOS_RECLAMO, listarReclamos, crearReclamo, liquidacionesSinGecom, mandaGecom,
  DEBITOS, CREDITOS, LIBROS, MONEDA_LIBRO,
  registrarDebitoLiquidacion, crearComprobante, saldosPorCliente, pendientesCliente,
  historialCliente, obtenerComprobante, tipoCambioPara, guardarTipoCambio, listarTipoCambio,
};
