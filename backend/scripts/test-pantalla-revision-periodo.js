#!/usr/bin/env node
// Período de revisión de facturas (03/12/2026): "Revisar guías" es el período que se está
// cargando y "Pendientes anteriores" lo que quedó sin aprobar al cerrar un período. Lo
// aprobado sale de la lista en el acto, venga la ✓ de Facturas o de Salidas.
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3968;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_pantalla_periodo.db';
const TOKEN = 'token-test-periodo';
let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  prepararDb(DB);
  const sqlite3 = require('sqlite3');
  const raw = new sqlite3.Database(DB);
  const run = (sql, p = []) => new Promise((res, rej) => raw.run(sql, p, function (e) { e ? rej(e) : res(this); }));
  for (const col of ['flete_facturado', 'fuel_facturado']) await run(`ALTER TABLE factura_guias ADD COLUMN ${col} REAL`).catch(() => {});
  const cli = await run("INSERT INTO clientes (nombre, tipo_cobro, tarifa_pct, activo) VALUES ('PERIODO SA', 'CC', 50, 1)");
  const E = (guia, fecha, fechaFac, estado, liquidado) => run(`INSERT INTO envios (cliente_id, fecha, courier, servicio_ups, tipo_envio, numero_guia, pais_destino, peso_real, peso_facturable, fob, total_cobrado, flete, seguro, fuel, adicionales, costo_facturado, peso_facturado, courier_facturado, fecha_facturado, estado_revision, entrega, liquidado)
    VALUES (?, ?, 'UPS', 'UPS_EXP', 'exportacion', ?, 'Chile', 8, 8, 100, 100, 60, 0, 20, 0, 99.00, 8, 'UPS', ?, ?, 'normal', ?)`, [cli.lastID, fecha, guia, fechaFac, estado, liquidado]);
  const eA = await E('1ZPERIODO0000000A', '2026-09-10', '2026-09-30', 'a_revisar', 1);   // septiembre, ya liquidada
  const eB = await E('1ZPERIODO0000000B', '2026-10-12', '2026-10-31', 'a_revisar', 0);   // octubre
  const eC = await E('1ZPERIODO0000000C', '2026-11-15', '2026-11-30', 'pendiente', 0);   // noviembre (margen bajo)
  const eD = await E('1ZPERIODO0000000D', '2026-11-18', '2026-11-30', 'pendiente', 0);   // noviembre (margen bajo)
  await new Promise((r) => raw.close(r));

  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logOut = '', logErr = '';
  srv.stdout.on('data', (d) => { logOut += d; }); srv.stderr.on('data', (d) => { logErr += d; });
  const matar = () => { try { srv.kill(); } catch {} };
  process.on('exit', matar);
  await esperarServidor(srv, BASE, () => logErr, () => logOut);
  await abrirSesion(DB, TOKEN);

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

  const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };
  const J = (m, u, b) => fetch(BASE + '/api' + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const filas = async () => (await page.$$eval('#fac-table-body tr', (trs) => trs.map((t) => (t.querySelector('td.mono') || t).textContent.trim())));
  const badge = (id) => page.$eval('#' + id, (b) => (b.classList.contains('hidden') ? '' : b.textContent));

  console.log('\n1. Antes de cerrar: todo junto en "Revisar guías"\n');
  let g = (await J('GET', '/facturas/guias')).body.guias;
  check('la API trae las 4 guías, ninguna en "anteriores"', g.length === 4 && g.every((x) => x.atrasada === false) && g.find((x) => x.numero_guia.endsWith('A')).liquidado === true, JSON.stringify(g.map((x) => [x.numero_guia.slice(-1), x.atrasada, x.liquidado])));
  await page.goto(`${BASE}/pages/facturas.html`); await esperar(1200);
  await page.click('.tab[data-tab="revisar"]'); await esperar(1200);
  check('"Revisar guías" muestra las 4 y su contador dice 4', (await filas()).length === 4 && (await badge('revisar-badge')) === '4' && (await badge('anteriores-badge')) === '', `${(await filas()).join(',')} · ${await badge('revisar-badge')}`);
  check('propone cerrar hasta la fecha de la última factura (30/11/2026)', (await page.inputValue('#fac-periodo-hasta')) === '2026-11-30');

  console.log('\n2. Cerrar el período hasta el 31/10\n');
  check('sin fecha el servidor no cierra nada (400)', (await J('POST', '/facturas/periodo/cerrar', {})).status === 400);
  await page.fill('#fac-periodo-hasta', '2026-10-31');
  await page.click('#btn-cerrar-periodo'); await esperar(1500);
  check('avisa cuántas pasaron', /2 guía\(s\) pasaron a "Pendientes anteriores"/.test(await page.textContent('#alert-box')), await page.textContent('#alert-box'));
  let f = await filas();
  check('"Revisar guías" queda solo con noviembre (C y D)', f.length === 2 && f.every((x) => /[CD]$/.test(x)) && (await badge('revisar-badge')) === '2', f.join(','));
  check('y "Pendientes anteriores" lleva el contador 2', (await badge('anteriores-badge')) === '2');
  await page.click('.tab[data-tab="anteriores"]'); await esperar(1200);
  f = await filas();
  check('"Pendientes anteriores" muestra septiembre y octubre (A y B), con su título', f.length === 2 && f.every((x) => /[AB]$/.test(x)) && /Pendientes anteriores/.test(await page.textContent('#fac-revisar-titulo')), f.join(','));
  check('ahí no se ofrece cerrar período, sino aprobar juntas', !(await page.isVisible('#fac-periodo-actual')) && (await page.isVisible('#btn-aprobar-liquidadas')) && /\(1\)/.test(await page.textContent('#btn-aprobar-liquidadas')) && /\(2\)/.test(await page.textContent('#btn-aprobar-visibles')));
  check('cerrar no aprobó ni cambió el estado de nada', (await J('GET', '/facturas/guias')).body.guias.filter((x) => x.estado_revision === 'a_revisar').length === 2);

  console.log('\n3. Lo aprobado sale de la lista, venga de donde venga la ✓\n');
  await page.click('.tab[data-tab="revisar"]'); await esperar(1200);
  await page.click('#fac-table-body tr:first-child .btn-ok.btn-accion'); await esperar(700);
  f = await filas();
  check('"✓ Aprobar" en la lista: la fila desaparece en el acto y el contador baja a 1', f.length === 1 && (await badge('revisar-badge')) === '1', f.join(','));
  const queda = (await J('GET', '/facturas/guias')).body.guias.find((x) => !x.atrasada);
  // La ✓ de Salidas pega al mismo lugar: se aprueba por la API y se vuelve a la pestaña.
  check('la ✓ dada desde Salidas (misma API) → 200', (await J('PATCH', `/facturas/guias/${queda.id}/estado`, { estado_revision: 'revisado_ok' })).status === 200);
  await page.click('.tab[data-tab="anteriores"]'); await esperar(900);
  await page.click('.tab[data-tab="revisar"]'); await esperar(1200);
  check('al volver a "Revisar guías" ya no está: la lista se recarga sola', /No hay nada para revisar en este período/.test(await page.textContent('#fac-table-body')) && (await badge('revisar-badge')) === '', (await page.textContent('#fac-table-body')).trim());
  check('las de períodos anteriores siguen en su pestaña (nadie las sacó)', (await badge('anteriores-badge')) === '2');

  // "Sacar de la lista sin aprobar" (03/12/2026): se va de Facturas y no cambia ni el estado
  // ni los números. Se prueba con una guía aparte, cerrando su período primero.
  console.log('\n3b. Sacar de la lista sin aprobar: los números quedan como están\n');
  const extra = await J('POST', '/envios', { cliente_id: (await J('GET', '/clientes')).body.find((c) => c.nombre === 'PERIODO SA').id, fecha: '2026-10-05', courier: 'UPS', tipo_envio: 'exportacion', numero_guia: '1ZPERIODO0000000X', pais_destino: 'Chile', peso_real: 8, peso_facturable: 8, fob: 100, total_cobrado: 100, flete: 60, fuel: 20 });
  check('fixture: un envío más', extra.status < 300 && extra.body.id > 0, JSON.stringify(extra.body).slice(0, 120));
  check('una guía que no está en "anteriores" no se puede sacar (0)', (await J('POST', '/facturas/guias/archivar', { ids: [extra.body.id] })).body.sacadas === 0);
  await page.click('.tab[data-tab="anteriores"]'); await esperar(1200);
  await page.fill('#fac-revisar-buscar', '0000000B'); await esperar(300);
  const antesB = (await J('GET', '/envios')).body.find((e) => e.numero_guia === '1ZPERIODO0000000B');
  check('con el buscador puesto, el botón dice "Sacar de la lista sin aprobar (1)"', /\(1\)/.test(await page.textContent('#btn-archivar-visibles')), await page.textContent('#btn-archivar-visibles'));
  await page.click('#btn-archivar-visibles'); await esperar(1500);
  await page.fill('#fac-revisar-buscar', ''); await esperar(300);
  f = await filas();
  const despuesB = (await J('GET', '/envios')).body.find((e) => e.numero_guia === '1ZPERIODO0000000B');
  check('B salió de la lista y A sigue', f.length === 1 && /A$/.test(f[0]) && /1 guía\(s\) salieron de la lista/.test(await page.textContent('#alert-box')), f.join(','));
  check('B no se aprobó: sigue "a revisar" y su ganancia es la misma de antes', despuesB.estado_revision === 'a_revisar' && despuesB.profit === antesB.profit && despuesB.porcentaje === antesB.porcentaje, JSON.stringify([antesB.estado_revision, antesB.profit, despuesB.estado_revision, despuesB.profit]));
  check('y tampoco vuelve a "Revisar guías"', !(await J('GET', '/facturas/guias')).body.guias.some((x) => x.numero_guia.endsWith('B')));
  check('si después la aprueban desde Salidas, se aprueba normal', (await J('PATCH', `/facturas/guias/${despuesB.id}/estado`, { estado_revision: 'revisado_ok' })).status === 200);

  console.log('\n4. Aprobar juntas las que ya se revisaron\n');
  await page.click('.tab[data-tab="anteriores"]'); await esperar(1200);
  await page.click('#btn-aprobar-liquidadas'); await esperar(1500);
  f = await filas();
  check('"Aprobar las liquidadas": aprueba A y no queda nada pendiente de períodos anteriores', /1 guía\(s\) aprobadas/.test(await page.textContent('#alert-box')) && /No quedó nada pendiente de períodos anteriores/.test(await page.textContent('#fac-table-body')) && (await badge('anteriores-badge')) === '', f.join(','));
  g = (await J('GET', '/facturas/guias')).body.guias;
  check('las 4 quedaron aprobadas y fuera de las dos listas', g.length === 0);
  check('aprobar sin guías → 400', (await J('POST', '/facturas/guias/aprobar', { ids: [] })).status === 400);
  check('ningún error en la pantalla', errores.length === 0, errores.slice(0, 3).join(' | '));

  console.log(`\n${ok} pasaron · ${fail} fallaron`);
  await browser.close(); matar();
  process.exitCode = fail ? 1 : 0;
  setTimeout(() => process.exit(fail ? 1 : 0), 1500).unref();
})().catch((e) => { console.error('✗', e); process.exit(1); });
