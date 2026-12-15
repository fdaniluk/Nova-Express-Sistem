#!/usr/bin/env node
/**
 * aumento-ups-2027.js — el 7 % de UPS a todos los clientes (15/12/2026, pedido de Felipe).
 *
 * UPS sube el 20/12/2026 (expo +6 %, impo +5 %; ya cargado en el motor con esa fecha). A
 * cada cliente se le sube la ganancia de UPS lo justo para que termine pagando 7 % más de
 * flete, y los precios por kilo de UPS suben 7 %. La cuenta y los casos especiales están
 * explicados en src/services/aumento-ups-2027.service.js.
 *
 *   node scripts/aumento-ups-2027.js                 → SOLO MUESTRA qué cambiaría (no escribe)
 *   node scripts/aumento-ups-2027.js --csv <archivo> → además guarda el detalle en un CSV
 *   node scripts/aumento-ups-2027.js --aplicar       → lo aplica (antes hace una copia de la base)
 *
 * --aplicar se niega a correr antes del 20/12/2026 (las tablas nuevas todavía no rigen y el
 * cliente pagaría de más con la tarifa vieja); --igual lo fuerza. Se puede correr más de
 * una vez: al cliente que ya lo tiene aplicado no lo vuelve a tocar.
 * Se deshace cliente por cliente desde su ficha (Matriz de tarifas → Último aumento → Deshacer).
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const config = require('../src/config');
const { initDb, getDb } = require('../src/db');
const core = require('../../shared/cotizador/cotizador-core.js');

const args = process.argv.slice(2);
const APLICAR = args.includes('--aplicar');
const IGUAL = args.includes('--igual');
const iCsv = args.indexOf('--csv');
const CSV = iCsv >= 0 ? args[iCsv + 1] : null;

const hoyISO = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const NOMBRE = { UPS_EXP: 'Expedited', UPS_SAVER: 'Saver' };
const SENTIDO = { export: 'expo', import: 'impo' };
const donde = (f) => (f.zona == null && f.peso_min == null ? 'toda la tabla'
  : `${f.zona == null ? 'todas las zonas' : 'zona ' + f.zona}${f.peso_min == null ? '' : ` · ${f.peso_min}–${f.peso_max == null ? 'más' : f.peso_max} kg`}`);
const rango = (vals) => { const a = Math.min(...vals), b = Math.max(...vals); return a === b ? String(a) : `${a} a ${b}`; };

(async () => {
  if (APLICAR && !IGUAL && hoyISO() < core.UPS_2027_DESDE) {
    console.error(`✗ Hoy es ${hoyISO()} y la tarifa UPS 2027 rige desde el ${core.UPS_2027_DESDE}. No se aplicó nada.`);
    console.error('  Aplicarlo antes le cobraría al cliente el aumento sobre la tarifa vieja. (--igual lo fuerza.)');
    process.exit(1);
  }
  if (APLICAR) {
    // Copia de la base ANTES de escribir, abierta y verificada (el mismo script del deploy).
    const sello = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 17) + '-' + process.pid;
    const destino = path.join(path.dirname(config.dbPath), `antes-aumento-ups-2027-${sello}.db`);
    execFileSync('node', [path.join(__dirname, 'copia-previa.js'), config.dbPath, destino], { stdio: 'inherit' });
    console.log(`Copia de la base antes de aplicar: ${destino}\n`);
  }
  await initDb();
  const db = getDb();
  const svc = require('../src/services/aumento-ups-2027.service');

  const ids = await svc.clientesARecorrer();
  const filasCsv = [['cliente_id', 'cliente', 'activo', 'servicio', 'sentido', 'donde', 'tipo_de_valor', 'antes', 'despues', 'nota']];
  const tot = { clientes: 0, conCambios: 0, pct: 0, nuevas: 0, kg: 0, aCosto: 0, yaAplicado: 0, aplicados: 0, errores: 0 };
  const lineas = [];
  for (const id of ids) {
    let p;
    try {
      p = APLICAR ? await svc.aplicarCliente(id) : await svc.planCliente(id);
    } catch (e) {
      tot.errores++; lineas.push(`✗ cliente ${id}: ${e.message}`); continue;
    }
    if (!p) continue;
    tot.clientes++;
    if (p.ya_aplicado) { tot.yaAplicado++; lineas.push(`· ${p.cliente.nombre} (#${id}): ya aplicado el ${p.ya_aplicado.creado_en}, no se toca`); continue; }
    if (p.a_costo.length) tot.aCosto++;
    if (!p.total_cambios) {
      if (p.a_costo.length && p.cliente.activo) lineas.push(`⚠ ${p.cliente.nombre} (#${id}): UPS a costo (ganancia 0 %), no se toca`);
      continue;
    }
    tot.conCambios++; tot.pct += p.filas_pct.length; tot.nuevas += p.nuevas.length; tot.kg += p.filas_kg.length;
    if (APLICAR && p.aplicado) tot.aplicados++;
    const partes = [];
    for (const tipo of ['export', 'import']) {
      const pc = [...p.filas_pct, ...p.nuevas].filter((f) => f.tipo === tipo);
      if (pc.length) partes.push(`${SENTIDO[tipo]} ganancia ${rango(pc.map((f) => f.antes))} % → ${rango(pc.map((f) => f.despues))} % (${pc.length})`);
      const kg = p.filas_kg.filter((f) => f.tipo === tipo);
      if (kg.length) partes.push(`${SENTIDO[tipo]} por kilo ${rango(kg.map((f) => f.antes))} → ${rango(kg.map((f) => f.despues))} (${kg.length})`);
    }
    lineas.push(`${APLICAR ? '✓' : '·'} ${p.cliente.nombre} (#${id})${p.cliente.activo ? '' : ' [inactivo]'}: ${partes.join(' | ')}${p.a_costo.length ? ` | ⚠ ${p.a_costo.length} a costo sin tocar` : ''}`);
    for (const a of p.avisos) lineas.push(`    ⚠ ${a}`);
    const base = [id, p.cliente.nombre, p.cliente.activo];
    for (const f of p.filas_pct) filasCsv.push([...base, NOMBRE[f.servicio], SENTIDO[f.tipo], donde(f), '% ganancia', f.antes, f.despues, f.desde_general !== undefined ? 'tomaba el % general' : '']);
    for (const f of p.nuevas) filasCsv.push([...base, NOMBRE[f.servicio], SENTIDO[f.tipo], donde(f), '% ganancia', f.antes, f.despues, 'fila nueva: antes usaba el % general']);
    for (const f of p.filas_kg) filasCsv.push([...base, NOMBRE[f.servicio], SENTIDO[f.tipo], donde(f), 'USD por kilo', f.antes, f.despues, '']);
    for (const f of p.a_costo) filasCsv.push([...base, NOMBRE[f.servicio], SENTIDO[f.tipo], donde(f), '% ganancia', 0, 0, `a costo (${f.donde}): no se toca`]);
  }

  console.log(APLICAR ? 'AUMENTO UPS 2027 — APLICADO\n' : 'AUMENTO UPS 2027 — VISTA PREVIA (no se escribió nada)\n');
  console.log(`Ganancia: × ${svc.factorGanancia('export').toFixed(6)} en expo y × ${svc.factorGanancia('import').toFixed(6)} en impo · precio por kilo × ${svc.factorKg().toFixed(2)}\n`);
  for (const l of lineas) console.log(l);
  console.log('\n' + '─'.repeat(60));
  console.log(`Clientes revisados: ${tot.clientes} · con cambios: ${tot.conCambios}${APLICAR ? ` · aplicados ahora: ${tot.aplicados}` : ''} · ya aplicados antes: ${tot.yaAplicado}`);
  console.log(`Valores: ${tot.pct} celdas de % · ${tot.nuevas} filas nuevas (clientes que usaban el % general) · ${tot.kg} precios por kilo`);
  console.log(`Clientes con algo de UPS a costo (0 %), sin tocar: ${tot.aCosto}${tot.errores ? ` · ERRORES: ${tot.errores}` : ''}`);
  if (CSV) {
    const esc = (v) => { const s = String(v ?? ''); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    fs.writeFileSync(CSV, '﻿' + filasCsv.map((r) => r.map(esc).join(';')).join('\n') + '\n');
    console.log(`Detalle: ${CSV} (${filasCsv.length - 1} renglones)`);
  }
  if (db && typeof db.close === 'function') { try { await db.close(); } catch { /* nada */ } }
  process.exit(tot.errores ? 1 : 0);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
