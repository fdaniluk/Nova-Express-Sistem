/**
 * cotizador-web.service.js — el precio que ve un visitante de la web pública (11/12/2026).
 *
 * ═══ QUÉ HACE ═══
 * Recibe un envío (sentido, país, valor declarado y bultos) y devuelve como mucho DOS
 * precios finales: "Económico" (el más barato) y "Rápido" (el más barato de los servicios
 * express). Nada más: ni flete, ni fuel, ni zona, ni recargos, ni el nombre del courier.
 *
 * ═══ CON QUÉ CALCULA ═══
 * Con el MISMO motor y la misma resolución que el cotizador de la oficina
 * (cotizacion.service + shared/cotizador/cotizador-core). Lo único propio de la web es:
 *   · la ganancia: la de Configuración → "Ganancia cotizador web %". Sin ese valor NO cotiza;
 *   · el fuel: el Fuel Nova, que es el que viene puesto en el cotizador de la oficina;
 *   · el seguro: según el valor declarado, igual que la oficina (asegura desde USD 100);
 *   · el redondeo: el total se redondea para ARRIBA al dólar entero.
 * Por eso el precio de la web es, para el mismo envío, el techo del precio de la oficina
 * con esa ganancia. Hay un test que lo fija contra el link de cotización (mismo motor).
 *
 * ═══ "RÁPIDO" ═══
 * El sistema no tiene tiempos de tránsito cargados. "Rápido" se define por el tipo de
 * servicio: los express (DHL Express Worldwide y UPS Worldwide Saver) contra el diferido
 * (UPS Worldwide Expedited). Si el más barato ya es un express, hay una sola opción.
 *
 * ═══ LO QUE NO SE COTIZA SOLO ═══
 * Por encima de los máximos (bultos, kilos por bulto, kilos totales), cuando ningún
 * servicio tiene tarifa o cuando una pieza queda fuera de lo que los servicios aceptan,
 * la respuesta es "consultanos por WhatsApp". Un precio público mal dado en un envío
 * grande es el error caro; ahí cotiza una persona.
 */
const cotizacionService = require('./cotizacion.service');
const { calcularPesos, canonizarPais } = require('./calculos.service');
const {
  cotizarServicio, ZONAS_DHL, ZONAS_UPS, ZONAS_UPS_I,
  ups2027,
} = require('../../../shared/cotizador/cotizador-core');

const WHATSAPP = '+54 9 11 6500-2047';
const WHATSAPP_LINK = 'https://wa.me/5491165002047';

const SERVICIOS = ['DHL', 'UPS_EXP', 'UPS_SAV'];
// Los servicios express. UPS_EXP (Expedited) es el diferido: nunca es "Rápido".
const RAPIDOS = new Set(['DHL', 'UPS_SAV']);

const r2 = (n) => Math.round(n * 100) / 100;
const enteroPositivo = (v, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : def;
};

/** Topes y máximos. Se leen del entorno cada vez (los tests los achican). */
function limites() {
  return {
    porHora: enteroPositivo(process.env.WEB_COTIZADOR_TOPE_HORA, 20),
    porDia: enteroPositivo(process.env.WEB_COTIZADOR_TOPE_DIA, 500),
    maxBultos: enteroPositivo(process.env.WEB_COTIZADOR_MAX_BULTOS, 10),
    maxKgBulto: enteroPositivo(process.env.WEB_COTIZADOR_MAX_KG_BULTO, 50),
    maxKgTotal: enteroPositivo(process.env.WEB_COTIZADOR_MAX_KG_TOTAL, 100),
  };
}

function paises() {
  return [...new Set([
    ...Object.keys(ZONAS_DHL), ...Object.keys(ZONAS_UPS), ...Object.keys(ZONAS_UPS_I),
  ])].sort((a, b) => a.localeCompare(b, 'es'));
}

// La web puede mandar "12,5" o "12.5": vale lo mismo (el 10/12 un navegador en inglés leyó
// "12,5" como 125 en Puntos de venta; acá no se repite).
function aNumero(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v !== 'string') return NaN;
  const t = v.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return NaN;
  return Number(t);
}

const sinAcentos = (s) => String(s).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Revisa lo que mandó la web. Devuelve { ok:true, datos } o { ok:false, campo, mensaje }.
 * No mira máximos: eso es `excedeMaximos`, que no es un error del pedido sino un envío
 * que se cotiza a mano.
 */
