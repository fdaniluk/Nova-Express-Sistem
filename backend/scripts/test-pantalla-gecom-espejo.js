#!/usr/bin/env node
// Copia automática del GECOM, de punta a punta con el servidor de verdad (15/12/2026):
// la PC de la oficina sube el ZIP SIN sesión (solo con su token) y la pantalla Cobranzas
// dice de cuándo son los saldos. Base nueva en /tmp; lector de archivos .fac simulado.
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn } = require('child_process');
const JSZip = require('jszip');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3981;
const BASE = `http://localhost:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-gecom-pantalla-'));
const DB = path.join(tmp, 'nova.db');
const TOKEN = 'token-test-gecom-pantalla';
const CSV = path.join(__dirname, '..', '..', 'scripts', 'gecom', 'out');
let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  prepararDb(DB, { desdeProduccion: false });
  const stub = path.join(tmp, 'exportador-simulado.js');
  fs.writeFileSync(stub, `const fs = require('fs'), path = require('path'); const out = process.argv[process.argv.indexOf('--out') + 1];
for (const f of fs.readdirSync(${JSON.stringify(CSV)})) if (f.endsWith('.csv')) fs.copyFileSync(path.join(${JSON.stringify(CSV)}, f), path.join(out, f));`);
  const env = { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production', GECOM_TOKEN: 'secreto-oficina', GECOM_APLICAR: '',
    GECOM_EXPORTADOR: stub, GECOM_DIR_ESPEJO: path.join(tmp, 'gecom'), GECOM_MAPA_CSV: path.join(tmp, 'sin-mapa.csv') };
  const levantar = async (extra) => {
    const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
    let lo = '', le = ''; srv.stdout.on('data', (d) => { lo += d; }); srv.stderr.on('data', (d) => { le += d; });
    process.on('exit', () => { try { srv.kill(); } catch {} });
    await esperarServidor(srv, BASE, () => le, () => lo);
    return srv;
  };
  let srv = await levantar({});
  await abrirSesion(DB, TOKEN);
  const z = new JSZip();
  for (const n of ['ac1h1226.fac', 'ac1d1226.fac', 'cuenta.fac', 'compensa.fac', 'zdtablacampo.dat']) z.file(n, 'x');
  const zip = await z.generateAsync({ type: 'nodebuffer' });
  const subir = (tok) => fetch(BASE + '/api/integraciones/gecom', { method: 'POST', headers: { 'Content-Type': 'application/zip', 'X-Gecom-Token': tok, 'X-Gecom-Origen': 'PC-OFICINA' }, body: zip })
    .then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

  const exe = [process.env.CHROME_TEST, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].find((p) => p && fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(String(e)));
  const abrir = async () => { await page.goto(`${BASE}/pages/cobranzas.html`); await esperar(1800); };
  const linea = async () => ({ oculta: await page.$eval('#gecom-estado', (e) => e.classList.contains('hidden')), clase: await page.$eval('#gecom-estado', (e) => e.className), txt: await page.textContent('#gecom-estado') });

  await abrir();
  check('antes de la primera copia la pantalla no muestra nada nuevo', (await linea()).oculta);

  check('sin token la subida se rechaza (401)', (await subir('cualquiera')).status === 401);
  let r = await subir('secreto-oficina');
  check('con el token la oficina sube sin sesión; sin GECOM_APLICAR solo simula', r.status === 200 && r.body.ok && r.body.aplicado === false, JSON.stringify(r.body));
  await abrir();
  let l = await linea();
  check('la pantalla dice que la copia está en prueba', !l.oculta && /es-prueba/.test(l.clase) && /en prueba/.test(l.txt), l.txt);
  check('y los saldos siguen vacíos (no se grabó)', /^\$\s?0,00/.test((await page.textContent('#tot-cf')).trim()) || (await page.textContent('#tot-cf')).includes('0,00'), await page.textContent('#tot-cf'));

  srv.kill(); await esperar(800);
  srv = await levantar({ GECOM_APLICAR: '1' });
  r = await subir('secreto-oficina');
  check('con GECOM_APLICAR=1 la copia se graba', r.status === 200 && r.body.aplicado === true, JSON.stringify(r.body));
  await abrir();
  l = await linea();
  check('la pantalla dice de cuándo son los saldos', !l.oculta && /Saldos del GECOM actualizados el \d{2}\/\d{2}\/\d{4} a las \d{2}:\d{2}/.test(l.txt), l.txt);
  check('y muestra la deuda del GECOM', (await page.textContent('#tot-cf-sub') + await page.textContent('#tot-cf')).length > 0 && !/^\$\s?0,00$/.test((await page.textContent('#tot-cf')).trim()), await page.textContent('#tot-cf'));
  if (process.env.CAPTURA) await page.screenshot({ path: process.env.CAPTURA });
  check('sin errores de JavaScript en la pantalla', errores.length === 0, errores.join(' | '));

  await browser.close(); srv.kill();
  console.log(`\n${ok} OK, ${fail} con problemas`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
