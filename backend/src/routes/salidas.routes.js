const { Router } = require('express');
const { numerarPorMes, claveParaNumero } = require('../../../shared/salidas/numeracion');
const { getDb } = require('../db');
const { buildPesos, calcularDesgloseAlCosto, calcularSeguroVenta, fuelVentaDe, normalizarProteccionDoc } = require('../models/envio.model');
const { pesoVolumetricoBulto } = require('../services/calculos.service');
const { deriveProfit, profitDoble, ventaEnvio, cargosPost, cargosCosto, cargosExternos, SUBQUERY_LIQUIDACION, SUBQUERY_CARGOS } = require('../utils/profit');
const { descomponerVenta, ventaManualDe } = require('../utils/desgloseVenta');
const configuracionModel = require('../models/configuracion.model');
const cierreService = require('../services/cierre.service');
const { hoyLocal } = require('../utils/fecha');
const { requireCierre } = require('../middleware/auth');
const cargosModel = require('../models/envio-cargos.model');
const { detectarAnomalias } = require('../utils/anomalias-factura');

const router = Router();

// Parsea el desglose de extras persistido (envios.extras_json). Envíos viejos o
// importados tienen NULL → array vacío. JSON corrupto tampoco rompe la fila.
function parseExtras(json) {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

// Estados válidos del semáforo de caja por bulto. NULL/'' limpia el estado (se
// interpreta como rojo en la lectura). Normaliza un valor recibido por la API:
//   - undefined  → { ok: true, value: undefined }  (el campo no vino; no tocar)
//   - null / ''  → { ok: true, value: null }        (limpiar el estado)
//   - rojo/amarillo/verde (case-insensitive, trim) → { ok: true, value }
//   - cualquier otro → { ok: false }                (rechazar con 400)
const ESTADOS_CAJA = ['rojo', 'amarillo', 'verde'];

function normalizarEstadoCaja(raw) {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === null || raw === '') return { ok: true, value: null };
  const v = String(raw).trim().toLowerCase();
  if (ESTADOS_CAJA.includes(v)) return { ok: true, value: v };
  return { ok: false, value: undefined };
}

