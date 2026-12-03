// Aumento de tarifa de un cliente (20/10/2026, pedido de Felipe).
//
// Marcelo está subiendo las tarifas cliente por cliente ("a este 7 %, a este 10 %"). Tocar
// el % general del cliente no alcanzaba: la mayoría ya tiene celdas propias en la matriz y
// precios por kilo, y el general no las pisa (y está bien que no las pise). Esto aplica UN
// porcentaje a todo lo que define el precio de venta del cliente, de una sola vez:
//
//   · clientes.tarifa_pct           (el % general)
//   · profit_overrides              (las celdas de % de las tres matrices, export e import)
//   · tarifa_kg_overrides           (los precios por kilo)
//
// QUÉ SIGNIFICA "SUBIR LA TARIFA 10 %": que el PRECIO DE VENTA del flete suba 10 %. Es lo
// que Marcelo le dice al cliente. Por eso:
//   · un precio por kilo pasa de 12,00 a 13,20 (× 1,10);
//   · un % de ganancia NO pasa de 50 a 60, sino de 50 a 65: el precio es flete × (1 + 50 %)
//     y tiene que quedar en flete × 1,50 × 1,10 = flete × 1,65. Sumarle 10 puntos al % solo
//     habría subido el precio un 6,7 %, y el cliente al que se le avisó "10 %" pagaría otra
//     cosa. La vista previa muestra las dos columnas (antes → después) para que se vea.
//
// Lo que NO toca: tramos, fuel propio, seguro propio (son costos y cortes, no precio), ni
// los envíos ya cargados (el precio de un envío queda como se cobró).
//
// Cada aumento aplicado queda registrado en tarifa_aumentos con la foto de antes y después,
// y el último se puede deshacer (restaura exactamente los valores de antes).
const { getDb } = require('../db');
const { SERVICIOS, TIPOS } = require('./profit.service');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function error400(msg) { const e = new Error(msg); e.status = 400; return e; }

// Valida el pedido: % entre -50 y +200 (negativo = bajar), distinto de 0; tablas = lista de
// { servicio, tipo } o null (todas).
function normalizarPedido(body = {}) {
  const pct = Number(body.pct);
  if (!Number.isFinite(pct) || pct === 0) throw error400('El porcentaje tiene que ser un número distinto de 0');
  if (pct < -50 || pct > 200) throw error400('El porcentaje tiene que estar entre -50 y 200');
  const general = body.general !== false;
  const kg = body.kg !== false;
  let tablas = null;
  if (Array.isArray(body.tablas)) {
    tablas = body.tablas.map((t) => ({ servicio: String(t.servicio || ''), tipo: String(t.tipo || '') }));
    for (const t of tablas) {
      if (!SERVICIOS.includes(t.servicio) || !TIPOS.includes(t.tipo)) throw error400(`Tabla inválida: ${t.servicio} ${t.tipo}`);
    }
  }
  return { pct, general, kg, tablas };
}

const nuevoPct = (p, factor) => r2(((1 + (Number(p) || 0) / 100) * factor - 1) * 100);
const nuevoKg = (precio, factor) => r2((Number(precio) || 0) * factor);
const tablaIncluida = (tablas, servicio, tipo) => !tablas || tablas.some((t) => t.servicio === servicio && t.tipo === tipo);

/**
 * Arma la vista previa: qué cambiaría y a qué valor. No escribe nada.
 */
async function previsualizar(clienteId, body) {
  const db = getDb();
  const cliente = await db.prepare('SELECT id, nombre, tarifa_pct FROM clientes WHERE id = ?').get(clienteId);
  if (!cliente) return null;
  const { pct, general, kg, tablas } = normalizarPedido(body);
  const factor = 1 + pct / 100;

  const filasPct = (await db.prepare(
    `SELECT id, servicio, tipo, zona, peso_min, peso_max, profit_pct FROM profit_overrides
     WHERE cliente_id = ? ORDER BY servicio, tipo, zona IS NOT NULL, zona, peso_min IS NOT NULL, peso_min`
  ).all(clienteId)).filter((f) => tablaIncluida(tablas, f.servicio, f.tipo))
    .map((f) => ({ ...f, antes: f.profit_pct, despues: nuevoPct(f.profit_pct, factor) }));
  const filasKg = kg ? (await db.prepare(
    `SELECT id, servicio, tipo, zona, peso_min, peso_max, precio_kg FROM tarifa_kg_overrides
     WHERE cliente_id = ? ORDER BY servicio, tipo, zona IS NOT NULL, zona, peso_min IS NOT NULL, peso_min`
  ).all(clienteId)).filter((f) => tablaIncluida(tablas, f.servicio, f.tipo))
    .map((f) => ({ ...f, antes: f.precio_kg, despues: nuevoKg(f.precio_kg, factor) })) : [];

  const generalAntes = Number(cliente.tarifa_pct) || 0;
  const cambiaGeneral = general && generalAntes > 0;
  // Resumen por tabla, para los tildes de la pantalla.
  const porTabla = [];
  for (const servicio of SERVICIOS) {
    for (const tipo of TIPOS) {
      const nPct = filasPct.filter((f) => f.servicio === servicio && f.tipo === tipo).length;
      const nKg = filasKg.filter((f) => f.servicio === servicio && f.tipo === tipo).length;
      porTabla.push({ servicio, tipo, celdas_pct: nPct, celdas_kg: nKg, incluida: tablaIncluida(tablas, servicio, tipo) });
    }
  }
  return {
    cliente: { id: cliente.id, nombre: cliente.nombre },
    pct, factor,
    general: { incluido: general, antes: generalAntes, despues: cambiaGeneral ? nuevoPct(generalAntes, factor) : generalAntes, cambia: cambiaGeneral },
    filas_pct: filasPct,
    filas_kg: filasKg,
    por_tabla: porTabla,
    total_cambios: (cambiaGeneral ? 1 : 0) + filasPct.length + filasKg.length,
  };
}

