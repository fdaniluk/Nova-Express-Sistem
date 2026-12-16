#!/usr/bin/env node
// Plazos de pago cargados de a varios desde la pantalla de Cobranzas (16/12/2026). Con el plazo
// cargado, "Vencido" empieza a funcionar: una deuda vence a los N días de su fecha, también la
// que vino del GECOM (que trae vencimiento = fecha). Servidor de verdad, base nueva.
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3983;
const BASE = `http://localhost:${PORT}`;
const DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nova-plazos-')), 'nova.db');
const TOKEN = 'token-test-plazos';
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
  const nuevo = async (nombre, diasAtras) => {
    const c = await J('POST', '/clientes', { nombre, tipo_cobro: 'CC' });
    const id = c.body.id || (c.body.cliente && c.body.cliente.id);
    await J('POST', '/cobranzas/comprobantes', { cliente_id: id, libro: 'SF', tipo: 'ND', fecha: dia(-diasAtras), importe: 100, moneda: 'USD' });
    return id;
  };
  const viejo = await nuevo('Aaa Deuda de 45 dias', 45);
  const fresco = await nuevo('Bbb Deuda de 10 dias', 10);
  const otro = await nuevo('Ccc Deuda de 20 dias', 20);
  check('fixture: tres clientes con deuda', viejo && fresco && otro);

  console.log('\n1. Reglas\n');
  const P = (plazos) => J('POST', '/cobranzas/plazos', { plazos });
  check('plazo negativo no se guarda', (await P([{ cliente_id: viejo, dias: -3 }])).status === 400);
  check('plazo con decimales no se guarda', (await P([{ cliente_id: viejo, dias: 7.5 }])).status === 400);
  check('cliente que no existe: no se guarda nada', (await P([{ cliente_id: fresco, dias: 15 }, { cliente_id: 999999, dias: 15 }])).status === 400);
  let s = (await J('GET', '/cobranzas/saldos')).body.clientes;
  check('y el cliente bueno de ese pedido tampoco quedó cambiado', s.find((r) => r.cliente_id === fresco).plazo_pago_dias == null);
  check('sin plazo nadie figura vencido', s.every((r) => r.dias_vencido === 0));

  console.log('\n2. En la pantalla\n');
  const exe = [process.env.CHROME_TEST, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].find((p) => p && fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(String(e)));
  await page.goto(`${BASE}/pages/cobranzas.html`); await esperar(1800);
  check('arranca sin casilleros y con todos "Sin plazo definido"', (await page.$$('.pl-input')).length === 0 && (await page.$$eval('#tabla-saldos .badge', (b) => b.filter((x) => /Sin plazo/.test(x.textContent)).length)) === 3);
  await page.click('#pl-abrir'); await esperar(300);
  check('"Cargar plazos de pago" pone un casillero por cliente', (await page.$$('.pl-input')).length === 3 && (await page.textContent('#pl-cuantos')).trim() === '3');
  await page.fill(`.pl-input[data-plazo="${viejo}"]`, '30');
  await page.dispatchEvent(`.pl-input[data-plazo="${viejo}"]`, 'change'); await esperar(600);
  check('escribir los días lo guarda solo', await page.$eval(`.pl-input[data-plazo="${viejo}"]`, (i) => i.classList.contains('guardado')) && (await page.textContent('#pl-cuantos')).trim() === '2');
  check('tocar el casillero no abre la cuenta del cliente', await page.$eval('#vista-ficha', (v) => v.classList.contains('hidden')));
  await page.fill('#pl-dias', '15');
  await page.click('#pl-aplicar'); await esperar(200);
  check('"Aplicar" primero pide confirmar a cuántos', /Confirmar: 15 días a 2 clientes/.test(await page.textContent('#pl-aplicar')));
  s = (await J('GET', '/cobranzas/saldos')).body.clientes;
  check('y todavía no cambió nada', s.find((r) => r.cliente_id === fresco).plazo_pago_dias == null);
  await page.click('#pl-aplicar'); await esperar(700);
  s = (await J('GET', '/cobranzas/saldos')).body.clientes;
  check('el segundo toque pone 15 días a los que no tenían y respeta el que ya tenía 30', s.find((r) => r.cliente_id === fresco).plazo_pago_dias === 15 && s.find((r) => r.cliente_id === otro).plazo_pago_dias === 15 && s.find((r) => r.cliente_id === viejo).plazo_pago_dias === 30);
  await page.click('#pl-listo'); await esperar(1500);
  const estados = await page.$$eval('#tabla-saldos tr.fila-cliente', (t) => t.map((x) => x.innerText.replace(/\s+/g, ' ')));
  check('al salir, la deuda de 45 días con plazo 30 figura vencida 15 días', /Aaa.*Vencido 15 días/.test(estados[0]), estados[0]);
  check('la de 10 días con plazo 15 está al día', /Bbb.*Al día/.test(estados[1]), estados[1]);
  check('la de 20 días con plazo 15 está vencida 5 días', /Ccc.*Vencido 5 días/.test(estados[2]), estados[2]);
  check('la tarjeta "Vencido" cuenta 2 clientes', (await page.textContent('#tot-venc')).trim() === '2', await page.textContent('#tot-venc'));
  if (process.env.CAPTURA) await page.screenshot({ path: process.env.CAPTURA });
  await page.goto(`${BASE}/pages/cobranzas.html?cliente=${viejo}`); await esperar(1500);
  const ficha = await page.$eval('#fc-abiertos-sf', (t) => t.innerText);
  check('en la ficha la deuda muestra los 15 días de mora', ficha.includes('15 días'), ficha);
  await J('POST', '/cobranzas/plazos', { plazos: [{ cliente_id: viejo, dias: '' }] });
  s = (await J('GET', '/cobranzas/saldos')).body.clientes;
  check('vaciar el plazo lo deja sin plazo y deja de figurar vencido', s.find((r) => r.cliente_id === viejo).plazo_pago_dias == null && s.find((r) => r.cliente_id === viejo).dias_vencido === 0);
  check('sin errores de JavaScript', errores.length === 0, errores.join(' | '));

  await browser.close(); srv.kill();
  console.log(`\n${ok} OK, ${fail} con problemas`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