// El listado de Salidas, sin Express de por medio. Lo usan DOS cosas: el GET que dibuja
// la pantalla y el cierre de período, que arma el Excel. Vivía entero adentro del
// handler; se sacó afuera para que la planilla que se archiva no pueda desviarse nunca de
// lo que la oficina ve en pantalla — si algún día cambia una columna, cambia en los dos
// lados o en ninguno.
async function listarSalidas({ desde, hasta } = {}) {
  const db = getDb();
  let sql = `
    SELECT
      e.id,
      e.numero_salida,
      e.orden_salida,
      e.courier,
      e.fecha,
      e.numero_guia,
      e.pais_destino        AS destino,
      e.destino_raw,
      e.direccion,
      e.bulto,
      e.tipo_paquete,
      e.tipo_envio,
      e.cantidad_bultos,
      e.peso_real           AS peso,
      e.largo,
      e.ancho,
      e.alto,
      e.peso_volumetrico,
      e.peso_facturable,
      e.asegurado,
      e.remota,
      e.entrega,
      e.ddp,
      e.proteccion_doc,
      e.residencial,
      e.zona,
      e.servicio_ups,
      e.fob                 AS valor_declarado,
      e.flete,
      e.descuento,
      e.seguro,
      e.seguro_venta,
      e.gogreen_venta,
      e.fuel_pct_venta,
      e.descuento_venta_pct,
      e.fuel,
      e.fuel_pct,
      e.derechos,
      e.adicionales,
      e.otros,
      e.extras_json,
      e.venta_json,
      e.total_cobrado       AS total,
      e.profit,
      e.porcentaje,
      e.observaciones,
      e.estado_revision,
      e.destinatario_nombre,
      d.nombre              AS destinatario_libreta,
      e.costo_facturado,
      e.peso_facturado,
      e.courier_facturado,
      e.fecha_facturado,
      e.num_sal_cero,
      e.no_volo,
      e.no_volo_usuario,
      e.no_volo_en,
      e.tracking_estado,
      e.tracking_detalle,
      e.tracking_fecha,
      e.tarifa_50,
      e.impuestos_facturados,
      e.impuestos_factura_id,
      e.impuestos_fecha,
      e.liquidado,
      e.fecha_liquidacion,
      e.liquidacion_id,
      e.created_at,
      -- Borrador de liquidación que ya incluye este envío (27/10): la columna Estado lo
      -- muestra como "En borrador #N" y el clic lo abre en Liquidaciones. El más nuevo si
      -- hubiera varios (misma subconsulta que listarPendientesPorCliente).
      (SELECT l.id FROM liquidacion_items li JOIN liquidaciones l ON l.id = li.liquidacion_id
        WHERE li.envio_id = e.id AND l.estado = 'borrador' AND l.anulada_at IS NULL ORDER BY l.id DESC LIMIT 1) AS borrador_id,
      c.id                  AS cliente_id,
      COALESCE(NULLIF(c.nombre_nova,''), c.nombre) AS cliente_nombre,
      c.tipo_cobro,
      li.venta_liq          AS venta_liq,
      cp.cargos_post        AS cargos_post,
      cp.cargos_ddp         AS cargos_ddp,
      cp.cargos_costo       AS cargos_costo,
      cp.cargos_ext         AS cargos_ext
    FROM envios e
    JOIN clientes c ON c.id = e.cliente_id
    LEFT JOIN destinatarios d ON d.id = e.destinatario_id
    -- Venta congelada de la liquidación confirmada (total_usd = total_cobrado + adicional
    -- manual). La consume deriveProfit para la rama de costo real: cuando el envío está
    -- liquidado, el costo real se resta contra ESTA venta (la completa), no contra
    -- total_cobrado. Pre-agregado por envío para no duplicar filas. SOLO lectura.
    -- Los impuestos DDP que entraron en el ítem se restan: UPS los factura aparte del
    -- flete (no están en costo_facturado), así que no son venta a comparar con el costo.
    LEFT JOIN (${SUBQUERY_LIQUIDACION}) li ON li.envio_id = e.id
    LEFT JOIN (${SUBQUERY_CARGOS}) cp ON cp.envio_id = e.id
    WHERE 1=1`;

  const params = [];

  if (desde) {
    sql += ' AND e.fecha >= ?';
    params.push(desde);
  }
  if (hasta) {
    sql += ' AND e.fecha <= ?';
    params.push(hasta);
  }

  sql += ' ORDER BY e.fecha DESC, e.id DESC';

  const rows = await db.prepare(sql).all(...params);

  // Número correlativo de salida (num_sal): se calcula al vuelo sobre TODOS los
  // envíos en orden cronológico de carga (id ASC), NO sobre el subconjunto filtrado.
  // Es global y estable: el id más bajo es 1, el siguiente 2, etc. Filtrar por fecha
  // no renumera nada. No se persiste: al borrar un envío los números se recalculan
  // solos sin huecos en el próximo request.
  const numSalPorEnvio = new Map();
  const todosLosIds = await db
    .prepare('SELECT id, fecha, num_sal_cero, orden_salida FROM envios ORDER BY id ASC')
    .all();
  todosLosIds.forEach((r, i) => numSalPorEnvio.set(r.id, i + 1));

  // Número de salida QUE VE LA OFICINA (`num_sal_mes`): correlativo 1..N por mes, regla
  // única en shared/salidas/numeracion.js (la pantalla usa la misma). Se calcula sobre el
  // mes completo, no sobre las filas del filtro: así el respaldo de UNA SEMANA muestra los
  // números reales (27, 28, 29…) — la oficina los usa como identificador.
  const numSalMesPorEnvio = numerarPorMes(todosLosIds);

  // Bultos por envío: una sola query (sin N+1) y se indexan en memoria por envio_id.
  const bultosPorEnvio = new Map();
  const envioIds = rows.map((r) => r.id);
  if (envioIds.length > 0) {
    const placeholders = envioIds.map(() => '?').join(', ');
    const bultoRows = await db
      .prepare(`
        SELECT id, envio_id, numero_bulto, peso_real, largo, ancho, alto, peso_volumetrico, numero_guia, estado_caja
        FROM envio_bultos
        WHERE envio_id IN (${placeholders})
        ORDER BY envio_id, numero_bulto`)
      .all(...envioIds);
    for (const b of bultoRows) {
      if (!bultosPorEnvio.has(b.envio_id)) bultosPorEnvio.set(b.envio_id, []);
      bultosPorEnvio.get(b.envio_id).push({
        id: b.id,
        numero_bulto: b.numero_bulto,
        peso_real: b.peso_real,
        largo: b.largo,
        ancho: b.ancho,
        alto: b.alto,
        peso_volumetrico: b.peso_volumetrico,
        numero_guia: b.numero_guia,
        estado_caja: b.estado_caja ?? null,
      });
    }
  }

  // Recargos facturados por envío: el desglose (cargos_json) de lo que el courier facturó
  // por esa guía. Puede haber VARIAS filas por envío si la factura se recargó; nos quedamos
  // con la MÁS RECIENTE (mayor id). Una sola query (sin N+1), indexada por envio_id igual
  // que bultosPorEnvio. Sin factura cargada → el envío no está en el mapa → array vacío.
  // Cargos posteriores (25/09): extracargos agregados desde Salidas e impuestos DDP. Van
  // en la fila para el chip "cargo pendiente" y el bloque del modal.
  const cargosPorEnvio = await cargosModel.porEnvios(rows.map((r) => r.id), db);

  const recargosPorEnvio = new Map();
  const fuelFacturadoPorEnvio = new Map();
  const fleteFacturadoPorEnvio = new Map();
  const netoPorEnvio = new Map();
  if (envioIds.length > 0) {
    const placeholders = envioIds.map(() => '?').join(', ');
    // ORDER BY id ASC: al iterar, la fila de mayor id (más reciente) sobrescribe y gana.
    const guiaRows = await db
      .prepare(`
        SELECT envio_id, cargos_json, fuel_facturado, flete_facturado, neto
        FROM factura_guias
        WHERE envio_id IN (${placeholders})
        ORDER BY id ASC`)
      .all(...envioIds);
    for (const g of guiaRows) {
      recargosPorEnvio.set(g.envio_id, parseExtras(g.cargos_json));
      fuelFacturadoPorEnvio.set(g.envio_id, g.fuel_facturado);
      fleteFacturadoPorEnvio.set(g.envio_id, g.flete_facturado);
      netoPorEnvio.set(g.envio_id, g.neto);
    }
  }

  // Devuelve el array de bultos del envío. Multi-bulto: filas reales (id no nulo).
  // Bulto único (sin filas en envio_bultos): un bulto sintético (id null) armado
  // desde los campos primarios del propio envío.
  const bultosDe = (row) => {
    const reales = bultosPorEnvio.get(row.id);
    if (reales && reales.length > 0) return reales;
    return [{
      id: null,
      numero_bulto: 1,
      peso_real: row.peso,
      largo: row.largo,
      ancho: row.ancho,
      alto: row.alto,
      peso_volumetrico: row.peso_volumetrico,
      numero_guia: null,
      // Bulto único sin fila propia: no tiene estado materializado. Cae al semáforo
      // automático del envío (tracking_estado) si el job ya lo pintó; NULL = rojo en la
      // lectura. Para fijarle estado a mano el front materializa la fila.
      estado_caja: row.tracking_estado ?? null,
    }];
  };

  // Fuel% para el desglose de venta: mismo criterio que liquidacion.model → calcularItem.
  // Si el envío tiene fuel_pct propio (congelado) se usa ESE; si es NULL se cae a la config
  // vigente del courier (fuelCfg?.fuel_pct ?? 0). Se lee la config UNA vez (sin N+1) y se
  // indexa por courier; la lectura por courier equivale a obtenerFuel(courier).
  const fuelCfgRows = await configuracionModel.listarFuel();
  const fuelCfgPorCourier = new Map(fuelCfgRows.map((r) => [r.courier, r.fuel_pct]));
  const resolverFuelPct = (row) => {
    if (row.fuel_pct !== null && row.fuel_pct !== undefined) return row.fuel_pct;
    return fuelCfgPorCourier.has(row.courier) ? (fuelCfgPorCourier.get(row.courier) ?? 0) : 0;
  };

  // Desglose de venta (SOLO lectura): descompone total_cobrado en flete/fuel/seguro/adicional
  // con el helper compartido de la Etapa 1, usando el fuel_pct resuelto arriba. Va a nivel
  // envío (no por bulto). total_cobrado falsy (0/null) → sin venta cargada → null.
  const ventaDesgloseDe = (row) => {
    if (!row.total) return null;
    const vd = descomponerVenta({
      total_cobrado: row.total,
      // Cliente con seguro propio: la línea "Seguro" de la venta es el monto negociado
      // congelado al alta (seguro_venta), no la escala de lista (seguro = COSTO).
      seguro: row.seguro_venta ?? row.seguro,
      adicionales: row.adicionales,
      // GoGreen que se le cobra al cliente y no está en el costo (15/12/2026).
      gogreen_venta: row.gogreen_venta,
      derechos: row.derechos,
      otros: row.otros,
      // Fuel de la VENTA: el congelado del cliente con fuel propio (fuel_pct_venta) o, si no
      // hay, el del envío. Mismo criterio que liquidacion.model → calcularItem (04/12/2026).
      fuel_pct: row.fuel_pct_venta !== null && row.fuel_pct_venta !== undefined ? row.fuel_pct_venta : resolverFuelPct(row),
      // Cliente "sin fuel" (fuel_pct_venta = 0): el surge lleva adentro el fuel de la compra.
      fuel_surge_pct: row.fuel_pct_venta === 0 ? resolverFuelPct(row) : null,
      // Mismo dato que le pasa la liquidación: así el bloque Venta de Salidas y el Excel
      // del cliente reparten igual (el fuel del surge en Adicional, el flete en kg × precio).
      extras: row.extras_json,
      venta_json: row.venta_json,
    });
    // Cargos posteriores (01/10): al Adicional y al Total de la venta, como en la liquidación.
    const cargos = cargosPost(row);
    if (cargos) { vd.adicional = r2(vd.adicional + cargos); vd.total = r2(vd.total + cargos); }
    return vd;
  };
  // Venta ajustada a mano (02/11): lo guardado, sin cargos posteriores, para editar en el modal.
  const ventaManualDeRow = (row) => (row.total ? ventaManualDe({ total_cobrado: row.total, venta_json: row.venta_json }) : null);
  const r2 = (n) => Math.round(n * 100) / 100;
  const profitFleteDe = (row) => {
    const vd = ventaDesgloseDe(row);
    if (!vd || row.flete == null) return null;
    return r2(vd.flete - ((Number(row.flete) || 0) - (Number(row.descuento) || 0)));
  };
  // % del profit de flete (28/12/2026, pedido de Felipe): sobre el costo, como el % del profit
  // total → profit flete ÷ flete de tabla del courier neto de su descuento. Sin costo, null.
  const pctFleteDe = (row) => {
    const pf = profitFleteDe(row);
    const costo = (Number(row.flete) || 0) - (Number(row.descuento) || 0);
    if (pf == null || !(costo > 0)) return null;
    return Math.round((pf / costo) * 10000) / 100;
  };

  // Profit/porcentaje/compra_total derivados AL VUELO por deriveProfit (utils/profit.js),
  // la MISMA función que agrega el Dashboard, para que coincidan al centavo.
  const result = rows.map((row) => ({
    id: row.id,
    num_sal: numSalPorEnvio.get(row.id),
    // El correlativo del mes, que es el número que la oficina llama "el envío 27".
    num_sal_mes: numSalMesPorEnvio.get(row.id),
    // El "Nro. Salida" del modal ES el correlativo del mes (20/10): lo que se escribe ahí
    // mueve el envío a esa posición. La columna numero_salida vieja ya no se muestra.
    numero_salida: numSalMesPorEnvio.get(row.id),
    orden_salida: row.orden_salida,
    courier: row.courier,
    fecha: row.fecha,
    numero_guia: row.numero_guia,
    destinatario_nombre: row.destinatario_nombre ?? null,
    destinatario_libreta: row.destinatario_libreta ?? null,
    tracking_estado: row.tracking_estado ?? null,
    tracking_detalle: row.tracking_detalle ?? null,
    tracking_fecha: row.tracking_fecha ?? null,
    // Tarifa DHL +50 kg: este envío se despacha por la OTRA cuenta de DHL. La grilla lo
    // marca para que la oficina sepa contra qué cuenta emitir la guía.
    tarifa_50: row.tarifa_50 ? 1 : 0,
    // GoGreen que se cobra al cliente y no está en el costo (15/12/2026); null en lo viejo.
    gogreen_venta: row.gogreen_venta ?? null,
    // Impuestos DDP facturados por UPS (aparte del costo del flete). NULL = todavía no
    // llegó la factura de impuestos; llega 1-2 meses después de la entrega.
    impuestos_facturados: row.impuestos_facturados ?? null,
    impuestos_factura_id: row.impuestos_factura_id ?? null,
    impuestos_fecha: row.impuestos_fecha ?? null,
    tipo_cobro: row.tipo_cobro,
    cliente_id: row.cliente_id,
    cliente_nombre: row.cliente_nombre,
    destino: row.destino,
    destino_raw: row.destino_raw,
    direccion: row.direccion || (row.tipo_envio === 'importacion' ? 'impo' : 'expo'),
    bulto: row.bulto,
    tipo_paquete: row.tipo_paquete,
    cantidad_bultos: row.cantidad_bultos,
    peso: row.peso,
    largo: row.largo,
    ancho: row.ancho,
    alto: row.alto,
    peso_volumetrico: row.peso_volumetrico,
    peso_facturable: row.peso_facturable,
    asegurado: Boolean(row.asegurado),
    remota: Boolean(row.remota),
    // Envío viejo (sin `entrega`): su flag `remota` equivalía a la tarifa de extendida.
    entrega: row.entrega || (row.remota ? 'extendida' : 'normal'),
    descuento_venta_pct: row.descuento_venta_pct ?? null,
    ddp: Boolean(row.ddp),
    proteccion_doc: Boolean(row.proteccion_doc),
    residencial: Boolean(row.residencial),
    zona: row.zona,
    servicio_ups: row.servicio_ups,
    valor_declarado: row.valor_declarado,
    flete: row.flete,
    descuento: row.descuento,
    seguro: row.seguro,
    fuel: row.fuel,
    // El % de fuel que rige para el envío (09/10): la grilla lo usa para mostrar el surge
    // con su combustible, como lo desglosa la liquidación.
    fuel_pct: resolverFuelPct(row),
    // Fuel de la VENTA cuando es distinto del de la compra (cliente con fuel propio); null si no.
    fuel_pct_venta: row.fuel_pct_venta ?? null,
    derechos: row.derechos,
    adicionales: row.adicionales,
    otros: row.otros,
    extras: parseExtras(row.extras_json),
    total: row.total,
    // Venta COMPLETA (01/10): total_cobrado + cargos posteriores vigentes del envío. Es la
    // columna Venta Total de la grilla; `total` sigue siendo lo congelado al alta.
    cargos_total: cargosPost(row),
    // Gastos externos que NO se le cobran al cliente (16/11): están en la compra, no en la venta.
    cargos_costo: cargosCosto(row),
    // Todo lo externo (cobrado o no): no viene en la factura del courier.
    cargos_externos: cargosExternos(row),
    // Con la venta de la liquidación confirmada si la hay (14/12/2026): la misma que el Dashboard.
    venta_total: ventaEnvio(row),
    venta_desglose: ventaDesgloseDe(row),
    venta_manual: ventaManualDeRow(row),
    // El reparto automático aunque haya ajuste a mano: para el botón "Volver al automático".
    venta_desglose_auto: row.venta_json ? ventaDesgloseDe({ ...row, venta_json: null }) : null,
    // Profit flete (28/10, pedido de Felipe): lo que deja SOLO el flete, sin fuel, seguro,
    // surge ni ningún otro concepto = flete de venta (el que ve el cliente en el desglose)
    // − flete de tabla del courier (neto del descuento de costo). Estimado siempre: la
    // factura del courier no separa el flete por concepto con esa precisión.
    profit_flete: profitFleteDe(row),
    porcentaje_flete: pctFleteDe(row),
    ...deriveProfit(row),
    // La doble vista de la oficina (31/08): el estimado SIEMPRE y el real cuando hay
    // factura, cada uno en su campo. Ninguno pisa al otro; deriveProfit queda igual.
    ...profitDoble(row),
    observaciones: row.observaciones,
    estado_revision: row.estado_revision ?? null,
    // Datos de lo que el courier facturó por este envío (módulo Control de Facturas).
    // Los escalares viven en la propia fila de envios; recargos_facturados es el desglose
    // de la factura MÁS RECIENTE cruzada a este envío (array vacío si no hay factura).
    borrador_id: row.liquidado ? null : (row.borrador_id ?? null),
    costo_facturado: row.costo_facturado ?? null,
    peso_facturado: row.peso_facturado ?? null,
    courier_facturado: row.courier_facturado ?? null,
    fecha_facturado: row.fecha_facturado ?? null,
    recargos_facturados: recargosPorEnvio.get(row.id) ?? [],
    // Flete + fuel (06/10, pedido de administración): UPS los factura juntos en el renglón de
    // la guía (el "neto" de la factura, guardado desde siempre en factura_guias.neto), así que
    // para controlar rápido se muestra la suma nuestra y la facturada, sin dejar de ver cada
    // uno por separado. Vale para todas las facturas, viejas y nuevas; no hay que recargar nada.
    flete_fuel: r2((Number(row.flete) || 0) + (Number(row.fuel) || 0)),
    flete_fuel_ups: netoPorEnvio.get(row.id) != null ? r2(Number(netoPorEnvio.get(row.id))) : null,
    // Anomalías de la factura (05/10): recargos que el envío no tenía previstos, más caros
    // de lo previsto, u otro peso. [] sin factura. Chip ⚠ en Costo UPS + bloque del modal.
    anomalias_factura: row.costo_facturado != null
      ? detectarAnomalias({ ...row, cargos_posteriores: cargosPorEnvio.get(row.id) || [] }, { cargos: recargosPorEnvio.get(row.id) ?? [], peso_facturado: row.peso_facturado, fuel_facturado: fuelFacturadoPorEnvio.get(row.id) ?? null })
      : [],
    num_sal_cero: Boolean(row.num_sal_cero),
    // NO VOLO: el envio sigue en la lista y con su numero, pero no cuenta en ningun total.
    no_volo: Boolean(row.no_volo),
    no_volo_usuario: row.no_volo_usuario ?? null,
    no_volo_en: row.no_volo_en ?? null,
    liquidado: Boolean(row.liquidado),
    fecha_liquidacion: row.fecha_liquidacion,
    liquidacion_id: row.liquidacion_id ?? null,
    cargos: cargosPorEnvio.get(row.id) || [],
    // Lo que todavía no entró en ninguna liquidación. Si el envío NO está liquidado va en
    // la suya (ya está sumado en venta_total); si está liquidado, va en la próxima del cliente.
    cargos_pendientes: (cargosPorEnvio.get(row.id) || []).filter((c) => c.estado === 'pendiente').reduce((s, c) => s + c.monto, 0),
    bultos: bultosDe(row),
  }));

  return result;
}

