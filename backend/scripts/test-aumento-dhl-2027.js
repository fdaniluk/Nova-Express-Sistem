#!/usr/bin/env node
/**
 * test-aumento-dhl-2027.js — el 7 % de DHL a los clientes (scripts/aumento-dhl-2027.js).
 *
 * DHL no sube parejo, así que el ajuste es por zona, y distinto hasta 50 kg y arriba de 50.
 * Lo que se prueba:
 *   · la ganancia de cada cliente queda en (1 + p) × factor de su zona, salga el precio del
 *     % general, de una fila de tabla, de zona, de tramo, de una celda o de una fila pisada;
 *   · en promedio de pesos, el flete de venta de cada zona ajustada sube 7,00 %;
 *   · donde DHL sube 7 % o más (EE. UU., más de 50 kg a Europa) la ganancia no se mueve;
 *   · precio por kilo × 1,07; UPS no se mueve; un cliente a costo queda a costo;
 *   · queda registrado, no se repite y "Deshacer" devuelve el precio de antes.
 *
 *   cd backend && node scripts/test-aumento-dhl-2027.js
 */
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const svc = require('../src/services/aumento-dhl-2027.service');
const core = require('../../shared/cotizador/cotizador-core.js');

const PORT = process.env.PORT_TEST || 3964;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_aumento_dhl_2027.db';
const TOKEN = 'token-test-aumento-dhl-2027';

let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const F = (tipo, zona, rango) => svc.factorGanancia(tipo, zona, rango);

