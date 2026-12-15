#!/usr/bin/env node
/**
 * test-ups-2027.js — tarifario UPS 2027, vigente desde el 20/12/2026 (cargado el 15/12/2026).
 *
 * Fuente: "UPS - AR Tarifario 2027 - Exportación e Importación.xlsx" y "UPS - Expo España e
 * Italia - SAVER 10-12-26.xlsx" (proyecto: tarifas-2027/), columnas "Tarifario Líquido".
 *
 *   1. Celdas copiadas a mano del Excel (lista × (1 − descuento)).
 *   2. El aumento contra 2026 es parejo: expo +6,00 %, impo +5,00 %, España/Italia +6,00 %.
 *   3. La fecha manda: hasta el 19/12/2026 se cotiza con 2026, desde el 20/12 con 2027.
 *   4. Arriba de 31,5 kg: valor por kilo y mínimo nuevos.
 *
 *   cd backend && node scripts/test-ups-2027.js
 */
const C = require('../../shared/cotizador/cotizador-core.js');
let ok = 0, fail = 0;
function check(nombre, cond, detalle = '') {
  if (cond) { ok++; console.log(`  ✓ ${nombre}`); }
  else { fail++; console.log(`  ✗ ${nombre}${detalle ? '  → ' + detalle : ''}`); }
}
const cerca = (a, b, tol = 0.0051) => Math.abs(a - b) <= tol;
const fila = (t, kg) => t.find((x) => x[0] === kg);

console.log('\n1. Celdas del Excel (lista × (1 − descuento))\n');
// [tabla, kg, zona, lista 2027, descuento]
const CELDAS = [
  ['UPS_E_LIQD_27', 0.5, 1, 174.1, 0.89], ['UPS_E_LIQD_27', 1, 2, 238.5, 0.89], ['UPS_E_LIQD_27', 1.5, 3, 265.6, 0.89],
  ['UPS_E_LIQD_27', 31.5, 1, 917.0, 0.89], ['UPS_E_LIQD_27', 31.5, 6, 1952.8, 0.89],
  ['UPS_I_LIQD_27', 0.5, 1, 145.5, 0.75], ['UPS_I_LIQD_27', 0.5, 3, 237.0, 0.84], ['UPS_I_LIQD_27', 1.5, 2, 233.3, 0.75],
  ['UPS_SE_LIQD_27', 0.5, 1, 184.9, 0.85], ['UPS_SI_LIQD_27', 0.5, 1, 155.1, 0.75], ['UPS_SI_LIQD_27', 1, 4, 324.6, 0.83],
];
for (const [t, kg, z, lista, d] of CELDAS) {
  const v = fila(C[t], kg)[z];
  check(`${t} ${kg} kg zona ${z} = ${lista} × ${(1 - d).toFixed(2)}`, cerca(v, lista * (1 - d), 0.06), `${v} vs ${(lista * (1 - d)).toFixed(3)}`);
}
check('Expedited expo 0,5 kg zona 1 = 19,151', fila(C.UPS_E_LIQD_27, 0.5)[1] === 19.151, String(fila(C.UPS_E_LIQD_27, 0.5)[1]));
check('Saver impo 0,5 kg zona 1 = 38,775', cerca(fila(C.UPS_SI_LIQD_27, 0.5)[1], 38.775), String(fila(C.UPS_SI_LIQD_27, 0.5)[1]));
check('Saver España 0,5 kg = 42,68 e Italia = 36,99', fila(C.UPS_SAVER_ES_IT_27, 0.5)[1] === 42.68 && fila(C.UPS_SAVER_ES_IT_27, 0.5)[2] === 36.99);
check('Saver España 31,5 kg = 244,55 e Italia = 211,94', fila(C.UPS_SAVER_ES_IT_27, 31.5)[1] === 244.55 && fila(C.UPS_SAVER_ES_IT_27, 31.5)[2] === 211.94);
check('por kilo España 6,65 e Italia 5,77', C.UPS_SAVER_ES_PK_27 === 6.65 && C.UPS_SAVER_IT_PK_27 === 5.77);

