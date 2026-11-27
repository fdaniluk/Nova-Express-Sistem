#!/usr/bin/env node
// Matriz de tarifas del cliente: arrastrar para copiar, como en Excel (27/11/2026, Felipe).
// "Supongamos que a un cliente le quiero poner 50 % en zona 1 a 4 y de 5 a 50 kg: escribo en
// uno de los casilleros, arrastro y se rellenan los casilleros seleccionados."
//   · en edición, la celda con valor tiene un cuadradito; se arrastra y copia SU valor al rectángulo;
//   · no toca lo que queda afuera del rectángulo, ni otra tabla;
//   · si pisa celdas con otro valor propio, pregunta; Escape cancela; nada se graba hasta soltar;
//   · también sirve para precio por kilo y para la columna "Todas".
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3993;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_pantalla_arrastrar_tarifa.db';
const TOKEN = 'token-test-arrastrar-tarifa';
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
  const J = (m, u, b) => fetch(BASE + '/api' + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const cli = (await J('POST', '/clientes', { nombre: 'ARRASTRAR SA', tarifa_pct: 75, tipo_cobro: 'CC' })).body;
  const pct = async (serv = 'DHL', tipo = 'export') => (await J('GET', `/clientes/${cli.id}/profit-matrix?servicio=${serv}&tipo=${tipo}`)).body.overrides || [];
  const kg = async (serv = 'DHL') => (await J('GET', `/clientes/${cli.id}/tarifa-kg?servicio=${serv}&tipo=export`)).body.overrides || [];
  const tramos = (await J('GET', `/clientes/${cli.id}/tramos`)).body.tramos;
  // Una celda cargada a mano, que es desde donde se arrastra: DHL expo, zona 1, primer tramo.
  const t0 = tramos[0]; const t4 = tramos[4];
  await J('PUT', `/clientes/${cli.id}/profit-matrix`, { servicio: 'DHL', tipo: 'export', zona: 1, peso_min: t0.min, peso_max: t0.max, profit_pct: 50 });
  // Y una con OTRO valor adentro del rectángulo, para ver que pregunta antes de pisar.
  await J('PUT', `/clientes/${cli.id}/profit-matrix`, { servicio: 'DHL', tipo: 'export', zona: 5, peso_min: tramos[1].min, peso_max: tramos[1].max, profit_pct: 90 });

  const exe = [process.env.CHROME_PATH, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].filter(Boolean).find((p) => fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = []; page.on('pageerror', (e) => errores.push(e.message));
  const dialogos = []; let aceptar = true;
  page.on('dialog', (d) => { dialogos.push(d.message()); if (aceptar) d.accept(); else d.dismiss(); });
  await page.goto(`${BASE}/pages/clientes-perfil.html?id=${cli.id}`);
  await page.waitForSelector('#btn-editar-tarifas');
  await page.click('#btn-editar-tarifas');
  await page.waitForSelector('#tarifas-vista .vista-btn', { state: 'visible' });
  await esperar(600);

  const sel = (zona, min, serv = 'DHL', tipo = 'export') => `td.tarifa-cell[data-serv="${serv}"][data-tipo="${tipo}"][data-zona="${zona}"][data-min="${min}"]`;
  // Arrastra el cuadradito de una celda hasta otra. soltar=false deja el botón apretado.
  async function arrastrar(desde, hasta, { soltar = true } = {}) {
    await page.locator(desde).scrollIntoViewIfNeeded();
    await page.hover(desde);
    const asa = await page.locator(`${desde} .cell-fill`).boundingBox();
    await page.mouse.move(asa.x + asa.width / 2, asa.y + asa.height / 2);
    await page.mouse.down();
    const b = await page.locator(hasta).boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
    if (soltar) { await page.mouse.up(); await esperar(900); }
  }

  check('en la vista "Lo que se cobra" no hay cuadradito para arrastrar', (await page.locator('.cell-fill').count()) === 0);
  await page.click('.vista-btn[data-vista="pct"]'); await esperar(400);
  check('en edición, la celda con valor tiene el cuadradito y la ayuda lo explica', (await page.locator(`${sel(1, t0.min)} .cell-fill`).count()) === 1 && /arrastrá el cuadradito/.test(await page.textContent('#tarifas-vista')));

  // 1) Escape cancela: no se graba nada.
  await arrastrar(sel(1, t0.min), sel(3, tramos[2].min), { soltar: false });
  const marcadas = await page.locator('td.fill-sel').count();
  const cartel = await page.textContent('#relleno-cartel').catch(() => '');
  check('un cartel dice el rango exacto antes de soltar', new RegExp(`50% → Zona 1 a 3 · ${t0.min} a ${tramos[2].max} kg · 9 celdas`).test(cartel), cartel);
  await page.keyboard.press('Escape'); await page.mouse.up(); await esperar(500);
  check('mientras se arrastra se marca el rectángulo (3 zonas × 3 tramos = 9)', marcadas === 9, String(marcadas));
  check('Escape cancela: no se grabó nada ni quedó el editor abierto', (await pct()).length === 2 && (await page.locator('td.tarifa-cell input').count()) === 0 && (await page.locator('td.fill-sel').count()) === 0, String((await pct()).length));

  // 2) Zona 1 a 4, primeros 5 tramos: 20 celdas con 50, sin tocar la de zona 5.
  await arrastrar(sel(1, t0.min), sel(4, t4.min));
  let o = await pct();
  const en = (z, min) => o.find((x) => x.zona === z && x.peso_min === min);
  const rect = []; for (const z of [1, 2, 3, 4]) for (const t of tramos.slice(0, 5)) rect.push(en(z, t.min));
  check('zona 1 a 4 × 5 tramos quedan en 50 % (20 celdas)', rect.every((x) => x && x.profit_pct === 50), JSON.stringify(rect.filter((x) => !x || x.profit_pct !== 50).slice(0, 3)));
  check('no se cargó nada afuera del rectángulo', o.length === 21 && en(5, tramos[1].min).profit_pct === 90 && !en(5, t0.min) && !en(1, tramos[5].min), `${o.length} celdas`);
  check('avisa cuántas copió y no preguntó (no pisaba nada)', /copiado a 19 celdas/.test(await page.textContent('#alert-box')) && dialogos.length === 0, await page.textContent('#alert-box'));
  check('la otra tabla (DHL importación) y UPS no se tocaron', (await pct('DHL', 'import')).length === 0 && (await pct('UPS_EXP')).length === 0);
  check('soltar no deja abierto el editor de la celda', (await page.locator('td.tarifa-cell input').count()) === 0);

  // 3) Pisar una celda con otro valor: pregunta. Si se dice que no, queda como estaba.
  aceptar = false;
  await arrastrar(sel(4, tramos[1].min), sel(6, tramos[1].min));
  o = await pct();
  check('si pisa una celda con otro valor, pregunta; con "Cancelar" no cambia nada', dialogos.length === 1 && /ya tiene otro valor/.test(dialogos[0]) && en(5, tramos[1].min).profit_pct === 90 && !en(6, tramos[1].min), dialogos.join(' | '));
  aceptar = true;
  await arrastrar(sel(4, tramos[1].min), sel(6, tramos[1].min));
  o = await pct();
  check('con "Aceptar" la pisa: zona 5 y 6 de ese tramo quedan en 50 %', en(5, tramos[1].min).profit_pct === 50 && en(6, tramos[1].min).profit_pct === 50, JSON.stringify([en(5, tramos[1].min), en(6, tramos[1].min)]));

  // 4) Arrastrar para arriba y a la izquierda también sirve (desde zona 6, tramo 2 → zona 5, tramo 1).
  await arrastrar(sel(6, tramos[1].min), sel(5, t0.min));
  o = await pct();
  check('arrastrar hacia arriba y a la izquierda también copia', en(5, t0.min) && en(5, t0.min).profit_pct === 50 && en(6, t0.min) && en(6, t0.min).profit_pct === 50);

  // 4b) Soltar con la celda de destino cerca del borde de abajo de la pantalla NO agarra una
  // fila de más (pasó el 27/11: la página se corría sola y entraba el tramo siguiente).
  {
    const d = sel(1, t0.min, 'UPS_SAVER'); const h = sel(2, tramos[2].min, 'UPS_SAVER');
    await J('PUT', `/clientes/${cli.id}/profit-matrix`, { servicio: 'UPS_SAVER', tipo: 'export', zona: 1, peso_min: t0.min, peso_max: t0.max, profit_pct: 65 });
    await page.reload(); await page.waitForSelector('#btn-editar-tarifas'); await page.click('#btn-editar-tarifas'); await page.waitForSelector('#tarifas-vista .vista-btn', { state: 'visible' }); await esperar(600);
    await page.click('.vista-btn[data-vista="pct"]'); await esperar(400);
    // Se acomoda la página para que el destino quede a ~20 px del borde de abajo.
    await page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); window.scrollBy(0, r.bottom - (window.innerHeight - 20)); }, h);
    await esperar(200);
    await page.hover(d);
    const asa = await page.locator(`${d} .cell-fill`).boundingBox();
    await page.mouse.move(asa.x + asa.width / 2, asa.y + asa.height / 2); await page.mouse.down();
    const b = await page.locator(h).boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
    await esperar(700); // quieto ahí un rato: no tiene que correrse solo
    await page.mouse.up(); await esperar(900);
    const s = await pct('UPS_SAVER');
    check('soltar cerca del borde de abajo copia solo lo marcado (2 zonas × 3 tramos)', s.length === 6 && s.every((x) => x.profit_pct === 65 && x.peso_min <= tramos[2].min), JSON.stringify(s.map((x) => [x.zona, x.peso_min])));
  }

  // 5) El motor cobra lo copiado.
  const res = await J('GET', `/clientes/${cli.id}/profit-resolve?servicio=DHL&tipo=export&zona=3&pf=${t4.max}`);
  const fuera = await J('GET', `/clientes/${cli.id}/profit-resolve?servicio=DHL&tipo=export&zona=3&pf=${tramos[6].max}`);
  check(`el cotizador cobra 50 % adentro (zona 3, ${t4.max} kg) y 75 % afuera (${tramos[6].max} kg)`, res.body.profitPct === 50 && fuera.body.profitPct === 75, `${res.body.profitPct} / ${fuera.body.profitPct}`);

  // 6) Columna "Todas": solo se copia hacia abajo en esa columna.
  await J('PUT', `/clientes/${cli.id}/profit-matrix`, { servicio: 'UPS_EXP', tipo: 'export', zona: null, peso_min: t0.min, peso_max: t0.max, profit_pct: 60 });
  await page.reload(); await page.waitForSelector('#btn-editar-tarifas'); await page.click('#btn-editar-tarifas'); await page.waitForSelector('#tarifas-vista .vista-btn', { state: 'visible' }); await esperar(600);
  await page.click('.vista-btn[data-vista="pct"]'); await esperar(400);
  await arrastrar(sel('', t0.min, 'UPS_EXP'), sel(3, tramos[2].min, 'UPS_EXP'));
  const u = await pct('UPS_EXP');
  check('desde "Todas" se copia solo en la columna "Todas" (3 tramos, ninguna zona)', u.length === 3 && u.every((x) => x.zona === null && x.profit_pct === 60), JSON.stringify(u.map((x) => [x.zona, x.peso_min, x.profit_pct])));

  // 7) Precio por kilo.
  await J('PUT', `/clientes/${cli.id}/tarifa-kg`, { servicio: 'DHL', tipo: 'export', zona: 2, peso_min: t0.min, peso_max: t0.max, precio_kg: 5.5 });
  await page.reload(); await page.waitForSelector('#btn-editar-tarifas'); await page.click('#btn-editar-tarifas'); await page.waitForSelector('#tarifas-vista .vista-btn', { state: 'visible' }); await esperar(600);
  await page.click('.vista-btn[data-vista="kg"]'); await esperar(400);
  check('en precio por kilo, la celda vacía no tiene cuadradito', (await page.locator(`${sel(1, t0.min)} .cell-fill`).count()) === 0);
  const pctAntes = (await pct()).length;
  await arrastrar(sel(2, t0.min), sel(3, tramos[3].min));
  const k = await kg();
  check('precio por kilo: USD 5,50 copiado a zona 2 y 3 × 4 tramos (8 celdas)', k.length === 8 && k.every((x) => x.precio_kg === 5.5 && [2, 3].includes(x.zona)), JSON.stringify(k.map((x) => [x.zona, x.peso_min, x.precio_kg])));
  check('copiar precios por kilo no toca los porcentajes', (await pct()).length === pctAntes);

  check('sin errores de JavaScript', errores.length === 0, errores.join(' | '));
  await browser.close();
  srv.kill();
  console.log(`\n${ok} ok, ${fail} con falla`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