(async () => {
  console.log('\n0. Los factores salen del motor\n');
  check('Europa hasta 50 kg: DHL sube 5,62 % y 50 % pasa a 51,96 %', svc.subaDhl('export', 4, 'bajo') === 5.62 && svc.nuevoPct(50, F('export', 4, 'bajo')) === 51.96, `${svc.subaDhl('export', 4, 'bajo')} / ${svc.nuevoPct(50, F('export', 4, 'bajo'))}`);
  check('EE. UU. hasta 50 kg: DHL sube 7,53 % y la ganancia no se baja', svc.subaDhl('export', 3, 'bajo') === 7.53 && F('export', 3, 'bajo') === 1);
  check('Europa más de 50 kg (cuenta +50): sube 6,97 % y la ganancia queda igual', svc.subaDhl('export', 4, 'alto') === 6.97 && F('export', 4, 'alto') === 1);
  check('Brasil más de 50 kg (cuenta de siempre): sube 6,31 % y 50 % pasa a 50,97 %', svc.subaDhl('export', 1, 'alto') === 6.31 && svc.nuevoPct(50, F('export', 1, 'alto')) === 50.97, String(svc.nuevoPct(50, F('export', 1, 'alto'))));
  check('ningún factor baja la ganancia', svc.tablaFactores().every((f) => f.factor >= 1));
  // En promedio de pesos, el flete de venta de cada zona ajustada sube 7,00 %.
  {
    const flete = (tipo, zona, pf, fecha) => core.cotizarServicio('DHL', { pais: null, zonaOverride: zona, tipo, pf, fob: 0, fuelPct: 0, profitPct: 0, paraCosto: true, contenido: 'paquete', bultosProc: [{ dims: [10, 10, 10], pr: pf, pf }], fecha }).fleteBase;
    const pesos = { bajo: [], alto: [] };
    for (let p = 0.5; p <= 30; p += 0.5) pesos.bajo.push(p); for (let p = 31; p <= 50; p++) pesos.bajo.push(p); for (let p = 51; p <= 300; p++) pesos.alto.push(p);
    let mal = []; let fuera = [];
    for (const f of svc.tablaFactores()) {
      const fac = F(f.tipo, f.zona, f.rango);
      let s = 0;
      for (const w of pesos[f.rango]) {
        const sube = (flete(f.tipo, f.zona, w, '2027-01-01') / flete(f.tipo, f.zona, w, '2026-12-31')) * fac - 1;
        s += sube;
        if (sube < 0.062 || sube > 0.081) fuera.push(`${f.tipo} z${f.zona} ${w} kg ${(sube * 100).toFixed(2)}`);
      }
      const prom = (s / pesos[f.rango].length) * 100;
      if (fac !== 1 && Math.abs(prom - 7) > 0.011) mal.push(`${f.tipo} ${f.rango} z${f.zona}: ${prom.toFixed(3)}`);
      if (fac === 1 && (prom < 6.95 || prom > 7.6)) mal.push(`${f.tipo} ${f.rango} z${f.zona} sin ajuste: ${prom.toFixed(3)}`);
    }
    check('zona ajustada: el flete de venta sube 7,00 % en promedio; sin ajuste, entre 6,95 y 7,6 %', mal.length === 0, mal.join(' | '));
    check('ningún peso de ninguna zona queda fuera de 6,2 a 8,1 % para el cliente', fuera.length === 0, fuera.slice(0, 6).join(' | '));
  }

  console.log('\n0b. Las reglas de "qué fila manda" se respetan (sin base)\n');
  {
    const tramos = [{ min: 0, max: 5 }, { min: 5, max: 50 }, { min: 50, max: null }];
    const gen = { valor: 50, desde: null };
    // Solo % general: 6 zonas; con factor ≠ 1 nace la fila de zona, y la celda de +50 donde difiere.
    let p = svc.planTipo({ tipo: 'export', filasDb: [], general: gen, tramos });
    const z4 = p.nuevas.filter((f) => f.zona === 4);
    check('solo general: Europa queda con fila de zona 51,96 y celda de más de 50 kg en 50', z4.length === 2 && z4.some((f) => f.peso_min == null && f.despues === 51.96) && z4.some((f) => f.peso_min === 50 && f.despues === 50), JSON.stringify(z4));
    check('solo general: EE. UU. y Australia no generan ninguna fila', !p.nuevas.some((f) => f.zona === 3 || f.zona === 6), JSON.stringify(p.nuevas.filter((f) => f.zona === 3 || f.zona === 6)));
    // Fila de tramo (todas las zonas) más nueva que el general: se abre en celdas por zona.
    p = svc.planTipo({ tipo: 'export', filasDb: [{ id: 1, zona: null, peso_min: 5, peso_max: 50, profit_pct: 40, vigente_desde: '2026-11-01T00:00:00.000Z' }], general: { valor: 50, desde: '2026-10-01T00:00:00.000Z' }, tramos });
    const c4 = p.nuevas.find((f) => f.zona === 4 && f.peso_min === 5);
    check('fila de tramo: Europa 5 a 50 kg queda en celda con 41,83 y la fecha de la fila', c4 && c4.despues === svc.nuevoPct(40, F('export', 4, 'bajo')) && c4.vigente_desde === '2026-11-01T00:00:00.000Z' && c4.antes === 40, JSON.stringify(c4));
    check('fila de tramo: la fila original no se toca', !p.cambian.some((f) => f.id === 1));
    // Celda vieja pisada por un general más nuevo: la celda pasa a valer el general ajustado.
    p = svc.planTipo({ tipo: 'export', filasDb: [{ id: 7, zona: 4, peso_min: 0, peso_max: 5, profit_pct: 20, vigente_desde: '2026-09-01T00:00:00.000Z' }], general: { valor: 60, desde: '2026-12-01T00:00:00.000Z' }, tramos });
    const c7 = p.cambian.find((f) => f.id === 7);
    check('celda pisada por el general: no cambia (la fila de zona nueva ya le gana por fecha)', !c7 && p.nuevas.some((f) => f.zona === 4 && f.peso_min == null && f.despues === svc.nuevoPct(60, F('export', 4, 'bajo')) && f.vigente_desde === '2026-12-01T00:00:00.000Z'), JSON.stringify({ c7, n: p.nuevas.filter((f) => f.zona === 4) }));
    // Tramos de medio kilo hasta 300 kg (100 hasta 50 kg, 501 arriba): la fila de la zona
    // lleva el valor del grupo más grande, para crear la menor cantidad de filas.
    const finos = []; for (let m = 0; m < 300; m += 0.5) finos.push({ min: m, max: m + 0.5 }); finos.push({ min: 300, max: null });
    p = svc.planTipo({ tipo: 'export', filasDb: [], general: gen, tramos: finos });
    const pi = svc.planTipo({ tipo: 'import', filasDb: [], general: gen, tramos: finos });
    check('tramos de medio kilo, solo general: expo crea 402 filas e impo 600 (no miles)', p.nuevas.length === 402 && pi.nuevas.length === 600, `${p.nuevas.length} / ${pi.nuevas.length}`);
    check('tramos de medio kilo: a Brasil la fila de zona lleva el valor de más de 50 kg (50,97) y hasta 50 kg va en celdas (50,46)', p.nuevas.some((f) => f.zona === 1 && f.peso_min == null && f.despues === 50.97) && p.nuevas.filter((f) => f.zona === 1 && f.peso_min != null).every((f) => f.peso_min < 50 && f.despues === 50.46));
    check('tramos de medio kilo: a Europa no hay fila de zona, solo celdas hasta 50 kg en 51,96', !p.nuevas.some((f) => f.zona === 4 && f.peso_min == null) && p.nuevas.filter((f) => f.zona === 4).length === 100 && p.nuevas.filter((f) => f.zona === 4).every((f) => f.despues === 51.96));
    // A costo: nada.
    p = svc.planTipo({ tipo: 'import', filasDb: [], general: { valor: 0, desde: null }, tramos });
    check('a costo: no se crea ni cambia nada y se informa', p.nuevas.length === 0 && p.cambian.length === 0 && p.aCosto.length === 18);
  }

  prepararDb(DB, { desdeProduccion: false });
  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let lo = '', le = ''; srv.stdout.on('data', (d) => { lo += d; }); srv.stderr.on('data', (d) => { le += d; });
  const matar = () => { try { srv.kill(); } catch {} };
  process.on('exit', matar);
  await esperarServidor(srv, BASE, () => le, () => lo);
  await abrirSesion(DB, TOKEN);
  const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };
  const J = (m, u, b) => fetch(BASE + '/api' + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const script = (...a) => spawnSync('node', [path.join(__dirname, 'aumento-dhl-2027.js'), ...a], { env: { ...process.env, DB_PATH: DB }, encoding: 'utf8' });

  // A: solo % general. B: general + fila de tramo + fila de zona + tabla de impo + por kilo.
  // (En B la fila de la zona 1 se cargó después que la del tramo: manda la zona, 30 %.)
  // C: a costo. D: fila de tabla pisada por un % general cargado después. E: tabla que manda.
  const A = (await J('POST', '/clientes', { nombre: 'SOLO GENERAL', tarifa_pct: 50, tipo_cobro: 'CC' })).body;
  const B = (await J('POST', '/clientes', { nombre: 'CON MATRIZ', tarifa_pct: 50, tipo_cobro: 'CC' })).body;
  await J('PUT', `/clientes/${B.id}/profit-matrix`, { servicio: 'DHL', tipo: 'export', peso_min: 20, peso_max: 25, profit_pct: 40 });
  await J('PUT', `/clientes/${B.id}/profit-matrix`, { servicio: 'DHL', tipo: 'export', zona: 1, profit_pct: 30 });
  await J('PUT', `/clientes/${B.id}/profit-matrix`, { servicio: 'DHL', tipo: 'import', profit_pct: 60 });
  await J('PUT', `/clientes/${B.id}/profit-matrix`, { servicio: 'UPS_EXP', tipo: 'export', profit_pct: 45 });
  await J('PUT', `/clientes/${B.id}/tarifa-kg`, { servicio: 'DHL', tipo: 'export', zona: 5, peso_min: 0, peso_max: 5, precio_kg: 12 });
  const C = (await J('POST', '/clientes', { nombre: 'A COSTO', tarifa_pct: 0, tipo_cobro: 'D' })).body;
  const D = (await J('POST', '/clientes', { nombre: 'GENERAL PISA TABLA', tarifa_pct: 20, tipo_cobro: 'CC' })).body;
  await J('PUT', `/clientes/${D.id}/profit-matrix`, { servicio: 'DHL', tipo: 'export', profit_pct: 30 });
  await esperar(30);
  await J('PUT', `/clientes/${D.id}`, { nombre: 'GENERAL PISA TABLA', tarifa_pct: 60, tipo_cobro: 'CC' });
  const G = (await J('POST', '/clientes', { nombre: 'CARGA DESPUES', tarifa_pct: 50, tipo_cobro: 'CC' })).body;
  const E = (await J('POST', '/clientes', { nombre: 'TABLA MANDA', tarifa_pct: 20, tipo_cobro: 'CC' })).body;
  await esperar(30);
  await J('PUT', `/clientes/${E.id}/profit-matrix`, { servicio: 'DHL', tipo: 'import', profit_pct: 35 });

  // [nombre, cliente, sentido, país, zona, kilos, ganancia de antes]
  const CASOS = [
    ['A', A, 'export', 'España', 4, 10, 50], ['A', A, 'export', 'España', 4, 60, 50], ['A', A, 'export', 'Estados Unidos', 3, 10, 50],
    ['A', A, 'export', 'Brasil', 1, 10, 50], ['A', A, 'export', 'Brasil', 1, 60, 50], ['A', A, 'import', 'China', 5, 8, 50], ['A', A, 'import', 'China', 5, 80, 50],
    ['B', B, 'export', 'España', 4, 22, 40], ['B', B, 'export', 'España', 4, 10, 50], ['B', B, 'export', 'Brasil', 1, 10, 30], ['B', B, 'export', 'Brasil', 1, 22, 30],
    ['B', B, 'import', 'España', 4, 12, 60],
    ['D', D, 'export', 'España', 4, 10, 60], ['D', D, 'export', 'Colombia', 2, 70, 60],
    ['E', E, 'import', 'Estados Unidos', 3, 9, 35], ['E', E, 'export', 'China', 5, 3, 20],
  ];
  const venta = async (cli, servicio, tipo, pais, kg, fecha) => (await J('POST', '/liquidaciones/cotizar', { cliente_id: cli.id, pais, tipo, fob: 0, fuelPct: 0, contenido: 'paquete', servicio, pesoFacturable: kg, fecha, bultos: [{ peso_real: kg, largo: 10, ancho: 10, alto: 10 }] })).body;
  const antes = [];
  for (const [, cli, t, p, , kg] of CASOS) antes.push(await venta(cli, 'DHL', t, p, kg, '2026-12-31'));
  const kgAntes = await venta(B, 'DHL', 'export', 'China', 4, '2026-12-31');
  const upsAntes = await venta(B, 'UPS_EXP', 'export', 'Estados Unidos', 10, '2026-12-31');
  const costoAntes = await venta(C, 'DHL', 'export', 'España', 10, '2026-12-31');
  check('fixture: las cotizaciones de antes dan precio y la ganancia esperada', antes.every((r, i) => r.precioFinal > 0 && r.profit_aplicado === CASOS[i][6]), JSON.stringify(antes.map((r) => r.profit_aplicado)));
  check('fixture: B 4 kg a China va por kilo (12)', kgAntes.precio_kg_aplicado === 12, String(kgAntes.precio_kg_aplicado));

  console.log('\n1. Vista previa: no escribe\n');
  let r = script();
  check('corre y dice VISTA PREVIA', r.status === 0 && /VISTA PREVIA/.test(r.stdout), (r.stdout + r.stderr).slice(-300));
  check('muestra la tabla por zona y nombra a los clientes', /zona 4 \(Europa\): DHL sube 5\.62 %/.test(r.stdout) && /SOLO GENERAL/.test(r.stdout) && /CON MATRIZ/.test(r.stdout) && /A COSTO.*a costo/.test(r.stdout), r.stdout.slice(0, 900));
  const sinTocar = await venta(A, 'DHL', 'export', 'España', 10, '2026-12-31');
  check('después de la vista previa todo cotiza igual', sinTocar.precioFinal === antes[0].precioFinal);
  r = spawnSync('node', [path.join(__dirname, 'aumento-dhl-2027.js'), '--aplicar'], { env: { ...process.env, DB_PATH: DB, NOVA_HOY: '2026-12-19' }, encoding: 'utf8' });
  check('--aplicar antes del 20/12 se niega (el 7 % se cobra desde el 20/12)', r.status === 1 && /No se aplicó nada/.test(r.stderr), r.stderr.slice(0, 200));

  console.log('\n2. Aplicado: la ganancia de cada zona queda donde tiene que quedar\n');
  r = script('--aplicar', '--igual', '--csv', '/tmp/test_aumento_dhl_2027.csv');
  check('aplica sin errores', r.status === 0 && /APLICADO/.test(r.stdout) && !/ERRORES/.test(r.stdout), (r.stdout + r.stderr).slice(-400));
  for (let i = 0; i < CASOS.length; i++) {
    const [nom, cli, t, p, zona, kg, pct] = CASOS[i];
    const d = await venta(cli, 'DHL', t, p, kg, '2027-01-01');
    const fac = F(t, zona, kg > 50 ? 'alto' : 'bajo');
    const esperado = svc.nuevoPct(pct, fac);
    const suba = (d.flete_venta / antes[i].flete_venta - 1) * 100;
    check(`${nom} · ${t} ${p} ${kg} kg: ganancia ${pct} → ${d.profit_aplicado} % · flete de venta +${suba.toFixed(2)} %`, d.profit_aplicado === esperado && suba > 6.2 && suba < 8.1, `esperaba ${esperado}`);
  }
  const eu = await venta(A, 'DHL', 'export', 'España', 10, '2027-01-01');
  const eu60 = await venta(A, 'DHL', 'export', 'España', 60, '2027-01-01');
  const us = await venta(A, 'DHL', 'export', 'Estados Unidos', 10, '2027-01-01');
  check('A: a Europa 50 % pasa a 51,96 % hasta 50 kg y queda en 50 % arriba de 50 kg', eu.profit_aplicado === 51.96 && eu60.profit_aplicado === 50, `${eu.profit_aplicado} / ${eu60.profit_aplicado}`);
  check('A: a EE. UU. la ganancia queda en 50 %', us.profit_aplicado === 50, String(us.profit_aplicado));
  const cA = (await J('GET', `/clientes/${A.id}`)).body;
  check('el % general de A sigue en 50 (rige para UPS)', cA.tarifa_pct === 50, String(cA.tarifa_pct));
  const kB = await venta(B, 'DHL', 'export', 'China', 4, '2027-01-01');
  check('B: el precio por kilo pasa de 12 a 12,84', kB.precio_kg_aplicado === 12.84, String(kB.precio_kg_aplicado));
  const upsDesp = await venta(B, 'UPS_EXP', 'export', 'Estados Unidos', 10, '2026-12-31');
  check('B: UPS no se movió', upsDesp.precioFinal === upsAntes.precioFinal && upsDesp.profit_aplicado === upsAntes.profit_aplicado, `${upsAntes.precioFinal} → ${upsDesp.precioFinal}`);
  const costoDesp = await venta(C, 'DHL', 'export', 'España', 10, '2026-12-31');
  check('el cliente a costo sigue a costo (ganancia 0)', costoDesp.profit_aplicado === costoAntes.profit_aplicado && costoDesp.precioFinal === costoAntes.precioFinal, `${costoAntes.profit_aplicado} → ${costoDesp.profit_aplicado}`);

  console.log('\n2b. Según la fecha del envío: antes del 20/12 igual que antes, del 20/12 al 31/12 7 % justo\n');
  {
    const mal19 = []; const mal21 = []; const mal31 = [];
    for (let i = 0; i < CASOS.length; i++) {
      const [nom, cli, t, p, , kg, pct] = CASOS[i];
      const a = antes[i];
      const d19 = await venta(cli, 'DHL', t, p, kg, '2026-12-19');
      if (Math.abs(d19.flete_venta / a.flete_venta - 1) > 0.0001 || Math.abs(d19.profit_aplicado - pct) > 0.011) mal19.push(`${nom} ${t} ${p} ${kg}: ${a.flete_venta} → ${d19.flete_venta} (${d19.profit_aplicado} %)`);
      for (const [f, mal] of [['2026-12-20', mal21], ['2026-12-21', mal21], ['2026-12-31', mal31]]) {
        const d = await venta(cli, 'DHL', t, p, kg, f);
        const suba = (d.flete_venta / a.flete_venta - 1) * 100;
        if (Math.abs(suba - 7) > 0.02 || Math.abs(d.profit_aplicado - svc.nuevoPct(pct, 1.07)) > 0.011) mal.push(`${nom} ${t} ${p} ${kg} al ${f}: +${suba.toFixed(3)} % (${d.profit_aplicado} %)`);
      }
    }
    check('envío con fecha 19/12: paga lo mismo que antes del aumento, con la ganancia de antes', mal19.length === 0, mal19.slice(0, 4).join(' | '));
    check('envío del 20/12 y del 21/12: paga 7,00 % más sobre la tarifa 2026 (todo a la ganancia)', mal21.length === 0, mal21.slice(0, 4).join(' | '));
    check('envío del 31/12: sigue en 7,00 %', mal31.length === 0, mal31.slice(0, 4).join(' | '));
    const a21 = await venta(A, 'DHL', 'export', 'España', 10, '2026-12-21');
    const us21 = await venta(A, 'DHL', 'export', 'Estados Unidos', 10, '2026-12-21');
    check('A el 21/12: 50 % cobra como 60,5 % a Europa y también a EE. UU.', a21.profit_aplicado === 60.5 && us21.profit_aplicado === 60.5, `${a21.profit_aplicado} / ${us21.profit_aplicado}`);
    const k19 = await venta(B, 'DHL', 'export', 'China', 4, '2026-12-19');
    const k21 = await venta(B, 'DHL', 'export', 'China', 4, '2026-12-21');
    check('B por kilo: 12 en un envío del 19/12 y 12,84 desde el 20/12', k19.precio_kg_aplicado === 12 && k21.precio_kg_aplicado === 12.84, `${k19.precio_kg_aplicado} / ${k21.precio_kg_aplicado}`);
    const c21 = await venta(C, 'DHL', 'export', 'España', 10, '2026-12-21');
    check('el cliente a costo el 21/12 sigue a costo', c21.profit_aplicado === 0 && c21.precioFinal === costoAntes.precioFinal, `${c21.profit_aplicado}`);
    const u21 = await venta(B, 'UPS_EXP', 'export', 'Estados Unidos', 10, '2026-12-19');
    check('B: UPS con fecha 19/12 no se mueve por el aumento de DHL', u21.profit_aplicado === upsAntes.profit_aplicado, `${u21.profit_aplicado}`);
    // Una tarifa cargada a mano DESPUÉS del aumento se cobra tal cual, sin puente.
    await esperar(1100);
    await J('PUT', `/clientes/${G.id}/profit-matrix`, { servicio: 'DHL', tipo: 'export', zona: 4, profit_pct: 55 });
    const g21 = await venta(G, 'DHL', 'export', 'España', 10, '2026-12-21');
    const g19 = await venta(G, 'DHL', 'export', 'España', 10, '2026-12-19');
    const gBr = await venta(G, 'DHL', 'export', 'Brasil', 10, '2026-12-21');
    check('una ganancia cargada a mano después del aumento se cobra tal cual (55 %), en cualquier fecha', g21.profit_aplicado === 55 && g19.profit_aplicado === 55, `${g21.profit_aplicado} / ${g19.profit_aplicado}`);
    check('y el resto de ese cliente sigue con el 7 % (Brasil 60,5 %)', gBr.profit_aplicado === 60.5, String(gBr.profit_aplicado));
    // La pantalla de carga pregunta la ganancia con la fecha del envío.
    const q = (f) => J('GET', `/clientes/${A.id}/profit-resolve?servicio=DHL&tipo=export&pais=Espa%C3%B1a&pf=10&fecha=${f}`);
    const [p19, p21, p01] = [await q('2026-12-19'), await q('2026-12-21'), await q('2027-01-01')];
    check('la pantalla de carga recibe 50 / 60,5 / 51,96 según la fecha del envío', p19.body.profitPct === 50 && p21.body.profitPct === 60.5 && p01.body.profitPct === 51.96, `${p19.body.profitPct} / ${p21.body.profitPct} / ${p01.body.profitPct}`);
  }

  console.log('\n3. Queda registrado, no se repite y se puede deshacer\n');
  const histDe = async (cli) => { const h = (await J('GET', `/clientes/${cli.id}/tarifa-aumento`)).body; return Array.isArray(h) ? h : (h.aumentos || h.historial || []); };
  const lista = await histDe(A);
  check('A tiene el aumento en su historial (7 %, aumento-dhl-2027)', lista.length === 1 && lista[0].pct === 7 && lista[0].usuario === 'aumento-dhl-2027', JSON.stringify(lista).slice(0, 200));
  r = script('--aplicar', '--igual');
  check('correrlo de nuevo no vuelve a tocar a nadie', r.status === 0 && /aplicados ahora: 0/.test(r.stdout) && /ya aplicado/.test(r.stdout), (r.stdout + r.stderr).slice(-500));
  const otraVez = await venta(A, 'DHL', 'export', 'España', 10, '2027-01-01');
  check('y el precio de A no cambió', otraVez.precioFinal === eu.precioFinal, `${eu.precioFinal} → ${otraVez.precioFinal}`);
  for (const [nom, cli] of [['A', A], ['B', B], ['D', D], ['E', E]]) {
    const id = (await histDe(cli))[0].id;
    const rev = await J('POST', `/clientes/${cli.id}/tarifa-aumento/${id}/revertir`, {});
    let vuelve = rev.status === 200; const det = [JSON.stringify(rev.body).slice(0, 120)];
    for (let i = 0; i < CASOS.length; i++) {
      if (CASOS[i][0] !== nom) continue;
      const [, , t, p, , kg] = CASOS[i];
      const d = await venta(cli, 'DHL', t, p, kg, '2026-12-31');
      if (Math.abs(d.precioFinal - antes[i].precioFinal) > 0.011 || d.profit_aplicado !== antes[i].profit_aplicado) { vuelve = false; det.push(`${t} ${p} ${kg}: ${antes[i].profit_aplicado} → ${d.profit_aplicado}`); }
    }
    check(`Deshacer desde la ficha de ${nom}: vuelve a cotizar como antes del aumento`, vuelve, det.join(' | '));
  }

  matar();
  console.log('\n' + '─'.repeat(60));
  console.log(`${ok} pasaron · ${fail} fallaron`);
  setTimeout(() => process.exit(fail === 0 ? 0 : 1), 500);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
