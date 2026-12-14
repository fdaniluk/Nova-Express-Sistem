/**
 * web-cotizacion.model.js — el registro de las consultas del cotizador de la web pública.
 *
 * Cada consulta que llega a POST /api/publico/web/cotizar y se procesa (con precio o con
 * "consultanos por WhatsApp") deja una fila. Con esas filas se cuentan los dos topes:
 *   · por visitante: cuántas hizo esa IP en la última hora;
 *   · general: cuántas entraron hoy en total.
 * Los pedidos que se rechazan ANTES (dominio no permitido, tope alcanzado, datos mal
 * armados) no se guardan: si se guardaran, un abuso llenaría la tabla.
 */
const { getDb } = require('../db');

async function registrar(f) {
  const res = await getDb().prepare(
    `INSERT INTO web_cotizaciones
       (ip, origen, tipo, pais, bultos, peso_real, peso_facturable, valor, detalle_json,
        resultado, motivo, precio_economico, precio_rapido, servicio_economico, servicio_rapido,
        ganancia_pct, fuel_pct, navegador)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    f.ip ?? null, f.origen ?? null, f.tipo ?? null, f.pais ?? null, f.bultos ?? null,
    f.peso_real ?? null, f.peso_facturable ?? null, f.valor ?? null, f.detalle_json ?? null,
    f.resultado, f.motivo ?? null, f.precio_economico ?? null, f.precio_rapido ?? null,
    f.servicio_economico ?? null, f.servicio_rapido ?? null, f.ganancia_pct ?? null,
    f.fuel_pct ?? null, f.navegador ?? null,
  );
  return res.lastInsertRowid;
}

/** Consultas de esa IP en los últimos 60 minutos. */
async function contarDeVisitanteUltimaHora(ip) {
  const fila = await getDb().prepare(
    `SELECT COUNT(*) AS n FROM web_cotizaciones
      WHERE ip = ? AND creado_en >= datetime('now','localtime','-1 hour')`
  ).get(ip);
  return fila ? fila.n : 0;
}

/** Consultas de hoy (día local), de todos los visitantes. */
async function contarHoy() {
  const fila = await getDb().prepare(
    `SELECT COUNT(*) AS n FROM web_cotizaciones
      WHERE creado_en >= datetime('now','localtime','start of day')`
  ).get();
  return fila ? fila.n : 0;
}

async function ultima() {
  return getDb().prepare('SELECT creado_en, pais, resultado FROM web_cotizaciones ORDER BY id DESC LIMIT 1').get();
}

module.exports = { registrar, contarDeVisitanteUltimaHora, contarHoy, ultima };
