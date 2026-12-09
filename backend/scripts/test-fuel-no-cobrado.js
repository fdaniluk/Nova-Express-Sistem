#!/usr/bin/env node
// Fuel que UPS no facturó (09/12/2026): guías que vienen sin la columna de combustible.
//   1. La cuenta (utils/fuel-no-cobrado.js) con datos armados a mano.
//   2. El lector de UPS con un texto de factura armado igual que el PDF real.
//   3. La carga de punta a punta con la factura real de noviembre, SI está en
//      facturas-ejemplo/ups/ (fuera del repo): 84 guías, 25 sin fuel, USD 2.084,96,
//      y el importe guardado por guía. Si no está, ese tramo se saltea.
//   4. La pantalla de Facturas: la tarjeta y la tabla.
const fs = require('fs'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const { calcularFuelNoCobrado, pctDeColumnas, recargosConFuel } = require('../src/utils/fuel-no-cobrado');
const { extraerFacturaUPSDesdeTexto } = require('../src/services/factura-ups.service');

const PORT = process.env.PORT_TEST || 3991;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_fuel_no_cobrado.db';
const TOKEN = 'token-test-fuel-no-cobrado';
const F_NOV = path.join(__dirname, '..', '..', 'facturas-ejemplo', 'ups', '327W09_FA_0020-00076507.pdf');

let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('\n1. La cuenta\n');
  // Guía real 1Z…1114 (Reino Unido, 47 kg): flete 1.856,50 −1.652,29; fuel 740,09 −640,27.
  check('% de fuel = descuento del fuel ÷ descuento del flete → 38,75', pctDeColumnas(-1652.29, -640.27) === 38.75);
  check('sin descuento de flete no hay %', pctDeColumnas(0, -10) === null && pctDeColumnas(null, null) === null);
  check('recargos con fuel: surge, manejo, residencial, área, demanda; el papel +4/−4 se netea', recargosConFuel([
    { nombre: 'Declared Value', monto: 19.1 }, { nombre: 'Additional Handling', monto: 27.65 }, { nombre: 'PAPER COMMERCIAL INVOICE SURCHARGE', monto: 4 },
    { nombre: 'SURGE FEE - COM', monto: 23.5 }, { nombre: 'RECARGO POR DEMANDA-AD', monto: 2.25 }, { nombre: 'PAPER COMMERCIAL INVOICE SURCHARGE', monto: -4 },
    { nombre: 'INTERNATIONAL PROCESSING FEE', monto: 2.5 }, { nombre: 'Residential', monto: 6 }, { nombre: 'Extended Area Surcharge Destination', monto: 42.15 },
    { nombre: 'Duty and Tax Forwarding Surcharge', monto: 24.05 }, { nombre: 'Address Correction', monto: 22.1 }, { nombre: 'Large Package Surcharge', monto: 120.1 },
    { nombre: 'CARGO POR INCREMENTO DE VOLUMEN', monto: 1.75 }, { nombre: 'Derechos de Exportación', monto: 5.49 },
  ]) === 223.4, String(recargosConFuel([{ nombre: 'Additional Handling', monto: 27.65 }])));

  const g = (o) => ({ numero_guia: 'X', pais: 'US', peso: 1, cargos: [], sin_fuel: false, fuel_pct: null, ...o });
  let guias = [
    g({ numero_guia: 'A', fecha_guia: '23/11/2026', fuel_pct: 38.75, neto: 57.21 }),
    g({ numero_guia: 'B', fecha_guia: '23/11/2026', fuel_pct: 38.75, neto: 80 }),
    g({ numero_guia: 'C', fecha_guia: '23/11/2026', sin_fuel: true, neto: 137.07, cargos: [{ nombre: 'RECARGO POR DEMANDA-AD', monto: 2.25 }, { nombre: 'PAPER COMMERCIAL INVOICE SURCHARGE', monto: 4 }, { nombre: 'PAPER COMMERCIAL INVOICE SURCHARGE', monto: -4 }] }),
  ];
  let r = calcularFuelNoCobrado(guias);
  check('guía real de Pío Álvarez: 38,75 % de (137,07 + 2,25) = 53,99', r.guias === 1 && r.fuel_no_cobrado === 53.99 && guias[2].fuel_no_cobrado === 53.99 && guias[2].fuel_pct_semana === 38.75, JSON.stringify(r));
  check('las guías que sí traen fuel no se tocan', guias[0].fuel_no_cobrado === undefined && guias[1].fuel_no_cobrado === undefined);

  guias = [
    g({ fecha_guia: '02/11/2026', fuel_pct: 42.25, neto: 10 }), g({ fecha_guia: '09/11/2026', fuel_pct: 41.25, neto: 10 }), g({ fecha_guia: '09/11/2026', fuel_pct: 41.25, neto: 10 }),
    g({ numero_guia: 'D', fecha_guia: '10/11/2026', sin_fuel: true, neto: 100 }),     // sin guías ese día: el más cercano es el 09/11
    g({ numero_guia: 'E', fecha_guia: '15/12/2026', sin_fuel: true, neto: 100 }),     // a más de 10 días de cualquiera
    g({ numero_guia: 'F', fecha_guia: '02/11/2026', sin_fuel: true, neto: null }),    // sin importe: no cuenta
  ];
  r = calcularFuelNoCobrado(guias);
  check('sin guías con fuel ese día usa el % del día más cercano (41,25)', guias[3].fuel_pct_semana === 41.25 && guias[3].fuel_no_cobrado === 41.25, JSON.stringify(guias[3]));
  check('a más de 10 días no inventa un %: queda sin importe y se avisa', guias[4].fuel_no_cobrado === null && r.sin_pct === 1 && r.guias === 2 && r.fuel_no_cobrado === 41.25, JSON.stringify(r));
  r = calcularFuelNoCobrado([g({ numero_guia: 'G', fecha_guia: '02/11/2026', sin_fuel: true, neto: 100 })]);
  check('factura donde ninguna guía trae fuel: cuenta la guía, sin importe', r.guias === 1 && r.fuel_no_cobrado === 0 && r.sin_pct === 1);
  check('factura sin guías sin fuel → 0', calcularFuelNoCobrado(guias.slice(0, 3)).guias === 0);

  console.log('\n2. El lector de UPS\n');
  const texto = [
    'FACTURA', 'N° 0020-00099999', '30/11/2026',
    '1Z327W096797544680    3.50Kg NC 23/11/2026 US  .................................',
    '       355,20      -316,13       140,64      -122,50', '         57,21',
    'Residential          6,00', 'PAPER COMMERCIAL INVOICE SURCHARGE          4,00', 'INTERNATIONAL PROCESSING FEE          2,50',
    'CARGO POR INCREMENTO DE VOLUMEN          1,75', 'PAPER COMMERCIAL INVOICE SURCHARGE         -4,00',
    '1Z327W096797573890   39.00Kg NC 23/11/2026 US  .................................',
    '     1,246,05    -1,108,98', '        137,07',
    'PAPER COMMERCIAL INVOICE SURCHARGE          4,00', 'RECARGO POR DEMANDA-AD          2,25', 'PAPER COMMERCIAL INVOICE SURCHARGE         -4,00',
    '1Z327W096799773992   50.50Kg NC 23/11/2026 US  .................................',
    '     1,629,45    -1,450,21', '        179,24',
    'Residential          6,00', 'CARGO POR INCREMENTO DE VOLUMEN         25,25', 'RECARGO POR DEMANDA-LA         18,00',
  ].join('\n');
  const f = extraerFacturaUPSDesdeTexto(texto);
  const [g1, g2, g3] = f.guias;
  check('lee las tres guías con su fecha', f.guias.length === 3 && f.guias.every((x) => x.fecha_guia === '23/11/2026'));
  check('la de cuatro columnas trae su % (38,75) y no es "sin fuel"', g1.fuel_pct === 38.75 && g1.sin_fuel === false && g1.fuel === 18.14 && g1.fuel_no_cobrado === undefined, JSON.stringify(g1));
  check('las de dos columnas quedan marcadas sin fuel', g2.sin_fuel === true && g3.sin_fuel === true && g2.fuel == null);
  check('1Z…3890: 38,75 % de 139,32 = 53,99', g2.fuel_no_cobrado === 53.99 && g2.fuel_pct_semana === 38.75, JSON.stringify(g2));
  check('1Z…3992: 38,75 % de (179,24 + 6 + 25,25 + 18) = 88,54', g3.fuel_no_cobrado === 88.54, String(g3.fuel_no_cobrado));
  check('el resumen de la factura: 2 guías, USD 142,53', f.sin_fuel.guias === 2 && f.sin_fuel.fuel_no_cobrado === 142.53 && f.sin_fuel.lista.length === 2, JSON.stringify(f.sin_fuel));
  check('el costo de las guías no cambia (137,07 + 2,25 = 139,32)', g2.costo_total === 139.32 && g2.neto === 137.07);

  console.log('\n3. La carga de punta a punta\n');
  prepararDb(DB);
  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let lo = '', le = ''; srv.stdout.on('data', (x) => { lo += x; }); srv.stderr.on('data', (x) => { le += x; });
  const matar = () => { try { srv.kill(); } catch {} };
  process.on('exit', matar);
  await esperarServidor(srv, BASE, () => le, () => lo);
  await abrirSesion(DB, TOKEN);
  let resReal = null;
  if (fs.existsSync(F_NOV)) {
    const fd = new FormData(); fd.append('pdf', new Blob([fs.readFileSync(F_NOV)], { type: 'application/pdf' }), path.basename(F_NOV));
    const x = await fetch(`${BASE}/api/facturas/cargar`, { method: 'POST', headers: { Cookie: `nova_session=${TOKEN}` }, body: fd });
    resReal = await x.json();
    check('factura real de noviembre: 84 guías, 25 sin fuel, USD 2.084,96', x.status === 200 && resReal.total_guias === 84 && resReal.sin_fuel === 25 && resReal.fuel_no_cobrado === 2084.96 && resReal.sin_fuel_lista.length === 25, JSON.stringify({ s: x.status, t: resReal.total_guias, n: resReal.sin_fuel, u: resReal.fuel_no_cobrado, e: resReal.error }));
    check('la factura sigue cuadrando contra su total', resReal.reconciliacion && resReal.reconciliacion.cuadra === true);
    const sqlite3 = require('sqlite3');
    const raw = new sqlite3.Database(DB);
    const all = (sql) => new Promise((res, rej) => raw.all(sql, (e, rows) => (e ? rej(e) : res(rows))));
    const filas = await all("SELECT numero_guia, costo_total, fuel_facturado, fuel_no_cobrado FROM factura_guias WHERE fuel_no_cobrado IS NOT NULL");
    const suma = Math.round(filas.reduce((s, q) => s + q.fuel_no_cobrado, 0) * 100) / 100;
    const pio = filas.find((q) => q.numero_guia === '1Z327W096797573890');
    check('queda guardado por guía: 25 filas que suman 2.084,96', filas.length === 25 && suma === 2084.96, `${filas.length} · ${suma}`);
    check('la guía 1Z…3890 queda con 53,99 de fuel no cobrado, costo 139,32 y sin fuel facturado', pio && pio.fuel_no_cobrado === 53.99 && pio.costo_total === 139.32 && pio.fuel_facturado == null, JSON.stringify(pio));
    const conFuel = await all("SELECT COUNT(*) AS n FROM factura_guias WHERE fuel_facturado IS NOT NULL AND fuel_no_cobrado IS NOT NULL");
    check('ninguna guía que trae fuel quedó con importe "no cobrado"', conFuel[0].n === 0);
    await new Promise((res) => raw.close(res));
  } else {
    console.log('  · la factura real no está en facturas-ejemplo/ups/: se saltea este tramo');
  }

  console.log('\n4. La pantalla de Facturas\n');
  let chromium;
  try { ({ chromium } = require('playwright')); } catch { chromium = null; }
  if (chromium) {
    const cand = [process.env.CHROME_PATH, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].filter(Boolean);
    const exe = cand.find((p) => fs.existsSync(p));
    const browser = await chromium.launch(exe ? { executablePath: exe } : {});
    const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 } });
    await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
    const page = await ctx.newPage();
    const errores = [];
    page.on('pageerror', (e) => errores.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/jsdelivr|ERR_TUNNEL|Failed to load resource/.test(m.text())) errores.push(m.text()); });
    const pintar = async (res) => {
      await page.goto(`${BASE}/pages/facturas.html`); await esperar(800);
      await page.evaluate((r) => sessionStorage.setItem('nova_fac_ultimo_resultado', JSON.stringify({ cuando: Date.now(), res: r })), res);
      await page.goto(`${BASE}/pages/facturas.html`); await esperar(1500);
    };
    const base = { numero_factura: '0020-00099999', courier: 'UPS', fecha_factura: '2026-11-30', tipo: 'flete', total_guias: 3, guardadas: 3, a_revisar: 0, omitidas_duplicado: 0, no_encontradas: 0, sin_costo: 0, errores: 0, con_anomalias: 0, anomalias_lista: [], advertencias: [] };
    await pintar(resReal || { ...base, sin_fuel: 2, fuel_no_cobrado: 142.53, sin_fuel_lista: f.sin_fuel.lista });
    const esperado = resReal ? { n: 25, usd: /2\.084,96/ } : { n: 2, usd: /142,53/ };
    const tile = await page.textContent('#fac-tile-sinfuel').catch(() => '');
    check('el resultado muestra la tarjeta "Fuel no facturado" con el importe y la cantidad de guías', esperado.usd.test(tile) && new RegExp(`Fuel no facturado \\(${esperado.n} guías\\)`).test(tile.replace(/\s+/g, ' ')), tile.replace(/\s+/g, ' '));
    const visible = await page.$eval('#fac-sinfuel', (el) => !el.classList.contains('hidden'));
    const titulo = await page.textContent('#fac-sinfuel-titulo');
    check('y la lista de guías sin fuel, con el total en el título', visible && new RegExp(`${esperado.n} guías sin fuel`).test(titulo) && esperado.usd.test(titulo), titulo);
    const filas = await page.$$eval('#fac-sinfuel-body tr', (trs) => trs.map((tr) => tr.textContent.replace(/\s+/g, ' ').trim()));
    const fila = filas.find((t) => /1Z327W096797573890/.test(t)) || '';
    check('una fila por guía: la de Pío Álvarez dice 139.32, 38.75 % y 53.99', filas.length === esperado.n && /139\.32/.test(fila) && /38\.75 %/.test(fila) && /53\.99/.test(fila) && /Ver en Salidas/.test(fila), fila);
    await pintar({ ...base, sin_fuel: 0, fuel_no_cobrado: 0, sin_fuel_lista: [] });
    check('una factura sin guías sin fuel no muestra ni la tarjeta ni la lista', !(await page.$('#fac-tile-sinfuel')) && await page.$eval('#fac-sinfuel', (el) => el.classList.contains('hidden')));
    await pintar({ ...base, courier: 'DHL' });
    check('una carga vieja o de DHL (sin esos datos) se muestra igual que antes', !(await page.$('#fac-tile-sinfuel')) && /Guías en la factura/.test(await page.textContent('#fac-resumen-nums')));
    check('ningún error en la pantalla', errores.length === 0, errores.slice(0, 3).join(' | '));
    await browser.close();
  } else {
    console.log('  · playwright no está instalado: se saltea la pantalla');
  }

  console.log(`\n${ok} pasaron · ${fail} fallaron`);
  matar();
  process.exitCode = fail ? 1 : 0;
  setTimeout(() => process.exit(fail ? 1 : 0), 1500).unref();
})().catch((e) => { console.error('✗', e); process.exit(1); });
