#!/usr/bin/env node
/**
 * test-gogreen-venta.js — GoGreen de DHL desde que DHL dejó de cobrarlo (15/12/2026).
 *
 * Felipe, 15/12/2026: "el GoGreen no se nos cobra más en ninguna tarifa, pero nosotros lo
 * vamos a estar cobrando para los envíos de menos de 50 kg".
 *
 *   1. COMPRA: un envío DHL nuevo se congela SIN GoGreen en el costo.
 *   2. VENTA: al cliente se le sigue cobrando (envios.gogreen_venta) y aparece como
 *      "GoGreen" en el Adicional de Salidas y de la liquidación; el flete no lo absorbe.
 *   3. Un envío con fecha de cuando DHL lo facturaba (hasta el 26/10/2026) queda como
 *      siempre: GoGreen en el costo y gogreen_venta en 0 (no se duplica).
 *   4. Recalcular + guardar en Salidas conserva la foto. Arriba de 50 kg no hay GoGreen.
 *
 *   cd backend && node scripts/test-gogreen-venta.js
 */

const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');

const PORT = process.env.PORT_TEST || 3961;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_gogreen_venta.db';
const TOKEN = 'token-test-gogreen-venta';

let ok = 0, fail = 0;
function check(nombre, cond, detalle = '') {
  if (cond) { ok++; console.log(`  ✓ ${nombre}`); }
  else { fail++; console.log(`  ✗ ${nombre}${detalle ? '  → ' + detalle : ''}`); }
}
const r2 = (n) => Math.round(n * 100) / 100;

