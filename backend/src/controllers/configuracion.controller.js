const configuracionModel = require('../models/configuracion.model');

// Devuelve los TRES fuels: NOVA, DHL y UPS. NOVA va primero porque es el que se usa por
// defecto al cargar un envio. La forma de cada fila es la misma para los tres, asi la
// pantalla no necesita casos especiales.
async function listarFuel(req, res, next) {
  try {
    res.json(await configuracionModel.listarFuelTodos());
  } catch (e) {
    next(e);
  }
}

async function actualizarFuel(req, res, next) {
  try {
    const courier = req.params.courier?.toUpperCase();
    if (!['DHL', 'UPS', 'NOVA'].includes(courier)) {
      return res.status(400).json({ error: 'Courier debe ser DHL, UPS o NOVA' });
    }
    // Acepta "31,75" además de 31.75 (05/10/2026) y guarda con dos decimales.
    const fuel_pct = typeof req.body.fuel_pct === 'string' ? req.body.fuel_pct.trim().replace(',', '.') : req.body.fuel_pct;
    if (fuel_pct === undefined || fuel_pct === '' || Number.isNaN(Number(fuel_pct))) {
      return res.status(400).json({ error: 'fuel_pct es obligatorio y numérico' });
    }
    // Un fuel negativo no existe, y uno de 500% es un dedazo. Se rechazan los dos: este
    // numero multiplica el flete de TODOS los envios nuevos, no es lugar para adivinar.
    const pct = Math.round(Number(fuel_pct) * 100) / 100;
    if (pct < 0 || pct > 200) {
      return res.status(400).json({ error: 'El fuel debe estar entre 0 y 200%.' });
    }
    const cfg = courier === 'NOVA'
      ? await configuracionModel.actualizarFuelNova(pct)
      : await configuracionModel.actualizarFuel(courier, pct);
    res.json(cfg);
  } catch (e) {
    next(e);
  }
}

async function historialFuel(req, res, next) {
  try {
    const courier = req.query.courier?.toUpperCase();
    if (courier === 'NOVA') {
      return res.json(await configuracionModel.historialFuelNova());
    }
    res.json(await configuracionModel.historialFuel(courier));
  } catch (e) {
    next(e);
  }
}

async function listarUmbrales(req, res, next) {
  try {
    res.json(await configuracionModel.listarUmbrales());
  } catch (e) {
    next(e);
  }
}

async function actualizarUmbral(req, res, next) {
  try {
    const courier = req.params.courier?.toUpperCase();
    if (!['DHL', 'UPS'].includes(courier)) {
      return res.status(400).json({ error: 'Courier debe ser DHL o UPS' });
    }
    const { ganancia_minima_pct } = req.body;
    if (ganancia_minima_pct === undefined || Number.isNaN(Number(ganancia_minima_pct))) {
      return res.status(400).json({ error: 'ganancia_minima_pct es obligatorio y numérico' });
    }
    const cfg = await configuracionModel.actualizarUmbral(courier, Number(ganancia_minima_pct));
    res.json(cfg);
  } catch (e) {
    next(e);
  }
}

async function historialUmbral(req, res, next) {
  try {
    const courier = req.query.courier?.toUpperCase();
    res.json(await configuracionModel.historialUmbral(courier));
  } catch (e) {
    next(e);
  }
}

async function listarTolerancias(req, res, next) {
  try {
    res.json(await configuracionModel.listarTolerancias());
  } catch (e) {
    next(e);
  }
}

// Valida un porcentaje de tolerancia: numérico, no negativo, rango razonable 0 a 100.
function validarTolerancia(valor, nombre) {
  const n = Number(valor);
  if (valor === undefined || valor === null || valor === '' || Number.isNaN(n)) {
    return `${nombre} es obligatorio y numérico`;
  }
  if (n < 0 || n > 100) {
    return `${nombre} debe estar entre 0 y 100`;
  }
  return null;
}

