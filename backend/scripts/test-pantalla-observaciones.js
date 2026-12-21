#!/usr/bin/env node
// Observaciones de gestión, deuda por comprobante con acumulado y mora, y la hoja de estado de
// cuenta para el cliente (16/12/2026). Servidor de verdad, base nueva.
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3984;
const BASE = `http://localhost:${PORT}`;
const DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nova-observ-')), 'nova.db');
const TOKEN = 'token-test-observ';
let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const dia = (n) => { const d = new Date(Date.now() + n * 86400000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

(async () => {
  prepararDb(DB, { desdeProduccion: false });
  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let lo = '', le = ''; srv.stdout.on('data', (d) => { lo += d; }); srv.stderr.on('data', (d) => { le += d; });
  process.on('exit', () => { try { srv.kill(); } catch {} });
  await esperarServidor(srv, BASE, () => le, () => lo);
  await abrirSesion(DB, TOKEN);
  const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };
  const J = (m, u, b) => fetch(BASE + '/api' + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

  const cli = await J('POST', '/clientes', { nombre: 'Cliente Estado Test', tipo_cobro: 'CC', plazo_pago_dias: 30 });
  const id = cli.body.id || (cli.body.cliente && cli.body.cliente.id);
  check('fixture: cliente creado', !!id, JSON.stringify(cli.body).slice(0, 120));
  await J('POST', '/cobranzas/plazos', { plazos: [{ cliente_id: id, dias: 30 }] });
  const d1 = await J('POST', '/cobranzas/comprobantes', { cliente_id: id, libro: 'SF', tipo: 'ND', fecha: dia(-50), importe: 320, moneda: 'USD', descripcion: 'Liquidación vieja' });
  const d2 = await J('POST', '/cobranzas/comprobantes', { cliente_id: id, libro: 'SF', tipo: 'ND', fecha: dia(-5), importe: 180.5, moneda: 'USD', descripcion: 'Liquidación nueva' });
  check('fixture: dos deudas (USD 320 de hace 50 días y USD 180,50 de hace 5)', d1.status === 201 && d2.status === 201, JSON.stringify(d2.body).slice(0, 160));

  console.log('\n1. Reglas de las observaciones\n');
  const O = (b) => J('POST', `/cobranzas/clientes/${id}/observaciones`, b);
  check('vacía no se guarda', (await O({ texto: '   ' })).status === 400);
  check('cliente que no existe: no se guarda', (await J('POST', '/cobranzas/clientes/999999/observaciones', { texto: 'x' })).status === 400);
  const o1 = await O({ texto: 'Falta que mande el comprobante de la transferencia' });
  check('se guarda con quién la anotó', o1.status === 201 && !!o1.body.usuario && !o1.body.resuelta_at, JSON.stringify(o1.body).slice(0, 200));
  check('marcar una que no existe: 404', (await J('POST', '/cobranzas/observaciones/999999/hecha', { hecha: true })).status === 404);
  const sinSesion = await fetch(BASE + `/api/cobranzas/clientes/${id}/observaciones`).then((r) => r.status);
  check('sin sesión no se ven', sinSesion === 401, String(sinSesion));

  console.log('\n2. En la ficha del cliente\n');
  const exe = [process.env.CHROME_TEST, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].find((p) => p && fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1100 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(String(e)));
  await page.goto(`${BASE}/pages/cobranzas.html?cliente=${id}`); await esperar(1800);
  let lista = await page.$eval('#ob-lista', (t) => t.innerText);
  check('la observación está en la ficha', /Falta que mande el comprobante/.test(lista), lista);
  await page.click('#ob-guardar'); await esperar(300);
  check('anotar sin escribir avisa y no guarda', /Escribí/.test(await page.textContent('#ob-error')) && (await page.$$eval('#ob-lista li', (l) => l.length)) === 1);
  await page.fill('#ob-texto', 'Pidió que la próxima liquidación vaya a nombre de la SRL');
  await page.click('#ob-guardar'); await esperar(900);
  lista = await page.$eval('#ob-lista', (t) => t.innerText);
  check('la nueva aparece primera y el casillero se vacía', lista.indexOf('Pidió que') > -1 && lista.indexOf('Pidió que') < lista.indexOf('Falta que') && (await page.inputValue('#ob-texto')) === '', lista);
  check('el contador dice 2 abiertas', (await page.textContent('#ob-n')).trim() === '2');
  await page.click(`#ob-lista li[data-id="${o1.body.id}"] input`); await esperar(900);
  lista = await page.$eval('#ob-lista', (t) => t.innerText);
  check('al marcarla hecha baja al final, tachada, con quién y cuándo', lista.indexOf('Falta que') > lista.indexOf('Pidió que') && /hecha el/.test(lista) && !!(await page.$(`#ob-lista li.hecha[data-id="${o1.body.id}"]`)), lista);
  check('el contador baja a 1', (await page.textContent('#ob-n')).trim() === '1');
  await page.click(`#ob-lista li[data-id="${o1.body.id}"] input`); await esperar(900);
  check('se puede desmarcar', !(await page.$('#ob-lista li.hecha')) && (await page.textContent('#ob-n')).trim() === '2');

  const tabla = await page.$$eval('#fc-abiertos-sf tr', (trs) => trs.map((tr) => [...tr.children].map((td) => td.innerText.trim())));
  const cab = await page.$$eval('#libro-SF thead th', (t) => t.map((x) => x.innerText.trim()));
  check('la deuda va comprobante por comprobante con Acumulado, Vence y Mora', cab.join('|').toLowerCase() === 'fecha|comprobante|importe|falta cobrar|acumulado|vence|mora|' && tabla.length === 2, cab.join('|'));
  check('el acumulado suma: 320,00 y después 500,50', /320,00/.test(tabla[0][4]) && /500,50/.test(tabla[1][4]), JSON.stringify(tabla));
  check('la vieja tiene 20 días de mora y la nueva ninguno', /20 días/.test(tabla[0][6]) && !/días/.test(tabla[1][6]), JSON.stringify(tabla));
  if (process.env.CAPTURA) await page.screenshot({ path: process.env.CAPTURA, fullPage: true });

  console.log('\n3. La hoja para el cliente\n');
  const href = await page.getAttribute('#btn-estado', 'href');
  check('el botón "Estado de cuenta para el cliente" apunta a este cliente', href === `estado-cuenta.html?cliente=${id}` && !(await page.$eval('#btn-estado', (b) => b.classList.contains('hidden'))), href);
  const hoja = await ctx.newPage();
  hoja.on('pageerror', (e) => errores.push(String(e)));
  await hoja.goto(`${BASE}/pages/estado-cuenta.html?cliente=${id}`); await esperar(1500);
  const txt = await hoja.$eval('#estado', (t) => t.innerText);
  check('lleva el nombre del cliente, las dos deudas y el total', /Cliente Estado Test/.test(txt) && /320,00/.test(txt) && /180,50/.test(txt) && /TOTAL ADEUDADO/i.test(txt) && /500,50/.test(txt), txt.slice(0, 400));
  check('muestra vencimiento y días de mora', /Vencimiento/i.test(txt) && /\b20\b/.test(txt), txt.slice(0, 400));
  check('no muestra las observaciones internas ni el libro vacío', !/Pidió que/.test(txt) && !/Facturas/.test(txt), txt.slice(0, 400));
  check('usa el logo oficial', await hoja.$eval('.cab img', (i) => i.naturalWidth > 0 && /nova\.svg$/.test(i.src)));
  if (process.env.CAPTURA_HOJA) await hoja.pdf({ path: process.env.CAPTURA_HOJA, format: 'A4' });
  check('sin errores de JavaScript', errores.length === 0, errores.join(' | '));

  await browser.close(); srv.kill();
  console.log(`\n${ok} OK, ${fail} con problemas`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
