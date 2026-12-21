#!/usr/bin/env node
// La tarjeta "Cotizador de la web" de Configuración → Sistema (11/12/2026).
//   · Arranca apagado: la ganancia no tiene valor por defecto.
//   · Guardar la ganancia (acepta coma) lo enciende; vaciarla lo apaga.
//   · "Probar un envío" muestra los precios que vería la web y, por dentro, el servicio.
//   · En celular la tarjeta no se sale de costado.
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3978;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_pantalla_cotizador_web.db';
const TOKEN = 'token-test-pantalla-web';
const SHOTS = process.env.SHOTS_DIR || null;
let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  prepararDb(DB, { desdeProduccion: false });
  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let lo = '', le = ''; srv.stdout.on('data', (d) => { lo += d; }); srv.stderr.on('data', (d) => { le += d; });
  const matar = () => { try { srv.kill(); } catch {} };
  process.on('exit', matar);
  await esperarServidor(srv, BASE, () => le, () => lo);
  await abrirSesion(DB, TOKEN);
  const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };
  const J = (m, u, b) => fetch(BASE + '/api' + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  await J('PUT', '/configuracion/fuel/NOVA', { fuel_pct: 36.75 });

  const cand = [process.env.CHROME_PATH, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].filter(Boolean);
  const exe = cand.find((p) => fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/jsdelivr|ERR_TUNNEL|Failed to load resource/.test(m.text())) errores.push(m.text()); });

  console.log('\n1. La tarjeta, apagada\n');
  await page.goto(`${BASE}/pages/configuracion.html#sistema`);
  await esperar(2000);
  check('la tarjeta está en la pestaña Sistema', !!(await page.$('#tab-sistema:not(.hidden) #web-card')));
  check('el campo se llama "Ganancia cotizador web %"', (await page.textContent('#web-card label[for="web-ganancia-input"]')).trim() === 'Ganancia cotizador web %');
  check('arranca vacío y dice "apagado"', (await page.inputValue('#web-ganancia-input')) === '' && /apagado/.test(await page.textContent('#web-actual')), await page.textContent('#web-actual'));
  check('explica los topes y los máximos', /20 por hora/.test(await page.textContent('#web-detalle')) && /10 bultos/.test(await page.textContent('#web-detalle')), await page.textContent('#web-detalle'));
  check('la prueba trae la lista de países', (await page.$$('#web-p-paises option')).length > 100);

  console.log('\n2. Probar sin ganancia, y con una sin guardar\n');
  const cargar = async (pais, peso, l, a, al, valor) => {
    await page.fill('#web-p-pais', pais); await page.fill('#web-p-peso', peso);
    await page.fill('#web-p-largo', l); await page.fill('#web-p-ancho', a); await page.fill('#web-p-alto', al);
    await page.fill('#web-p-valor', valor);
  };
  await cargar('Brasil', '12,5', '40', '35', '50', '500');
  await page.click('#btn-web-probar');
  await esperar(900);
  check('sin ganancia, la prueba pide cargar una', /ganancia/i.test(await page.textContent('#web-p-resultado')) && !!(await page.$('#web-p-resultado .cfg-web-error')), await page.textContent('#web-p-resultado'));

  await page.fill('#web-ganancia-input', '62,5');
  await page.click('#btn-web-probar');
  await esperar(1200);
  let txt = await page.textContent('#web-p-resultado');
  check('con 62,5 % escrito (sin guardar) calcula y lo aclara', /62,5 % de ganancia \(sin guardar\)/.test(txt), txt.slice(0, 160));
  const precios = await page.$$eval('#web-p-resultado .cfg-web-precio', (els) => els.map((e) => e.textContent.trim()));
  check('muestra Económico y Rápido en dólares enteros', precios.length === 2 && /^Económico\s*USD \d+$/.test(precios[0]) && /^Rápido\s*USD \d+$/.test(precios[1]), JSON.stringify(precios));
  check('dice el peso facturable y que incluye seguro', /Peso facturable: 14 kg/.test(txt) && /Incluye seguro/.test(txt), txt.slice(0, 260));
  check('y por dentro, con qué servicio sale cada uno', /no viaja a la web/.test(txt) && /UPS Worldwide Expedited/.test(txt) && /antes de redondear/.test(txt), txt.slice(-220));
  check('probar no guardó nada', (await J('GET', '/configuracion/cotizador-web')).body.ganancia_pct === null);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cotizador-web-prueba.png'), fullPage: true });

  console.log('\n3. Guardar, apagar y un valor mal escrito\n');
  await page.click('#btn-web-guardar');
  await esperar(1000);
  let cfg = (await J('GET', '/configuracion/cotizador-web')).body;
  check('Guardar con coma deja 62,5 %', cfg.ganancia_pct === 62.5 && cfg.encendido === true, JSON.stringify(cfg).slice(0, 80));
  check('la tarjeta pasa a "encendido, con 62,5 %"', /encendido, con 62,5 %/.test(await page.textContent('#web-actual')), await page.textContent('#web-actual'));
  await page.click('#btn-web-probar');
  await esperar(1200);
  check('ahora la prueba ya no dice "sin guardar"', !/sin guardar/.test(await page.textContent('#web-p-resultado')), (await page.textContent('#web-p-resultado')).slice(0, 120));

  await cargar('Brasil', '60', '40', '40', '40', '0');
  await page.click('#btn-web-probar');
  await esperar(1200);
  txt = await page.textContent('#web-p-resultado');
  check('un bulto de 60 kg: "No da precio" y el mensaje de WhatsApp', /No da precio/.test(txt) && /WhatsApp/.test(txt), txt.slice(0, 220));

  await page.fill('#web-ganancia-input', 'mucho');
  await page.click('#btn-web-guardar');
  await esperar(900);
  cfg = (await J('GET', '/configuracion/cotizador-web')).body;
  check('un valor que no es número no se guarda y vuelve el anterior', cfg.ganancia_pct === 62.5 && (await page.inputValue('#web-ganancia-input')) === '62,5', `${cfg.ganancia_pct} / ${await page.inputValue('#web-ganancia-input')}`);

  // Los tres tramos de peso (21/12/2026).
  await page.fill('#web-ganancia-input', '90');
  await page.fill('#web-ganancia-20-50-input', '85');
  await page.fill('#web-ganancia-mas-50-input', '80');
  await page.click('#btn-web-guardar');
  await esperar(1000);
  cfg = (await J('GET', '/configuracion/cotizador-web')).body;
  check('Guardar los tres tramos deja 90 / 85 / 80', cfg.ganancia_pct === 90 && cfg.ganancia_20_50_pct === 85 && cfg.ganancia_mas_50_pct === 80, JSON.stringify(cfg).slice(0, 120));
  check('la tarjeta dice los tres tramos', /90 % hasta 20 kg, 85 % de 20 a 50 kg y 80 % en más de 50 kg/.test(await page.textContent('#web-actual')), await page.textContent('#web-actual'));
  await cargar('Brasil', '30', '30', '30', '20', '0');
  await page.click('#btn-web-probar');
  await esperar(1200);
  txt = await page.textContent('#web-p-resultado');
  check('probar 30 kg usa el 85 %', /Con 85 % de ganancia/.test(txt) && !/sin guardar/.test(txt), txt.slice(0, 160));
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cotizador-web-tramos.png'), fullPage: true });
  await page.reload();
  await esperar(1500);
  await esperar(600);
  check('al volver a entrar los tres campos traen lo guardado',
    (await page.inputValue('#web-ganancia-input')) === '90' && (await page.inputValue('#web-ganancia-20-50-input')) === '85' && (await page.inputValue('#web-ganancia-mas-50-input')) === '80',
    `${await page.inputValue('#web-ganancia-input')} ${await page.inputValue('#web-ganancia-20-50-input')} ${await page.inputValue('#web-ganancia-mas-50-input')}`);

  await page.fill('#web-ganancia-input', '');
  await page.click('#btn-web-guardar');
  await esperar(1000);
  cfg = (await J('GET', '/configuracion/cotizador-web')).body;
  check('vaciar y guardar lo apaga', cfg.ganancia_pct === null && cfg.encendido === false && /apagado/.test(await page.textContent('#web-actual')), JSON.stringify(cfg).slice(0, 80));

  console.log('\n4. No rompe lo que ya estaba, y entra en celular\n');
  check('margen objetivo y proformas siguen en la pestaña', !!(await page.$('#margen-card')) && !!(await page.$('#proforma-card')));
  const anchoPc = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('en 1366 no hay barra de costado', anchoPc <= 0, String(anchoPc));
  await page.setViewportSize({ width: 390, height: 800 });
  await esperar(400);
  const fuera = await page.evaluate(() => {
    const c = document.getElementById('web-card').getBoundingClientRect();
    return Math.round(c.right - window.innerWidth);
  });
  check('en celular (390) la tarjeta no se sale de la pantalla', fuera <= 0, String(fuera));
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cotizador-web-celular.png'), fullPage: true });
  check('sin errores de JavaScript en la página', errores.length === 0, errores.join(' | ').slice(0, 300));

  await browser.close();
  matar();
  console.log('\n' + '─'.repeat(60));
  console.log(`${ok} pasaron · ${fail} fallaron`);
  process.exitCode = fail === 0 ? 0 : 1;
  setTimeout(() => process.exit(fail === 0 ? 0 : 1), 3000).unref();
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
