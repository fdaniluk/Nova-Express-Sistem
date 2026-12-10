#!/usr/bin/env node
// El courier del envío en Operaciones (10/12/2026, pedido de Felipe): la etiqueta DHL / UPS
// que se declara en Pickups tiene que verse también en la tarjeta de Operaciones, y un
// envío sin pickup (que no pasa por Pickups) tiene que poder declararlo ahí mismo.
let chromium;
try { ({ chromium } = require('playwright')); } catch { chromium = null; }
const fs = require('fs'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');

const PORT = process.env.PORT_TEST || 3993;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_courier_operaciones.db';
const TOKEN = 'token-test-courier-operaciones';
const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };

let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
function ymd(dias = 0) { const d = new Date(); d.setDate(d.getDate() + dias); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; }

(async () => {
  prepararDb(DB, { desdeProduccion: false });
  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let lo = '', le = ''; srv.stdout.on('data', (x) => { lo += x; }); srv.stderr.on('data', (x) => { le += x; });
  const matar = () => { try { srv.kill(); } catch {} };
  process.on('exit', matar);
  await esperarServidor(srv, BASE, () => le, () => lo);
  await abrirSesion(DB, TOKEN);
  const post = (url, body) => fetch(`${BASE}/api${url}`, { method: 'POST', headers: H, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  const get = (url) => fetch(`${BASE}/api${url}`, { headers: H }).then((r) => r.json());

  const cli = (await post('/clientes', { nombre: 'COURIER OPS', tarifa_pct: 80 })).body;
  const hoy = ymd(), ayer = ymd(-1);
  const pickup = (extra) => post('/pickups', { cliente_id: cli.id, direccion: 'Av. Siempre Viva 742', fecha: hoy, hora_inicio: '10:00', hora_fin: '12:00', mostrar_en_operaciones: true, ...extra });

  console.log('\n1. El courier declarado en Pickups llega a Operaciones\n');
  const pDhl = await pickup({ courier: 'DHL' });
  const pUps = await pickup({ courier: 'UPS', hora_inicio: '13:00', hora_fin: '15:00' });
  const pNada = await pickup({ hora_inicio: '16:00', hora_fin: '17:00' });
  const pViejo = await pickup({ courier: 'UPS', fecha: ayer });
  check('se crean los pickups', [pDhl, pUps, pNada, pViejo].every((p) => p.status === 201), JSON.stringify([pDhl.status, pUps.status, pNada.status, pViejo.status]));
  let ops = await get(`/operaciones?fecha=${hoy}`);
  const de = (id) => ops.pickups.find((p) => p.id === id);
  check('el de DHL viaja con su courier', de(pDhl.body.id) && de(pDhl.body.id).courier === 'DHL', JSON.stringify(de(pDhl.body.id)));
  check('el de UPS también', de(pUps.body.id) && de(pUps.body.id).courier === 'UPS');
  check('el que no lo declaró viaja sin courier', de(pNada.body.id) && de(pNada.body.id).courier == null);
  const rez = (ops.rezagados || []).find((p) => p.id === pViejo.body.id);
  check('un rezagado de ayer también lo trae', rez && rez.courier === 'UPS', JSON.stringify(ops.rezagados));

  console.log('\n2. Un envío sin pickup lo puede declarar desde Operaciones\n');
  const sUps = await post('/operaciones/sueltos', { cliente_id: cli.id, fecha: hoy, titulo: 'Impo repuestos', courier: 'ups' });
  check('se guarda el courier (acepta minúsculas)', sUps.status === 201 && sUps.body.courier === 'UPS', JSON.stringify(sUps.body && sUps.body.courier));
  const sSin = await post('/operaciones/sueltos', { cliente_id: cli.id, fecha: hoy, titulo: 'Sin courier' });
  check('sin declararlo queda vacío, como antes', sSin.status === 201 && sSin.body.courier == null);
  const sRaro = await post('/operaciones/sueltos', { cliente_id: cli.id, fecha: hoy, titulo: 'Otro', courier: 'FEDEX' });
  check('un valor que no es DHL ni UPS no se guarda', sRaro.status === 201 && sRaro.body.courier == null);
  const enPickups = await get(`/pickups?desde=${hoy}&hasta=${hoy}`);
  check('el envío sin pickup sigue sin aparecer en la pantalla de Pickups', !enPickups.some((p) => p.id === sUps.body.id));

  console.log('\n3. La pantalla de Operaciones\n');
  if (!chromium) { console.log('  · playwright no está instalado: se saltea la pantalla'); }
  else {
    const cand = [process.env.CHROME_PATH, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].filter(Boolean);
    const exe = cand.find((p) => fs.existsSync(p));
    const browser = await chromium.launch(exe ? { executablePath: exe } : {});
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
    const page = await ctx.newPage();
    const errores = [];
    page.on('pageerror', (e) => errores.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/jsdelivr|ERR_TUNNEL|Failed to load resource/.test(m.text())) errores.push(m.text()); });
    await page.goto(`${BASE}/pages/operaciones.html`); await esperar(2000);
    const badge = (id) => page.$eval(`.op-card[data-pickup-id="${id}"]`, (c) => { const b = c.querySelector('.courier-badge'); return b ? { t: b.textContent.trim(), cls: b.className, enCabecera: !!b.closest('.op-top'), fondo: getComputedStyle(b).backgroundColor } : null; }).catch(() => 'sin tarjeta');
    const bDhl = await badge(pDhl.body.id);
    check('la tarjeta del pickup de DHL muestra la etiqueta DHL junto al cliente', bDhl && bDhl.t === 'DHL' && /courier-badge-dhl/.test(bDhl.cls) && bDhl.enCabecera, JSON.stringify(bDhl));
    check('con el amarillo de DHL (los estilos están cargados en esta pantalla)', bDhl && bDhl.fondo === 'rgb(255, 204, 0)', JSON.stringify(bDhl));
    const bUps = await badge(pUps.body.id);
    check('la de UPS muestra UPS, en marrón', bUps && bUps.t === 'UPS' && bUps.fondo === 'rgb(53, 28, 21)', JSON.stringify(bUps));
    check('la que no declaró courier no muestra etiqueta', (await badge(pNada.body.id)) === null);
    const bRez = await badge(pViejo.body.id);
    check('el rezagado de ayer también la muestra', bRez && bRez.t === 'UPS', JSON.stringify(bRez));
    const bSuelto = await badge(sUps.body.id);
    check('el envío sin pickup cargado con UPS la muestra', bSuelto && bSuelto.t === 'UPS', JSON.stringify(bSuelto));

    await page.click('#btn-nuevo-suelto'); await esperar(900);
    check('el formulario de "Envío sin pickup" tiene el selector de courier, sin nada elegido', (await page.inputValue('#suelto-courier')) === '' && (await page.$$eval('#suelto-courier option', (o) => o.map((x) => x.value).join(','))) === ',DHL,UPS');
    await page.fill('#suelto-titulo', 'Impo desde la pantalla');
    await page.selectOption('#suelto-courier', 'DHL');
    await page.click('#btn-crear-suelto'); await esperar(1800);
    ops = await get(`/operaciones?fecha=${hoy}`);
    const nuevo = ops.pickups.find((p) => p.titulo === 'Impo desde la pantalla');
    check('al agregarlo queda guardado con DHL', nuevo && nuevo.courier === 'DHL', JSON.stringify(nuevo && nuevo.courier));
    const bNuevo = nuevo ? await badge(nuevo.id) : null;
    check('y su tarjeta aparece con la etiqueta DHL', bNuevo && bNuevo.t === 'DHL', JSON.stringify(bNuevo));
    await page.click('#btn-nuevo-suelto'); await esperar(500);
    check('al abrir el formulario de nuevo, el courier vuelve a "sin especificar"', (await page.inputValue('#suelto-courier')) === '');
    check('ningún error en la pantalla', errores.length === 0, errores.slice(0, 3).join(' | '));
    if (process.env.FOTO) await page.screenshot({ path: process.env.FOTO, fullPage: false });
    await browser.close();
  }

  console.log(`\n${ok} pasaron · ${fail} fallaron`);
  matar();
  process.exitCode = fail ? 1 : 0;
  setTimeout(() => process.exit(fail ? 1 : 0), 1500).unref();
})().catch((e) => { console.error('✗', e); process.exit(1); });