router.get('/', async (req, res, next) => {
  try {
    res.json(await listarSalidas(req.query));
  } catch (err) {
    next(err);
  }
});

// ── Cierre de período ───────────────────────────────────────────────────────
// Baja el Excel de las salidas de un mes o una semana para archivarlo fuera del sistema.
// Es la última capa de respaldo: una planilla que abre cualquiera, en cualquier máquina,
// sin depender del sistema, del VPS ni de ninguna cuenta nuestra.
//
// Queda asentado en la tabla `cierres` que se hizo, quién y cuántas filas tenía. El
// archivo NO se guarda del lado del servidor a propósito: guardarlo acá sería otra copia
// en el mismo lugar, que es justo lo que este mecanismo viene a evitar.
//
// Va ANTES de cualquier ruta con :id, para que 'exportar' no se lea como un id.

// ── Cargos posteriores (25/09/2026) ──────────────────────────────────────────────────
// Extracargos que se agregan DESPUÉS de cargado el envío (manejo, sobrepeso, área remota,
// DDP…). Van al costo y se le cobran al cliente en la liquidación del envío o, si ya está
// liquidado, en la próxima del cliente (ver models/envio-cargos.model.js).
// Lo usan los tests y scripts (la pantalla tiene la lista de tipos en salidas.js).
router.get('/cargos/tipos', (req, res) => res.json(cargosModel.TIPOS));

// GET /api/salidas/:id/anomalias — las anomalías de la factura de UN envío, recién
// calculadas (03/11/2026). El modal las pide después de guardar o de agregar/anular un
// cargo: antes la fila se actualizaba en memoria y el ⚠ del peso o del recargo seguía
// apareciendo hasta refrescar la pantalla, aunque ya estuviera corregido.
router.get('/:id/anomalias', async (req, res, next) => {
  try {
    const db = getDb();
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'ID inválido' });
    const row = await db.prepare('SELECT * FROM envios WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'Envío no encontrado' });
    if (row.costo_facturado == null) return res.json({ anomalias: [] });
    const g = await db.prepare('SELECT cargos_json, fuel_facturado FROM factura_guias WHERE envio_id = ? ORDER BY id DESC LIMIT 1').get(id);
    const cargosPost = await cargosModel.listarDeEnvio(id, db);
    const anomalias = detectarAnomalias({ ...row, cargos_posteriores: cargosPost }, { cargos: g ? parseExtras(g.cargos_json) : [], peso_facturado: row.peso_facturado, fuel_facturado: g ? g.fuel_facturado : null });
    res.json({ anomalias });
  } catch (e) { next(e); }
});

router.get('/:id/cargos', async (req, res, next) => {
  try {
    res.json(await cargosModel.listarDeEnvio(parseInt(req.params.id, 10)));
  } catch (e) { next(e); }
});

