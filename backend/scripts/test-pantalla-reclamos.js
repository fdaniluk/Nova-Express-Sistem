#!/usr/bin/env node
// Reclamos de cobranza (16/12/2026): se anotan desde la ficha del cliente, quedan en la lista
// y en la pantalla de saldos se ve el último y la promesa de pago. Servidor de verdad, base nueva.
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3982;
const BASE = `http://localhost:${PORT}`;
const DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nova-reclamos-')), 'nova.db');
const TOKEN = 'token-test-reclamos';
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

  const cli = await J('POST', '/clientes', { nombre: 'Cliente Reclamos Test', tipo_cobro: 'CC' });
  const id = cli.body.id || (cli.body.cliente && cli.body.cliente.id);
  check('fixture: cliente creado', !!id, JSON.stringify(cli.body).slice(0, 120));
  const deuda = await J('POST', '/cobranzas/comprobantes', { cliente_id: id, libro: 'SF', tipo: 'ND', fecha: dia(-40), importe: 320, moneda: 'USD', descripcion: 'Liquidación de prueba' });
  check('fixture: deuda de USD 320', deuda.status === 201, JSON.stringify(deuda.body).slice(0, 160));

  console.log('\n1. Reglas al anotar\n');
  const R = (b) => J('POST', `/cobranzas/clientes/${id}/reclamos`, b);
  check('sin "por dónde" no se guarda', (await R({ fecha: dia(-1), texto: 'x' })).status === 400);
  check('fecha futura no se guarda', (await R({ fecha: dia(2), medio: 'whatsapp' })).status === 400);
  check('promesa anterior al reclamo no se guarda', (await R({ fecha: dia(-1), medio: 'whatsapp', promesa_pago_fecha: dia(-5) })).status === 400);
  check('cliente que no existe: no se guarda', (await J('POST', '/cobranzas/clientes/999999/reclamos', { medio: 'whatsapp' })).status === 400);
  const r1 = await R({ fecha: dia(-10), medio: 'telefono', texto: 'Se le pidió la liquidación', respuesta_cliente: 'Paga la semana que viene', promesa_pago_fecha: dia(-5) });
  check('un reclamo completo se guarda con quién lo anotó', r1.status === 201 && r1.body.usuario && r1.body.medio === 'telefono', JSON.stringify(r1.body).slice(0, 200));
  const sinSesion = await fetch(BASE + `/api/cobranzas/clientes/${id}/reclamos`).then((r) => r.status);
  check('sin sesión no se ven los reclamos', sinSesion === 401, String(sinSesion));

  console.log('\n2. En la pantalla\n');
  const exe = [process.env.CHROME_TEST, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].find((p) => p && fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1100 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(String(e)));
  await page.goto(`${BASE}/pages/cobranzas.html`); await esperar(1800);
  const fila = await page.$eval('#tabla-saldos', (t) => t.innerText);
  check('en saldos se ve el último reclamo y que prometió pagar (ya pasó)', /prometió pagar el/.test(fila) && !/nunca/.test(fila), fila.slice(0, 200));
  check('la promesa incumplida se marca', !!(await page.$('#tabla-saldos .cob-promesa.vencida')));

  await page.goto(`${BASE}/pages/cobranzas.html?cliente=${id}`); await esperar(1800);
  let lista = await page.$eval('#rc-lista', (t) => t.innerText);
  check('la ficha lista el reclamo con lo que contestó', /Teléfono/.test(lista) && /Paga la semana que viene/.test(lista) && /no cumplió/.test(lista), lista);
  check('el formulario arranca cerrado', await page.$eval('#rc-form', (f) => f.classList.contains('hidden')));
  await page.click('#rc-nuevo');
  check('"Anotar reclamo" abre el formulario con la fecha de hoy', (await page.inputValue('#rc-fecha')) === dia(0) && !(await page.$eval('#rc-form', (f) => f.classList.contains('hidden'))));
  await page.fill('#rc-texto', 'Segundo aviso por la liquidación');
  await page.fill('#rc-respuesta', 'Transfiere el viernes');
  await page.fill('#rc-promesa', dia(3));
  await page.click('#rc-guardar'); await esperar(900);
  lista = await page.$eval('#rc-lista', (t) => t.innerText);
  const filas = await page.$$eval('#rc-lista tr', (t) => t.length);
  check('se guarda, aparece primero y el formulario se cierra', filas === 2 && lista.indexOf('Segundo aviso') < lista.indexOf('Se le pidió') && await page.$eval('#rc-form', (f) => f.classList.contains('hidden')), lista);
  check('la promesa vieja deja de marcarse (manda la del último reclamo)', !/no cumplió/.test(lista), lista);
  check('el contador dice 2', (await page.textContent('#rc-n')).trim() === '2');
  if (process.env.CAPTURA) await (await page.$('#card-reclamos')).screenshot({ path: process.env.CAPTURA });
  await page.click('#btn-volver'); await esperar(1500);
  const fila2 = await page.$eval('#tabla-saldos', (t) => t.innerText);
  check('al volver a saldos se ve la promesa nueva', /promete pagar el/.test(fila2), fila2.slice(0, 200));
  check('sin errores de JavaScript', errores.length === 0, errores.join(' | '));

  await browser.close(); srv.kill();
  console.log(`\n${ok} OK, ${fail} con problemas`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