console.log('\n2. El aumento contra 2026 es parejo\n');
const rango = (n, v) => {
  let min = 9, max = -9, celdas = 0;
  n.forEach((r) => { const o = v.find((x) => x[0] === r[0]); for (let i = 1; i < r.length; i++) { const p = (r[i] / o[i] - 1) * 100; min = Math.min(min, p); max = Math.max(max, p); celdas++; } });
  return { min, max, celdas };
};
for (const [nom, n, v, esp] of [
  ['Expedited expo', C.UPS_E_LIQD_27, C.UPS_E_LIQD, 6], ['Saver expo', C.UPS_SE_LIQD_27, C.UPS_SE_LIQD, 6],
  ['Expedited impo', C.UPS_I_LIQD_27, C.UPS_I_LIQD, 5], ['Saver impo', C.UPS_SI_LIQD_27, C.UPS_SI_LIQD, 5],
  ['Saver España e Italia', C.UPS_SAVER_ES_IT_27, C.UPS_SAVER_ES_IT, 6],
]) {
  const r = rango(n, v);
  check(`${nom}: ${r.celdas} celdas, todas entre ${esp - 0.03} y ${esp + 0.03} %`, n.length === 63 && v.length === 63 && r.min >= esp - 0.03 && r.max <= esp + 0.03, `${r.min.toFixed(3)} a ${r.max.toFixed(3)}`);
}
for (const [nom, n, v] of [['Expedited expo', C.UPS_E_LIQD_27, C.UPS_E_MN_27], ['Expedited impo', C.UPS_I_LIQD_27, C.UPS_I_MN_27], ['Saver expo', C.UPS_SE_LIQD_27, C.UPS_SE_MN_27], ['Saver impo', C.UPS_SI_LIQD_27, C.UPS_SI_MN_27]]) {
  check(`${nom}: el mínimo de más de 31,5 kg es el precio de 31,5 kg`, v.every((m, i) => cerca(m, fila(n, 31.5)[i + 1])), JSON.stringify(v));
}
check('ninguna tabla baja al subir el peso', [C.UPS_E_LIQD_27, C.UPS_I_LIQD_27, C.UPS_SE_LIQD_27, C.UPS_SI_LIQD_27, C.UPS_SAVER_ES_IT_27].every((t) => t.every((r, j) => j === 0 || r.slice(1).every((x, i) => x >= t[j - 1][i + 1]))));

console.log('\n3. La fecha manda\n');
const flete = (servicio, pais, tipo, kg, fecha) => C.cotizarServicio(servicio, { pais, tipo, pf: kg, fob: 0, fuelPct: 0, profitPct: 0, bultosProc: [{ dims: [10, 10, 10], pr: kg, pf: kg }], fecha }).fleteBase;
check('19/12/2026: Expedited a EE.UU. 10 kg con la tabla 2026', cerca(flete('UPS_EXP', 'Estados Unidos', 'export', 10, '2026-12-19'), fila(C.UPS_E_LIQD, 10)[C.ZONAS_UPS['Estados Unidos']]));
check('20/12/2026: la misma cotización con la tabla 2027', cerca(flete('UPS_EXP', 'Estados Unidos', 'export', 10, '2026-12-20'), fila(C.UPS_E_LIQD_27, 10)[C.ZONAS_UPS['Estados Unidos']]));
check('Saver a España 10 kg: 123,96 el 19/12 y 131,40 el 20/12', cerca(flete('UPS_SAV', 'España', 'export', 10, '2026-12-19'), 123.96) && cerca(flete('UPS_SAV', 'España', 'export', 10, '2026-12-20'), 131.40),
  `${flete('UPS_SAV', 'España', 'export', 10, '2026-12-19')} / ${flete('UPS_SAV', 'España', 'export', 10, '2026-12-20')}`);
