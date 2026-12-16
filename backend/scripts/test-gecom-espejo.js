// Copia automática del GECOM (15/12/2026): llega un ZIP de la oficina → se importa solo si los
// saldos cierran con el GECOM → queda anotado para la pantalla Cobranzas. Corre sobre una base
// NUEVA en una carpeta temporal y con el lector de archivos .fac simulado (usa los CSV de
// scripts/gecom/out, que son el GECOM real al 22/09/2026). No toca la base de verdad.
const fs = require('fs'); const os = require('os'); const path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-gecom-'));
process.env.DB_PATH = path.join(tmp, 'nova.db');
process.env.GECOM_DIR_ESPEJO = path.join(tmp, 'gecom');
process.env.GECOM_TOKEN = 'token-de-prueba';
// La base de la prueba es nueva: el mapa de clientes revisado a mano (ids de producción) no aplica.
process.env.GECOM_MAPA_CSV = path.join(tmp, 'sin-mapa.csv');
delete process.env.GECOM_APLICAR;
const CSV = path.join(__dirname, '..', '..', 'scripts', 'gecom', 'out');
// Lector simulado: copia los CSV de ejemplo a la carpeta de salida. Con GECOM_TEST_ROMPER=1
// le suma una factura abierta a cuenta.csv que no está en comprobantes: los saldos no cierran.
const stub = path.join(tmp, 'exportador-simulado.js');
fs.writeFileSync(stub, `
const fs = require('fs'), path = require('path');
const out = process.argv[process.argv.indexOf('--out') + 1];
for (const f of fs.readdirSync(${JSON.stringify(CSV)})) if (f.endsWith('.csv')) fs.copyFileSync(path.join(${JSON.stringify(CSV)}, f), path.join(out, f));
if (process.env.GECOM_TEST_ROMPER === '1') {
  const p = path.join(out, 'cuenta.csv'); const l = fs.readFileSync(p, 'utf8').split(/\\r?\\n/).filter(Boolean);
  const cab = l[0].split(';'); const fila = l.find((x) => x.split(';')[cab.indexOf('tipo_cod')] === '02').split(';');
  fila[cab.indexOf('numero')] = '99999999'; fila[cab.indexOf('importe')] = '1234.5'; fila[cab.indexOf('cancelado')] = '0';
  fs.appendFileSync(p, fila.join(';') + '\\n');
}
`);
process.env.GECOM_EXPORTADOR = stub;

const assert = require('assert');
const http = require('http');
const express = require('express');
const JSZip = require('jszip');
const { initDb, getDb } = require('../src/db');
const espejo = require('../src/services/gecom-espejo.service');

let pasos = 0;
const ok = (txt) => { pasos++; console.log('  ✓ ' + txt); };
const armarZip = async (nombres) => {
  const z = new JSZip();
  for (const n of nombres) z.file(n, 'contenido de prueba');
  return z.generateAsync({ type: 'nodebuffer' });
};
const BUENOS = ['datos/ac1h0926.fac', 'datos/ac1d0926.fac', 'datos/ac1h1226.fac', 'CUENTA.FAC', 'compensa.fac', 'zdtablacampo.dat', 'agenda.fac'];

