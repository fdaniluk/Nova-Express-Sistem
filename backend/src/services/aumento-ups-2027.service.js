// Aumento UPS 2027 a los clientes (15/12/2026, pedido de Felipe).
//
// UPS sube el 20/12/2026: exportación +6,00 % e importación +5,00 % (tablas 2027 del motor,
// ver UPS_2027_DESDE en shared/cotizador/cotizador-core.js). A los clientes se les anuncia
// 7 % FINAL sobre su tarifa de UPS, en expo y en impo, a TODOS, incluidos los que tienen
// precio fijo por kilo (Felipe, 15/12/2026). La oficina pidió (10/12/2026) que la compra suba
// lo que dictó UPS y que lo que falta para llegar al 7 % salga de la ganancia del cliente,
// no de un % sumado por fuera. Entonces:
//
//   · celda de % de ganancia (UPS):  (1 + p) pasa a (1 + p) × 1,07 ÷ 1,06 en exportación
//                                    y a (1 + p) × 1,07 ÷ 1,05 en importación.
//     flete nuevo × (1 + p nuevo) = flete viejo × (1 + p) × 1,07  → el cliente ve 7 %.
//   · precio por kilo (UPS):         × 1,07 (no depende de la tabla de UPS).
//   · % GENERAL del cliente:         NO se toca, porque también rige para DHL. Donde el
//     precio de UPS de un cliente sale de su % general, se crea (o corrige) la fila "toda la
//     tabla" de esa tabla de UPS con el general ya aumentado. Esa fila hereda la FECHA del
//     valor que reemplaza, para quedar en el mismo lugar de la regla "manda lo último que se
//     cargó" (profit.service → elegirCandidato): gana y pierde contra las mismas celdas que
//     antes, solo que vale 7 % más.
//   · ganancia 0 (venta a costo):    no se toca y se informa. Subirla la sacaría del freno
//     de "venta a costo" del 14/12/2026.
//
// No toca DHL, tramos, fuel ni seguro propio, ni los envíos ya cargados.
//
// Cada cliente queda con un registro en tarifa_aumentos (pct 7, usuario 'aumento-ups-2027'),
// con la foto de antes y después: es el mismo registro que usa "Aumentar tarifa", así que se
// ve en el historial del cliente y se puede deshacer desde su ficha.
const { getDb } = require('../db');

const MARCA = 'aumento-ups-2027';
const PCT_CLIENTE = 7;
const SUBA_UPS = { export: 6, import: 5 };
const SERVICIOS_UPS = ['UPS_EXP', 'UPS_SAVER'];
const TIPOS = ['export', 'import'];

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
// Factor sobre el PRECIO DE VENTA del flete que hay que meter en la ganancia.
const factorGanancia = (tipo) => (1 + PCT_CLIENTE / 100) / (1 + SUBA_UPS[tipo] / 100);
const factorKg = () => 1 + PCT_CLIENTE / 100;
const nuevoPct = (p, tipo) => r2(((1 + (Number(p) || 0) / 100) * factorGanancia(tipo) - 1) * 100);
const nuevoKg = (precio) => r2((Number(precio) || 0) * factorKg());

// Entre la fila "toda la tabla" y el % general, cuál manda hoy. Misma regla que
// profit.service → elegirCandidato: si alguno tiene fecha, solo compiten los que tienen
// fecha y gana el más nuevo; a igual fecha (o sin fechas) gana la fila de la tabla.
function mandaTablaOGeneral(tablaRow, general) {
  const cands = [];
  if (tablaRow) cands.push({ origen: 'tabla', valor: Number(tablaRow.profit_pct) || 0, desde: tablaRow.vigente_desde || null });
  cands.push({ origen: 'general', valor: Number(general.valor) || 0, desde: general.desde || null });
  const conFecha = cands.filter((c) => c.desde);
  const pool = conFecha.length ? conFecha : cands;
  pool.sort((a, b) => {
    if (conFecha.length && a.desde !== b.desde) return a.desde < b.desde ? 1 : -1;
    return a.origen === 'tabla' ? -1 : 1;
  });
  return pool[0];
}

/**
 * Qué cambiaría en un cliente. No escribe nada.
 * @returns {Promise<object|null>} null si el cliente no existe.
 */