check('Saver impo de China 10 kg sube 5 %', cerca(flete('UPS_SAV', 'China', 'import', 10, '2026-12-20') / flete('UPS_SAV', 'China', 'import', 10, '2026-12-19'), 1.05, 0.0003));
check('una fecha de 2027 usa 2027', cerca(flete('UPS_EXP', 'Brasil', 'export', 5, '2027-03-01'), fila(C.UPS_E_LIQD_27, 5)[C.ZONAS_UPS['Brasil']]));
check('un envío de septiembre recalculado no cambia de tarifa', cerca(flete('UPS_SAV', 'Italia', 'export', 20, '2026-09-10'), fila(C.UPS_SAVER_ES_IT, 20)[2]));
check('tablasUPS devuelve 2026 antes y 2027 después', C.tablasUPS('S', 'import', '2026-12-19').liqd === C.UPS_SI_LIQD && C.tablasUPS('S', 'import', '2026-12-20').liqd === C.UPS_SI_LIQD_27
  && C.tablasUPS('E', 'export', '2026-12-19').pk === C.UPS_E_PK && C.tablasUPS('E', 'export', '2026-12-20').mn === C.UPS_E_MN_27);

console.log('\n4. Más de 31,5 kg\n');
const zBR = C.ZONAS_UPS['Brasil'];
check('Expedited a Brasil 80 kg = 80 × valor por kilo 2027', cerca(flete('UPS_EXP', 'Brasil', 'export', 80, '2026-12-20'), 80 * C.UPS_E_PK_27[zBR - 1]), String(flete('UPS_EXP', 'Brasil', 'export', 80, '2026-12-20')));
check('Expedited a Brasil 33 kg paga el mínimo (el precio de 31,5 kg)', cerca(flete('UPS_EXP', 'Brasil', 'export', 33, '2026-12-20'), C.UPS_E_MN_27[zBR - 1]));
check('valor por kilo Expedited expo 2027 zona 1 = 25,15 × 0,11 = 2,7665', C.UPS_E_PK_27[0] === 2.7665);
check('valor por kilo Saver impo 2027 zona 1 = 38,85 × 0,25 = 9,7125', C.UPS_SI_PK_27[0] === 9.7125);
check('Saver a España 40 kg = 244,55 + 8,5 × 6,65', cerca(flete('UPS_SAV', 'España', 'export', 40, '2026-12-20'), 244.55 + 8.5 * 6.65));

console.log('\n5. Cotizador web: 7 % final en UPS desde el 20/12\n');
{
  const { gananciaUps2027 } = require('../src/services/cotizador-web.service');
  check('antes del 20/12 la ganancia de UPS es la de Configuración', gananciaUps2027('UPS_EXP', 'export', 40, '2026-12-19') === 40 && gananciaUps2027('UPS_SAV', 'import', 40, '2026-12-19') === 40);
  check('desde el 20/12: 40 % pasa a 41,32 % en expo y 42,67 % en impo', gananciaUps2027('UPS_EXP', 'export', 40, '2026-12-20') === 41.32 && gananciaUps2027('UPS_SAV', 'import', 40, '2026-12-20') === 42.67,
    `${gananciaUps2027('UPS_EXP', 'export', 40, '2026-12-20')} / ${gananciaUps2027('UPS_SAV', 'import', 40, '2026-12-20')}`);
  check('DHL no cambia nunca', gananciaUps2027('DHL', 'export', 40, '2026-12-20') === 40 && gananciaUps2027('DHL', 'import', 40, '2027-02-01') === 40);
  const precio = (g, fecha) => C.cotizarServicio('UPS_SAV', { pais: 'Estados Unidos', tipo: 'export', pf: 10, fob: 0, fuelPct: 0, profitPct: g, bultosProc: [{ dims: [10, 10, 10], pr: 10, pf: 10 }], fecha }).conGan;
  const antes = precio(gananciaUps2027('UPS_SAV', 'export', 40, '2026-12-19'), '2026-12-19'), desp = precio(gananciaUps2027('UPS_SAV', 'export', 40, '2026-12-20'), '2026-12-20');
  check(`el flete que ve la web sube 7 %: ${antes.toFixed(2)} → ${desp.toFixed(2)}`, Math.abs(desp / antes - 1.07) < 0.0003, String(desp / antes));
}

console.log('\n' + '─'.repeat(60));
console.log(`${ok} pasaron · ${fail} fallaron`);
process.exit(fail === 0 ? 0 : 1);
