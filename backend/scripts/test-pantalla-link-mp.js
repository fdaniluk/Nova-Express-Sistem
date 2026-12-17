#!/usr/bin/env node
// Link de pago de Mercado Pago con el monto cargado (17/12/2026): se arma desde la cuenta del
// cliente y, cuando el cliente paga, el cobro entra ya con su nombre. Servidor de verdad, base
// nueva y un Mercado Pago de mentira (no sale a internet).
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3985;
const BASE = `http://localhost:${PORT}`;
const DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nova-linkmp-')), 'nova.db');
const TOKEN = 'token-test-linkmp';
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
  let srv = arrancar({ MP_ACCESS_TOKEN: '' });
  let lo = '', le = ''; srv.stdout.on('data', (d) => { lo += d; }); srv.stderr.on('data', (d) => { le += d; });
  process.on('exit', () => { try { srv.kill(); } catch {} try { falso.close(); } catch {} });
  await esperarServidor(srv, BASE, () => le, () => lo);
  await abrirSesion(DB, TOKEN);
  const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };
  const J = (m, u, b) => fetch(BASE + '/api' + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

  const cli = await J('POST', '/clientes', { nombre: 'Cliente Link Test', tipo_cobro: 'CC', whatsapp: '+54 9 11 5555-0000' });
  const id = cli.body.id || (cli.body.cliente && cli.body.cliente.id);
  check('fixture: cliente creado', !!id, JSON.stringify(cli.body).slice(0, 120));
  const dCF = await J('POST', '/cobranzas/comprobantes', { cliente_id: id, libro: 'CF', tipo: 'ND', fecha: dia(-10), importe: 150000.5, moneda: 'ARS', descripcion: 'Factura de prueba' });
  const dSF = await J('POST', '/cobranzas/comprobantes', { cliente_id: id, libro: 'SF', tipo: 'ND', fecha: dia(-8), importe: 200, moneda: 'USD', descripcion: 'Liquidación de prueba' });
  check('fixture: debe $ 150.000,50 con factura y US$ 200 sin factura', dCF.status === 201 && dSF.status === 201, JSON.stringify(dSF.body).slice(0, 160));
  const sqlite3 = require('sqlite3'); const dbx = new sqlite3.Database(DB);
  const run = (q, p = []) => new Promise((res, rej) => dbx.run(q, p, (e) => (e ? rej(e) : res())));
  const get = (q, p = []) => new Promise((res, rej) => dbx.get(q, p, (e, r) => (e ? rej(e) : res(r))));
  await run("INSERT OR REPLACE INTO cc_tipo_cambio (fecha, venta, promedio, fuente) VALUES (?, 1500, 1490, 'test')", [dia(-1)]);

  console.log('\n1. Sin Mercado Pago conectado\n');
  let d = await J('GET', `/cobranzas/clientes/${id}/link-pago`);
  check('la pantalla sabe que no está conectado y cuánto debe', d.body.configurado === false && d.body.CF.saldo === 150000.5 && d.body.SF.saldo === 200 && d.body.SF.tc === 1500, JSON.stringify(d.body));
  check('no deja armar el link', (await J('POST', `/cobranzas/clientes/${id}/link-pago`, { libro: 'CF', importe: 100 })).status === 409);

  await new Promise((r) => { srv.once('exit', r); srv.kill(); }); await esperar(300);
  lo = ''; le = '';
  srv = arrancar({ MP_ACCESS_TOKEN: 'TEST-token' }); srv.stdout.on('data', (x) => { lo += x; }); srv.stderr.on('data', (x) => { le += x; });
  await esperarServidor(srv, BASE, () => le, () => lo);

  console.log('\n2. Reglas al armar\n');
  const L = (b) => J('POST', `/cobranzas/clientes/${id}/link-pago`, b);
  check('sin importe no se arma', (await L({ libro: 'CF', importe: 0 })).status === 400);
  check('sin factura y sin tipo de cambio no se arma', (await L({ libro: 'SF', importe: 200 })).status === 400);
  check('cliente que no existe: no se arma', (await J('POST', '/cobranzas/clientes/999999/link-pago', { libro: 'CF', importe: 10 })).status === 404);
  check('nada de eso llegó a Mercado Pago ni quedó guardado', prefs.length === 0 && (await get('SELECT COUNT(*) n FROM mp_links')).n === 0);
  check('sin sesión no se puede', (await fetch(BASE + `/api/cobranzas/clientes/${id}/link-pago`).then((r) => r.status)) === 401);

  console.log('\n3. En la pantalla\n');
  const exe = [process.env.CHROME_TEST, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].find((p) => p && fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1100 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(String(e)));
  await page.goto(`${BASE}/pages/cobranzas.html?cliente=${id}`); await esperar(1800);
  await page.click('#btn-link-mp'); await esperar(700);
  check('abre con la deuda con factura ya cargada', (await page.inputValue('#lk-importe')) === '150000.50' && /150\.000,50/.test(await page.textContent('#lk-total')), await page.textContent('#lk-total'));
  await page.click('#lk-generar'); await esperar(900);
  const url1 = await page.inputValue('#lk-url');
  check('arma el link y lo muestra para copiar', /mercadopago\.com\.ar.*pref-1/.test(url1) && !(await page.$eval('#lk-listo', (x) => x.classList.contains('hidden'))), url1);
  const p1 = prefs[0] || { items: [{}] };
  check('a Mercado Pago le llega el monto exacto en pesos, la referencia del cliente y el vencimiento', p1.items[0].unit_price === 150000.5 && p1.items[0].currency_id === 'ARS' && /^nova-c\d+-l\d+$/.test(p1.external_reference) && p1.expires === true && p1.expiration_date_to.startsWith(dia(7)), JSON.stringify(p1));
  const excl = ((p1.payment_methods || {}).excluded_payment_types || []).map((x) => x.id);
  check('el link sale sin tarjeta de crédito, débito ni cuotas', ['credit_card', 'debit_card', 'prepaid_card'].every((x) => excl.includes(x)) && p1.payment_methods.installments === 1, JSON.stringify(p1.payment_methods));
  const wa = await page.getAttribute('#lk-whatsapp', 'href');
  check('el botón de WhatsApp va al número del cliente con el link en el mensaje', wa.startsWith('https://wa.me/5491155550000?text=') && decodeURIComponent(wa).includes(url1) && /150\.000,50/.test(decodeURIComponent(wa)), wa);
  if (process.env.CAPTURA) await (await page.$('#modal-link .modal-box')).screenshot({ path: process.env.CAPTURA });

  await page.click('#lk-libro button[data-libro="SF"]'); await esperar(300);
  check('sin factura: propone US$ 200 al tipo de cambio del día y muestra los pesos', (await page.inputValue('#lk-importe')) === '200.00' && (await page.inputValue('#lk-tc')) === '1500' && /300\.000,00/.test(await page.textContent('#lk-total')), await page.textContent('#lk-total'));
  await page.fill('#lk-importe', '100'); await page.fill('#lk-tc', '1520'); await esperar(200);
  check('al cambiar importe y tipo de cambio recalcula', /152\.000,00/.test(await page.textContent('#lk-total')));
  await page.click('#lk-generar'); await esperar(900);
  check('el link en dólares sale por los pesos calculados', prefs.length === 2 && prefs[1].items[0].unit_price === 152000, JSON.stringify(prefs[1]));
  const ant = await page.$eval('#lk-anteriores', (t) => t.innerText);
  check('quedan los dos links en la lista, sin pagar', (await page.$$eval('#lk-anteriores tr', (t) => t.length)) === 2 && /Sin pagar/.test(ant) && /US\$ 100,00 a 1\.520,00/.test(ant), ant);

  console.log('\n4. El cliente paga\n');
  const link2 = await get('SELECT * FROM mp_links ORDER BY id DESC LIMIT 1');
  cobros.push({ id: 7001, status: 'approved', collector_id: 999, transaction_amount: 152000, currency_id: 'ARS', date_approved: new Date().toISOString(), description: 'Pago a Nova Express', external_reference: link2.referencia, payer: { first_name: 'Otra', last_name: 'Persona', identification: { type: 'DNI', number: '30111222' } } });
  cobros.push({ id: 7002, status: 'approved', collector_id: 999, transaction_amount: 5000, currency_id: 'ARS', date_approved: new Date().toISOString(), external_reference: 'nova-c999999-l1', payer: {} });
  const sinc = await J('POST', '/cobranzas/entrantes/sincronizar', {});
  check('la consulta a Mercado Pago trae los dos cobros', sinc.status === 200 && sinc.body.nuevos === 2, JSON.stringify(sinc.body));
  const ent = (await J('GET', '/cobranzas/entrantes')).body.entrantes;
  const e1 = ent.find((x) => x.id_externo === '7001'); const e2 = ent.find((x) => x.id_externo === '7002');
  check('el cobro del link entra con su cliente aunque pague otra persona', e1 && e1.cliente_sugerido && e1.cliente_sugerido.id === id && /link de pago/.test(e1.cliente_sugerido.por), JSON.stringify(e1 && e1.cliente_sugerido));
  check('se sugiere contra la deuda sin factura, a los dólares del link', e1.sugerencia.libro === 'SF' && e1.sugerencia.tc === 1520 && e1.sugerencia.imputaciones[0].comprobante_id === dSF.body.id && e1.sugerencia.imputaciones[0].importe === 100, JSON.stringify(e1.sugerencia));
  check('una referencia que no es de un link nuestro no le inventa cliente', e2 && !e2.cliente_sugerido, JSON.stringify(e2 && e2.cliente_sugerido));
  check('la deuda no bajó sola: falta que la oficina lo pase y se confirme', (await J('GET', `/cobranzas/clientes/${id}/pendientes`)).body.saldo_sf === 200);
  await J('POST', '/cobranzas/entrantes/sincronizar', {});
  d = await J('GET', `/cobranzas/clientes/${id}/link-pago`);
  check('el link queda como pagado y el otro sigue sin pagar', d.body.links[0].estado === 'pagado' && d.body.links[1].estado === 'pendiente', JSON.stringify(d.body.links.map((x) => x.estado)));
  await run('UPDATE mp_links SET vence = ? WHERE id = ?', [dia(-1), d.body.links[1].id]);
  check('pasada la fecha, el que no se pagó figura vencido', (await J('GET', `/cobranzas/clientes/${id}/link-pago`)).body.links[1].estado === 'vencido');
  await page.goto(`${BASE}/pages/cobranzas.html`); await esperar(2000);
  const caja = await page.$eval('#pe-lista', (t) => t.innerText);
  check('en "Pagos que entraron" aparece con el nombre del cliente', /Cliente Link Test/.test(caja) && /link de pago/.test(caja), caja.slice(0, 300));
  check('sin errores de JavaScript', errores.length === 0, errores.join(' | '));

  await browser.close(); srv.kill(); falso.close(); dbx.close();
  console.log(`\n${ok} OK, ${fail} con problemas`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