router.post('/:id/cargos', async (req, res, next) => {
  try {
    const cargo = await cargosModel.agregar(parseInt(req.params.id, 10), req.body || {}, req.usuario);
    res.status(201).json(cargo);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.delete('/:id/cargos/:cargoId', async (req, res, next) => {
  try {
    const c = await cargosModel.obtener(parseInt(req.params.cargoId, 10));
    if (!c || Number(c.envio_id) !== parseInt(req.params.id, 10)) return res.status(404).json({ error: 'Cargo inexistente' });
    res.json(await cargosModel.anular(c.id, req.usuario));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});
router.get('/exportar', requireCierre, async (req, res, next) => {
  try {
    const { tipo, mes, semana, desde, hasta } = req.query || {};
    let rango = null;
    if (tipo === 'mes' || mes) rango = cierreService.rangoDelMes(mes || hoyLocal().slice(0, 7));
    else if (tipo === 'semana') rango = cierreService.rangoDeLaSemana(semana);
    else if (desde && hasta) rango = cierreService.rangoLibre(desde, hasta);

    if (!rango) {
      return res.status(400).json({
        error: 'Período inválido. Se espera tipo=mes&mes=AAAA-MM, tipo=semana, o desde y hasta.',
      });
    }

    const filas = await listarSalidas({ desde: rango.desde, hasta: rango.hasta });
    const usuario = req.usuario ? req.usuario.usuario : null;
    const buffer = await cierreService.construirExcel(filas, rango, usuario);

    // El asiento no puede voltear la descarga: si falla el INSERT, el archivo igual sale.
    // Perder el registro es molesto; perder el cierre del mes por eso sería absurdo.
    try {
      await getDb()
        .prepare('INSERT INTO cierres (tipo, desde, hasta, filas, usuario_id, usuario) VALUES (?,?,?,?,?,?)')
        .run(rango.tipo, rango.desde, rango.hasta, filas.length,
          req.usuario ? req.usuario.id : null, usuario);
    } catch (e) {
      console.error('[cierres] no se pudo asentar el cierre:', e.message);
    }

    res.setHeader('Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition',
      `attachment; filename="${cierreService.nombreArchivo(rango)}"`);
    res.setHeader('X-Nova-Filas', String(filas.length));
    res.send(Buffer.from(buffer));
  } catch (err) {
    next(err);
  }
});

// Los últimos cierres hechos. Lo usa la pantalla para mostrar de cuándo es el último, y
// es la misma fuente que mira el panel de salud.
// Fotos para la animación del cierre de semana (22/09/2026): lista lo que haya en
// frontend/assets/finde. Sin base, sin subida: la oficina las deja en la carpeta y listo.
router.get('/finde-fotos', (req, res) => {
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, '../../../frontend/assets/finde');
  let fotos = [];
  try {
    fotos = fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|gif|webp)$/i.test(f)).map((f) => '/assets/finde/' + encodeURIComponent(f));
  } catch (e) { fotos = []; }
  res.json({ fotos });
});

router.get('/cierres', requireCierre, async (req, res, next) => {
  try {
    const filas = await getDb()
      .prepare(`SELECT id, tipo, desde, hasta, filas, usuario, creado_en
                FROM cierres ORDER BY id DESC LIMIT 24`)
      .all();
    res.json(filas);
  } catch (err) {
    next(err);
  }
});

// Recálculo SOLO-CÁLCULO del desglose al editar desde el modal de Salidas. NO persiste
// nada: el frontend muestra el resultado y, si el usuario guarda, lo manda al PATCH (que
// persiste lo recibido, ver más abajo). Reusa el MISMO motor y armado de inputs que el alta
// (buildPesos + calcularDesgloseAlCosto de envio.model.js).
// El modal edita peso/medidas, país y courier: esos tres viajan en el body y GANAN sobre lo
// guardado (país y courier son opcionales por compatibilidad; si no vienen, se usa el del
// envío). Si el país efectivo cambió respecto al guardado se ignora la zona guardada (era un
// override del país viejo) y se re-resuelve desde el país nuevo. El resto (tipo, servicio_ups,
// fob) sale del envío; el fuel% queda congelado del envío (no del config actual).
// Body: { peso_real, largo, alto, ancho, bultos?: [...], pais_destino?, courier? }
//   - bulto único: campos sueltos (peso_real/largo/ancho/alto), sin array bultos.
//   - multi-bulto: array bultos; el peso facturable sale de los bultos.
// Responde: { flete, seguro, fuel, adicionales, total, peso_facturable, peso_volumetrico, zona }
router.post('/:id/recalcular', async (req, res, next) => {
  try {
    const db = getDb();
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'ID inválido' });

    const envio = await db.prepare('SELECT * FROM envios WHERE id = ?').get(id);
    if (!envio) return res.status(404).json({ error: 'Envío no encontrado' });

    const body = req.body || {};

    // pais_destino y courier ahora son editables en el modal, así que el recálculo debe
    // usar lo que el usuario tiene en pantalla (body), no lo guardado. Ambos son OPCIONALES:
    // si no vienen, se cae al valor del envío (compatibilidad con quien hoy no los manda).
    const courierEfectivo = body.courier ?? envio.courier;
    const paisEfectivo = body.pais_destino ?? envio.pais_destino;

    // Validación espejo del PATCH: valores inválidos revientan feo en el motor.
    if (body.courier != null && body.courier !== 'DHL' && body.courier !== 'UPS') {
      return res.status(400).json({ error: "El courier debe ser exactamente 'DHL' o 'UPS'." });
    }
    if (body.pais_destino != null && String(body.pais_destino).trim() === '') {
      return res.status(400).json({ error: 'El país de destino no puede estar vacío.' });
    }

    // Servicio UPS (Saver / Expedited): desde el 07/09 el modal lo edita, así que se toma
    // del body si vino y del envío si no. Caso de administración (07/09): un envío DHL al
    // que le cambiaban el courier a UPS desde Salidas quedaba SIN servicio (DHL no tiene) y
    // el Recalcular moría acá con 400 — y encima conservaba la marca +50 de DHL.
    if (body.servicio_ups != null && body.servicio_ups !== 'UPS_SAV' && body.servicio_ups !== 'UPS_EXP') {
      return res.status(400).json({ error: "El servicio UPS debe ser 'UPS_SAV' (Saver) o 'UPS_EXP' (Expedited)." });
    }
    const servicioUpsEfectivo = body.servicio_ups ?? envio.servicio_ups;
    if (courierEfectivo === 'UPS' && !servicioUpsEfectivo) {
      return res.status(400).json({
        error: 'El envío no tiene servicio UPS: elegí Saver o Expedited en el modal y volvé a recalcular.',
      });
    }

    // Bultos: los del modal si vinieron; si no, los GUARDADOS del envío. Antes, cuando el
    // body no traía bultos se usaba una lista vacía y el peso salía de los campos sueltos
    // —que tampoco venían—, así que un recálculo que solo cambiaba el DDP o el país perdía
    // el peso y devolvía cualquier cosa. Mismo criterio que remota/ddp/entrega: del modal si
    // vino, del envío si no.
    //
    // BULTO ÚNICO CON FILA REAL (04/11/2026, caso de administración): el modal de un envío
    // de un solo bulto manda peso/medidas en los campos sueltos (sin `bultos`), pero si ese
    // bulto tiene fila en envio_bultos (semáforo puesto, guía por bulto, alta por Guías)
    // acá se cargaban LOS GUARDADOS y el motor calculaba con las medidas viejas: tocaban las
    // medidas, apretaban Recalcular y "no movía nada". Si vienen medidas sueltas y el envío
    // tiene a lo sumo una fila, mandan las sueltas.
    const vienenSueltos = ['peso_real', 'largo', 'ancho', 'alto'].some((c) => body[c] !== undefined);
    const guardados = (Array.isArray(body.bultos) && body.bultos.length > 0) ? null : await db
      .prepare('SELECT peso_real, largo, ancho, alto FROM envio_bultos WHERE envio_id = ? ORDER BY numero_bulto')
      .all(id);
    const bultos = guardados === null
      ? body.bultos.map((b) => ({
          peso_real: b.peso_real,
          largo: b.largo,
          ancho: b.ancho,
          alto: b.alto,
        }))
      : (vienenSueltos && guardados.length <= 1) ? [] : guardados;

    // ZONA: la zona guardada es un override atado al país viejo. Si el país efectivo cambió
    // respecto al guardado, usarla daría una tarifa equivocada: pasamos null para que el
    // motor la resuelva desde el país nuevo (si no resuelve, cae al 422 de abajo). Si el
    // país no cambió, se respeta la zona guardada (pudo ser un override manual válido).
    const paisCambio = String(paisEfectivo ?? '').trim() !== String(envio.pais_destino ?? '').trim();

    // El valor declarado (fob) es editable en el modal desde el 14/08 (pedido de
    // administración): el seguro sale de él, así que el recálculo tiene que usar lo que el
    // usuario tiene en pantalla. Mismo criterio que el peso: `undefined` = no lo mandaron,
    // se usa el guardado. Se valida acá porque un fob negativo revienta el motor.
    if (body.fob !== undefined && body.fob !== null
        && (!Number.isFinite(Number(body.fob)) || Number(body.fob) < 0)) {
      return res.status(400).json({ error: 'El valor declarado debe ser un número mayor o igual a 0.' });
    }

    // Inputs editados (peso/medidas/bultos, país, courier, fob) + inputs no editables del envío.
    const data = {
      courier: courierEfectivo,
      servicio_ups: courierEfectivo === 'UPS' ? servicioUpsEfectivo : null,
      tipo_envio: envio.tipo_envio,
      pais_destino: paisEfectivo,
      fob: body.fob !== undefined ? (body.fob ?? 0) : envio.fob,
      zona: paisCambio ? null : envio.zona,
      // Área remota: recargo que ya vive en el desglose guardado. Si NO se re-aplica acá,
      // el primer recálculo lo borra en silencio (mismo bug que país/courier). Viene del
      // modal (body.remota); si no vino, se lee del envío para no perderlo nunca.
      remota: body.remota != null ? body.remota : envio.remota,
      // Zona de entrega: igual criterio que remota y ddp — del modal si vino, del envío
      // si no. Sin `entrega`, un envío viejo cae en 'extendida' y no cambia de precio.
      entrega: body.entrega != null ? body.entrega : envio.entrega,
      // DDP: exactamente el mismo caso que `remota`, y se había quedado afuera. Sin esta
      // línea `data.ddp` llega undefined -> false, y el primer "Recalcular" borra el cargo
      // DDP en silencio: la utilidad del envío queda inflada por ese monto.
      ddp: body.ddp != null ? body.ddp : envio.ddp,
      // Protección de documentos de DHL: mismo criterio que el DDP. Sin esta línea el
      // primer "Recalcular" borraría los 7,50 en silencio.
      proteccion_doc: body.proteccion_doc != null ? body.proteccion_doc : envio.proteccion_doc,
      // Asegurado (09/10): del modal si vino, del envío si no. Es lo que decide el seguro.
      // Si cambió el valor declarado y nadie dijo nada del tilde, se vuelve al automático
      // (desde USD 100): el "no" guardado era por el valor viejo, no una decisión.
      asegurado: body.asegurado != null ? body.asegurado
        : (body.fob !== undefined && Number(body.fob ?? 0) !== Number(envio.fob ?? 0)) ? null
        : envio.asegurado,
      // Entrega residencial (UPS, USD 6): mismo criterio.
      residencial: body.residencial != null ? body.residencial : envio.residencial,
      // Mercadería o documento: en DHL selecciona la tabla de documento (hasta 2 kg). Se
      // toma del modal si vino y si no del envío, igual que remota y ddp. Sin esto, un
      // recálculo sobre un documento lo re-costeaba como mercadería.
      tipo_paquete: body.tipo_paquete != null ? body.tipo_paquete : envio.tipo_paquete,
      // Fuel% congelado del envío: el recálculo respeta el guardado (no el de config actual).
      fuel_pct: envio.fuel_pct,
      // Con porcentaje congelado se usa ese tal cual ('manual' = número fijo). Un envío muy
      // viejo sin fuel_pct sigue la cadena de siempre en vez de quedar en 0.
      fuel_origen: envio.fuel_pct != null ? 'manual' : undefined,
      // Fecha del envío: el surge (UPS impo desde el 27-sep, DHL por calendario) va con la
      // tarifa de SU fecha, igual que en el alta (29/09/2026).
      fecha: envio.fecha,
      // Peso y medidas: del modal si el campo vino en el body, del envío si no. `undefined`
      // es "no lo mandaron" y `null` es "lo borraron a propósito", y son cosas distintas:
      // borrar el peso tiene que dejar el envío sin pesar, pero no mandarlo no puede
      // borrarlo por accidente.
      peso_real: body.peso_real !== undefined ? body.peso_real : envio.peso_real,
      largo: body.largo !== undefined ? body.largo : envio.largo,
      ancho: body.ancho !== undefined ? body.ancho : envio.ancho,
      alto: body.alto !== undefined ? body.alto : envio.alto,
      bultos,
    };

    const { pesoVolumetrico, pesoFacturable } = buildPesos(data);

    // Envío SIN PESAR: no es un error de país, es que todavía no se sabe cuánto pesa. Se
    // devuelve el desglose vacío en vez de un 422, para que el modal muestre los campos en
    // blanco y no un cartel rojo que no ayuda. Es el estado normal de los envíos de los
    // clientes cuyos paquetes no pasan por el depósito, entre que salen y llegan los pesos.
    if (!(Number(pesoFacturable) > 0)) {
      return res.json({
        flete: null, seguro: null, fuel: null, fuel_pct: envio.fuel_pct,
        adicionales: null, extras: [], total: null,
        peso_facturable: pesoFacturable, peso_volumetrico: pesoVolumetrico,
        zona: envio.zona, sin_pesar: true,
      });
    }

    const desglose = await calcularDesgloseAlCosto(data, pesoFacturable);
    if (!desglose) {
      return res.status(422).json({
        error: `No se pudo calcular el desglose: el país "${String(paisEfectivo ?? '').trim()}" `
          + 'no resuelve una zona reconocida por el motor.',
      });
    }

    res.json({
      flete: desglose.flete,
      seguro: desglose.seguro,
      fuel: desglose.fuel,
      fuel_pct: desglose.fuel_pct,
      adicionales: desglose.adicionales,
      extras: desglose.extras || [],
      total: desglose.total,
      peso_facturable: pesoFacturable,
      peso_volumetrico: pesoVolumetrico,
      zona: desglose.zona,
      // Tarifa DHL +50 kg: el recálculo puede CAMBIARLA (subir un envío de 40 a 70 kg lo
      // pasa a la otra cuenta de DHL). Si no viajara acá, el costo se guardaría con la
      // tarifa nueva y la marca quedaría con la vieja: la fila de Salidas no mostraría el
      // chip y la guía se emitiría contra la cuenta equivocada. Regla siete del proyecto:
      // un guardado de dos pasos se olvida siempre.
      tarifa_50: desglose.tarifa_50,
      // Igual que tarifa_50: el GoGreen de venta es parte de la misma foto (15/12/2026).
      gogreen_venta: desglose.gogreen_venta ?? 0,
    });
  } catch (err) {
    next(err);
  }
});

