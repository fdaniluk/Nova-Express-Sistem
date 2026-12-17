/**
 * gecom-espejo.service.js — copia automática del GECOM (15/12/2026).
 *
 * POR QUÉ EXISTE
 * La oficina sigue cargando recibos y facturas en el GECOM. Mientras eso sea así, los saldos
 * del sistema solo sirven si se parecen a los del GECOM, y la última importación era del
 * 22/09: a mano, con los archivos copiados por Felipe. Esto la vuelve automática. La PC de la
 * oficina manda cada día un ZIP con los archivos del GECOM (frontend/descargas/gecom/) y acá se
 * importan con el importador de siempre (backend/scripts/importar-gecom.js), que se puede
 * correr todas las veces que haga falta sin duplicar nada.
 *
 * QUÉ HACE, en orden:
 *   1. Guarda el ZIP tal cual llegó (database/gecom/entrada/, se conservan los últimos 14).
 *   2. Saca del ZIP solo los archivos que el importador necesita, por nombre. Nada más sale
 *      del ZIP, y nunca con la ruta que traiga adentro.
 *   3. Los convierte a CSV (scripts/gecom/gecom_exportar.py).
 *   4. Corre el importador EN SIMULACIÓN y lee el informe.
 *   5. FRENO: solo graba si los saldos por cliente que quedarían son iguales a los que dice
 *      el GECOM (cuenta.fac). Si no cierran, no toca la base y deja el motivo a la vista.
 *   6. Anota el resultado en integraciones_estado ('gecom_ultima'): la pantalla Cobranzas lo
 *      muestra ("Datos del GECOM al día: …").
 *
 * SOLO LEE el GECOM: nada de esto escribe en la PC ni en el servidor de la oficina.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const JSZip = require('jszip');
const config = require('../config');
const { getDb } = require('../db');

const ROOT = path.resolve(__dirname, '../../..');
const DIR = () => process.env.GECOM_DIR_ESPEJO || path.join(path.dirname(config.dbPath), 'gecom');
const CLAVE = 'gecom_ultima';
const CONSERVAR_ZIPS = 14;

// Lo único que se saca del ZIP. ac1h/ac1d = comprobantes del mes (MMAA); cuenta = saldos
// abiertos; compensa = cruces NC↔FA; zdtablacampo = el diccionario para leer los demás;
// agenda = clientes (todavía no se lee acá, se guarda para cuando haga falta).
const PERMITIDOS = /^(ac1[hd]\d{4}\.fac|cuenta\.fac|compensa\.fac|agenda\.fac|zdtablacampo\.dat)$/;
const OBLIGATORIOS = ['cuenta.fac', 'zdtablacampo.dat'];

let corriendo = false;

function correr(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    let salida = '';
    let hijo;
    try {
      hijo = spawn(cmd, args, { cwd: opts.cwd || ROOT, env: { ...process.env, ...(opts.env || {}) } });
    } catch (e) { return resolve({ codigo: -1, salida: String(e.message || e) }); }
    const t = setTimeout(() => { try { hijo.kill('SIGKILL'); } catch (_) { /* ya terminó */ } }, opts.timeout || 5 * 60 * 1000);
    hijo.stdout.on('data', (d) => { salida += d; });
    hijo.stderr.on('data', (d) => { salida += d; });
    hijo.on('error', (e) => { clearTimeout(t); resolve({ codigo: -1, salida: salida + String(e.message || e) }); });
    hijo.on('close', (codigo) => { clearTimeout(t); resolve({ codigo, salida }); });
  });
}

const numAR = (s) => Number(String(s).replace(/\./g, '').replace(',', '.'));

