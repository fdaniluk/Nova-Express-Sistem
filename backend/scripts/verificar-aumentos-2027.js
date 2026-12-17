#!/usr/bin/env node
/**
 * verificar-aumentos-2027.js — control final de los aumentos de UPS y DHL, cliente por cliente
 * (17/12/2026, pedido de Felipe: "asegurate de que todo se vaya a cobrar de la manera correcta").
 *
 * NO TOCA LA BASE REAL. Hace una copia en una carpeta temporal y trabaja ahí:
 *   1. Sobre la copia, cotiza el flete de venta de CADA cliente con la tarifa de hoy
 *      (UPS al 19/12/2026, DHL al 31/12/2026): cada servicio, expo e impo, las 6 zonas y
 *      una docena de pesos. Usa las mismas funciones que el sistema para decidir qué
 *      ganancia o precio por kilo le toca (resolverTarifaVenta) y el mismo motor.
 *   2. Le aplica a la copia los dos aumentos (aumento-ups-2027 y aumento-dhl-2027).
 *   3. Vuelve a cotizar todo con la tarifa nueva (UPS al 20/12/2026, DHL al 01/01/2027).
 *   4. Compara, cliente por cliente, cuánto sube lo que paga y dice si está donde debe:
 *        · UPS con ganancia: 7 % (hasta 7,35 % arriba de 31,5 kg, donde UPS sube un poco más)
 *        · UPS y DHL por kilo: 7 %
 *        · DHL con ganancia: entre 6,2 y 8,1 % según zona y peso (DHL no sube parejo)
 *        · a costo (ganancia 0): sube lo que sube la tabla, y se informa
 *   5. Borra la copia.
 *
 *   cd backend && node scripts/verificar-aumentos-2027.js            → resumen
 *   cd backend && node scripts/verificar-aumentos-2027.js --detalle  → además una línea por cliente
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const args = process.argv.slice(2);
const FECHAS = { antes: { UPS: '2026-12-19', DHL: '2026-12-31' }, despues: { UPS: '2026-12-20', DHL: '2027-01-01' } };
const PESOS = [0.5, 2, 5, 8, 12, 18, 25, 32, 40, 50, 60, 100];
const SERVICIOS = [['DHL', 'DHL', 'DHL'], ['UPS_EXP', 'UPS_EXP', 'UPS'], ['UPS_SAVER', 'UPS_SAV', 'UPS']];   // [matriz, motor, courier]
const TIPOS = ['export', 'import'];
// Saver a España e Italia tiene tabla propia: se prueba aparte, por país.
const PAISES_APARTE = [['UPS_SAVER', 'UPS_SAV', 'UPS', 'export', 'España'], ['UPS_SAVER', 'UPS_SAV', 'UPS', 'export', 'Italia']];

// ── Fase "medir": corre como proceso aparte, con DB_PATH apuntando a la copia ─────────────
async function medir(cuando, salida) {
  const { initDb, getDb } = require('../src/db');
  const core = require('../../shared/cotizador/cotizador-core.js');
  const profitService = require('../src/services/profit.service');
  await initDb();
  const db = getDb();
  const clientes = await db.prepare(`SELECT id, COALESCE(NULLIF(nombre_nova, ''), nombre) AS nombre, activo, tarifa_pct FROM clientes ORDER BY id`).all();
  const out = { clientes: [], generales: {} };
  const cotizar = async (cli, matriz, motor, courier, tipo, zona, pais, pf) => {
    const zonaEf = pais ? core.resolverZona(pais, courier === 'DHL' ? 'DHL' : 'UPS', tipo) : zona;
    const t = await profitService.resolverTarifaVenta({ clienteId: cli.id, servicio: matriz, tipo, zona: zonaEf, pesoFacturable: pf, avisar: false });
    if (!t) return null;
    const r = core.cotizarServicio(motor, {
      pais: pais || null, zonaOverride: pais ? undefined : zona, tipo, pf, fob: 0, fuelPct: 0,
      profitPct: t.profitPct, precioKgVenta: t.precioKg, contenido: 'paquete',
      bultosProc: [{ dims: [10, 10, 10], pr: pf, pf }], fecha: FECHAS[cuando][courier],
    });
    if (!r || !(r.conGan > 0)) return null;
    return [Math.round(r.conGan * 10000) / 10000, t.modo === 'por_kg' ? 'kg' : (Number(t.profitPct) > 0 ? 'pct' : 'costo'), t.modo === 'por_kg' ? t.precioKg : t.profitPct];
  };
  for (const cli of clientes) {
    out.generales[cli.id] = cli.tarifa_pct;
    const filas = {};
    for (const [matriz, motor, courier] of SERVICIOS) for (const tipo of TIPOS) for (let zona = 1; zona <= 6; zona++) for (const pf of PESOS) {
      const v = await cotizar(cli, matriz, motor, courier, tipo, zona, null, pf);
      if (v) filas[`${matriz}|${tipo}|z${zona}|${pf}`] = v;
    }
    for (const [matriz, motor, courier, tipo, pais] of PAISES_APARTE) for (const pf of PESOS) {
      const v = await cotizar(cli, matriz, motor, courier, tipo, null, pais, pf);
      if (v) filas[`${matriz}|${tipo}|${pais}|${pf}`] = v;
    }
    out.clientes.push({ id: cli.id, nombre: cli.nombre, activo: cli.activo ? 1 : 0, filas });
  }
  fs.writeFileSync(salida, JSON.stringify(out));
  try { await db.close(); } catch { /* nada */ }
  process.exit(0);
}