// Campos editables desde la vista Salidas.
// Bloqueados (solo): liquidado, liquidacion_id.
// fecha/cliente_id/courier/pais_destino/num_sal_cero se validan más abajo antes de
// persistir; además, en envíos liquidados fecha y cliente_id quedan congelados (409).
const SALIDAS_EDITABLE = [
  'fecha', 'cliente_id', 'courier', 'pais_destino', 'num_sal_cero',
  // servicio_ups (Saver / Expedited): editable desde el 07/09, porque cambiar el courier a
  // UPS desde el modal dejaba el envío sin servicio y sin poder recalcular.
  'servicio_ups',
  // fob (valor declarado): editable desde el 14/08 a pedido de administración. El seguro
  // sale de él, así que en envíos liquidados queda congelado (está en CAMPOS_PLATA).
  'fob',
  'numero_guia', 'numero_salida', 'bulto', 'tipo_paquete', 'asegurado', 'remota', 'entrega', 'ddp', 'proteccion_doc', 'residencial', 'direccion', 'descuento_venta_pct',
  'peso_real', 'largo', 'ancho', 'alto', 'peso_facturable', 'peso_volumetrico',
  'flete', 'descuento', 'seguro', 'fuel', 'fuel_pct', 'derechos', 'adicionales', 'otros',
  'total_cobrado', 'profit', 'porcentaje', 'observaciones', 'extras_json',
  // tarifa_50 viaja junto al desglose, y SOLO después de un Recalcular (igual que
  // extras_json): es parte de la misma foto del costo, no un campo que se tipee.
  'tarifa_50',
  // GoGreen de venta que no está en el costo: misma regla, solo después de un Recalcular.
  'gogreen_venta',
];

const { esFechaValida } = require('../utils/fecha');