(async () => {
  await initDb();
  const db = getDb();
  const contar = async () => (await db.prepare("SELECT COUNT(*) AS n FROM cc_comprobantes WHERE origen = 'gecom'").get()).n;

  // 1. Un ZIP que no es del GECOM no toca nada y lo dice.
  let e = await espejo.recibir(await armarZip(['fotos/gato.jpg', '../../etc/passwd']), { origen: 'test' });
  assert.strictEqual(e.ok, false); assert.strictEqual(e.aplicado, false); assert.match(e.mensaje, /faltan archivos/);
  assert.strictEqual(await contar(), 0);
  assert.ok(!fs.existsSync(path.join(tmp, 'etc')) && !fs.readdirSync(path.join(tmp, 'gecom', 'actual')).length, 'del ZIP no sale nada que no sea del GECOM');
  ok('un ZIP con otra cosa se rechaza y no se saca nada de adentro');

  e = await espejo.recibir(Buffer.from('esto no es un zip'), {});
  assert.strictEqual(e.ok, false); assert.match(e.mensaje, /ZIP válido/);
  ok('algo que no es un ZIP se rechaza');

  // 2. Simulación: cierra, pero no graba.
  e = await espejo.recibir(await armarZip(BUENOS), { origen: 'test', soloSimular: true });
  assert.strictEqual(e.ok, true, e.mensaje); assert.strictEqual(e.aplicado, false);
  assert.strictEqual(e.saldo_cf, 63461104.12); assert.strictEqual(e.saldo_sf, 92203.65);
  assert.strictEqual(e.datos_hasta, '2026-12');
  assert.strictEqual(await contar(), 0);
  ok('en simulación los saldos cierran con el GECOM ($63.461.104,12 y USD 92.203,65) y no se graba nada');

  // 3. De verdad: graba y los saldos de la base son los del GECOM.
  e = await espejo.recibir(await armarZip(BUENOS), { origen: 'test' });
  assert.strictEqual(e.ok, true, e.mensaje); assert.strictEqual(e.aplicado, true);
  const n1 = await contar(); assert.ok(n1 > 1000, 'se cargaron los comprobantes');
  const saldo = async (libro) => {
    const r = await db.prepare(`SELECT ROUND(SUM(CASE WHEN tipo IN ('FA','LQ','ND') THEN saldo WHEN tipo IN ('NC','AC') THEN -saldo ELSE 0 END), 2) AS s
      FROM cc_comprobantes WHERE libro = ? AND anulado_at IS NULL`).get(libro);
    return r.s;
  };
  assert.strictEqual(await saldo('CF'), 63461104.12); assert.strictEqual(await saldo('SF'), 92203.65);
  ok(`grabó ${n1} comprobantes y la base da los mismos saldos que el GECOM`);

  // 4. Mañana llega lo mismo: no se duplica nada.
  const recibos1 = (await db.prepare('SELECT COUNT(*) AS n FROM cc_recibos').get()).n;
  const clientes1 = (await db.prepare('SELECT COUNT(*) AS n FROM clientes').get()).n;
  e = await espejo.recibir(await armarZip(BUENOS), { origen: 'test' });
  assert.strictEqual(e.aplicado, true);
  assert.strictEqual(await contar(), n1);
  assert.strictEqual((await db.prepare('SELECT COUNT(*) AS n FROM cc_recibos').get()).n, recibos1);
  assert.strictEqual((await db.prepare('SELECT COUNT(*) AS n FROM clientes').get()).n, clientes1);
  assert.strictEqual(await saldo('CF'), 63461104.12);
  ok('una segunda copia igual no duplica comprobantes, recibos ni clientes');

  // 4b. Lo que ya no está en el GECOM: un saldo a favor viejo que hoy no vino se anula y los
  // saldos de la base siguen dando lo del GECOM (pasó con la primera copia real, 16/12/2026).
  const cualquiera = await db.prepare("SELECT cliente_id FROM cc_comprobantes WHERE origen = 'gecom' AND libro = 'SF' LIMIT 1").get();
  const viejo = await db.prepare(`INSERT INTO cc_comprobantes (cliente_id, libro, tipo, numero, fecha, moneda, importe, saldo, origen, gecom_punto, gecom_tipo, gecom_numero, gecom_agenda, creado_por)
    VALUES (?, 'SF', 'AC', '00009999', '2026-08-15', 'USD', 500, 500, 'gecom', '01900', '05AC', '00009999', '00000001', 'test')`).run(cualquiera.cliente_id);
  assert.notStrictEqual(await saldo('SF'), 92203.65);
  e = await espejo.recibir(await armarZip(BUENOS), { origen: 'test' });
  assert.strictEqual(e.aplicado, true, e.mensaje);
  const v = await db.prepare('SELECT saldo, anulado_at, anulado_motivo FROM cc_comprobantes WHERE id = ?').get(viejo.lastInsertRowid);
  assert.ok(v.anulado_at && /Ya no está en el GECOM/.test(v.anulado_motivo) && v.saldo === 0);
  assert.strictEqual(await saldo('SF'), 92203.65); assert.strictEqual(await saldo('CF'), 63461104.12);
  ok('un saldo a favor que ya no está en el GECOM se anula y la base vuelve a dar lo del GECOM');

  // 4c. Con la copia grabando (GECOM_APLICAR=1) la deuda es la del GECOM: el débito propio de una
  // liquidación del sistema no se suma, va a la lista de control.
  const cc = require('../src/models/cuenta-corriente.model');
  await db.prepare("INSERT INTO liquidaciones (id, cliente_id, periodo_desde, periodo_hasta, total, estado) VALUES (987654, ?, '2026-08-25', '2026-08-31', 777, 'confirmada')").run(cualquiera.cliente_id);
  await db.prepare(`INSERT INTO cc_comprobantes (cliente_id, libro, tipo, fecha, moneda, importe, saldo, origen, liquidacion_id, creado_por)
    VALUES (?, 'SF', 'LQ', '2026-09-01', 'USD', 777, 777, 'sistema', 987654, 'test')`).run(cualquiera.cliente_id);
  const totalSF = async () => Math.round((await cc.saldosPorCliente({})).reduce((a, r) => a + r.saldo_sf, 0) * 100) / 100;
  delete process.env.GECOM_APLICAR;
  const conPropias = await totalSF();
  assert.deepStrictEqual(await cc.liquidacionesSinGecom(), []);
  process.env.GECOM_APLICAR = '1';
  const soloGecom = await totalSF();
  assert.strictEqual(Math.round((conPropias - soloGecom) * 100) / 100, 777);
  const lista = await cc.liquidacionesSinGecom();
  assert.ok(lista.length === 1 && lista[0].importe === 777 && lista[0].cliente_en_gecom === true);
  const pend = await cc.pendientesCliente(cualquiera.cliente_id);
  assert.ok(!pend.SF.some((x) => x.origen === 'sistema'));
  delete process.env.GECOM_APLICAR;
  await db.prepare("UPDATE cc_comprobantes SET anulado_at = '2026-09-02' WHERE liquidacion_id = 987654").run();
  ok('con la copia grabando, la liquidación del sistema no se suma a la deuda y aparece en la lista de control');

  // 5. Freno: si los saldos no cierran, la base queda como estaba y se guarda el motivo.
  process.env.GECOM_TEST_ROMPER = '1';
  const buena = (await espejo.estado()).ultima.ultima_aplicada;
  e = await espejo.recibir(await armarZip(BUENOS), { origen: 'test' });
  delete process.env.GECOM_TEST_ROMPER;
  assert.strictEqual(e.ok, false); assert.strictEqual(e.aplicado, false); assert.match(e.mensaje, /no coinciden/);
  assert.strictEqual(await contar(), n1 + 1); assert.strictEqual(await saldo('CF'), 63461104.12); // +1: el saldo a favor viejo del paso 4b, anulado
  const est = await espejo.estado();
  assert.strictEqual(est.configurado, true); assert.strictEqual(est.ultima.ok, false);
  assert.strictEqual(est.ultima.ultima_aplicada, buena, 'se sigue sabiendo de cuándo son los saldos');
  ok('si los saldos no cierran no se graba, y queda anotado de cuándo son los saldos buenos');

  // 6. Se conservan los ZIP recibidos (para poder revisar), no más de 14.
  const zips = fs.readdirSync(path.join(tmp, 'gecom', 'entrada'));
  assert.ok(zips.length >= 1 && zips.length <= 14);
  ok('los ZIP recibidos quedan guardados');

  // 7. La puerta: sin token no entra nadie; sin GECOM_APLICAR=1 solo simula.
  const app = express();
  app.use('/api/integraciones/gecom', require('../src/routes/gecom-espejo.routes'));
  const srv = app.listen(0); const puerto = srv.address().port;
  const subir = (cabeceras, cuerpo) => new Promise((res, rej) => {
    const r = http.request({ port: puerto, path: '/api/integraciones/gecom', method: 'POST', headers: { 'Content-Type': 'application/zip', ...cabeceras } }, (x) => {
      let b = ''; x.on('data', (d) => { b += d; }); x.on('end', () => res({ status: x.statusCode, body: b ? JSON.parse(b) : {} }));
    });
    r.on('error', rej); r.end(cuerpo);
  });
  const zipBueno = await armarZip(BUENOS);
  assert.strictEqual((await subir({}, zipBueno)).status, 401);
  assert.strictEqual((await subir({ 'X-Gecom-Token': 'otro' }, zipBueno)).status, 401);
  ok('sin el token (o con uno equivocado) la puerta contesta 401');
  let r = await subir({ 'X-Gecom-Token': 'token-de-prueba' }, zipBueno);
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.ok, true); assert.strictEqual(r.body.aplicado, false);
  assert.deepStrictEqual(Object.keys(r.body).sort(), ['aplicado', 'mensaje', 'ok'], 'la respuesta no lleva saldos ni clientes');
  ok('con el token entra; sin GECOM_APLICAR=1 solo simula, y la respuesta no lleva datos');
  process.env.GECOM_APLICAR = '1';
  r = await subir({ 'X-Gecom-Token': 'token-de-prueba' }, zipBueno);
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.aplicado, true);
  ok('con GECOM_APLICAR=1 graba');
  const tokenAntes = process.env.GECOM_TOKEN; process.env.GECOM_TOKEN = '';
  assert.strictEqual((await subir({ 'X-Gecom-Token': '' }, zipBueno)).status, 404);
  process.env.GECOM_TOKEN = tokenAntes;
  ok('sin GECOM_TOKEN en el servidor la puerta no existe (404)');
  srv.close();

  console.log(`\nCopia del GECOM: ${pasos} comprobaciones OK`);
  process.exit(0);
})().catch((err) => { console.error('\nFALLÓ:', err); process.exit(1); });
