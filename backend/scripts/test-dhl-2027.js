#!/usr/bin/env node
/**
 * test-dhl-2027.js — las tablas DHL 2027 del motor (rigen desde el 01/01/2027).
 *
 * Valores copiados a mano de los cuatro PDF de DHL (tarifas-2027/). Además: hasta el
 * 31/12/2026 el motor sigue dando la tarifa 2026, las +50 son kilos × valor por kilo, y la
 * suba contra 2026 es la medida el 11/12 y el 17/12 (no se coló una tabla equivocada).
 *
 *   cd backend && node scripts/test-dhl-2027.js
 */
const C = require('../../shared/cotizador/cotizador-core.js');

let ok = 0, fail = 0;
function check(n, c, d) { if (c) { ok++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n}${d ? '  → ' + d : ''}`); } }
const cerca = (a, b) => Math.abs(a - b) < 0.006;
const P = { 1: 'Brasil', 2: 'Colombia', 3: 'Estados Unidos', 4: 'España', 5: 'China', 6: 'Australia' };
const q = (tipo, zona, pf, fecha, contenido = 'paquete') => C.cotizarServicio('DHL', { pais: P[zona], tipo, pf, fob: 0, fuelPct: 34.75, profitPct: 0, paraCosto: true, contenido, bultosProc: [{ dims: [10, 10, 10], pr: pf, pf }], fecha });
const flete = (...a) => q(...a).fleteBase;

console.log('\n1. Fecha de corte\n');
check('la tarifa DHL 2027 rige desde el 01/01/2027', C.DHL_2027_DESDE === '2027-01-01' && C.dhl2027('2027-01-01') && !C.dhl2027('2026-12-31'));
check('los países de prueba están en las zonas 1 a 6', [1, 2, 3, 4, 5, 6].every((z) => C.resolverZona(P[z], 'DHL', 'export') === z));
check('31/12/2026: expo 5 kg zona 1 sigue en 49,69 (2026)', cerca(flete('export', 1, 5, '2026-12-31'), 49.69), String(flete('export', 1, 5, '2026-12-31')));
check('01/01/2027: expo 5 kg zona 1 pasa a 52,85', cerca(flete('export', 1, 5, '2027-01-01'), 52.85), String(flete('export', 1, 5, '2027-01-01')));

console.log('\n2. Exportación, cuenta de siempre (valores del PDF)\n');
for (const [kg, z, v] of [[0.5, 1, 26.39], [0.5, 3, 30.59], [0.5, 4, 39.06], [0.5, 5, 45.57], [5, 3, 66.64], [5, 4, 84.28], [5, 5, 96.11], [10, 1, 75.95], [10, 3, 96.04], [10, 4, 126.28], [10, 5, 145.11], [10.5, 1, 77.84], [20, 2, 124.81], [30, 1, 151.55], [30, 3, 194.04], [30, 4, 246.68], [30, 5, 289.31], [32, 2, 182.49], [50, 1, 231.35], [50, 3, 307.44], [50, 4, 386.68], [50, 5, 453.11]]) {
  check(`expo ${kg} kg zona ${z} = ${v}`, cerca(flete('export', z, kg, '2027-01-01'), v), String(flete('export', z, kg, '2027-01-01')));
}
check('expo 10,2 kg paga la fila de 10,5', cerca(flete('export', 1, 10.2, '2027-01-01'), 77.84));
check('expo 301 kg zona 1 = fila de 300 + 4,55 (por kilo 2027)', cerca(flete('export', 1, 301, '2027-01-01'), flete('export', 1, 300, '2027-01-01') + 4.55), String(flete('export', 1, 301, '2027-01-01')));
check('valores por kilo de más de 300 kg', JSON.stringify(C.DHL_E_PK_300_27) === JSON.stringify([4.55, 5.81, 6.65, 8.05, 9.31, 10.15]));

console.log('\n3. Documentos\n');
for (const [tipo, kg, z, v] of [['export', 0.5, 1, 17.29], ['export', 0.5, 4, 26.18], ['export', 1, 3, 26.04], ['export', 2, 2, 37.10], ['export', 2, 6, 55.86], ['import', 0.5, 1, 21.35], ['import', 1, 5, 63.07], ['import', 2, 6, 89.04]]) {
  check(`documento ${tipo} ${kg} kg zona ${z} = ${v}`, cerca(flete(tipo, z, kg, '2027-01-01', 'documento'), v), String(flete(tipo, z, kg, '2027-01-01', 'documento')));
}
check('un "documento" de más de 2 kg paga como paquete', cerca(flete('export', 1, 5, '2027-01-01', 'documento'), 52.85));

console.log('\n4. Cuentas +50 e importación\n');
check('valores por kilo expo +50 = 4,69 · 5,33 · 6,42 · 7,06 · 8,03 · 8,99', JSON.stringify(C.DHL_E_50_PK_27) === JSON.stringify([4.69, 5.33, 6.42, 7.06, 8.03, 8.99]));
check('valores por kilo impo +50 = 4,88 · 6,23 · 7,22 · 8,67 · 10,66 · 12,58', JSON.stringify(C.DHL_I_BIG_PK_27) === JSON.stringify([4.88, 6.23, 7.22, 8.67, 10.66, 12.58]));
{
  let mal = 0;
  for (let kg = 51; kg <= 300; kg++) for (let z = 1; z <= 6; z++) if (!cerca(flete('import', z, kg, '2027-01-01'), kg * C.DHL_I_BIG_PK_27[z - 1])) mal++;
  check('impo de 51 a 300 kg = kilos × valor por kilo (1.500 celdas)', mal === 0, `${mal} distintas`);
}
check('impo 60 kg zona 5 = 60 × 10,66 = 639,60', cerca(flete('import', 5, 60, '2027-01-01'), 639.6), String(flete('import', 5, 60, '2027-01-01')));
check('impo 10 kg zona 4 (cuenta de siempre) = ' + C.DHL_I_PKG_27[19][4], cerca(flete('import', 4, 10, '2027-01-01'), C.DHL_I_PKG_27[19][4]) && C.DHL_I_PKG_27[19][0] === 10);
// Sin GoGreen en la compra: en zonas 1 y 3 gana la cuenta de siempre; en 4, 5 y 6 la +50.
{
  const e60 = [1, 2, 3, 4, 5, 6].map((z) => q('export', z, 60, '2027-01-01'));
  check('expo 60 kg: zonas 1 y 3 por la cuenta de siempre; 2, 4, 5 y 6 por la +50', JSON.stringify(e60.map((r) => !!r.tarifa50)) === JSON.stringify([false, true, false, true, true, true]), JSON.stringify(e60.map((r) => !!r.tarifa50)));
  check('expo 60 kg zona 4 = 60 × 7,06 = 423,60', cerca(e60[3].fleteBase, 423.6), String(e60[3].fleteBase));
  check('expo 100 kg zona 2 ya va por la cuenta de siempre (más barata desde 77 kg)', q('export', 2, 100, '2027-01-01').tarifa50 === false && q('export', 2, 76, '2027-01-01').tarifa50 === true && q('export', 2, 77, '2027-01-01').tarifa50 === false);
}

console.log('\n5. La suba contra 2026 es la medida\n');
{
  const st = (tipo, pesos, contenido) => { let s = 0, n = 0, mn = 9, mx = -9; for (const w of pesos) for (let z = 1; z <= 6; z++) { const r = flete(tipo, z, w, '2027-01-01', contenido) / flete(tipo, z, w, '2026-12-31', contenido) - 1; s += r; n++; mn = Math.min(mn, r); mx = Math.max(mx, r); } return [s / n * 100, mn * 100, mx * 100]; };
  const bajo = []; for (let p = 0.5; p <= 30; p += 0.5) bajo.push(p); for (let p = 31; p <= 50; p++) bajo.push(p);
  const e = st('export', bajo), i = st('import', bajo), de = st('export', [0.5, 1, 1.5, 2], 'documento'), di = st('import', [0.5, 1, 1.5, 2], 'documento');
  check(`paquetes expo hasta 50 kg: entre 5,4 y 7,8 % (${e[1].toFixed(2)} a ${e[2].toFixed(2)})`, e[1] > 5.4 && e[2] < 7.8 && e[0] > 6.5 && e[0] < 7);
  check(`paquetes impo hasta 50 kg: 6,74 % promedio (${i[0].toFixed(2)})`, Math.abs(i[0] - 6.74) < 0.01 && i[1] > 6.2 && i[2] < 7.5);
  check(`documentos expo: 8,10 % promedio (${de[0].toFixed(2)})`, Math.abs(de[0] - 8.10) < 0.01);
  check(`documentos impo: 6,90 % promedio (${di[0].toFixed(2)})`, Math.abs(di[0] - 6.90) < 0.01);
  const alto = []; for (let p = 51; p <= 300; p++) alto.push(p);
  const ia = st('import', alto);
  check(`impo de más de 50 kg: 7,0 % (${ia[1].toFixed(2)} a ${ia[2].toFixed(2)})`, ia[1] > 6.95 && ia[2] < 7.05);
}
check('ninguna tabla 2027 baja al subir el peso', [C.DHL_E_PKG_27, C.DHL_E_PKG_BIG_27, C.DHL_I_PKG_27, C.DHL_I_PKG_MED_27].every((t) => t.every((r, k) => k === 0 || r.slice(1).every((v, z) => v >= t[k - 1][z + 1]))));
check('cantidad de filas: expo 20 + 310, impo 20 + 60, +50 de impo 250', C.DHL_E_PKG_27.length === 20 && C.DHL_E_PKG_BIG_27.length === 310 && C.DHL_I_PKG_27.length === 20 && C.DHL_I_PKG_MED_27.length === 60 && C.DHL_I_BIG_27.length === 250);

console.log('\n' + '─'.repeat(60));
console.log(`${ok} pasaron · ${fail} fallaron`);
process.exit(fail === 0 ? 0 : 1);