router.patch('/:id', async (req, res, next) => {
  try {
    const db = getDb();
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'ID inválido' });

    const existing = await db.prepare('SELECT * FROM envios WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Envío no encontrado' });

    const picked = {};
    for (const field of SALIDAS_EDITABLE) {
      if (Object.prototype.hasOwnProperty.call(req.body, field)) {
        picked[field] = req.body[field];
      }
    }
    // Documento DHL + "Asegurado" = Protección de Documentos (30/10/2026): si lo que queda
    // guardado es un documento por DHL asegurado, se persiste proteccion_doc = 1 (misma
    // regla que el alta/edición y que el Recalcular, en envio.model normalizarProteccionDoc).
    {
      const mezcla = normalizarProteccionDoc({ ...existing, ...picked });
      if (mezcla.proteccion_doc && !({ ...existing, ...picked }).proteccion_doc) picked.proteccion_doc = 1;
    }

    // extras_json: el front lo manda como ARRAY (el desglose por tipo ya reconciliado)
    // y SOLO después de un Recalcular. Se persiste serializado. Si el campo no vino en
    // el body nunca entra a `picked` (whitelist) → el UPDATE no lo incluye y la columna
    // conserva su valor previo (no se pisa con NULL). Si vino pero no es un array, se
    // descarta el campo: dato inválido no debe romper ni sobrescribir el desglose guardado.
    if (Object.prototype.hasOwnProperty.call(picked, 'extras_json')) {
      if (Array.isArray(picked.extras_json)) {
        picked.extras_json = JSON.stringify(picked.extras_json);
      } else {
        delete picked.extras_json;
      }
    }

    // gogreen_venta: un importe >= 0. Cualquier otra cosa se descarta sin tocar la columna.
    if (Object.prototype.hasOwnProperty.call(picked, 'gogreen_venta')) {
      const v = Number(picked.gogreen_venta);
      if (picked.gogreen_venta === null || picked.gogreen_venta === '' || !Number.isFinite(v) || v < 0) delete picked.gogreen_venta;
      else picked.gogreen_venta = Math.round(v * 100) / 100;
    }

    // tarifa_50 es 0 o 1 y la columna es NOT NULL. Cualquier otra cosa se descarta en vez
    // de romper el guardado o de dejar la marca en un estado que no significa nada.
    if (Object.prototype.hasOwnProperty.call(picked, 'tarifa_50')) {
      const v = picked.tarifa_50;
      if (v === 0 || v === 1 || v === true || v === false || v === '0' || v === '1') {
        picked.tarifa_50 = (v === 1 || v === true || v === '1') ? 1 : 0;
      } else {
        delete picked.tarifa_50;
      }
    }

    // Desglose de VENTA a mano (02/11/2026): el modal manda venta_desglose {flete, fuel,
    // seguro, adicional} cuando la oficina lo tocó; tiene que sumar la venta total (la que
    // viene en el body o la guardada). null = volver al reparto automático. Si no viene y
    // cambia total_cobrado, el ajuste viejo ya no cierra: se borra.
    if (Object.prototype.hasOwnProperty.call(req.body, 'venta_desglose')) {
      const vdIn = req.body.venta_desglose;
      if (vdIn === null) {
        picked.venta_json = null;
      } else if (vdIn && typeof vdIn === 'object') {
        const n = (x) => Math.round((Number(x) || 0) * 100) / 100;
        const vd = { flete: n(vdIn.flete), fuel: n(vdIn.fuel), seguro: n(vdIn.seguro), adicional: n(vdIn.adicional) };
        if ([vd.flete, vd.fuel, vd.seguro, vd.adicional].some((x) => !Number.isFinite(x))) {
          return res.status(400).json({ error: 'El desglose de venta tiene un valor inválido.' });
        }
        const totalRef = Object.prototype.hasOwnProperty.call(picked, 'total_cobrado') ? Number(picked.total_cobrado) : Number(existing.total_cobrado);
        const suma = n(vd.flete + vd.fuel + vd.seguro + vd.adicional);
        if (Math.abs(suma - n(totalRef)) > 0.011) {
          return res.status(400).json({ error: `El desglose de venta suma USD ${suma.toFixed(2)} y la venta total es USD ${n(totalRef).toFixed(2)}: tienen que coincidir.` });
        }
        picked.venta_json = JSON.stringify(vd);
      }
    } else if (Object.prototype.hasOwnProperty.call(picked, 'total_cobrado') && existing.venta_json
      && Math.abs((Number(picked.total_cobrado) || 0) - (Number(existing.total_cobrado) || 0)) > 0.005) {
      picked.venta_json = null;
    }

    // Fuel de VENTA (04/12/2026): si cambia la venta o el cliente, se vuelve a sacar la foto
    // del fuel propio del cliente (o NULL si no tiene). Es lo que hace que la liquidación de
    // un cliente "sin fuel" no muestre fuel. Si la venta no cambia no se toca: un envío
    // vendido con fuel antes del acuerdo conserva su reparto hasta que le recalculen la venta.
    {
      const cambiaVenta = Object.prototype.hasOwnProperty.call(picked, 'total_cobrado')
        && Math.abs((Number(picked.total_cobrado) || 0) - (Number(existing.total_cobrado) || 0)) > 0.005;
      const cambiaCli = Object.prototype.hasOwnProperty.call(picked, 'cliente_id')
        && Number(picked.cliente_id) !== Number(existing.cliente_id);
      if (cambiaVenta || cambiaCli) {
        picked.fuel_pct_venta = await fuelVentaDe(cambiaCli ? picked.cliente_id : existing.cliente_id);
      }
    }

    // Bultos editados (multi-bulto): se persisten aparte del UPDATE plano de envios.
    // Cada bulto se identifica por su id (fila de envio_bultos). El bulto sintético del
    // bulto único no tiene fila (id null) y se ignora: su peso/medidas viajan en `picked`.
    const bultosBody = (Array.isArray(req.body.bultos) ? req.body.bultos : []).filter((b) => b);
    const bultosEdit = bultosBody.filter((b) => b.id != null);
    // Bultos NUEVOS (03/09/2026): el modal de Salidas puede agregar bultos a un envío ya
    // cargado. Caso de la oficina: se carga como de un bulto y después resultan ser dos, y
    // hasta hoy no había forma de sumarlo desde Salidas. Vienen sin id; se insertan.
    const bultosNuevos = bultosBody.filter((b) => b.id == null);
    for (const b of bultosNuevos) {
      const tienePeso = Number(b.peso_real) > 0;
      const tieneMedidas = Number(b.largo) > 0 && Number(b.ancho) > 0 && Number(b.alto) > 0;
      if (!tienePeso && !tieneMedidas) {
        return res.status(400).json({ error: 'Un bulto nuevo necesita al menos el peso o las tres medidas.' });
      }
    }

    if (Object.keys(picked).length === 0 && bultosEdit.length === 0 && bultosNuevos.length === 0) {
      return res.status(400).json({ error: 'No hay campos para actualizar' });
    }

    if (picked.numero_guia !== undefined) {
      picked.numero_guia = String(picked.numero_guia ?? '').trim().toUpperCase() || picked.numero_guia;
    }

    // numero_guia es UNIQUE: validar que no exista en otro envío
    if (picked.numero_guia !== undefined && picked.numero_guia !== existing.numero_guia) {
      if (!picked.numero_guia) {
        return res.status(400).json({ error: 'El número de guía no puede estar vacío' });
      }
      const dupe = await db
        .prepare('SELECT id FROM envios WHERE numero_guia = ? AND id != ?')
        .get(picked.numero_guia, id);
      if (dupe) {
        return res.status(409).json({ error: `Ya existe un envío con la guía "${picked.numero_guia}"` });
      }
    }

    // FRENO DE SEGURIDAD para envíos ya liquidados: cambiar el cliente descuadra una
    // liquidación confirmada y cambiar la fecha puede sacar el envío del período
    // liquidado. Ambos quedan congelados (409); el resto de los campos sí se pueden
    // editar aunque el envío esté liquidado. Solo se rechaza si el valor CAMBIA.
    if (existing.liquidado) {
      const cambiaCliente = Object.prototype.hasOwnProperty.call(picked, 'cliente_id')
        && Number(picked.cliente_id) !== Number(existing.cliente_id);
      const cambiaFecha = Object.prototype.hasOwnProperty.call(picked, 'fecha')
        && picked.fecha !== existing.fecha;
      if (cambiaCliente) {
        return res.status(409).json({
          error: 'El envío está liquidado: no se puede cambiar el cliente (descuadraría una liquidación confirmada).',
        });
      }
      if (cambiaFecha) {
        return res.status(409).json({
          error: 'El envío está liquidado: no se puede cambiar la fecha (podría sacarlo del período liquidado).',
        });
      }

      // ⚠️ Defecto 5 de AUDITORIA-NUMEROS.md: este freno cubría SOLO cliente y fecha,
      // mientras el PUT de /api/envios congela también la plata. Dos rutas, dos reglas
      // para el mismo dato: por acá se pudo cambiar un envío liquidado de USD 200 a 999
      // — el Excel que recibió el cliente decía 200 y el sistema 999. Ahora los campos
      // monetarios quedan congelados igual que en el PUT. Solo se rechaza si CAMBIA.
      // fob está acá aunque no sea un cargo: el seguro sale de él, así que cambiarlo en un
      // envío liquidado movería la plata de una liquidación confirmada por la puerta de atrás.
      // Agregar un bulto cambia el peso facturable y el costo: en un envío liquidado es
      // la misma plata congelada que los campos de abajo.
      if (bultosNuevos.length) {
        return res.status(409).json({
          error: 'El envío está liquidado: no se le pueden agregar bultos (cambiaría el costo de una liquidación confirmada).',
        });
      }
      const CAMPOS_PLATA = ['total_cobrado', 'flete', 'seguro', 'fuel', 'fuel_pct',
        'adicionales', 'otros', 'derechos', 'descuento', 'profit', 'porcentaje',
        // tarifa_50 va acá porque dice con qué tarifa se calculó el flete congelado: si el
        // flete de un envío liquidado no se puede tocar, la tarifa que lo produjo tampoco.
        'peso_facturable', 'fob', 'tarifa_50', 'gogreen_venta'];
      const cambiaPlata = CAMPOS_PLATA.filter((c) =>
        Object.prototype.hasOwnProperty.call(picked, c)
        && Number(picked[c]) !== Number(existing[c]));
      // El desglose de venta a mano también es plata de la liquidación (cambia el Excel).
      if (Object.prototype.hasOwnProperty.call(picked, 'venta_json') && String(picked.venta_json ?? '') !== String(existing.venta_json ?? '')) cambiaPlata.push('desglose de venta');
      // El desglose de recargos (surge, GoGreen, manejo…) también está congelado: un Recalcular
      // en un envío liquidado lo cambiaba por la puerta de atrás (auditoría 05/11/2026).
      if (Object.prototype.hasOwnProperty.call(picked, 'extras_json') && String(picked.extras_json ?? '') !== String(existing.extras_json ?? '')) cambiaPlata.push('desglose de recargos');
      if (cambiaPlata.length > 0) {
        return res.status(409).json({
          error: `El envío está liquidado: no se puede cambiar ${cambiaPlata.join(', ')}. ` +
            'La liquidación confirmada quedó con los valores congelados; si hay que ' +
            'corregir plata, primero hay que anular esa liquidación.',
        });
      }
    }

    // Validación de los campos recién destrabados. Sin esto, un valor inválido rompe
    // con un error crudo de SQLite (CHECK de courier, FK de cliente_id) o corrompe la fila.
    if (Object.prototype.hasOwnProperty.call(picked, 'fecha') && !esFechaValida(picked.fecha)) {
      return res.status(400).json({ error: 'La fecha debe tener formato YYYY-MM-DD válido.' });
    }
    if (Object.prototype.hasOwnProperty.call(picked, 'courier')
        && picked.courier !== 'DHL' && picked.courier !== 'UPS') {
      return res.status(400).json({ error: "El courier debe ser exactamente 'DHL' o 'UPS'." });
    }
    // Servicio UPS: 'UPS_SAV' / 'UPS_EXP' (o null). Si el courier FINAL es UPS tiene que
    // quedar uno; si es DHL se guarda null (DHL no tiene servicio), igual que en el alta.
    {
      const courierFinal = Object.prototype.hasOwnProperty.call(picked, 'courier')
        ? picked.courier : existing.courier;
      if (Object.prototype.hasOwnProperty.call(picked, 'servicio_ups')) {
        const v = picked.servicio_ups;
        if (v !== null && v !== '' && v !== 'UPS_SAV' && v !== 'UPS_EXP') {
          return res.status(400).json({ error: "El servicio UPS debe ser 'UPS_SAV' (Saver) o 'UPS_EXP' (Expedited)." });
        }
        picked.servicio_ups = (v === '' ? null : v);
      }
      if (courierFinal === 'DHL') {
        if (Object.prototype.hasOwnProperty.call(picked, 'courier') || Object.prototype.hasOwnProperty.call(picked, 'servicio_ups')) picked.servicio_ups = null;
      } else if (courierFinal === 'UPS') {
        const servicioFinal = Object.prototype.hasOwnProperty.call(picked, 'servicio_ups')
          ? picked.servicio_ups : existing.servicio_ups;
        // El servicio se exige solo cuando el guardado TOCA el courier o el servicio. Un
        // envío UPS viejo (de antes de que existiera servicio_ups) tiene que poder editar
        // observaciones, DDP o el precio sin que un 400 lo frene (verificar del 08/09:
        // test-ddp-salidas lo detectó; en producción hubiera trabado los UPS de agosto).
        const tocaServicio = Object.prototype.hasOwnProperty.call(picked, 'courier')
          || Object.prototype.hasOwnProperty.call(picked, 'servicio_ups');
        if (!servicioFinal && tocaServicio) {
          return res.status(400).json({ error: 'Un envío UPS necesita el servicio (Saver o Expedited).' });
        }
        // La tarifa +50 es de DHL y de nadie más: si el envío queda en UPS, la marca se
        // borra en el MISMO guardado (regla siete: un guardado de dos pasos se olvida).
        // Caso de administración del 07/09: fila UPS con chip +50 y sin poder recalcular.
        // Solo cuando el guardado toca courier/servicio o la fila todavía tiene la marca:
        // editar las observaciones de un UPS no escribe columnas de plata (29/09/2026).
        if (tocaServicio || existing.tarifa_50) picked.tarifa_50 = 0;
        // El GoGreen también es solo de DHL: un envío que queda en UPS no lo cobra.
        if (tocaServicio || existing.gogreen_venta) picked.gogreen_venta = 0;
      }
    }
    // Valor declarado: número >= 0. null se acepta y se guarda 0 (envío sin valor declarado).
    if (Object.prototype.hasOwnProperty.call(picked, 'fob')) {
      if (picked.fob === null || picked.fob === '') picked.fob = 0;
      if (!Number.isFinite(Number(picked.fob)) || Number(picked.fob) < 0) {
        return res.status(400).json({ error: 'El valor declarado debe ser un número mayor o igual a 0.' });
      }
      picked.fob = Number(picked.fob);
    }
    // Regla de negocio: los documentos van unicamente por DHL. Se evalua el resultado
    // final (lo que viene en el body + lo que ya estaba), porque la edicion es parcial.
    {
      const tipoFinal = Object.prototype.hasOwnProperty.call(picked, 'tipo_paquete')
        ? picked.tipo_paquete : existing.tipo_paquete;
      const courierFinal = Object.prototype.hasOwnProperty.call(picked, 'courier')
        ? picked.courier : existing.courier;
      const esDoc = String(tipoFinal ?? '').trim().toLowerCase() === 'd';
      const cur = String(courierFinal ?? '').trim().toUpperCase();
      if (esDoc && cur && cur !== 'DHL') {
        return res.status(400).json({
          error: `Los documentos se envian unicamente por DHL (se recibio ${cur}).`,
        });
      }
    }
    if (Object.prototype.hasOwnProperty.call(picked, 'cliente_id')) {
      const cli = await db.prepare('SELECT id FROM clientes WHERE id = ?').get(picked.cliente_id);
      if (!cli) {
        return res.status(400).json({ error: `No existe un cliente con id ${picked.cliente_id}.` });
      }
    }
    if (Object.prototype.hasOwnProperty.call(picked, 'pais_destino')
        && String(picked.pais_destino ?? '').trim() === '') {
      return res.status(400).json({ error: 'El país de destino no puede estar vacío.' });
    }
    if (Object.prototype.hasOwnProperty.call(picked, 'num_sal_cero')
        && picked.num_sal_cero !== 0 && picked.num_sal_cero !== 1) {
      return res.status(400).json({ error: 'num_sal_cero debe ser 0 o 1.' });
    }

    // NÚMEROS DE PLATA Y DE PESO: que un valor tipeado mal no entre nunca (punto A5).
    //
    // El caso real: en el modal los campos son <input type="number">; si alguien tipea
    // "1250,50" con coma, el navegador considera el valor INVÁLIDO y devuelve cadena
    // vacía, así que el front mandaba `null` y el envío se guardaba con el flete (o el
    // total) BORRADO. Nadie se enteraba salvo por el profit, que saltaba solo.
    // Ahora el front no deja guardar (avisa cuál campo está mal) y acá se rechaza
    // cualquier cosa que no sea un número: la última línea de defensa está en el
    // servidor, que es el que ve todo lo que entra (importador, API, front viejo).
    //
    // `null` sigue siendo válido: es "vaciar el campo" y hay pantallas que lo usan.
    // profit y porcentaje admiten negativos (un envío puede dar pérdida y hay que verlo);
    // el resto no: un flete o un peso negativo no existe.
    {
      const NUMERICOS_NO_NEGATIVOS = [
        'peso_real', 'largo', 'ancho', 'alto', 'peso_facturable', 'peso_volumetrico',
        'flete', 'descuento', 'seguro', 'fuel', 'fuel_pct', 'derechos', 'adicionales',
        'otros', 'total_cobrado', 'numero_salida',
      ];
      const NUMERICOS_CON_SIGNO = ['profit', 'porcentaje'];
      const ETIQUETAS = {
        peso_real: 'peso de balanza', peso_facturable: 'peso facturable',
        peso_volumetrico: 'peso volumétrico', total_cobrado: 'venta total',
        fuel_pct: 'fuel %', numero_salida: 'número de salida',
      };
      for (const campo of [...NUMERICOS_NO_NEGATIVOS, ...NUMERICOS_CON_SIGNO]) {
        if (!Object.prototype.hasOwnProperty.call(picked, campo)) continue;
        const v = picked[campo];
        if (v === null || v === '') { picked[campo] = null; continue; }
        const n = Number(v);
        const nombre = ETIQUETAS[campo] || campo;
        if (!Number.isFinite(n)) {
          return res.status(400).json({
            error: `El campo "${nombre}" no es un número válido (llegó "${v}"). `
              + 'Los decimales van con punto, no con coma.',
          });
        }
        if (n < 0 && !NUMERICOS_CON_SIGNO.includes(campo)) {
          return res.status(400).json({ error: `El campo "${nombre}" no puede ser negativo.` });
        }
        picked[campo] = n;
      }
    }

    // ZONA: si cambia el país, re-resolver la zona con la MISMA lógica del alta
    // (calcularDesgloseAlCosto → motor). La zona la resuelve el motor desde el país; el
    // POST /:id/recalcular posterior toma pais/zona ya guardados, así que dejarla al día
    // acá basta. Se pasa SIN zona override para que el resultado refleje solo lo que
    // resuelve el país nuevo: si no resuelve (país desconocido y sin zona manual),
    // calcularDesgloseAlCosto devuelve null → NO se pisa la zona vieja y se avisa al front.
    let avisoZona;
    if (Object.prototype.hasOwnProperty.call(picked, 'pais_destino')
        && String(picked.pais_destino).trim() !== String(existing.pais_destino ?? '').trim()) {
      const desgloseZona = await calcularDesgloseAlCosto({
        courier: picked.courier ?? existing.courier,
        servicio_ups: picked.servicio_ups !== undefined ? picked.servicio_ups : existing.servicio_ups,
        tipo_envio: existing.tipo_envio,
        pais_destino: picked.pais_destino,
        fob: existing.fob,
        fuel_pct: existing.fuel_pct,
        tipo_paquete: existing.tipo_paquete,
        zona: undefined,
        peso_real: existing.peso_real,
        largo: existing.largo,
        ancho: existing.ancho,
        alto: existing.alto,
      }, existing.peso_facturable);
      if (desgloseZona) {
        picked.zona = desgloseZona.zona;
      } else {
        avisoZona = `El país "${String(picked.pais_destino).trim()}" no resuelve una zona automática; `
          + 'se conservó la zona anterior. Verificá la zona manualmente.';
      }
    }

    // SEGURO DE VENTA negociado: si la edición toca fob, cliente o courier en un envío
    // NO liquidado, la foto congelada se rehace con la misma regla del alta (los
    // liquidados ya rechazaron el cambio de fob/cliente más arriba; su foto no se toca).
    if (!existing.liquidado
        && ['fob', 'cliente_id', 'courier'].some((c) => Object.prototype.hasOwnProperty.call(picked, c))) {
      picked.seguro_venta = await calcularSeguroVenta(
        picked.cliente_id ?? existing.cliente_id,
        picked.courier ?? existing.courier,
        picked.fob !== undefined ? picked.fob : existing.fob
      );
    }

    // El save persiste lo recibido: NO recalcula el motor ni pisa los costos del payload
    // (el usuario pudo ajustarlos a mano tras Recalcular). El único derivado es el
    // peso_volumetrico por bulto, geometría pura (mismo cálculo que saveBultos del alta).
    // NÚMERO DE SALIDA A MANO (20/10/2026, pedido de la oficina): "Nro. Salida" = N mueve el
    // envío a la posición N de su mes y los demás se corren (shared/salidas/numeracion.js).
    // Cambiar la fecha, o marcarlo "sin numerar", lo devuelve al orden automático, salvo que
    // en la misma edición venga también el número. La columna numero_salida no se persiste.
    const quiereNumero = Object.prototype.hasOwnProperty.call(picked, 'numero_salida') && picked.numero_salida != null && Number(picked.numero_salida) >= 1;
    const pedido = quiereNumero ? Math.floor(Number(picked.numero_salida)) : null;
    delete picked.numero_salida;
    const fechaFinal = Object.prototype.hasOwnProperty.call(picked, 'fecha') ? picked.fecha : existing.fecha;
    const ceroFinal = Object.prototype.hasOwnProperty.call(picked, 'num_sal_cero') ? picked.num_sal_cero : existing.num_sal_cero;
    const cambiaFecha = String(fechaFinal) !== String(existing.fecha);
    let ordenSalida;
    if (quiereNumero && !ceroFinal) {
      const delMes = await db.prepare("SELECT id, fecha, num_sal_cero, orden_salida FROM envios WHERE substr(fecha, 1, 7) = substr(?, 1, 7)").all(fechaFinal);
      const sinEste = delMes.filter((e) => e.id !== id);
      const yo = { id, fecha: fechaFinal, num_sal_cero: 0, orden_salida: null };
      const nums = numerarPorMes([...sinEste, { ...yo, orden_salida: cambiaFecha ? null : existing.orden_salida }]);
      // Si ya tiene ese número no se toca nada (editar otro campo no lo mueve).
      ordenSalida = nums.get(id) === pedido ? undefined : claveParaNumero(yo, [...sinEste, yo], pedido);
    } else if (cambiaFecha || ceroFinal) {
      ordenSalida = null;
    }
    if (ordenSalida !== undefined) picked.orden_salida = ordenSalida;

    await db.transaction(async () => {
      if (Object.keys(picked).length > 0) {
        const setClauses = Object.keys(picked).map((f) => `${f} = ?`).join(', ');
        const values = [...Object.values(picked), id];
        await db
          .prepare(`UPDATE envios SET ${setClauses}, updated_at = datetime('now', 'localtime') WHERE id = ?`)
          .run(...values);
      }

      for (const b of bultosEdit) {
        const pv = Math.round(pesoVolumetricoBulto(b.largo, b.ancho, b.alto) * 1000) / 1000;
        await db
          .prepare(
            `UPDATE envio_bultos
               SET peso_real = ?, largo = ?, ancho = ?, alto = ?, peso_volumetrico = ?
             WHERE id = ? AND envio_id = ?`
          )
          .run(b.peso_real ?? null, b.largo ?? null, b.ancho ?? null, b.alto ?? null, pv, b.id, id);
      }

      // BULTO ÚNICO CON FILA REAL (04/11/2026): el modal manda peso/medidas en los campos
      // sueltos y no en `bultos`, así que la fila 1 de envio_bultos (si existe) quedaba con
      // las medidas viejas: la grilla mostraba el volumétrico viejo y el próximo Recalcular
      // volvía a leerlas. Se espeja la fila con lo que entró en `picked`.
      if (bultosBody.length === 0 && ['peso_real', 'largo', 'ancho', 'alto'].some((c) => Object.prototype.hasOwnProperty.call(picked, c))) {
        const filas = await db.prepare('SELECT id, peso_real, largo, ancho, alto FROM envio_bultos WHERE envio_id = ? ORDER BY numero_bulto').all(id);
        if (filas.length === 1) {
          const f = filas[0];
          const v = (c, actual) => (Object.prototype.hasOwnProperty.call(picked, c) ? picked[c] : actual);
          const largo = Number(v('largo', f.largo)) || 0;
          const ancho = Number(v('ancho', f.ancho)) || 0;
          const alto = Number(v('alto', f.alto)) || 0;
          const pv = Math.round(pesoVolumetricoBulto(largo, ancho, alto) * 1000) / 1000;
          await db
            .prepare('UPDATE envio_bultos SET peso_real = ?, largo = ?, ancho = ?, alto = ?, peso_volumetrico = ? WHERE id = ?')
            .run(v('peso_real', f.peso_real) ?? null, largo, ancho, alto, pv, f.id);
        }
      }

      if (bultosNuevos.length) {
        // El número de bulto sigue al último que exista. Un envío de bulto único no tiene
        // filas en envio_bultos (su bulto vive en los campos del envío): en ese caso el
        // modal manda TODOS los bultos sin id, el primero con los datos del que ya estaba,
        // y acá se crean todas las filas desde 1. Las medidas son NOT NULL en la tabla:
        // un bulto pesado sin medir se guarda con 0 (volumétrico 0, factura por su peso).
        const ultimo = await db
          .prepare('SELECT COALESCE(MAX(numero_bulto), 0) AS n FROM envio_bultos WHERE envio_id = ?')
          .get(id);
        let numero = Number(ultimo.n) || 0;
        for (const b of bultosNuevos) {
          numero += 1;
          const pv = Math.round(pesoVolumetricoBulto(b.largo, b.ancho, b.alto) * 1000) / 1000;
          await db
            .prepare(
              `INSERT INTO envio_bultos (envio_id, numero_bulto, peso_real, largo, ancho, alto, peso_volumetrico)
               VALUES (?, ?, ?, ?, ?, ?, ?)`
            )
            .run(id, numero, b.peso_real ?? null, Number(b.largo) || 0, Number(b.ancho) || 0, Number(b.alto) || 0, pv);
        }
        // cantidad_bultos es lo que muestra la grilla y el Excel del cierre: se lee de las
        // filas, no del body, para que no pueda quedar desfasado.
        await db
          .prepare(`UPDATE envios SET cantidad_bultos = (SELECT COUNT(*) FROM envio_bultos WHERE envio_id = ?),
                    updated_at = datetime('now', 'localtime') WHERE id = ?`)
          .run(id, id);
      }
    });

    // La zona que se muestra = la del servicio usado (13/11/2026): si se cambió el courier
    // (o el país, o expo/impo) la etiqueta se pone al día. No toca importes.
    const zonaNueva = await require('../utils/zona-envio').sincronizarZona(db, id);

    const respuesta = { ok: true };
    if (zonaNueva != null) respuesta.zona = zonaNueva;
    if (ordenSalida !== undefined) respuesta.orden_salida = ordenSalida;
    if (avisoZona) respuesta.aviso_zona = avisoZona;
    // Guía corregida (03/11/2026): si la guía nueva figura en una factura cargada "sin
    // envío", se cruza ahora con los datos guardados de esa factura.
    if (picked.numero_guia !== undefined && picked.numero_guia !== existing.numero_guia) {
      const cruce = await require('../services/cruce-facturas.service').paraEnvio(id, db);
      if (cruce) respuesta.cruce_factura = cruce;
    }
    res.json(respuesta);
  } catch (err) {
    next(err);
  }
});

