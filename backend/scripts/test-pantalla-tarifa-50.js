#!/usr/bin/env node
/**
 * test-pantalla-tarifa-50.js — la tarifa DHL "MAS 50 KGS" de punta a punta (01/09/2026).
 *
 * El motor ya lo cuida `test-tarifa-50.js`. Lo que esta tanda cuida es el camino largo:
 * que la elección se CONGELE en el envío (columna `tarifa_50`), que viaje hasta Salidas,
 * que se recalcule cuando cambia el peso, y que las pantallas lo muestren donde va —
 * en la tira interna del cotizador y en la grilla, NUNCA en la tarjeta que se le manda
 * al cliente por imagen.
 *
 * Por qué se congela y no se recalcula al mostrar: lo cargado antes del 01/09 salió por
 * la cuenta de siempre. Si la grilla dedujera el chip del peso, marcaría envíos viejos
 * como despachados por una cuenta que en su momento no se usó.
 *
 *   cd backend && node scripts/test-pantalla-tarifa-50.js
 */

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');

const PORT = process.env.PORT_TEST || 3943;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_tarifa_50.db';
const TOKEN = 'token-test-tarifa50';
const RAIZ = path.join(__dirname, '..', '..');

let ok = 0, fail = 0;
function check(nombre, cond, detalle = '') {
  if (cond) { ok++; console.log(`  ✓ ${nombre}`); }
  else { fail++; console.log(`  ✗ ${nombre}${detalle ? '  → ' + detalle : ''}`); }
}
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