async function planCliente(clienteId) {
  const db = getDb();
  const cliente = await db.prepare(
    `SELECT id, COALESCE(NULLIF(nombre_nova, ''), nombre) AS nombre, tarifa_pct, tarifa_pct_desde, modo_tarifa, activo
     FROM clientes WHERE id = ?`
  ).get(clienteId);
  if (!cliente) return null;
  const ya = await db.prepare(
    'SELECT id, creado_en FROM tarifa_aumentos WHERE cliente_id = ? AND usuario = ? AND revertido_en IS NULL ORDER BY id DESC LIMIT 1'
  ).get(clienteId, MARCA);

  const pctRows = await db.prepare(
    `SELECT id, servicio, tipo, zona, peso_min, peso_max, profit_pct, vigente_desde FROM profit_overrides
     WHERE cliente_id = ? AND servicio IN ('UPS_EXP', 'UPS_SAVER')
     ORDER BY servicio, tipo, zona IS NOT NULL, zona, peso_min IS NOT NULL, peso_min`
  ).all(clienteId);
  const kgRows = await db.prepare(
    `SELECT id, servicio, tipo, zona, peso_min, peso_max, precio_kg FROM tarifa_kg_overrides
     WHERE cliente_id = ? AND servicio IN ('UPS_EXP', 'UPS_SAVER')
     ORDER BY servicio, tipo, zona IS NOT NULL, zona, peso_min IS NOT NULL, peso_min`
  ).all(clienteId);

  const general = { valor: Number(cliente.tarifa_pct) || 0, desde: cliente.tarifa_pct_desde || null };
  const esTabla = (f) => f.zona == null && f.peso_min == null;
  const filasPct = [];   // celdas que existen y cambian de valor
  const nuevas = [];     // filas "toda la tabla" que hay que crear
  const aCosto = [];     // lo que queda en 0 % y no se toca
  const avisos = [];

  for (const servicio of SERVICIOS_UPS) {
    for (const tipo of TIPOS) {
      const filas = pctRows.filter((f) => f.servicio === servicio && f.tipo === tipo);
      const tablaRow = filas.find(esTabla) || null;
      // Celdas, bandas y zonas: cada una sube sobre su propio valor.
      for (const f of filas.filter((x) => !esTabla(x))) {
        if (!(Number(f.profit_pct) > 0)) { aCosto.push({ servicio, tipo, zona: f.zona, peso_min: f.peso_min, peso_max: f.peso_max, donde: 'celda' }); continue; }
        filasPct.push({ id: f.id, servicio, tipo, zona: f.zona, peso_min: f.peso_min, peso_max: f.peso_max, antes: f.profit_pct, despues: nuevoPct(f.profit_pct, tipo) });
      }
      // El nivel de abajo: la fila "toda la tabla" o el % general, el que mande hoy.
      const manda = mandaTablaOGeneral(tablaRow, general);
      if (!(manda.valor > 0)) {
        aCosto.push({ servicio, tipo, zona: null, peso_min: null, peso_max: null, donde: manda.origen === 'tabla' ? 'toda la tabla' : '% general' });
        continue;
      }
      const despues = nuevoPct(manda.valor, tipo);
      if (tablaRow && manda.origen === 'tabla') {
        filasPct.push({ id: tablaRow.id, servicio, tipo, zona: null, peso_min: null, peso_max: null, antes: tablaRow.profit_pct, despues });
      } else if (tablaRow) {
        // Hay fila de tabla pero hoy la pisa el % general (se cargó después): la fila pasa a
        // valer el general aumentado y toma su fecha, para seguir en el mismo lugar.
        filasPct.push({ id: tablaRow.id, servicio, tipo, zona: null, peso_min: null, peso_max: null, antes: tablaRow.profit_pct, despues, fecha_antes: tablaRow.vigente_desde || null, fecha_despues: manda.desde, desde_general: manda.valor });
        avisos.push(`${servicio} ${tipo}: la fila "toda la tabla" (${tablaRow.profit_pct} %) hoy está pisada por el % general (${manda.valor} %); pasa a ${despues} %`);
      } else {
        nuevas.push({ servicio, tipo, zona: null, peso_min: null, peso_max: null, antes: manda.valor, despues, vigente_desde: manda.desde });
      }
    }
  }
  const filasKg = kgRows.filter((f) => Number(f.precio_kg) > 0)
    .map((f) => ({ id: f.id, servicio: f.servicio, tipo: f.tipo, zona: f.zona, peso_min: f.peso_min, peso_max: f.peso_max, antes: f.precio_kg, despues: nuevoKg(f.precio_kg) }));

  return {
    cliente: { id: cliente.id, nombre: cliente.nombre, activo: cliente.activo ? 1 : 0, modo_tarifa: cliente.modo_tarifa, general: general.valor },
    ya_aplicado: ya ? { id: ya.id, creado_en: ya.creado_en } : null,
    filas_pct: filasPct,
    nuevas,
    filas_kg: filasKg,
    a_costo: aCosto,
    avisos,
    total_cambios: filasPct.length + nuevas.length + filasKg.length,
  };
}