// Edita un bulto REAL individual (una fila de envio_bultos). Update PARCIAL: actualiza
// solo los campos que vienen en el body, sin pisar los demás.
//   - numero_guia: guías reasignadas (p. ej. UPS) cargadas tal cual. No se valida
//     unicidad: el cruce de facturas todavía usa la guía del envío. Vacío → NULL,
//     para que el frontend vuelva a usar la guía del envío como fallback.
//   - estado_caja: semáforo de caja ('rojo'|'amarillo'|'verde'|NULL para limpiar).
// Para un envío de bulto único (sintético, sin fila) el front NO tiene id de bulto:
// usa PATCH /salidas/envios/:envioId/estado-bulto-unico, que materializa la fila.
router.patch('/bultos/:id', async (req, res, next) => {
  try {
    const db = getDb();
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'ID inválido' });

    const tieneGuia = Object.prototype.hasOwnProperty.call(req.body, 'numero_guia');
    const tieneEstado = Object.prototype.hasOwnProperty.call(req.body, 'estado_caja');
    if (!tieneGuia && !tieneEstado) {
      return res.status(400).json({ error: 'No hay campos para actualizar' });
    }

    const sets = [];
    const values = [];

    if (tieneGuia) {
      const numeroGuia = String(req.body.numero_guia ?? '').trim().toUpperCase() || null;
      sets.push('numero_guia = ?');
      values.push(numeroGuia);
    }

    if (tieneEstado) {
      const estado = normalizarEstadoCaja(req.body.estado_caja);
      if (!estado.ok) {
        return res.status(400).json({ error: "estado_caja inválido (use 'rojo', 'amarillo', 'verde' o vacío)" });
      }
      sets.push('estado_caja = ?');
      values.push(estado.value);
    }

    values.push(id);
    const result = await db
      .prepare(`UPDATE envio_bultos SET ${sets.join(', ')} WHERE id = ?`)
      .run(...values);

    if (result.changes === 0) {
      return res.status(404).json({ error: 'Bulto no encontrado' });
    }

    const bulto = await db
      .prepare('SELECT id, envio_id, numero_bulto, numero_guia, estado_caja FROM envio_bultos WHERE id = ?')
      .get(id);

    res.json(bulto);
  } catch (err) {
    next(err);
  }
});

