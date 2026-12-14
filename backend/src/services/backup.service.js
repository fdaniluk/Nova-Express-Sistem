const fs = require('fs');
const path = require('path');
const { getDb } = require('../db');
const config = require('../config');

const BACKUP_DIR = path.join(path.dirname(config.dbPath), 'backups');
// Rotación (14/12/2026): se guarda UNO POR DÍA durante 30 días, más los últimos 5 sean del
// día que sean. Antes eran "los últimos 30 archivos", y como cada reinicio hacía uno, una
// semana con varios deploys dejaba 30 copias casi iguales que cubrían pocos días.
const DIAS_A_GUARDAR = 30;
const ULTIMOS_A_GUARDAR = 5;

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function listarBackups() {
  return fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.startsWith('nova_backup_') && f.endsWith('.db'))
    .sort(); // YYYYMMDD_HHmmss → lexicográfico = cronológico
}

// siNoHayDesde (ms): si el último backup es más nuevo que eso, no se hace otro. Lo usa el
// arranque del servidor; la corrida diaria lo llama sin opciones y hace siempre.
async function hacerBackup({ siNoHayDesde = 0 } = {}) {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });

    if (siNoHayDesde > 0) {
      const previos = listarBackups();
      const ultimo = previos[previos.length - 1];
      if (ultimo) {
        const edad = Date.now() - fs.statSync(path.join(BACKUP_DIR, ultimo)).mtimeMs;
        if (edad < siNoHayDesde) {
          console.log(`[backup] el último (${ultimo}) tiene ${(edad / 3600000).toFixed(1)} h: no se hace otro al arrancar`);
          return;
        }
      }
    }

    const destPath = path.join(BACKUP_DIR, `nova_backup_${timestamp()}.db`);
    // Mismo segundo que uno ya hecho: ya hay copia, no se pisa ni se falla.
    if (fs.existsSync(destPath)) return;
    const db = getDb();

    try {
      // VACUUM INTO produce un archivo único, compactado, con el WAL ya integrado
      await db.exec(`VACUUM INTO '${destPath.replace(/\\/g, '/')}'`);
    } catch (vacuumErr) {
      console.error('[backup] VACUUM INTO falló, usando fallback checkpoint+copia:', vacuumErr.message);
      // Flush WAL al archivo principal antes de copiar
      await db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
      await fs.promises.copyFile(config.dbPath, destPath);
    }

    const { size } = fs.statSync(destPath);
    console.log(`[backup] OK → ${destPath} (${(size / 1024).toFixed(1)} KB)`);

    await rotarBackups();
  } catch (err) {
    console.error('[backup] Error al crear backup:', err);
    // No relanzar — el servidor debe seguir corriendo
  }
}

async function rotarBackups() {
  const archivos = listarBackups();
  const guardar = new Set(archivos.slice(-ULTIMOS_A_GUARDAR));
  // El más nuevo de cada día, de los últimos DIAS_A_GUARDAR días con backup.
  const porDia = new Map(); // YYYYMMDD → el más nuevo de ese día
  for (const f of archivos) porDia.set(f.slice('nova_backup_'.length, 'nova_backup_'.length + 8), f);
  for (const f of [...porDia.values()].slice(-DIAS_A_GUARDAR)) guardar.add(f);

  for (const f of archivos) {
    if (guardar.has(f)) continue;
    fs.unlinkSync(path.join(BACKUP_DIR, f));
    console.log(`[backup] Rotación: eliminado ${f}`);
  }
}

module.exports = { hacerBackup, rotarBackups, BACKUP_DIR };