// Valida un umbral por monto absoluto (USD o kg): numérico y no negativo. Sin tope de 100,
// a diferencia de los porcentajes: un desvío en USD/kg puede ser cualquier valor positivo.
function validarMonto(valor, nombre) {
  const n = Number(valor);
  if (valor === undefined || valor === null || valor === '' || Number.isNaN(n)) {
    return `${nombre} es obligatorio y numérico`;
  }
  if (n < 0) {
    return `${nombre} no puede ser negativo`;
  }
  return null;
}

async function actualizarTolerancias(req, res, next) {
  try {
    const courier = req.params.courier?.toUpperCase();
    if (!['DHL', 'UPS'].includes(courier)) {
      return res.status(400).json({ error: 'Courier debe ser DHL o UPS' });
    }
    const {
      tolerancia_peso_pct, tolerancia_costo_pct,
      tolerancia_costo_usd, tolerancia_peso_kg,
    } = req.body;
    const errPeso = validarTolerancia(tolerancia_peso_pct, 'tolerancia_peso_pct');
    if (errPeso) return res.status(400).json({ error: errPeso });
    const errCosto = validarTolerancia(tolerancia_costo_pct, 'tolerancia_costo_pct');
    if (errCosto) return res.status(400).json({ error: errCosto });
    const errCostoUsd = validarMonto(tolerancia_costo_usd, 'tolerancia_costo_usd');
    if (errCostoUsd) return res.status(400).json({ error: errCostoUsd });
    const errPesoKg = validarMonto(tolerancia_peso_kg, 'tolerancia_peso_kg');
    if (errPesoKg) return res.status(400).json({ error: errPesoKg });
    const cfg = await configuracionModel.actualizarTolerancias(
      courier,
      Number(tolerancia_peso_pct), Number(tolerancia_costo_pct),
      Number(tolerancia_costo_usd), Number(tolerancia_peso_kg)
    );
    res.json(cfg);
  } catch (e) {
    next(e);
  }
}

// Fecha de corte del control (ver configuracion.model.js).
async function obtenerCorte(req, res, next) {
  try {
    res.json({ fecha_corte_control: await configuracionModel.obtenerFechaCorte() });
  } catch (e) { next(e); }
}

async function actualizarCorte(req, res, next) {
  try {
    const { fecha_corte_control } = req.body || {};
    const v = String(fecha_corte_control || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(new Date(`${v}T12:00:00`).getTime())) {
      return res.status(400).json({ error: 'fecha_corte_control debe ser una fecha YYYY-MM-DD válida.' });
    }
    res.json(await configuracionModel.actualizarFechaCorte(v));
  } catch (e) { next(e); }
}

// Revisión mensual de recargos UPS/DHL (04/11/2026): el botón "Ya los revisé" del panel de Salud.
async function obtenerRecargosRevisados(req, res, next) {
  try {
    res.json({ recargos_revisados: await configuracionModel.obtenerRecargosRevisados() });
  } catch (e) { next(e); }
}
async function marcarRecargosRevisados(req, res, next) {
  try {
    const { hoyLocal } = require('../utils/fecha');
    const v = String((req.body || {}).recargos_revisados || hoyLocal()).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return res.status(400).json({ error: 'recargos_revisados debe ser una fecha YYYY-MM-DD.' });
    res.json(await configuracionModel.marcarRecargosRevisados(v));
  } catch (e) { next(e); }
}

async function obtenerProforma(req, res, next) {
  try {
    res.json({ proforma_proximo: await configuracionModel.obtenerProformaProximo() });
  } catch (e) { next(e); }
}

async function actualizarProforma(req, res, next) {
  try {
    const n = Number(String((req.body || {}).proforma_proximo ?? '').trim());
    if (!Number.isInteger(n) || n <= 0) {
      return res.status(400).json({ error: 'proforma_proximo debe ser un número entero mayor que cero.' });
    }
    res.json(await configuracionModel.actualizarProformaProximo(n));
  } catch (e) { next(e); }
}

