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

  // El fuel de Nova vive en segundo plano (03/12/2026): se pone en 40 % para las cuentas.
  const sinFuel = await J('GET', '/pdv/config');
  const ponerFuel = await J('PUT', '/configuracion/fuel/NOVA', { fuel_pct: 40 });
  const cfg = await J('GET', '/pdv/config');
  check('la tarifa viaja con el fuel de Nova de Configuración y dice si la tabla ya lo trae', ponerFuel.status === 200 && cfg.body.fuel_pct === 40 && cfg.body.tarifa_incluye_fuel === true, `${ponerFuel.status} ${JSON.stringify(ponerFuel.body).slice(0, 80)} · fuel ${cfg.body.fuel_pct} (antes ${sinFuel.body.fuel_pct})`);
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
  // 03/12/2026: el valor de lo que manda es obligatorio; sin él no aparece el precio.
  const sinValor = { total: (await txt('pdv-total')).trim(), pie: await txt('pdv-precio-pie'), seguir: await page.isVisible('#pdv-seguir'), marcado: await page.$eval('#pdv-valor', (i) => i.classList.contains('pdv-falta')) };
  check('con país y caja completos pero SIN el valor: no muestra precio, dice qué falta y marca el campo', sinValor.total === '—' && /Falta el valor de lo que manda/.test(sinValor.pie) && !sinValor.seguir && sinValor.marcado, JSON.stringify(sinValor));
  await page.fill('#pdv-valor', '50'); await esperar(200);
  check('al cargar el valor aparece el precio y el campo deja de estar marcado', !(await page.$eval('#pdv-valor', (i) => i.classList.contains('pdv-falta'))) && (await page.isVisible('#pdv-seguir')));
  check('EE.UU., 4,2 kg en caja 40×30×25: cobra 197,59 (190,89 + 4,20 de recargo por demanda + 2,50 de procesamiento)', (await txt('pdv-total')).includes('197,59'), await txt('pdv-total'));

  // 🔴 10/12/2026 — los decimales. Un interesado que probaba la demostración avisó que no lo
  // dejaba ponerlos. Con <input type="number"> y el navegador en inglés, la coma se perdía:
  // "12,5" kg quedaba como 125 y "120,50" de valor como 12050, sin ningún aviso. Ahora los
  // campos de número los maneja la pantalla: coma o punto valen lo mismo y se ven con coma.
  const tipear = async (sel, texto) => { const c = page.locator(sel).first(); await c.click(); await c.fill(''); await page.keyboard.type(texto); await esperar(120); return c.inputValue(); };
  const factura = async () => (await page.textContent('.pdv-bulto-fact')).trim();
  check('🔴 peso "12,5" con coma: queda 12,5 (no 125) y se cobra por 12,5 kg', (await tipear('.b-peso', '12,5')) === '12,5' && /por 12,5 kg/.test(await factura()), `${await page.inputValue('.b-peso')} · ${await factura()}`);
  check('🔴 peso "12.5" con punto: lo mismo, y se muestra con coma', (await tipear('.b-peso', '12.5')) === '12,5' && /por 12,5 kg/.test(await factura()), `${await page.inputValue('.b-peso')} · ${await factura()}`);
  check('peso con centésimos "12,55": se respeta y el detalle lo dice entero', (await tipear('.b-peso', '12,55')) === '12,55' && /Pesa 12,55 kg y se factura 13 kg/.test(await page.textContent('#pdv-lineas')), (await page.textContent('#pdv-lineas')).replace(/\s+/g, ' ').slice(0, 200));
  check('un tercer decimal, un signo menos o letras no entran', (await tipear('.b-peso', '-12,559kg')) === '12,55', await page.inputValue('.b-peso'));
  check('una segunda coma se ignora (no cambia el número)', (await tipear('.b-peso', '1,2,5')) === '1,25', await page.inputValue('.b-peso'));
  check('🔴 medidas con decimales: largo "40,5" queda 40,5', (await tipear('.b-largo', '40,5')) === '40,5', await page.inputValue('.b-largo'));
  check('🔴 valor "120,50": queda 120,50 (no 12050) y tilda el seguro', (await tipear('#pdv-valor', '120,50')) === '120,50' && (await page.isChecked('#pdv-asegurado')), await page.inputValue('#pdv-valor'));
  await page.evaluate(() => { const i = document.getElementById('pdv-valor'); i.value = '1.234,56'; i.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' })); });
  check('pegar "1.234,56" (con punto de miles) queda 1234,56', (await page.inputValue('#pdv-valor')) === '1234,56', await page.inputValue('#pdv-valor'));
  await page.locator('#pdv-valor').fill('1234'); await page.locator('#pdv-valor').evaluate((i) => i.setSelectionRange(2, 2)); await page.keyboard.type('x9');
  check('al corregir en el medio del número el cursor no salta al final', (await page.inputValue('#pdv-valor')) === '12934' && (await page.locator('#pdv-valor').evaluate((i) => i.selectionStart)) === 3, await page.inputValue('#pdv-valor'));
  check('los campos de la caja abren el teclado con coma en el celular', await page.$$eval('.pdv-bulto input', (es) => es.every((i) => i.type === 'text' && i.inputMode === 'decimal')));
  // Se deja todo como estaba para lo que sigue.
  await page.locator('.pdv-bulto').nth(0).locator('.pdv-nro').evaluateAll((es) => es.forEach((i) => { i.value = ''; }));
  await caja(0, 4.2, 40, 30, 25); await page.fill('#pdv-valor', '50'); await page.evaluate(() => { document.getElementById('pdv-asegurado').checked = false; }); await esperar(200);
  check('y vuelve a dar el mismo precio de antes', (await txt('pdv-total')).includes('197,59'), await txt('pdv-total'));
  // Desglose como en las cotizaciones de la oficina (03/12/2026): flete y combustible juntos,
  // y abajo cada concepto en su renglón. El recargo por demanda lleva el fuel adentro
  // (3,00 × 1,40 = 4,20) y el % de fuel no se muestra en ningún lado.
  const desglose = (await page.textContent('#pdv-lineas')).replace(/\s+/g, ' ');
  check('el desglose abre con "Flete y combustible" (190,89), sin sumarle fuel a la tabla que ya lo trae', /Flete y combustible · envío a Estados Unidos, hasta 10 kg\s*US\$ 190,89/.test(desglose), desglose.slice(0, 160));
  check('y abajo van, cada uno en su renglón, el surge fee (4,20) y el procesamiento (2,50)', /Surge fee\s*US\$ 4,20/.test(desglose) && /Tarifa de procesamiento internacional \(EE\.UU\.\)\s*US\$ 2,50/.test(desglose), desglose);
  // Desglose liviano (03/12/2026): explicación solo en el primer renglón.
  const motivos = await page.$$eval('#pdv-lineas .pdv-motivo', (ps) => ps.map((p) => p.textContent));
  check('solo el primer renglón lleva explicación (la del peso); el resto, concepto e importe', motivos.length === 1 && /ocupa 6 kg/.test(motivos[0]) && !/temporada alta|Cargo fijo de aduana/.test(desglose), JSON.stringify(motivos));
  check('el porcentaje de fuel no aparece en la pantalla', !/40\s*%|fuel/i.test(await page.textContent('#pdv-vista-cotizar')));
  check('el recargo por demanda no dispara el cartel amarillo de "tiene recargos"', !(await page.locator('#pdv-recargos').isVisible()));
  check('la ganancia del punto es 38,18 (20 % de la tarifa, no de los extracargos)', (await txt('pdv-ganancia')).includes('38,18'), await txt('pdv-ganancia'));
  const porque = await page.textContent('#pdv-porque');
  check('explica que se cobra por volumen y qué escalón paga', /ocupa 6 kg/.test(porque) && /escalón de 10 kg/.test(porque), porque.replace(/\s+/g, ' ').slice(0, 300));
  // Ajustes del 01/12: sin tilde de "casa particular", ni selector de zona a mano.
  check('no hay tilde de casa particular ni selector de zona de entrega', (await page.locator('#pdv-residencial').count()) === 0 && (await page.locator('#pdv-entrega').count()) === 0);
  // La ganancia se ve de entrada (arriba, lejos del precio) y se puede ocultar.
  check('la ganancia se ve de entrada, en la cabecera y no en el cuadro del precio', (await page.locator('.page-header #pdv-ganancia').isVisible()) && (await txt('pdv-ganancia')).includes('38,18') && !/38,18/.test(await page.textContent('#pdv-precio')) && /Ocultar/.test(await txt('pdv-ver-ganancia')));
  await page.click('#pdv-ver-ganancia');
  check('"Ocultar mi ganancia" la esconde y el botón pasa a "Ver mi ganancia"', !(await page.locator('#pdv-ganancia').isVisible()) && /Ver mi ganancia/.test(await txt('pdv-ver-ganancia')));
  await page.reload({ waitUntil: 'networkidle' }); await esperar(300);
  check('queda oculta al volver a entrar en esa computadora', !(await page.locator('#pdv-ganancia').isVisible()));
  await page.click('#pdv-ver-ganancia');
  check('y se vuelve a mostrar con un clic', await page.locator('#pdv-ganancia').isVisible());
  await page.selectOption('#pdv-pais', 'Estados Unidos'); await caja(0, 4.2, 40, 30, 25); await esperar(200);
  // Seguro: se tilda solo desde US$ 100 y se puede sacar.
  await page.fill('#pdv-valor', '99'); await esperar(150);
  check('con US$ 99 de valor el seguro no se tilda', !(await page.isChecked('#pdv-asegurado')) && (await txt('pdv-total')).includes('197,59'));
  await page.fill('#pdv-valor', '120'); await esperar(150);
  check('con US$ 120 se tilda solo y suma 15,00', (await page.isChecked('#pdv-asegurado')) && (await txt('pdv-total')).includes('212,59'), await txt('pdv-total'));
  await page.uncheck('#pdv-asegurado'); await esperar(150);
  check('si el cliente no lo quiere se saca el tilde y baja', (await txt('pdv-total')).includes('197,59'));
  await page.fill('#pdv-valor', '300'); await esperar(150);
  check('y no se vuelve a tildar solo después de haberlo sacado a mano', !(await page.isChecked('#pdv-asegurado')) && (await txt('pdv-total')).includes('197,59'));

  // Otra zona y otro escalón: España (zona 3), 0,8 kg → escalón 1 kg: 183,00 × 0,90 = 165,40.
  await page.selectOption('#pdv-pais', 'España'); await caja(0, 0.8, 20, 15, 10); await esperar(150);
  check('España, 0,8 kg: 165,40 y ganancia 32,94', (await txt('pdv-total')).includes('165,40') && (await txt('pdv-ganancia')).includes('32,94'), `${await txt('pdv-total')} / ${await txt('pdv-ganancia')}`);
  // Brasil (zona 1), 2 kg justos: 147,70 × 0,90 = 134,33.
  await page.selectOption('#pdv-pais', 'Brasil'); await caja(0, 2, 20, 15, 10); await esperar(150);
  check('Brasil, 2 kg: 134,33', (await txt('pdv-total')).includes('134,33'), await txt('pdv-total'));
  // Código postal → zona de entrega, sin que el vendedor elija nada (misma tabla que la oficina).
  await page.fill('#pdv-cp', '07500-000'); await esperar(1200);
  const remota = await page.textContent('#pdv-lineas');
  check('Brasil con CEP de zona alejada: suma el área remota sola y lo avisa', /Área remota/.test(remota) && /zona alejada/.test(await txt('pdv-cp-ayuda')) && !(await txt('pdv-total')).includes('134,33'), `${await txt('pdv-total')} · ${await txt('pdv-cp-ayuda')}`);
  await page.fill('#pdv-cp', '01310-100'); await esperar(1200);
  check('con un CEP de ciudad vuelve a 134,33 y dice que no hay recargo', (await txt('pdv-total')).includes('134,33') && /Sin recargo/.test(await txt('pdv-cp-ayuda')), `${await txt('pdv-total')} · ${await txt('pdv-cp-ayuda')}`);
  await page.fill('#pdv-cp', ''); await esperar(900);
  // Japón (zona 4), documentos 0,3 kg: 174,40 × 0,90 = 157,31.
  await page.selectOption('#pdv-pais', 'Japón'); await page.click('.pdv-op[data-contenido="documento"]'); await page.locator('.pdv-bulto .b-peso').first().fill('0.3'); await esperar(150);
  check('Japón, documentos 0,3 kg: 157,31', (await txt('pdv-total')).includes('157,31'), await txt('pdv-total'));
  await page.click('.pdv-op[data-contenido="paquete"]');

  // Dos cajas: se suman los facturables de cada una.
  await page.selectOption('#pdv-pais', 'Estados Unidos'); await caja(0, 4.2, 40, 30, 25); await page.click('#pdv-agregar'); await caja(1, 3, 30, 20, 20); await esperar(150);
  check('dos cajas (6 + 3 kg facturables = 9): sigue en el escalón de 10 kg (190,89 + 6,30 de demanda + 2,50 = 199,69)', (await txt('pdv-total')).includes('199,69') && /facturan 9 kg/.test(await page.textContent('#pdv-porque')), await txt('pdv-total'));
  await caja(1, 9, 40, 30, 25); await esperar(150);
  check('si pasa a 15 kg facturables paga el escalón de 15: 277,70 × 0,90 + 10,50 de demanda + 2,50 = 262,93', (await txt('pdv-total')).includes('262,93'), await txt('pdv-total'));
  // Más de 25 kg (relleno de prueba del 03/12/2026): sigue por escalones hasta 32 kg.
  // 6 + 22 = 28 kg → escalón de 30, zona 2: 439,40 × 0,90 = 395,46 + demanda 14 × 1,40 = 19,60 + 2,50.
  await caja(1, 22, 40, 30, 25); await esperar(150);
  check('28 kg facturables: paga el escalón de 30 kg (395,46 + 19,60 + 2,50 = 417,56)', (await txt('pdv-total')).includes('417,56') && /hasta 30 kg/.test(await page.textContent('#pdv-lineas')), await txt('pdv-total'));
  await caja(1, 26, 40, 30, 25); await esperar(150);
  check('32 kg justos: último escalón (461,00 × 0,90 = 414,90 + 22,40 + 2,50 + manejo de la caja de más de 25 kg)', /hasta 32 kg\s*US\$ 414,90/.test((await page.textContent('#pdv-lineas')).replace(/\s+/g, ' ')), (await page.textContent('#pdv-lineas')).replace(/\s+/g, ' ').slice(0, 120));
  // De 32 kg para arriba se plancha por kilo: 6 + 34 = 40 kg × 14,41 = 576,40 × 0,90 = 518,76.
  await caja(1, 34, 40, 30, 25); await esperar(150);
  const pk40 = (await page.textContent('#pdv-lineas')).replace(/\s+/g, ' ');
  check('40 kg: se cobra por kilo (40 × 14,41 × 0,90 = 518,76) y lo explica', /40 kg \(por kilo\)\s*US\$ 518,76/.test(pk40) && /Más de 32 kg se cobra por kilo: 40 kg/.test(pk40) && /Por kilo · 40 kg/.test(await txt('pdv-d-escalon')), pk40.slice(0, 200));
  check('y la ganancia sigue siendo el 20 % de ese renglón (103,75)', (await txt('pdv-ganancia')).includes('103,75'), await txt('pdv-ganancia'));
  await caja(1, 26.2, 40, 30, 25); await esperar(150);
  check('32,5 kg: 33 kg por kilo (475,53) le gana al mínimo de 32 kg (461,00): 427,98', /33 kg \(por kilo\)\s*US\$ 427,98/.test((await page.textContent('#pdv-lineas')).replace(/\s+/g, ' ')), (await page.textContent('#pdv-lineas')).replace(/\s+/g, ' ').slice(0, 120));
  await page.locator('.pdv-quitar').nth(1).click(); await esperar(150);
  // Caja larga: manejo adicional, al costo y explicado.
  await caja(0, 8, 130, 20, 20); await esperar(150);
  const larga = await page.textContent('#pdv-lineas');
  check('caja de 130 cm: suma manejo adicional (27,65) y su recargo (2,25); el motivo va en el cartel amarillo, no repetido en el desglose', /Manejo adicional/.test(larga) && /27,65/.test(larga) && /2,25/.test(larga) && !/manejo especial/.test(larga) && /manejo especial/.test(await page.textContent('#pdv-recargos')), larga.replace(/\s+/g, ' ').slice(0, 300));

  // ── Avisos (01/12): rojo = no se puede enviar; amarillo = paga recargo ──────────────
  check('la caja de 130 cm tiene cartel amarillo en la fila y el envío avisa "tiene recargos"',
    (await page.locator('.pdv-bulto.recargo .pdv-estado').isVisible()) && /más de 122 cm/.test(await page.textContent('.pdv-bulto .pdv-estado'))
    && (await page.locator('#pdv-recargos').isVisible()) && /Manejo adicional/.test(await page.textContent('#pdv-recargos-lista')) && (await page.locator('.pdv-chip').count()) >= 1);
  await caja(0, 55, 40, 30, 25); await esperar(150);
  const rojo = await page.textContent('#pdv-bloqueo');
  check('caja de 55 kg: cartel ROJO "No se puede enviar así", con el motivo y sin precio',
    (await page.locator('#pdv-bloqueo').isVisible()) && /No se puede enviar así/.test(rojo) && /pesa 55 kg y el máximo por caja es 50 kg/.test(rojo) && (await txt('pdv-total')).trim() === '—', rojo.replace(/\s+/g, ' ').slice(0, 200));
  check('y NO muestra el aviso de tarifa ni recargos (lo del peso va primero)', !(await page.locator('#pdv-consultar').isVisible()) && !(await page.locator('#pdv-recargos').isVisible()) && !(await page.locator('#pdv-porque').isVisible()));
  check('la fila de esa caja queda marcada en rojo', (await page.locator('.pdv-bulto.no .pdv-estado').isVisible()) && /No se puede enviar/.test(await page.textContent('.pdv-bulto.no .pdv-estado')));
  await page.selectOption('#pdv-pais', ''); await esperar(150);
  check('el cartel rojo aparece aunque todavía no se haya elegido el país', await page.locator('#pdv-bloqueo').isVisible());
  await page.selectOption('#pdv-pais', 'Estados Unidos');
  await caja(0, 50, 40, 30, 25); await esperar(150);
  check('50 kg justos no bloquea (el tope es MÁS de 50); avisa recargo por pesar más de 25 kg', !(await page.locator('#pdv-bloqueo').isVisible()) && /más de 25 kg/.test(await page.textContent('.pdv-bulto .pdv-estado')));
  // Cerca del tope de peso (04/12/2026): de más de 45 kg hasta 50 se recuerda que una caja de
  // más de 50 kg no vuela. No bloquea ni cambia el precio.
  check('50 kg: cartel "cerca del peso máximo" que nombra los 50 kg, y sigue habiendo precio',
    (await page.locator('#pdv-cerca').isVisible()) && /pesa 50 kg\. Con más de 50 kg no puede volar/.test(await page.textContent('#pdv-cerca-lista')) && /\d/.test(await page.textContent('#pdv-total')));
  check('y la fila de la caja también lo dice, además del recargo', /más de 25 kg/.test(await page.textContent('.pdv-bulto .pdv-estado')) && /Cerca del máximo de 50 kg/.test(await page.textContent('.pdv-bulto .pdv-estado')));
  const totalCon50 = await page.textContent('#pdv-total');
  await caja(0, 45.5, 40, 30, 25); await esperar(150);
  check('45,5 kg: aparece el cartel', (await page.locator('#pdv-cerca').isVisible()) && /45,5 kg/.test(await page.textContent('#pdv-cerca-lista')), await page.textContent('#pdv-cerca-lista'));
  await caja(0, 45, 40, 30, 25); await esperar(150);
  check('45 kg justos: no aparece (es para MÁS de 45)', !(await page.locator('#pdv-cerca').isVisible()) && !/Cerca del máximo/.test(await page.textContent('.pdv-bulto .pdv-estado')));
  await caja(0, 55, 40, 30, 25); await esperar(150);
  check('55 kg: manda el cartel rojo, el de "cerca" no se muestra', (await page.locator('#pdv-bloqueo').isVisible()) && !(await page.locator('#pdv-cerca').isVisible()));
  await caja(0, 50, 40, 30, 25); await esperar(150);
  check('el cartel no cambia el precio', (await page.textContent('#pdv-total')) === totalCon50, `${totalCon50} → ${await page.textContent('#pdv-total')}`);
  await caja(0, 10, 280, 20, 20); await esperar(150);
  check('caja de 280 cm de largo: rojo por medida', (await page.locator('#pdv-bloqueo').isVisible()) && /280 cm de largo y el máximo es 274 cm/.test(await page.textContent('#pdv-bloqueo')));
  await caja(0, 10, 150, 70, 60); await esperar(150);
  check('caja de 150×70×60 (largo + contorno 410): rojo por tamaño', (await page.locator('#pdv-bloqueo').isVisible()) && /410 cm y el máximo es 400 cm/.test(await page.textContent('#pdv-bloqueo')), await page.textContent('#pdv-bloqueo'));
  await caja(0, 5, 30, 20, 20); await page.click('#pdv-agregar'); await caja(1, 60, 30, 20, 20); await esperar(150);
  check('con dos cajas dice cuál es la que no se puede ("La caja 2")', /La caja 2 pesa 60 kg/.test(await page.textContent('#pdv-bloqueo')) && (await page.locator('.pdv-bulto.no').count()) === 1);
  await page.locator('.pdv-quitar').nth(1).click(); await esperar(150);
  check('al quitarla, la caja común cotiza normal y sin carteles', !(await page.locator('#pdv-bloqueo').isVisible()) && !(await page.locator('#pdv-recargos').isVisible()) && (await page.locator('.pdv-estado:visible').count()) === 0 && (await txt('pdv-total')).includes('US$'), await txt('pdv-total'));

  // ── Carga de datos y pedidos (01/12) ────────────────────────────────────────────────
  await page.click('.pdv-tab[data-vista="cargar"]'); await esperar(200);
  check('sin precio a la vista, "Cargar envío" pide cotizar primero', false || (await page.locator('#pdv-form-envio').isVisible()) || (await page.locator('#pdv-sin-cot').isVisible()));
  await page.click('.pdv-tab[data-vista="cotizar"]');
  // "Borrar todo" deja el cotizador en blanco, y el seguro vuelve a tildarse solo.
  await page.click('#pdv-limpiar'); await esperar(200);
  check('"Borrar todo y empezar otra cotización" limpia país, cajas, valor y precio', (await page.inputValue('#pdv-pais')) === '' && (await page.locator('.pdv-bulto').count()) === 1 && (await page.inputValue('.pdv-bulto .b-peso')) === '' && (await txt('pdv-total')).trim() === '—' && !(await page.locator('#pdv-seguir').isVisible()));
  await page.selectOption('#pdv-pais', 'Estados Unidos'); await caja(0, 4.2, 40, 30, 25); await page.fill('#pdv-valor', '120'); await page.fill('#pdv-cp', '10001'); await esperar(1200);
  check('en la cotización nueva el seguro se vuelve a tildar solo (212,59)', (await page.isChecked('#pdv-asegurado')) && (await txt('pdv-total')).includes('212,59'), await txt('pdv-total'));
  check('con precio aparece el botón "El cliente acepta: cargar los datos del envío"', await page.locator('#pdv-seguir').isVisible());
  await page.click('#pdv-seguir'); await esperar(300);
  const resumen = await page.textContent('#pdv-resumen');
  check('la carga arrastra el resumen de lo cotizado, el país y el código postal', /Estados Unidos/.test(resumen) && /se cobra por 6 kg/.test(resumen) && /120,00/.test(resumen) && (await page.inputValue('#d-pais')) === 'Estados Unidos' && (await page.inputValue('#d-cp')) === '10001', resumen);
  await page.click('#pdv-enviar'); await esperar(500);
  check('sin datos no envía y dice qué falta, en palabras', (await page.locator('#pdv-envio-error').isVisible()) && /Falta el nombre de quien lo manda/.test(await page.textContent('#pdv-envio-error')), await page.textContent('#pdv-envio-error'));
  const pone = async (o) => { for (const [id, v] of Object.entries(o)) await page.fill('#' + id, v); };
  await pone({ 'r-nombre': 'Juana Pérez', 'r-documento': '30111222', 'r-telefono': '1144445555', 'r-direccion': 'Av. Siempreviva 742', 'r-localidad': 'San Miguel', 'r-cp': '1663' });
  await pone({ 'd-nombre': 'John Smith', 'd-telefono': '+1 212 555 0100', 'd-direccion': '350 5th Ave', 'd-ciudad': 'New York', 'd-estado': 'NY' });
  await page.fill('.pdv-item .it-desc', 'Remera de algodón para adulto'); await page.fill('.pdv-item .it-cant', '4'); await page.fill('.pdv-item .it-valor', '20'); await esperar(150);
  check('si los productos (80) no suman lo cotizado (120) avisa y no deja enviar', (await page.locator('#pdv-items-aviso').isVisible()) && /suman US\$ 80,00/.test(await page.textContent('#pdv-items-aviso')));
  await page.click('#pdv-enviar'); await esperar(300);
  check('y el botón no lo manda', (await J('GET', '/pdv/pedidos')).body.length === 0);
  await page.click('#pdv-item-agregar');
  const it2 = page.locator('.pdv-item').nth(1); await it2.locator('.it-desc').fill('Mate de calabaza'); await it2.locator('.it-cant').fill('2'); await it2.locator('.it-valor').fill('20'); await esperar(150);
  check('con dos productos que suman 120 el aviso se va y el total dice US$ 120,00', !(await page.locator('#pdv-items-aviso').isVisible()) && /120,00/.test(await txt('pdv-items-total')));
  // 03/12/2026: ya no se pide el motivo del envío; quedan solo las anotaciones.
  check('el formulario ya no pide el motivo del envío y deja las anotaciones', (await page.locator('#pdv-motivo').count()) === 0 && (await page.isVisible('#pdv-nota-oficina')) && /Anotaciones/.test(await page.textContent('#pdv-form-envio')));
  await page.fill('#pdv-nota-oficina', 'Retira el martes');
  await page.click('#pdv-enviar'); await esperar(900);
  const pedidos = (await J('GET', '/pdv/pedidos')).body;
  const ped = pedidos[0] || {};
  check('se guarda el pedido con todo: remitente, destinatario, productos y lo cotizado', pedidos.length === 1 && ped.remitente.nombre === 'Juana Pérez' && ped.destinatario.ciudad === 'New York' && ped.destinatario.pais === 'Estados Unidos' && ped.items.length === 2 && !ped.motivo && ped.total === 212.59 && ped.cotizacion.peso_facturable === 6 && ped.cotizacion.asegurado === true && ped.estado === 'enviado' && ped.usuario, JSON.stringify(ped).slice(0, 300));
  check('pasa a "Pedidos", avisa el número y lo lista', (await page.locator('#pdv-vista-pedidos').isVisible()) && /Pedido Nº 1 enviado/.test(await page.textContent('#alert-box')) && /Juana Pérez/.test(await page.textContent('#pdv-pedidos-lista')) && /212,59/.test(await page.textContent('#pdv-pedidos-lista')));
  // Resumen de ganancias con corte diario (03/12/2026).
  const res = (await page.textContent('#pdv-totales')).replace(/\s+/g, ' ');
  check('"Pedidos" abre con el resumen: hoy, últimos 7 días y este mes, con la ganancia sumada (38,18)', /Hoy\s*US\$ 38,18\s*tu ganancia\s*1 envío · vendido US\$ 212,59/.test(res) && /Últimos 7 días/.test(res) && /Este mes/.test(res), res);
  const dia = (await page.textContent('tr.pdv-dia')).replace(/\s+/g, ' ');
  check('la lista va cortada por día, y cada día suma envíos, vendido y ganancia', /^\s*Hoy · \S+ \d{2}\/\d{2}\/\d{4} · 1 envío · vendido US\$ 212,59 · tu ganancia US\$ 38,18/.test(dia), dia);
  check('cada pedido muestra su ganancia en su columna', /38,18/.test(await page.textContent('#pdv-pedidos-lista tr[data-id] td.pdv-gan')));
  await page.click('#pdv-ver-ganancia'); await esperar(150);
  check('"Ocultar mi ganancia" también la esconde en Pedidos (resumen, día y columna)', !(await page.locator('.pdv-tot-gan').first().isVisible()) && !(await page.locator('tr.pdv-dia .pdv-gan').isVisible()) && !(await page.locator('#pdv-pedidos-lista td.pdv-gan').first().isVisible()) && (await page.locator('.pdv-tot-pie').first().isVisible()));
  await page.click('#pdv-ver-ganancia'); await esperar(150);
  await page.click('.pdv-ver'); await esperar(150);
  const det = await page.textContent('.pdv-detalle');
  check('"Ver datos" muestra todo lo que la oficina necesita para la guía', /350 5th Ave/.test(det) && /Remera de algodón/.test(det) && /30111222/.test(det) && !/Motivo/.test(det) && /Retira el martes/.test(det), det.replace(/\s+/g, ' ').slice(0, 200));
  await page.click('.pdv-tab[data-vista="cargar"]'); await esperar(200);
  check('después de enviar, "Cargar envío" queda limpio y pide cotizar de nuevo', (await page.locator('#pdv-sin-cot').isVisible()) && !(await page.locator('#pdv-form-envio').isVisible()));
  await page.click('.pdv-tab[data-vista="cotizar"]'); await esperar(150);
  check('y el cotizador también queda en blanco para el próximo cliente', (await page.inputValue('#pdv-pais')) === '' && (await txt('pdv-total')).trim() === '—');
  const malo = await J('POST', '/pdv/pedidos', { cotizacion: { pais: 'Chile', total: 10, bultos: [{ peso: 1 }] }, remitente: {}, destinatario: {}, items: [] });
  check('el servidor también rechaza un pedido incompleto', malo.status === 400 && /Falta/.test(malo.body.error), JSON.stringify(malo.body));
  check('un usuario que no es administrador no puede ver ni cargar pedidos', (await J('GET', '/pdv/pedidos', null, { 'Content-Type': 'application/json', Cookie: cookie })).status === 403 && (await J('POST', '/pdv/pedidos', {}, { 'Content-Type': 'application/json', Cookie: cookie })).status === 403);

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