function validar(body) {
  const b = body && typeof body === 'object' ? body : {};
  const mal = (campo, mensaje) => ({ ok: false, campo, mensaje });

  const tipo = String(b.tipo || '').trim().toLowerCase();
  if (tipo !== 'export' && tipo !== 'import') {
    return mal('tipo', 'Indicá si es una exportación ("export") o una importación ("import").');
  }

  const paisCrudo = typeof b.pais === 'string' ? b.pais.trim().slice(0, 60) : '';
  if (!paisCrudo) return mal('pais', 'Elegí el país.');
  const lista = paises();
  const canon = canonizarPais(paisCrudo);
  const pais = lista.find((p) => p === canon) || lista.find((p) => sinAcentos(p) === sinAcentos(paisCrudo));
  if (!pais) return mal('pais', 'No reconocemos ese país. Elegilo de la lista.');

  const valor = aNumero(b.valor_declarado);
  if (!Number.isFinite(valor) || valor < 0) {
    return mal('valor_declarado', 'Indicá el valor declarado de la mercadería en dólares (0 si no tiene valor comercial).');
  }

  if (!Array.isArray(b.bultos) || b.bultos.length === 0) {
    return mal('bultos', 'Cargá al menos un bulto con peso y medidas.');
  }
  if (b.bultos.length > 200) return mal('bultos', 'Son demasiados bultos para cotizar por acá.');
  const bultos = [];
  for (let i = 0; i < b.bultos.length; i++) {
    const x = b.bultos[i] && typeof b.bultos[i] === 'object' ? b.bultos[i] : {};
    const fila = {
      peso_real: aNumero(x.peso), largo: aNumero(x.largo), ancho: aNumero(x.ancho), alto: aNumero(x.alto),
    };
    const completo = Object.values(fila).every((n) => Number.isFinite(n) && n > 0);
    if (!completo) {
      return mal('bultos', `Al bulto ${i + 1} le falta el peso (kg) o alguna medida (cm). Tienen que ser números mayores a cero.`);
    }
    if (fila.peso_real > 1000 || fila.largo > 1000 || fila.ancho > 1000 || fila.alto > 1000) {
      return mal('bultos', `Revisá el bulto ${i + 1}: el peso va en kilos y las medidas en centímetros.`);
    }
    bultos.push(fila);
  }

  return { ok: true, datos: { tipo, pais, valor: r2(valor), bultos } };
}

/** Peso facturable de UN bulto, con el redondeo de la oficina (medio kilo para arriba). */
function facturableDe(x) {
  const vol = (x.largo * x.ancho * x.alto) / 5000;
  return Math.ceil(Math.max(x.peso_real, vol) * 2) / 2;
}

function pesos(datos) {
  const pesoReal = datos.bultos.reduce((s, x) => s + x.peso_real, 0);
  const { pesoFacturable } = calcularPesos(pesoReal, datos.bultos);
  return { pesoReal: r2(pesoReal), pesoFacturable };
}

/** null si entra en lo que se cotiza solo; si no, el motivo interno. */
function excedeMaximos(datos, pesoFacturable) {
  const lim = limites();
  if (datos.bultos.length > lim.maxBultos) return 'bultos';
  if (datos.bultos.some((x) => facturableDe(x) > lim.maxKgBulto)) return 'peso_bulto';
  if (pesoFacturable > lim.maxKgTotal) return 'peso_total';
  return null;
}

/**
 * El cálculo. `gananciaPct` viene de Configuración (el que llama ya verificó que existe).
 * Devuelve:
 *   { estado:'ok', publico:{…lo que viaja a la web…}, interno:{…lo que se guarda…} }
 *   { estado:'consultar', motivo, interno }
 *   { estado:'no_disponible', motivo:'sin_fuel' }
 */
// Ganancia que le toca a un servicio. Para UPS, desde que rige la tarifa 2027, la de
// Configuración más lo que falta para que el precio quede 7 % arriba del de 2026.
function gananciaUps2027(servicio, tipo, gananciaPct, fecha = null) {
  if (!/^UPS/.test(String(servicio)) || !ups2027(fecha)) return gananciaPct;
  const { nuevoPct } = require('./aumento-ups-2027.service');
  return nuevoPct(gananciaPct, tipo === 'import' ? 'import' : 'export');
}

