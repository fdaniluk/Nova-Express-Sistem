#!/usr/bin/env node
/**
 * verificar-aumentos-2027.js — control final de los aumentos de UPS y DHL, cliente por cliente
 * (17/12/2026, pedido de Felipe: "asegurate de que todo se vaya a cobrar de la manera correcta";
 * 21/12/2026: el 7 % de DHL se cobra desde el 20/12 y los envíos anteriores no cambian).
 *
 * NO TOCA LA BASE REAL. Hace una copia en una carpeta temporal y trabaja ahí:
 *   1. Sobre la copia, cotiza el flete de venta de CADA cliente para un envío con fecha
 *      19/12/2026 (antes de los aumentos): cada servicio, expo e impo, las 6 zonas y una docena
 *      de pesos. Usa las mismas funciones que el sistema (resolverTarifaVenta) y el mismo motor.
 *   2. Le aplica a la copia los aumentos que falten (aumento-ups-2027 y aumento-dhl-2027).
 *   3. Vuelve a cotizar todo tres veces, con fecha de envío 19/12/2026, 21/12/2026 y 01/01/2027.
 *   4. Compara, cliente por cliente:
 *        · envío del 19/12: tiene que pagar LO MISMO que antes (se liquida la semana anterior)
 *        · envío del 21/12: UPS 7 % (hasta 7,35 % arriba de 31,5 kg); DHL 7,00 % justo
 *          (la tabla de DHL todavía no subió: todo a la ganancia); por kilo 7 %
 *        · envío del 01/01: UPS igual; DHL entre 6,2 y 8,1 % según zona y peso
 *        · a costo (ganancia 0): sube solo lo que sube la tabla, y se informa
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
const FECHAS = { antes: '2026-12-19', viejo: '2026-12-19', puente: '2026-12-21', enero: '2027-01-01' };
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
  const clientes = await db.prepare(`SELECT id, COALESCE(NULLIF(nombre_nova, ''), nombre) AS nombre, activo, tarifa_pct, aumento_2027_desde FROM clientes ORDER BY id`).all();
  const out = { clientes: [], generales: {} };
  const cotizar = async (cli, matriz, motor, courier, tipo, zona, pais, pf) => {
    const zonaEf = pais ? core.resolverZona(pais, courier === 'DHL' ? 'DHL' : 'UPS', tipo) : zona;
    const t = await profitService.resolverTarifaVenta({ clienteId: cli.id, servicio: matriz, tipo, zona: zonaEf, pesoFacturable: pf, avisar: false, fecha: FECHAS[cuando] });
    if (!t) return null;
    const r = core.cotizarServicio(motor, {
      pais: pais || null, zonaOverride: pais ? undefined : zona, tipo, pf, fob: 0, fuelPct: 0,
      profitPct: t.profitPct, precioKgVenta: t.precioKg, contenido: 'paquete',
      bultosProc: [{ dims: [10, 10, 10], pr: pf, pf }], fecha: FECHAS[cuando],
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
    out.clientes.push({ id: cli.id, nombre: cli.nombre, activo: cli.activo ? 1 : 0, sinAumentoHasta: cli.aumento_2027_desde || null, filas });
  }
  fs.writeFileSync(salida, JSON.stringify(out));
  try { await db.close(); } catch { /* nada */ }
  process.exit(0);
}

// ── Comparación ──────────────────────────────────────────────────────────────────────────
// Qué suba se acepta en cada caso (en %). Fuera de eso el cliente queda marcado para revisar.
function esperado(cuando, servicio, modo, pf) {
  if (cuando === 'viejo') return [-0.02, 0.02];                // envío anterior al 20/12: igual que antes
  if (modo === 'kg') return [6.8, 7.2];                        // precio por kilo × 1,07 (redondeo a centavos)
  if (servicio === 'DHL') {
    if (cuando === 'puente') return modo === 'costo' ? [-0.001, 0.001] : [6.97, 7.03];   // DHL todavía no subió
    return modo === 'costo' ? [5.4, 7.8] : [6.2, 8.1];
  }
  if (modo === 'costo') return [4.95, 6.35];                   // UPS a costo: lo que sube la tabla
  return pf > 31.5 ? [6.95, 7.35] : [6.95, 7.05];              // UPS con ganancia: 7 %
}

