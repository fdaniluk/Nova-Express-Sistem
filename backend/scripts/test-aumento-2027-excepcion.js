#!/usr/bin/env node
/**
 * test-aumento-2027-excepcion.js — un cliente sin aumento hasta una fecha
 * (scripts/aumento-2027-excepcion.js; Felipe 21/12/2026, por PIO ALVAREZ).
 *
 *   · con la excepción al 01/01/2027, el cliente paga lo mismo que antes en un envío del
 *     19/12, del 21/12 y del 31/12, en UPS y en DHL, por porcentaje y por kilo;
 *   · desde el 01/01/2027 paga la tarifa con aumento (UPS 7 %, DHL según zona);
 *   · otro cliente sin excepción sigue con su 7 % desde el 20/12;
 *   · --quitar lo devuelve a la regla de todos.
 *
 *   cd backend && node scripts/test-aumento-2027-excepcion.js
 */
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');

const PORT = process.env.PORT_TEST || 3966;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_aumento_2027_excepcion.db';
const TOKEN = 'token-test-aumento-2027-excepcion';

let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }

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
  const script = (nombre, ...a) => spawnSync('node', [path.join(__dirname, nombre), ...a], { env: { ...process.env, DB_PATH: DB }, encoding: 'utf8' });

  const P = (await J('POST', '/clientes', { nombre: 'PIO PRUEBA', tarifa_pct: 50, tipo_cobro: 'CC' })).body;
  await J('PUT', `/clientes/${P.id}/profit-matrix`, { servicio: 'UPS_EXP', tipo: 'export', zona: 2, profit_pct: 40 });
  await J('PUT', `/clientes/${P.id}/tarifa-kg`, { servicio: 'UPS_SAVER', tipo: 'export', zona: 2, peso_min: 0, peso_max: 5, precio_kg: 12 });
  await J('PUT', `/clientes/${P.id}/tarifa-kg`, { servicio: 'DHL', tipo: 'export', zona: 5, peso_min: 0, peso_max: 5, precio_kg: 15 });
  const O = (await J('POST', '/clientes', { nombre: 'OTRO CLIENTE', tarifa_pct: 50, tipo_cobro: 'CC' })).body;
  await J('POST', '/clientes', { nombre: 'PIO PRUEBA DOS', tarifa_pct: 30, tipo_cobro: 'CC' });

  // [servicio, sentido, país, kilos]
  const CASOS = [
    ['DHL', 'export', 'España', 10], ['DHL', 'export', 'Estados Unidos', 10], ['DHL', 'export', 'Brasil', 60], ['DHL', 'import', 'China', 8], ['DHL', 'export', 'China', 4],
    ['UPS_EXP', 'export', 'Estados Unidos', 10], ['UPS_EXP', 'export', 'España', 20], ['UPS_SAV', 'import', 'China', 8], ['UPS_SAV', 'export', 'Estados Unidos', 4],
  ];
  const venta = async (cli, [servicio, tipo, pais, kg], fecha) => (await J('POST', '/liquidaciones/cotizar', { cliente_id: cli.id, pais, tipo, fob: 0, fuelPct: 0, contenido: 'paquete', servicio, pesoFacturable: kg, fecha, bultos: [{ peso_real: kg, largo: 10, ancho: 10, alto: 10 }] })).body;
  const antes = []; for (const c of CASOS) antes.push(await venta(P, c, '2026-12-19'));
  const otroAntes = await venta(O, CASOS[0], '2026-12-19');
  check('fixture: todo cotiza antes de los aumentos', antes.every((r) => r.flete_venta > 0), JSON.stringify(antes.map((r) => r.flete_venta)));

  let r = script('aumento-ups-2027.js', '--aplicar', '--igual');
  check('se aplica el aumento de UPS', r.status === 0, (r.stdout + r.stderr).slice(-300));
  r = script('aumento-dhl-2027.js', '--aplicar', '--igual');
  check('se aplica el aumento de DHL', r.status === 0, (r.stdout + r.stderr).slice(-300));

  console.log('\n1. Poner la excepción\n');
  r = script('aumento-2027-excepcion.js', 'PIO PRUEBA', '2027-01-01');
  check('con un nombre que coincide con dos clientes no cambia nada y los lista', r.status === 1 && /coincide con 2 clientes/.test(r.stderr) && /PIO PRUEBA DOS/.test(r.stderr), (r.stdout + r.stderr).slice(-300));
  r = script('aumento-2027-excepcion.js', String(P.id), '2027-01-01');
  check('con el número de cliente la pone y lo dice', r.status === 0 && /PIO PRUEBA \(#\d+\): sin aumento/.test(r.stdout), (r.stdout + r.stderr).slice(-400));
  r = script('aumento-2027-excepcion.js');
  check('sin argumentos lista al cliente con excepción', r.status === 0 && /PIO PRUEBA/.test(r.stdout) && !/OTRO CLIENTE/.test(r.stdout), r.stdout.slice(-300));

  console.log('\n2. Hasta el 31/12 paga lo mismo que antes; desde el 01/01, con aumento\n');
  for (const f of ['2026-12-19', '2026-12-21', '2026-12-31']) {
    const mal = [];
    for (let i = 0; i < CASOS.length; i++) {
      const d = await venta(P, CASOS[i], f);
      const dif = (d.flete_venta / antes[i].flete_venta - 1) * 100;
      if (Math.abs(dif) > 0.02) mal.push(`${CASOS[i].join(' ')}: ${antes[i].flete_venta} → ${d.flete_venta} (${dif.toFixed(3)} %)`);
    }
    check(`envío del ${f.slice(8)}/${f.slice(5, 7)}: los ${CASOS.length} casos pagan lo mismo que antes del aumento`, mal.length === 0, mal.slice(0, 4).join(' | '));
  }
  {
    const mal = [];
    for (let i = 0; i < CASOS.length; i++) {
      const d = await venta(P, CASOS[i], '2027-01-01');
      const sube = (d.flete_venta / antes[i].flete_venta - 1) * 100;
      const [mn, mx] = CASOS[i][0] === 'DHL' ? [6.2, 8.1] : [6.9, 7.1];
      if (sube < mn || sube > mx) mal.push(`${CASOS[i].join(' ')}: +${sube.toFixed(2)} %`);
    }
    check('envío del 01/01: UPS sube 7 % y DHL entre 6,2 y 8,1 %', mal.length === 0, mal.join(' | '));
  }
  const kg21 = await venta(P, CASOS[8], '2026-12-21'); const kg01 = await venta(P, CASOS[8], '2027-01-01');
  check('el precio por kilo de UPS sigue en 12 el 21/12 y pasa a 12,84 el 01/01', kg21.precio_kg_aplicado === 12 && kg01.precio_kg_aplicado === 12.84, `${kg21.precio_kg_aplicado} / ${kg01.precio_kg_aplicado}`);
  const dk21 = await venta(P, CASOS[4], '2026-12-21'); const dk01 = await venta(P, CASOS[4], '2027-01-01');
  check('el precio por kilo de DHL sigue en 15 el 21/12 y pasa a 16,05 el 01/01', dk21.precio_kg_aplicado === 15 && dk01.precio_kg_aplicado === 16.05, `${dk21.precio_kg_aplicado} / ${dk01.precio_kg_aplicado}`);
  const otro21 = await venta(O, CASOS[0], '2026-12-21');
  check('otro cliente, sin excepción, paga 7 % más desde el 20/12', Math.abs((otro21.flete_venta / otroAntes.flete_venta - 1) * 100 - 7) < 0.02, `${otroAntes.flete_venta} → ${otro21.flete_venta}`);

  console.log('\n3. Sacar la excepción\n');
  r = script('aumento-2027-excepcion.js', String(P.id), '--quitar');
  check('--quitar la saca', r.status === 0 && /se sacó la excepción/.test(r.stdout), (r.stdout + r.stderr).slice(-300));
  const p21 = await venta(P, CASOS[0], '2026-12-21'); const p19 = await venta(P, CASOS[0], '2026-12-19');
  check('y el cliente vuelve a pagar 7 % más desde el 20/12 (y lo de antes el 19/12)', Math.abs((p21.flete_venta / antes[0].flete_venta - 1) * 100 - 7) < 0.02 && Math.abs(p19.flete_venta / antes[0].flete_venta - 1) < 0.0002, `${antes[0].flete_venta} → ${p21.flete_venta} / ${p19.flete_venta}`);

  matar();
  console.log('\n' + '─'.repeat(60));
  console.log(`${ok} pasaron · ${fail} fallaron`);
  setTimeout(() => process.exit(fail === 0 ? 0 : 1), 500);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
