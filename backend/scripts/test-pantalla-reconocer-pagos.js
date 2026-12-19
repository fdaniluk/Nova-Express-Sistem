#!/usr/bin/env node
// Pagos que entraron (19/12/2026): el sistema reconoce de quién es una transferencia por CUIT,
// DNI o nombre del que pagó, deja pasar con un clic las que no tienen nada que decidir y
// confirmar varias juntas. Servidor de verdad, base nueva y un Mercado Pago de mentira.
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3986;
const BASE = `http://localhost:${PORT}`;
const DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nova-reconocer-')), 'nova.db');
const TOKEN = 'token-test-reconocer';
let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const dia = (n) => { const d = new Date(Date.now() + n * 86400000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };


(async () => {
  // Mercado Pago de mentira: guarda las preferencias que le piden y devuelve los cobros que le carguemos.
  const http = require('http');
  const prefs = []; const cobros = [];
  const falso = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => { b += d; });
    req.on('end', () => {
      const j = (o, st = 200) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.headers.authorization !== 'Bearer TEST-token') return j({ message: 'invalid token' }, 401);
      if (req.url.startsWith('/users/me')) return j({ id: 999 });
      if (req.url.startsWith('/checkout/preferences') && req.method === 'POST') { const p = JSON.parse(b); prefs.push(p); return j({ id: 'pref-' + prefs.length, init_point: 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-' + prefs.length }, 201); }
      if (req.url.startsWith('/v1/payments/search')) return j({ results: cobros, paging: { total: cobros.length } });
      j({ message: 'not found' }, 404);
    });
  });
  await new Promise((r) => falso.listen(0, r));
  const MP = `http://localhost:${falso.address().port}`;

  prepararDb(DB, { desdeProduccion: false });
  const arrancar = (env) => spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production', MP_API_BASE: MP, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let srv = arrancar({ MP_ACCESS_TOKEN: 'TEST-token' });
  let lo = '', le = ''; srv.stdout.on('data', (d) => { lo += d; }); srv.stderr.on('data', (d) => { le += d; });
  process.on('exit', () => { try { srv.kill(); } catch {} try { falso.close(); } catch {} });
  await esperarServidor(srv, BASE, () => le, () => lo);
  await abrirSesion(DB, TOKEN);
  const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };
  const J = (m, u, b) => fetch(BASE + '/api' + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

  const sqlite3 = require('sqlite3'); const dbx = new sqlite3.Database(DB);
  const run = (q, p = []) => new Promise((res, rej) => dbx.run(q, p, (e) => (e ? rej(e) : res())));
  const get = (q, p = []) => new Promise((res, rej) => dbx.get(q, p, (e, r) => (e ? rej(e) : res(r))));
  await run("INSERT OR REPLACE INTO cc_tipo_cambio (fecha, venta, promedio, fuente) VALUES (?, 1500, 1490, 'test')", [dia(-3)]);
  const nuevoCliente = async (datos) => { const r = await J('POST', '/clientes', { tipo_cobro: 'CC', ...datos }); return r.body.id || (r.body.cliente && r.body.cliente.id); };
  const A = await nuevoCliente({ nombre: 'Talabartería El Zonda', cuit: '20-30111222-0' });
  const B = await nuevoCliente({ nombre: 'María López Cueros' });
  const C1 = await nuevoCliente({ nombre: 'Pedro Gómez' });
  const C2 = await nuevoCliente({ nombre: 'Gomez Pedro Importaciones' });
  check('fixture: cuatro clientes', A && B && C1 && C2);
  const deuda = (id, usd) => J('POST', '/cobranzas/comprobantes', { cliente_id: id, libro: 'SF', tipo: 'ND', fecha: dia(-20), importe: usd, moneda: 'USD', descripcion: 'Liquidación de prueba' });
  const dA = await deuda(A, 100); const dB = await deuda(B, 40); await deuda(A, 55);
  check('fixture: deudas en dólares', dA.status === 201 && dB.status === 201);

  const ahora = new Date().toISOString();
  const pago = (id, importe, extra) => ({ id, status: 'approved', collector: { id: 999 }, payer_id: 700000 + id, transaction_amount: importe, currency_id: 'ARS', date_approved: ahora, operation_type: 'money_transfer', payer: {}, ...extra });
  const banco = (nombre, doc) => ({ point_of_interaction: { transaction_data: { bank_info: { payer: { long_name: nombre, external_account_id: '0000003100099999999999', account_alias: 'zonda.cueros', identification: doc ? { number: doc, type: 'CUIT' } : undefined }, collector: { long_name: 'NOVA EXPRESS' } } } } });
  cobros.push(pago(9001, 150000, banco('EL ZONDA TALABARTERIA', '20301112220')));                 // CUIT de la ficha, cierra justo con US$ 100
  cobros.push(pago(9002, 5000, { payer: { first_name: 'Juan', last_name: 'Zonda', identification: { type: 'DNI', number: '30111222' } } })); // DNI dentro del CUIT, no cierra con nada
  cobros.push(pago(9003, 60000, banco('LOPEZ MARIA', null)));                                      // solo nombre, cierra justo con US$ 40
  cobros.push(pago(9004, 7000, banco('GOMEZ PEDRO', null)));                                       // dos clientes posibles
  cobros.push(pago(9005, 8000, banco('ALGUIEN QUE NADIE CONOCE', '27999888777')));                 // nadie
  // Tal como los manda Mercado Pago de verdad (visto el 19/12/2026):
  cobros.push(pago(9101, 3000, { point_of_interaction: { transaction_data: { bank_info: { payer: { long_name: 'Zonda Talabartería El', id: 20301112220, identification: {}, external_account_id: '0000003100012345678901' } } } } })); // banco: CUIT en id, como número
  cobros.push(pago(9102, 4000, { payer_id: 555001 }));                                             // de otra cuenta de Mercado Pago: sin nombre ni documento
  cobros.push(pago(9103, 4500, { operation_type: 'regular_payment', payer_id: 555002, card: { cardholder: { name: 'JUAN ZONDA', identification: { type: 'DNI', number: '30111222' } } } })); // tarjeta
  cobros.push(pago(9104, 900000, { operation_type: 'account_fund', payer: { id: '12345678', email: 'x@x', identification: { type: 'CUIT', number: '20999888776' } } })); // ingreso propio
  cobros.push(pago(9105, 1000, { point_of_interaction: { transaction_data: { bank_info: { payer: { long_name: 'OTRO SEÑOR', id: 123456789 } } } } })); // un id que no es un CUIT
  // Plata que SALE de la cuenta de Nova (999 es Nova): no son cobros.
  cobros.push({ id: 9201, status: 'approved', transaction_amount: 1000, currency_id: 'ARS', date_approved: ahora, operation_type: 'money_transfer', payer_id: 999, collector: { id: 444 } });
  cobros.push({ id: 9202, status: 'approved', transaction_amount: 1000, currency_id: 'ARS', date_approved: ahora, operation_type: 'money_transfer', payer_id: 999 });
  // Una salida que había entrado a la lista antes de la corrección: tiene que irse sola.
  await run("INSERT INTO pagos_entrantes (fuente, id_externo, fecha, importe, moneda, crudo) VALUES ('mercadopago', '9203', ?, 1000, 'ARS', ?)", [dia(0), JSON.stringify({ id: 9203, status: 'approved', transaction_amount: 1000, operation_type: 'money_transfer', payer_id: 999, collector: { id: 444 } })]);
  const sinc = await J('POST', '/cobranzas/entrantes/sincronizar', {});
  const salida = await get("SELECT estado, descartado_motivo FROM pagos_entrantes WHERE id_externo = '9203'");
  check('lo que sale de la cuenta no entra como cobro', !(await get("SELECT 1 x FROM pagos_entrantes WHERE id_externo IN ('9201','9202')")));
  check('una salida que ya estaba en la lista se descarta sola, con el motivo', salida.estado === 'descartado' && /Salió de la cuenta/.test(salida.descartado_motivo), JSON.stringify(salida));
  check('entran los diez cobros', sinc.status === 200 && sinc.body.nuevos === 10, JSON.stringify(sinc.body));

  console.log('\n1. De quién es\n');
  const lista = async () => { const r = (await J('GET', '/cobranzas/entrantes')).body.entrantes; return (n) => r.find((x) => x.id_externo === String(n)); };
  let E = await lista();
  check('transferencia de banco: lee el nombre y el CUIT del titular', E(9001).nombre_emisor === 'EL ZONDA TALABARTERIA' && E(9001).cuit_emisor === '20301112220', JSON.stringify([E(9001).nombre_emisor, E(9001).cuit_emisor]));
  check('por CUIT de la ficha: lo reconoce y es seguro', E(9001).cliente_sugerido && E(9001).cliente_sugerido.id === A && E(9001).cliente_sugerido.seguro === true, JSON.stringify(E(9001).cliente_sugerido));
  check('por DNI que está dentro del CUIT: lo reconoce', E(9002).cliente_sugerido && E(9002).cliente_sugerido.id === A && /DNI/.test(E(9002).cliente_sugerido.por), JSON.stringify(E(9002).cliente_sugerido));
  check('por nombre (en otro orden): lo sugiere pero avisa que hay que revisarlo', E(9003).cliente_sugerido && E(9003).cliente_sugerido.id === B && E(9003).cliente_sugerido.seguro === false && /revisalo/.test(E(9003).cliente_sugerido.por), JSON.stringify(E(9003).cliente_sugerido));
  check('dos clientes con ese nombre: no adivina, ofrece los dos', !E(9004).cliente_sugerido && E(9004).candidatos.map((c) => c.id).sort().join() === [C1, C2].sort().join(), JSON.stringify(E(9004).candidatos));
  check('desconocido: no inventa nada', !E(9005).cliente_sugerido && E(9005).candidatos.length === 0);

  console.log('\n1b. Con los datos como los manda Mercado Pago de verdad\n');
  check('banco: trae solo el nombre del titular; el "id" no se toma como documento', E(9101).cuit_emisor === null && E(9101).nombre_emisor === 'Zonda Talabartería El' && E(9105).cuit_emisor === null && E(9105).nombre_emisor === 'OTRO SEÑOR', JSON.stringify([E(9101).cuit_emisor, E(9105).cuit_emisor]));
  check('banco: por el nombre lo sugiere, para revisar', E(9101).cliente_sugerido && E(9101).cliente_sugerido.id === A && E(9101).cliente_sugerido.seguro === false, JSON.stringify(E(9101).cliente_sugerido));
  check('tarjeta: toma el nombre y el DNI del titular', E(9103).nombre_emisor === 'JUAN ZONDA' && E(9103).cliente_sugerido && E(9103).cliente_sugerido.id === A, JSON.stringify(E(9103).cliente_sugerido));
  check('de otra cuenta de Mercado Pago: avisa que no trae nombre y no inventa cliente', E(9102).sin_datos === true && !E(9102).cliente_sugerido && !E(9102).propio);
  check('ingreso de plata propia: lo marca como tal', E(9104).propio === true && !E(9104).cliente_sugerido, JSON.stringify(E(9104).cliente_sugerido));
  await J('POST', `/cobranzas/entrantes/${E(9102).id}/cliente`, { cliente_id: B });
  const fd0 = new FormData();
  fd0.append('datos', JSON.stringify({ cliente_id: B, libro: 'SF', entrante_id: E(9102).id, tc_pago: 1500, imputaciones: [] }));
  const pas0 = await fetch(BASE + '/api/cobranzas/pagos', { method: 'POST', headers: { Cookie: `nova_session=${TOKEN}` }, body: fd0 });
  cobros.push(pago(9106, 4100, { payer_id: 555001 }));
  await J('POST', '/cobranzas/entrantes/sincronizar', {});
  E = await lista();
  check('la oficina dice de quién es y la próxima vez esa cuenta de Mercado Pago ya viene sugerida, para revisar', pas0.status === 201 && E(9106).cliente_sugerido && E(9106).cliente_sugerido.id === B && E(9106).cliente_sugerido.seguro === false && /cuenta de Mercado Pago/.test(E(9106).cliente_sugerido.por) && E(9106).rapido === false, JSON.stringify(E(9106).cliente_sugerido));
  for (const n of [9101, 9103, 9104, 9105, 9106]) await J('POST', `/cobranzas/entrantes/${E(n).id}/descartar`, { motivo: 'prueba' });
  E = await lista();

  console.log('\n2. Pasar con un clic\n');
  check('seguro y cierra justo: se puede', E(9001).rapido === true && E(9001).sugerencia.imputaciones[0].comprobante_id === dA.body.id);
  check('seguro pero el importe no cierra con ninguna deuda: a mano', E(9002).rapido === false);
  check('cierra justo pero el cliente es solo por nombre: a mano', E(9003).rapido === false && E(9003).sugerencia.exacta === true);
  check('el servidor no deja pasar con un clic lo que hay que revisar', (await J('POST', `/cobranzas/entrantes/${E(9003).id}/pasar`, {})).status === 409 && (await J('POST', `/cobranzas/entrantes/${E(9005).id}/pasar`, {})).status === 409);

  console.log('\n3. En la pantalla\n');
  const exe = [process.env.CHROME_TEST, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].find((p) => p && fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1300 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(String(e)));
  await page.goto(`${BASE}/pages/cobranzas.html`); await esperar(2200);
  const tarjeta = (n) => `#pe-lista .pe-card[data-id="${E(n).id}"]`;
  check('solo el pago sin dudas tiene el botón "Pasar así"', (await page.$$('#pe-lista [data-pe-pasar]')).length === 1 && !!(await page.$(`${tarjeta(9001)} [data-pe-pasar]`)));
  check('el de dos clientes posibles muestra los dos nombres para elegir', (await page.$$(`${tarjeta(9004)} .pe-cand`)).length === 2 && /Puede ser/.test(await page.textContent(tarjeta(9004))));
  const t1 = await page.textContent(tarjeta(9001));
  check('a simple vista: tipo de movimiento, hora, nombre y CUIT', /Transferencia desde un banco o billetera/.test(t1) && /EL ZONDA TALABARTERIA/.test(t1) && /20301112220/.test(t1) && /\d{2}:\d{2}/.test(t1), t1.slice(0, 200));
  check('el detalle arranca cerrado', await page.$eval(`#pe-detalle-${E(9001).id}`, (d) => d.classList.contains('hidden')));
  await page.click(`${tarjeta(9001)} [data-pe-detalle]`); await esperar(200);
  const det = await page.$eval(`#pe-detalle-${E(9001).id}`, (d) => d.innerText);
  check('"ver detalle" muestra los datos del comprobante', /TITULAR QUE PAGÓ/i.test(det) && /EL ZONDA TALABARTERIA/.test(det) && /150\.000,00/.test(det) && /OPERACIÓN DE MERCADO PAGO/i.test(det) && /9001/.test(det) && /CBU O CVU/i.test(det) && /0000003100099999999999/.test(det) && /ALIAS/i.test(det) && /zonda\.cueros/.test(det), det);
  check('no muestra casilleros vacíos', !/MAIL DEL QUE PAGÓ/i.test(det) && !/TARJETA/i.test(det));
  if (process.env.CAPTURA) await (await page.$('#entrantes-box')).screenshot({ path: process.env.CAPTURA });
  await page.click(`${tarjeta(9004)} .pe-cand[data-cliente="${C2}"]`); await esperar(1200);
  E = await lista();
  check('al tocar un nombre queda ese cliente', E(9004).cliente_sugerido && E(9004).cliente_sugerido.id === C2 && /Gomez Pedro Importaciones/.test(await page.textContent(tarjeta(9004))), JSON.stringify(E(9004).cliente_sugerido));
  await page.click(`${tarjeta(9001)} [data-pe-pasar]`); await esperar(1800);
  E = await lista();
  const rec = await get("SELECT r.estado, e.estado AS est_ent FROM pagos_entrantes e JOIN cc_recibos r ON r.id = e.recibo_id WHERE e.id_externo = '9001'");
  check('"Pasar así" arma el pago y lo deja esperando confirmación', !E(9001) && rec && rec.estado === 'informado' && rec.est_ent === 'revisado', JSON.stringify(rec));
  check('la deuda no bajó: falta la confirmación', (await J('GET', `/cobranzas/clientes/${A}/pendientes`)).body.saldo_sf === 155);

  console.log('\n4. Aprende de lo que pasa la oficina\n');
  const fd = new FormData();
  fd.append('datos', JSON.stringify({ cliente_id: B, libro: 'SF', entrante_id: (await get("SELECT id FROM pagos_entrantes WHERE id_externo = '9003'")).id, tc_pago: 1500, imputaciones: [{ comprobante_id: dB.body.id, importe: 40 }] }));
  const pas = await fetch(BASE + '/api/cobranzas/pagos', { method: 'POST', headers: { Cookie: `nova_session=${TOKEN}` }, body: fd });
  check('la oficina pasa a mano el pago reconocido por nombre', pas.status === 201, String(pas.status));
  await deuda(B, 20);
  cobros.push(pago(9006, 30000, banco('Maria LOPEZ', null)));
  await J('POST', '/cobranzas/entrantes/sincronizar', {});
  E = await lista();
  check('la próxima transferencia con ese nombre ya es segura y se puede pasar con un clic', E(9006).cliente_sugerido.id === B && E(9006).cliente_sugerido.seguro === true && /ya pagó antes/.test(E(9006).cliente_sugerido.por) && E(9006).rapido === true, JSON.stringify(E(9006).cliente_sugerido));
  const p6 = await J('POST', `/cobranzas/entrantes/${E(9006).id}/pasar`, {});
  check('pasa por el servidor y no se puede pasar dos veces', p6.status === 201 && (await J('POST', `/cobranzas/entrantes/${E(9006).id}/pasar`, {})).status === 409, JSON.stringify(p6.body).slice(0, 200));

  console.log('\n5. Confirmar varios juntos\n');
  await page.goto(`${BASE}/pages/cobranzas.html`); await esperar(2000);
  check('quien no confirma pagos no ve la bandeja', await page.$eval('#bandeja-pagos', (b) => b.classList.contains('hidden')));
  await run('UPDATE usuarios SET confirmar_pagos = 1');
  await page.goto(`${BASE}/pages/cobranzas.html`); await esperar(2200);
  check('quien confirma ve los cuatro pagos esperando', (await page.$$('#bandeja-lista .pg-card')).length === 4 && (await page.isDisabled('#bandeja-confirmar')));
  await page.check('#bandeja-todos'); await esperar(200);
  check('"Marcar todos" los tilda y el botón dice cuántos', /los 4 marcados/.test(await page.textContent('#bandeja-confirmar')));
  await page.uncheck(`#bandeja-lista .pg-card:nth-child(3) [data-pg-marca]`); await esperar(200);
  await page.click('#bandeja-confirmar'); await esperar(300);
  check('el primer toque solo avisa', /Tocá de nuevo para confirmar 3 pagos/.test(await page.textContent('#bandeja-confirmar')) && (await get("SELECT COUNT(*) n FROM cc_recibos WHERE estado = 'confirmado'")).n === 0);
  await page.click('#bandeja-confirmar'); await esperar(2500);
  check('el segundo confirma los tres marcados y deja el otro', (await get("SELECT COUNT(*) n FROM cc_recibos WHERE estado = 'confirmado'")).n === 3 && (await page.$$('#bandeja-lista .pg-card')).length === 1);
  check('sin errores de JavaScript', errores.length === 0, errores.join(' | '));

  await browser.close(); srv.kill(); falso.close(); dbx.close();
  console.log(`\n${ok} OK, ${fail} con problemas`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