async function main() {
  prepararDb(DB);
  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logOut = '', logErr = '';
  srv.stdout.on('data', (d) => { logOut += d; });
  srv.stderr.on('data', (d) => { logErr += d; process.stderr.write('[server] ' + d); });
  let muerto = false;
  const matar = () => { if (muerto) return; muerto = true; try { srv.kill(); } catch {} };
  process.on('exit', matar);

  // Espera la línea de "listo" que imprime NUESTRO servidor (no un /api/health que puede
  // contestar otro node vivo en el puerto), hasta 60 s: en Windows el primer arranque de
  // node del día tarda y con 12 s el test reventaba con un ECONNREFUSED que parecía del
  // cortafuegos. Ver scripts/_base-test.js.
  await esperarServidor(srv, BASE, () => logErr, () => logOut);
  await abrirSesion(DB, TOKEN);
  const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };
  const hoy = new Date().toISOString().slice(0, 10);

  const sqlite3 = require('sqlite3');
  const db = new sqlite3.Database(DB);
  const get = (q, p = []) => new Promise((res, rej) => db.get(q, p, (e, r) => (e ? rej(e) : res(r))));

  const cli = await (await fetch(BASE + '/api/clientes', {
    method: 'POST', headers: H,
    body: JSON.stringify({ nombre: 'TARIFA 50', tarifa_pct: 100, tipo_cobro: 'CC' }),
  })).json();

  let guiaSeq = 1;
  const alta = async (extra = {}) => (await (await fetch(BASE + '/api/envios', {
    method: 'POST', headers: H,
    body: JSON.stringify({
      cliente_id: cli.id, fecha: hoy, courier: 'DHL', tipo_envio: 'exportacion',
      numero_guia: String(1000000000 + (guiaSeq++)),
      pais_destino: 'España', peso_real: 60, largo: 50, ancho: 40, alto: 30,
      fob: 0, total_cobrado: 1200, ...extra,
    }),
  })).json());

  console.log('\n1. La elección se congela en el envío\n');
  const grande = await alta();
  const fGrande = await get('SELECT tarifa_50, flete, extras_json FROM envios WHERE id = ?', [grande.id]);
  check('60 kg a España queda marcado como tarifa +50', fGrande.tarifa_50 === 1, String(fGrande.tarifa_50));
  check('con el flete del tarifario +50 (396,00)', Math.abs(fGrande.flete - 396) < 0.02, String(fGrande.flete));
  check('y sin GoGreen en el costo congelado',
    !/gogreen/i.test(fGrande.extras_json || ''), String(fGrande.extras_json));

  const chico = await alta({ peso_real: 40, total_cobrado: 800 });
  const fChico = await get('SELECT tarifa_50, extras_json, gogreen_venta, peso_facturable FROM envios WHERE id = ?', [chico.id]);
  check('40 kg NO va por la +50', fChico.tarifa_50 === 0, String(fChico.tarifa_50));
  // 15/12/2026: DHL ya no le cobra el GoGreen a Nova. No está en el costo congelado, pero al
  // cliente se le sigue cobrando hasta 50 kg: queda en gogreen_venta.
  check('y el cliente sigue pagando GoGreen (gogreen_venta = 0,98 × kg), sin que esté en el costo',
    !/gogreen/i.test(fChico.extras_json || '') && Math.abs(fChico.gogreen_venta - Math.round(fChico.peso_facturable * 98) / 100) < 0.011,
    `${fChico.gogreen_venta} · ${fChico.extras_json}`);

  const impo = await alta({ tipo_envio: 'importacion', pais_destino: 'China' });
  const fImpo = await get('SELECT tarifa_50 FROM envios WHERE id = ?', [impo.id]);
  check('una importación de 60 kg no se marca (esa tarifa es otra)', fImpo.tarifa_50 === 0, String(fImpo.tarifa_50));

  console.log('\n2. Se recalcula cuando cambia el peso\n');
  // Se edita por PUT /api/envios/:id, que es el que RECOTIZA. El PATCH de Salidas guarda
  // números a mano (la oficina corrige un flete) y a propósito no recalcula nada.
  await fetch(`${BASE}/api/envios/${chico.id}`, {
    method: 'PUT', headers: H, body: JSON.stringify({ peso_real: 70 }),
  });
  const subio = await get('SELECT tarifa_50, extras_json FROM envios WHERE id = ?', [chico.id]);
  check('de 40 a 70 kg pasa a tarifa +50', subio.tarifa_50 === 1, String(subio.tarifa_50));
  check('y el GoGreen desaparece del costo', !/gogreen/i.test(subio.extras_json || ''), String(subio.extras_json));
  const subioGG = await get('SELECT gogreen_venta FROM envios WHERE id = ?', [chico.id]);
  check('y de la venta (arriba de 50 kg no se cobra)', Number(subioGG.gogreen_venta) === 0, String(subioGG.gogreen_venta));

  await fetch(`${BASE}/api/envios/${grande.id}`, {
    method: 'PUT', headers: H, body: JSON.stringify({ peso_real: 20 }),
  });
  const bajo = await get('SELECT tarifa_50, extras_json, gogreen_venta, peso_facturable FROM envios WHERE id = ?', [grande.id]);
  check('bajar de 60 a 20 kg lo saca de la +50', bajo.tarifa_50 === 0, String(bajo.tarifa_50));
  check('y le devuelve el GoGreen al cliente (gogreen_venta), no al costo',
    !/gogreen/i.test(bajo.extras_json || '') && Math.abs(bajo.gogreen_venta - Math.round(bajo.peso_facturable * 98) / 100) < 0.011,
    `${bajo.gogreen_venta} · ${bajo.extras_json}`);

  console.log('\n3. El Recalcular del modal de Salidas\n');
  // El agujero que esto cuida: el modal de Salidas recalcula el COSTO por su propia ruta
  // (POST /salidas/:id/recalcular) y lo guarda con el PATCH, que NO recotiza. Si la marca
  // de tarifa +50 no viaja por ahí, subir un envío de 40 a 70 kg le deja el costo de la
  // cuenta nueva y el chip de la vieja: la guía se emite contra la cuenta equivocada.
  const chico2 = await alta({ peso_real: 40, total_cobrado: 800 });
  const rec70 = await (await fetch(`${BASE}/api/salidas/${chico2.id}/recalcular`, {
    method: 'POST', headers: H, body: JSON.stringify({ peso_real: 70, largo: 50, ancho: 40, alto: 30 }),
  })).json();
  check('recalcular a 70 kg devuelve tarifa_50 = 1', rec70.tarifa_50 === 1, JSON.stringify(rec70.tarifa_50));
  check('con el flete de la +50', Math.abs(rec70.flete - 70 * 6.6) < 0.02, String(rec70.flete));

  await fetch(`${BASE}/api/salidas/${chico2.id}`, {
    method: 'PATCH', headers: H,
    body: JSON.stringify({
      peso_real: 70, peso_facturable: rec70.peso_facturable, flete: rec70.flete,
      seguro: rec70.seguro, fuel: rec70.fuel, adicionales: rec70.adicionales,
      extras_json: rec70.extras, tarifa_50: rec70.tarifa_50,
    }),
  });
  const tras = await get('SELECT tarifa_50, flete FROM envios WHERE id = ?', [chico2.id]);
  check('y el PATCH lo persiste', tras.tarifa_50 === 1, String(tras.tarifa_50));
  check('junto con el flete nuevo', Math.abs(tras.flete - 70 * 6.6) < 0.02, String(tras.flete));

  const rec20 = await (await fetch(`${BASE}/api/salidas/${chico2.id}/recalcular`, {
    method: 'POST', headers: H, body: JSON.stringify({ peso_real: 20, largo: 50, ancho: 40, alto: 30 }),
  })).json();
  check('bajar a 20 kg devuelve tarifa_50 = 0', rec20.tarifa_50 === 0, String(rec20.tarifa_50));
  await fetch(`${BASE}/api/salidas/${chico2.id}`, {
    method: 'PATCH', headers: H,
    body: JSON.stringify({ peso_real: 20, flete: rec20.flete, adicionales: rec20.adicionales, tarifa_50: rec20.tarifa_50 }),
  });
  const vuelta = await get('SELECT tarifa_50 FROM envios WHERE id = ?', [chico2.id]);
  check('y vuelve a 0', vuelta.tarifa_50 === 0, String(vuelta.tarifa_50));

  const basura = await fetch(`${BASE}/api/salidas/${chico2.id}`, {
    method: 'PATCH', headers: H, body: JSON.stringify({ tarifa_50: 'si', observaciones: 'x' }),
  });
  const trasBasura = await get('SELECT tarifa_50, observaciones FROM envios WHERE id = ?', [chico2.id]);
  check('un tarifa_50 basura se descarta sin romper el guardado',
    basura.status === 200 && trasBasura.tarifa_50 === 0 && trasBasura.observaciones === 'x',
    `${basura.status} / ${trasBasura.tarifa_50}`);

  console.log('\n4. Llega a Salidas\n');
  const salidas = await (await fetch(`${BASE}/api/salidas?desde=${hoy}&hasta=${hoy}`, { headers: H })).json();
  const filas = Array.isArray(salidas) ? salidas : (salidas.envios || salidas.data || []);
  const fila70 = filas.find((f) => f.id === chico.id);
  const fila20 = filas.find((f) => f.id === grande.id);
  check('la API de Salidas devuelve tarifa_50', fila70 && fila70.tarifa_50 !== undefined, JSON.stringify(fila70 && Object.keys(fila70).slice(0, 5)));
  check('en 1 para el de 70 kg', fila70 && fila70.tarifa_50 === 1, String(fila70 && fila70.tarifa_50));
  check('y en 0 para el de 20 kg', fila20 && fila20.tarifa_50 === 0, String(fila20 && fila20.tarifa_50));

  console.log('\n5. El cotizador del alta de envío lo avisa\n');
  const cot = await (await fetch(`${BASE}/api/liquidaciones/cotizar`, {
    method: 'POST', headers: H,
    body: JSON.stringify({
      servicio: 'DHL', tipo: 'export', pais: 'España', pesoFacturable: 60,
      fob: 0, fuelPct: 39.5, profitPct: 100, cliente_id: cli.id,
      bultos: [{ peso_real: 60, largo: 50, ancho: 40, alto: 30 }],
    }),
  })).json();
  check('la cotización de 60 kg trae tarifa50 = true', cot.tarifa50 === true, JSON.stringify(cot.tarifa50));
  check('y el texto del aviso', /otra cuenta/i.test(cot.avisoTarifa50 || ''), String(cot.avisoTarifa50));

  const cotChico = await (await fetch(`${BASE}/api/liquidaciones/cotizar`, {
    method: 'POST', headers: H,
    body: JSON.stringify({
      servicio: 'DHL', tipo: 'export', pais: 'España', pesoFacturable: 20,
      fob: 0, fuelPct: 39.5, profitPct: 100, cliente_id: cli.id,
      bultos: [{ peso_real: 20, largo: 50, ancho: 40, alto: 30 }],
    }),
  })).json();
  check('la de 20 kg no avisa nada', !cotChico.tarifa50 && !cotChico.avisoTarifa50,
    `${cotChico.tarifa50} / ${cotChico.avisoTarifa50}`);

  console.log('\n6. Dónde se muestra (y dónde NO)\n');
  const salidasJs = leer('frontend/js/modules/salidas.js');
  check('Salidas dibuja el chip +50 en la fila', /tarifa50Chip\(e\)/.test(salidasJs));
  // Desde el 07/09 la marca solo se dibuja en DHL (la +50 es de DHL y de nadie más).
  check('leyéndolo de la columna congelada, no del peso (y solo en DHL)',
    /if \(!e\.tarifa_50 \|\| e\.courier !== 'DHL'\) return ''/.test(salidasJs));
  const mainCss = leer('frontend/css/main.css');
  check('el chip tiene estilo', /\.chip-tarifa50/.test(mainCss));
  check('y el cartel también', /\.aviso-tarifa50/.test(mainCss));

  const cotHtml = leer('frontend/pages/cotizador.html');
  check('el cotizador manda el aviso a la TIRA INTERNA',
    /if\(lineaInterna\|\|tarifa50Texto\)profitPorServicio\.push/.test(cotHtml));
  check('y el texto del aviso aparece una sola vez (no se filtra a la tarjeta)',
    (cotHtml.match(/la guia se emite por la OTRA cuenta/g) || []).length === 1,
    String((cotHtml.match(/la guia se emite por la OTRA cuenta/g) || []).length));
  check('la tarjeta del cliente no nombra la cuenta',
    !/tarifa50/i.test(cotHtml.split('const extrasHtml=')[1].split('const tira=')[0] || ''));

  const enviosJs = leer('frontend/js/modules/envios.js');
  check('el panel de Cargar envío muestra el cartel', /res\.tarifa50/.test(enviosJs) && /aviso-tarifa50/.test(enviosJs));
  check('el modal de Salidas tiene su cartel', /saled-tarifa50-aviso/.test(salidasJs));
  check('que se pinta al abrir con la marca congelada del envío (solo en DHL)',
    /editTarifa50 = \(envio\.tarifa_50 && envio\.courier === 'DHL'\) \? 1 : 0/.test(salidasJs));
  check('y que el Recalcular actualiza', /editTarifa50 = r\.tarifa_50 \? 1 : 0/.test(salidasJs));
  check('el guardado lo manda solo si vino de un Recalcular',
    /if \(editTarifa50Dirty\) payload\.tarifa_50 = editTarifa50/.test(salidasJs));
  check('el panel de Calcular venta también avisa', /aviso50/.test(salidasJs) && /r\.tarifa50/.test(salidasJs));
  check('el cartel se esconde de verdad (.hidden le gana al display:flex)',
    /\.aviso-tarifa50\.hidden/.test(mainCss));

  // La nota del tarifario que se le manda al cliente: prometía el GoGreen en TODAS las
  // exportaciones, y arriba de 50 kg ya no se cobra. Es una nota que lee el cliente.
  const tarifarioJs = leer('frontend/js/modules/tarifario.js');
  check('la nota del tarifario ya no promete GoGreen en todo el rango',
    /en env[ií]os de hasta 50 kg/.test(tarifarioJs), 'no encontré la nota nueva');
  check('y solo lo aclara cuando el tarifario pasa de 50 kg',
    /Number\(data\.rango\.hasta\) > 50/.test(tarifarioJs));

  console.log('\n' + '─'.repeat(60));
  console.log(`${ok} pasaron · ${fail} fallaron`);
  matar();
  await esperar(300);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
