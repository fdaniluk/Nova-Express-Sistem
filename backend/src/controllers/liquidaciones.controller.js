const liquidacionModel = require('../models/liquidacion.model');
const envioModel = require('../models/envio.model');
const excelService = require('../services/excel.service');
const { nombreArchivo } = require('../services/liquidacion-documento');
const cotizacionService = require('../services/cotizacion.service');
const { cotizarEnvio, desglosarCosto } = require('../services/calculos.service');

async function pendientes(req, res, next) {
  try {
    res.json(await envioModel.listarPendientesPorCliente(req.query));
  } catch (e) {
    next(e);
  }
}

async function preview(req, res, next) {
  try {
    const { cliente_id, envio_ids, cargos, cotizaciones, conceptos, cargos_anteriores_ids } = req.body;
    // envio_ids puede venir vacío: liquidación solo de cargos de envíos anteriores (05/10).
    if (!cliente_id || !Array.isArray(envio_ids)) {
      return res.status(400).json({ error: 'cliente_id y envio_ids son obligatorios' });
    }
    res.json(await liquidacionModel.preview({
      cliente_id,
      envio_ids,
      cargos: cargos || [],
      cotizaciones: cotizaciones || [],
      conceptos: Array.isArray(conceptos) ? conceptos : [],
      cargos_anteriores_ids: Array.isArray(cargos_anteriores_ids) ? cargos_anteriores_ids : null,
    }));
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    next(e);
  }
}

async function crear(req, res, next) {
  try {
    const {
      cliente_id, periodo_desde, periodo_hasta, envio_ids, cargos, cotizaciones, confirmar,
      reemplazar_borradores, permitir_duplicado, formato, conceptos, cargos_anteriores_ids,
    } = req.body;
    if (!cliente_id || !periodo_desde || !periodo_hasta || !Array.isArray(envio_ids)) {
      return res
        .status(400)
        .json({ error: 'cliente_id, periodo_desde, periodo_hasta y envio_ids son obligatorios' });
    }
    const liq = await liquidacionModel.crear({
      cliente_id,
      periodo_desde,
      periodo_hasta,
      envio_ids,
      cargos: cargos || [],
      cotizaciones: cotizaciones || [],
      conceptos: Array.isArray(conceptos) ? conceptos : [],
      confirmar: Boolean(confirmar),
      reemplazar_borradores: Array.isArray(reemplazar_borradores) ? reemplazar_borradores : [],
      permitir_duplicado: Boolean(permitir_duplicado),
      usuario: req.usuario ? req.usuario.usuario : null,
      formato: formato || null,
      cargos_anteriores_ids: Array.isArray(cargos_anteriores_ids) ? cargos_anteriores_ids : null,
    });
    res.status(201).json(liq);
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    // Pendiente 52: 409 con la lista de borradores que ya tienen esos envíos.
    if (e.status === 409) return res.status(409).json({ error: e.message, borradores: e.borradores || [] });
    next(e);
  }
}

async function confirmar(req, res, next) {
  try {
    // La pantalla manda su selección actual y el modelo la compara con el borrador: si
    // difieren, 409 (el borrador pegado — sospecha 6 de AUDITORIA-NUMEROS.md).
    const esperados = Array.isArray(req.body && req.body.envio_ids) ? req.body.envio_ids : null;
    const liq = await liquidacionModel.confirmar(req.params.id, esperados, req.usuario ? req.usuario.usuario : null, req.body && req.body.formato);
    if (!liq) return res.status(404).json({ error: 'Liquidación no encontrada' });
    res.json(liq);
  } catch (e) {
    if (e.status === 400 || e.status === 409) return res.status(e.status).json({ error: e.message, codigo: e.codigo, desactualizados: e.desactualizados });
    next(e);
  }
}

