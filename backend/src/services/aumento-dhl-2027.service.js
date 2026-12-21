// Aumento DHL 2027 a los clientes (17/12/2026, pedido de Felipe).
//
// El 17/12/2026 se le avisó a todos los clientes un aumento general del 7 % en DHL y UPS,
// expo e impo. DHL sube el 01/01/2027 (tablas 2027 del motor, ver DHL_2027_DESDE en
// shared/cotizador/cotizador-core.js). Igual que en UPS, la compra sube lo que dictó DHL y lo
// que falta para llegar al 7 % sale de la ganancia del cliente, no de un % sumado por fuera.
//
// La diferencia con UPS: DHL NO sube parejo. Hasta 50 kg la suba promedio por zona va de
// 5,6 % (Europa) a 7,5 % (EE. UU.); arriba de 50 kg la cuenta +50 sube 7,0 % justo. Por eso
// el ajuste es POR ZONA, y distinto hasta 50 kg y arriba de 50 kg (Felipe, 17/12/2026):
//
//   · factor de la zona = 1,07 ÷ (1 + suba promedio de DHL en esa zona y rango de peso).
//     La suba se MIDE contra el motor (31/12/2026 contra 01/01/2027), no está escrita a mano.
//   · donde DHL sube 7 % o más (EE. UU., Australia/África, casi todo lo de más de 50 kg) la
//     ganancia NO se baja: queda como está y el cliente ve lo que sube DHL.
//   · (1 + p) pasa a (1 + p) × factor, en la celda, zona, tabla o % general que hoy manda
//     para cada zona y tramo del cliente. El % GENERAL del cliente no se toca (también rige
//     para UPS): donde el precio de DHL sale del general o de la fila "toda la tabla" se
//     crea la fila de la ZONA con el valor ya ajustado, con la FECHA del valor que
//     reemplaza, para quedar en el mismo lugar de la regla "manda lo último que se cargó"
//     (profit.service → elegirCandidato).
//   · precio por kilo (DHL): × 1,07.
//   · ganancia 0 (venta a costo): no se toca y se informa.
//
// Antes de devolver el plan se COMPRUEBA en memoria, zona por zona y tramo por tramo, que
// con las filas nuevas el cliente queda exactamente con el % buscado. Si no da, el plan
// falla y a ese cliente no se le aplica nada.
//
// No toca UPS, tramos, fuel ni seguro propio, ni los envíos ya cargados. Los DOCUMENTOS no
// tienen ganancia propia (comparten la celda de 0 a 5 kg con los paquetes): siguen a su zona.
//
// Cada cliente queda con un registro en tarifa_aumentos (pct 7, usuario 'aumento-dhl-2027'):
// se ve en el historial del cliente y se puede deshacer desde su ficha.
const { getDb } = require('../db');
const core = require('../../../shared/cotizador/cotizador-core.js');
const profitService = require('./profit.service');

const MARCA = 'aumento-dhl-2027';
const PCT_CLIENTE = 7;
const TIPOS = ['export', 'import'];
const ZONAS = [1, 2, 3, 4, 5, 6];
const ANTES = '2026-12-31';
const DESPUES = core.DHL_2027_DESDE;
// Desde qué suba de DHL ya no se ajusta nada (6,95 % se anuncia como 7,0 %).
const SUBA_SIN_AJUSTE = 6.95;

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const r4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
const rangoDe = (tramo) => (Number(tramo.min) >= 50 ? 'alto' : 'bajo');

const PESOS = { bajo: [], alto: [] };
for (let p = 0.5; p <= 30; p += 0.5) PESOS.bajo.push(p);
for (let p = 31; p <= 50; p += 1) PESOS.bajo.push(p);
for (let p = 51; p <= 300; p += 1) PESOS.alto.push(p);

const fleteCosto = (tipo, zona, pf, fecha) => core.cotizarServicio('DHL', {
  pais: null, zonaOverride: zona, tipo, pf, fob: 0, fuelPct: 0, profitPct: 0, paraCosto: true,
  contenido: 'paquete', bultosProc: [{ dims: [10, 10, 10], pr: pf, pf }], fecha,
}).fleteBase;