async function main() {
  prepararDb(DB);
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
  const H = { 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` };
  const j = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
  const NUEVA = '2026-12-15', VIEJA = '2026-10-20';
  const cerca = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;

  const cli = await j(await fetch(BASE + '/api/clientes', {
    method: 'POST', headers: H, body: JSON.stringify({ nombre: 'GOGREEN VENTA', tarifa_pct: 50, tipo_cobro: 'S' }),
  }));
  const alta = async (fecha, guia, bulto, total) => j(await fetch(BASE + '/api/envios', {
    method: 'POST', headers: H,
    body: JSON.stringify({ cliente_id: cli.id, fecha, courier: 'DHL', tipo_envio: 'exportacion', numero_guia: guia,
      pais_destino: 'Brasil', fob: 0, total_cobrado: total, bultos: [bulto] }),
  }));
  const salida = async (id) => {
    const lista = await j(await fetch(BASE + '/api/salidas?desde=2026-10-01&hasta=2026-12-31', { headers: H }));
    const filas = Array.isArray(lista) ? lista : (lista.envios || lista.items || lista.rows || []);
    return filas.find((e) => e.id === id);
  };

  console.log('\n1. Envío DHL nuevo de 10 kg: la compra va sin GoGreen\n');
  const n = await alta(NUEVA, 'DHLGG00000001', { peso_real: 10, largo: 30, ancho: 20, alto: 20 }, 300);
  check('se cargó', !!n.id, JSON.stringify(n).slice(0, 160));
  const exN = JSON.parse(n.extras_json || '[]');
  check('el costo congelado NO tiene renglón de GoGreen', !exN.some((x) => x.tipo === 'gogreen'), JSON.stringify(exN.map((x) => x.tipo)));
  check('gogreen_venta = 0,98 × 10 kg = 9,80', cerca(n.gogreen_venta, 9.80), String(n.gogreen_venta));
  const sumaEx = r2(exN.reduce((s, x) => s + Number(x.monto), 0));
  check('adicionales (costo) = suma de los recargos de compra, sin los 9,80', cerca(n.adicionales || 0, sumaEx), `${n.adicionales} vs ${sumaEx}`);

  console.log('\n2. La venta lo sigue mostrando: Salidas y liquidación\n');
  const sN = await salida(n.id);
  check('Salidas devuelve el envío con su desglose de venta', !!(sN && sN.venta_desglose), JSON.stringify(sN).slice(0, 120));
  if (sN && sN.venta_desglose) {
    const vd = sN.venta_desglose;
    check('Salidas: el Adicional de la venta incluye los 9,80', cerca(vd.adicional, r2((n.adicionales || 0) + 9.80)) || vd.adicional >= 9.80 - 0.011, `${vd.adicional}`);
    check('Salidas: flete + fuel + seguro + adicional = total cobrado', cerca(vd.flete + vd.fuel + vd.seguro + vd.adicional, 300), JSON.stringify(vd));
    check('Salidas: los extracargos de COMPRA no muestran GoGreen', !(sN.extras || []).some((x) => x.tipo === 'gogreen'));
  }
  const prev = await j(await fetch(BASE + '/api/liquidaciones/preview', {
    method: 'POST', headers: H, body: JSON.stringify({ cliente_id: cli.id, envio_ids: [n.id] }),
  }));
  const itN = (prev.items || []).find((i) => i.envio_id === n.id);
  check('la liquidación trae el ítem', !!itN, JSON.stringify(prev).slice(0, 160));
  if (itN) {
    const gg = (itN.adicional_detalle || []).find((d) => d.tipo === 'gogreen');
    check('liquidación: renglón "GoGreen" de 9,80 en el Adicional', gg && gg.label === 'GoGreen' && cerca(gg.monto, 9.80), JSON.stringify(itN.adicional_detalle));
    const suma = r2((itN.adicional_detalle || []).reduce((s, d) => s + d.monto, 0));
    check('liquidación: el detalle suma la columna Adicional', cerca(suma, itN.adicional), `${suma} vs ${itN.adicional}`);
    check('liquidación: flete + fuel + seguro + adicional = 300', cerca(itN.flete + itN.fuel + itN.seguro + itN.adicional, 300));
    const costo = r2((n.flete || 0) + (n.fuel || 0) + (n.seguro || 0) + (n.adicionales || 0));
    check('la utilidad cuenta el GoGreen como ganancia (300 − costo sin GoGreen)', cerca(itN.utilidad_usd, r2(300 - costo)), `${itN.utilidad_usd} vs ${r2(300 - costo)}`);
  }

  console.log('\n3. Envío del 20/10 (DHL todavía lo facturaba): queda como siempre\n');
  const v = await alta(VIEJA, 'DHLGG00000002', { peso_real: 10, largo: 30, ancho: 20, alto: 20 }, 300);
  const exV = JSON.parse(v.extras_json || '[]');
  const ggV = exV.find((x) => x.tipo === 'gogreen');
  check('el costo congelado SÍ tiene el GoGreen de 9,80', ggV && cerca(ggV.monto, 9.80), JSON.stringify(exV));
  check('gogreen_venta = 0 (no se cuenta dos veces)', Number(v.gogreen_venta) === 0, String(v.gogreen_venta));
  check('el costo del viejo es el del nuevo + 9,80', cerca((v.adicionales || 0) - (n.adicionales || 0), 9.80) && cerca(v.flete, n.flete), `${v.adicionales} vs ${n.adicionales}`);
  const sV = await salida(v.id);
  if (sN && sV && sN.venta_desglose && sV.venta_desglose) {
    check('y la VENTA de los dos reparte igual (mismo flete, mismo adicional)',
      cerca(sN.venta_desglose.flete, sV.venta_desglose.flete) && cerca(sN.venta_desglose.adicional, sV.venta_desglose.adicional),
      `${JSON.stringify(sN.venta_desglose)} vs ${JSON.stringify(sV.venta_desglose)}`);
  } else check('y la VENTA de los dos reparte igual', false, 'sin desglose');

  console.log('\n4. Recalcular y guardar en Salidas; más de 50 kg\n');
  const rec = await j(await fetch(BASE + `/api/salidas/${n.id}/recalcular`, { method: 'POST', headers: H, body: JSON.stringify({}) }));
  check('Recalcular devuelve gogreen_venta 9,80 y ningún GoGreen de compra', cerca(rec.gogreen_venta, 9.80) && !(rec.extras || []).some((x) => x.tipo === 'gogreen'), JSON.stringify(rec).slice(0, 200));
  const pat = await fetch(BASE + `/api/salidas/${n.id}`, { method: 'PATCH', headers: H,
    body: JSON.stringify({ flete: rec.flete, seguro: rec.seguro, fuel: rec.fuel, adicionales: rec.adicionales, extras_json: rec.extras, tarifa_50: rec.tarifa_50, gogreen_venta: rec.gogreen_venta }) });
  check('el guardado después de Recalcular responde bien', pat.status === 200, String(pat.status));
  const sN2 = await salida(n.id);
  check('y el envío conserva gogreen_venta 9,80', sN2 && cerca(sN2.gogreen_venta, 9.80), String(sN2 && sN2.gogreen_venta));
  const basura = await fetch(BASE + `/api/salidas/${n.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ gogreen_venta: 'x', observaciones: 'prueba' }) });
  const sN3 = await salida(n.id);
  check('un gogreen_venta inválido se descarta sin tocar la columna', basura.status === 200 && sN3 && cerca(sN3.gogreen_venta, 9.80), `${basura.status} / ${sN3 && sN3.gogreen_venta}`);

  const g = await alta(NUEVA, 'DHLGG00000003', { peso_real: 60, largo: 50, ancho: 40, alto: 30 }, 900);
  check('60 kg a Brasil: sin GoGreen en la compra y sin GoGreen al cliente', Number(g.gogreen_venta) === 0 && !JSON.parse(g.extras_json || '[]').some((x) => x.tipo === 'gogreen'), `${g.gogreen_venta}`);
  check('y va por la cuenta de siempre, que sin GoGreen es la más barata en zona 1', Number(g.tarifa_50) === 0, String(g.tarifa_50));
  const u = await j(await fetch(BASE + '/api/envios', { method: 'POST', headers: H,
    body: JSON.stringify({ cliente_id: cli.id, fecha: NUEVA, courier: 'UPS', servicio_ups: 'UPS_EXP', tipo_envio: 'exportacion', numero_guia: '1Z000GG0000000001',
      pais_destino: 'Brasil', fob: 0, total_cobrado: 300, bultos: [{ peso_real: 10, largo: 30, ancho: 20, alto: 20 }] }) }));
  check('un envío UPS no tiene GoGreen de venta', Number(u.gogreen_venta) === 0, String(u.gogreen_venta));

  matarSrv();
  console.log('\n' + '─'.repeat(60));
  console.log(`${ok} pasaron · ${fail} fallaron`);
  await esperarSrvMuerto();
  process.exitCode = (fail === 0 ? 0 : 1);
  setTimeout(() => process.exit((fail === 0 ? 0 : 1)), 3000).unref();
}

main().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
