#!/usr/bin/env node
/**
 * test-aumento-ups-2027.js — el 7 % de UPS a los clientes (scripts/aumento-ups-2027.js).
 *
 * La prueba que importa: para cada cliente, el FLETE DE VENTA cotizado el 20/12/2026 con el
 * aumento aplicado es exactamente 7 % más que el cotizado el 19/12/2026 sin aplicar. Tanto
 * si el precio sale del % general, de una celda, de una fila pisada por el general o de un
 * precio por kilo. DHL no se mueve. Un cliente a costo queda a costo.
 *
 *   cd backend && node scripts/test-aumento-ups-2027.js
 */
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');

const PORT = process.env.PORT_TEST || 3963;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_aumento_ups_2027.db';
const TOKEN = 'token-test-aumento-ups-2027';

let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  prepararDb(DB, { desdeProduccion: false });
  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let lo = '', le = ''; srv.stdout.on('data', (d) => { lo += d; }); srv.stderr.on('data', (d) => { le += d; });
  const matar = () => { try { srv.kill(); } catch {} };
  process.on('exit', matar);
  await esperarServidor(srv, BASE, () => le, () => lo);
  await abrirSesion(DB, TOKEN);
  const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };
  const J = (m, u, b) => fetch(BASE + '/api' + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const script = (...a) => spawnSync('node', [path.join(__dirname, 'aumento-ups-2027.js'), ...a], { env: { ...process.env, DB_PATH: DB }, encoding: 'utf8' });

  // A: solo % general. B: general + celdas + precio por kilo. C: a costo. D: fila de tabla
  // pisada por un % general cargado después. E: fila de tabla que manda sobre el general.
  const A = (await J('POST', '/clientes', { nombre: 'SOLO GENERAL', tarifa_pct: 50, tipo_cobro: 'CC' })).body;
  const B = (await J('POST', '/clientes', { nombre: 'CON MATRIZ', tarifa_pct: 50, tipo_cobro: 'CC' })).body;
  await J('PUT', `/clientes/${B.id}/profit-matrix`, { servicio: 'UPS_EXP', tipo: 'export', peso_min: 20, peso_max: 25, profit_pct: 40 });
  await J('PUT', `/clientes/${B.id}/profit-matrix`, { servicio: 'UPS_EXP', tipo: 'import', zona: 3, profit_pct: 30 });
  await J('PUT', `/clientes/${B.id}/profit-matrix`, { servicio: 'DHL', tipo: 'export', profit_pct: 60 });
  await J('PUT', `/clientes/${B.id}/tarifa-kg`, { servicio: 'UPS_SAVER', tipo: 'export', peso_min: 0, peso_max: 5, precio_kg: 12 });
  const C = (await J('POST', '/clientes', { nombre: 'A COSTO', tarifa_pct: 0, tipo_cobro: 'D' })).body;
  const D = (await J('POST', '/clientes', { nombre: 'GENERAL PISA TABLA', tarifa_pct: 20, tipo_cobro: 'CC' })).body;
  await J('PUT', `/clientes/${D.id}/profit-matrix`, { servicio: 'UPS_EXP', tipo: 'export', profit_pct: 30 });
  await esperar(30);
  await J('PUT', `/clientes/${D.id}`, { nombre: 'GENERAL PISA TABLA', tarifa_pct: 60, tipo_cobro: 'CC' });
  const E = (await J('POST', '/clientes', { nombre: 'TABLA MANDA', tarifa_pct: 20, tipo_cobro: 'CC' })).body;
  await esperar(30);
  await J('PUT', `/clientes/${E.id}/profit-matrix`, { servicio: 'UPS_SAVER', tipo: 'import', profit_pct: 35 });

  // Se mide flete_venta: lo que paga el cliente por el FLETE. El 7 % es sobre el flete (y el
  // fuel, que lo sigue); surge, procesamiento y demás recargos del courier no suben.
  const CASOS = [
    ['A', A, 'UPS_EXP', 'export', 'Estados Unidos', 10], ['A', A, 'UPS_SAV', 'export', 'España', 10], ['A', A, 'UPS_SAV', 'import', 'China', 8], ['A', A, 'UPS_EXP', 'export', 'Brasil', 31.5],
    ['B', B, 'UPS_EXP', 'export', 'Estados Unidos', 22], ['B', B, 'UPS_EXP', 'export', 'Estados Unidos', 10], ['B', B, 'UPS_EXP', 'import', 'China', 12], ['B', B, 'UPS_SAV', 'export', 'Estados Unidos', 4], ['B', B, 'UPS_SAV', 'import', 'Alemania', 6],
    ['D', D, 'UPS_EXP', 'export', 'Estados Unidos', 10], ['D', D, 'UPS_SAV', 'export', 'Italia', 15],
    ['E', E, 'UPS_SAV', 'import', 'China', 9], ['E', E, 'UPS_EXP', 'export', 'Chile', 3],
  ];
  const DHL = [['A', A, 10], ['B', B, 10]];
  const venta = async (cli, servicio, tipo, pais, kg, fecha) => {
    const r = (await J('POST', '/liquidaciones/cotizar', { cliente_id: cli.id, pais, tipo, fob: 0, fuelPct: 0, contenido: 'paquete', servicio, pesoFacturable: kg, fecha, bultos: [{ peso_real: kg, largo: 10, ancho: 10, alto: 10 }] })).body;
    return r;
  };
  const antes = [];
  for (const [, cli, s, t, p, kg] of CASOS) antes.push(await venta(cli, s, t, p, kg, '2026-12-19'));
  const dhlAntes = [];
  for (const [, cli, kg] of DHL) dhlAntes.push(await venta(cli, 'DHL', 'export', 'Estados Unidos', kg, '2026-12-19'));
  const costoAntes = await venta(C, 'UPS_EXP', 'export', 'Estados Unidos', 10, '2026-12-19');
  check('fixture: las cotizaciones de antes dan precio', antes.every((r) => r.precioFinal > 0) && dhlAntes.every((r) => r.precioFinal > 0), JSON.stringify(antes.map((r) => r.precioFinal)));
  check('fixture: D cotiza con el % general (60), que pisa su fila de tabla (30)', antes[9].profit_aplicado === 60, String(antes[9].profit_aplicado));
  check('fixture: E cotiza Saver impo con su fila de tabla (35) y Expedited expo con el general (20)', antes[11].profit_aplicado === 35 && antes[12].profit_aplicado === 20, `${antes[11].profit_aplicado} / ${antes[12].profit_aplicado}`);
  check('fixture: B 4 kg Saver expo va por kilo (12)', antes[7].precio_kg_aplicado === 12, String(antes[7].precio_kg_aplicado));

  console.log('\n1. Vista previa: no escribe\n');
  let r = script();
  check('corre y dice VISTA PREVIA', r.status === 0 && /VISTA PREVIA/.test(r.stdout), (r.stdout + r.stderr).slice(-300));
  check('nombra a los clientes con cambios y avisa del que está a costo', /SOLO GENERAL/.test(r.stdout) && /CON MATRIZ/.test(r.stdout) && /A COSTO.*a costo/.test(r.stdout), r.stdout.slice(0, 600));
  const sinTocar = await venta(A, 'UPS_EXP', 'export', 'Estados Unidos', 10, '2026-12-19');
  check('después de la vista previa todo cotiza igual', sinTocar.precioFinal === antes[0].precioFinal);
  r = script('--aplicar');
  check('--aplicar antes del 20/12 se niega (hoy la tarifa nueva no rige)', new Date() >= new Date('2026-12-20T00:00:00') ? true : (r.status === 1 && /No se aplicó nada/.test(r.stderr)), r.stderr.slice(0, 200));

  console.log('\n2. Aplicado: cada cliente paga 7 % más de flete desde el 20/12\n');
  r = script('--aplicar', '--igual', '--csv', '/tmp/test_aumento_ups_2027.csv');
  check('aplica sin errores', r.status === 0 && /APLICADO/.test(r.stdout), (r.stdout + r.stderr).slice(-400));
  for (let i = 0; i < CASOS.length; i++) {
    const [nom, cli, s, t, p, kg] = CASOS[i];
    const d = await venta(cli, s, t, p, kg, '2026-12-20');
    const suba = (d.flete_venta / antes[i].flete_venta - 1) * 100;
    check(`${nom} · ${s} ${t} ${p} ${kg} kg: flete de venta ${antes[i].flete_venta} → ${d.flete_venta} (+${suba.toFixed(3)} %)`, Math.abs(suba - 7) <= 0.04, `ganancia ${antes[i].profit_aplicado ?? '-'} → ${d.profit_aplicado ?? '-'} · por kilo ${antes[i].precio_kg_aplicado ?? '-'} → ${d.precio_kg_aplicado ?? '-'}`);
  }
  for (let i = 0; i < DHL.length; i++) {
    const [nom, cli, kg] = DHL[i];
    const d = await venta(cli, 'DHL', 'export', 'Estados Unidos', kg, '2026-12-19');
    check(`${nom} · DHL no se movió`, d.precioFinal === dhlAntes[i].precioFinal && d.profit_aplicado === dhlAntes[i].profit_aplicado, `${dhlAntes[i].precioFinal} → ${d.precioFinal}`);
  }
  const cA = (await J('GET', `/clientes/${A.id}`)).body;
  check('el % general de A sigue en 50 (rige para DHL)', cA.tarifa_pct === 50, String(cA.tarifa_pct));
  const costoDesp = await venta(C, 'UPS_EXP', 'export', 'Estados Unidos', 10, '2026-12-19');
  check('el cliente a costo sigue a costo (ganancia 0)', costoDesp.profit_aplicado === costoAntes.profit_aplicado && costoDesp.precioFinal === costoAntes.precioFinal, `${costoAntes.profit_aplicado} → ${costoDesp.profit_aplicado}`);
  const gA = await venta(A, 'UPS_EXP', 'export', 'Estados Unidos', 10, '2026-12-20');
  const gI = await venta(A, 'UPS_SAV', 'import', 'China', 8, '2026-12-20');
  check('A: 50 % pasa a 51,42 % en expo y 52,86 % en impo', gA.profit_aplicado === 51.42 && gI.profit_aplicado === 52.86, `${gA.profit_aplicado} / ${gI.profit_aplicado}`);
  const kB = await venta(B, 'UPS_SAV', 'export', 'Estados Unidos', 4, '2026-12-20');
  check('B: el precio por kilo pasa de 12 a 12,84', kB.precio_kg_aplicado === 12.84, String(kB.precio_kg_aplicado));

  console.log('\n2b. Un envío con fecha anterior al 20/12 sigue con el precio de antes\n');
  {
    const mal = [];
    for (let i = 0; i < CASOS.length; i++) {
      const [nom, cli, s, t, p, kg] = CASOS[i];
      const d = await venta(cli, s, t, p, kg, '2026-12-18');
      const a = antes[i];
      const ref = a.flete_venta || a.precioFinal; const val = d.flete_venta || d.precioFinal;
      if (Math.abs(val / ref - 1) > 0.0001) mal.push(`${nom} ${s} ${t} ${p} ${kg}: ${ref} → ${val}`);
    }
    check('todos los casos con fecha 18/12 pagan lo mismo que antes del aumento (ganancia y precio por kilo de antes)', mal.length === 0, mal.slice(0, 4).join(' | '));
  }

  console.log('\n3. Queda registrado, no se repite y se puede deshacer\n');
  const hist = (await J('GET', `/clientes/${A.id}/tarifa-aumento`)).body;
  const lista = Array.isArray(hist) ? hist : (hist.aumentos || hist.historial || []);
  check('A tiene el aumento en su historial (7 %, aumento-ups-2027)', lista.length === 1 && lista[0].pct === 7 && lista[0].usuario === 'aumento-ups-2027', JSON.stringify(hist).slice(0, 200));
  r = script('--aplicar', '--igual');
  check('correrlo de nuevo no vuelve a tocar a nadie', r.status === 0 && /aplicados ahora: 0/.test(r.stdout) && /ya aplicado/.test(r.stdout), (r.stdout + r.stderr).slice(-500));
  const otraVez = await venta(A, 'UPS_EXP', 'export', 'Estados Unidos', 10, '2026-12-20');
  check('y el precio de A no cambió', otraVez.precioFinal === gA.precioFinal, `${gA.precioFinal} → ${otraVez.precioFinal}`);
  if (lista.length) {
    const rev = await J('POST', `/clientes/${B.id}/tarifa-aumento/${((await J('GET', `/clientes/${B.id}/tarifa-aumento`)).body.aumentos || (await J('GET', `/clientes/${B.id}/tarifa-aumento`)).body)[0].id}/revertir`, {});
    check('Deshacer desde la ficha de B responde bien', rev.status === 200, JSON.stringify(rev.body).slice(0, 200));
    let vuelve = true; const det = [];
    for (let i = 0; i < CASOS.length; i++) {
      const [nom, cli, s, t, p, kg] = CASOS[i]; if (nom !== 'B') continue;
      const d = await venta(cli, s, t, p, kg, '2026-12-19');
      if (Math.abs(d.precioFinal - antes[i].precioFinal) > 0.011) { vuelve = false; det.push(`${s} ${t} ${kg}: ${antes[i].precioFinal} → ${d.precioFinal}`); }
    }
    check('y B vuelve a cotizar como antes del aumento', vuelve, det.join(' | '));
  }

  matar();
  console.log('\n' + '─'.repeat(60));
  console.log(`${ok} pasaron · ${fail} fallaron`);
  setTimeout(() => process.exit(fail === 0 ? 0 : 1), 500);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
