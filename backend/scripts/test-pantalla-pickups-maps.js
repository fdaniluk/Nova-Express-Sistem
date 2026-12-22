#!/usr/bin/env node
// Pickups (22/12/2026, pedido de Felipe): botón de Google Maps, pensado para el chofer en
// el celular.
//   · Si la dirección tiene calle y número y todavía hay que ir, la dirección de la tarjeta
//     es un botón "Cómo llegar" que abre el recorrido en Google Maps.
//   · Con solo la zona ("Hurlingham"), ya en depósito, o si lo trae el cliente, queda como
//     texto, igual que antes.
//   · Si es la dirección de la ficha del cliente, a Maps van también localidad y CP.
//   · En "Ver detalle" hay siempre un "Abrir en Google Maps".
let chromium, devices;
try { ({ chromium, devices } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3996;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_pantalla_pickups_maps.db';
const TOKEN = 'token-test-pick-maps';
let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

(async () => {
  prepararDb(DB);
  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production', SALUD_AUTO: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let lo = '', le = ''; srv.stdout.on('data', (d) => { lo += d; }); srv.stderr.on('data', (d) => { le += d; });
  const matar = () => { try { srv.kill(); } catch {} };
  process.on('exit', matar);
  await esperarServidor(srv, BASE, () => le, () => lo);
  await abrirSesion(DB, TOKEN);
  const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };
  const J = (m, u, b) => fetch(BASE + '/api' + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

  const hoy = new Date();
  const lunes = new Date(hoy); lunes.setDate(hoy.getDate() + ((8 - hoy.getDay()) % 7 || 7));
  const fL = iso(lunes);
  const cli = (await J('POST', '/clientes', { nombre: 'MAPS SA', tarifa_pct: 75, tipo_cobro: 'CC', direccion_recoleccion: 'Zuviría 230', localidad: 'Tigre', codigo_postal: '1648' })).body;
  const crear = async (dir, hi, extra = {}) => (await J('POST', '/pickups', { cliente_id: cli.id, direccion: dir, fecha: fL, hora_inicio: hi, hora_fin: '18:00', mostrar_en_operaciones: 1, ...extra })).body;
  const calle = await crear('Honduras 4648, Palermo', '09:00');
  const ficha = await crear('zuviria 230', '10:00');
  const zona = await crear('Hurlingham', '11:00');
  const dep = await crear('Humboldt 2344, Palermo', '12:00');
  const cliente = await crear('Dardo Rocha 3220, Martinez', '13:00', { tipo_recoleccion: 'cliente' });
  await J('PATCH', `/pickups/${dep.id}`, { confirmar_ricardo: true, recolector: 'Juanqui' });
  await J('PATCH', `/pickups/${dep.id}`, { confirmar_juanqui: true });
  await J('PATCH', `/pickups/${dep.id}`, { confirmar_deposito: true });

  console.log('\nPantalla (celular)\n');
  const exe = [process.env.CHROME_PATH, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].filter(Boolean).find((p) => fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = []; page.on('pageerror', (e) => errores.push(String(e)));
  await page.goto(`${BASE}/pages/pickups.html`); await esperar(2000);
  await page.click('#btn-next-week'); await esperar(800);
  await page.click(`.day-pill[data-ymd="${fL}"]`); await esperar(600);
  const link = (id) => page.$eval(`#pickup-card-${id}`, (c) => { const a = c.querySelector('a.pickup-dir-maps'); return a ? { href: a.href, target: a.target, texto: a.textContent, alto: a.getBoundingClientRect().height } : null; });

  const lCalle = await link(calle.id);
  check('dirección con calle y número: es un botón "Cómo llegar"', !!lCalle && /Cómo llegar/.test(lCalle.texto) && /Honduras 4648, Palermo/.test(lCalle.texto), JSON.stringify(lCalle));
  check('   abre el recorrido de Google Maps hacia esa dirección, en otra pestaña', !!lCalle && lCalle.target === '_blank' && lCalle.href === 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent('Honduras 4648, Palermo, Buenos Aires, Argentina'), lCalle && lCalle.href);
  check('   se puede tocar con el pulgar (48 px de alto o más)', !!lCalle && lCalle.alto >= 48, lCalle && String(lCalle.alto));
  const lFicha = await link(ficha.id);
  check('dirección de la ficha del cliente: a Maps van también localidad y código postal', !!lFicha && lFicha.href.endsWith(encodeURIComponent('zuviria 230, Tigre, 1648, Buenos Aires, Argentina')), lFicha && decodeURIComponent(lFicha.href));
  check('solo la zona ("Hurlingham"): queda como texto, sin botón', (await link(zona.id)) === null && await page.$eval(`#pickup-card-${zona.id} .pickup-direccion`, (d) => d.textContent.trim() === 'Hurlingham'));
  check('ya en depósito: sin botón (no hay que ir)', (await link(dep.id)) === null);
  check('lo trae el cliente: sin botón', (await link(cliente.id)) === null);
  const ancho = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  check('la pantalla no desborda de costado en el celular', ancho);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });

  await page.click(`#pickup-card-${zona.id} [data-action="detalle"]`); await esperar(400);
  const dz = await page.$eval('#detalle-maps', (a) => ({ href: a.href, visible: a.getBoundingClientRect().height >= 44, texto: a.textContent.trim() }));
  check('Ver detalle (solo zona): "Abrir en Google Maps" busca la zona', dz.visible && dz.texto === 'Abrir en Google Maps' && dz.href === 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('Hurlingham, Buenos Aires, Argentina'), JSON.stringify(dz));
  await page.click('#detalle-close'); await esperar(300);
  await page.click(`#pickup-card-${calle.id} [data-action="detalle"]`); await esperar(400);
  check('Ver detalle (calle y número): abre el recorrido', (await page.$eval('#detalle-maps', (a) => a.href)).startsWith('https://www.google.com/maps/dir/?api=1&destination=Honduras'));
  check('sin errores de JavaScript en la pantalla', errores.length === 0, errores.join(' | '));

  await browser.close(); matar();
  console.log(`\n${ok} ok, ${fail} fallas`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
