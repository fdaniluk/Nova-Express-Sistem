#!/usr/bin/env node
// Matriz de tarifas: el botón del general de la tabla no pisa lo recién cargado (30/12/2026).
// Felipe, con Francisco Novoa: "No me está tomando el 90 % que estoy queriendo poner en la
// matriz". Cargaba 90 % en 0-5 kg y apretaba "Guardar" (el del general, 79,68): eso volvía a
// guardar el MISMO general con fecha de ahora y, como manda lo último que se carga, tapaba
// el 90 % recién puesto. Además la fila "Todas" pisada se veía sana.
//   · guardar el general con el número que ya tenía no cambia nada ni tapa las celdas;
//   · cambiarlo de verdad con casilleros cargados pregunta antes;
//   · la fila "Todas" pisada se ve tachada; una celda con el mismo valor que manda, no.
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3994;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_pantalla_general_no_pisa.db';
const TOKEN = 'token-test-general-no-pisa';
let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  prepararDb(DB);
  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production', SALUD_AUTO: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let lo = '', le = ''; srv.stdout.on('data', (d) => { lo += d; }); srv.stderr.on('data', (d) => { le += d; });
  process.on('exit', () => { try { srv.kill(); } catch {} });
  await esperarServidor(srv, BASE, () => le, () => lo);
  await abrirSesion(DB, TOKEN);
  const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };
  const J = (m, u, b) => fetch(BASE + '/api' + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const cli = (await J('POST', '/clientes', { nombre: 'GENERAL NO PISA SA', tarifa_pct: 70, tipo_cobro: 'CC' })).body;
  const S = 'UPS_EXP'; const T = 'export';
  const matriz = async () => (await J('GET', `/clientes/${cli.id}/profit-matrix?servicio=${S}&tipo=${T}`)).body;
  const cobra = async (zona, peso) => (await J('GET', `/clientes/${cli.id}/profit-resolve?servicio=${S}&tipo=${T}&zona=${zona}&pf=${peso}`)).body;
  const tramos = (await J('GET', `/clientes/${cli.id}/tramos`)).body.tramos;
  const t0 = tramos[0];
  // Como Francisco Novoa: general de tabla 79,68 cargado antes.
  await J('PUT', `/clientes/${cli.id}/profit-matrix`, { servicio: S, tipo: T, zona: null, peso_min: null, peso_max: null, profit_pct: 79.68 });
  await esperar(20);

  const exe = [process.env.CHROME_PATH, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].filter(Boolean).find((p) => fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = []; page.on('pageerror', (e) => errores.push(e.message));
  // El sistema pregunta con su propio cartel (.nova-aviso), no con el del navegador.
  const dialogos = []; let aceptar = true;
  async function responderAviso() {
    const av = page.locator('.nova-aviso-fondo');
    if (!(await av.count())) return;
    dialogos.push(await page.textContent('.nova-aviso-cuerpo'));
    await page.click(aceptar ? '.nova-aviso-si' : '.nova-aviso-no');
    await esperar(700);
  }
  await page.goto(`${BASE}/pages/clientes-perfil.html?id=${cli.id}`);
  await page.waitForSelector('#btn-editar-tarifas');
  await page.click('#btn-editar-tarifas');
  await page.waitForSelector('#tarifas-vista .vista-btn', { state: 'visible' });
  await esperar(600);
  await page.click('.vista-btn[data-vista="pct"]'); await esperar(400);

  const sel = (zona, min) => `td.tarifa-cell[data-serv="${S}"][data-tipo="${T}"][data-zona="${zona}"][data-min="${min}"]`;
  const gen = `.gen-guardar[data-serv="${S}"][data-tipo="${T}"]`;
  const genInput = `.gen-input[data-serv="${S}"][data-tipo="${T}"]`;
  async function escribir(celda, valor) {
    await page.locator(celda).scrollIntoViewIfNeeded();
    await page.click(celda);
    await page.fill(`${celda} input`, String(valor));
    await page.keyboard.press('Enter');
    await esperar(700);
  }
  const clase = (celda) => page.locator(celda).getAttribute('class');

  check('el botón dice "Guardar general"', /Guardar general/.test(await page.textContent(gen)));

  // 1) Cargo 90 % en la fila "Todas" de 0-5 kg y aprieto el Guardar del general (mismo número).
  await escribir(sel('', t0.min), 90);
  const fechaAntes = (await matriz()).general_tabla.vigente_desde;
  await page.click(gen); await esperar(700); await responderAviso();
  let m = await matriz();
  check('apretar Guardar con el mismo general NO lo vuelve a guardar (misma fecha)', m.general_tabla.vigente_desde === fechaAntes, `${fechaAntes} → ${m.general_tabla.vigente_desde}`);
  check('avisa que no cambió nada y no preguntó', /ya era 79.68%: no se cambió nada/.test(await page.textContent('#alert-box')) && dialogos.length === 0, await page.textContent('#alert-box'));
  let r = await cobra(1, 3);
  check('el motor cobra 90 % en 0-5 kg', Number(r.profit_pct ?? r.profitPct) === 90, JSON.stringify(r));
  check('la fila "Todas" y las celdas de 0-5 no están tachadas', !/pisada/.test(await clase(sel('', t0.min))) && !/pisada/.test(await clase(sel(1, t0.min))));
  check('las celdas de 0-5 muestran 90 %', /90%/.test(await page.textContent(sel(3, t0.min))));

  // 2) Cambiar el general DE VERDAD con casilleros cargados: pregunta. Si digo que no, nada.
  aceptar = false;
  await page.fill(genInput, '60'); await page.click(gen); await esperar(500); await responderAviso();
  m = await matriz();
  check('cambiar el general con casilleros cargados pregunta antes', dialogos.length === 1 && /va a pisar TODOS esos casilleros/.test(dialogos[0]), dialogos[0]);
  check('si se dice que no, el general queda en 79,68', m.general_tabla.profit_pct === 79.68, String(m.general_tabla.profit_pct));

  // 3) Si digo que sí: el general pisa, y la fila "Todas" se VE tachada.
  aceptar = true;
  await page.fill(genInput, '60'); await page.click(gen); await esperar(500); await responderAviso();
  m = await matriz(); r = await cobra(1, 3);
  check('si se dice que sí, el general pasa a 60 y manda', m.general_tabla.profit_pct === 60 && Number(r.profit_pct ?? r.profitPct) === 60, JSON.stringify(r));
  check('la fila "Todas" pisada se ve tachada y dice por qué', /pisada/.test(await clase(sel('', t0.min))) && /general de la tabla/.test(await page.locator(sel('', t0.min)).getAttribute('title')), await clase(sel('', t0.min)));

  // 4) Vuelvo a cargar una celda con 90: manda de nuevo. Y celda + "Todas" con el mismo número no se tachan.
  await escribir(sel(2, t0.min), 90);
  await escribir(sel('', t0.min), 90);
  r = await cobra(2, 3);
  check('recargar vuelve a mandar: 90 % en zona 2', Number(r.profit_pct ?? r.profitPct) === 90, JSON.stringify(r));
  check('celda en 90 tapada por "Todas" en 90: no se tacha (se cobra lo que dice)', !/pisada/.test(await clase(sel(2, t0.min))), await clase(sel(2, t0.min)));

  check('sin errores de JavaScript', errores.length === 0, errores.join(' | '));
  await browser.close(); srv.kill();
  console.log(`\n${ok} ok, ${fail} fallas`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