// DELETE /api/liquidaciones/:id — SOLO borradores. Existe por dos motivos: la pantalla
// invalida y borra el borrador viejo cuando cambia la selección (así no se acumulan), y
// la oficina puede sacar de encima borradores muertos (los #12 y #30 del limitador L1).
async function eliminar(req, res, next) {
  try {
    const r = await liquidacionModel.eliminarBorrador(req.params.id);
    if (!r) return res.status(404).json({ error: 'Liquidación no encontrada' });
    res.json({ ok: true });
  } catch (e) {
    if (e.status === 409) return res.status(409).json({ error: e.message });
    next(e);
  }
}

// POST /api/liquidaciones/:id/anular { motivo } — anula una CONFIRMADA (10/11/2026).
async function anular(req, res, next) {
  try {
    const liq = await liquidacionModel.anular(req.params.id, {
      usuario: req.usuario ? req.usuario.usuario : null,
      motivo: req.body && req.body.motivo,
    });
    if (!liq) return res.status(404).json({ error: 'Liquidación no encontrada' });
    res.json(liq);
  } catch (e) {
    if (e.status === 400 || e.status === 409) return res.status(e.status).json({ error: e.message });
    next(e);
  }
}

async function listar(req, res, next) {
  try {
    res.json(await liquidacionModel.listar(req.query));
  } catch (e) {
    next(e);
  }
}

async function obtener(req, res, next) {
  try {
    const liq = await liquidacionModel.buscarPorId(req.params.id);
    if (!liq) return res.status(404).json({ error: 'Liquidación no encontrada' });
    res.json(liq);
  } catch (e) {
    next(e);
  }
}

// Excel (de siempre) o PDF (04/11/2026): GET /:id/export?formato=pdf, o /:id/export.pdf.
async function exportar(req, res, next) {
  try {
    const liq = await liquidacionModel.buscarPorId(req.params.id);
    if (!liq) return res.status(404).json({ error: 'Liquidación no encontrada' });
    const pdf = req.query.formato === 'pdf' || /\.pdf$/i.test(req.path);
    if (pdf) {
      const buffer = await require('../services/liquidacion-pdf.service').exportarLiquidacionPdf(liq);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo(liq, 'pdf')}"`);
      return res.send(buffer);
    }
    const buffer = await excelService.exportarLiquidacion(liq);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo(liq, 'xlsx')}"`);
    res.send(buffer);
  } catch (e) {
    next(e);
  }
}