async function obtenerMargen(req, res, next) {
  try {
    res.json({ margen_objetivo_pct: await configuracionModel.obtenerMargenObjetivo() });
  } catch (e) { next(e); }
}

// null / vacío borra la línea; un número entre 0 y 500 la fija.
async function actualizarMargen(req, res, next) {
  try {
    const raw = (req.body || {}).margen_objetivo_pct;
    if (raw === null || raw === '' || raw === undefined) {
      res.json(await configuracionModel.actualizarMargenObjetivo(null));
      return;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0 || n > 500) {
      return res.status(400).json({ error: 'margen_objetivo_pct debe ser un porcentaje entre 0 y 500 (o vacío para sacar la línea).' });
    }
    res.json(await configuracionModel.actualizarMargenObjetivo(n));
  } catch (e) { next(e); }
}

// ── Cotizador de la web pública (11/12/2026) ──────────────────────────────────────
// La ganancia con la que cotiza la web. Vacío = apagado: el endpoint público responde
// "no disponible". No hay valor por defecto a propósito (decisión de Felipe).
const cotizadorWeb = require('../services/cotizador-web.service');
const registroWeb = require('../models/web-cotizacion.model');
const { origenesPermitidos } = require('../middleware/origen-web');

const NOMBRE_SERVICIO = {
  DHL: 'DHL Express Worldwide', UPS_EXP: 'UPS Worldwide Expedited', UPS_SAV: 'UPS Worldwide Saver',
};

// La ganancia va por tramos de peso facturable (21/12/2026): `ganancia_pct` es la de hasta
// 20 kg (y la que enciende el cotizador); las otras dos, en null, usan esa.
async function estadoCotizadorWeb() {
  const g = await configuracionModel.obtenerGananciasWeb();
  const lim = cotizadorWeb.limites();
  return {
    ganancia_pct: g ? g.hasta_20 : null,
    ganancia_20_50_pct: g ? g.de_20_a_50 : null,
    ganancia_mas_50_pct: g ? g.mas_de_50 : null,
    cortes_kg: cotizadorWeb.CORTES_GANANCIA,
    encendido: g !== null,
    consultas_hoy: await registroWeb.contarHoy(),
    tope_diario: lim.porDia,
    tope_por_hora: lim.porHora,
    maximos: { bultos: lim.maxBultos, kg_por_bulto: lim.maxKgBulto, kg_totales: lim.maxKgTotal },
    dominios: origenesPermitidos(),
    paises: cotizadorWeb.paises(),
  };
}

async function obtenerCotizadorWeb(req, res, next) {
  try { res.json(await estadoCotizadorWeb()); } catch (e) { next(e); }
}

function leerGanancia(raw) {
  if (raw === null || raw === undefined || raw === '') return { vacio: true };
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim().replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0 || n > 500) return { error: true };
  return { valor: Math.round(n * 100) / 100 };
}

// Un tramo que NO viene en el pedido no se toca; si viene vacío, se borra (y ese peso pasa
// a usar la ganancia de hasta 20 kg).
async function actualizarCotizadorWeb(req, res, next) {
  try {
    const b = req.body || {};
    const g = leerGanancia(b.ganancia_pct);
    if (g.error) {
      return res.status(400).json({ error: 'La ganancia del cotizador web tiene que ser un porcentaje mayor a 0 y hasta 500 (o vacío para apagarlo).' });
    }
    const cambios = { hasta_20: g.vacio ? null : g.valor };
    for (const [campo, clave, nombre] of [
      ['ganancia_20_50_pct', 'de_20_a_50', 'de 20 a 50 kg'],
      ['ganancia_mas_50_pct', 'mas_de_50', 'de más de 50 kg'],
    ]) {
      if (b[campo] === undefined) continue;
      const t = leerGanancia(b[campo]);
      if (t.error) {
        return res.status(400).json({ error: `La ganancia ${nombre} tiene que ser un porcentaje mayor a 0 y hasta 500 (o vacío para usar la de hasta 20 kg).` });
      }
      cambios[clave] = t.vacio ? null : t.valor;
    }
    await configuracionModel.actualizarGananciaWeb(cambios);
    res.json(await estadoCotizadorWeb());
  } catch (e) { next(e); }
}