const _subas = new Map();
/** Suba promedio (%) del flete de compra de DHL en una zona y rango de peso, medida en el motor. */
function subaDhl(tipo, zona, rango) {
  const k = `${tipo}|${zona}|${rango}`;
  if (!_subas.has(k)) {
    const ws = PESOS[rango];
    let s = 0;
    for (const w of ws) s += fleteCosto(tipo, zona, w, DESPUES) / fleteCosto(tipo, zona, w, ANTES) - 1;
    _subas.set(k, r2((s / ws.length) * 100));
  }
  return _subas.get(k);
}
/** Factor sobre el precio de venta del flete que va a la ganancia. Nunca menor que 1. */
function factorGanancia(tipo, zona, rango) {
  const suba = subaDhl(tipo, zona, rango);
  return suba >= SUBA_SIN_AJUSTE ? 1 : (1 + PCT_CLIENTE / 100) / (1 + suba / 100);
}
const factorKg = () => 1 + PCT_CLIENTE / 100;
const nuevoPct = (p, factor) => r2(((1 + (Number(p) || 0) / 100) * factor - 1) * 100);
const nuevoKg = (precio) => r2((Number(precio) || 0) * factorKg());

/** Tabla de factores, para mostrar. */
function tablaFactores() {
  const out = [];
  for (const tipo of TIPOS) for (const rango of ['bajo', 'alto']) for (const zona of ZONAS) {
    out.push({ tipo, rango, zona, suba: subaDhl(tipo, zona, rango), factor: r4(factorGanancia(tipo, zona, rango)) });
  }
  return out;
}

// Misma regla que profit.service → candidatosProfit + elegirCandidato, pero sobre filas en
// memoria. `filas` = Map "zona|peso_min" → { zona, peso_min, valor, desde } de un tipo de DHL.
const clave = (z, pm) => `${z ?? ''}|${pm ?? ''}`;
const indexar = (lista) => new Map(lista.map((f) => [clave(f.zona, f.peso_min), f]));
function resolver(filas, general, zona, tramo) {
  const f = (z, pm) => filas.get(clave(z, pm)) || null;
  const cands = [];
  const push = (fila, origen, prio) => { if (fila) cands.push({ profitPct: fila.valor, origen, prio, desde: fila.desde || null, fila }); };
  if (tramo) { push(f(zona, tramo.min), 'celda', 5); push(f(null, tramo.min), 'banda', 6); }
  push(f(zona, null), 'zona', 7);
  push(f(null, null), 'tabla', 8);
  cands.push({ profitPct: general.valor, origen: 'cliente', prio: 9, desde: general.desde || null, fila: null });
  return profitService.elegirCandidato(cands);
}

