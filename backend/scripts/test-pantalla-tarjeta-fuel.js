#!/usr/bin/env node
// La tarjeta "Fuel: facturado / calculado" de Salidas (09/12/2026, administración).
//
// El caso: la factura trae más fuel que el calculado, la oficina toca "Cobrar al cliente"
// en la tarjeta y guarda la "Diferencia de fuel"… y la tarjeta volvía a aparecer, porque
// el aviso no descontaba ese cargo. Lo mismo la celda roja de Flete+Fuel UPS.
// Acá se recorre la pantalla completa: tarjeta → cobrar → se va y NO vuelve (ni al
// recargar) → anular el cargo la trae de nuevo → cargo parcial deja lo que falta.
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3989;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_pantalla_tarjeta_fuel.db';
const TOKEN = 'token-test-tarjeta-fuel';
const GUIA = '1Z000TARJFUEL0001';
let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  prepararDb(DB);
  const sqlite3 = require('sqlite3');
  const raw = new sqlite3.Database(DB);
  const run = (sql, p = []) => new Promise((res, rej) => raw.run(sql, p, function (e) { e ? rej(e) : res(this); }));
  for (const col of ['flete_facturado', 'fuel_facturado']) await run(`ALTER TABLE factura_guias ADD COLUMN ${col} REAL`).catch(() => {});
  const cli = await run("INSERT INTO clientes (nombre, tipo_cobro, tarifa_pct, activo) VALUES ('TARJETA FUEL', 'CC', 50, 1)");
  // Flete 60 + fuel 20 nuestros; la factura trae flete 60 + fuel 26 (neto 86). Nada más.
  const env = await run(`INSERT INTO envios (cliente_id, fecha, courier, servicio_ups, tipo_envio, numero_guia, pais_destino, peso_real, peso_facturable, fob, total_cobrado, flete, seguro, fuel, fuel_pct, adicionales, extras_json, costo_facturado, peso_facturado, courier_facturado, fecha_facturado, estado_revision, entrega)
    VALUES (?, '2026-11-12', 'UPS', 'UPS_EXP', 'exportacion', ?, 'Reino Unido', 8, 8, 0, 200, 60, 0, 20, 33.33, 0, '[]', 86.00, 8, 'UPS', '2026-11-30', 'pendiente', 'normal')`, [cli.lastID, GUIA]);
  const fac = await run(`INSERT INTO facturas_cargadas (numero_factura, fecha_factura, fecha_carga, courier, total_declarado, subtotal_factura, percepciones, tipo) VALUES ('F-FUEL-1', '2026-11-30', '2026-12-01', 'UPS', 86.00, 86.00, 0, 'flete')`);
  await run(`INSERT INTO factura_guias (factura_id, envio_id, numero_guia, pais, peso_facturado, neto, total_recargos, costo_total, cargos_json, encontrada, flete_facturado, fuel_facturado)
    VALUES (?, ?, ?, 'Reino Unido', 8, 86, 0, 86.00, '[]', 1, 60, 26)`, [fac.lastID, env.lastID, GUIA]);
  await new Promise((r) => raw.close(r));

  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logOut = '', logErr = '';
  srv.stdout.on('data', (d) => { logOut += d; }); srv.stderr.on('data', (d) => { logErr += d; });
  const matar = () => { try { srv.kill(); } catch {} };
  process.on('exit', matar);
  await esperarServidor(srv, BASE, () => logErr, () => logOut);
  await abrirSesion(DB, TOKEN);
  const api = (ruta) => fetch(`${BASE}${ruta}`, { headers: { Cookie: `nova_session=${TOKEN}` } }).then((r) => r.json());

  const cand = [process.env.CHROME_PATH, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].filter(Boolean);
  const exe = cand.find((p) => fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/jsdelivr|ERR_TUNNEL|Failed to load resource/.test(m.text())) errores.push(m.text()); });
  page.on('dialog', (d) => d.accept());

  const celdaUps = () => page.$eval('tr[data-envio-id] td[data-col="flete_fuel_ups"]', (td) => ({ t: td.textContent.trim(), rojo: td.classList.contains('cell-desvio-rojo'), title: td.title }));
  const bloque = async () => (await page.textContent('#saled-factura-block').catch(() => '')).replace(/\s+/g, ' ');
  const abrir = async () => {
    await page.goto(`${BASE}/pages/salidas.html?buscar=${GUIA}`);
    await esperar(2500);
  };
  const abrirModal = async () => { await page.click(`text=${GUIA}`); await esperar(1200); };

  console.log('\n1. La tarjeta aparece\n');
  await abrir();
  let chip = await page.$('.chip-anom');
  check('la fila tiene el chip ⚠ 1', !!chip && /1/.test(await chip.textContent()));
  let c = await celdaUps();
  check('Flete+Fuel UPS 86.00 en rojo (+6.00)', /86[.,]00/.test(c.t) && c.rojo && /\+6\.00/.test(c.title), JSON.stringify(c));
  await abrirModal();
  let b = await bloque();
  check('el modal muestra la tarjeta "Fuel: facturado USD 26.00, calculado USD 20.00 (+6.00)"', /Fuel: facturado USD 26\.00, calculado USD 20\.00 \(\+6\.00\)/.test(b), b.slice(0, 250));

  console.log('\n2. "Cobrar al cliente" → la tarjeta se va y no vuelve\n');
  await page.click('.saled-anom-cobrar');
  await esperar(500);
  check('abre el cargo precargado: Diferencia de fuel, 6.00', (await page.inputValue('#saled-cargo-tipo')) === 'fuel' && (await page.inputValue('#saled-cargo-monto')) === '6.00');
  await page.click('#saled-cargo-form button[type="submit"]');
  await esperar(2000);
  b = await bloque();
  const cargos = await page.textContent('#saled-cargos-block');
  check('el cargo queda en Cargos posteriores', /Diferencia de fuel/.test(cargos), cargos.replace(/\s+/g, ' ').slice(0, 200));
  check('la tarjeta de fuel YA NO está (antes volvía a aparecer)', !/Fuel: facturado/.test(b) && /Sin diferencias contra lo previsto/.test(b), b.slice(0, 250));
  check('la fila ya no tiene el chip ⚠', !(await page.$('.chip-anom')));
  c = await celdaUps();
  check('la celda Flete+Fuel UPS deja de estar en rojo y el tooltip dice lo ya cargado', !c.rojo && /ya cargado como diferencia de fuel: 6\.00/.test(c.title), JSON.stringify(c));
  let an = await api(`/api/salidas/${env.lastID}/anomalias`);
  check('el servidor tampoco la devuelve', Array.isArray(an.anomalias) && an.anomalias.length === 0, JSON.stringify(an));
  const rev = await api('/api/facturas/guias?todo=1');
  const gRev = (rev.guias || []).find((g) => g.id === env.lastID);
  check('ni la bandeja "Revisar guías" de Facturas', !gRev || (gRev.anomalias || []).length === 0, JSON.stringify(gRev && gRev.anomalias));

  console.log('\n3. Recargando la pantalla sigue sin aparecer\n');
  await abrir();
  check('sin chip ⚠ después de recargar', !(await page.$('.chip-anom')));
  c = await celdaUps();
  check('la celda sigue sin rojo', !c.rojo, JSON.stringify(c));
  await abrirModal();
  b = await bloque();
  check('el modal dice "Sin diferencias contra lo previsto"', /Sin diferencias contra lo previsto/.test(b), b.slice(0, 200));

  console.log('\n4. Anular el cargo trae la tarjeta de vuelta\n');
  await page.click('.saled-cargo-del');
  await esperar(2000);
  b = await bloque();
  check('la tarjeta vuelve con los +6.00', /Fuel: facturado USD 26\.00, calculado USD 20\.00 \(\+6\.00\)/.test(b), b.slice(0, 250));
  c = await celdaUps();
  check('y la celda vuelve a rojo', c.rojo, JSON.stringify(c));

  console.log('\n5. Un cargo parcial deja la tarjeta por lo que falta\n');
  await page.click('#saled-cargo-btn');
  await esperar(300);
  await page.selectOption('#saled-cargo-tipo', 'fuel');
  await page.fill('#saled-cargo-monto', '2');
  await page.click('#saled-cargo-form button[type="submit"]');
  await esperar(2000);
  b = await bloque();
  check('la tarjeta dice "ya cargado USD 2.00 (+4.00)"', /Fuel: facturado USD 26\.00, calculado USD 20\.00 · ya cargado USD 2\.00 \(\+4\.00\)/.test(b), b.slice(0, 250));
  c = await celdaUps();
  check('la celda sigue en rojo: faltan 4', c.rojo && /ya cargado como diferencia de fuel: 2\.00/.test(c.title), JSON.stringify(c));
  await page.click('.saled-anom-cobrar');
  await esperar(500);
  check('"Cobrar al cliente" ahora propone solo lo que falta (4.00)', (await page.inputValue('#saled-cargo-monto')) === '4.00');

  check('ningún error en la pantalla', errores.length === 0, errores.slice(0, 3).join(' | '));
  console.log(`\n${ok} pasaron · ${fail} fallaron`);
  await browser.close(); matar();
  process.exitCode = fail ? 1 : 0;
  setTimeout(() => process.exit(fail ? 1 : 0), 1500).unref();
})().catch((e) => { console.error('✗', e); process.exit(1); });
