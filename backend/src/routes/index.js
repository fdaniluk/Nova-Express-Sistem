const { Router } = require('express');
const clientesRoutes = require('./clientes.routes');
const tarifarioRoutes = require('./tarifario.routes');
const enviosRoutes = require('./envios.routes');
const cotizacionesRoutes = require('./cotizaciones.routes');
const liquidacionesRoutes = require('./liquidaciones.routes');
const configuracionRoutes = require('./configuracion.routes');
const dashboardRoutes = require('./dashboard');
const saludRoutes = require('./salud');
const clienteDireccionesRoutes = require('./cliente-direcciones');
const destinatariosRoutes = require('./destinatarios');
const guiasRoutes = require('./guias.routes');
const remitentesRoutes = require('./remitentes');
const pickupsRoutes = require('./pickups');
const operacionesRoutes = require('./operaciones');
const salidasRoutes = require('./salidas.routes');
const trackingRoutes = require('./tracking.routes');
const facturasRoutes = require('./facturas.routes');
const cobrosPickupRoutes = require('./cobros-pickup.routes');
const cobranzasRoutes = require('./cobranzas.routes');
const comisionesRoutes = require('./comisiones.routes');
const pdvRoutes = require('./pdv.routes');
const costosRoutes = require('./costos.routes');
const upsAreasRoutes = require('./ups-areas.routes');
const authRoutes = require('./auth.routes');
const publicoRoutes = require('./publico.routes');
const cotizadorLinksRoutes = require('./cotizador-links.routes');
const usuariosRoutes = require('./usuarios.routes');
const botRoutes = require('./bot');
const botWebhookRoutes = require('./bot-webhook');
const consultasRoutes = require('./consultas.routes');
const pushRoutes = require('./push.routes');
const gecomEspejoRoutes = require('./gecom-espejo.routes');
const { requireAuth, requireDashboard, requireSalud, requireAdmin, soloOficina, requirePdv } = require('../middleware/auth');

const router = Router();

// Rutas públicas (sin autenticación)
router.get('/health', (req, res) => res.json({ ok: true, service: 'nova-express-api' }));
router.use('/auth', authRoutes);
// La cara publica de los links de cotizacion. UNICO grupo sin sesion ademas de /auth:
// solo cotiza, con codigo aleatorio, vencimiento y tope diario (ver publico.routes.js).
router.use('/publico', publicoRoutes);

// Los webhooks del asistente (Telegram, WhatsApp). Del otro lado hay un servidor, no una
// persona logueada: van sin sesión, con el secreto de cada canal, y un teléfono sin
// vínculo activo no obtiene NADA (ver bot-canales.service.js).
router.use('/bot/webhook', botWebhookRoutes);

// La copia diaria del GECOM que manda la PC de la oficina (15/12/2026): sin sesión, con
// su token, y lo único que acepta es un ZIP (ver gecom-espejo.routes.js).
router.use('/integraciones/gecom', gecomEspejoRoutes);

// A partir de acá todo requiere sesión válida
router.use(requireAuth);

// Puntos de venta (29/12/2026): la oficina (administradores) y los usuarios de cada local.
// Va ANTES del portón de abajo: es lo único del sistema que ve un usuario de afuera.
router.use('/pdv', requirePdv, pdvRoutes);
// PORTÓN: de acá para abajo es todo de la oficina. Un usuario de un punto de venta no pasa a
// ninguna ruta que se agregue debajo de esta línea, aunque quien la agregue se olvide de él.
router.use(soloOficina);

// Dashboard requiere además ver_dashboard=1
router.use('/dashboard', requireDashboard, dashboardRoutes);

// Panel de salud: admin OR ver_salud=1. Solo lectura, no escribe nada.
router.use('/salud', requireSalud, saludRoutes);

// Resto de rutas protegidas
router.use('/clientes', clientesRoutes);
router.use('/tarifario', tarifarioRoutes);
router.use('/clientes/:id/direcciones', clienteDireccionesRoutes);
router.use('/clientes/:id/destinatarios', destinatariosRoutes);
router.use('/clientes/:id/remitentes', remitentesRoutes);
router.use('/envios', enviosRoutes);
router.use('/guias', guiasRoutes);
router.use('/cotizaciones', cotizacionesRoutes);
router.use('/cotizador-links', cotizadorLinksRoutes);
router.use('/salidas', salidasRoutes);
router.use('/consultas', consultasRoutes);
router.use('/liquidaciones', liquidacionesRoutes);
router.use('/configuracion', configuracionRoutes);
router.use('/pickups', pickupsRoutes);
// Avisos al celular (app instalable, 14/12/2026).
router.use('/push', pushRoutes);
// Pantalla "Resumen del día" (16/12/2026): los números del Dashboard de un solo día. La ve
// quien ve el Dashboard, un admin, o quien recibe el resumen por aviso.
router.get('/resumen-dia', async (req, res, next) => {
  try {
    const u = req.usuario;
    if (u.rol !== 'admin' && u.ver_dashboard !== 1 && u.resumen_diario !== 1) {
      return res.status(403).json({ error: 'No tenés permiso para ver el resumen del día' });
    }
    const hoy = require('../utils/fecha').hoyLocal();
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(req.query.fecha || '') ? req.query.fecha : hoy;
    res.json({ hoy, ...(await require('../services/resumen-diario.service').pantalla(fecha)) });
  } catch (e) { next(e); }
});
router.use('/operaciones', operacionesRoutes);
router.use('/tracking', trackingRoutes);
router.use('/facturas', facturasRoutes);
router.use('/cobros-pickup', cobrosPickupRoutes);
// Cuenta corriente por cliente (módulo Cobranzas, reemplazo del GECOM).
router.use('/cobranzas', cobranzasRoutes);
router.use('/comisiones', requireAdmin, comisionesRoutes);
// Costos de la empresa: todos cargan gastos del día a día; con ver_costos se ve todo.
router.use('/costos', costosRoutes);
// Áreas de entrega UPS (extendida / remota) por país + código postal.
router.use('/ups-areas', upsAreasRoutes);
// El asistente de la oficina: usa la misma sesion y las mismas rutas que las pantallas.
router.use('/bot', botRoutes);
router.use('/usuarios', requireAdmin, usuariosRoutes);

module.exports = router;
