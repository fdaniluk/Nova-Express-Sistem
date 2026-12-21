#!/usr/bin/env node
/**
 * aumento-2027-excepcion.js — un cliente al que el aumento 2027 (UPS y DHL) le rige más tarde
 * (21/12/2026, pedido de Felipe: "PIO ALVAREZ no se le aplica ningún aumento hasta el 1 de enero").
 *
 * Guarda en clientes.aumento_2027_desde la fecha de ENVÍO desde la que le corre el aumento.
 * Hasta esa fecha el cliente paga lo mismo que pagaba antes del aumento (ver `puente` en
 * src/services/aumento-ups-2027.service.js y aumento-dhl-2027.service.js). No toca su tarifa
 * cargada ni los envíos ya guardados; desde esa fecha pasa solo a la tarifa con aumento.
 *
 *   node scripts/aumento-2027-excepcion.js                              → lista los clientes con excepción
 *   node scripts/aumento-2027-excepcion.js "PIO ALVAREZ" 2027-01-01     → la pone (nombre o número de cliente)
 *   node scripts/aumento-2027-excepcion.js "PIO ALVAREZ" --quitar       → la saca (vuelve a regir desde el 20/12)
 */
const { initDb, getDb } = require('../src/db');

const [quien, cuando] = process.argv.slice(2);
const NOMBRE = "COALESCE(NULLIF(nombre_nova, ''), nombre)";

(async () => {
  await initDb();
  const db = getDb();
  const profitService = require('../src/services/profit.service');
  const cerrar = async (codigo) => { try { await db.close(); } catch { /* nada */ } process.exit(codigo); };

  if (!quien) {
    const lista = await db.prepare(`SELECT id, ${NOMBRE} AS nombre, aumento_2027_desde AS d FROM clientes WHERE aumento_2027_desde IS NOT NULL AND aumento_2027_desde <> '' ORDER BY id`).all();
    console.log(lista.length ? 'Clientes con el aumento 2027 corrido:' : 'Ningún cliente tiene el aumento 2027 corrido: a todos les rige desde el 20/12/2026.');
    for (const c of lista) console.log(`  ${c.nombre} (#${c.id}): sin aumento hasta el día anterior al ${c.d}`);
    return cerrar(0);
  }
  const QUITAR = cuando === '--quitar';
  if (!QUITAR && !/^\d{4}-\d{2}-\d{2}$/.test(cuando || '')) {
    console.error('✗ Falta la fecha (AAAA-MM-DD) o --quitar. Ejemplo: node scripts/aumento-2027-excepcion.js "PIO ALVAREZ" 2027-01-01');
    return cerrar(1);
  }
  const candidatos = /^\d+$/.test(quien)
    ? await db.prepare(`SELECT id, ${NOMBRE} AS nombre, nombre AS razon, activo FROM clientes WHERE id = ?`).all(Number(quien))
    : await db.prepare(`SELECT id, ${NOMBRE} AS nombre, nombre AS razon, activo FROM clientes WHERE nombre LIKE ? OR nombre_nova LIKE ? ORDER BY id`).all(`%${quien}%`, `%${quien}%`);
  if (candidatos.length !== 1) {
    console.error(candidatos.length ? `✗ "${quien}" coincide con ${candidatos.length} clientes. No se cambió nada. Volvé a correrlo con el número:` : `✗ No hay ningún cliente que se llame "${quien}". No se cambió nada.`);
    for (const c of candidatos) console.error(`    #${c.id}  ${c.nombre}${c.razon && c.razon !== c.nombre ? ` (${c.razon})` : ''}${c.activo ? '' : ' [inactivo]'}`);
    return cerrar(1);
  }
  const cli = candidatos[0];
  await db.prepare('UPDATE clientes SET aumento_2027_desde = ? WHERE id = ?').run(QUITAR ? null : cuando, cli.id);
  console.log(QUITAR
    ? `✓ ${cli.nombre} (#${cli.id}): se sacó la excepción. El aumento 2027 le rige desde el 20/12/2026, como a todos.`
    : `✓ ${cli.nombre} (#${cli.id}): sin aumento en UPS ni DHL para envíos con fecha anterior al ${cuando}. Desde el ${cuando} paga la tarifa con aumento.`);

  // Muestra: qué ganancia o precio por kilo le toca según la fecha del envío.
  const fechas = ['2026-12-19', '2026-12-21', QUITAR ? '2027-01-01' : cuando];
  console.log(`\nCómo cotiza (10 kg, exportación), según la fecha del envío:  ${fechas.join('  ·  ')}`);
  for (const [servicio, zonas] of [['DHL', [1, 3, 4]], ['UPS_EXP', [2, 4]], ['UPS_SAVER', [2, 4]]]) for (const zona of zonas) {
    const v = [];
    for (const fecha of fechas) {
      const t = await profitService.resolverTarifaVenta({ clienteId: cli.id, servicio, tipo: 'export', zona, pesoFacturable: 10, avisar: false, fecha });
      v.push(t.modo === 'por_kg' ? `USD ${t.precioKg} por kilo` : `ganancia ${t.profitPct} %`);
    }
    console.log(`  ${servicio} zona ${zona}:  ${v.join('  ·  ')}`);
  }
  return cerrar(0);
})().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