// Endpoint para cotizar un envío puntual sin guardarlo
async function cotizar(req, res, next) {
  try {
    // TODA la resolución de parámetros vive en cotizacion.service. Este handler ya no
    // decide nada: recibe, normaliza y llama al motor.
    //
    // Antes armaba acá el fuel, la zona y el profit, y cada pantalla mandaba lo suyo por
    // su cuenta. Así se desviaron cuatro veces (contenido, ddp, el fuel en 0 de "Calcular
    // venta", y el profit resuelto sin país). Mientras la resolución esté en un solo
    // lugar, una pantalla nueva no puede inventar su propia versión de la verdad.
    //
    // Acepta las dos formas:
    //   · body plano, como siempre (el cotizador manual y las liquidaciones);
    //   · { envio_id } y el servidor saca del envío todo lo que no venga en el body
    //     (lo usa "Calcular venta" de Salidas). Lo que venga en el body PISA al envío,
    //     porque la pantalla puede estar editando el peso o el país antes de guardar.
    const entrada = await cotizacionService.normalizarEntrada(req.body || {});

    if (!entrada.servicio || !entrada.pesoFacturable) {
      return res.status(400).json({ error: 'servicio y pesoFacturable son obligatorios' });
    }
    // Freno (14/12/2026): cliente por kilo sin precio en esta zona y con % general 0 → la
    // venta saldría a costo. No se cotiza hasta que se cargue el precio o se ponga la
    // ganancia a mano (profitManual), que siempre se respeta.
    if (entrada.a_costo) {
      return res.status(409).json({ error: entrada.advertencia, codigo: 'venta_a_costo' });
    }

    const resultado = cotizarEnvio({
      pais: entrada.pais,
      tipo: entrada.tipo,
      servicio: entrada.servicio,
      pesoFacturable: entrada.pesoFacturable,
      fob: entrada.fob,
      fuelPct: entrada.fuelPct,
      profitPct: entrada.profitPct,
      zonaOverride: entrada.zona,
      bultos: entrada.bultos,
      remota: false,
      entrega: entrada.entrega,
      ddp: entrada.ddp,
      proteccionDoc: entrada.proteccionDoc,
      residencial: Boolean(entrada.residencial),
      contenido: entrada.contenido,
      precioKgVenta: entrada.precioKgVenta,
      seguroPropio: entrada.seguroPropio,
      fecha: entrada.fecha,
      descuentoPct: entrada.descuentoPct,
      asegurado: entrada.asegurado,
      surgeConFuelPct: entrada.surgeConFuelPct,
    });

    if (!resultado) {
      const desc = entrada.pais ? `País "${entrada.pais}"` : `Zona ${entrada.zona}`;
      return res.status(404).json({ error: `${desc} no encontrado para ${entrada.servicio}` });
    }

    // Cliente con fuel propio (04/12/2026): la venta salió con SU fuel, pero la compra no
    // cambia porque el courier nos cobra el fuel igual. El motor arma el "costo" con un solo
    // fuel, así que acá se rehace con el de la compra: si no, a un cliente "sin fuel" le
    // figuraría una compra sin fuel y una utilidad inflada en lo que cuesta ese fuel.
    // Para todo cliente sin fuel propio los dos fuels son el mismo y no se toca nada.
    // Desde el 14/12/2026 se rehace SIEMPRE, no solo con fuel propio: con seguro propio del
    // cliente la cuenta del motor (ganancia = solo flete) dejaba el seguro de venta adentro
    // del costo y la pantalla mostraba una ganancia más chica que la real (FOB 5.000 al 3 %:
    // costo 252,44 + 46,48 en vez de 177,44 + 121,48). La compra es la que se congela al alta.
    {
      const fuelCompra = entrada.fuelPctCosto != null ? entrada.fuelPctCosto : entrada.fuelPct;
      const costo = desglosarCosto({
        pais: entrada.pais,
        tipo: entrada.tipo,
        servicio: entrada.servicio,
        pesoFacturable: entrada.pesoFacturable,
        fob: entrada.fob,
        fuelPct: fuelCompra,
        zonaOverride: entrada.zona,
        bultos: entrada.bultos,
        remota: false,
        entrega: entrada.entrega,
        ddp: entrada.ddp,
        proteccionDoc: entrada.proteccionDoc,
        residencial: Boolean(entrada.residencial),
        contenido: entrada.contenido,
        fecha: entrada.fecha,
        asegurado: entrada.asegurado,
      });
      if (costo) {
        const r2 = (n) => Math.round(n * 100) / 100;
        resultado.precioBase = r2(costo.total);
        resultado.profitMonto = r2(resultado.precioFinal - costo.total);
        resultado.utilidad = resultado.profitMonto;
      }
    }

    res.json({
      ...resultado,
      fuel_costo_aplicado: entrada.fuelPctCosto,
      fuel_costo_origen: entrada.fuel_costo_origen,
      profit_aplicado: entrada.profitPct,
      profit_origen: entrada.profit_origen,
      modo_venta: entrada.modo_venta,
      precio_kg_aplicado: entrada.precio_kg_aplicado,
      fuel_aplicado: entrada.fuelPct,
      fuel_origen: entrada.fuel_origen,
      seguro_propio: entrada.seguroPropio,
      zona_aplicada: entrada.zona,
      descuento_aplicado: entrada.descuentoPct,
      advertencia: entrada.advertencia,
    });
  } catch (e) {
    if (e.status === 404) return res.status(404).json({ error: e.message });
    next(e);
  }
}

module.exports = { pendientes, preview, crear, confirmar, eliminar, anular, listar, obtener, exportar, cotizar };
