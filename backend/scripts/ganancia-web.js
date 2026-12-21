/**
 * ganancia-web.js — ver o cargar la ganancia del cotizador de la web desde la consola.
 *
 * Es lo mismo que Configuración → Sistema → "Ganancia cotizador web %", para cuando se
 * carga en el mismo comando del despliegue. La ganancia va por tramos del peso facturable
 * total del envío: hasta 20 kg, más de 20 y hasta 50 kg, y más de 50 kg.
 *
 *   node scripts/ganancia-web.js              → muestra lo que hay cargado, no toca nada
 *   node scripts/ganancia-web.js 90 85 80     → carga 90 % / 85 % / 80 %
 *
 * Con la aplicación andando no hace falta reiniciar: la web lee la ganancia en cada consulta.
 */
const { initDb, getDb } = require('../src/db');
const modelo = require('../src/models/configuracion.model');

const coma = (n) => String(n).replace('.', ',');
function mostrar(titulo, g) {
  console.log(titulo);
  if (!g) { console.log('  apagado (sin ganancia definida)'); return; }
  console.log(`  hasta 20 kg ............... ${coma(g.hasta_20)} %`);
  console.log(`  más de 20 y hasta 50 kg ... ${coma(g.de_20_a_50 ?? g.hasta_20)} %${g.de_20_a_50 == null ? ' (usa la de hasta 20)' : ''}`);
  console.log(`  más de 50 kg .............. ${coma(g.mas_de_50 ?? g.hasta_20)} %${g.mas_de_50 == null ? ' (usa la de hasta 20)' : ''}`);
}

(async () => {
  const args = process.argv.slice(2);
  if (args.length !== 0 && args.length !== 3) {
    console.error('✗ Van los tres porcentajes juntos (hasta 20, de 20 a 50, más de 50), o ninguno para solo mirar.');
    process.exit(1);
  }
  const valores = args.map((a) => Number(String(a).replace(',', '.')));
  if (valores.some((n) => !Number.isFinite(n) || n <= 0 || n > 500)) {
    console.error('✗ Cada ganancia tiene que ser un porcentaje mayor a 0 y hasta 500.');
    process.exit(1);
  }
  await initDb();
  mostrar(args.length ? 'Antes:' : 'Ganancia del cotizador de la web:', await modelo.obtenerGananciasWeb());
  if (args.length) {
    await modelo.actualizarGananciaWeb({ hasta_20: valores[0], de_20_a_50: valores[1], mas_de_50: valores[2] });
    mostrar('\n✓ Cargado. Ahora:', await modelo.obtenerGananciasWeb());
  }
  const db = getDb();
  if (db && typeof db.close === 'function') { try { await db.close(); } catch { /* nada */ } }
  process.exit(0);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
