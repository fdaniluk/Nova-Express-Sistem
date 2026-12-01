// UPS no ofrece Expedited de IMPORTACIÓN desde 80 países (tarifario UPS 2026/2027, hoja de
// zonas: columna Expedited vacía). El motor no lo cotiza y el alta sin variante cae en Saver.
const c = require('../../shared/cotizador/cotizador-core.js');
let ok = 0, mal = 0;
const check = (n, cond, extra) => { cond ? ok++ : mal++; console.log(`  ${cond ? '✓' : '✗'} ${n}${cond || extra === undefined ? '' : '  → ' + extra}`); };
const P = { pf: 31.5, fob: 50, fuelPct: 0, profitPct: 0, bultosProc: [] };
const q = (svc, pais, tipo) => c.cotizarServicio(svc, { ...P, pais, tipo });

check('la lista tiene los 80 países + 2 grafías cortas', c.UPS_I_SIN_EXPEDITED.size === 82, c.UPS_I_SIN_EXPEDITED.size);
check('todos existen en la tabla de zonas de importación', [...c.UPS_I_SIN_EXPEDITED].every((p) => c.ZONAS_UPS_I[p]));
check('Uruguay impo: Expedited no se cotiza', q('UPS_EXP', 'Uruguay', 'import') === null);
check('Uruguay impo: Saver sí (zona 1, 290.55)', (q('UPS_SAV', 'Uruguay', 'import') || {}).fleteBase === 290.55, (q('UPS_SAV', 'Uruguay', 'import') || {}).fleteBase);
check('Uruguay EXPO: Expedited sigue igual', (q('UPS_EXP', 'Uruguay', 'export') || {}).fleteBase > 0);
check('Estados Unidos impo: Expedited sigue igual (273.075)', (q('UPS_EXP', 'Estados Unidos', 'import') || {}).fleteBase === 273.075);
check('China, Polonia, España impo: Expedited sigue', ['China', 'Polonia', 'España'].every((p) => q('UPS_EXP', p, 'import')));
check('ni con zona forzada se cotiza', c.cotizarServicio('UPS_EXP', { ...P, pais: 'Jamaica', tipo: 'import', zonaOverride: 2 }) === null);
check('upsExpeditedDisponible', c.upsExpeditedDisponible('Uruguay', 'import') === false && c.upsExpeditedDisponible('Uruguay', 'export') === true && c.upsExpeditedDisponible('Brasil', 'import') === true);
console.log(`\n${ok} pasaron · ${mal} fallaron`);
process.exit(mal ? 1 : 0);