/** Lee el informe que imprime importar-gecom.js. Exportada para el test. */
function leerInforme(txt) {
  const inf = { saldo_cf: null, saldo_sf: null, cierra_cf: false, cierra_sf: false, cierran_clientes: false,
    comprobantes: null, recibos: null, clientes_nuevos: 0, sin_identificar: [], grabado: /\nGrabado\./.test(txt) };
  let m = txt.match(/Saldo CF \(ARS\): importado ([-\d.,]+) vs cuenta\.fac ([-\d.,]+)/);
  if (m) { inf.saldo_cf = numAR(m[2]); inf.cierra_cf = Math.abs(numAR(m[1]) - numAR(m[2])) < 0.011; }
  m = txt.match(/Saldo SF \(USD\): importado ([-\d.,]+) vs cuenta\.fac ([-\d.,]+)/);
  if (m) { inf.saldo_sf = numAR(m[2]); inf.cierra_sf = Math.abs(numAR(m[1]) - numAR(m[2])) < 0.011; }
  inf.cierran_clientes = /Saldos por cliente: todos iguales a cuenta\.fac/.test(txt);
  m = txt.match(/Comprobantes a cargar: (\d+).*?recibos (\d+)/);
  if (m) { inf.comprobantes = Number(m[1]); inf.recibos = Number(m[2]); }
  m = txt.match(/CLIENTES NUEVOS que se crean desde el GECOM \((\d+)\)/);
  if (m) inf.clientes_nuevos = Number(m[1]);
  // Clientes que están en el GECOM y el sistema no sabe quiénes son: sus comprobantes no se
  // cargan. No frena la copia (el resto sí queda al día) pero se avisa con nombre y código.
  const bloque = txt.split(/CLIENTES DEL GECOM SIN MATCH[^\n]*\n/)[1];
  if (bloque) {
    for (const l of bloque.split('\n')) {
      const x = l.match(/^\s+agenda (\d+)\s+(.*?)\s+\(CUIT/);
      if (!x) break;
      inf.sin_identificar.push({ agenda: x[1], nombre: x[2] });
    }
  }
  return inf;
}

async function guardarEstado(estado) {
  await getDb().prepare(
    `INSERT INTO integraciones_estado (clave, valor, actualizado_at) VALUES (?, ?, datetime('now','localtime'))
     ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_at = excluded.actualizado_at`
  ).run(CLAVE, JSON.stringify(estado));
}

/** Última corrida + última que quedó grabada (para "al día desde…"). */
async function estado() {
  const row = await getDb().prepare('SELECT valor, actualizado_at FROM integraciones_estado WHERE clave = ?').get(CLAVE);
  if (!row) return { configurado: !!(process.env.GECOM_TOKEN || '').trim(), ultima: null };
  let v = {};
  try { v = JSON.parse(row.valor) || {}; } catch (_) { v = {}; }
  return { configurado: !!(process.env.GECOM_TOKEN || '').trim(), ultima: v };
}

function limpiarZipsViejos(dirEntrada) {
  const zips = fs.readdirSync(dirEntrada).filter((f) => f.endsWith('.zip')).sort();
  for (const f of zips.slice(0, Math.max(0, zips.length - CONSERVAR_ZIPS))) fs.unlinkSync(path.join(dirEntrada, f));
}

/**
 * Recibe el ZIP de la oficina y deja el sistema igual al GECOM (si los saldos cierran).
 * @param {Buffer} zipBuffer
 * @param {{origen?:string, soloSimular?:boolean}} opts
 * @returns {Promise<object>} el estado que queda guardado
 */
async function recibir(zipBuffer, opts = {}) {
  if (corriendo) { const e = new Error('Ya hay una copia del GECOM en curso; probá en unos minutos.'); e.status = 409; throw e; }
  corriendo = true;
  const ahora = new Date();
  const sello = new Date(ahora.getTime() - ahora.getTimezoneOffset() * 60000).toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const anterior = (await estado()).ultima || {};
  const est = { cuando: new Date(ahora.getTime() - ahora.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' '),
    origen: opts.origen || null, ok: false, aplicado: false, mensaje: '', archivos: 0,
    ultima_aplicada: anterior.ultima_aplicada || null };
  try {
    const dirEntrada = path.join(DIR(), 'entrada');
    const dirDatos = path.join(DIR(), 'actual');
    const dirCsv = path.join(DIR(), 'csv');
    fs.mkdirSync(dirEntrada, { recursive: true });
    fs.writeFileSync(path.join(dirEntrada, sello + '.zip'), zipBuffer);
    limpiarZipsViejos(dirEntrada);

    let zip;
    try { zip = await JSZip.loadAsync(zipBuffer); } catch (_) { throw new Error('Lo que llegó no es un ZIP válido.'); }
    // Carpeta nueva cada vez: lo que no vino hoy no puede quedar de ayer.
    fs.rmSync(dirDatos, { recursive: true, force: true }); fs.mkdirSync(dirDatos, { recursive: true });
    fs.rmSync(dirCsv, { recursive: true, force: true }); fs.mkdirSync(dirCsv, { recursive: true });
    const nombres = [];
    for (const entrada of Object.values(zip.files)) {
      if (entrada.dir) continue;
      const nombre = path.basename(entrada.name.replace(/\\/g, '/')).toLowerCase();
      if (!PERMITIDOS.test(nombre)) continue;
      fs.writeFileSync(path.join(dirDatos, nombre), await entrada.async('nodebuffer'));
      nombres.push(nombre);
    }
    est.archivos = nombres.length;
    const faltan = OBLIGATORIOS.filter((n) => !nombres.includes(n));
    if (faltan.length || !nombres.some((n) => /^ac1h/.test(n))) {
      throw new Error('Al ZIP le faltan archivos del GECOM: ' + (faltan.join(', ') || 'los comprobantes del mes (ac1h…)') + '. ¿Es la carpeta correcta?');
    }
    const meses = nombres.filter((n) => /^ac1h/.test(n)).map((n) => '20' + n.slice(6, 8) + '-' + n.slice(4, 6)).sort();
    est.datos_hasta = meses[meses.length - 1];

    // 3. .fac → CSV. GECOM_EXPORTADOR permite cambiar el programa en las pruebas.
    const exportador = (process.env.GECOM_EXPORTADOR || '').trim();
    const exp = exportador
      ? await correr(process.execPath, [exportador, dirDatos, '--out', dirCsv])
      : await correr(process.env.GECOM_PYTHON || 'python3', [path.join(ROOT, 'scripts/gecom/gecom_exportar.py'), dirDatos, '--out', dirCsv]);
    if (exp.codigo !== 0) throw new Error('No se pudieron leer los archivos del GECOM: ' + exp.salida.trim().split('\n').slice(-2).join(' · '));

    // 4. Simulación.
    const importador = path.join(ROOT, 'backend/scripts/importar-gecom.js');
    const envImp = { DB_PATH: config.dbPath };
    const sim = await correr(process.execPath, [importador, '--carpeta=' + dirCsv], { cwd: path.join(ROOT, 'backend'), env: envImp });
    const inf = leerInforme(sim.salida);
    Object.assign(est, { saldo_cf: inf.saldo_cf, saldo_sf: inf.saldo_sf, comprobantes: inf.comprobantes, recibos: inf.recibos,
      clientes_nuevos: inf.clientes_nuevos, sin_identificar: inf.sin_identificar });
    if (sim.codigo !== 0) throw new Error('El importador falló en la simulación: ' + sim.salida.trim().split('\n').slice(-2).join(' · '));

    // 5. Freno: los saldos por cliente tienen que dar lo mismo que el GECOM.
    if (!inf.cierran_clientes) {
      est.mensaje = 'No se grabó: los saldos que quedarían no coinciden con los del GECOM. Hay que revisarlo antes de volver a intentar.';
      est.detalle = sim.salida.split('DIFERENCIAS por cliente')[1] ? ('DIFERENCIAS por cliente' + sim.salida.split('DIFERENCIAS por cliente')[1]).slice(0, 1500) : null;
      return est;
    }
    if (opts.soloSimular) { est.ok = true; est.mensaje = 'Simulación correcta: los saldos coinciden con el GECOM. No se grabó nada.'; return est; }

    const apl = await correr(process.execPath, [importador, '--carpeta=' + dirCsv, '--aplicar'], { cwd: path.join(ROOT, 'backend'), env: envImp });
    if (apl.codigo !== 0 || !/\nGrabado\./.test(apl.salida)) throw new Error('El importador falló al grabar (la base quedó como estaba): ' + apl.salida.trim().split('\n').slice(-2).join(' · '));
    est.ok = true; est.aplicado = true; est.ultima_aplicada = est.cuando;
    est.mensaje = inf.sin_identificar.length
      ? `Saldos al día. Hay ${inf.sin_identificar.length} cliente(s) del GECOM que el sistema no reconoce: sus comprobantes no se cargaron.`
      : 'Saldos al día con el GECOM.';
    return est;
  } catch (e) {
    est.ok = false; est.mensaje = e.message || String(e);
    return est;
  } finally {
    try { await guardarEstado(est); } catch (e) { console.error('[gecom] no se pudo guardar el estado:', e.message); }
    corriendo = false;
    console.log(`[gecom] ${est.ok ? 'OK' : 'ERROR'} · ${est.aplicado ? 'grabado' : 'sin grabar'} · ${est.mensaje}`);
  }
}

module.exports = { recibir, estado, leerInforme };