/** Aplica el plan de un cliente en una transacción y lo deja registrado. */
async function aplicarCliente(clienteId) {
  const db = getDb();
  const plan = await planCliente(clienteId);
  if (!plan) return null;
  if (plan.ya_aplicado) return { ...plan, aplicado: false, motivo: `ya se le aplicó el ${plan.ya_aplicado.creado_en}` };
  if (!plan.total_cambios) return { ...plan, aplicado: false, motivo: 'no tiene nada de UPS para aumentar' };
  return db.transaction(async () => {
    for (const f of plan.filas_pct) {
      const r = f.fecha_despues !== undefined
        ? await db.prepare('UPDATE profit_overrides SET profit_pct = ?, vigente_desde = ? WHERE id = ? AND cliente_id = ? AND profit_pct = ?').run(f.despues, f.fecha_despues, f.id, clienteId, f.antes)
        : await db.prepare('UPDATE profit_overrides SET profit_pct = ? WHERE id = ? AND cliente_id = ? AND profit_pct = ?').run(f.despues, f.id, clienteId, f.antes);
      if (!r.changes) throw new Error(`Cliente ${clienteId}: la celda ${f.servicio} ${f.tipo} z${f.zona ?? '-'} ${f.peso_min ?? '-'} cambió mientras se aplicaba; no se grabó nada de este cliente`);
    }
    const creadas = [];
    for (const f of plan.nuevas) {
      const ins = await db.prepare(
        `INSERT INTO profit_overrides (cliente_id, servicio, tipo, zona, peso_min, peso_max, profit_pct, vigente_desde)
         VALUES (?, ?, ?, NULL, NULL, NULL, ?, ?)`
      ).run(clienteId, f.servicio, f.tipo, f.despues, f.vigente_desde);
      creadas.push({ ...f, id: ins.lastInsertRowid });
    }
    for (const f of plan.filas_kg) {
      const r = await db.prepare('UPDATE tarifa_kg_overrides SET precio_kg = ? WHERE id = ? AND cliente_id = ? AND precio_kg = ?').run(f.despues, f.id, clienteId, f.antes);
      if (!r.changes) throw new Error(`Cliente ${clienteId}: el precio por kilo ${f.servicio} ${f.tipo} z${f.zona ?? '-'} ${f.peso_min ?? '-'} cambió mientras se aplicaba; no se grabó nada de este cliente`);
    }
    // Mismo formato que aumento-tarifa.service, para que el historial y "Deshacer" de la
    // ficha del cliente lo entiendan. Las filas creadas van con su "antes" = el % general que
    // regía: deshacer las deja valiendo eso, que es el mismo precio de antes.
    // La fila que estaba pisada por el % general queda mandando (toma su fecha): "Deshacer"
    // tiene que devolverla a lo que el cliente PAGABA (el general), no a su valor viejo.
    const fila = (f) => ({ id: f.id, servicio: f.servicio, tipo: f.tipo, zona: f.zona, peso_min: f.peso_min, peso_max: f.peso_max, antes: f.desde_general !== undefined ? f.desde_general : f.antes, despues: f.despues });
    const detalle = JSON.stringify({
      origen: MARCA,
      nota: 'Aumento UPS 2027: 7 % final al cliente (UPS sube 6 % expo y 5 % impo; el resto va a la ganancia). Precios por kilo × 1,07.',
      general: { incluido: false, antes: plan.cliente.general, despues: plan.cliente.general, cambia: false },
      filas_pct: [...plan.filas_pct.map(fila), ...creadas.map(fila)],
      filas_kg: plan.filas_kg.map(fila),
      creadas: creadas.map((f) => f.id),
    });
    const ins = await db.prepare(
      'INSERT INTO tarifa_aumentos (cliente_id, pct, cambios, usuario_id, usuario, detalle) VALUES (?, ?, ?, NULL, ?, ?)'
    ).run(clienteId, PCT_CLIENTE, plan.total_cambios, MARCA, detalle);
    return { ...plan, aplicado: true, aumento_id: ins.lastInsertRowid };
  });
}

