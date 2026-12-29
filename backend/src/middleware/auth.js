const crypto = require('crypto');
const { buscarSesionConUsuario, borrarSesionPorTokenHash } = require('../models/auth.model');

function sha256(str) {
  return crypto.createHash('sha256').update(str).digest('hex');
}

async function requireAuth(req, res, next) {
  try {
    const token = req.cookies && req.cookies.nova_session;
    if (!token) return res.status(401).json({ error: 'No autenticado' });

    const tokenHash = sha256(token);
    const session = await buscarSesionConUsuario(tokenHash);

    if (!session) return res.status(401).json({ error: 'Sesión inválida' });

    if (new Date(session.expira_en) < new Date()) {
      await borrarSesionPorTokenHash(tokenHash).catch(() => {});
      return res.status(401).json({ error: 'Sesión expirada' });
    }

    if (!session.activo) return res.status(401).json({ error: 'Usuario inactivo' });

    req.usuario = {
      id: session.usuario_id,
      usuario: session.usuario,
      rol: session.rol,
      ver_dashboard: session.ver_dashboard,
      editar_config: session.editar_config,
      ver_salud: session.ver_salud,
      cerrar_mes: session.cerrar_mes,
      confirmar_pagos: session.confirmar_pagos,
      ver_costos: session.ver_costos,
      // App del celular: para saber si a este usuario le corresponde activar avisos.
      chofer: session.chofer || null,
      aviso_pickups_nuevos: session.aviso_pickups_nuevos || 0,
      resumen_diario: session.resumen_diario || 0,
      // Punto de venta (29/12/2026): si tiene local, es un usuario de afuera.
      punto_id: session.punto_id || null,
      punto: session.punto_id ? (session.punto || null) : null,
    };
    next();
  } catch (err) {
    next(err);
  }
}

function requireDashboard(req, res, next) {
  if (!req.usuario || req.usuario.ver_dashboard !== 1) {
    return res.status(403).json({ error: 'Acceso denegado al dashboard' });
  }
  next();
}

// El admin SIEMPRE puede, tenga o no el flag; los demás necesitan editar_config = 1.
function requireConfig(req, res, next) {
  if (!req.usuario || (req.usuario.rol !== 'admin' && req.usuario.editar_config !== 1)) {
    return res.status(403).json({ error: 'Acceso denegado a la configuración' });
  }
  next();
}

// Panel de salud. Misma regla que requireConfig: el admin SIEMPRE puede, los demás
// necesitan ver_salud = 1. Es un permiso aparte del dashboard a propósito — el
// dashboard muestra la plata que se hizo, el panel de salud muestra lo que está roto,
// y no tienen por qué verlos las mismas personas.
function requireSalud(req, res, next) {
  if (!req.usuario || (req.usuario.rol !== 'admin' && req.usuario.ver_salud !== 1)) {
    return res.status(403).json({ error: 'Acceso denegado al panel de salud' });
  }
  next();
}

// Cierre de mes/semana. Misma regla de siempre: el admin puede, los demás necesitan
// cerrar_mes = 1. Es un permiso aparte de los otros dos a propósito: lo usa
// administración para archivar la planilla del período, no dirección para mirar plata.
// Lo que se lleva quien lo tiene es el detalle completo de las salidas del período, así
// que no se regala junto con el acceso a la pantalla de Salidas.
function requireCierre(req, res, next) {
  if (!req.usuario || (req.usuario.rol !== 'admin' && req.usuario.cerrar_mes !== 1)) {
    return res.status(403).json({ error: 'Acceso denegado al cierre de período' });
  }
  next();
}

// Cobranzas: confirmar pagos informados (el OK que hoy da Marcelo por WhatsApp).
// SOLO confirmar_pagos = 1, aunque sea admin (Felipe, 24/09: confirma Marcelo). El
// permiso se da desde Usuarios; puede tenerlo más de una persona.
function requireConfirmarPagos(req, res, next) {
  if (!req.usuario || req.usuario.confirmar_pagos !== 1) {
    return res.status(403).json({ error: 'No tenés permiso para confirmar pagos' });
  }
  next();
}

// Costos de la empresa: ver todo (sueldos, totales, resultado) y confirmar. Admin OR
// ver_costos = 1. Las rutas de "gastos del día a día" NO pasan por acá: cualquier
// empleado logueado puede cargar los suyos (ver costos.routes.js).
function requireCostos(req, res, next) {
  if (!req.usuario || (req.usuario.rol !== 'admin' && req.usuario.ver_costos !== 1)) {
    return res.status(403).json({ error: 'No tenés permiso para ver los costos de la empresa' });
  }
  next();
}

// ── Usuarios de puntos de venta (29/12/2026) ─────────────────────────────────────────────
// Un usuario con local (punto_id) NO es de la oficina: es el empleado de una librería o una
// óptica que vende envíos de Nova. El sistema entero se armó suponiendo que todo el que tiene
// sesión es de la casa (clientes, tarifas, cobranzas y costos se ven con solo estar logueado),
// así que para esta gente la regla va al revés: no pasa a NADA salvo a lo que se le abre a
// propósito. `soloOficina` se pone delante de todo lo interno; `requirePdv` abre lo suyo.
function esDePuntoDeVenta(usuario) {
  return !!(usuario && usuario.punto_id);
}
function soloOficina(req, res, next) {
  if (esDePuntoDeVenta(req.usuario)) return res.status(403).json({ error: 'Tu usuario es de un punto de venta: no tiene acceso a esta parte del sistema' });
  next();
}
// Puntos de venta: los administradores (la oficina) y los usuarios de un local.
function requirePdv(req, res, next) {
  if (!req.usuario || (req.usuario.rol !== 'admin' && !esDePuntoDeVenta(req.usuario))) {
    return res.status(403).json({ error: 'No tenés acceso a puntos de venta' });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.usuario || req.usuario.rol !== 'admin') {
    return res.status(403).json({ error: 'Se requiere rol administrador' });
  }
  next();
}

module.exports = {
  requireAuth, requireDashboard, requireConfig, requireSalud, requireCierre, requireAdmin, requireConfirmarPagos, requireCostos,
  soloOficina, requirePdv, esDePuntoDeVenta,
};
