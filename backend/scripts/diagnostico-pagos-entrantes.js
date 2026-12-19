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
  console.log(`Cobros de Mercado Pago mirados: ${filas.length}`);
  console.log(`  con nombre del que pagó: ${conNombre}`);
  console.log(`  con CUIT o DNI del que pagó: ${conDoc}`);
  console.log(`  transferencias desde un banco: ${deBanco}`);
  console.log(`  sin poder leer el detalle: ${ilegibles}`);
  console.log(`  tipos: ${Object.entries(tipos).map(([k, v]) => `${k}=${v}`).join(' ')}`);
  console.log(`  campos del titular en transferencias: ${[...campos].join(' ') || '(ninguno)'}`);
});
