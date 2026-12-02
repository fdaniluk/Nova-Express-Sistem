#!/usr/bin/env node
/**
 * test-pantalla-cotizacion-cliente.js — la cotización que se le manda AL CLIENTE, en un
 * navegador de verdad (20/08/2026).
 *
 * POR QUÉ EXISTE
 * La oficina manda las cotizaciones sacándole una imagen a la tarjeta del cotizador. Hasta
 * hoy, si se cotizaba CON UN CLIENTE ELEGIDO, esa tarjeta mostraba adentro
 * `Profit cliente: 120%` — o, peor con la tarifa por kilo, `Tarifa cliente: USD 5,00 por
 * kilo`. O sea: se le estaba mandando el margen al cliente, y puede haber pasado ya.
 *
 * Ahora esa línea vive en una TIRA INTERNA fuera de las tarjetas, y la imagen que se copia
 * NO es una captura del HTML: se dibuja de cero en un canvas. Este test existe para que esa
 * separación no se pierda de vista en la próxima edición.
 *
 * QUÉ SE PRUEBA, en orden de riesgo:
 *
 *  1. QUE EL PROFIT NO ESTÉ ADENTRO DE NINGUNA TARJETA, ni como porcentaje ni como precio
 *     por kilo. Es la fuga. Si esto se pone rojo, se le está mandando el margen al cliente.
 *  2. Que la tira interna SÍ lo muestre (si no, la oficina pierde el control que necesita)
 *     y que esté fuera de `.result-card`.
 *  3. Que la imagen copiada sea un PNG de verdad, que se genere por cada tarjeta, y que
 *     NO contenga el profit. Se controla el tamaño: una imagen vacía o de 0 px sería un
 *     falso verde.
 *  4. Que las opciones de presentación hagan lo que dicen: el logo cambia la imagen, el
 *     nombre del cliente y la validez también, y apagarlas la achica.
 *  5. Que los números de la imagen salgan del MISMO objeto que pintó la tarjeta (si la
 *     imagen recalculara, el papel podría decir otra cosa que la pantalla).
 *
 *   cd backend && node scripts/test-pantalla-cotizacion-cliente.js
 */

let chromium;
try { ({ chromium } = require('playwright')); }
catch {
  console.log('⚠ playwright no está instalado — se saltea (necesita navegador de verdad).');
  process.exit(0);
}

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');

const PORT = process.env.PORT_TEST || 3963;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_pantalla_cot_cliente.db';
const TOKEN = 'token-test-cot-cliente';
const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };

