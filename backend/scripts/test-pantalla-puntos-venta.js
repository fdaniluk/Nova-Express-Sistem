#!/usr/bin/env node
// Puntos de venta, etapa 1 (01/12/2026): cotizador para el local, por ahora SOLO administradores.
//   precio = tarifa del escalón × (1 − descuento) + extracargos al costo (mismo motor que la oficina)
//   ganancia del punto = comisión sobre la tarifa, no sobre los extracargos
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3994;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_pantalla_puntos_venta.db';
const TOKEN = 'token-test-pdv';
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
  const J = (m, u, b, h = H) => fetch(BASE + '/api' + u, { method: m, headers: h, body: b ? JSON.stringify(b) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

  const cfg = await J('GET', '/pdv/config');
  check('el administrador recibe la tarifa de puntos de venta', cfg.status === 200 && cfg.body.tarifa && cfg.body.tarifa.paquete['10'][1] === 212.10, JSON.stringify(cfg.body).slice(0, 120));
  check('sin sesión no se entrega', (await J('GET', '/pdv/config', null, { 'Content-Type': 'application/json' })).status === 401);
  // Un usuario común (no admin) no la ve.
  const alta = await J('POST', '/usuarios', { usuario: 'local1', password: 'Clave-de-prueba-1', rol: 'empleado', ver_dashboard: 0, editar_config: 0, ver_salud: 0, cerrar_mes: 0, confirmar_pagos: 0 });
  const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'local1', password: 'Clave-de-prueba-1' }) });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const comoOperador = await J('GET', '/pdv/config', null, { 'Content-Type': 'application/json', Cookie: cookie });
  check('un usuario que no es administrador recibe 403', alta.status < 300 && login.status === 200 && comoOperador.status === 403, `${alta.status} ${login.status} ${comoOperador.status} ${JSON.stringify(alta.body).slice(0, 80)}`);

  const exe = [process.env.CHROME_PATH, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].filter(Boolean).find((p) => fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = []; page.on('pageerror', (e) => errores.push(e.message));
  await page.goto(`${BASE}/pages/puntos-venta.html`, { waitUntil: 'networkidle' });
  await esperar(300);
  const txt = (id) => page.textContent('#' + id);
  check('la pantalla abre y avisa que es solo para administradores', /solo administradores/i.test(await page.textContent('.pdv-armado')));
  check('el menú tiene "Puntos de venta" y está marcado', (await page.locator('a.nav-item.active[href="puntos-venta.html"]').count()) === 1);
  check('sin datos no muestra precio', (await txt('pdv-total')).trim() === '—');

  const caja = async (i, p, l, a, h) => { const f = page.locator('.pdv-bulto').nth(i); await f.locator('.b-peso').fill(String(p)); await f.locator('.b-largo').fill(String(l)); await f.locator('.b-ancho').fill(String(a)); await f.locator('.b-alto').fill(String(h)); };
  // Caso del diseño: EE.UU., 1 caja de 4,2 kg (40×30×25) → factura 6 kg → escalón de 10 kg, zona 2:
  // 212,10 × 0,90 = 190,89 · ganancia 20 % = 38,18 · + procesamiento EE.UU. 2,50.
  await page.selectOption('#pdv-pais', 'Estados Unidos');
  await caja(0, 4.2, 40, 30, 25);
  await esperar(200);
  check('EE.UU., 4,2 kg en caja 40×30×25: cobra 193,39 (190,89 + 2,50 de procesamiento)', (await txt('pdv-total')).includes('193,39'), await txt('pdv-total'));
  check('la ganancia del punto es 38,18 (20 % de la tarifa, no de los extracargos)', (await txt('pdv-ganancia')).includes('38,18'), await txt('pdv-ganancia'));
  const porque = await page.textContent('#pdv-porque');
  check('explica que se cobra por volumen y qué escalón paga', /ocupa 6 kg/.test(porque) && /escalón de 10 kg/.test(porque), porque.replace(/\s+/g, ' ').slice(0, 300));
  await page.check('#pdv-residencial'); await esperar(150);
  check('entrega en casa particular suma 6,00 y lo explica; la ganancia no cambia', (await txt('pdv-total')).includes('199,39') && /casa particular/.test(await page.textContent('#pdv-lineas')) && (await txt('pdv-ganancia')).includes('38,18'), await txt('pdv-total'));
  await page.fill('#pdv-valor', '120'); await page.check('#pdv-asegurado'); await esperar(150);
  check('el seguro se suma al costo (15,00)', (await txt('pdv-total')).includes('214,39'), await txt('pdv-total'));
  await page.uncheck('#pdv-asegurado'); await page.uncheck('#pdv-residencial'); await esperar(150);

  // Otra zona y otro escalón: España (zona 3), 0,8 kg → escalón 1 kg: 183,00 × 0,90 = 164,70.
  await page.selectOption('#pdv-pais', 'España'); await caja(0, 0.8, 20, 15, 10); await esperar(150);
  check('España, 0,8 kg: 164,70 y ganancia 32,94', (await txt('pdv-total')).includes('164,70') && (await txt('pdv-ganancia')).includes('32,94'), `${await txt('pdv-total')} / ${await txt('pdv-ganancia')}`);
  // Brasil (zona 1), 2 kg justos: 147,70 × 0,90 = 132,93.
  await page.selectOption('#pdv-pais', 'Brasil'); await caja(0, 2, 20, 15, 10); await esperar(150);
  check('Brasil, 2 kg: 132,93', (await txt('pdv-total')).includes('132,93'), await txt('pdv-total'));
  // Japón (zona 4), documentos 0,3 kg: 174,40 × 0,90 = 156,96.
  await page.selectOption('#pdv-pais', 'Japón'); await page.click('.pdv-op[data-contenido="documento"]'); await page.locator('.pdv-bulto .b-peso').first().fill('0.3'); await esperar(150);
  check('Japón, documentos 0,3 kg: 156,96', (await txt('pdv-total')).includes('156,96'), await txt('pdv-total'));
  await page.click('.pdv-op[data-contenido="paquete"]');

  // Dos cajas: se suman los facturables de cada una.
  await page.selectOption('#pdv-pais', 'Estados Unidos'); await caja(0, 4.2, 40, 30, 25); await page.click('#pdv-agregar'); await caja(1, 3, 30, 20, 20); await esperar(150);
  check('dos cajas (6 + 3 kg facturables = 9): sigue en el escalón de 10 kg', (await txt('pdv-total')).includes('193,39') && /facturan 9 kg/.test(await page.textContent('#pdv-porque')), await txt('pdv-total'));
  await caja(1, 9, 40, 30, 25); await esperar(150);
  check('si pasa a 15 kg facturables paga el escalón de 15: 277,70 × 0,90 + 2,50 = 252,43', (await txt('pdv-total')).includes('252,43'), await txt('pdv-total'));
  // Más de 25 kg: no cotiza, manda a consultar.
  await caja(1, 22, 40, 30, 25); await esperar(150);
  check('más de 25 kg: no inventa precio y manda a consultar a la oficina', (await txt('pdv-total')).trim() === '—' && /Consultá a la oficina/.test(await page.textContent('#pdv-consultar')), await page.textContent('#pdv-consultar'));
  await page.locator('.pdv-quitar').nth(1).click(); await esperar(150);
  // Caja larga: manejo adicional, al costo y explicado.
  await caja(0, 8, 130, 20, 20); await esperar(150);
  const larga = await page.textContent('#pdv-lineas');
  check('caja de 130 cm: suma manejo adicional (27,65) y su recargo (2,25), con el motivo', /Manejo adicional/.test(larga) && /27,65/.test(larga) && /2,25/.test(larga) && /manejo especial/.test(larga), larga.replace(/\s+/g, ' ').slice(0, 300));

  // Usuario común: la pantalla lo saca.
  const ctx2 = await browser.newContext(); await ctx2.addCookies([{ name: cookie.split('=')[0], value: cookie.split('=')[1], url: BASE }]);
  const p2 = await ctx2.newPage(); await p2.goto(`${BASE}/pages/puntos-venta.html`); await esperar(900);
  check('un usuario que no es administrador es redirigido fuera de la pantalla', !/puntos-venta\.html/.test(p2.url()), p2.url());
  await p2.goto(`${BASE}/pages/envios.html`); await esperar(700);
  check('y no ve "Puntos de venta" en el menú', !(await p2.locator('a[href="puntos-venta.html"]').isVisible().catch(() => false)));

  check('sin errores de JavaScript', errores.length === 0, errores.join(' | '));
  await browser.close();
  srv.kill();
  console.log(`\n${ok} ok, ${fail} con falla`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