/**
 * Aplica el aumento en una transacción y lo deja registrado. Devuelve la foto aplicada.
 */
async function aplicar(clienteId, body, usuario) {
  const db = getDb();
  const prev = await previsualizar(clienteId, body);
  if (!prev) return null;
  if (!prev.total_cambios) throw error400('No hay nada que aumentar: el cliente no tiene % general, celdas ni precios por kilo en lo elegido');
  return db.transaction(async () => {
    if (prev.general.cambia) {
      await db.prepare('UPDATE clientes SET tarifa_pct = ? WHERE id = ?').run(prev.general.despues, clienteId);
    }
    for (const f of prev.filas_pct) {
      const r = await db.prepare('UPDATE profit_overrides SET profit_pct = ? WHERE id = ? AND cliente_id = ? AND profit_pct = ?').run(f.despues, f.id, clienteId, f.antes);
      if (!r.changes) throw new Error(`La celda ${f.servicio} ${f.tipo} z${f.zona ?? '-'} ${f.peso_min ?? '-'} cambió mientras se aplicaba; no se grabó nada`);
    }
    for (const f of prev.filas_kg) {
      const r = await db.prepare('UPDATE tarifa_kg_overrides SET precio_kg = ? WHERE id = ? AND cliente_id = ? AND precio_kg = ?').run(f.despues, f.id, clienteId, f.antes);
      if (!r.changes) throw new Error(`El precio por kilo ${f.servicio} ${f.tipo} z${f.zona ?? '-'} ${f.peso_min ?? '-'} cambió mientras se aplicaba; no se grabó nada`);
    }
    const detalle = JSON.stringify({
      general: prev.general,
      filas_pct: prev.filas_pct.map((f) => ({ id: f.id, servicio: f.servicio, tipo: f.tipo, zona: f.zona, peso_min: f.peso_min, peso_max: f.peso_max, antes: f.antes, despues: f.despues })),
      filas_kg: prev.filas_kg.map((f) => ({ id: f.id, servicio: f.servicio, tipo: f.tipo, zona: f.zona, peso_min: f.peso_min, peso_max: f.peso_max, antes: f.antes, despues: f.despues })),
    });
    const ins = await db.prepare(
      `INSERT INTO tarifa_aumentos (cliente_id, pct, cambios, usuario_id, usuario, detalle) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(clienteId, prev.pct, prev.total_cambios, usuario ? usuario.id : null, usuario ? usuario.usuario : null, detalle);
    return { ...prev, aumento_id: ins.lastInsertRowid };
  });
}

/** Historial de aumentos del cliente, el más nuevo primero. */
async function historial(clienteId) {
  const rows = await getDb().prepare(
    `SELECT id, pct, cambios, usuario, creado_en, revertido_en, revertido_por, revertido_nota FROM tarifa_aumentos
     WHERE cliente_id = ? ORDER BY id DESC LIMIT 100`
  ).all(clienteId);
  return rows;
}

/**
 * DESHACER UN AUMENTO.
 *
 * Hasta el 03/12/2026 se deshacía celda por celda buscándola por su id y exigiendo que TODAS
 * siguieran como las dejó el aumento; con una sola distinta no se deshacía nada. En la
 * práctica eso lo volvía inservible: al reorganizar tramos o volver a cargar una matriz las
 * celdas se borran y se crean de nuevo (otro id), y el aviso salía arriba de todo de la
 * pantalla, donde nadie lo veía. Caso real: PIO ALVAREZ, +4 % del 20/10 con 225 valores; al
 * querer sacarlo el 03/12 la matriz ya tenía 144 celdas y "el botón no surtía efecto".
 *
 * Ahora primero se arma un PLAN mirando la matriz de HOY, celda por celda:
 *   · restaurar: la celda sigue valiendo lo que dejó el aumento → vuelve al valor de antes.
 *     Se la reconoce por servicio/tipo/zona/peso, no por id; si el tramo se partió o se unió
 *     y todos los tramos viejos que pisa tenían el mismo antes→después, también.
 *   · ya: la celda ya vale lo de antes (alguien la volvió a mano).
 *   · cambiadas: vale otra cosa (se tocó después del aumento) → NO se toca, y se avisa cuál.
 *   · nuevas: no existía cuando se aplicó el aumento → no es parte de él, no se toca.
 *   · desaparecidas: estaban en el aumento y ya no existen → nada que hacer.
 * El modo de siempre (sin `parcial`) solo deshace si el plan es completo. Con `parcial` se
 * deshace lo que se puede y se deja escrito qué quedó sin tocar.
 */
const igual = (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.005;
const mismoNulo = (a, b) => (a == null && b == null) || (a != null && b != null && Number(a) === Number(b));
const hasta = (v) => (v == null ? Infinity : Number(v));
const nombreCelda = (f) => `${f.servicio} ${f.tipo} z${f.zona ?? '-'} ${f.peso_min ?? '-'} kg`;

function planTabla(registradas, actuales, campo) {
  const out = { restaurar: [], ya: [], cambiadas: [], nuevas: [], desaparecidas: [] };
  const usadas = new Set();
  for (const c of actuales) {
    const misma = registradas.filter((r) => r.servicio === c.servicio && r.tipo === c.tipo && mismoNulo(r.zona, c.zona));
    let r = null;
    let dudosa = false;
    if (c.peso_min == null) {
      // Celda sin peso (toda la tabla o toda la zona): la misma, sin vueltas.
      r = misma.find((x) => x.peso_min == null) || null;
      if (r) usadas.add(r);
    } else {
      // Celda con peso: se mira qué tramos del aumento pisa hoy. Si es el mismo tramo, es
      // uno solo; si los tramos se unieron o se partieron, sirve solo si todos decían lo mismo.
      const pisa = misma.filter((x) => x.peso_min != null && Number(c.peso_min) < hasta(x.peso_max) && Number(x.peso_min) < hasta(c.peso_max));
      pisa.forEach((x) => usadas.add(x));
      if (pisa.length && pisa.every((x) => igual(x.antes, pisa[0].antes) && igual(x.despues, pisa[0].despues))) r = pisa[0];
      else if (pisa.length) dudosa = true;
    }
    const actual = c[campo];
    const fila = { id: c.id, servicio: c.servicio, tipo: c.tipo, zona: c.zona, peso_min: c.peso_min, peso_max: c.peso_max, actual };
    if (dudosa) out.cambiadas.push({ ...fila, motivo: 'el tramo se reorganizó y los valores de antes no coinciden' });
    else if (!r) out.nuevas.push(fila);
    else if (igual(actual, r.despues)) out.restaurar.push({ ...fila, vuelve_a: r.antes });
    else if (igual(actual, r.antes)) out.ya.push(fila);
    else out.cambiadas.push({ ...fila, esperaba: r.despues, motivo: 'se cambió después del aumento' });
  }
  out.desaparecidas = registradas.filter((r) => !usadas.has(r)).map((r) => ({ servicio: r.servicio, tipo: r.tipo, zona: r.zona, peso_min: r.peso_min, peso_max: r.peso_max }));
  return out;
}

async function leerAumento(clienteId, aumentoId) {
  const db = getDb();
  const a = await db.prepare('SELECT * FROM tarifa_aumentos WHERE id = ? AND cliente_id = ?').get(aumentoId, clienteId);
  if (!a) return null;
  if (a.revertido_en) throw error400('Ese aumento ya fue deshecho');
  const ultimo = await db.prepare('SELECT id FROM tarifa_aumentos WHERE cliente_id = ? AND revertido_en IS NULL ORDER BY id DESC LIMIT 1').get(clienteId);
  if (!ultimo || ultimo.id !== a.id) throw error400('Solo se puede deshacer el último aumento del cliente');
  return a;
}

/** Qué pasaría al deshacer el aumento, con la matriz como está hoy. No escribe nada. */
async function planDeshacer(clienteId, aumentoId) {
  const db = getDb();
  const a = await leerAumento(clienteId, aumentoId);
  if (!a) return null;
  const d = JSON.parse(a.detalle);
  const pct = planTabla(d.filas_pct || [], await db.prepare('SELECT id, servicio, tipo, zona, peso_min, peso_max, profit_pct FROM profit_overrides WHERE cliente_id = ?').all(clienteId), 'profit_pct');
  const kg = planTabla(d.filas_kg || [], await db.prepare('SELECT id, servicio, tipo, zona, peso_min, peso_max, precio_kg FROM tarifa_kg_overrides WHERE cliente_id = ?').all(clienteId), 'precio_kg');
  let general = null;
  if (d.general && d.general.cambia) {
    const c = await db.prepare('SELECT tarifa_pct FROM clientes WHERE id = ?').get(clienteId);
    const actual = Number(c && c.tarifa_pct) || 0;
    general = { actual, vuelve_a: d.general.antes, estado: igual(actual, d.general.despues) ? 'restaurar' : (igual(actual, d.general.antes) ? 'ya' : 'cambiada') };
  }
  const n = (k) => pct[k].length + kg[k].length;
  const cambiadas = [...pct.cambiadas, ...kg.cambiadas].map((f) => ({ celda: nombreCelda(f), actual: f.actual, esperaba: f.esperaba, motivo: f.motivo }));
  if (general && general.estado === 'cambiada') cambiadas.unshift({ celda: '% general', actual: general.actual, esperaba: d.general.despues, motivo: 'se cambió después del aumento' });
  const resumen = {
    restaurar: n('restaurar') + (general && general.estado === 'restaurar' ? 1 : 0),
    ya: n('ya') + (general && general.estado === 'ya' ? 1 : 0),
    cambiadas: cambiadas.length,
    nuevas: n('nuevas'),
    desaparecidas: n('desaparecidas'),
  };
  return {
    aumento: { id: a.id, pct: a.pct, cambios: a.cambios, creado_en: a.creado_en },
    resumen,
    completo: resumen.cambiadas === 0 && resumen.desaparecidas === 0,
    cambiadas,
    _pct: pct, _kg: kg, _general: general,
  };
}

async function revertir(clienteId, aumentoId, usuario, opciones = {}) {
  const db = getDb();
  const plan = await planDeshacer(clienteId, aumentoId);
  if (!plan) return null;
  const { resumen } = plan;
  if (!plan.completo && !opciones.parcial) {
    const que = plan.cambiadas.slice(0, 3).map((c) => c.celda).join('; ');
    throw error400(`No se deshizo nada: la matriz cambió después del aumento (${resumen.cambiadas} valor(es) tocados a mano${que ? ': ' + que + (plan.cambiadas.length > 3 ? '…' : '') : ''}${resumen.desaparecidas ? `; ${resumen.desaparecidas} celda(s) del aumento ya no existen` : ''}). Se puede deshacer lo que sigue como lo dejó el aumento.`);
  }
  if (!resumen.restaurar) throw error400('No hay nada para volver atrás: ningún valor quedó como lo dejó el aumento. Si hace falta, corregí la matriz a mano.');
  return db.transaction(async () => {
    if (plan._general && plan._general.estado === 'restaurar') {
      await db.prepare('UPDATE clientes SET tarifa_pct = ? WHERE id = ?').run(plan._general.vuelve_a, clienteId);
    }
    for (const f of plan._pct.restaurar) {
      const r = await db.prepare('UPDATE profit_overrides SET profit_pct = ? WHERE id = ? AND cliente_id = ?').run(f.vuelve_a, f.id, clienteId);
      if (!r.changes) throw new Error(`La celda ${nombreCelda(f)} cambió mientras se deshacía; no se grabó nada`);
    }
    for (const f of plan._kg.restaurar) {
      const r = await db.prepare('UPDATE tarifa_kg_overrides SET precio_kg = ? WHERE id = ? AND cliente_id = ?').run(f.vuelve_a, f.id, clienteId);
      if (!r.changes) throw new Error(`El precio por kilo ${nombreCelda(f)} cambió mientras se deshacía; no se grabó nada`);
    }
    const nota = plan.completo ? null
      : `Parcial: volvieron ${resumen.restaurar} valor(es); ${resumen.cambiadas} no se tocaron porque se cambiaron después${resumen.desaparecidas ? `; ${resumen.desaparecidas} ya no existían` : ''}.`;
    await db.prepare(`UPDATE tarifa_aumentos SET revertido_en = datetime('now','localtime'), revertido_por = ?, revertido_nota = ? WHERE id = ?`).run(usuario ? usuario.usuario : null, nota, aumentoId);
    return { id: plan.aumento.id, pct: plan.aumento.pct, cambios: plan.aumento.cambios, revertido: true, parcial: !plan.completo, resumen, cambiadas: plan.cambiadas };
  });
}

/** El plan sin las listas internas, para la pantalla. */
async function vistaDeshacer(clienteId, aumentoId) {
  const plan = await planDeshacer(clienteId, aumentoId);
  if (!plan) return null;
  const { _pct, _kg, _general, ...publico } = plan;
  return publico;
}

module.exports = { previsualizar, aplicar, historial, revertir, vistaDeshacer, planTabla, nuevoPct, nuevoKg };
