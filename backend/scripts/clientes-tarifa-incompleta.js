#!/usr/bin/env node
/**
 * clientes-tarifa-incompleta.js — SOLO LECTURA (auditoría de números, 14/12/2026).
 *
 * Lista los clientes que trabajan con precio por kilo y tienen zonas o tramos SIN precio
 * cargado en un servicio que sí usan. En esas zonas el sistema cotiza con el % general del
 * cliente; si ese % es 0, la venta sale A COSTO (desde el 14/12 el sistema frena y avisa).
 * Es la lista para que administración complete las tarifas a mano.
 *
 * No toca la base de producción: trabaja sobre una COPIA en /tmp.
 *
 *   cd backend && node scripts/clientes-tarifa-incompleta.js
 */
const fs = require('fs');
const path = require('path');
const config = require('../src/config');

const COPIA = '/tmp/nova-tarifa-incompleta.db';
for (const f of [COPIA, COPIA + '-wal', COPIA + '-shm']) if (fs.existsSync(f)) fs.unlinkSync(f);
fs.copyFileSync(config.dbPath, COPIA);
for (const ext of ['-wal', '-shm']) if (fs.existsSync(config.dbPath + ext)) fs.copyFileSync(config.dbPath + ext, COPIA + ext);
process.env.DB_PATH = COPIA;
config.dbPath = COPIA;

const core = require('../../shared/cotizador/cotizador-core.js');

const zonasDe = (servicio, tipo) => {
  const mapa = servicio === 'DHL' ? core.ZONAS_DHL : (tipo === 'import' ? core.ZONAS_UPS_I : core.ZONAS_UPS);
  return [...new Set(Object.values(mapa).map(Number).filter((z) => Number.isFinite(z) && z > 0))].sort((a, b) => a - b);
};
const NOMBRE = { DHL: 'DHL', UPS_EXP: 'UPS Expedited', UPS_SAVER: 'UPS Saver' };

(async () => {
  const { initDb, getDb } = require('../src/db');
  await initDb();
  const db = getDb();
  const profitService = require('../src/services/profit.service');

  const clientes = await db.prepare(`
    SELECT c.id, COALESCE(NULLIF(c.nombre_nova,''), c.nombre) AS nombre, c.tarifa_pct
    FROM clientes c
    WHERE c.activo = 1
      AND (c.modo_tarifa = 'por_kg' OR EXISTS (SELECT 1 FROM tarifa_kg_overrides t WHERE t.cliente_id = c.id))
    ORDER BY nombre COLLATE NOCASE`).all();

  const salida = [];
  for (const c of clientes) {
    const combos = await db.prepare(
      'SELECT DISTINCT servicio, tipo FROM tarifa_kg_overrides WHERE cliente_id = ?').all(c.id);
    const tramos = await profitService.obtenerTramos(c.id);
    const huecos = [];
    let aCosto = false;
    for (const { servicio, tipo } of combos) {
      for (const zona of zonasDe(servicio, tipo)) {
        const sinPrecio = [];
        for (const t of tramos) {
          const pf = t.max === null ? t.min + 1 : (t.min === 0 ? Math.min(0.5, t.max) : t.max);
          const r = await profitService.resolverTarifaVenta({ clienteId: c.id, servicio, tipo, zona, pesoFacturable: pf, avisar: false });
          if (r && r.modo !== 'por_kg') {
            sinPrecio.push(t.max === null ? `más de ${t.min} kg` : `${t.min}-${t.max} kg`);
            if (r.a_costo) aCosto = true;
          }
        }
        if (sinPrecio.length) {
          const todos = sinPrecio.length === tramos.length;
          huecos.push(`${NOMBRE[servicio] || servicio} ${tipo === 'import' ? 'impo' : 'expo'} zona ${zona}: ${todos ? 'todos los pesos' : sinPrecio.join(', ')}`);
        }
      }
    }
    if (huecos.length) salida.push({ c, huecos, aCosto });
  }

  console.log(`\nClientes por kilo con zonas sin precio cargado: ${salida.length}\n`);
  for (const { c, huecos, aCosto } of salida) {
    console.log(`${aCosto ? '[A COSTO] ' : ''}${c.nombre} (id ${c.id}) · % general ${c.tarifa_pct ?? 0}`);
    for (const h of huecos) console.log(`    - ${h}`);
  }
  console.log('\n[A COSTO] = en esas zonas se vendería al precio de compra (el sistema ahora frena y avisa).');
  console.log('Sin la marca = en esas zonas se cobra el % general del cliente, no un precio por kilo.\n');
  for (const f of [COPIA, COPIA + '-wal', COPIA + '-shm']) if (fs.existsSync(f)) fs.unlinkSync(f);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
