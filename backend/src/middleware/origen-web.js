/**
 * origen-web.js — el cotizador de la web pública solo atiende pedidos que vienen de la web
 * de Nova Express (11/12/2026).
 *
 * El navegador le pone a cada pedido la cabecera `Origin` con el dominio de la página que
 * lo hizo. Acá se compara contra la lista de dominios permitidos:
 *   · si está, se le contestan las cabeceras CORS con ESE dominio (no con "*");
 *   · si no está, o no vino, 403.
 *
 * Qué frena y qué no: frena que OTRA página web use el cotizador desde el navegador de sus
 * visitantes. NO frena a un programa que invente la cabecera; para eso están los topes
 * (por visitante y por día) del controlador. Por eso las dos cosas van juntas.
 *
 * Dominios de prueba (una vista previa de la web, un localhost): se agregan en el entorno,
 *   WEB_COTIZADOR_ORIGENES=https://vista-previa.ejemplo.app,http://localhost:5173
 * y no quedan escritos en el código.
 */
const { respuestaError } = require('../services/cotizador-web.service');

// También sin https (21/12/2026): la web no redirige sola de http a https, y a quien entra
// escribiendo "novaexpress.com.ar" el navegador lo puede dejar en http. Rechazarlo le
// mostraba "el cotizador no está disponible" a un visitante legítimo de la propia web.
const FIJOS = [
  'https://novaexpress.com.ar', 'https://www.novaexpress.com.ar',
  'http://novaexpress.com.ar', 'http://www.novaexpress.com.ar',
];

function origenesPermitidos() {
  const extra = String(process.env.WEB_COTIZADOR_ORIGENES || '')
    .split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  return [...new Set([...FIJOS, ...extra])];
}

function corsWeb(req, res, next) {
  const origen = req.headers.origin;
  const permitido = Boolean(origen) && origenesPermitidos().includes(origen);

  res.setHeader('Vary', 'Origin');
  if (permitido) {
    res.setHeader('Access-Control-Allow-Origin', origen);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  // La "consulta previa" del navegador: se contesta acá, sin cuerpo. Si el dominio no está
  // permitido va sin cabeceras CORS y el propio navegador corta el pedido.
  if (req.method === 'OPTIONS') return res.status(204).end();

  if (!permitido) {
    return res.status(403).json(respuestaError(
      'origen_no_permitido',
      'Este cotizador solo funciona desde la web de Nova Express.',
    ));
  }
  req.origenWeb = origen;
  return next();
}

module.exports = { corsWeb, origenesPermitidos };