// ── Comparación ──────────────────────────────────────────────────────────────────────────
// Qué suba se acepta en cada caso (en %). Fuera de eso el cliente queda marcado para revisar.
function esperado(servicio, modo, pf) {
  if (modo === 'kg') return [6.8, 7.2];                       // precio por kilo × 1,07 (redondeo a centavos)
  if (servicio === 'DHL') return modo === 'costo' ? [5.4, 7.8] : [6.2, 8.1];
  if (modo === 'costo') return [4.95, 6.35];                  // UPS a costo: lo que sube la tabla
  return pf > 31.5 ? [6.95, 7.35] : [6.95, 7.05];             // UPS con ganancia: 7 %
}

function comparar(A, D) {
  const res = [];
  const dPorId = new Map(D.clientes.map((c) => [c.id, c]));
  for (const ca of A.clientes) {
    const cd = dPorId.get(ca.id);
    const r = { id: ca.id, nombre: ca.nombre, activo: ca.activo, n: 0, mal: [], costo: { UPS: 0, DHL: 0 }, conPrecio: { UPS: 0, DHL: 0 }, rango: {}, cambioModo: 0 };
    for (const [k, [va, ma]] of Object.entries(ca.filas)) {
      const [servicio, tipo, donde, pfTxt] = k.split('|');
      const courier = servicio === 'DHL' ? 'DHL' : 'UPS';
      const d = cd && cd.filas[k];
      r.n++;
      if (!d) { r.mal.push(`${k}: después no cotiza`); continue; }
      const [vd, md, pd] = d;
      if (ma !== md) { r.cambioModo++; r.mal.push(`${k}: antes ${ma}, después ${md}`); continue; }
      const suba = (vd / va - 1) * 100;
      if (ma === 'costo') r.costo[courier]++; else r.conPrecio[courier]++;
      const clave = `${courier} ${ma}`;
      const rg = r.rango[clave] || (r.rango[clave] = [99, -99]);
      rg[0] = Math.min(rg[0], suba); rg[1] = Math.max(rg[1], suba);
      const [mn, mx] = esperado(servicio, ma, Number(pfTxt));
      if (suba < mn - 1e-9 || suba > mx + 1e-9) r.mal.push(`${servicio} ${tipo} ${donde} ${pfTxt} kg (${ma === 'kg' ? 'por kilo ' + pd : ma === 'costo' ? 'a costo' : 'ganancia ' + pd + ' %'}): sube ${suba.toFixed(2)} %, se esperaba ${mn} a ${mx}`);
    }
    for (const k of Object.keys((cd && cd.filas) || {})) if (!ca.filas[k]) r.mal.push(`${k}: antes no cotizaba y después sí`);
    r.generalCambio = A.generales[ca.id] !== D.generales[ca.id];
    if (r.generalCambio) r.mal.push(`el % general cambió de ${A.generales[ca.id]} a ${D.generales[ca.id]}`);
    res.push(r);
  }
  return res;
}

