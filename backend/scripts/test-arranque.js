/**
 * test-arranque.js — el arranque no entra en bucle con el puerto ocupado y los backups
 * rotan uno por día (14/12/2026, auditoría de cosas rotas).
 *
 *   1. Con el puerto tomado, un segundo servidor se va enseguida, con código 1, sin crear
 *      ni tocar su base.
 *   2. Un reinicio con un backup de menos de 20 h no hace otro.
 *   3. La rotación deja el más nuevo de cada día (30 días) y los últimos 5.
 *
 * Uso: node scripts/test-arranque.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const PORT = process.env.PORT_TEST || 3941;
const SERVER = path.join(__dirname, '..', 'src', 'server.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-arranque-'));

let fallos = 0;
function check(nombre, ok, detalle = '') {
  console.log(`${ok ? '✓' : '✗'} ${nombre}${ok || !detalle ? '' : ` — ${detalle}`}`);
  if (!ok) fallos++;
}

function arrancar(dbPath) {
  const env = { ...process.env, PORT: String(PORT), DB_PATH: dbPath, SALUD_AUTO: '0', UPS_CLIENT_ID: '', MP_ACCESS_TOKEN: '' };
  const srv = spawn(process.execPath, [SERVER], { env });
  let out = '';
  srv.stdout.on('data', (d) => { out += d; });
  srv.stderr.on('data', (d) => { out += d; });
  const listo = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('no arrancó en 30 s:\n' + out)), 30000);
    const mirar = () => { if (/Nova Express API en/.test(out)) { clearTimeout(t); resolve(); } };
    srv.stdout.on('data', mirar);
    srv.on('exit', (c) => { clearTimeout(t); reject(new Error(`se murió (${c}):\n${out}`)); });
  });
  return { srv, listo, log: () => out };
}

const parar = (srv) => new Promise((r) => { srv.once('exit', r); srv.kill(); });

(async () => {
  const dbA = path.join(tmp, 'a.db');
  const dirBackups = path.join(tmp, 'backups');

  // ── 1. Puerto ocupado ──────────────────────────────────────────────────────────
  console.log('\n1. Puerto ocupado: el segundo se va sin tocar nada\n');
  const a = arrancar(dbA);
  await a.listo;
  const dbB = path.join(tmp, 'b.db');
  const t0 = Date.now();
  const b = spawnSync(process.execPath, [SERVER], {
    env: { ...process.env, PORT: String(PORT), DB_PATH: dbB, SALUD_AUTO: '0', UPS_CLIENT_ID: '', MP_ACCESS_TOKEN: '' },
    encoding: 'utf8', timeout: 20000,
  });
  const ms = Date.now() - t0;
  check('sale con código 1', b.status === 1, `status ${b.status}`);
  check('sale enseguida (menos de 5 s)', ms < 5000, `${ms} ms`);
  check('explica que el puerto está en uso', /ya está en uso/.test(b.stderr), b.stderr.slice(0, 300));
  check('no crea su base', !fs.existsSync(dbB));
  const backupsTrasA = fs.readdirSync(dirBackups).filter((f) => f.startsWith('nova_backup_'));
  check('el primero hizo su backup de arranque', backupsTrasA.length === 1, backupsTrasA.join(', '));
  await parar(a.srv);

  // ── 2. Reinicio con backup reciente ───────────────────────────────────────────
  console.log('\n2. Reinicio con un backup de menos de 20 h: no hace otro\n');
  await new Promise((r) => setTimeout(r, 1100)); // que un backup nuevo tuviera otro nombre
  const a2 = arrancar(dbA);
  await a2.listo;
  const backupsTrasA2 = fs.readdirSync(dirBackups).filter((f) => f.startsWith('nova_backup_'));
  check('sigue habiendo un solo backup', backupsTrasA2.length === 1, backupsTrasA2.join(', '));
  check('lo avisa en el log', /no se hace otro al arrancar/.test(a2.log()));
  await parar(a2.srv);

  // ── 3. Rotación ──────────────────────────────────────────────────────────────
  console.log('\n3. Rotación: el más nuevo de cada día (30 días) + los últimos 5\n');
  process.env.DB_PATH = dbA;
  const { rotarBackups, BACKUP_DIR } = require('../src/services/backup.service');
  for (const f of fs.readdirSync(BACKUP_DIR)) fs.unlinkSync(path.join(BACKUP_DIR, f));
  const nombres = [];
  const base = new Date(2026, 9, 1); // 40 días desde el 01/10, tres backups por día
  for (let d = 0; d < 40; d++) {
    const dia = new Date(base.getTime() + d * 86400000);
    const ymd = `${dia.getFullYear()}${String(dia.getMonth() + 1).padStart(2, '0')}${String(dia.getDate()).padStart(2, '0')}`;
    for (const hora of ['080000', '120000', '180000']) nombres.push(`nova_backup_${ymd}_${hora}.db`);
  }
  for (const n of nombres) fs.writeFileSync(path.join(BACKUP_DIR, n), 'x');
  fs.writeFileSync(path.join(BACKUP_DIR, 'copia-externa.log'), 'no se toca');
  await rotarBackups();
  const quedan = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('nova_backup_')).sort();
  const ultimos5 = nombres.slice(-5);
  const dias = new Set(quedan.map((f) => f.slice(12, 20)));
  check('quedan 30 días distintos', dias.size === 30, `${dias.size}`);
  check('quedan los últimos 5', ultimos5.every((f) => quedan.includes(f)));
  check('de los días viejos queda el de las 18 h', quedan.includes(nombres[3 * 15 + 2]) && !quedan.includes(nombres[3 * 15]));
  check('los primeros 10 días se fueron', !quedan.some((f) => f < nombres[30]));
  check('total = 30 por día + 3 extras de los últimos 5', quedan.length === 33, `${quedan.length}`);
  check('no toca otros archivos', fs.existsSync(path.join(BACKUP_DIR, 'copia-externa.log')));

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fallos ? `\n✗ ${fallos} fallo(s)` : '\n✓ todo OK');
  process.exit(fallos ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
