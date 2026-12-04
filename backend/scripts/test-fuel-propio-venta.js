#!/usr/bin/env node
/**
 * test-fuel-propio-venta.js — el cliente "sin fuel": dos fuels por envío (04/12/2026).
 *
 * EL CASO (Felipe, 04/12): un cliente no quiere ver fuel en sus cotizaciones, envíos ni
 * liquidaciones. Paga un precio por kilo que ya trae el combustible adentro. Se carga con
 * fuel propio 0 % y el precio por kilo en su matriz.
 *
 * QUÉ ESTABA MAL: el envío tenía UN solo fuel, que servía para la compra y para la venta.
 *   · con Fuel Nova (el predeterminado) al cliente se le cobraba fuel;
 *   · con el fuel del cliente, el costo del envío quedaba sin fuel, como si el courier
 *     tampoco nos lo cobrara, y la utilidad se inflaba en lo que cuesta ese combustible.
 *
 * QUÉ SE PRUEBA:
 *  1. La VENTA va con el fuel del cliente, sola, se elija lo que se elija en el desplegable.
 *     El renglón de fuel queda en 0, a la vista. El surge lleva adentro el fuel de la
 *     compra, sin aclararlo (pedido de Felipe, 04/12 a la tarde).
 *  2. La COMPRA va con nuestro fuel, nunca con el del cliente.
 *  3. La utilidad es venta − compra con los números de verdad.
 *  4. Salidas y la liquidación reparten la venta con FUEL en 0 (la columna se ve, en cero).
 *  5. Un envío vendido CON fuel antes del acuerdo no cambia hasta que le recalculan la venta.
 *  6. Para un cliente SIN fuel propio no cambia nada.
 *
 *   cd backend && node scripts/test-fuel-propio-venta.js
 */

const { spawn } = require('child_process');
const path = require('path');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');
const core = require('../../shared/cotizador/cotizador-core');

const PORT = process.env.PORT_TEST || 3996;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_fuel_propio_venta.db';
const TOKEN = 'token-test-fuel-propio-venta';
const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };

let ok = 0, fail = 0;
function check(nombre, cond, detalle = '') {
  if (cond) { ok++; console.log(`  ✓ ${nombre}`); }
  else { fail++; console.log(`  ✗ ${nombre}${detalle ? '  → ' + detalle : ''}`); }
}
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const igual = (a, b) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.011;