async function calcular(datos, gananciaPct) {
  const { pesoReal, pesoFacturable } = pesos(datos);
  const base = { peso_real: pesoReal, peso_facturable: pesoFacturable, ganancia_pct: gananciaPct, fuel_pct: null };

  const excede = excedeMaximos(datos, pesoFacturable);
  if (excede) return { estado: 'consultar', motivo: excede, interno: base };

  const bultosProc = datos.bultos.map((x, i) => ({
    num: i + 1,
    pr: x.peso_real,
    pv: (x.largo * x.ancho * x.alto) / 5000,
    pf: facturableDe(x),
    l: x.largo, a: x.ancho, al: x.alto,
    dims: [x.largo, x.ancho, x.alto].sort((m, n) => n - m),
  }));

  const validas = [];
  let huboFuel = false;
  let fuelUsado = null;
  for (const servicio of SERVICIOS) {
    // UPS 2027 (15/12/2026, Felipe): desde el 20/12/2026 el precio de UPS sube 7 % para todos,
    // también acá. La tabla de UPS sube 6 % (expo) o 5 % (impo) y lo que falta va en la
    // ganancia, igual que a los clientes (aumento-ups-2027.service). La "Ganancia cotizador
    // web %" de Configuración no se toca: es una sola y también rige para DHL.
    const gananciaServicio = gananciaUps2027(servicio, datos.tipo, gananciaPct);
    // La MISMA resolución que la oficina cuando cotiza sin cliente: ganancia a mano y
    // Fuel Nova (el que viene puesto en el desplegable del cotizador).
    const entrada = await cotizacionService.normalizarEntrada({
      profitPct: gananciaServicio,
      profitManual: true,
      fuenteFuel: 'nova',
      servicio,
      tipo: datos.tipo,
      pais: datos.pais,
      pesoFacturable,
      fob: datos.valor,
      bultos: datos.bultos,
      contenido: 'paquete',
    });
    // Sin fuel cargado el precio saldría por debajo del costo: ese servicio no se ofrece.
    if (!(Number(entrada.fuelPct) > 0)) continue;
    huboFuel = true;
    fuelUsado = Number(entrada.fuelPct);

    const r = cotizarServicio(servicio, {
      pais: datos.pais,
      tipo: datos.tipo,
      pf: pesoFacturable,
      fob: datos.valor,
      fuelPct: entrada.fuelPct,
      profitPct: gananciaServicio,
      bultosProc,
      zonaOverride: entrada.zona,
      contenido: 'paquete',
    });
    if (!r) continue;                                           // sin tarifa para ese país
    if (r.contornoWarn) continue;                               // pieza fuera de medida
    if (Array.isArray(r.avisosTope) && r.avisosTope.length) continue; // pieza que el servicio no toma así
    const total = r2(r.total);
    if (!(total > 0)) continue;
    validas.push({
      servicio,
      total,
      precio: Math.ceil(total),
      rapido: RAPIDOS.has(servicio),
      conSeguro: (r.extras || []).some(([n, m]) => /seguro/i.test(String(n)) && Number(m) > 0),
    });
  }

  base.fuel_pct = fuelUsado;
  if (!huboFuel) return { estado: 'no_disponible', motivo: 'sin_fuel' };
  if (!validas.length) return { estado: 'consultar', motivo: 'sin_tarifa', interno: base };

  // Más barato primero; a igual precio final, primero el express (así "coinciden").
  const orden = (a, b) => (a.precio - b.precio) || (Number(b.rapido) - Number(a.rapido)) || (a.total - b.total);
  const eco = [...validas].sort(orden)[0];
  const rap = validas.filter((v) => v.rapido).sort(orden)[0] || null;

  let opciones;
  let elegidas;
  if (rap && (rap.servicio === eco.servicio || rap.precio === eco.precio)) {
    opciones = [{ id: 'unica', nombre: 'Económico y rápido', precio: rap.precio }];
    elegidas = { economico: rap, rapido: rap };
  } else if (rap) {
    opciones = [
      { id: 'economico', nombre: 'Económico', precio: eco.precio },
      { id: 'rapido', nombre: 'Rápido', precio: rap.precio },
    ];
    elegidas = { economico: eco, rapido: rap };
  } else {
    opciones = [{ id: 'economico', nombre: 'Económico', precio: eco.precio }];
    elegidas = { economico: eco, rapido: null };
  }

  return {
    estado: 'ok',
    /* LISTA BLANCA: esto es TODO lo que viaja a la web. Nada del motor pasa entero. */
    publico: {
      ok: true,
      moneda: 'USD',
      peso_facturable: pesoFacturable,
      incluye_seguro: Boolean(elegidas.economico.conSeguro || (elegidas.rapido && elegidas.rapido.conSeguro)),
      opciones,
    },
    interno: {
      ...base,
      precio_economico: elegidas.economico.precio,
      precio_rapido: elegidas.rapido ? elegidas.rapido.precio : null,
      servicio_economico: elegidas.economico.servicio,
      servicio_rapido: elegidas.rapido ? elegidas.rapido.servicio : null,
      total_economico: elegidas.economico.total,
      total_rapido: elegidas.rapido ? elegidas.rapido.total : null,
    },
  };
}

const TEXTO_CONSULTAR = {
  bultos: 'Para esta cantidad de bultos te armamos la cotización a medida.',
  peso_bulto: 'Para bultos de este peso o tamaño te armamos la cotización a medida.',
  peso_total: 'Para envíos de este peso te armamos la cotización a medida.',
  sin_tarifa: 'Este envío necesita una cotización a medida.',
};

/** La respuesta "consultanos": mismo molde siempre, para que la web la pinte igual. */
function respuestaConsultar(motivoInterno) {
  return {
    ok: false,
    motivo: 'consultar',
    mensaje: `${TEXTO_CONSULTAR[motivoInterno] || TEXTO_CONSULTAR.sin_tarifa} Consultanos por WhatsApp al ${WHATSAPP}.`,
    whatsapp: WHATSAPP,
    whatsapp_link: WHATSAPP_LINK,
  };
}

function respuestaError(motivo, mensaje, extra = {}) {
  return { ok: false, motivo, mensaje, whatsapp: WHATSAPP, whatsapp_link: WHATSAPP_LINK, ...extra };
}

module.exports = {
  WHATSAPP, WHATSAPP_LINK, SERVICIOS,
  limites, paises, validar, calcular, respuestaConsultar, respuestaError, gananciaUps2027,
};