// La prueba desde Configuración: el MISMO cálculo que la web, con sesión. No pasa por el
// filtro de dominio ni por los topes, y no deja fila en web_cotizaciones. Acepta una
// ganancia sin guardar para poder comparar porcentajes antes de encender el cotizador.
// Además de lo que vería la web, muestra por dentro qué servicio es cada opción.
async function probarCotizadorWeb(req, res, next) {
  try {
    const b = req.body || {};
    const g = leerGanancia(b.ganancia_pct);
    const g2 = leerGanancia(b.ganancia_20_50_pct);
    const g3 = leerGanancia(b.ganancia_mas_50_pct);
    if (g.error || g2.error || g3.error) return res.status(400).json({ error: 'La ganancia a probar tiene que ser un porcentaje mayor a 0 y hasta 500.' });
    const guardadas = await configuracionModel.obtenerGananciasWeb();
    // Cada tramo: lo escrito en la prueba; si está vacío, lo guardado.
    const aProbar = {
      hasta_20: g.vacio ? (guardadas ? guardadas.hasta_20 : null) : g.valor,
      de_20_a_50: g2.vacio ? (guardadas ? guardadas.de_20_a_50 : null) : g2.valor,
      mas_de_50: g3.vacio ? (guardadas ? guardadas.mas_de_50 : null) : g3.valor,
    };
    if (aProbar.hasta_20 === null) {
      return res.status(400).json({ error: 'Cargá una ganancia para probar: el cotizador web no tiene ninguna definida.' });
    }
    const v = cotizadorWeb.validar(b);
    if (!v.ok) return res.status(400).json({ error: v.mensaje, campo: v.campo });

    const r = await cotizadorWeb.calcular(v.datos, aProbar);
    // La que le tocó a ESTE envío por su peso, y la que le tocaría con lo guardado.
    const pesoFact = (r.interno || {}).peso_facturable;
    const ganancia = cotizadorWeb.gananciaPara(pesoFact, aProbar);
    const guardada = guardadas ? cotizadorWeb.gananciaPara(pesoFact, guardadas) : null;
    if (r.estado === 'no_disponible') {
      return res.status(400).json({ error: 'No hay Fuel Nova cargado: sin fuel el cotizador web no da precio. Cargalo en la pestaña Fuel.' });
    }
    const i = r.interno || {};
    res.json({
      ganancia_pct: ganancia,
      ganancia_guardada: guardada,
      // Tal cual la recibiría la web.
      respuesta: r.estado === 'ok' ? r.publico : cotizadorWeb.respuestaConsultar(r.motivo),
      // Solo para la oficina: esto NO viaja a la web.
      interno: {
        motivo: r.estado === 'ok' ? null : r.motivo,
        peso_real: i.peso_real,
        peso_facturable: i.peso_facturable,
        fuel_pct: i.fuel_pct,
        economico: i.servicio_economico ? { servicio: NOMBRE_SERVICIO[i.servicio_economico], total: i.total_economico } : null,
        rapido: i.servicio_rapido ? { servicio: NOMBRE_SERVICIO[i.servicio_rapido], total: i.total_rapido } : null,
      },
    });
  } catch (e) { next(e); }
}

module.exports = {
  obtenerRecargosRevisados, marcarRecargosRevisados,
  obtenerMargen, actualizarMargen,
  obtenerCotizadorWeb, actualizarCotizadorWeb, probarCotizadorWeb,
  obtenerProforma, actualizarProforma,
  obtenerCorte, actualizarCorte,
  listarFuel, actualizarFuel, historialFuel,
  listarUmbrales, actualizarUmbral, historialUmbral,
  listarTolerancias, actualizarTolerancias,
};