function comparar(A, D, cuando) {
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
      // Cliente con el aumento corrido (aumento-2027-excepcion.js): hasta su fecha paga lo de
      // antes (UPS arriba de 31,5 kg puede moverse hasta 0,35 %: ahí UPS no sube 6 % justo).
      const sinAumento = cd.sinAumentoHasta && FECHAS[cuando] < cd.sinAumentoHasta;
      const [mn, mx] = sinAumento ? [-0.05, courier === 'UPS' && ma !== 'kg' ? 0.35 : 0.05] : esperado(cuando, servicio, ma, Number(pfTxt));
      if (sinAumento) r.sinAumentoHasta = cd.sinAumentoHasta;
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
  console.log('1. Cotizando a todos los clientes como un envío del 19/12 (antes de los aumentos)…');
  correr(yo, ['--fase', 'antes', path.join(dir, 'antes.json')]);
  console.log('2. Aplicando sobre la copia los aumentos que falten…');
  const ups = correr(path.join(__dirname, 'aumento-ups-2027.js'), ['--aplicar', '--igual']);
  const dhl = correr(path.join(__dirname, 'aumento-dhl-2027.js'), ['--aplicar', '--igual']);
  const pie = (t) => t.split('\n').filter((l) => /^Clientes revisados|^Valores:|^Clientes con/.test(l)).map((l) => '     ' + l).join('\n');
  console.log('   UPS:\n' + pie(ups) + '\n   DHL:\n' + pie(dhl));
  console.log('3. Cotizando de nuevo: envío del 19/12, del 21/12 y del 01/01…');
  const leer = (n) => JSON.parse(fs.readFileSync(path.join(dir, n + '.json'), 'utf8'));
  const A = leer('antes');
  const R = {};
  for (const cuando of ['viejo', 'puente', 'enero']) {
    correr(yo, ['--fase', cuando, path.join(dir, cuando + '.json')]);
    R[cuando] = comparar(A, leer(cuando), cuando);
  }
  const TITULO = { viejo: 'Envío con fecha 19/12/2026 (anterior a los aumentos): tiene que pagar lo mismo que antes', puente: 'Envío con fecha 21/12/2026 (DHL todavía con la tabla 2026: el 7 % es todo ganancia)', enero: 'Envío con fecha 01/01/2027 (ya con la tabla 2027 de DHL)' };

  const f2 = (n) => n.toFixed(2);
  const rg = (r, k) => (r.rango[k] ? `${f2(r.rango[k][0])} a ${f2(r.rango[k][1])} %` : null);
  const par = (x) => (x[0] > x[1] ? 'no hay' : `${f2(x[0])} a ${f2(x[1])} %`);
  const todoCosto = (r, c) => r.costo[c] > 0 && r.conPrecio[c] === 0;
  const parteCosto = (r, c) => r.costo[c] > 0 && r.conPrecio[c] > 0;
  const malPorCliente = new Map();
  let cot = 0;
  console.log('\n' + '═'.repeat(64));
  for (const cuando of ['viejo', 'puente', 'enero']) {
    const res = R[cuando];
    const tot = { ups: [99, -99], upsKg: [99, -99], dhl: [99, -99], dhlKg: [99, -99] };
    const junta = (acc, r, k) => { if (r.rango[k]) { acc[0] = Math.min(acc[0], r.rango[k][0]); acc[1] = Math.max(acc[1], r.rango[k][1]); } };
    for (const r of res) {
      cot += r.n; if (!r.sinAumentoHasta) { junta(tot.ups, r, 'UPS pct'); junta(tot.upsKg, r, 'UPS kg'); junta(tot.dhl, r, 'DHL pct'); junta(tot.dhlKg, r, 'DHL kg'); }
      if (r.mal.length) { const m = malPorCliente.get(r.id) || { nombre: r.nombre, casos: [] }; m.casos.push(...r.mal.map((x) => `[${FECHAS[cuando].slice(8)}/${FECHAS[cuando].slice(5, 7)}] ${x}`)); malPorCliente.set(r.id, m); }
    }
    console.log(TITULO[cuando]);
    console.log(`  UPS con ganancia: ${par(tot.ups)} · UPS por kilo: ${par(tot.upsKg)}`);
    console.log(`  DHL con ganancia: ${par(tot.dhl)} · DHL por kilo: ${par(tot.dhlKg)}`);
    const exc = res.filter((r) => r.sinAumentoHasta);
    if (exc.length) console.log(`  Sin aumento todavía en esta fecha (no entran en los rangos de arriba): ${exc.map((r) => `${r.nombre} (#${r.id}, hasta el ${r.sinAumentoHasta})`).join(' · ')}`);
    if (DETALLE) for (const r of res) {
      const p = [];
      for (const k of ['UPS pct', 'UPS kg', 'UPS costo', 'DHL pct', 'DHL kg', 'DHL costo']) if (r.rango[k]) p.push(`${k.replace('pct', 'ganancia').replace('kg', 'por kilo').replace('costo', 'a costo')} ${rg(r, k)}`);
      console.log(`    ${r.mal.length ? '✗' : '✓'} ${r.nombre} (#${r.id})${r.activo ? '' : ' [inactivo]'}: ${p.join(' | ') || 'sin cotizaciones'}`);
    }
  }
  const res = R.enero;
  console.log(`Clientes controlados: ${res.length} · cotizaciones comparadas: ${cot}`);
  console.log(`A costo (ganancia 0, sube solo lo de la tabla): UPS entero ${res.filter((r) => todoCosto(r, 'UPS')).length} clientes, una parte ${res.filter((r) => parteCosto(r, 'UPS')).length} · DHL entero ${res.filter((r) => todoCosto(r, 'DHL')).length}, una parte ${res.filter((r) => parteCosto(r, 'DHL')).length}`);
  console.log('\n' + '═'.repeat(64));
  const mal = [...malPorCliente.entries()];
  if (!mal.length) {
    console.log(`✓ TODO BIEN: los ${res.length} clientes quedan cobrando lo que corresponde en las tres fechas. Ninguno fuera de lo esperado.`);
  } else {
    console.log(`✗ PARA REVISAR: ${mal.length} cliente(s) con algo fuera de lo esperado.`);
    for (const [id, m] of mal) {
      console.log(`  ${m.nombre} (#${id}): ${m.casos.length} caso(s)`);
      for (const x of m.casos.slice(0, 6)) console.log(`     · ${x}`);
      if (m.casos.length > 6) console.log(`     · … y ${m.casos.length - 6} más`);
    }
  }
  console.log('La base real no se tocó: los aumentos se aplicaron solo en la copia, que ya se borró.');
  limpiar();
  process.exit(mal.length ? 1 : 0);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
