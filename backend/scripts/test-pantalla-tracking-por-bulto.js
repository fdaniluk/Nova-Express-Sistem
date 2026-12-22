#!/usr/bin/env node
/**
 * test-pantalla-tracking-por-bulto.js — Salidas: el camioncito de tracking en cada bulto
 * (pedido de Felipe, 22/12/2026).
 *
 * En un envío de varios bultos cada caja tiene su guía y se sigue por separado. Antes el
 * camioncito estaba solo en el primer renglón; ahora cada bulto con guía propia tiene el
 * suyo, y lleva a la página del courier con la guía de ESE bulto. Si se corrige la guía de
 * un bulto con el lápiz, el camioncito pasa a llevar a la nueva.
 *
 *   cd backend && node scripts/test-pantalla-tracking-por-bulto.js
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');

const PORT = process.env.PORT_TEST || 3987;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_tracking_por_bulto.db';
const TOKEN = 'token-test-tracking-por-bulto';

let ok = 0, fail = 0;
function check(nombre, cond, detalle = '') {
  if (cond) { ok++; console.log(`  ✓ ${nombre}`); }
  else { fail++; console.log(`  ✗ ${nombre}${detalle ? '  → ' + detalle : ''}`); }
}
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  prepararDb(DB);
  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logOut = '', logErr = '';
  srv.stdout.on('data', (d) => { logOut += d; });
  srv.stderr.on('data', (d) => { logErr += d; process.stderr.write('[server] ' + d); });
  let srvMuerto = false;
  const matarSrv = () => { if (srvMuerto) return; srvMuerto = true; try { srv.kill(); } catch {} };
  process.on('exit', matarSrv);
  await esperarServidor(srv, BASE, () => logErr, () => logOut);
  await abrirSesion(DB, TOKEN);
  const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };
  const j = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
  const post = (u, b) => fetch(BASE + u, { method: 'POST', headers: H, body: JSON.stringify(b) });
  const hoy = new Date().toISOString().slice(0, 10);

  const G1 = '1Z000TRKB000000001', G2 = '1Z000TRKB000000002', G3 = '1Z000TRKB000000003', G2B = '1Z000TRKB000000009';
  const cli = await j(await post('/api/clientes', { nombre: 'TRACKING POR BULTO SA', tarifa_pct: 75, tipo_cobro: 'CC' }));
  const env = await j(await post('/api/envios', {
    cliente_id: cli.id, fecha: hoy, courier: 'UPS', tipo_envio: 'exportacion', numero_guia: G1,
    pais_destino: 'Estados Unidos', servicio_ups: 'UPS_EXP', fob: 500,
    bultos: [{ peso_real: 5 }, { peso_real: 5 }, { peso_real: 5 }, { peso_real: 5 }],
  }));
  // La guía de cada bulto no viaja en el alta: se carga después, bulto por bulto (el lápiz).
  const patch = (u, b) => fetch(BASE + u, { method: 'PATCH', headers: H, body: JSON.stringify(b) });
  const salida = (await j(await fetch(BASE + '/api/salidas', { headers: H }))).find((x) => x.id === env.id);
  const bultos = (salida && salida.bultos) || [];
  const guias = [G1, G2, G3];
  let cargadas = true;
  for (let i = 0; i < guias.length; i++) {
    const r = bultos[i] ? await patch(`/api/salidas/bultos/${bultos[i].id}`, { numero_guia: guias[i] }) : { status: 0 };
    if (r.status !== 200) cargadas = false;
  }
  check('envío de 4 bultos creado (3 con guía, 1 sin)', !!env.id && bultos.length === 4 && cargadas, JSON.stringify(salida && salida.bultos).slice(0, 200));

  const cand = [process.env.CHROME_PATH, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].filter(Boolean);
  const exe = cand.find((p) => fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/jsdelivr|ERR_TUNNEL|Failed to load resource/.test(m.text())) errores.push(m.text()); });
  // Se anota a dónde quiere ir cada camioncito, sin salir de verdad a la página de UPS.
  await page.addInitScript(() => { window.__abiertos = []; window.open = (u) => { window.__abiertos.push(String(u)); return null; }; });
  await page.goto(`${BASE}/pages/salidas.html`);
  await esperar(3000);

  console.log('\n1. Un camioncito por bulto con guía\n');
  const filas = () => page.evaluate((id) => [...document.querySelectorAll(`#salidas-body tr[data-envio-id="${id}"]`)]
    .filter((tr) => tr.querySelector('td[data-col="numero_guia"]'))
    .map((tr) => {
      const c = tr.querySelector('td[data-col="numero_guia"]');
      return { sub: tr.classList.contains('bulto-detail-row'), texto: c.querySelector('.bulto-guia-text')?.textContent || '', camiones: [...c.querySelectorAll('.track-btn')].map((b) => b.dataset.guia) };
    }), env.id);
  let f = await filas();
  check('se ven los 4 renglones del envío', f.length === 4, JSON.stringify(f));
  check('el primer renglón sigue con su camioncito (guía del envío)', f[0] && !f[0].sub && f[0].camiones.join() === G1, JSON.stringify(f[0]));
  check('el bulto 2 tiene camioncito con SU guía', f[1] && f[1].sub && f[1].camiones.join() === G2, JSON.stringify(f[1]));
  check('el bulto 3 tiene camioncito con SU guía', f[2] && f[2].camiones.join() === G3, JSON.stringify(f[2]));
  check('el bulto sin guía propia no tiene camioncito', f[3] && f[3].camiones.length === 0, JSON.stringify(f[3]));

  console.log('\n2. Cada camioncito lleva al seguimiento de su bulto\n');
  const sel = (g) => `#salidas-body tr.bulto-detail-row .track-btn[data-guia="${g}"]`;
  await page.click(sel(G2));
  await page.click(sel(G3));
  const abiertos = await page.evaluate(() => window.__abiertos);
  check('el del bulto 2 abre UPS con la guía del bulto 2', abiertos[0] === `https://www.ups.com/track?loc=es_AR&tracknum=${G2}`, abiertos[0]);
  check('el del bulto 3 abre UPS con la guía del bulto 3', abiertos[1] === `https://www.ups.com/track?loc=es_AR&tracknum=${G3}`, abiertos[1]);
  check('tocar el camioncito no abre el modal del envío', !(await page.$('#sal-edit-overlay:not(.hidden)')));

  console.log('\n3. Corregir la guía de un bulto actualiza su camioncito\n');
  // Por posición (segundo renglón del envío): mientras se edita, la celda no tiene camioncito.
  const fila2 = page.locator(`#salidas-body tr[data-envio-id="${env.id}"]:has(td[data-col="numero_guia"])`).nth(1);
  await fila2.locator('.bulto-guia-edit').click();
  await fila2.locator('.bulto-guia-edit-box input').fill(G2B);
  await fila2.locator('.bulto-guia-edit-box input').press('Enter');
  await esperar(1200);
  f = await filas();
  if (f[1] && f[1].texto !== G2B) {
    // Por si Enter no guarda en esta pantalla: el primer botón del recuadro es Guardar.
    await page.locator('#salidas-body .bulto-guia-edit-box button').first().click();
    await esperar(1200);
    f = await filas();
  }
  check('el renglón muestra la guía nueva', f[1] && f[1].texto === G2B, JSON.stringify(f[1]));
  check('y el camioncito lleva a la guía nueva (uno solo)', f[1] && f[1].camiones.join() === G2B, JSON.stringify(f[1]));
  check('los demás renglones no cambiaron', f[0].camiones.join() === G1 && f[2].camiones.join() === G3 && f[3].camiones.length === 0, JSON.stringify(f));

  console.log('\n4. Sin errores de JavaScript\n');
  check('ningún error en la pantalla', errores.length === 0, errores.join(' | ').slice(0, 300));

  await page.screenshot({ path: process.env.CAPTURA || '/tmp/tracking-por-bulto.png', clip: { x: 0, y: 150, width: 1100, height: 330 } }).catch(() => {});
  await browser.close();
  matarSrv();
  console.log(`\n${ok} pasaron · ${fail} fallaron\n`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
