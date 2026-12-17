#!/usr/bin/env node
// App del celular (14/12/2026): el sistema se instala como app y avisa los pickups.
//   · Se sirven el manifest (nombre, ícono, pantalla completa) y el service worker.
//   · Al chofer le aparece el cartel para activar avisos; en iPhone sin instalar, el de
//     "instalá la app". A quien no le corresponden avisos, nada.
//   · Tocar un aviso abre el pickup (aunque sea de otra semana) y lo marca visto.
let chromium, devices;
try { ({ chromium, devices } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3989;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_pantalla_app_celular.db';
const TOKEN = 'token-test-app-celular';
const CAPTURAS = process.env.CAPTURAS_DIR || null;
let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

(async () => {
  prepararDb(DB, { desdeProduccion: false });
  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production', SALUD_AUTO: '0', NOVA_PUSH_NO_ENV: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let lo = '', le = ''; srv.stdout.on('data', (d) => { lo += d; }); srv.stderr.on('data', (d) => { le += d; });
  const matar = () => { try { srv.kill(); } catch {} };
  process.on('exit', matar);
  await esperarServidor(srv, BASE, () => le, () => lo);
  const uid = await abrirSesion(DB, TOKEN);
  const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };
  const J = (m, u, b) => fetch(BASE + '/api' + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

  console.log('Archivos de la app');
  const man = await fetch(BASE + '/manifest.webmanifest').then((r) => r.json());
  check('manifest: nombre, pantalla completa e íconos', man.name === 'Nova Express' && man.display === 'standalone' && man.icons.length === 3);
  for (const i of man.icons) check(`ícono ${i.src}`, (await fetch(BASE + i.src)).status === 200);
  check('service worker en la raíz', (await fetch(BASE + '/sw.js')).status === 200);
  check('clave pública de avisos', ((await J('GET', '/push/clave')).body.clave || '').length > 60);

  console.log('Usuarios');
  check('elegir chofer inválido da error', (await J('PATCH', `/usuarios/${uid}`, { chofer: 'Pepe' })).status === 400);
  check('marcar al usuario como chofer Juanqui', (await J('PATCH', `/usuarios/${uid}`, { chofer: 'Juanqui' })).status === 200);
  check('/me trae el chofer', (await J('GET', '/auth/me')).body.chofer === 'Juanqui');

  // Pickup de la semana que viene, asignado a Juanqui.
  const hoy = new Date();
  const lunes = new Date(hoy); lunes.setDate(hoy.getDate() + ((8 - hoy.getDay()) % 7 || 7));
  const cli = (await J('POST', '/clientes', { nombre: 'CELULAR SA', tarifa_pct: 75, tipo_cobro: 'CC' })).body;
  const p = (await J('POST', '/pickups', { cliente_id: cli.id, direccion: 'Av. Siempreviva 742', fecha: iso(lunes), hora_inicio: '10:00', hora_fin: '13:00' })).body;
  await J('PATCH', `/pickups/${p.id}`, { confirmar_ricardo: true, recolector: 'Juanqui' });
  check('GET de un pickup suelto', (await J('GET', `/pickups/${p.id}`)).body.id === p.id);

  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const cookie = { name: 'nova_session', value: TOKEN, domain: 'localhost', path: '/' };

  console.log('iPhone abierto desde Safari (sin instalar)');
  let ctx = await browser.newContext({ ...devices['iPhone 13'] });
  await ctx.addCookies([cookie]);
  let page = await ctx.newPage();
  await page.goto(BASE + '/pages/pickups.html', { waitUntil: 'load' });
  await page.waitForSelector('.app-aviso-cartel', { timeout: 8000 }).catch(() => {});
  const txtIos = await page.locator('.app-aviso-cartel').innerText().catch(() => '');
  check('cartel "instalá la app"', /Agregar a inicio/.test(txtIos), txtIos);
  check('manifest e ícono de iPhone en la página', await page.evaluate(() => !!document.querySelector('link[rel="manifest"]') && !!document.querySelector('link[rel="apple-touch-icon"]')));
  if (CAPTURAS) await page.screenshot({ path: path.join(CAPTURAS, 'iphone-instalar.png') });
  await page.click('.app-aviso-no');
  check('"Ahora no" lo cierra', await page.locator('.app-aviso-cartel').count() === 0);
  await ctx.close();

  console.log('Android');
  ctx = await browser.newContext({ ...devices['Pixel 7'] });
  await ctx.addCookies([cookie]);
  page = await ctx.newPage();
  await page.goto(BASE + '/app.html');
  await page.waitForURL(/pickups\.html/, { timeout: 8000 }).catch(() => {});
  // La primera vez app.html no conoce al usuario todavía (va al inicio); la segunda, sí.
  await page.goto(BASE + '/app.html');
  await page.waitForURL(/pickups\.html/, { timeout: 8000 }).catch(() => {});
  check('el ícono abre Pickups al chofer', /pickups\.html/.test(page.url()), page.url());
  await page.waitForSelector('.app-aviso-cartel', { timeout: 8000 }).catch(() => {});
  const txtAnd = await page.locator('.app-aviso-cartel').innerText().catch(() => '');
  check('cartel "Activar avisos"', /Activar avisos/.test(txtAnd), txtAnd);
  check('service worker registrado', await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => !!r)));
  if (CAPTURAS) await page.screenshot({ path: path.join(CAPTURAS, 'android-activar.png') });
  // Lo mismo que mira Chrome para ofrecer "Instalar" (y no solo "Crear acceso directo").
  const cdp = await ctx.newCDPSession(page);
  const inst = await cdp.send('Page.getInstallabilityErrors');
  const errInst = inst.installabilityErrors.filter((e) => e.errorId !== 'in-incognito'); // las pruebas corren en modo incógnito
  check('Chrome la considera instalable', errInst.length === 0, JSON.stringify(errInst));
  check('página "sin conexión"', (await fetch(BASE + '/offline.html')).status === 200);

  console.log('Tocar el aviso');
  await page.goto(BASE + `/pages/pickups.html?pickup=${p.id}&visto=1`);
  await page.waitForSelector('#detalle-overlay:not(.hidden)', { timeout: 8000 }).catch(() => {});
  check('abre el detalle del pickup de otra semana', await page.locator('#detalle-overlay:not(.hidden)').count() === 1);
  check('muestra la dirección', /Siempreviva/.test(await page.locator('#detalle-dir').innerText().catch(() => '')));
  await esperar(300);
  const tras = (await J('GET', `/pickups/${p.id}`)).body;
  check('queda marcado visto', !!tras.visto_juanqui_at);
  check('limpia la dirección', !/pickup=/.test(page.url()));
  if (CAPTURAS) await page.screenshot({ path: path.join(CAPTURAS, 'android-aviso-abierto.png') });
  await ctx.close();

  console.log('Resumen del día');
  const fHoy = iso(new Date());
  await J('POST', '/pickups', { cliente_id: cli.id, direccion: 'Calle de hoy 1', fecha: fHoy, hora_inicio: '09:00', hora_fin: '11:00' });
  const p2 = (await J('POST', '/pickups', { cliente_id: cli.id, direccion: 'Calle de hoy 2', fecha: fHoy, hora_inicio: '12:00', hora_fin: '14:00' })).body;
  await J('PATCH', `/pickups/${p2.id}`, { confirmar_ricardo: true, recolector: 'Juanqui' });
  await J('PATCH', `/pickups/${p2.id}`, { confirmar_juanqui: true });
  const rd = (await J('GET', `/resumen-dia?fecha=${fHoy}`)).body;
  check('la API trae pickups, día y mes', rd.pickups && rd.pickups.total === 2 && rd.pickups.levantados === 1 && rd.dia && rd.mes && rd.hoy === fHoy, JSON.stringify(rd).slice(0, 200));
  ctx = await browser.newContext({ ...devices['Pixel 7'] });
  await ctx.addCookies([cookie]);
  page = await ctx.newPage();
  const erroresJs = []; page.on('pageerror', (e) => erroresJs.push(e.message));
  await page.goto(BASE + `/pages/resumen-dia.html?fecha=${fHoy}`);
  await page.waitForSelector('#rd:not([hidden])', { timeout: 8000 }).catch(() => {});
  check('la pantalla muestra los pickups del día', (await page.textContent('#rd-pk-total').catch(() => '')) === '2' && (await page.textContent('#rd-pk-pend').catch(() => '')) === '1');
  check('lista uno por uno con su estado', (await page.locator('.rd-item').count()) === 2 && /En camioneta/.test(await page.locator('#rd-lista').innerText()));
  check('el título dice Hoy', /^Hoy · /.test(await page.textContent('#rd-fecha-txt')));
  check('no deja ir a mañana', await page.isDisabled('#rd-sig'));
  check('nada se sale del ancho del celular', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  if (CAPTURAS) await page.screenshot({ path: path.join(CAPTURAS, 'resumen-dia.png'), fullPage: true });
  await page.click('#rd-ant');
  await esperar(600);
  check('la flecha va al día anterior', !/^Hoy/.test(await page.textContent('#rd-fecha-txt')) && !(await page.isDisabled('#rd-sig')));
  check('sin errores de JavaScript', erroresJs.length === 0, erroresJs.join(' | '));

  console.log('Tocar el aviso con la app abierta (iPhone)');
  // El service worker le avisa a la página a dónde ir; la página se mueve sola.
  await page.goto(BASE + '/pages/pickups.html');
  await esperar(500);
  await page.evaluate((f) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { tipo: 'nova-ir', url: `/pages/resumen-dia.html?fecha=${f}` } })), fHoy);
  await page.waitForURL(/resumen-dia\.html/, { timeout: 8000 }).catch(() => {});
  check('el mensaje del aviso lleva al resumen', /resumen-dia\.html\?fecha=/.test(page.url()), page.url());
  // La app abrió en otra pantalla: lee el destino anotado y va.
  await page.goto(BASE + '/pages/pickups.html');
  await page.evaluate(async (f) => {
    const c = await caches.open('nova-destino-v1');
    await c.put('/__destino', new Response(JSON.stringify({ url: location.origin + `/pages/resumen-dia.html?fecha=${f}`, t: Date.now() })));
  }, fHoy);
  await page.goto(BASE + '/index.html');
  await page.waitForURL(/resumen-dia\.html/, { timeout: 8000 }).catch(() => {});
  check('el destino anotado lleva al resumen', /resumen-dia\.html\?fecha=/.test(page.url()), page.url());
  await page.goto(BASE + '/pages/pickups.html');
  await esperar(1500);
  check('y se usa una sola vez', /pickups\.html/.test(page.url()), page.url());
  await ctx.close();

  console.log('Usuario sin avisos');
  await J('PATCH', `/usuarios/${uid}`, { chofer: null });
  ctx = await browser.newContext({ ...devices['Pixel 7'] });
  await ctx.addCookies([cookie]);
  page = await ctx.newPage();
  await page.goto(BASE + '/pages/pickups.html');
  await esperar(2500);
  check('no le aparece el cartel', await page.locator('.app-aviso-cartel').count() === 0);
  await ctx.close();

  await browser.close();
  console.log(`\n${ok} ok, ${fail} fallas`);
  matar();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
