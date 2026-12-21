/**
 * publico-web.controller.js — el cotizador de la web pública (11/12/2026).
 *
 *   GET  /api/publico/web/cotizador  → si está encendido, la lista de países y los máximos
 *   POST /api/publico/web/cotizar    → uno o dos precios finales, nada más
 *
 * Sin sesión, como las otras rutas de /publico. Lo que lo protege, en este orden:
 *   1. el dominio (middleware origen-web, montado en server.js): 403;
 *   2. la ganancia tiene que estar cargada en Configuración: si no, 503 "no disponible";
 *   3. el tope por visitante (por hora) y el tope general (por día): 429;
 *   4. los datos tienen que estar completos: 400;
 *   5. los máximos de bultos y kilos: no es error, responde "consultanos por WhatsApp".
 * Los pasos 1 a 4 NO guardan nada; el 5 y toda cotización calculada dejan su fila en
 * web_cotizaciones.
 *
 * La respuesta sale armada del servicio por LISTA BLANCA. Acá no se agrega ningún campo
 * del motor: un test escanea la respuesta contra una lista de palabras prohibidas.
 */
const servicio = require('../services/cotizador-web.service');
const configuracionModel = require('../models/configuracion.model');
const registro = require('../models/web-cotizacion.model');

// Las cotizaciones se atienden DE A UNA (una fila). Contar las consultas, calcular y guardar
// tiene que ser un solo paso: si dos pedidos del mismo visitante se atendieran a la vez, los
// dos contarían antes de que se guarde el primero y pasarían el tope. El cálculo tarda
// milisegundos, así que la fila no se nota.
let fila = Promise.resolve();
function enFila(tarea) {
  const turno = fila.then(tarea, tarea);
  fila = turno.catch(() => {});
  return turno;
}

function ipDe(req) {
  return String(req.ip || (req.socket && req.socket.remoteAddress) || 'desconocida').slice(0, 64);
}

const NO_DISPONIBLE = 'El cotizador en línea no está disponible en este momento. Consultanos por WhatsApp al '
  + `${servicio.WHATSAPP}.`;

async function info(req, res) {
  try {
    const ganancia = await configuracionModel.obtenerGananciaWeb();
    const lim = servicio.limites();
    res.json({
      disponible: ganancia !== null,
      moneda: 'USD',
      paises: servicio.paises(),
      maximos: { bultos: lim.maxBultos, kg_por_bulto: lim.maxKgBulto, kg_totales: lim.maxKgTotal },
      seguro_desde_usd: 100,
      whatsapp: servicio.WHATSAPP,
      whatsapp_link: servicio.WHATSAPP_LINK,
    });
  } catch (e) {
    console.error('[cotizador-web] error al informar el estado:', e);
    res.status(500).json(servicio.respuestaError('error', NO_DISPONIBLE));
  }
}

async function cotizar(req, res) {
  const ip = ipDe(req);
  try {
    // 2. Sin ganancia definida no hay precio: mejor "no disponible" que un número inventado.
    const ganancia = await configuracionModel.obtenerGananciasWeb();
    if (ganancia === null) {
      return res.status(503).json(servicio.respuestaError('no_disponible', NO_DISPONIBLE));
    }

    const salida = await enFila(async () => {
      // 3. Topes.
      const lim = servicio.limites();
      if ((await registro.contarDeVisitanteUltimaHora(ip)) >= lim.porHora) {
        return {
          estado: 429,
          reintentar: '3600',
          cuerpo: servicio.respuestaError(
            'limite_visitante',
            `Llegaste al máximo de cotizaciones por hora. Probá más tarde o consultanos por WhatsApp al ${servicio.WHATSAPP}.`,
          ),
        };
      }
      if ((await registro.contarHoy()) >= lim.porDia) {
        return {
          estado: 429,
          cuerpo: servicio.respuestaError(
            'limite_diario',
            `El cotizador en línea llegó a su máximo por hoy. Consultanos por WhatsApp al ${servicio.WHATSAPP}.`,
          ),
        };
      }

      // 4. Datos.
      const v = servicio.validar(req.body);
      if (!v.ok) {
        return { estado: 400, cuerpo: servicio.respuestaError('datos_invalidos', v.mensaje, { campo: v.campo }) };
      }

      // 5. Cálculo (o "consultanos" si pasa los máximos).
      const r = await servicio.calcular(v.datos, ganancia);
      if (r.estado === 'no_disponible') {
        return { estado: 503, cuerpo: servicio.respuestaError('no_disponible', NO_DISPONIBLE) };
      }

      const i = r.interno || {};
      await registro.registrar({
        ip,
        origen: req.origenWeb || null,
        tipo: v.datos.tipo,
        pais: v.datos.pais,
        bultos: v.datos.bultos.length,
        peso_real: i.peso_real,
        peso_facturable: i.peso_facturable,
        valor: v.datos.valor,
        detalle_json: JSON.stringify(v.datos.bultos.slice(0, 20)),
        resultado: r.estado === 'ok' ? 'ok' : 'consultar',
        motivo: r.estado === 'ok' ? null : r.motivo,
        precio_economico: i.precio_economico,
        precio_rapido: i.precio_rapido,
        servicio_economico: i.servicio_economico,
        servicio_rapido: i.servicio_rapido,
        ganancia_pct: i.ganancia_pct,
        fuel_pct: i.fuel_pct,
        navegador: String(req.headers['user-agent'] || '').slice(0, 200) || null,
      });

      return { estado: 200, cuerpo: r.estado === 'ok' ? r.publico : servicio.respuestaConsultar(r.motivo) };
    });

    if (salida.reintentar) res.setHeader('Retry-After', salida.reintentar);
    return res.status(salida.estado).json(salida.cuerpo);
  } catch (e) {
    // El error real queda en el log del servidor; a la web le va un mensaje genérico (el
    // manejador general devuelve el texto del error, y acá del otro lado no está la oficina).
    console.error('[cotizador-web] error al cotizar:', e);
    return res.status(500).json(servicio.respuestaError(
      'error',
      `No pudimos calcular la cotización. Consultanos por WhatsApp al ${servicio.WHATSAPP}.`,
    ));
  }
}

module.exports = { info, cotizar };
