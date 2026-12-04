#!/usr/bin/env node
/**
 * test-pantalla-aviso-expedited-salidas.js — el cartel del modal de Salidas cuando se elige
 * UPS Expedited para una importación desde un país donde UPS no lo ofrece (04/12/2026).
 *
 * El motor no tiene tarifa para esa combinación y no calcula. Sin el cartel, quien elige
 * Expedited ve que el costo no sale y no sabe por qué. Se prueba que aparece SOLO en ese
 * caso: importación + UPS + Expedited + país de la lista.
 *
 *   cd backend && node scripts/test-pantalla-aviso-expedited-salidas.js
 */

const crypto = require('crypto');
const path = require('path');
const { spawn } = require('child_process');
// Arranque común: base de test fresca (copia de producción) y sesión válida.
// Ver scripts/_base-test.js para por qué hace falta.
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');

const PORT = process.env.PORT_TEST || 3994;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_aviso_expedited_salidas.db';
const TOKEN = 'token-test-aviso-expedited';

let ok = 0, fail = 0;
function check(nombre, cond, detalle = '') {
  if (cond) { ok++; console.log(`  ✓ ${nombre}`); }
  else { fail++; console.log(`  ✗ ${nombre}${detalle ? '  → ' + detalle : ''}`); }
}
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const H = () => ({ 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` });

async function main() {
  // Base de test: copia FRESCA de la de producción en cada corrida.
  prepararDb(DB);

  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // Se guarda lo que el servidor escribe: es el unico lugar donde esta el motivo si no
  // arranca. La linea de 'listo' sale por stdout y es lo que espera esperarServidor().
  let logOut = '', logErr = '';
  srv.stdout.on('data', (d) => { logOut += d; });
  srv.stderr.on('data', (d) => { logErr += d; process.stderr.write('[server] ' + d); });
  // Si el test se corta por un error, el servidor tiene que morir igual: si queda vivo se
  // queda con el puerto y la corrida siguiente le habla al servidor VIEJO, con la base
  // vieja, y falla con 401 sin motivo aparente.
  // Windows: llamar srv.kill() DOS VECES sobre el mismo handle revienta libuv con
  //   Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c, line 94
  // Pasaba porque el cierre explícito mata el server y, acto seguido, process.exit() dispara
  // este mismo handler, que lo vuelve a matar cuando el handle ya se está cerrando. En Linux
  // no se notaba; en Windows cortaba el `npm test` entero a mitad de la cadena, sin que
  // ningún test hubiera fallado. El guard hace que solo la primera llamada tenga efecto.
  let srvMuerto = false;
  const matarSrv = () => { if (srvMuerto) return; srvMuerto = true; try { srv.kill(); } catch {} };
  process.on('exit', matarSrv);
  // Matar al server NO es instantaneo: kill() manda la senal y el proceso hijo tarda en
  // morir. Si se llama process.exit() antes de que muera, Node se cae en Windows con
  //   Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src/win/async.c, line 94
  // porque el handle del hijo se esta cerrando cuando el proceso ya arranco a salir. No
  // falla ningun test: se muere Node y corta la cadena del `npm test` a la mitad. Esta
  // funcion espera al 'exit' del hijo (con tope de 2 s por si quedara colgado) para que el
  // handle este cerrado ANTES de salir.
  const esperarSrvMuerto = () => new Promise((res) => {
    if (srv.exitCode !== null || srv.signalCode !== null) return res();
    srv.once('exit', res);
    setTimeout(res, 2000);
  });
  const cerrar = async (c) => {
    matarSrv();
    await esperarSrvMuerto();
    // Ni siquiera acá se llama process.exit(): matar el proceso a mano es lo que venía
    // reventando en Windows. Se deja el código de salida y Node termina solo cuando no le
    // queda nada pendiente, que es cuando ya no hay ningún handle a medio cerrar.
    // El timer es la red de seguridad por si algo quedara vivo (sockets keep-alive de
    // fetch, por ejemplo): va con .unref(), así NO sostiene el proceso —si no hay nada
    // más, Node sale igual al instante— y solo actúa si a los 3 s todavía sigue en pie.
    process.exitCode = c;
    setTimeout(() => process.exit(c), 3000).unref();
  };

  // Antes habia un bucle de 40 intentos contra /api/health que seguia de largo pasara lo
  // que pasara: si el servidor tardaba mas de 12 segundos en arrancar —en Windows, con la
  // base creandose y el antivirus mirando, pasa— el test continuaba igual y reventaba mas
  // adelante con un ECONNREFUSED o un 'no such table' que no tenian nada que ver.
  // Ver scripts/_base-test.js.
  await esperarServidor(srv, BASE, () => logErr, () => logOut);

  const sqlite3 = require('sqlite3');
  const db = new sqlite3.Database(DB);
  const q = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, r) => (e ? rej(e) : res(r))));
  await abrirSesion(DB, TOKEN);
  const [cli] = await q('SELECT id FROM clientes ORDER BY id LIMIT 1');

  const marca = 'TAEX' + String(process.pid).slice(-5);
  const alta = async (extra) => {
    const r = await fetch(BASE + '/api/envios', { method: 'POST', headers: H(), body: JSON.stringify({
      cliente_id: cli.id, fecha: '2026-12-01', peso_real: 3, courier: 'UPS', tipo_paquete: 'm',
      largo: 30, ancho: 20, alto: 20, ...extra }) });
    return { status: r.status, json: await r.json() };
  };
  // Uruguay está en la lista de países sin Expedited de importación; Estados Unidos no.
  const impo = await alta({ numero_guia: marca + 'I', tipo_envio: 'importacion', pais_destino: 'Uruguay', servicio_ups: 'UPS_SAV' });
  const expo = await alta({ numero_guia: marca + 'E', tipo_envio: 'exportacion', pais_destino: 'Uruguay', servicio_ups: 'UPS_SAV' });
  check('alta de la importación de prueba', impo.status === 201, JSON.stringify(impo.json).slice(0, 160));
  check('alta de la exportación de prueba', expo.status === 201, JSON.stringify(expo.json).slice(0, 160));

  let chromium;
  try { ({ chromium } = require('playwright')); } catch { chromium = null; }
  if (!chromium) {
    console.log('  ⚠ playwright no está instalado — se saltea la parte de pantalla.');
  } else {
    const exe = process.env.CHROME_PATH;
    const browser = await chromium.launch(exe ? { executablePath: exe } : {});
    const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 } });
    await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
    const page = await ctx.newPage();
    const errores = [];
    page.on('pageerror', (e) => errores.push(e.message));
    await page.goto(BASE + '/pages/salidas.html', { waitUntil: 'networkidle' });

    const abrir = async (id) => {
      await page.click(`#salidas-body tr[data-envio-id="${id}"] td[data-col="fecha"]`);
      await page.waitForSelector('#saled-servicio-ups', { state: 'visible' });
    };
    const aviso = () => page.$eval('#saled-ups-exp-aviso', (e) => ({ visible: !e.classList.contains('hidden') && e.offsetParent !== null, texto: e.textContent }));
    const elegir = async (sel, valor) => page.selectOption(sel, valor);

    console.log('\n1. Importación desde un país sin Expedited\n');
    await abrir(impo.json.id);
    let a = await aviso();
    check('con Saver no hay cartel', !a.visible, a.texto);
    await elegir('#saled-servicio-ups', 'UPS_EXP');
    a = await aviso();
    check('al elegir Expedited aparece el cartel', a.visible, JSON.stringify(a));
    check('el cartel nombra el país y manda a Saver', /Uruguay/.test(a.texto) && /Saver/.test(a.texto), a.texto);
    await elegir('#saled-pais-destino', 'Estados Unidos');
    a = await aviso();
    check('con un país que sí tiene Expedited el cartel se va', !a.visible, a.texto);
    await elegir('#saled-pais-destino', 'Uruguay');
    a = await aviso();
    check('y vuelve al volver al país sin Expedited', a.visible, a.texto);
    await elegir('#saled-courier', 'DHL');
    a = await aviso();
    check('con DHL no hay cartel', !a.visible, a.texto);
    await elegir('#saled-courier', 'UPS');
    await elegir('#saled-servicio-ups', 'UPS_SAV');
    a = await aviso();
    check('al volver a Saver el cartel se va', !a.visible, a.texto);
    await page.keyboard.press('Escape');
    await page.evaluate(() => { const b = document.querySelector('#sal-modal-cancel, #sal-modal-close'); if (b) b.click(); });
    await esperar(300);

    console.log('\n2. Exportación al mismo país: Expedited existe\n');
    await abrir(expo.json.id);
    await elegir('#saled-servicio-ups', 'UPS_EXP');
    a = await aviso();
    check('en exportación no hay cartel aunque se elija Expedited', !a.visible, a.texto);
    check('la pantalla no tiró errores', errores.length === 0, errores.join(' | '));
    await browser.close();
  }

  // `db.close()` de sqlite3 NO es sincronico: encola el cierre en un hilo del pool y avisa
  // por un handle async de libuv. Si el proceso arranca a salir antes de que ese aviso
  // llegue, el hilo termina llamando uv_async_send sobre un handle que YA se esta cerrando
  // y en Windows eso revienta con:
  //   Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c, line 94
  // No falla ningun test: se muere Node y corta la cadena del `npm test` a la mitad. En
  // Linux la carrera casi siempre sale bien y por eso no se veia. Esperar el callback del
  // close es la sincronizacion que faltaba.
  await new Promise((res) => db.close(() => res()));
  console.log('\n' + '─'.repeat(60));
  console.log(`${ok} pasaron · ${fail} fallaron`);
  await cerrar(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