async function main() {
  prepararDb(DB, { desdeProduccion: false });
  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logOut = '', logErr = '';
  srv.stdout.on('data', (d) => { logOut += d; });
  srv.stderr.on('data', (d) => { logErr += d; process.stderr.write('[server] ' + d); });
  let srvMuerto = false;
  const matarSrv = () => { if (srvMuerto) return; srvMuerto = true; try { srv.kill(); } catch {} };
  process.on('exit', matarSrv);
  const esperarSrvMuerto = () => new Promise((res) => {
    if (srv.exitCode !== null || srv.signalCode !== null) return res();
    srv.once('exit', res);
    setTimeout(res, 2000);
  });
  await esperarServidor(srv, BASE, () => logErr, () => logOut);
  await abrirSesion(DB, TOKEN);

  const J = async (m, u, b) => {
    const r = await fetch(BASE + u, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const FUEL = 36.75, KG = 8;
  await J('PUT', '/api/configuracion/fuel/UPS', { fuel_pct: FUEL });
  await J('PUT', '/api/configuracion/fuel/NOVA', { fuel_pct: FUEL });
  await J('PUT', '/api/configuracion/fuel/DHL', { fuel_pct: 36.25 });

  const sinFuel = (await J('POST', '/api/clientes', { nombre: 'SIN FUEL', tarifa_pct: 0 })).body;
  const g = await J('PUT', `/api/clientes/${sinFuel.id}`, { fuel_pct_propio: 0, modo_tarifa: 'por_kg' });
  check('el fuel propio 0 % se guarda como 0 (no como vacío)', g.status === 200 && g.body.fuel_pct_propio === 0, JSON.stringify(g.body && g.body.fuel_pct_propio));
  await J('PUT', `/api/clientes/${sinFuel.id}/tarifa-kg`, { servicio: 'UPS_EXP', tipo: 'export', zona: null, precio_kg: KG });
  const normal = (await J('POST', '/api/clientes', { nombre: 'NORMAL', tarifa_pct: 50 })).body;

  // El envío de referencia: 20 kg a Estados Unidos por UPS Expedited, hoy.
  const PF = 20, FECHA = '2026-12-01';
  const motor = (fuelPct, extra = {}) => core.cotizarServicio('UPS_EXP', {
    pais: 'Estados Unidos', tipo: 'export', pf: PF, fob: 0, fuelPct, profitPct: 0, fecha: FECHA,
    bultosProc: [{ num: 1, pr: PF, pv: 7.2, pf: PF, l: 40, a: 30, al: 30, dims: [40, 30, 30] }], ...extra,
  });
  const costoReal = r2(motor(FUEL).total);                      // lo que nos cobra UPS, con fuel
  // Venta: kilos × precio + el surge CON el fuel de la compra adentro + el resto de los recargos.
  const ventaSinFuel = r2(motor(0, { precioKgVenta: KG, surgeConFuelPct: FUEL }).total);
  const surge = r2(motor(FUEL).surge);                           // el surge pelado, el del costo
  const surgeConFuel = r2(surge + r2(surge * FUEL / 100));
  const otrosRecargos = r2(motor(0).total - motor(0).fleteBase - surge);
  check('la referencia tiene sentido: venta = kilos × precio + surge con su fuel + otros recargos',
    costoReal > r2(motor(0).total) && surge > 0 && igual(ventaSinFuel, KG * PF + surgeConFuel + otrosRecargos),
    `costo ${costoReal} · venta ${ventaSinFuel} · surge ${surge} → ${surgeConFuel}`);
  check('sin el parámetro nuevo, el motor da lo de siempre (surge pelado)',
    r2(motor(0, { precioKgVenta: KG }).total) === r2(KG * PF + surge + otrosRecargos) && motor(FUEL, { surgeConFuelPct: FUEL }).total === motor(FUEL).total,
    `${motor(0, { precioKgVenta: KG }).total}`);

  let n = 0;
  const alta = async (cid, extra = {}) => (await J('POST', '/api/envios', {
    cliente_id: cid, fecha: FECHA, courier: 'UPS', tipo_envio: 'exportacion',
    numero_guia: '1Z000FUELPROPIO' + String(++n).padStart(3, '0'),
    pais_destino: 'Estados Unidos', servicio_ups: 'UPS_EXP',
    peso_real: PF, largo: 40, ancho: 30, alto: 30, fob: 0, ...extra,
  })).body;
  const costoDe = (e) => r2((e.flete || 0) + (e.fuel || 0) + (e.seguro || 0) + (e.adicionales || 0));
  const filaSalidas = async (id) => {
    const b = (await J('GET', '/api/salidas?desde=2026-11-01&hasta=2026-12-31')).body;
    const rows = Array.isArray(b) ? b : (b.envios || b.rows || b.data || []);
    return rows.find((x) => x.id === id) || {};
  };

  console.log('\n1. La compra: siempre con nuestro fuel\n');

  const ref = await alta(normal.id, { fuel_origen: 'nova' });
  const e1 = await alta(sinFuel.id, { fuel_origen: 'nova', fuel_pct: FUEL });   // como lo manda Cargar envío
  check('cargado desde el formulario (Fuel Nova): el envío guarda el fuel de la compra', Number(e1.fuel_pct) === FUEL, String(e1.fuel_pct));
  check('y su costo es el mismo que el de cualquier cliente', igual(costoDe(e1), costoDe(ref)) && igual(costoDe(e1), costoReal), `${costoDe(e1)} vs ${costoDe(ref)} / ${costoReal}`);
  check('queda congelado que la VENTA va con 0 % de fuel', e1.fuel_pct_venta === 0, JSON.stringify(e1.fuel_pct_venta));
  check('el cliente normal no tiene fuel de venta propio (null)', ref.fuel_pct_venta === null || ref.fuel_pct_venta === undefined, JSON.stringify(ref.fuel_pct_venta));

  const e2 = await alta(sinFuel.id);                                             // importador / bot: sin fuente
  check('sin elegir fuente (importador, bot): la compra NO queda con el 0 % del cliente', Number(e2.fuel_pct) === FUEL && Number(e2.fuel) > 0, `${e2.fuel_pct}% · fuel ${e2.fuel}`);
  check('y la venta sí queda en 0 %', e2.fuel_pct_venta === 0, JSON.stringify(e2.fuel_pct_venta));

  console.log('\n2. La venta: con el fuel del cliente, sola\n');

  const qForm = (await J('POST', '/api/liquidaciones/cotizar', {
    cliente_id: sinFuel.id, pais: 'Estados Unidos', tipo: 'export', servicio: 'UPS_EXP', pesoFacturable: PF, fob: 0,
    fuelPct: FUEL, fuenteFuel: 'nova', profitManual: false, fecha: FECHA,
    bultos: [{ peso_real: PF, largo: 40, ancho: 30, alto: 30 }],
  })).body;
  check('Cargar envío con "Fuel Nova" elegido: la venta igual sale con 0 %', Number(qForm.fuel_aplicado) === 0 && qForm.fuel_origen === 'cliente', `${qForm.fuel_aplicado} (${qForm.fuel_origen})`);
  check('el precio es kilos × precio + surge con su fuel + recargos', igual(qForm.precioFinal, ventaSinFuel), `${qForm.precioFinal} vs ${ventaSinFuel}`);
  check('el surge que se le muestra ya trae el fuel adentro', igual(qForm.surge, surgeConFuel), `${qForm.surge} vs ${surgeConFuel}`);
  check('el flete de venta es kilos × precio justo', igual(qForm.flete_venta, KG * PF), String(qForm.flete_venta));
  check('el costo que informa es el real, con nuestro fuel', Number(qForm.fuel_costo_aplicado) === FUEL && igual(qForm.precioBase, costoReal), `${qForm.fuel_costo_aplicado}% · ${qForm.precioBase} vs ${costoReal}`);
  check('y la utilidad es venta − compra', igual(qForm.utilidad, ventaSinFuel - costoReal), `${qForm.utilidad} vs ${r2(ventaSinFuel - costoReal)}`);

  const qSal = (await J('POST', '/api/liquidaciones/cotizar', { envio_id: e1.id, pesoFacturable: PF, profitManual: false })).body;
  check('"Calcular venta" de Salidas da el mismo precio', igual(qSal.precioFinal, ventaSinFuel), `${qSal.precioFinal}`);
  check('con el mismo costo y la misma utilidad', igual(qSal.precioBase, costoReal) && igual(qSal.utilidad, qForm.utilidad), `${qSal.precioBase} · ${qSal.utilidad}`);

  console.log('\n3. Salidas: compra, venta y utilidad de verdad\n');

  const p = await J('PATCH', `/api/salidas/${e1.id}`, { total_cobrado: qSal.precioFinal });
  check('la venta se guarda', p.status === 200, JSON.stringify(p.body).slice(0, 160));
  const f1 = await filaSalidas(e1.id);
  check('compra = costo real', igual(f1.compra_total, costoReal), String(f1.compra_total));
  check('venta = precio sin fuel', igual(f1.venta_total, ventaSinFuel), String(f1.venta_total));
  check('utilidad = venta − compra (no inflada por el fuel)', igual(f1.profit, ventaSinFuel - costoReal), `${f1.profit} vs ${r2(ventaSinFuel - costoReal)}`);
  const vd = f1.venta_desglose || {};
  check('el reparto de la venta no tiene fuel', vd.fuel === 0, JSON.stringify(vd));
  check('el flete de la venta es kilos × precio, al centavo', vd.flete === KG * PF, String(vd.flete));
  check('el adicional es el surge con su fuel + los otros recargos', vd.adicional === r2(surgeConFuel + otrosRecargos), `${vd.adicional} vs ${r2(surgeConFuel + otrosRecargos)}`);

  console.log('\n4. La liquidación del cliente: sin fuel a la vista\n');

  const prev = (await J('POST', '/api/liquidaciones/preview', { cliente_id: sinFuel.id, envio_ids: [e1.id] })).body;
  const it = (prev.items || [])[0] || {};
  check('el ítem de la liquidación tiene fuel 0 y flete kilos × precio, al centavo', it.fuel === 0 && it.flete === KG * PF && it.total_usd === ventaSinFuel, JSON.stringify({ flete: it.flete, fuel: it.fuel, total: it.total_usd }));
  const rotulos = (it.adicional_detalle || []).map((d) => d.label).join(' | ');
  check('el surge se llama "Surge fee", sin "(con fuel)"', /Surge fee/.test(rotulos) && !/con fuel/i.test(rotulos), rotulos);
  const surgeLinea = (it.adicional_detalle || []).find((d) => d.tipo === 'surge') || {};
  check('y vale el surge con el fuel de la compra adentro', surgeLinea.monto === surgeConFuel, `${surgeLinea.monto} vs ${surgeConFuel}`);
  const { armarDocumento } = require('../src/services/liquidacion-documento');
  const doc = armarDocumento({ ...prev, cliente_nombre: 'SIN FUEL', tipo_cobro: 'S' });
  check('el papel muestra la columna FUEL, en cero', doc.columnas.some((c) => c.key === 'fuel') && doc.totales.fuel === 0, `${doc.columnas.map((c) => c.key).join(',')} · total fuel ${doc.totales.fuel}`);
  const liq = await J('POST', '/api/liquidaciones', { cliente_id: sinFuel.id, envio_ids: [e1.id], periodo_desde: '2026-12-01', periodo_hasta: '2026-12-31' });
  check('la liquidación se arma', liq.status === 201, JSON.stringify(liq.body).slice(0, 200));
  if (liq.status === 201) {
    for (const [nombre, url] of [['Excel', `/api/liquidaciones/${liq.body.id}/export`], ['PDF', `/api/liquidaciones/${liq.body.id}/export.pdf`]]) {
      const r = await fetch(BASE + url, { headers: H });
      const buf = Buffer.from(await r.arrayBuffer());
      check(`el ${nombre} se genera`, r.status === 200 && buf.length > 2000, `${r.status} · ${buf.length} bytes`);
      // Para mirar el papel a ojo: GUARDAR_EN=/una/carpeta node scripts/test-fuel-propio-venta.js
      if (process.env.GUARDAR_EN && r.status === 200) require('fs').writeFileSync(path.join(process.env.GUARDAR_EN, `liquidacion-sin-fuel.${nombre === 'PDF' ? 'pdf' : 'xlsx'}`), buf);
      if (nombre === 'Excel' && r.status === 200) {
        const ExcelJS = require('exceljs');
        const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
        const cab = []; wb.worksheets[0].getRow(7).eachCell((c) => cab.push(String(c.value)));
        check('la cabecera del Excel tiene FLETE, FUEL, SEGURO y TOTAL', cab.includes('FUEL') && cab.includes('FLETE') && cab.includes('SEGURO') && cab.includes('TOTAL USD'), cab.join(','));
      }
    }
  }
  // Un cliente con fuel: todo como siempre.
  const prevN = (await J('POST', '/api/liquidaciones/preview', { cliente_id: normal.id, envio_ids: [ref.id] })).body;
  await J('PATCH', `/api/salidas/${ref.id}`, { total_cobrado: 250 });
  const prevN2 = (await J('POST', '/api/liquidaciones/preview', { cliente_id: normal.id, envio_ids: [ref.id] })).body;
  const docN = armarDocumento({ ...prevN2, cliente_nombre: 'NORMAL', tipo_cobro: 'S' });
  check('un cliente con fuel conserva la columna FUEL', docN.columnas.some((c) => c.key === 'fuel') && Number(prevN2.items[0].fuel) > 0, `${prevN2.items[0].fuel} (antes de la venta: ${prevN.items && prevN.items[0] && prevN.items[0].fuel})`);
  const rotN = (prevN2.items[0].adicional_detalle || []).map((d) => d.label).join(' | ');
  check('y su surge sigue diciendo "(con fuel)"', /Surge fee \(con fuel\)/.test(rotN), rotN);

  console.log('\n5. Un envío vendido CON fuel antes del acuerdo\n');

  const despues = (await J('POST', '/api/clientes', { nombre: 'ACUERDA DESPUES', tarifa_pct: 0 })).body;
  await J('PUT', `/api/clientes/${despues.id}/tarifa-kg`, { servicio: 'UPS_EXP', tipo: 'export', zona: null, precio_kg: KG });
  const viejo = await alta(despues.id, { fuel_origen: 'nova', fuel_pct: FUEL });
  const qViejo = (await J('POST', '/api/liquidaciones/cotizar', { envio_id: viejo.id, pesoFacturable: PF, profitManual: false })).body;
  check('antes del acuerdo se le cotiza con fuel', Number(qViejo.fuel_aplicado) === FUEL && qViejo.precioFinal > ventaSinFuel, `${qViejo.fuel_aplicado}% · ${qViejo.precioFinal}`);
  await J('PATCH', `/api/salidas/${viejo.id}`, { total_cobrado: qViejo.precioFinal });
  await J('PUT', `/api/clientes/${despues.id}`, { fuel_pct_propio: 0 });
  const fv1 = await filaSalidas(viejo.id);
  check('al ponerle fuel 0 % al cliente, la venta ya cargada NO cambia', igual(fv1.venta_total, qViejo.precioFinal), String(fv1.venta_total));
  check('y su reparto sigue mostrando el fuel que se cobró', Number((fv1.venta_desglose || {}).fuel) > 0 && igual((fv1.venta_desglose || {}).flete, KG * PF), JSON.stringify(fv1.venta_desglose));
  const qNuevo = (await J('POST', '/api/liquidaciones/cotizar', { envio_id: viejo.id, pesoFacturable: PF, profitManual: false })).body;
  check('"Calcular venta" ahora propone el precio sin fuel', igual(qNuevo.precioFinal, ventaSinFuel), String(qNuevo.precioFinal));
  await J('PATCH', `/api/salidas/${viejo.id}`, { total_cobrado: qNuevo.precioFinal });
  const fv2 = await filaSalidas(viejo.id);
  check('al guardar el precio nuevo, el reparto queda sin fuel', (fv2.venta_desglose || {}).fuel === 0 && igual((fv2.venta_desglose || {}).flete, KG * PF), JSON.stringify(fv2.venta_desglose));
  check('y la compra no se movió', igual(fv2.compra_total, costoReal) && igual(fv1.compra_total, costoReal), `${fv1.compra_total} → ${fv2.compra_total}`);

  console.log('\n6. Para un cliente sin fuel propio no cambia nada\n');

  const qN = (await J('POST', '/api/liquidaciones/cotizar', {
    cliente_id: normal.id, pais: 'Estados Unidos', tipo: 'export', servicio: 'UPS_EXP', pesoFacturable: PF, fob: 0,
    fuelPct: FUEL, fuenteFuel: 'nova', profitManual: false, fecha: FECHA,
    bultos: [{ peso_real: PF, largo: 40, ancho: 30, alto: 30 }],
  })).body;
  const esperadoN = r2(motor(FUEL, { profitPct: 50 }).total);
  check('el precio es el de siempre (flete + 50 %, con fuel)', igual(qN.precioFinal, esperadoN), `${qN.precioFinal} vs ${esperadoN}`);
  check('venta y compra usan el mismo fuel', Number(qN.fuel_aplicado) === FUEL && Number(qN.fuel_costo_aplicado) === FUEL, `${qN.fuel_aplicado} / ${qN.fuel_costo_aplicado}`);
  check('costo + utilidad = precio, como siempre', igual(qN.precioBase + qN.utilidad, qN.precioFinal) && igual(qN.precioBase, costoReal), `${qN.precioBase} + ${qN.utilidad}`);
  const manual = await alta(normal.id, { fuel_origen: 'manual', fuel_pct: 12 });
  check('"A mano" sigue respetando el número escrito', Number(manual.fuel_pct) === 12 && manual.fuel_origen === 'manual', `${manual.fuel_pct} (${manual.fuel_origen})`);

  console.log('\n' + '─'.repeat(60));
  console.log(`${ok} pasaron · ${fail} fallaron`);
  matarSrv();
  await esperarSrvMuerto();
  process.exitCode = fail === 0 ? 0 : 1;
  setTimeout(() => process.exit(fail === 0 ? 0 : 1), 3000).unref();
}

main().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
