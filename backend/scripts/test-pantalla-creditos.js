#!/usr/bin/env node
// Cheques en cartera (acreditó / rebotó), nota de crédito desde la deuda y saldo a favor
// (21/12/2026). Servidor de verdad, base nueva.
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3987;
const BASE = `http://localhost:${PORT}`;
const DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nova-creditos-')), 'nova.db');
const TOKEN = 'token-test-creditos';
let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const dia = (n) => { const d = new Date(Date.now() + n * 86400000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

(async () => {
  prepararDb(DB, { desdeProduccion: false });
  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production', GECOM_APLICAR: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let lo = '', le = ''; srv.stdout.on('data', (d) => { lo += d; }); srv.stderr.on('data', (d) => { le += d; });
  process.on('exit', () => { try { srv.kill(); } catch {} });
  await esperarServidor(srv, BASE, () => le, () => lo);
  await abrirSesion(DB, TOKEN);
  const sqlite3 = require('sqlite3'); const dbx = new sqlite3.Database(DB);
  const run = (q, p = []) => new Promise((res, rej) => dbx.run(q, p, (e) => (e ? rej(e) : res())));
  const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };
  const J = (m, u, b) => fetch(BASE + '/api' + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const pagar = (datos) => { const f = new FormData(); f.append('datos', JSON.stringify(datos)); return fetch(BASE + '/api/cobranzas/pagos', { method: 'POST', headers: { Cookie: H.Cookie }, body: f }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) })); };
  const pend = async (id) => (await J('GET', `/cobranzas/clientes/${id}/pendientes`)).body;
  const deuda = async (cli, n) => (await pend(cli)).CF.find((x) => x.id === n);

  const cli = await J('POST', '/clientes', { nombre: 'Cliente Cheques Test', tipo_cobro: 'CC' });
  const id = cli.body.id || (cli.body.cliente && cli.body.cliente.id);
  const otro = await J('POST', '/clientes', { nombre: 'Otro Cliente Test', tipo_cobro: 'CC' });
  const idOtro = otro.body.id || (otro.body.cliente && otro.body.cliente.id);
  const F = async (c, importe, d, libro = 'CF') => (await J('POST', '/cobranzas/comprobantes', { cliente_id: c, libro, tipo: 'FA', fecha: dia(d), importe, numero: `0003-${Math.round(importe)}` })).body.id;
  const f1 = await F(id, 100000, -40);
  const f2 = await F(id, 60000, -20);
  const f3 = await F(id, 25000, -5);
  const fOtro = await F(idOtro, 5000, -5);
  const fSF = await F(id, 300, -5, 'SF');
  check('fixture: cliente con tres facturas en pesos', !!f1 && !!f2 && !!f3 && !!fOtro && !!fSF);
  await run('UPDATE usuarios SET confirmar_pagos = 1');

  console.log('\n1. Cheques: el pago espera a que el cheque acredite\n');
  const cheque = (numero, importe, vto) => ({ medio: 'cheque', moneda: 'ARS', importe, banco: 'Galicia', numero, fecha_vto: dia(vto) });
  const p1 = await pagar({ cliente_id: id, libro: 'CF', fecha: dia(0), valores: [cheque('111', 100000, 10)], imputaciones: [{ comprobante_id: f1, importe: 100000 }] });
  check('aunque lo cargue quien confirma pagos, con cheque queda sin confirmar', p1.status === 201 && p1.body.estado === 'informado' && p1.body.espera_cheque === 1, JSON.stringify(p1.body).slice(0, 200));
  check('la deuda no bajó', (await deuda(id, f1)).saldo === 100000);
  const c1 = await J('POST', `/cobranzas/pagos/${p1.body.id}/confirmar`, {});
  check('no se puede confirmar mientras el cheque está en cartera', c1.status === 409 && /cheque/.test(c1.body.error), JSON.stringify(c1.body));
  let cart = (await J('GET', '/cobranzas/cheques')).body.cheques;
  check('el cheque aparece en cartera con su cliente y faltan 10 días', cart.length === 1 && cart[0].cliente === 'Cliente Cheques Test' && cart[0].dias_para_cobro === 10 && !cart[0].ya_se_puede_cobrar, JSON.stringify(cart));
  const a1 = await J('POST', `/cobranzas/cheques/${cart[0].id}/acreditar`, {});
  check('al acreditar, quien confirma pagos deja el pago confirmado y la deuda baja a cero', a1.status === 200 && a1.body.pago_confirmado === true && !(await deuda(id, f1)), JSON.stringify(a1.body).slice(0, 200));
  check('acreditar dos veces: no', (await J('POST', `/cobranzas/cheques/${cart[0].id}/acreditar`, {})).status === 409);
  check('ya no está en cartera', (await J('GET', '/cobranzas/cheques')).body.cheques.length === 0);

  const p2 = await pagar({ cliente_id: id, libro: 'CF', fecha: dia(0), valores: [cheque('222', 40000, -1), { medio: 'efectivo', moneda: 'ARS', importe: 20000 }], imputaciones: [{ comprobante_id: f2, importe: 60000 }] });
  check('pago con cheque y efectivo: queda esperando el cheque', p2.status === 201 && p2.body.espera_cheque === 1, JSON.stringify(p2.body).slice(0, 200));
  await run('UPDATE usuarios SET confirmar_pagos = 0');
  cart = (await J('GET', '/cobranzas/cheques')).body.cheques;
  check('un cheque con fecha de ayer figura como "ya se puede cobrar"', cart.length === 1 && cart[0].ya_se_puede_cobrar === true);
  const a2 = await J('POST', `/cobranzas/cheques/${cart[0].id}/acreditar`, {});
  check('si lo acredita alguien que no confirma pagos, queda para confirmar y la deuda sigue', a2.body.falta_confirmar === true && a2.body.pago_confirmado === false && (await deuda(id, f2)).saldo === 60000, JSON.stringify(a2.body).slice(0, 200));
  await run('UPDATE usuarios SET confirmar_pagos = 1');
  const c2 = await J('POST', `/cobranzas/pagos/${p2.body.id}/confirmar`, {});
  check('con el cheque acreditado, se confirma y baja la deuda', c2.status === 200 && c2.body.estado === 'confirmado' && !(await deuda(id, f2)), JSON.stringify(c2.body).slice(0, 160));

  const p3 = await pagar({ cliente_id: id, libro: 'CF', fecha: dia(0), valores: [cheque('333', 25000, 5)], imputaciones: [{ comprobante_id: f3, importe: 25000 }] });
  cart = (await J('GET', '/cobranzas/cheques')).body.cheques;
  await run('UPDATE usuarios SET confirmar_pagos = 0');
  const rb = await J('POST', `/cobranzas/cheques/${cart[0].id}/rebotar`, {});
  await run('UPDATE usuarios SET confirmar_pagos = 1');
  const p3d = (await J('GET', `/cobranzas/pagos/${p3.body.id}`)).body;
  check('rebotó: el cheque queda "rechazado", el pago eliminado con ese motivo y la deuda sigue entera', rb.status === 200 && rb.body.cheque.estado === 'rechazado' && !!p3d.anulado_at && /Rebotó el cheque 333/.test(p3d.anulado_motivo) && (await deuda(id, f3)).saldo === 25000, JSON.stringify(rb.body).slice(0, 200) + ' ' + p3d.anulado_motivo);
  const delCli = (await J('GET', `/cobranzas/cheques?cliente=${id}`)).body.cheques;
  check('en la cuenta del cliente quedan los tres cheques con su estado', delCli.map((c) => c.estado).sort().join(',') === 'acreditado,acreditado,rechazado', delCli.map((c) => c.estado).join(','));

  console.log('\n2. Nota de crédito desde la deuda\n');
  const NC = (cpte, b) => J('POST', `/cobranzas/comprobantes/${cpte}/nota-credito`, b);
  check('sin motivo no se hace', (await NC(f3, { importe: 5000 })).status === 400);
  check('por más que la factura no se hace', (await NC(f3, { importe: 25000.5, motivo: 'error' })).status === 400);
  check('sobre algo que no existe: 404', (await NC(999999, { importe: 1, motivo: 'error' })).status === 404);
  const n1 = await NC(f3, { importe: 5000, motivo: 'Se facturó un envío de más' });
  check('nota de crédito parcial: la factura baja de 25.000 a 20.000', n1.status === 201 && n1.body.aplicado === 5000 && n1.body.a_favor === 0 && (await deuda(id, f3)).saldo === 20000, JSON.stringify(n1.body));
  // La factura ya cobrada (f1, saldo 0): la NC queda entera a favor.
  const n2 = await NC(f1, { importe: 8000, motivo: 'Bonificación acordada', numero: '0003-00000171' });
  const favor = (await pend(id)).CF.find((x) => x.tipo === 'NC');
  check('nota de crédito sobre una factura ya cobrada: queda a favor del cliente', n2.status === 201 && n2.body.a_favor === 8000 && favor && favor.saldo === 8000 && favor.numero === '0003-00000171', JSON.stringify(n2.body));
  check('el saldo del cliente es 20.000 − 8.000 = 12.000', (await pend(id)).saldo_cf === 12000, String((await pend(id)).saldo_cf));

  console.log('\n3. Usar el saldo a favor\n');
  const AP = (cr, imps) => J('POST', `/cobranzas/creditos/${cr}/aplicar`, { imputaciones: imps });
  check('no se puede aplicar a la deuda de otro cliente', (await AP(favor.id, [{ comprobante_id: fOtro, importe: 1000 }])).status === 400);
  check('ni a una deuda del otro libro', (await AP(favor.id, [{ comprobante_id: fSF, importe: 100 }])).status === 400);
  check('ni más de lo que hay a favor', (await AP(favor.id, [{ comprobante_id: f3, importe: 9000 }])).status === 400);
  check('una deuda no es un saldo a favor', (await AP(f3, [{ comprobante_id: f3, importe: 10 }])).status === 404);
  const ap = await AP(favor.id, [{ comprobante_id: f3, importe: 3000 }]);
  check('se aplican 3.000: la factura queda en 17.000 y a favor quedan 5.000', ap.status === 200 && ap.body.queda_a_favor === 5000 && (await deuda(id, f3)).saldo === 17000 && (await pend(id)).saldo_cf === 12000, JSON.stringify(ap.body));
  const apl = (await J('GET', `/cobranzas/clientes/${id}/aplicaciones`)).body.aplicaciones;
  check('queda anotado quién y contra qué', apl.length === 1 && apl[0].importe === 3000 && !!apl[0].usuario && apl[0].deuda_tipo === 'FA', JSON.stringify(apl));

  console.log('\n4. En pantalla\n');
  // Un cheque más en cartera para verlo en la lista general.
  await pagar({ cliente_id: idOtro, libro: 'CF', fecha: dia(0), valores: [cheque('444', 5000, 3)], imputaciones: [{ comprobante_id: fOtro, importe: 5000 }] });
  const exe = [process.env.CHROME_TEST, '/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].find((p) => p && fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1300 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(String(e)));
  await page.goto(`${BASE}/pages/cobranzas.html`); await esperar(2200);
  let txt = await page.$eval('#cheques-cartera', (t) => (t.classList.contains('hidden') ? '' : t.innerText));
  check('la pantalla de Cobranzas muestra "Cheques en cartera" con el cheque y el total', /Cheques en cartera/.test(txt) && /Otro Cliente Test/.test(txt) && /nº 444/.test(txt) && /5\.000,00/.test(txt) && /faltan 3 días/.test(txt), txt);
  check('los títulos de la tabla tienen leyenda', (await page.$$eval('#ch-lista th', (t) => t.filter((x) => x.innerText.trim()).every((x) => (x.title || '').length > 15))));
  const band = await page.$eval('#bandeja-lista', (t) => t.innerText);
  check('en "Pagos para confirmar" ese pago dice que espera el cheque y no se puede confirmar', /Espera el cheque/.test(band) && !(await page.$('#bandeja-lista [data-pg-confirmar]')), band);
  if (process.env.CAPTURA) await page.screenshot({ path: process.env.CAPTURA.replace('.png', '-cartera.png'), fullPage: false });
  await page.click('#ch-lista [data-ch-acredito]'); await esperar(400);
  const dlg = await page.$eval('body', (b) => b.innerText);
  check('"Acreditó" pregunta antes de guardar', /ya se acreditó en el banco/.test(dlg), dlg.slice(-300));
  await page.keyboard.press('Escape'); await esperar(300);

  await page.goto(`${BASE}/pages/cobranzas.html?cliente=${id}`); await esperar(2200);
  const cab = await page.$$eval('#libro-CF thead th', (t) => t.map((x) => x.innerText.trim()));
  check('la tabla de deuda mantiene sus columnas y suma la de acciones', cab.join('|').toLowerCase() === 'fecha|comprobante|importe|falta cobrar|acumulado|vence|mora|', cab.join('|'));
  let filas = await page.$$eval('#fc-abiertos-cf tr', (trs) => trs.map((tr) => tr.innerText.replace(/\s+/g, ' ').trim()));
  check('la factura tiene el botón "Nota de crédito" y el saldo a favor el botón "Usar"', filas.length === 2 && /17\.000,00.*Nota de crédito$/.test(filas[0]) && /5\.000,00.*Usar$/.test(filas[1]), JSON.stringify(filas));
  txt = await page.$eval('#card-cheques', (t) => (t.classList.contains('hidden') ? '' : t.innerText));
  check('la cuenta muestra los cheques del cliente: dos acreditados y el que rebotó', (txt.match(/Acreditado/g) || []).length === 2 && /Rebotó/.test(txt) && /nº 333/.test(txt), txt);
  txt = await page.$eval('#card-aplicaciones', (t) => (t.classList.contains('hidden') ? '' : t.innerText));
  check('y el saldo a favor que ya se usó, con "Deshacer"', /Saldo a favor usado/.test(txt) && /3\.000,00/.test(txt) && /Deshacer/.test(txt), txt);

  await page.click(`#fc-abiertos-cf [data-nc="${f3}"]`); await esperar(400);
  check('la nota de crédito propone lo que falta cobrar', (await page.inputValue('#nc-importe')) === '17000.00' && /0003-25000/.test(await page.textContent('#nc-sobre')));
  await page.click('#nc-guardar'); await esperar(200);
  check('sin motivo avisa y no guarda', /motivo/.test(await page.textContent('#nc-error')));
  await page.fill('#nc-importe', '2000'); await page.fill('#nc-motivo', 'Descuento por demora'); await esperar(200);
  check('explica cómo queda antes de guardar', /va a faltar cobrar \$\s?15\.000,00/.test(await page.textContent('#nc-resultado')), await page.textContent('#nc-resultado'));
  if (process.env.CAPTURA) await page.screenshot({ path: process.env.CAPTURA.replace('.png', '-nc.png'), fullPage: false });
  await page.click('#nc-guardar'); await esperar(1800);
  check('se guarda, se cierra y la factura queda en 15.000', (await page.$eval('#modal-nc', (m) => m.classList.contains('hidden'))) && (await deuda(id, f3)).saldo === 15000);

  await page.click('#fc-abiertos-cf [data-usar]'); await esperar(400);
  check('"Usar" propone aplicar los 5.000 a la factura', (await page.inputValue('#us-deudas .us-imp')) === '5000.00' && /a favor/.test(await page.textContent('#us-total')), await page.textContent('#us-total'));
  await page.fill('#us-deudas .us-imp', '6000'); await esperar(200);
  await page.click('#us-guardar'); await esperar(300);
  check('no deja aplicar más de lo que hay a favor', /más de lo que/.test(await page.textContent('#us-error')), await page.textContent('#us-error'));
  await page.fill('#us-deudas .us-imp', '5000'); await esperar(200);
  if (process.env.CAPTURA) await page.screenshot({ path: process.env.CAPTURA.replace('.png', '-usar.png'), fullPage: false });
  await page.click('#us-guardar'); await esperar(1800);
  filas = await page.$$eval('#fc-abiertos-cf tr', (trs) => trs.map((tr) => tr.innerText.replace(/\s+/g, ' ').trim()));
  check('queda una sola deuda de 10.000 y nada a favor', filas.length === 1 && /10\.000,00/.test(filas[0]) && (await pend(id)).saldo_cf === 10000, JSON.stringify(filas));
  if (process.env.CAPTURA) await page.screenshot({ path: process.env.CAPTURA, fullPage: true });

  const des = await page.$$('#ap-lista [data-ap-deshacer]');
  await des[0].click(); await esperar(400);
  await page.click('button:has-text("Sí, deshacer")'); await esperar(1800);
  const p = await pend(id);
  check('"Deshacer" devuelve la deuda y el saldo a favor', p.CF.find((x) => x.id === f3).saldo === 15000 && p.CF.find((x) => x.tipo === 'NC').saldo === 5000 && p.saldo_cf === 10000, JSON.stringify(p.CF.map((x) => [x.tipo, x.saldo])));
  console.log('\n5. Nota de crédito: no pisa un pago sin confirmar y se puede anular\n');
  const fM = await F(idOtro, 7000, -2);
  const nM = await NC(fM, { importe: 2000, motivo: 'Prueba de anulación' });
  check('nota de crédito de 2.000: la factura de 7.000 queda en 5.000', nM.status === 201 && (await pend(idOtro)).CF.find((x) => x.id === fM).saldo === 5000);
  const AN = (nc, motivo) => J('POST', `/cobranzas/notas-credito/${nc}/anular`, { motivo });
  check('anular sin motivo: no', (await AN(nM.body.id, '')).status === 400);
  check('anular algo que no es una nota de crédito: 404', (await AN(fM, 'error')).status === 404);
  const an = await AN(nM.body.id, 'Se hizo sobre la factura equivocada');
  check('anular la nota de crédito devuelve la factura a 7.000', an.status === 200 && an.body.devuelto === 2000 && (await pend(idOtro)).CF.find((x) => x.id === fM).saldo === 7000, JSON.stringify(an.body));
  check('anularla dos veces: no', (await AN(nM.body.id, 'otra vez')).status === 409);
  await run('UPDATE usuarios SET confirmar_pagos = 0');
  const pM = await pagar({ cliente_id: idOtro, libro: 'CF', fecha: dia(0), valores: [{ medio: 'efectivo', moneda: 'ARS', importe: 6000 }], imputaciones: [{ comprobante_id: fM, importe: 6000 }] });
  check('pago de 6.000 sin confirmar sobre esa factura', pM.status === 201 && pM.body.estado === 'informado');
  const nB = await NC(fM, { importe: 1500, motivo: 'Más de lo que queda libre' });
  check('con un pago sin confirmar de 6.000, una nota de crédito de 1.500 no entra (queda libre 1.000) y lo explica', nB.status === 409 && /pago sin confirmar/.test(nB.body.error), JSON.stringify(nB.body));
  const nC = await NC(fM, { importe: 1000, motivo: 'Lo que queda libre' });
  await run('UPDATE usuarios SET confirmar_pagos = 1');
  const cM = await J('POST', `/cobranzas/pagos/${pM.body.id}/confirmar`, {});
  check('la de 1.000 sí entra, y después el pago se confirma sin problema: la factura queda en cero', nC.status === 201 && cM.status === 200 && !(await pend(idOtro)).CF.find((x) => x.id === fM), JSON.stringify(cM.body).slice(0, 200));
  await page.goto(`${BASE}/pages/cobranzas.html?cliente=${idOtro}`); await esperar(2200);
  const nAnular = (await page.$$('#fc-historial [data-nc-anular]')).length;
  check('en el historial, la nota de crédito viva tiene "Anular" y la anulada no', nAnular === 1, String(nAnular));
  await page.click('#fc-historial [data-nc-anular]'); await esperar(400);
  await page.keyboard.type('Prueba desde la pantalla'); await page.keyboard.press('Enter'); await esperar(2000);
  check('"Anular" desde la pantalla: la factura vuelve a deber 1.000', ((await pend(idOtro)).CF.find((x) => x.id === fM) || {}).saldo === 1000, JSON.stringify((await pend(idOtro)).CF));

  check('la pantalla no tiró errores', errores.length === 0, errores.join(' | '));

  await browser.close(); srv.kill(); dbx.close();
  console.log(`\n${ok} OK, ${fail} con problemas`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
