#!/usr/bin/env node
// Aumento de tarifa en bloque (20/10/2026): un % sobre el PRECIO DE VENTA del cliente,
// aplicado al % general, a las celdas de las tres matrices y a los precios por kilo.
//   · la vista previa no escribe y muestra antes → después
//   · +10 % en el precio: 50 % → 65 %; 12,00 USD/kg → 13,20
//   · el motor cotiza exactamente 10 % más de flete de venta (porcentaje y por kilo)
//   · se puede elegir qué tablas; lo no tildado no se toca
//   · queda registrado; el último se deshace y restaura los valores exactos
//   · no se deshace uno que no es el último, ni si alguien tocó un valor a mano después
//   · pantalla: botón, vista previa, aplicar, "Último aumento", deshacer
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('⚠ playwright no está instalado — se saltea.'); process.exit(0); }
const fs = require('fs'); const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const PORT = process.env.PORT_TEST || 3973;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_aumento_tarifa.db';
const TOKEN = 'token-test-aumento';
let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const cerca = (a, b, t = 0.011) => Math.abs(Number(a) - Number(b)) <= t;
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

  // Cliente con de todo: general 50 %, celdas de % en dos matrices, un precio por kilo.
  const cli = (await J('POST', '/clientes', { nombre: 'AUMENTO SA', tarifa_pct: 50, tipo_cobro: 'CC' })).body;
  await J('PUT', `/clientes/${cli.id}/profit-matrix`, { servicio: 'DHL', tipo: 'export', profit_pct: 60 });                       // tabla
  await J('PUT', `/clientes/${cli.id}/profit-matrix`, { servicio: 'DHL', tipo: 'export', zona: 3, profit_pct: 70 });              // zona (EE.UU. en DHL)
  await J('PUT', `/clientes/${cli.id}/profit-matrix`, { servicio: 'UPS_EXP', tipo: 'export', peso_min: 20, peso_max: 25, profit_pct: 40 }); // banda
  await J('PUT', `/clientes/${cli.id}/profit-matrix`, { servicio: 'UPS_EXP', tipo: 'import', zona: 3, profit_pct: 30 });
  await J('PUT', `/clientes/${cli.id}/tarifa-kg`, { servicio: 'UPS_SAVER', tipo: 'export', peso_min: 0, peso_max: 5, precio_kg: 12 });
  const vacio = (await J('POST', '/clientes', { nombre: 'VACIO SA', tarifa_pct: 0, tipo_cobro: 'D' })).body;

  const cotizar = (extra) => J('POST', '/liquidaciones/cotizar', { cliente_id: cli.id, pais: 'Estados Unidos', tipo: 'export', fob: 100, fuelPct: 20, contenido: 'paquete', ...extra });
  const antesDHL = (await cotizar({ servicio: 'DHL', pesoFacturable: 10, bultos: [{ peso_real: 10, largo: 10, ancho: 10, alto: 10 }] })).body;
  const antesUPS = (await cotizar({ servicio: 'UPS_EXP', pesoFacturable: 22, bultos: [{ peso_real: 22, largo: 10, ancho: 10, alto: 10 }] })).body;
  const antesKg = (await cotizar({ servicio: 'UPS_SAV', pesoFacturable: 4, bultos: [{ peso_real: 4, largo: 10, ancho: 10, alto: 10 }] })).body;
  check('fixture: cotiza antes (DHL z3 70 %, UPS_EXP 20-25 kg 40 %, Saver por kilo 12)', antesDHL.profit_aplicado === 70 && antesUPS.profit_aplicado === 40 && antesKg.precio_kg_aplicado === 12, JSON.stringify([antesDHL.profit_aplicado, antesUPS.profit_aplicado, antesKg.precio_kg_aplicado]));

  console.log('\n1. Vista previa\n');
  let r = await J('POST', `/clientes/${cli.id}/tarifa-aumento/preview`, { pct: 10 });
  check('responde 200 con el total de cambios (1 general + 4 celdas + 1 por kilo)', r.status === 200 && r.body.total_cambios === 6, JSON.stringify(r.body).slice(0, 200));
  check('general 50 → 65 (el precio sube 10 %, no 10 puntos)', r.body.general.antes === 50 && r.body.general.despues === 65, JSON.stringify(r.body.general));
  const f = (serv, tipo, zona, pmin) => r.body.filas_pct.find((x) => x.servicio === serv && x.tipo === tipo && x.zona === zona && x.peso_min === pmin);
  check('celdas: 60 → 76, 70 → 87, 40 → 54, 30 → 43', f('DHL', 'export', null, null).despues === 76 && f('DHL', 'export', 3, null).despues === 87 && f('UPS_EXP', 'export', null, 20).despues === 54 && f('UPS_EXP', 'import', 3, null).despues === 43, JSON.stringify(r.body.filas_pct.map((x) => [x.antes, x.despues])));
  check('por kilo: 12 → 13,20', r.body.filas_kg.length === 1 && r.body.filas_kg[0].despues === 13.2, JSON.stringify(r.body.filas_kg));
  check('por_tabla cuenta qué tiene cada matriz', r.body.por_tabla.find((t) => t.servicio === 'DHL' && t.tipo === 'export').celdas_pct === 2 && r.body.por_tabla.find((t) => t.servicio === 'UPS_SAVER' && t.tipo === 'export').celdas_kg === 1);
  const db0 = await J('GET', `/clientes/${cli.id}`);
  check('la previa NO escribe (general sigue en 50)', db0.body.tarifa_pct === 50);
  r = await J('POST', `/clientes/${cli.id}/tarifa-aumento/preview`, { pct: 7, general: false, kg: false, tablas: [{ servicio: 'UPS_EXP', tipo: 'export' }] });
  check('eligiendo solo UPS Expedited export, sin general ni por kilo: 1 cambio, 40 → 49,8', r.body.total_cambios === 1 && r.body.filas_pct[0].despues === 49.8 && r.body.filas_kg.length === 0 && !r.body.general.cambia, JSON.stringify(r.body.filas_pct));
  r = await J('POST', `/clientes/${cli.id}/tarifa-aumento/preview`, { pct: -10 });
  check('negativo = bajar: 50 → 35, 12 → 10,80', r.body.general.despues === 35 && r.body.filas_kg[0].despues === 10.8);
  r = await J('POST', `/clientes/${cli.id}/tarifa-aumento/preview`, { pct: 0 });
  check('0 % → 400', r.status === 400);
  r = await J('POST', `/clientes/${cli.id}/tarifa-aumento/preview`, { pct: 500 });
  check('500 % → 400', r.status === 400);
  r = await J('POST', `/clientes/${cli.id}/tarifa-aumento/preview`, { pct: 10, tablas: [{ servicio: 'FEDEX', tipo: 'export' }] });
  check('tabla inválida → 400', r.status === 400);
  r = await J('POST', `/clientes/99999/tarifa-aumento/preview`, { pct: 10 });
  check('cliente inexistente → 404', r.status === 404);

  console.log('\n2. Aplicar\n');
  r = await J('POST', `/clientes/${vacio.id}/tarifa-aumento`, { pct: 10 });
  check('cliente sin general ni matriz: 400, nada que aumentar', r.status === 400, JSON.stringify(r.body));
  r = await J('POST', `/clientes/${cli.id}/tarifa-aumento`, { pct: 10 });
  check('aplica +10 %: 200, 6 cambios, devuelve aumento_id', r.status === 200 && r.body.total_cambios === 6 && r.body.aumento_id > 0, JSON.stringify(r.body).slice(0, 200));
  const a1 = r.body.aumento_id;
  const c1 = (await J('GET', `/clientes/${cli.id}`)).body;
  check('general quedó en 65', c1.tarifa_pct === 65, String(c1.tarifa_pct));
  const m = (await J('GET', `/clientes/${cli.id}/profit-matrix?servicio=DHL&tipo=export`)).body;
  check('matriz DHL export: tabla 76, zona 3 → 87', m.general_tabla.profit_pct === 76 && m.overrides.find((o) => o.zona === 3).profit_pct === 87, JSON.stringify(m));
  const mk = (await J('GET', `/clientes/${cli.id}/tarifa-kg?servicio=UPS_SAVER&tipo=export`)).body;
  const filaKg = (mk.overrides || mk.filas || []).find((o) => o.precio_kg != null) || (mk.general_tabla && mk.general_tabla.precio_kg != null ? mk.general_tabla : null);
  check('precio por kilo quedó en 13,20', filaKg && filaKg.precio_kg === 13.2, JSON.stringify(mk).slice(0, 200));
  const dDHL = (await cotizar({ servicio: 'DHL', pesoFacturable: 10, bultos: [{ peso_real: 10, largo: 10, ancho: 10, alto: 10 }] })).body;
  const dUPS = (await cotizar({ servicio: 'UPS_EXP', pesoFacturable: 22, bultos: [{ peso_real: 22, largo: 10, ancho: 10, alto: 10 }] })).body;
  const dKg = (await cotizar({ servicio: 'UPS_SAV', pesoFacturable: 4, bultos: [{ peso_real: 4, largo: 10, ancho: 10, alto: 10 }] })).body;
  // El flete de venta del motor es el que sube 10 % exacto (el total lleva seguro y extras fijos).
  const campo = 'flete_venta';
  check(`el motor cotiza 10 % más de flete de venta (campo ${campo}) en DHL (% por zona)`, campo && cerca(dDHL[campo] / antesDHL[campo], 1.1, 0.001), `${antesDHL[campo]} → ${dDHL[campo]}`);
  check('   en UPS Expedited (% por banda)', campo && cerca(dUPS[campo] / antesUPS[campo], 1.1, 0.001), `${antesUPS[campo]} → ${dUPS[campo]}`);
  check('   en UPS Saver (precio por kilo)', campo && cerca(dKg[campo] / antesKg[campo], 1.1, 0.001), `${antesKg[campo]} → ${dKg[campo]}`);
  check('   y el costo del flete no cambió', cerca(dDHL.flete_costo, antesDHL.flete_costo) && cerca(dKg.flete_costo, antesKg.flete_costo));
  let h = (await J('GET', `/clientes/${cli.id}/tarifa-aumento`)).body;
  check('historial: 1 aumento, +10 %, 6 cambios, sin revertir', h.length === 1 && h[0].pct === 10 && h[0].cambios === 6 && !h[0].revertido_en, JSON.stringify(h));

  // Segundo aumento, parcial.
  r = await J('POST', `/clientes/${cli.id}/tarifa-aumento`, { pct: 5, general: false, kg: false, tablas: [{ servicio: 'DHL', tipo: 'export' }] });
  check('segundo aumento +5 % solo DHL export: 2 cambios', r.status === 200 && r.body.total_cambios === 2, JSON.stringify(r.body).slice(0, 150));
  const a2 = r.body.aumento_id;
  const m2 = (await J('GET', `/clientes/${cli.id}/profit-matrix?servicio=DHL&tipo=export`)).body;
  check('DHL export: 76 → 84,8 y 87 → 96,35; el general sigue en 65', m2.general_tabla.profit_pct === 84.8 && m2.overrides.find((o) => o.zona === 3).profit_pct === 96.35 && (await J('GET', `/clientes/${cli.id}`)).body.tarifa_pct === 65, JSON.stringify(m2));

  console.log('\n3. Deshacer\n');
  r = await J('POST', `/clientes/${cli.id}/tarifa-aumento/${a1}/revertir`, {});
  check('deshacer uno que no es el último → 400', r.status === 400, JSON.stringify(r.body));
  r = await J('POST', `/clientes/${cli.id}/tarifa-aumento/${a2}/revertir`, {});
  check('deshacer el último (+5 %) → 200', r.status === 200 && r.body.revertido, JSON.stringify(r.body));
  const m3 = (await J('GET', `/clientes/${cli.id}/profit-matrix?servicio=DHL&tipo=export`)).body;
  check('DHL export volvió a 76 y 87', m3.general_tabla.profit_pct === 76 && m3.overrides.find((o) => o.zona === 3).profit_pct === 87, JSON.stringify(m3));
  r = await J('POST', `/clientes/${cli.id}/tarifa-aumento/${a2}/revertir`, {});
  check('deshacerlo dos veces → 400', r.status === 400);
  // Alguien toca una celda a mano después del +10 %: no se puede deshacer y no se toca nada.
  await J('PUT', `/clientes/${cli.id}/profit-matrix`, { servicio: 'UPS_EXP', tipo: 'import', zona: 3, profit_pct: 50 });
  r = await J('POST', `/clientes/${cli.id}/tarifa-aumento/${a1}/revertir`, {});
  check('con una celda tocada a mano después: 400 y dice cuál', r.status === 400 && /UPS_EXP import/.test(r.body.error), JSON.stringify(r.body));
  check('   y no cambió nada (general sigue 65, la celda sigue 50)', (await J('GET', `/clientes/${cli.id}`)).body.tarifa_pct === 65 && (await J('GET', `/clientes/${cli.id}/profit-matrix?servicio=UPS_EXP&tipo=import`)).body.overrides[0].profit_pct === 50);
  await J('PUT', `/clientes/${cli.id}/profit-matrix`, { servicio: 'UPS_EXP', tipo: 'import', zona: 3, profit_pct: 43 });
  r = await J('POST', `/clientes/${cli.id}/tarifa-aumento/${a1}/revertir`, {});
  check('vuelta la celda a 43, deshacer el +10 % → 200', r.status === 200, JSON.stringify(r.body));
  const c4 = (await J('GET', `/clientes/${cli.id}`)).body;
  const m4 = (await J('GET', `/clientes/${cli.id}/profit-matrix?servicio=DHL&tipo=export`)).body;
  const mk4 = (await J('GET', `/clientes/${cli.id}/tarifa-kg?servicio=UPS_SAVER&tipo=export`)).body;
  const fk4 = (mk4.overrides || mk4.filas || []).find((o) => o.precio_kg != null) || (mk4.general_tabla && mk4.general_tabla.precio_kg != null ? mk4.general_tabla : null);
  check('todo volvió a los valores originales: 50 / 60 / 70 / 12', c4.tarifa_pct === 50 && m4.general_tabla.profit_pct === 60 && m4.overrides.find((o) => o.zona === 3).profit_pct === 70 && fk4 && fk4.precio_kg === 12, JSON.stringify([c4.tarifa_pct, m4, fk4]));
  const vDHL = (await cotizar({ servicio: 'DHL', pesoFacturable: 10, bultos: [{ peso_real: 10, largo: 10, ancho: 10, alto: 10 }] })).body;
  check('y el motor cotiza igual que al principio', campo && cerca(vDHL[campo], antesDHL[campo]), `${antesDHL[campo]} vs ${vDHL[campo]}`);
  h = (await J('GET', `/clientes/${cli.id}/tarifa-aumento`)).body;
  check('historial: los 2 figuran como deshechos', h.length === 2 && h.every((x) => x.revertido_en), JSON.stringify(h.map((x) => [x.pct, !!x.revertido_en])));

  // ── 3b ── Caso PIO ALVAREZ (03/12/2026): la matriz cambió después del aumento y "Deshacer"
  // no hacía nada. Ahora primero dice qué va a pasar y deshace lo que sigue igual.
  console.log('\n3b. Deshacer cuando la matriz cambió después del aumento\n');
  const pio = (await J('POST', '/clientes', { nombre: 'MATRIZ CAMBIADA SA', tarifa_pct: 0, tipo_cobro: 'CC' })).body;
  const PM = (b) => J('PUT', `/clientes/${pio.id}/profit-matrix`, b);
  await PM({ servicio: 'DHL', tipo: 'export', profit_pct: 60 });
  await PM({ servicio: 'DHL', tipo: 'export', zona: 3, profit_pct: 70 });
  await PM({ servicio: 'DHL', tipo: 'export', zona: 4, profit_pct: 80 });
  await PM({ servicio: 'UPS_EXP', tipo: 'import', zona: 2, profit_pct: 40 });
  await J('PUT', `/clientes/${pio.id}/tarifa-kg`, { servicio: 'UPS_SAVER', tipo: 'export', peso_min: 0, peso_max: 5, precio_kg: 12 });
  r = await J('POST', `/clientes/${pio.id}/tarifa-aumento`, { pct: 4 });
  const a3 = r.body.aumento_id;
  check('fixture: +4 % sobre 5 valores (60→66,4 · 70→76,8 · 80→87,2 · 40→45,6 · 12→12,48)', r.status === 200 && r.body.total_cambios === 5, JSON.stringify(r.body).slice(0, 160));
  r = await J('GET', `/clientes/${pio.id}/tarifa-aumento/${a3}/deshacer`);
  check('sin cambios posteriores el plan es completo: vuelven los 5', r.status === 200 && r.body.completo === true && r.body.resumen.restaurar === 5 && r.body.resumen.cambiadas === 0, JSON.stringify(r.body.resumen));
  // Después del aumento: una celda se toca a mano, otra se borra y se agrega una nueva.
  await PM({ servicio: 'DHL', tipo: 'export', zona: 3, profit_pct: 99 });
  const borrada = await J('DELETE', `/clientes/${pio.id}/profit-matrix`, { servicio: 'DHL', tipo: 'export', zona: 4 });
  await PM({ servicio: 'DHL', tipo: 'import', zona: 1, profit_pct: 55 });
  r = await J('GET', `/clientes/${pio.id}/tarifa-aumento/${a3}/deshacer`);
  check('el plan lo cuenta: 3 vuelven, 1 cambiada a mano, 1 que ya no existe, 1 nueva', borrada.status < 300 && r.body.completo === false && r.body.resumen.restaurar === 3 && r.body.resumen.cambiadas === 1 && r.body.resumen.desaparecidas === 1 && r.body.resumen.nuevas === 1, `${borrada.status} ${JSON.stringify(r.body.resumen)}`);
  check('   y dice cuál es la cambiada, cuánto vale hoy y cuánto había dejado el aumento', r.body.cambiadas.length === 1 && /DHL export z3/.test(r.body.cambiadas[0].celda) && r.body.cambiadas[0].actual === 99 && r.body.cambiadas[0].esperaba === 76.8, JSON.stringify(r.body.cambiadas));
  check('   el plan no escribe nada', (await J('GET', `/clientes/${pio.id}/profit-matrix?servicio=DHL&tipo=export`)).body.general_tabla.profit_pct === 66.4);
  r = await J('POST', `/clientes/${pio.id}/tarifa-aumento/${a3}/revertir`, {});
  check('deshacer "todo o nada" sigue dando 400 y no toca nada', r.status === 400 && /DHL export z3/.test(r.body.error) && (await J('GET', `/clientes/${pio.id}/profit-matrix?servicio=DHL&tipo=export`)).body.general_tabla.profit_pct === 66.4, JSON.stringify(r.body));
  r = await J('POST', `/clientes/${pio.id}/tarifa-aumento/${a3}/revertir`, { parcial: true });
  check('deshacer lo que se puede → 200, parcial, 3 valores', r.status === 200 && r.body.revertido && r.body.parcial === true && r.body.resumen.restaurar === 3, JSON.stringify(r.body).slice(0, 200));
  const mp = (await J('GET', `/clientes/${pio.id}/profit-matrix?servicio=DHL&tipo=export`)).body;
  const mi = (await J('GET', `/clientes/${pio.id}/profit-matrix?servicio=UPS_EXP&tipo=import`)).body;
  const mn = (await J('GET', `/clientes/${pio.id}/profit-matrix?servicio=DHL&tipo=import`)).body;
  const mkp = (await J('GET', `/clientes/${pio.id}/tarifa-kg?servicio=UPS_SAVER&tipo=export`)).body;
  const fkp = (mkp.overrides || mkp.filas || []).find((o) => o.precio_kg != null) || (mkp.general_tabla && mkp.general_tabla.precio_kg != null ? mkp.general_tabla : null);
  check('volvieron 66,4→60, 45,6→40 y 12,48→12', mp.general_tabla.profit_pct === 60 && mi.overrides.find((o) => o.zona === 2).profit_pct === 40 && fkp && fkp.precio_kg === 12, JSON.stringify([mp.general_tabla, mi.overrides, fkp]));
  check('la celda tocada a mano quedó en 99 y la nueva en 55', mp.overrides.find((o) => o.zona === 3).profit_pct === 99 && mn.overrides.find((o) => o.zona === 1).profit_pct === 55, JSON.stringify([mp.overrides, mn.overrides]));
  h = (await J('GET', `/clientes/${pio.id}/tarifa-aumento`)).body;
  check('el historial lo marca deshecho, con la nota de qué quedó sin tocar', !!h[0].revertido_en && /Parcial: volvieron 3 valor/.test(h[0].revertido_nota || '') && /1 no se tocaron/.test(h[0].revertido_nota), JSON.stringify(h[0]));
  // Tramos reorganizados: la celda se reconoce por servicio/tipo/zona/peso, no por id.
  const { planTabla } = require('../src/services/aumento-tarifa.service');
  const reg = [{ servicio: 'UPS_EXP', tipo: 'export', zona: null, peso_min: 20, peso_max: 25, antes: 40, despues: 45.6 }, { servicio: 'UPS_EXP', tipo: 'export', zona: null, peso_min: 25, peso_max: 30, antes: 40, despues: 45.6 }, { servicio: 'UPS_EXP', tipo: 'export', zona: null, peso_min: 30, peso_max: 40, antes: 50, despues: 56 }];
  const C = (id, peso_min, peso_max, profit_pct) => ({ id, servicio: 'UPS_EXP', tipo: 'export', zona: null, peso_min, peso_max, profit_pct });
  let pt = planTabla(reg, [C(9001, 20, 30, 45.6), C(9002, 30, 40, 56)], 'profit_pct');
  check('dos tramos unidos en uno (20-25 y 25-30 → 20-30) con el mismo valor: vuelve a 40, aunque el id sea otro', pt.restaurar.length === 2 && pt.restaurar[0].vuelve_a === 40 && pt.restaurar[1].vuelve_a === 50 && pt.desaparecidas.length === 0, JSON.stringify(pt));
  pt = planTabla(reg, [C(9003, 25, 40, 45.6)], 'profit_pct');
  check('un tramo nuevo que pisa dos viejos con valores distintos (25-30 y 30-40): no adivina, lo deja y avisa', pt.restaurar.length === 0 && pt.cambiadas.length === 1 && /reorganizó/.test(pt.cambiadas[0].motivo), JSON.stringify(pt.cambiadas));
  pt = planTabla(reg, [C(9004, 20, 25, 40)], 'profit_pct');
  check('una celda que ya vale lo de antes no se toca y se cuenta aparte; las que faltan, como desaparecidas', pt.ya.length === 1 && pt.restaurar.length === 0 && pt.desaparecidas.length === 2, JSON.stringify([pt.ya.length, pt.desaparecidas.length]));

  console.log('\n4. Pantalla\n');
  const exe = ['/opt/pw-browsers/chromium/chrome-linux/chrome', '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].find((p) => fs.existsSync(p));
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  await ctx.addCookies([{ name: 'nova_session', value: TOKEN, url: BASE }]);
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(String(e)));
  page.on('console', (mm) => { if (mm.type() === 'error' && !/jsdelivr|ERR_TUNNEL|Failed to load resource|fonts\.g/.test(mm.text())) errores.push(mm.text()); });
  page.on('dialog', (dlg) => dlg.accept());
  await page.goto(`${BASE}/pages/clientes-perfil.html?id=${cli.id}`);
  await esperar(2500);
  check('hay botón "Aumentar tarifa"', !!(await page.$('#btn-aumentar-tarifa')));
  check('sin aumentos vivos, la tarjeta dice que el último fue deshecho', /deshecho/.test(await page.textContent('#tarifas-ultimo-aumento')), await page.textContent('#tarifas-ultimo-aumento'));
  await page.click('#btn-aumentar-tarifa');
  await esperar(800);
  check('se abre el modal con los tildes de qué tiene el cliente', !(await page.$eval('#aumento-modal', (el) => el.classList.contains('hidden'))) && (await page.$$('#aumento-que input[type=checkbox]')).length === 8);
  check('   el botón Aplicar está deshabilitado hasta escribir el %', await page.$eval('#aumento-aplicar', (b) => b.disabled));
  await page.fill('#aumento-pct', '10');
  await esperar(900);
  const prevTxt = await page.textContent('#aumento-preview');
  check('la vista previa muestra 50,00 % → 65,00 % y 12,00 → 13,20', /50,00 %/.test(prevTxt) && /65,00 %/.test(prevTxt) && /13,20/.test(prevTxt), prevTxt.slice(0, 300));
  check('   y dice cuántos valores cambian', /6 valor/.test(await page.textContent('#aumento-total')), await page.textContent('#aumento-total'));
  // Destildar UPS Expedited importación: baja a 5.
  await page.click('#aumento-que input[data-k="UPS_EXP|import"]');
  await esperar(900);
  check('destildar una tabla la saca de la vista previa (5 valores)', /5 valor/.test(await page.textContent('#aumento-total')), await page.textContent('#aumento-total'));
  await page.click('#aumento-aplicar');
  await esperar(1500);
  check('se aplica y el modal se cierra', await page.$eval('#aumento-modal', (el) => el.classList.contains('hidden')));
  const c5 = (await J('GET', `/clientes/${cli.id}`)).body;
  const m5 = (await J('GET', `/clientes/${cli.id}/profit-matrix?servicio=UPS_EXP&tipo=import`)).body;
  check('en la base: general 65, y la tabla destildada sigue en 30 (su valor original)', c5.tarifa_pct === 65 && m5.overrides[0].profit_pct === 30, JSON.stringify([c5.tarifa_pct, m5.overrides]));
  check('la tarjeta muestra "Último aumento: +10 %" con botón Deshacer', /Último aumento: \+10 %/.test(await page.textContent('#tarifas-ultimo-aumento')) && !!(await page.$('#btn-deshacer-aumento')), await page.textContent('#tarifas-ultimo-aumento'));
  // 02/12/2026: los aumentos anteriores no desaparecen, quedan en un historial plegado.
  const hist = await page.evaluate(() => { const d = document.querySelector('#tarifas-ultimo-aumento details.aum-historial'); return d ? { abierto: d.open, titulo: d.querySelector('summary').textContent, filas: [...d.querySelectorAll('tbody tr')].map((r) => r.textContent.replace(/\s+/g, ' ')) } : null; });
  const hApi = (await J('GET', `/clientes/${cli.id}/tarifa-aumento`)).body;
  check('debajo queda el historial con todos los aumentos del cliente', !!hist && hist.filas.length === hApi.length && hApi.length > 1, JSON.stringify(hist));
  check('   plegado, y con el título que dice cuántos son', !!hist && hist.abierto === false && hist.titulo.includes(`(${hApi.length}`), hist && hist.titulo);
  check('   el más nuevo arriba (+10 %, Aplicado) y los deshechos marcados', !!hist && /\+10 %.*Aplicado/.test(hist.filas[0]) && hist.filas.slice(1).some((x) => /Deshecho el/.test(x)), hist && hist.filas.join(' | '));
  check('el resumen de arriba dice 65 %', /65 % sobre el flete/.test(await page.textContent('#tarifas-resumen')), await page.textContent('#tarifas-resumen'));
  await page.click('#btn-deshacer-aumento');
  await esperar(1500);
  check('Deshacer vuelve el general a 50', (await J('GET', `/clientes/${cli.id}`)).body.tarifa_pct === 50);
  check('   y la pantalla lo refleja', /50 % sobre el flete/.test(await page.textContent('#tarifas-resumen')) && /deshecho/.test(await page.textContent('#tarifas-ultimo-aumento')));
  check('ningún error en la pantalla', errores.length === 0, errores.slice(0, 3).join(' | '));

  await browser.close(); matar();
  console.log(`\n${ok} pasaron · ${fail} fallaron`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('✗', e); process.exit(1); });
