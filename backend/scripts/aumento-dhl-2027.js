#!/usr/bin/env node
/**
 * aumento-dhl-2027.js — el 7 % de DHL a todos los clientes (17/12/2026, pedido de Felipe).
 *
 * DHL sube el 01/01/2027 (ya cargado en el motor con esa fecha). No sube parejo: según la
 * zona y el peso va de 5,6 % a 7,5 %. A cada cliente se le sube la ganancia de DHL, ZONA POR
 * ZONA, lo justo para que termine pagando 7 % más de flete; donde DHL ya sube 7 % o más la
 * ganancia queda como está. Los precios por kilo de DHL suben 7 %. La cuenta y los casos
 * especiales están explicados en src/services/aumento-dhl-2027.service.js.
 *
 *   node scripts/aumento-dhl-2027.js                 → SOLO MUESTRA qué cambiaría (no escribe)
 *   node scripts/aumento-dhl-2027.js --csv <archivo> → además guarda el detalle en un CSV
 *   node scripts/aumento-dhl-2027.js --aplicar       → lo aplica (antes hace una copia de la base)
 *
 * SE APLICA DESDE EL 20/12/2026 (Felipe, 21/12/2026): a los clientes se les avisó el 7 % desde
 * el 20/12 para todo. La matriz queda con los valores definitivos de 2027 y el sistema mira la
 * fecha de cada envío: del 20/12 al 31/12 cobra 7 % justo sobre la tarifa 2026 (todo ganancia
 * de Nova, DHL todavía no subió) y desde el 01/01 pasa solo al ajuste por zona. Un envío con
 * fecha anterior al 20/12 sigue con el precio de antes. El 01/01 no hay que hacer nada.
 * --aplicar se niega a correr antes del 20/12/2026 (--igual lo fuerza). Se puede correr más
 * de una vez: al cliente que ya lo tiene aplicado no lo vuelve a tocar.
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

const hoyISO = require('../src/utils/fecha').hoyLocal;   // NOVA_HOY lo fija en las pruebas
const SENTIDO = { export: 'expo', import: 'impo' };
const NOMBRE_ZONA = { 1: 'Brasil, Chile, Uruguay', 2: 'Colombia, Perú, Caribe', 3: 'EE. UU., México, Canadá', 4: 'Europa', 5: 'China, Japón, India', 6: 'Australia, África, Medio Oriente' };
const donde = (f) => (f.zona == null && f.peso_min == null ? 'toda la tabla'
  : `${f.zona == null ? 'todas las zonas' : 'zona ' + f.zona}${f.peso_min == null ? '' : ` · ${f.peso_min}–${f.peso_max == null ? 'más' : f.peso_max} kg`}`);
const rango = (vals) => { const a = Math.min(...vals), b = Math.max(...vals); return a === b ? String(a) : `${a} a ${b}`; };

(async () => {
  const PUENTE_DESDE = require('../src/services/aumento-dhl-2027.service').PUENTE_DESDE;
  if (APLICAR && !IGUAL && hoyISO() < PUENTE_DESDE) {
    console.error(`✗ Hoy es ${hoyISO()} y el 7 % de DHL se cobra desde el ${PUENTE_DESDE}. No se aplicó nada. (--igual lo fuerza.)`);
    process.exit(1);
  }
  if (APLICAR) {
    // Copia de la base ANTES de escribir, abierta y verificada (el mismo script del deploy).
    const sello = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 17) + '-' + process.pid;
    const destino = path.join(path.dirname(config.dbPath), `antes-aumento-dhl-2027-${sello}.db`);
    execFileSync('node', [path.join(__dirname, 'copia-previa.js'), config.dbPath, destino], { stdio: 'inherit' });
    console.log(`Copia de la base antes de aplicar: ${destino}\n`);
  }
  await initDb();
  const db = getDb();
  const svc = require('../src/services/aumento-dhl-2027.service');

  const ids = await svc.clientesARecorrer();
  const filasCsv = [['cliente_id', 'cliente', 'activo', 'sentido', 'donde', 'tipo_de_valor', 'antes', 'despues', 'nota']];
  const tot = { clientes: 0, conCambios: 0, pct: 0, nuevas: 0, kg: 0, aCosto: 0, todoACosto: 0, yaAplicado: 0, aplicados: 0, errores: 0 };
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
      if (p.todo_a_costo) { tot.todoACosto++; if (p.cliente.activo) lineas.push(`⚠ ${p.cliente.nombre} (#${id}): DHL a costo (ganancia 0 %), no se toca`); }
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
    const base = [id, p.cliente.nombre, p.cliente.activo];
    for (const f of p.filas_pct) filasCsv.push([...base, SENTIDO[f.tipo], donde(f), '% ganancia', f.antes, f.despues, f.antes_fila !== f.antes ? 'la fila estaba pisada por otro valor más nuevo' : '']);
    for (const f of p.nuevas) filasCsv.push([...base, SENTIDO[f.tipo], donde(f), '% ganancia', f.antes, f.despues, 'fila nueva: antes tomaba un valor más general']);
    for (const f of p.filas_kg) filasCsv.push([...base, SENTIDO[f.tipo], donde(f), 'USD por kilo', f.antes, f.despues, '']);
  }

  console.log(APLICAR ? 'AUMENTO DHL 2027 — APLICADO\n' : 'AUMENTO DHL 2027 — VISTA PREVIA (no se escribió nada)\n');
  console.log('Cuánto sube DHL y cuánto se ajusta la ganancia (ejemplo: una ganancia de 50 %):');
  const F = svc.tablaFactores();
  for (const tipo of ['export', 'import']) for (const rg of ['bajo', 'alto']) {
    console.log(`  ${SENTIDO[tipo]} ${rg === 'bajo' ? 'hasta 50 kg' : 'más de 50 kg'}:`);
    for (const f of F.filter((x) => x.tipo === tipo && x.rango === rg)) {
      console.log(`    zona ${f.zona} (${NOMBRE_ZONA[f.zona]}): DHL sube ${f.suba.toFixed(2)} % · ${f.factor === 1 ? 'la ganancia queda igual' : `50 % pasa a ${svc.nuevoPct(50, svc.factorGanancia(f.tipo, f.zona, f.rango))} %`}`);
    }
  }
  console.log(`  precio por kilo × ${svc.factorKg().toFixed(2)}\n`);
  if (hoyISO() < core.DHL_2027_DESDE) {
    console.log(`Hasta el 31/12/2026 DHL todavía no subió: el cliente paga 7,00 % más sobre la tarifa 2026 y todo`);
    console.log(`ese 7 % es ganancia de Nova (una ganancia de 50 % cobra como ${svc.nuevoPct(50, 1.07)} %). Desde el 01/01/2027 pasa solo a`);
    console.log('los valores de arriba. Los envíos con fecha anterior al 20/12/2026 siguen con el precio de antes.\n');
  }
  for (const l of lineas) console.log(l);
  console.log('\n' + '─'.repeat(60));
  console.log(`Clientes revisados: ${tot.clientes} · con cambios: ${tot.conCambios}${APLICAR ? ` · aplicados ahora: ${tot.aplicados}` : ''} · ya aplicados antes: ${tot.yaAplicado}`);
  console.log(`Valores: ${tot.pct} filas de % que cambian · ${tot.nuevas} filas nuevas (por zona) · ${tot.kg} precios por kilo`);
  console.log(`Clientes con todo DHL a costo (0 %), sin tocar: ${tot.todoACosto} · con alguna parte a costo: ${tot.aCosto - tot.todoACosto}${tot.errores ? ` · ERRORES: ${tot.errores}` : ''}`);
  // Para decidir qué hacer con los documentos (suben 8,1 % en expo y no tienen ganancia propia).
  try {
    const doc = await db.prepare(
      `SELECT COUNT(*) AS n FROM envios WHERE courier = 'DHL' AND tipo_envio = 'exportacion' AND tipo_paquete = 'd' AND fecha >= '2026-01-01'`
    ).get();
    const todos = await db.prepare(`SELECT COUNT(*) AS n FROM envios WHERE courier = 'DHL' AND tipo_envio = 'exportacion' AND fecha >= '2026-01-01'`).get();
    console.log(`Documentos DHL de exportación cargados en 2026: ${doc.n} de ${todos.n} envíos DHL de exportación`);
  } catch { /* dato informativo: si la consulta no corre, no importa */ }
  if (CSV) {
    const esc = (v) => { const s = String(v ?? ''); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    fs.writeFileSync(CSV, '\ufeff' + filasCsv.map((r) => r.map(esc).join(';')).join('\n') + '\n');
    console.log(`Detalle: ${CSV} (${filasCsv.length - 1} renglones)`);
  }
  if (db && typeof db.close === 'function') { try { await db.close(); } catch { /* nada */ } }
  process.exit(tot.errores ? 1 : 0);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