// Fija el estado_caja de un envío de UN bulto que todavía NO tiene fila en envio_bultos
// (bulto sintético: el GET lo arma al vuelo con id null, por eso el front no tiene id).
// Materializa la fila del bulto 1 copiando peso/medidas/peso_volumetrico/numero_guia del
// envío y le setea el estado. Tras esto el bulto pasa a ser real y futuras ediciones van
// por PATCH /bultos/:id. Si el envío YA tiene bultos reales, 409: este endpoint es solo
// para el caso de bulto único sintético.
router.patch('/envios/:envioId/estado-bulto-unico', async (req, res, next) => {
  try {
    const db = getDb();
    const envioId = parseInt(req.params.envioId, 10);
    if (!Number.isFinite(envioId)) return res.status(400).json({ error: 'ID inválido' });

    if (!Object.prototype.hasOwnProperty.call(req.body, 'estado_caja')) {
      return res.status(400).json({ error: 'Falta estado_caja' });
    }
    const estado = normalizarEstadoCaja(req.body.estado_caja);
    if (!estado.ok) {
      return res.status(400).json({ error: "estado_caja inválido (use 'rojo', 'amarillo', 'verde' o vacío)" });
    }

    const envio = await db
      .prepare('SELECT id, numero_guia, peso_real, largo, ancho, alto, peso_volumetrico FROM envios WHERE id = ?')
      .get(envioId);
    if (!envio) return res.status(404).json({ error: 'Envío no encontrado' });

    const existentes = await db
      .prepare('SELECT COUNT(*) AS n FROM envio_bultos WHERE envio_id = ?')
      .get(envioId);
    if (existentes.n > 0) {
      return res.status(409).json({
        error: 'El envío ya tiene bultos reales; use PATCH /salidas/bultos/:id con el id del bulto',
      });
    }

    // Materializar el bulto 1 desde los campos del envío (espejo del bulto sintético del
    // GET). largo/ancho/alto son NOT NULL en envio_bultos: si el envío no los tiene, se
    // guardan como 0 (envío sin medidas; se pueden corregir editando el bulto).
    const result = await db
      .prepare(
        `INSERT INTO envio_bultos
           (envio_id, numero_bulto, peso_real, largo, ancho, alto, peso_volumetrico, numero_guia, estado_caja)
         VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        envioId,
        envio.peso_real ?? null,
        envio.largo ?? 0,
        envio.ancho ?? 0,
        envio.alto ?? 0,
        envio.peso_volumetrico ?? 0,
        envio.numero_guia ?? null,
        estado.value,
      );

    const bulto = await db
      .prepare('SELECT id, envio_id, numero_bulto, numero_guia, estado_caja FROM envio_bultos WHERE id = ?')
      .get(result.lastInsertRowid);

    res.status(201).json(bulto);
  } catch (err) {
    next(err);
  }
});

// Borra un envío entero, incluso si está liquidado.
// envio_bultos y cargos_adicionales se van solos por ON DELETE CASCADE.
// ── NO VOLÓ ─────────────────────────────────────────────────────────────────
// Marca (o desmarca) un envío que se cargó, se le emitió la guía y NO salió — ni va a
// salir por ahora. La oficina lo venía haciendo a mano en el Excel: pintaba el renglón,
// le escribía "NO VOLÓ" y le borraba la venta y los kilos, para que un envío que nunca
// salió no ensuciara la estadística del mes.
//
// Acá NO se borra nada: la plata y los kilos quedan guardados y simplemente dejan de
// contar (dashboard, perfil del cliente, cierre de mes y liquidaciones). Así el día que
// el envío finalmente sale, el mismo botón lo devuelve a la normalidad sin volver a
// cargar nada.
//
// El número de salida NO se toca: el envío 27 sigue siendo el 27 aunque no vuele
// (pedido expreso de la oficina). Como el correlativo se calcula sobre TODOS los envíos
// por id, con solo dejar la fila en su lugar el número se mantiene solo.
//
// Un envío LIQUIDADO no se puede marcar: ya se le facturó al cliente. Primero hay que
// sacarlo de la liquidación; si no, el sistema diría "esto no salió" y la factura diría
// lo contrario.
router.patch('/:id/no-volo', async (req, res, next) => {
  try {
    const db = getDb();
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'ID inválido' });

    const { no_volo } = req.body || {};
    if (no_volo !== 0 && no_volo !== 1 && no_volo !== true && no_volo !== false) {
      return res.status(400).json({ error: 'no_volo debe ser 0 o 1.' });
    }
    const marcar = no_volo === 1 || no_volo === true;

    const envio = await db
      .prepare('SELECT id, numero_guia, liquidado, no_volo FROM envios WHERE id = ?')
      .get(id);
    if (!envio) return res.status(404).json({ error: 'Envío no encontrado' });

    if (marcar && envio.liquidado) {
      return res.status(409).json({
        error: 'Este envío ya está liquidado: no se puede marcar como "no voló". '
          + 'Primero hay que sacarlo de la liquidación.',
      });
    }

    const usuario = req.usuario ? req.usuario.usuario : null;

    // La fecha la pone SQLite en hora local, como el resto del sistema: con
    // toISOString() (UTC) un envio marcado a las 22:00 quedaria fechado al dia siguiente.
    await db.prepare(
      marcar
        ? `UPDATE envios SET no_volo = 1, no_volo_usuario = ?,
             no_volo_en = datetime('now', 'localtime'),
             updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        : `UPDATE envios SET no_volo = 0, no_volo_usuario = NULL, no_volo_en = NULL,
             updated_at = datetime('now', 'localtime')
           WHERE id = ?`
    ).run(...(marcar ? [usuario, id] : [id]));

    const fila = await db
      .prepare('SELECT no_volo, no_volo_usuario, no_volo_en FROM envios WHERE id = ?')
      .get(id);

    res.json({
      ok: true,
      id,
      no_volo: Boolean(fila.no_volo),
      no_volo_usuario: fila.no_volo_usuario ?? null,
      no_volo_en: fila.no_volo_en ?? null,
    });
  } catch (err) {
    next(err);
  }
});

// liquidacion_items es RESTRICT: hay que sacar sus filas a mano antes de borrar el
// envío, y mantener consistente el liquidaciones.total (snapshot, no se recalcula solo).
// Si el envío era el único de su liquidación, la liquidación queda vacía y se borra.
router.delete('/:id', async (req, res, next) => {
  try {
    const db = getDb();
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'ID inválido' });

    const existing = await db.prepare('SELECT id, liquidado FROM envios WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Envío no encontrado' });

    // FRENO DE SEGURIDAD (01/09) — LA OTRA PUERTA A LA PLATA DE UNA LIQUIDACIÓN.
    //
    // El 13/08 se tapó el PATCH: un envío liquidado no puede cambiar de cliente, de fecha
    // ni de plata, porque descuadraría una liquidación confirmada. Pero el botón Borrar
    // seguía abierto: restaba el importe del total, borraba el ítem y, si era el único,
    // BORRABA LA LIQUIDACIÓN CONFIRMADA ENTERA. Sin confirmación, sin rol de admin y sin
    // papelera, al alcance de cualquiera de los 9 usuarios. Era el punto A1 del listado.
    //
    // Regla: un envío que está en una liquidación CONFIRMADA no se borra. Los borradores
    // sí se pueden borrar (es lo que permite limpiar un borrador equivocado); para sacar
    // un envío de una confirmada hay que anular esa liquidación primero, que es una
    // decisión consciente y con su propia pantalla.
    const enConfirmada = await db.prepare(`
      SELECT l.id
      FROM liquidacion_items li
      JOIN liquidaciones l ON l.id = li.liquidacion_id
      WHERE li.envio_id = ? AND l.estado = 'confirmada'
      LIMIT 1`).get(id);
    if (enConfirmada || existing.liquidado) {
      const cual = enConfirmada ? ` (liquidación #${enConfirmada.id})` : '';
      return res.status(409).json({
        error: `El envío está liquidado: no se puede borrar porque descuadraría una `
          + `liquidación confirmada${cual}. Para sacarlo, primero hay que anular esa liquidación.`,
      });
    }

    await db.transaction(async () => {
      // Normalmente a lo sumo un item por envío, pero manejamos varios por robustez.
      const items = await db
        .prepare('SELECT id, liquidacion_id, total_usd FROM liquidacion_items WHERE envio_id = ?')
        .all(id);

      // Liquidaciones tocadas por este envío: candidatas a quedar vacías.
      const liquidacionesAfectadas = new Set();

      for (const item of items) {
        // El total de la liquidación es un snapshot: le restamos el aporte de este item.
        await db
          .prepare('UPDATE liquidaciones SET total = ROUND(total - ?, 2) WHERE id = ?')
          .run(item.total_usd, item.liquidacion_id);
        await db
          .prepare('DELETE FROM liquidacion_items WHERE id = ?')
          .run(item.id);
        liquidacionesAfectadas.add(item.liquidacion_id);
      }

      // Borramos el envío ANTES de tocar las liquidaciones: envios.liquidacion_id
      // todavía referencia la liquidación (FK RESTRICT), así que la liquidación no
      // puede borrarse mientras el envío exista. envio_bultos y cargos_adicionales
      // se van solos por ON DELETE CASCADE.
      await db.prepare('DELETE FROM envios WHERE id = ?').run(id);

      // Recién ahora, sin el envío refiriéndolas, borramos las liquidaciones vacías.
      for (const liquidacionId of liquidacionesAfectadas) {
        const restantes = await db
          .prepare('SELECT COUNT(*) AS n FROM liquidacion_items WHERE liquidacion_id = ?')
          .get(liquidacionId);
        if (restantes.n === 0) {
          await db.prepare('DELETE FROM liquidaciones WHERE id = ?').run(liquidacionId);
        }
      }
    });

    res.json({ ok: true, id });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
// listarSalidas se exporta para el cierre de período (cierre.service) y para que la
// tanda de tracking-auto pruebe el fallback del bulto sintético contra el GET real.
module.exports.listarSalidas = listarSalidas;