(async () => {
  if (args[0] === '--fase') return medir(args[1], args[2]);
  const DETALLE = args.includes('--detalle');
  const config = require('../src/config');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-aumentos-'));
  const copia = path.join(dir, 'copia.db');
  const limpiar = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* nada */ } };
  process.on('exit', limpiar);
  const yo = __filename;
  const correr = (script, extra, env = {}) => {
    const r = spawnSync('node', [script, ...extra], { env: { ...process.env, DB_PATH: copia, ...env }, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (r.status !== 0) { console.error(`✗ Falló ${path.basename(script)} ${extra.join(' ')}:\n${(r.stdout || '').slice(-1500)}\n${(r.stderr || '').slice(-1500)}`); process.exit(1); }
    return r.stdout;
  };

  console.log('CONTROL FINAL — aumentos UPS y DHL 2027, cliente por cliente');
  console.log('(trabaja sobre una copia temporal; la base real no se toca)\n');
  execFileSync('node', [path.join(__dirname, 'copia-previa.js'), config.dbPath, copia], { stdio: 'ignore' });
  console.log('1. Cotizando a todos los clientes con la tarifa de hoy…');
  correr(yo, ['--fase', 'antes', path.join(dir, 'antes.json')]);
  console.log('2. Aplicando los dos aumentos sobre la copia…');
  const ups = correr(path.join(__dirname, 'aumento-ups-2027.js'), ['--aplicar', '--igual']);
  const dhl = correr(path.join(__dirname, 'aumento-dhl-2027.js'), ['--aplicar', '--igual']);
  const pie = (t) => t.split('\n').filter((l) => /^Clientes revisados|^Valores:|^Clientes con/.test(l)).map((l) => '     ' + l).join('\n');
  console.log('   UPS:\n' + pie(ups) + '\n   DHL:\n' + pie(dhl));
  console.log('3. Cotizando a todos los clientes con la tarifa nueva…');
  correr(yo, ['--fase', 'despues', path.join(dir, 'despues.json')]);
  const A = JSON.parse(fs.readFileSync(path.join(dir, 'antes.json'), 'utf8'));
  const D = JSON.parse(fs.readFileSync(path.join(dir, 'despues.json'), 'utf8'));
  const res = comparar(A, D);

  const f2 = (n) => n.toFixed(2);
  const rg = (r, k) => (r.rango[k] ? `${f2(r.rango[k][0])} a ${f2(r.rango[k][1])} %` : null);
  const mal = res.filter((r) => r.mal.length);
  const tot = { cot: 0, ups: [99, -99], upsKg: [99, -99], dhl: [99, -99], dhlKg: [99, -99] };
  const junta = (acc, r, k) => { if (r.rango[k]) { acc[0] = Math.min(acc[0], r.rango[k][0]); acc[1] = Math.max(acc[1], r.rango[k][1]); } };
  for (const r of res) { tot.cot += r.n; junta(tot.ups, r, 'UPS pct'); junta(tot.upsKg, r, 'UPS kg'); junta(tot.dhl, r, 'DHL pct'); junta(tot.dhlKg, r, 'DHL kg'); }
  const par = (a) => (a[0] > a[1] ? 'no hay' : `${f2(a[0])} a ${f2(a[1])} %`);
  const todoCosto = (r, c) => r.costo[c] > 0 && r.conPrecio[c] === 0;
  const parteCosto = (r, c) => r.costo[c] > 0 && r.conPrecio[c] > 0;

  console.log('\n' + '═'.repeat(64));
  console.log(`Clientes controlados: ${res.length} · cotizaciones comparadas: ${tot.cot}`);
  console.log(`Lo que sube el flete que paga el cliente:`);
  console.log(`  UPS con ganancia:   ${par(tot.ups)}`);
  console.log(`  UPS por kilo:       ${par(tot.upsKg)}`);
  console.log(`  DHL con ganancia:   ${par(tot.dhl)}`);
  console.log(`  DHL por kilo:       ${par(tot.dhlKg)}`);
  console.log(`A costo (ganancia 0, sube solo lo de la tabla):`);
  console.log(`  UPS entero: ${res.filter((r) => todoCosto(r, 'UPS')).length} clientes · UPS una parte: ${res.filter((r) => parteCosto(r, 'UPS')).length}`);
  console.log(`  DHL entero: ${res.filter((r) => todoCosto(r, 'DHL')).length} clientes · DHL una parte: ${res.filter((r) => parteCosto(r, 'DHL')).length}`);
  const parte = res.filter((r) => parteCosto(r, 'UPS') || parteCosto(r, 'DHL'));
  if (parte.length) console.log(`  Con una parte a costo: ${parte.map((r) => `${r.nombre} (#${r.id}: ${[parteCosto(r, 'UPS') ? `UPS ${r.costo.UPS}` : null, parteCosto(r, 'DHL') ? `DHL ${r.costo.DHL}` : null].filter(Boolean).join(', ')})`).join(' · ')}`);
  if (DETALLE) {
    console.log('\nCliente por cliente:');
    for (const r of res) {
      const p = [];
      for (const k of ['UPS pct', 'UPS kg', 'UPS costo', 'DHL pct', 'DHL kg', 'DHL costo']) if (r.rango[k]) p.push(`${k.replace('pct', 'ganancia').replace('kg', 'por kilo').replace('costo', 'a costo')} ${rg(r, k)}`);
      console.log(`  ${r.mal.length ? '✗' : '✓'} ${r.nombre} (#${r.id})${r.activo ? '' : ' [inactivo]'}: ${p.join(' | ') || 'sin cotizaciones'}`);
    }
  }
  console.log('\n' + '═'.repeat(64));
  if (!mal.length) {
    console.log(`✓ TODO BIEN: los ${res.length} clientes quedan cobrando lo que corresponde. Ninguno fuera de lo esperado.`);
  } else {
    console.log(`✗ PARA REVISAR: ${mal.length} cliente(s) con algo fuera de lo esperado.`);
    for (const r of mal) {
      console.log(`  ${r.nombre} (#${r.id}): ${r.mal.length} caso(s)`);
      for (const m of r.mal.slice(0, 6)) console.log(`     · ${m}`);
      if (r.mal.length > 6) console.log(`     · … y ${r.mal.length - 6} más`);
    }
  }
  console.log('La base real no se tocó: los aumentos se aplicaron solo en la copia, que ya se borró.');
  limpiar();
  process.exit(mal.length ? 1 : 0);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