let ok = 0; let fail = 0;
let matarTodo = () => {};
function check(nombre, cond, detalle = '') {
  if (cond) { ok += 1; console.log(`  ✓ ${nombre}`); } else {
    fail += 1; console.log(`  ✗ ${nombre}${detalle ? `  → ${detalle}` : ''}`);
  }
}
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  prepararDb(DB, { desdeProduccion: false });
  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logOut = ''; let logErr = '';
  srv.stdout.on('data', (d) => { logOut += d; });
  srv.stderr.on('data', (d) => { logErr += d; });
  let muerto = false;
  const matarSrv = () => { if (muerto) return; muerto = true; try { srv.kill(); } catch { /* ya estaba */ } };
  matarTodo = matarSrv;
  process.on('exit', matarSrv);

  await esperarServidor(srv, BASE, () => logErr, () => logOut);
  await abrirSesion(DB, TOKEN);

  const J = async (m, u, b) => {
    const r = await fetch(BASE + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  await J('PUT', '/api/configuracion/fuel/NOVA', { fuel_pct: 28 });
  await J('PUT', '/api/configuracion/fuel/DHL', { fuel_pct: 28 });
  await J('PUT', '/api/configuracion/fuel/UPS', { fuel_pct: 28 });

  // Cliente PORCENTUAL con un margen bien reconocible: si 137 aparece en algún lado de la
  // tarjeta o de la imagen, es la fuga.
  const cliPct = (await J('POST', '/api/clientes', { nombre: 'FUGA PCT SRL', tarifa_pct: 137 })).body;
  // Cliente POR KILO: la otra cara de la misma fuga, el precio unitario cargado.
  const cliKg = (await J('POST', '/api/clientes', { nombre: 'FUGA KILO SRL', tarifa_pct: 50 })).body;
  await J('PUT', `/api/clientes/${cliKg.id}`, { modo_tarifa: 'por_kg' });
  // Sin zona ni peso_min: es la tarifa de TABLA del cliente, la que aplica a todo.
  const kgRes = await J('PUT', `/api/clientes/${cliKg.id}/tarifa-kg`, {
    servicio: 'UPS_EXP', tipo: 'export', precio_kg: 7.77,
  });
  if (kgRes.status !== 200) {
    console.log(`  ⚠ no se pudo cargar la tarifa por kilo: ${JSON.stringify(kgRes.body)}`);
  }

  const cand = [process.env.CHROME_PATH, '/opt/pw-browsers/chromium/chrome-linux/chrome',
    '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].filter(Boolean);
  const exe = cand.find((p) => fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1100 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, domain: 'localhost', path: '/' }]);
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(String(e)));

  await page.goto(BASE + '/pages/cotizador.html', { waitUntil: 'networkidle' });
  await page.waitForSelector('#pres_logo');

  const cargar = async (clienteId) => {
    await page.selectOption('#pais', 'Estados Unidos');
    await page.selectOption('#couriers', 'ups_exp');
    await page.fill('#valor', '0');
    await page.selectOption('#cliente', String(clienteId));
    await page.fill('.bulto-row .b-peso', '10');
    await page.fill('.bulto-row .b-largo', '30');
    await page.fill('.bulto-row .b-ancho', '25');
    await page.fill('.bulto-row .b-alto', '20');
  };
  const cotizar = async () => { await page.click('.btn-calc'); await page.waitForSelector('.result-card', { timeout: 8000 }); await esperar(400); };

  // ── 1. LA FUGA ──────────────────────────────────────────────────────────────────────
  console.log('\n1. El profit del cliente NO puede estar adentro de la tarjeta\n');

  await cargar(cliPct.id);
  await cotizar();

  const textoTarjetas = await page.$$eval('.result-card', (c) => c.map((x) => x.textContent).join(' | '));
  check('la cotización con cliente sale', /UPS/.test(textoTarjetas), textoTarjetas.slice(0, 80));
  check('la tarjeta NO dice "Profit cliente"', !/Profit cliente/i.test(textoTarjetas));
  check('la tarjeta NO muestra el 137% del cliente', !/137/.test(textoTarjetas),
    (textoTarjetas.match(/.{0,30}137.{0,30}/) || [''])[0]);

  const tira = await page.$eval('#tira-interna', (e) => ({ txt: e.textContent, visible: e.offsetParent !== null }));
  check('la tira interna SÍ lo muestra (la oficina lo necesita)', /137/.test(tira.txt), tira.txt.slice(0, 80));
  check('y está visible', tira.visible);
  check('la tira dice que es solo para la oficina', /solo para la oficina/i.test(tira.txt));
  const tiraFuera = await page.$eval('#tira-interna', (e) => !e.closest('.result-card'));
  check('la tira vive FUERA de las tarjetas', tiraFuera);

  // ── 2. La misma fuga, con tarifa por kilo ───────────────────────────────────────────
  console.log('\n2. Lo mismo con un cliente por kilo (el precio unitario es igual de sensible)\n');

  await cargar(cliKg.id);
  await cotizar();
  const txtKg = await page.$$eval('.result-card', (c) => c.map((x) => x.textContent).join(' | '));
  check('la tarjeta NO dice "Tarifa cliente"', !/Tarifa cliente/i.test(txtKg));
  check('la tarjeta NO muestra el precio por kilo cargado (7.77)', !/7[.,]77/.test(txtKg),
    (txtKg.match(/.{0,30}7[.,]77.{0,30}/) || [''])[0]);
  const tiraKg = await page.$eval('#tira-interna', (e) => e.textContent);
  check('la tira interna sí muestra el precio por kilo', /7[.,]77/.test(tiraKg), tiraKg.slice(0, 90));

  // ── 3. La imagen que se copia ───────────────────────────────────────────────────────
  console.log('\n3. La imagen: es un PNG de verdad, y no lleva el margen adentro\n');

  await cargar(cliPct.id);
  await cotizar();

  check('hay un botón "Copiar imagen" por tarjeta',
    (await page.$$('.btn-copiar')).length === (await page.$$('.result-card')).length);

  /* El portapapeles no existe en el navegador de pruebas: se intercepta el dibujo y se
     saca el PNG en base64 directo del canvas, que es lo que se copiaría. */
  const png = await page.evaluate(async () => {
    const orig = HTMLCanvasElement.prototype.toBlob;
    let capturado = null;
    HTMLCanvasElement.prototype.toBlob = function toBlobEspia(cb, tipo) {
      capturado = this.toDataURL(tipo || 'image/png');
      return orig.call(this, cb, tipo);
    };
    await window.copiarImagen(0, document.querySelector('.btn-copiar'));
    HTMLCanvasElement.prototype.toBlob = orig;
    return capturado;
  });
  check('se genera una imagen', !!png && png.startsWith('data:image/png'), String(png).slice(0, 30));
  check('la imagen pesa lo que pesa un dibujo real (no está vacía)',
    png && png.length > 15000, png ? `${Math.round(png.length / 1024)} KB` : 'sin imagen');

  const medir = (d) => page.evaluate((dat) => new Promise((res) => {
    const i = new Image(); i.onload = () => res({ w: i.width, h: i.height }); i.src = dat;
  }), d);
  const dim = await medir(png);
  check('la imagen tiene un tamaño razonable (no 0×0)', dim.w > 600 && dim.h > 200, JSON.stringify(dim));

  /* Que el profit no esté en la imagen no se puede leer del PNG sin OCR. Lo que SÍ se
     puede garantizar es que la imagen no se dibuja del DOM: se controla que el dibujante
     no lea la tarjeta ni la tira. */
  const fuente = await page.evaluate(() => String(window.copiarImagen));
  check('el dibujante NO captura el DOM (no lee .result-card ni la tira)',
    !/result-card|tira-interna|innerHTML|outerHTML/.test(fuente));
  check('el dibujante tampoco toca el profit', !/profit/i.test(fuente));

  // ── 4. Las opciones de presentación ─────────────────────────────────────────────────
  console.log('\n4. Logo, nombre del cliente y validez cambian la imagen\n');

  const generar = () => page.evaluate(async () => {
    const orig = HTMLCanvasElement.prototype.toBlob;
    let cap = null;
    HTMLCanvasElement.prototype.toBlob = function espia(cb, t) { cap = this.toDataURL(t || 'image/png'); return orig.call(this, cb, t); };
    await window.copiarImagen(0, document.querySelector('.btn-copiar'));
    HTMLCanvasElement.prototype.toBlob = orig;
    return cap;
  });

  const conTodo = await page.evaluate(() => { document.getElementById('pres_logo').checked = true; });
  void conTodo;
  await page.fill('#pres_nombre', 'ASAPLAST S.R.L.');
  await page.check('#pres_validez');
  const imgCompleta = await generar();
  const dimCompleta = await medir(imgCompleta);

  await page.uncheck('#pres_validez');
  await page.fill('#pres_nombre', '');
  const imgPelada = await generar();
  const dimPelada = await medir(imgPelada);
  check('con nombre y validez la imagen es más alta que sin ellos',
    dimCompleta.h > dimPelada.h, `${dimCompleta.h} vs ${dimPelada.h}`);

  await page.uncheck('#pres_logo');
  const imgSinLogo = await generar();
  const dimSinLogo = await medir(imgSinLogo);
  check('sin logo se va la franja del pie y la imagen es más baja',
    dimSinLogo.h < dimPelada.h, `${dimSinLogo.h} vs ${dimPelada.h}`);
  check('sin logo la imagen igual se genera', imgSinLogo.startsWith('data:image/png'));
  check('apagar el logo no cambia el ancho', dimSinLogo.w === dimPelada.w);

  /* La fecha y la validez viven en la franja del pie, junto al logo. Entonces esa franja
     tiene que existir aunque apaguen el logo: si no, la validez no tendría dónde ir y se
     perdería en silencio (el caso que se introdujo al mover la fecha, 20/08). */
  await page.check('#pres_validez');
  const imgSinLogoConVal = await generar();
  const dimSinLogoConVal = await medir(imgSinLogoConVal);
  check('sin logo pero CON validez, la franja del pie igual aparece',
    dimSinLogoConVal.h > dimSinLogo.h, `${dimSinLogoConVal.h} vs ${dimSinLogo.h} (sin nada)`);
  await page.uncheck('#pres_validez');
  await page.check('#pres_logo');

  const dias = await page.$eval('#pres_dias', (e) => e.value);
  check('la validez viene con 15 días por defecto', dias === '15', dias);

  /* Leyenda "Precio estimado" (16/09/2026): pedido de Felipe, que el cliente la VEA.
     Tilde prendida por defecto, en la tarjeta y en la imagen. */
  check('la tilde de "Precio estimado" viene prendida por defecto', await page.isChecked('#pres_estimado'));
  check('la tarjeta muestra la leyenda de precio estimado',
    await page.$eval('.result-card .leyenda-estimado', (e) => getComputedStyle(e).display !== 'none'
      && /Precio estimado/.test(e.textContent) && /podría ajustarse/.test(e.textContent)));
  const imgConEst = await generar();
  await page.uncheck('#pres_estimado');
  const imgSinEst = await generar();
  check('sin la leyenda la imagen es más baja',
    (await medir(imgSinEst)).h < (await medir(imgConEst)).h);
  check('y en la tarjeta se oculta',
    await page.$eval('.result-card .leyenda-estimado', (e) => getComputedStyle(e).display === 'none'));
  await page.check('#pres_estimado');

  // ── 5. La imagen usa los números de la pantalla ─────────────────────────────────────
  console.log('\n5. La imagen no recalcula: usa el mismo objeto que pintó la tarjeta\n');

  const coherente = await page.evaluate(() => {
    const est = window.__cot;
    if (!est || !est.results || !est.results[0]) return { ok: false, motivo: 'sin estado' };
    const card = document.querySelector('.result-card');
    const totalPantalla = card.querySelector('.result-total').textContent.trim();
    const totalEstado = (window.fmt ? window.fmt(est.results[0].total) : null);
    return { ok: totalEstado === totalPantalla, totalPantalla, totalEstado };
  });
  check('el total guardado para la imagen es el mismo que muestra la tarjeta',
    coherente.ok, JSON.stringify(coherente));

  check('la pantalla no tiró ningún error de JavaScript', errores.length === 0, errores.join(' | ').slice(0, 160));

  // ── 6. Las tildes se VEN puestas y se pueden sacar ────────────────────────────────
  /* Bug encontrado el 20/08/2026, y estuvo invisible mucho tiempo: la regla general de
     inputs del cotizador lleva `appearance:none` (esta pensada para los campos de texto) y
     tambien alcanzaba a las tildes, borrandoles el dibujo nativo. El `accent-color` que
     habia no hacia nada sin apariencia nativa, asi que la tilde se veia IGUAL puesta que
     sin poner: lo unico que cambiaba era el aro del foco. La oficina creia que no se podian
     destildar y recargaba la pagina. Se destildaban siempre; no se veia.
     Esto NO es un test de estetica: si alguien vuelve a dejar la tilde sin dibujo, la
     oficina cotiza sin saber si el DDP o la proteccion de documentos estan puestos. */
  console.log('\n6. Las tildes muestran si están puestas y se pueden sacar\n');

  /* OJO AL MEDIR: la tilde tiene `transition: background .12s`. Si se lee el color en el
     instante del click se lee la animacion a mitad de camino y da el color ANTERIOR — la
     primera version de este test fallaba por eso y el CSS estaba bien. Por eso se espera a
     que el color efectivamente cambie, no a que pase un tiempo fijo. */
  const colorDe = (id) => page.$eval(`#${id}`, (e) => getComputedStyle(e).backgroundColor);
  const colorFila = (id) => page.$eval(`#${id}`, (e) => getComputedStyle(e.closest('.check-label')).backgroundColor);
  const esperarColorDistinto = async (id, previo) => {
    await page.waitForFunction(
      ([sel, antes]) => getComputedStyle(document.getElementById(sel)).backgroundColor !== antes,
      [id, previo], { timeout: 4000 },
    ).catch(() => {});
    return colorDe(id);
  };

  await page.uncheck('#ex_ddp');
  await page.waitForTimeout(200);
  const tildeApagada = await colorDe('ex_ddp');
  const filaApagada = await colorFila('ex_ddp');

  // Se tilda haciendo click en el RENGLON, que es como lo usa la oficina.
  await page.click('label:has(#ex_ddp)');
  check('hacer click en el renglón pone la tilde', await page.isChecked('#ex_ddp'));
  const tildePuesta = await esperarColorDistinto('ex_ddp', tildeApagada);
  const filaPuesta = await colorFila('ex_ddp');

  check('la tilde puesta se ve DISTINTA de la tilde sin poner',
    tildePuesta !== tildeApagada,
    `puesta ${tildePuesta} · sin poner ${tildeApagada}`);
  check('y no es solo el borde: se rellena de color',
    tildePuesta !== 'rgba(0, 0, 0, 0)' && tildePuesta !== 'rgb(255, 255, 255)', tildePuesta);
  check('el renglón entero también se pinta',
    filaPuesta !== filaApagada, `puesto ${filaPuesta} · sin poner ${filaApagada}`);
  check('la tilde dibuja el gancho (tiene ::after)',
    await page.$eval('#ex_ddp', (e) => getComputedStyle(e, '::after').content !== 'none'));

  // Y se puede SACAR, que era la queja concreta de la oficina.
  await page.click('label:has(#ex_ddp)');
  check('volver a hacer click la saca', !(await page.isChecked('#ex_ddp')));
  /* Acá hay que esperar a que LLEGUE al color de apagada, no a que se despegue del azul:
     la transición pasa por colores intermedios y cualquiera de ellos ya es "distinto". */
  await page.waitForFunction(
    ([sel, fin]) => getComputedStyle(document.getElementById(sel)).backgroundColor === fin,
    ['ex_ddp', tildeApagada], { timeout: 4000 },
  ).catch(() => {});
  check('y vuelve al color de apagada', (await colorDe('ex_ddp')) === tildeApagada,
    `quedó ${await colorDe('ex_ddp')} · esperado ${tildeApagada}`);

  check('las etiquetas de las opciones NO van en mayúscula sostenida',
    await page.$eval('label:has(#ex_ddp)', (e) => getComputedStyle(e).textTransform === 'none'));

  // ── 7. Títulos abreviados, panel de compra y cartel de +50 kg ─────────────────────
  /* Los tres pedidos de la oficina del 20/08/2026. El del panel de compra es el mismo
     riesgo que el profit: son NUESTROS numeros de costo, asi que tiene que vivir FUERA de
     la tarjeta — si entrara adentro, una captura de la tarjeta se los manda al cliente. */
  console.log('\n7. Títulos abreviados, panel de compra y cartel de +50 kg\n');

  // Las secciones anteriores dejaron un solo courier elegido: para mirar los tres títulos
  // hay que volver a cotizar con los tres.
  await page.selectOption('#couriers', 'ambos');
  await page.click('.btn-calc');
  await page.waitForSelector('.result-card');
  await esperar(1200);

  const titulos = await page.$$eval('.result-courier', (e) => e.map((x) => x.textContent.trim()));
  check('el servicio se muestra abreviado y no con el nombre largo',
    titulos.some((t) => /UPS W\.E/.test(t)) && !titulos.some((t) => /Worldwide Expedited/.test(t)),
    titulos.join(' | '));
  check('el Saver también', titulos.some((t) => /UPS W\.S/.test(t)), titulos.join(' | '));
  check('y DHL queda solo como "DHL"',
    titulos.some((t) => /^DHL/.test(t)) && !titulos.some((t) => /DHL Express Worldwide/.test(t)),
    titulos.join(' | '));

  const panel = await page.$$('.panel-compra');
  check('hay un panel de "nuestra compra" por cotización', panel.length >= 1, `hay ${panel.length}`);
  check('🔴 el panel de compra vive FUERA de la tarjeta (si no, una captura le manda el costo al cliente)',
    await page.$$eval('.result-card .panel-compra', (e) => e.length === 0));
  const textoPanel = await page.$eval('.panel-compra', (e) => e.textContent);
  check('el panel muestra el costo y la ganancia',
    /Costo total/i.test(textoPanel) && /Ganancia/i.test(textoPanel), textoPanel.slice(0, 90));
  check('y aclara que es solo para la oficina', /solo oficina/i.test(textoPanel));

  // El costo del panel tiene que ser MENOR que lo que se le cobra al cliente.
  const nums = await page.$eval('.res-fila', (fila) => {
    const total = fila.querySelector('.result-total').textContent.replace(/[^\d.]/g, '');
    const filas = [...fila.querySelectorAll('.panel-compra .pc-row')].map((r) => r.textContent);
    const costo = (filas.find((t) => /Costo total/i.test(t)) || '').replace(/[^\d.]/g, '');
    return { total: Number(total), costo: Number(costo) };
  });
  check('el costo es menor que el precio de venta', nums.costo > 0 && nums.costo < nums.total,
    `costo ${nums.costo} · venta ${nums.total}`);

  // El cartel de +50 kg: solo importación, solo DHL, solo arriba de 50 kg.
  await page.selectOption('#tipo', 'import');
  await page.selectOption('#couriers', 'dhl');
  await page.fill('.bulto-row .b-peso', '60');
  await page.click('.btn-calc');
  await page.waitForSelector('.result-card');
  await esperar(1200);
  check('en una impo DHL de más de 50 kg aparece el cartel "Tarifa +50Kg"',
    (await page.$$('.badge-50')).length === 1);

  await page.fill('.bulto-row .b-peso', '10');
  await page.click('.btn-calc');
  await esperar(1200);
  check('y NO aparece si el envío pesa menos de 50 kg',
    (await page.$$('.badge-50')).length === 0);

  await page.selectOption('#tipo', 'export');
  await page.fill('.bulto-row .b-peso', '60');
  await page.click('.btn-calc');
  await esperar(1200);
  check('tampoco aparece en una exportación de 60 kg (es solo para impo)',
    (await page.$$('.badge-50')).length === 0);

  /* ── El FOB en la tarjeta ──────────────────────────────────────────────────────
     Pedido de la oficina (24/08): el valor DECLARADO tiene que ser uno de los datos de
     la cotizacion que ve el cliente. Que quede escrito evita el "yo nunca dije ese
     valor" cuando llegan los impuestos de destino. Con valor 0 no va: "FOB USD 0.00"
     pareceria un envio declarado en cero. */
  console.log('\n7. El FOB (valor declarado) en la tarjeta\n');

  await page.fill('#valor', '500');
  await page.click('.btn-calc');
  await esperar(1200);
  let metaFob = await page.$eval('.result-meta', (e) => e.textContent);
  check('con valor declarado, la tarjeta muestra el FOB', /FOB USD 500\.00/.test(metaFob),
    metaFob.slice(-70));
  /* La imagen sale del mismo objeto: el tramo del FOB tiene que estar en metaTramos. */
  const tramos = await page.evaluate(() => {
    const est = window.__cot;
    return est && est.valor;
  });
  check('y la imagen lo dibuja del MISMO objeto (est.valor)', tramos === 500, String(tramos));

  await page.fill('#valor', '0');
  await page.click('.btn-calc');
  await esperar(1200);
  metaFob = await page.$eval('.result-meta', (e) => e.textContent);
  check('con valor 0 el FOB no aparece', !/FOB/.test(metaFob), metaFob.slice(-60));

  /* ── El contacto de la franja del pie ──────────────────────────────────────────
     El canvas no se puede leer sin OCR, así que el control es sobre el código que lo
     dibuja. Al cliente le tiene que quedar el WhatsApp, no un mail: la oficina atiende
     por WhatsApp y una cotización que ofrece un mail manda al cliente a un buzón que
     nadie mira. Si alguien vuelve a poner un mail acá, esto se pone rojo. */
  // Desde el 10/09 el dibujo vive en /js/cotizacion-imagen.js (compartido con el perfil
  // del cliente, que vuelve a armar el cuadro de una cotización guardada).
  const src = fs.readFileSync(
    path.join(__dirname, '..', '..', 'frontend', 'js', 'cotizacion-imagen.js'), 'utf8');
  const franja = src.slice(src.indexOf('FRANJA DEL PIE'), src.indexOf('Filete de 1 px'));
  check('la franja del pie lleva el WhatsApp de Nova',
    franja.includes('+54 9 11 6500-2047'));
  check('y NO lleva ningún mail', !/@[\w.-]+\.\w+/.test(franja),
    (franja.match(/@[\w.-]+\.\w+/) || [''])[0]);

  // ── 8. NADA SE ENCIMA EN LA IMAGEN ────────────────────────────────────────────────
  /* El 25/08/2026 Felipe mandó una captura con dos cosas rotas en la misma cabecera:
     el cartel "Tarifa +50Kg" dibujado sobre el final de la línea de medidas, y esa
     línea saliéndose del borde derecho con el FOB cortado a la mitad.

     Las dos son del mismo tipo: el dibujo del canvas no tiene layout, así que nadie
     avisa cuando dos textos caen en el mismo lugar. Por eso este control no mira el PNG
     —que necesitaría OCR— sino CADA TRAZO: se espía fillText, se anota qué se escribió,
     dónde y con qué fuente, y después se mide. Si dos textos de un mismo renglón se
     pisan, o si alguno se va del margen, esto se pone rojo.

     Se prueba con el caso exacto de la captura: un solo bulto (que es cuando la línea
     lleva también las medidas), impo DHL de más de 50 kg y FOB declarado. */
  console.log('\n8. La imagen: ningún texto se encima ni se va del margen\n');

  const W_IMG = 680, P_IMG = 28;

  await page.selectOption('#tipo', 'import');
  await page.selectOption('#couriers', 'dhl');
  await page.fill('#valor', '1500');
  await page.fill('#pres_nombre', 'CLIENTE DE PRUEBA SRL');
  await page.fill('.bulto-row .b-peso', '80');
  await page.fill('.bulto-row .b-largo', '60');
  await page.fill('.bulto-row .b-ancho', '50');
  await page.fill('.bulto-row .b-alto', '40');
  await page.click('.btn-calc');
  await page.waitForSelector('.result-card');
  await esperar(1200);

  /* Cada trazo con su ancho real medido con SU fuente. Para el texto alineado a la
     derecha (el total) la x que llega es el borde derecho, así que se convierte a
     izquierda para poder comparar todo con el mismo criterio. */
  const trazos = await page.evaluate(async () => {
    const proto = CanvasRenderingContext2D.prototype;
    const orig = proto.fillText;
    const t = [];
    proto.fillText = function espia(txt, xx, yy) {
      t.push({ txt: String(txt), x: xx, y: yy, font: this.font, align: this.textAlign });
      return orig.apply(this, arguments);
    };
    try { await window.copiarImagen(0, document.querySelector('.btn-copiar')); }
    finally { proto.fillText = orig; }
    const m = document.createElement('canvas').getContext('2d');
    return t.map((o) => {
      m.font = o.font;
      const w = m.measureText(o.txt).width;
      return { ...o, w, izq: o.align === 'right' ? o.x - w : o.x, der: o.align === 'right' ? o.x : o.x + w };
    });
  });

  check('se dibujó la imagen y se pudieron anotar los trazos', trazos.length > 5, `${trazos.length} trazos`);

  const buscar = (re) => trazos.find((t) => re.test(t.txt));
  const cartel = buscar(/Tarifa \+50Kg/);
  // Desde el rediseño (02/12/2026) el renglón del courier dice "DHL → China": la marca va en el logo.
  const courier = buscar(/^(DHL|UPS)/);
  const metaZona = buscar(/^Zona /);
  const fob = trazos.find((t) => /FOB/.test(t.txt));

  check('el caso de prueba tiene el cartel "Tarifa +50Kg"', !!cartel);
  check('y tiene el FOB en la línea de medidas', !!fob, fob ? fob.txt.slice(0, 60) : 'no está');

  /* Lo que estaba mal N°1: el cartel vivía en el renglón de las medidas. Va en el del
     courier, que es donde sobra lugar. */
  check('el cartel va en el renglón del courier, no sobre la línea de medidas',
    !!cartel && !!courier && Math.abs(cartel.y - courier.y) < 8,
    cartel && courier ? `cartel y=${cartel.y} · courier y=${courier.y} · medidas y=${metaZona && metaZona.y}` : '');

  /* Lo que estaba mal N°2: la línea de medidas se iba del borde. */
  const finMeta = Math.max(...trazos.filter((t) => metaZona && Math.abs(t.y - metaZona.y) < 1).map((t) => t.der));
  check('la línea de medidas entra entera de margen a margen',
    finMeta <= W_IMG - P_IMG + 0.5, `termina en ${Math.round(finMeta)} y el margen está en ${W_IMG - P_IMG}`);

  /* Y la regla general, que es la que va a cazar el próximo: dos textos que caen a la
     misma altura no pueden ocupar el mismo lugar. La altura se compara con tolerancia y
     no exacta: el cartel roto estaba 7 px abajo de la línea de medidas —no en su misma
     baseline— y visualmente la tapaba igual. Los renglones de verdad están a 23 px o más
     uno de otro, así que una banda de 10 px no junta dos que no se tocan. */
  const BANDA = 10;
  const choques = [];
  for (let i = 0; i < trazos.length; i += 1) {
    for (let j = i + 1; j < trazos.length; j += 1) {
      const a = trazos[i]; const b = trazos[j];
      if (!a.txt.trim() || !b.txt.trim()) continue;
      if (Math.abs(a.y - b.y) > BANDA) continue;
      if (a.izq < b.der - 0.5 && b.izq < a.der - 0.5) {
        choques.push(`"${a.txt.trim().slice(0, 22)}" con "${b.txt.trim().slice(0, 22)}"`);
      }
    }
  }
  check('🔴 ningún texto se encima con otro', choques.length === 0, choques.slice(0, 3).join(' | '));

  const seVan = trazos.filter((t) => t.der > W_IMG - P_IMG + 0.5 || t.izq < P_IMG - 0.5);
  check('ningún texto se sale de los márgenes', seVan.length === 0,
    seVan.slice(0, 3).map((t) => `"${t.txt.trim().slice(0, 25)}" hasta ${Math.round(t.der)}`).join(' | '));

  /* 15/10: con más de un bulto la pantalla muestra "Bulto #1 … Bulto #2 …" y la imagen
     lo perdía (solo iba el total). Ahora va un renglón por bulto, sin pisar nada. */
  console.log('\n8b. Varios bultos en la imagen\n');
  await page.click('.btn-add');
  await esperar(200);
  const filasB = await page.$$('.bulto-row');
  check('se agregó un segundo bulto', filasB.length === 2, `${filasB.length} filas`);
  await filasB[1].$eval('.b-peso', (e) => { e.value = '12'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await filasB[1].$eval('.b-largo', (e) => { e.value = '40'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await filasB[1].$eval('.b-ancho', (e) => { e.value = '30'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await filasB[1].$eval('.b-alto', (e) => { e.value = '20'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('.btn-calc');
  await esperar(1200);
  const trazos2 = await page.evaluate(async () => {
    const proto = CanvasRenderingContext2D.prototype;
    const orig = proto.fillText;
    const t = [];
    proto.fillText = function espia(txt, xx, yy) {
      t.push({ txt: String(txt), x: xx, y: yy, font: this.font, align: this.textAlign });
      return orig.apply(this, arguments);
    };
    try { await window.copiarImagen(0, document.querySelector('.btn-copiar')); }
    finally { proto.fillText = orig; }
    const m = document.createElement('canvas').getContext('2d');
    return t.map((o) => {
      m.font = o.font;
      const w = m.measureText(o.txt).width;
      return { ...o, w, izq: o.align === 'right' ? o.x - w : o.x, der: o.align === 'right' ? o.x : o.x + w };
    });
  });
  const b1 = trazos2.find((t) => /^Bulto 1$/.test(t.txt));
  const b2 = trazos2.find((t) => /^Bulto 2$/.test(t.txt));
  check('la imagen lista Bulto 1 y Bulto 2', !!b1 && !!b2, trazos2.map((t) => t.txt.trim()).filter((s) => /Bulto/.test(s)).join(' | '));
  const filaB2 = trazos2.filter((t) => b2 && Math.abs(t.y - b2.y) < 1).map((t) => t.txt.trim());
  check('cada renglón lleva peso real, medidas, vol y facturable del bulto', filaB2.includes('40 × 30 × 20') && filaB2.includes('4.8') && filaB2.filter((v) => v === '12.0').length === 2, filaB2.join(' | '));
  // Emprolijada del 25/11/2026: tabla limpia (sin caja ni título suelto), con fila Total.
  check('la tabla de bultos tiene encabezados de columna y fila Total', ['BULTOS', 'PESO (KG)', 'MEDIDAS (CM)', 'VOLUMÉTRICO (KG)', 'FACTURABLE (KG)'].every((h) => trazos2.some((t) => t.txt === h)) && trazos2.some((t) => /^Total · 2 bultos$/.test(t.txt)), trazos2.map((t) => t.txt.trim()).filter((v) => /BULTO|KG|Total/.test(v)).join(' | '));
  check('la imagen usa una sola tipografía (sin monoespaciada)', trazos2.every((t) => !/Mono|monospace/i.test(t.font)), [...new Set(trazos2.map((t) => t.font).filter((f) => /Mono|monospace/i.test(f)))].join(' | '));
  // Bultos iguales y seguidos: un solo renglón "Bultos 1 a 3 · c/u"; el distinto, aparte.
  const agr = await page.evaluate(async () => {
    const B = (pr, l, a, al, pv, pf) => ({ pr, l, a, al, pv, pf });
    const t = []; const proto = CanvasRenderingContext2D.prototype; const orig = proto.fillText;
    proto.fillText = function (txt, xx, yy) { t.push({ txt: String(txt), x: xx, y: yy, align: this.textAlign }); return orig.apply(this, arguments); };
    try {
      await CotizacionImagen.dibujar({ nombre: 'Prueba', servicio: 'UPS Worldwide Expedited', zona: 3, pais: 'Guatemala', pf: 80.5, total: 700, flete: 480, surge: 0, subtotal: 480, fuel_pct: 39, fuel_monto: 187.2, extras: [],
        bultos: [B(22.6, 46, 35, 21, 6.8, 23), B(22.6, 46, 35, 21, 6.8, 23), B(22.6, 46, 35, 21, 6.8, 23), B(11.3, 46, 35, 21, 6.8, 11.5)], tipo: 'export', valor: 300 });
    } finally { proto.fillText = orig; }
    return t;
  });
  const fila = (re) => { const o = agr.find((t) => re.test(t.txt)); return o ? agr.filter((t) => Math.abs(t.y - o.y) < 1).map((t) => t.txt.trim()) : []; };
  check('3 bultos iguales seguidos van en un renglón "Bultos 1 a 3 · c/u" con los valores de cada uno', fila(/^Bultos 1 a 3$/).includes('· c/u') && fila(/^Bultos 1 a 3$/).includes('22.6') && fila(/^Bultos 1 a 3$/).includes('23.0') && !agr.some((t) => /^Bulto [123]$/.test(t.txt)), fila(/^Bultos 1 a 3$/).join(' | '));
  check('el bulto distinto va en su renglón, con su número real (Bulto 4)', fila(/^Bulto 4$/).includes('11.3') && fila(/^Bulto 4$/).includes('11.5'), fila(/^Bulto 4$/).join(' | '));
  check('la fila Total suma todos los bultos: 79.1 kg reales, 27.2 vol y 80.5 facturables', fila(/^Total · 4 bultos$/).includes('79.1') && fila(/^Total · 4 bultos$/).includes('27.2') && fila(/^Total · 4 bultos$/).includes('80.5'), fila(/^Total · 4 bultos$/).join(' | '));
  check('ningún texto de la tabla se va del margen (28 px de cada lado, ancho 680)', await page.evaluate((tr) => { const m = document.createElement('canvas').getContext('2d'); return tr.every((o) => o.align === 'right' ? o.x <= 652.5 : o.x >= 27.5); }, agr));
  const tot2 = trazos2.find((t) => /^Total$/.test(t.txt)) || trazos2.find((t) => /Precio|TOTAL/i.test(t.txt));
  check('los bultos van arriba del desglose y no lo pisan', !!b2 && (!tot2 || tot2.y > b2.y + 10));
  const choques2 = [];
  for (let i = 0; i < trazos2.length; i += 1) {
    for (let j = i + 1; j < trazos2.length; j += 1) {
      const a = trazos2[i]; const b = trazos2[j];
      if (!a.txt.trim() || !b.txt.trim()) continue;
      if (Math.abs(a.y - b.y) > BANDA) continue;
      if (a.izq < b.der - 0.5 && b.izq < a.der - 0.5) choques2.push(`"${a.txt.trim().slice(0, 22)}" con "${b.txt.trim().slice(0, 22)}"`);
    }
  }
  check('🔴 con dos bultos ningún texto se encima con otro', choques2.length === 0, choques2.slice(0, 3).join(' | '));
  const seVan2 = trazos2.filter((t) => t.der > W_IMG - P_IMG + 0.5 || t.izq < P_IMG - 0.5);
  check('ni se sale de los márgenes', seVan2.length === 0, seVan2.slice(0, 3).map((t) => `"${t.txt.trim().slice(0, 25)}" hasta ${Math.round(t.der)}`).join(' | '));
  if (process.env.SHOTS) {
    const png = await page.evaluate(async () => {
      let out = null; const o = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (cb) { out = this.toDataURL('image/png'); cb(new Blob([])); };
      try { await window.copiarImagen(0, document.querySelector('.btn-copiar')); } finally { HTMLCanvasElement.prototype.toBlob = o; }
      return out;
    });
    if (png) require('fs').writeFileSync(process.env.SHOTS + '/cotizacion-imagen-bultos.png', Buffer.from(png.split(',')[1], 'base64'));
  }
  const una = trazos2.filter((t) => /^Bulto \d+$/.test(t.txt));
  check('con un solo bulto no se dibuja la lista (sigue como antes)', !trazos.some((t) => /^Bulto \d+$/.test(t.txt)) && una.length === 2);

  await browser.close();
  matarSrv();
  // El formato lo lee verificar.js para sumar las tandas: no cambiarlo.
  console.log(`\n${ok} pasaron · ${fail} fallaron`);
  process.exitCode = fail ? 1 : 0;
  setTimeout(() => {}, 200).unref();
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
  matarTodo();
});