/** Plan de una tabla (DHL expo o impo) de un cliente. Puro: no lee ni escribe la base. */
function planTipo({ tipo, filasDb, general, tramos }) {
  const orig = filasDb.map((f) => ({ id: f.id, zona: f.zona ?? null, peso_min: f.peso_min ?? null, peso_max: f.peso_max ?? null, valor: Number(f.profit_pct) || 0, desde: f.vigente_desde || null }));
  const origIdx = indexar(orig);
  const estado = indexar(orig.map((f) => ({ ...f })));
  const buscar = (z, pm) => estado.get(clave(z, pm)) || null;
  const agregar = (f) => estado.set(clave(f.zona, f.peso_min), f);
  const aCosto = [];
  const deseado = new Map();   // "zona|min" → { valor, antes }
  for (const zona of ZONAS) for (const t of tramos) {
    const w = resolver(origIdx, general, zona, t);
    const antes = Number(w.profitPct) || 0;
    const factor = factorGanancia(tipo, zona, rangoDe(t));
    if (!(antes > 0)) aCosto.push({ servicio: 'DHL', tipo, zona, peso_min: t.min, peso_max: t.max });
    deseado.set(`${zona}|${t.min}`, { valor: antes > 0 ? nuevoPct(antes, factor) : antes, antes, ganador: w });
  }
  // Paso A — el nivel de la zona: la fila de la zona, la de "toda la tabla" o el % general.
  for (const zona of ZONAS) {
    const base = resolver(origIdx, general, zona, null);
    const antes = Number(base.profitPct) || 0;
    if (!(antes > 0)) continue;
    // Tramos a los que ese nivel les pone precio hoy, hasta 50 kg y arriba de 50 kg. La fila
    // de la zona toma el valor del grupo MÁS NUMEROSO y el otro grupo va en celdas: así se
    // crean las menos filas posibles (un cliente con tramos de medio kilo tiene 100 tramos
    // hasta 50 kg y 500 arriba; uno con los tramos de siempre, 8 y 1).
    const NIVEL = ['zona', 'tabla', 'cliente'];
    const cuenta = { bajo: 0, alto: 0 };
    for (const t of tramos) if (NIVEL.includes(deseado.get(`${zona}|${t.min}`).ganador.origen)) cuenta[rangoDe(t)]++;
    if (!cuenta.bajo && !cuenta.alto) continue;
    const factor = factorGanancia(tipo, zona, cuenta.alto > cuenta.bajo ? 'alto' : 'bajo');
    if (factor === 1) continue;
    const valor = nuevoPct(antes, factor);
    const fz = buscar(zona, null);
    if (fz) { fz.valor = valor; fz.desde = base.desde; fz.vuelve_a = antes; }
    else agregar({ id: null, zona, peso_min: null, peso_max: null, valor, desde: base.desde, vuelve_a: antes });
  }
  // Paso B — celda por celda: donde todavía no da el valor buscado, se fija en la celda.
  for (const zona of ZONAS) for (const t of tramos) {
    const d = deseado.get(`${zona}|${t.min}`);
    if (resolver(estado, general, zona, t).profitPct === d.valor) continue;
    const celda = buscar(zona, t.min);
    const eraLaQueMandaba = d.ganador.fila && d.ganador.fila.zona === zona && d.ganador.fila.peso_min === t.min;
    if (celda) { celda.valor = d.valor; if (!eraLaQueMandaba) celda.desde = d.ganador.desde; celda.vuelve_a = d.antes; }
    else agregar({ id: null, zona, peso_min: t.min, peso_max: t.max, valor: d.valor, desde: d.ganador.desde, vuelve_a: d.antes });
  }
  // Paso C — comprobación: con las filas nuevas, cada zona y tramo da lo buscado.
  for (const zona of ZONAS) for (const t of tramos) {
    const d = deseado.get(`${zona}|${t.min}`);
    const da = resolver(estado, general, zona, t).profitPct;
    if (da !== d.valor) throw new Error(`DHL ${tipo} zona ${zona} ${t.min} kg: debía quedar en ${d.valor} % y queda en ${da} %`);
  }
  const cambian = [];
  const nuevas = [];
  const porId = new Map(orig.map((f) => [f.id, f]));
  for (const f of estado.values()) {
    if (f.id == null) { nuevas.push({ servicio: 'DHL', tipo, zona: f.zona, peso_min: f.peso_min, peso_max: f.peso_max, antes: f.vuelve_a, despues: f.valor, vigente_desde: f.desde }); continue; }
    const o = porId.get(f.id);
    if (o.valor === f.valor && o.desde === f.desde) continue;
    // `antes_fila` es lo que la fila tenía guardado (para grabar con candado); `antes` es lo
    // que el cliente PAGABA ahí, que es a lo que tiene que volver "Deshacer".
    cambian.push({ id: f.id, servicio: 'DHL', tipo, zona: f.zona, peso_min: f.peso_min, peso_max: f.peso_max, antes_fila: o.valor, antes: f.vuelve_a, despues: f.valor, fecha_antes: o.desde, fecha_despues: f.desde });
  }
  return { cambian, nuevas, aCosto };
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
     WHERE cliente_id = ? AND servicio = 'DHL'`
  ).all(clienteId);
  const kgRows = await db.prepare(
    `SELECT id, servicio, tipo, zona, peso_min, peso_max, precio_kg FROM tarifa_kg_overrides
     WHERE cliente_id = ? AND servicio = 'DHL'
     ORDER BY tipo, zona IS NOT NULL, zona, peso_min IS NOT NULL, peso_min`
  ).all(clienteId);
  const tramos = await profitService.obtenerTramos(clienteId);
  const general = { valor: Number(cliente.tarifa_pct) || 0, desde: cliente.tarifa_pct_desde || null };

  const filasPct = [];
  const nuevas = [];
  const aCosto = [];
  for (const tipo of TIPOS) {
    const p = planTipo({ tipo, filasDb: pctRows.filter((f) => f.tipo === tipo), general, tramos });
    filasPct.push(...p.cambian); nuevas.push(...p.nuevas); aCosto.push(...p.aCosto);
  }
  const filasKg = kgRows.filter((f) => Number(f.precio_kg) > 0)
    .map((f) => ({ id: f.id, servicio: f.servicio, tipo: f.tipo, zona: f.zona, peso_min: f.peso_min, peso_max: f.peso_max, antes: f.precio_kg, despues: nuevoKg(f.precio_kg) }));
  const celdasTotales = TIPOS.length * ZONAS.length * tramos.length;

  return {
    cliente: { id: cliente.id, nombre: cliente.nombre, activo: cliente.activo ? 1 : 0, modo_tarifa: cliente.modo_tarifa, general: general.valor },
    ya_aplicado: ya ? { id: ya.id, creado_en: ya.creado_en } : null,
    filas_pct: filasPct,
    nuevas,
    filas_kg: filasKg,
    a_costo: aCosto,
    todo_a_costo: aCosto.length === celdasTotales && !filasKg.length,
    total_cambios: filasPct.length + nuevas.length + filasKg.length,
  };
}

/** Aplica el plan de un cliente en una transacción y lo deja registrado. */
async function aplicarCliente(clienteId) {
  const db = getDb();
  const plan = await planCliente(clienteId);
  if (!plan) return null;
  if (plan.ya_aplicado) return { ...plan, aplicado: false, motivo: `ya se le aplicó el ${plan.ya_aplicado.creado_en}` };
  if (!plan.total_cambios) return { ...plan, aplicado: false, motivo: 'no tiene nada de DHL para aumentar' };
  return db.transaction(async () => {
    const donde = (f) => `DHL ${f.tipo} z${f.zona ?? '-'} ${f.peso_min ?? '-'}`;
    for (const f of plan.filas_pct) {
      const r = await db.prepare('UPDATE profit_overrides SET profit_pct = ?, vigente_desde = ? WHERE id = ? AND cliente_id = ? AND profit_pct = ?')
        .run(f.despues, f.fecha_despues, f.id, clienteId, f.antes_fila);
      if (!r.changes) throw new Error(`Cliente ${clienteId}: la celda ${donde(f)} cambió mientras se aplicaba; no se grabó nada de este cliente`);
    }
    const creadas = [];
    for (const f of plan.nuevas) {
      const ins = await db.prepare(
        `INSERT INTO profit_overrides (cliente_id, servicio, tipo, zona, peso_min, peso_max, profit_pct, vigente_desde)
         VALUES (?, 'DHL', ?, ?, ?, ?, ?, ?)`
      ).run(clienteId, f.tipo, f.zona, f.peso_min, f.peso_max, f.despues, f.vigente_desde);
      creadas.push({ ...f, id: ins.lastInsertRowid });
    }
    for (const f of plan.filas_kg) {
      const r = await db.prepare('UPDATE tarifa_kg_overrides SET precio_kg = ? WHERE id = ? AND cliente_id = ? AND precio_kg = ?').run(f.despues, f.id, clienteId, f.antes);
      if (!r.changes) throw new Error(`Cliente ${clienteId}: el precio por kilo ${donde(f)} cambió mientras se aplicaba; no se grabó nada de este cliente`);
    }
    // Mismo formato que aumento-tarifa.service, para que el historial y "Deshacer" de la
    // ficha del cliente lo entiendan. "antes" es lo que el cliente pagaba en ese lugar.
    const fila = (f) => ({ id: f.id, servicio: f.servicio, tipo: f.tipo, zona: f.zona, peso_min: f.peso_min, peso_max: f.peso_max, antes: f.antes, despues: f.despues });
    const detalle = JSON.stringify({
      origen: MARCA,
      nota: 'Aumento DHL 2027: 7 % final al cliente, ajustado por zona (la compra sube lo que dictó DHL; el resto va a la ganancia; donde DHL sube 7 % o más la ganancia queda igual). Precios por kilo × 1,07.',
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

// ── Puente del 20/12/2026 al 31/12/2026 (Felipe, 21/12/2026) ────────────────────────────────
// A los clientes se les avisó el 7 % "desde el 20/12" para todo, pero DHL recién sube su tabla
// el 01/01/2027. Felipe: "que se empiece a cobrar ese 7 % pero mientras DHL no lo cobra que
// eso pase a ser ganancia de Nova". Entonces el aumento se APLICA desde el 20/12 (la matriz
// queda con los valores definitivos de 2027) y la ganancia se mira según la FECHA DEL ENVÍO:
//
//   · desde el 01/01/2027: lo que dice la matriz. Compra 2027 × (1 + p) × factor de la zona.
//   · del 20/12 al 31/12/2026: la compra todavía es la de 2026, así que la ganancia se lleva
//     el 7 % entero: (1 + p) × 1,07. El cliente paga 7,00 % más y todo eso es de Nova.
//   · antes del 20/12/2026 (un envío viejo que se carga o recalcula después): la ganancia de
//     antes del aumento, (1 + p). El cliente paga lo mismo que pagaba.
//   · precio por kilo: ya quedó × 1,07; solo se devuelve al de antes en envíos previos al 20/12.
//
// Solo corre para un cliente que tiene este aumento aplicado y sin deshacer, y solo si el valor
// que manda NO se cargó después del aumento: una tarifa que la oficina carga a mano después
// es lo que quieren cobrar tal cual, y no se toca. A costo (ganancia 0) no se toca nunca.
const PUENTE_DESDE = '2026-12-20';
const esFecha = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
// tarifa_aumentos.creado_en es hora LOCAL ('2026-12-21 10:31:02'); vigente_desde es ISO en UTC.
// creado_en no tiene milésimas: lo cargado en ese mismo segundo es de ANTES del aumento (+999 ms).
const aIsoUtc = (local) => { const d = new Date(String(local).replace(' ', 'T')); return Number.isNaN(d.getTime()) ? null : new Date(d.getTime() + 999).toISOString(); };

// Cliente SIN AUMENTO hasta una fecha (clientes.aumento_2027_desde; Felipe, 21/12/2026, por PIO
// ALVAREZ): hasta esa fecha paga lo mismo que pagaba. Si la fecha cae después del 01/01/2027,
// con la tabla de DHL ya subida, la ganancia baja lo que subió el total de su zona.
async function puente(r, { clienteId, tipo, zona, pesoFacturable, fecha }) {
  const { hoyLocal } = require('../utils/fecha');
  const f = esFecha(fecha) ? String(fecha) : hoyLocal();
  const esKg = r.modo === 'por_kg';
  if (esKg ? !(Number(r.precioKg) > 0) : !(Number(r.profitPct) > 0)) return r;
  const c = await getDb().prepare('SELECT aumento_2027_desde AS d FROM clientes WHERE id = ?').get(clienteId);
  const desde = c && esFecha(c.d) && c.d > PUENTE_DESDE ? c.d : PUENTE_DESDE;
  const sinAumento = f < desde;          // todavía no le rige el aumento
  if (!sinAumento && (f >= DESPUES || esKg)) return r;
  const ya = await getDb().prepare(
    'SELECT creado_en FROM tarifa_aumentos WHERE cliente_id = ? AND usuario = ? AND revertido_en IS NULL ORDER BY id DESC LIMIT 1'
  ).get(clienteId, MARCA);
  if (!ya) return r;
  const aplicado = aIsoUtc(ya.creado_en);
  if (r.desde && aplicado && String(r.desde) > aplicado) return r;   // cargado a mano después del aumento
  const marca = sinAumento ? (f < PUENTE_DESDE ? 'antes' : 'sin_aumento') : 'ventana';
  if (esKg) return { ...r, precioKg: r2(r.precioKg / factorKg()), puente_dhl: marca };
  // Con zona, el valor que manda ya lleva el factor de su zona y rango; sin zona sale de un
  // nivel que el aumento no toca (% general o "toda la tabla").
  const z = Number(zona);
  let factor = 1; let suba = 0;
  if (ZONAS.includes(z)) {
    const tramo = profitService.derivarTramo(await profitService.obtenerTramos(clienteId), pesoFacturable);
    const rango = tramo ? rangoDe(tramo) : (Number(pesoFacturable) > 50 ? 'alto' : 'bajo');
    factor = factorGanancia(tipo, z, rango);
    suba = subaDhl(tipo, z, rango);
  }
  // sin aumento: la de antes (y si la tabla ya es la 2027, además se descuenta su suba);
  // ventana 20/12–31/12: la de antes × 1,07.
  const mult = sinAumento ? 1 / (factor * (f >= DESPUES ? 1 + suba / 100 : 1)) : factorKg() / factor;
  if (mult === 1) return r;
  return { ...r, profitPct: Math.max(0, r2(((1 + Number(r.profitPct) / 100) * mult - 1) * 100)), puente_dhl: marca };
}

/** Ids de los clientes a recorrer. */
async function clientesARecorrer() {
  const db = getDb();
  return (await db.prepare('SELECT id FROM clientes ORDER BY id').all()).map((c) => c.id);
}

module.exports = {
  MARCA, PCT_CLIENTE, SUBA_SIN_AJUSTE, subaDhl, factorGanancia, factorKg, nuevoPct, nuevoKg, tablaFactores,
  resolver, planTipo, planCliente, aplicarCliente, clientesARecorrer, puente, PUENTE_DESDE,
};