/** Ids de los clientes a recorrer: todos los que tienen algo que defina su precio. */
async function clientesARecorrer() {
  const db = getDb();
  return (await db.prepare('SELECT id FROM clientes ORDER BY id').all()).map((c) => c.id);
}

// ── Envíos con fecha anterior al 20/12/2026 (Felipe, 21/12/2026) ────────────────────────────
// El aumento se aplicó el 21/12 y la oficina siguió liquidando la semana anterior. Un envío
// con fecha previa al 20/12 que se carga o se recalcula después cotiza con la tabla vieja de
// UPS (va por fecha) y tiene que llevar también la ganancia de ANTES: (1 + p) ÷ factor, y el
// precio por kilo ÷ 1,07. Solo para un cliente con este aumento aplicado y sin deshacer, y
// solo si el valor que manda no se cargó a mano después del aumento.
const esFecha = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
// tarifa_aumentos.creado_en es hora LOCAL ('2026-12-21 10:31:02'); vigente_desde es ISO en UTC.
// creado_en no tiene milésimas: lo cargado en ese mismo segundo es de ANTES del aumento (+999 ms).
const aIsoUtc = (local) => { const d = new Date(String(local).replace(' ', 'T')); return Number.isNaN(d.getTime()) ? null : new Date(d.getTime() + 999).toISOString(); };
const DESDE = '2026-12-20';   // = UPS_2027_DESDE del motor
/** Desde qué fecha de envío le rige el aumento 2027 a un cliente (clientes.aumento_2027_desde). */
async function aumentoDesde(clienteId) {
  const c = await getDb().prepare('SELECT aumento_2027_desde AS d FROM clientes WHERE id = ?').get(clienteId);
  return c && esFecha(c.d) && c.d > DESDE ? c.d : DESDE;
}
// Cliente SIN AUMENTO hasta una fecha (Felipe, 21/12/2026: "PIO ALVAREZ no se le aplica ningún
// aumento hasta el 1 de enero"): hasta esa fecha paga lo mismo que pagaba. Como la tabla de UPS
// ya subió el 20/12, del 20/12 a esa fecha la ganancia baja lo que subió el total:
// (1 + p nuevo) ÷ 1,07 = (1 + p de antes) ÷ 1,06 en expo (÷ 1,05 en impo). Nunca menos que 0.
async function puente(r, { clienteId, servicio, tipo, fecha }) {
  if (!SERVICIOS_UPS.includes(servicio)) return r;
  const f = esFecha(fecha) ? String(fecha) : require('../utils/fecha').hoyLocal();
  const esKg = r.modo === 'por_kg';
  if (esKg ? !(Number(r.precioKg) > 0) : !(Number(r.profitPct) > 0)) return r;
  const desde = await aumentoDesde(clienteId);
  if (f >= desde) return r;
  const ya = await getDb().prepare(
    'SELECT creado_en FROM tarifa_aumentos WHERE cliente_id = ? AND usuario = ? AND revertido_en IS NULL ORDER BY id DESC LIMIT 1'
  ).get(clienteId, MARCA);
  if (!ya) return r;
  const aplicado = aIsoUtc(ya.creado_en);
  if (r.desde && aplicado && String(r.desde) > aplicado) return r;
  const marca = f < DESDE ? 'antes' : 'sin_aumento';
  if (esKg) return { ...r, precioKg: r2(r.precioKg / factorKg()), puente_ups: marca };
  const div = f < DESDE ? factorGanancia(tipo) : factorKg();
  return { ...r, profitPct: Math.max(0, r2(((1 + Number(r.profitPct) / 100) / div - 1) * 100)), puente_ups: marca };
}

module.exports = {
  puente, aumentoDesde,
  MARCA, PCT_CLIENTE, SUBA_UPS, factorGanancia, factorKg, nuevoPct, nuevoKg,
  mandaTablaOGeneral, planCliente, aplicarCliente, clientesARecorrer,
};
