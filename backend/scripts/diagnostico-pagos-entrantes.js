#!/usr/bin/env node
// Solo lectura (19/12/2026). Cuenta qué datos del pagador trae Mercado Pago en los cobros que
// ya entraron, para saber si el sistema puede reconocer de quién son. No muestra nombres,
// documentos ni importes: solo cantidades y los NOMBRES de los campos que manda Mercado Pago.
const path = require('path');
const sqlite3 = require('sqlite3');
const { pagadorDe } = require('../src/services/mercadopago.service');
const archivo = process.env.DB_PATH || path.join(__dirname, '..', '..', 'database', 'nova.db');
const db = new sqlite3.Database(archivo, sqlite3.OPEN_READONLY);
db.all("SELECT estado, nombre_emisor, cuit_emisor, crudo FROM pagos_entrantes WHERE fuente = 'mercadopago' ORDER BY id DESC LIMIT 300", (e, filas) => {
  if (e) { console.log('No se pudo leer:', e.message); process.exit(1); }
  const campos = new Set(); const tipos = {};
  let deBanco = 0; let conNombre = 0; let conDoc = 0; let ilegibles = 0;
  for (const f of filas) {
    let nombre = f.nombre_emisor; let doc = f.cuit_emisor;
    try {
      const p = JSON.parse(f.crudo);
      const extra = pagadorDe(p);
      nombre = nombre || extra.nombre; doc = doc || extra.cuit;
      tipos[p.operation_type || '?'] = (tipos[p.operation_type || '?'] || 0) + 1;
      const b = (((p.point_of_interaction || {}).transaction_data || {}).bank_info || {}).payer;
      if (b) { deBanco++; for (const k of Object.keys(b)) campos.add(b[k] && typeof b[k] === 'object' ? `${k}{${Object.keys(b[k]).join(',')}}` : k); }
    } catch (x) { ilegibles++; }
    if (nombre) conNombre++;
    if (doc) conDoc++;
  }
  // Forma de cada dato que puede decir quién pagó: cuántos cobros lo traen cargado y cómo es
  // (cantidad de dígitos, o "texto"). Nunca el valor.
  const INTERESA = /payer|ident|name|holder|owner|cuit|doc|account|bank|descrip|reference|additional|collector/i;
  const formas = {};
  const forma = (v) => (typeof v === 'number' ? 'número' : typeof v === 'boolean' ? 'sí/no'
    : /^\d+$/.test(v) ? `${v.length} dígitos` : /\d{7,}/.test(v) ? 'texto con número largo' : 'texto');
  const andar = (o, ruta, tipo) => {
    if (o === null || o === undefined || o === '') return;
    if (Array.isArray(o)) { o.forEach((x) => andar(x, `${ruta}[]`, tipo)); return; }
    if (typeof o === 'object') { for (const k of Object.keys(o)) andar(o[k], ruta ? `${ruta}.${k}` : k, tipo); return; }
    if (!INTERESA.test(ruta)) return;
    const clave = `${tipo} · ${ruta}`;
    formas[clave] = formas[clave] || {};
    formas[clave][forma(o)] = (formas[clave][forma(o)] || 0) + 1;
  };
  for (const f of filas) { try { const p = JSON.parse(f.crudo); andar(p, '', p.operation_type || '?'); } catch (x) { /* ya contado */ } }
  console.log('Datos cargados por tipo de cobro (cuántos cobros y qué forma tienen):');
  for (const k of Object.keys(formas).sort()) console.log(`  ${k}: ${Object.entries(formas[k]).map(([a, b]) => `${b} × ${a}`).join(', ')}`);
  console.log('');
  // Un renglón por movimiento: si entró o salió. "yo" es la cuenta que más veces aparece cobrando.
  const { idCobra, idPaga } = require('../src/services/mercadopago.service');
  const cuenta = {};
  const leidos = filas.map((f) => { try { return { f, p: JSON.parse(f.crudo) }; } catch (x) { return null; } }).filter(Boolean);
  for (const { p } of leidos) for (const id of [idCobra(p), idPaga(p)]) if (id) cuenta[id] = (cuenta[id] || 0) + 1;
  const yo = Object.keys(cuenta).sort((a, b) => cuenta[b] - cuenta[a])[0];
  console.log('Movimiento por movimiento (del más nuevo al más viejo):');
  for (const { f, p } of leidos) {
    const b = (((p.point_of_interaction || {}).transaction_data || {}).bank_info) || {};
    const quien = (id) => (!id ? 'no dice' : String(id) === String(yo) ? 'NOVA' : 'otro');
    console.log(`  $ ${p.transaction_amount} · ${p.operation_type} · cobra: ${quien(idCobra(p))} · paga: ${quien(idPaga(p))}`
      + ` · banco: titular que paga ${b.payer && b.payer.long_name ? 'sí' : 'no'}, titular que cobra ${b.collector && b.collector.long_name ? 'sí' : 'no'}`
      + `${b.payer && b.collector && b.payer.long_name && b.payer.long_name === b.collector.long_name ? ' (el mismo)' : ''} · en el sistema: ${f.estado}`);
  }
  console.log('');
  console.log(`Cobros de Mercado Pago mirados: ${filas.length}`);
  console.log(`  con nombre del que pagó: ${conNombre}`);
  console.log(`  con CUIT o DNI del que pagó: ${conDoc}`);
  console.log(`  transferencias desde un banco: ${deBanco}`);
  console.log(`  sin poder leer el detalle: ${ilegibles}`);
  console.log(`  tipos: ${Object.entries(tipos).map(([k, v]) => `${k}=${v}`).join(' ')}`);
  console.log(`  campos del titular en transferencias: ${[...campos].join(' ') || '(ninguno)'}`);
});
