const { Router } = require('express');
const multer = require('multer');
const ctrl = require('../controllers/cobranzas.controller');
const { requireConfirmarPagos } = require('../middleware/auth');

const router = Router();
// Comprobantes de pago (foto o PDF): en memoria y a disco desde el modelo.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 10 } });
router.get('/saldos', ctrl.saldos);
router.get('/clientes/:id/pendientes', ctrl.pendientes);
router.get('/clientes/:id/historial', ctrl.historial);
router.post('/comprobantes', ctrl.crearComprobante);
router.get('/tipo-cambio', ctrl.listarTC);
router.post('/tipo-cambio', ctrl.guardarTC);

// Pagos (entrega 3, 24/09/2026)
router.post('/pagos', upload.any(), ctrl.cargarPago);
router.get('/pagos/bandeja', requireConfirmarPagos, ctrl.bandejaPagos);
router.get('/pagos/:id', ctrl.obtenerPago);
router.post('/pagos/:id/confirmar', requireConfirmarPagos, ctrl.confirmarPago);
router.post('/pagos/:id/eliminar', ctrl.eliminarPago);
router.get('/clientes/:id/pagos', ctrl.pagosCliente);
router.get('/adjuntos/:valorId', ctrl.adjunto);

// Pagos que entraron solos (Mercado Pago; después Galicia). El sistema sugiere, la oficina
// revisa y pasa (POST /pagos con entrante_id), Marcelo aprueba.
router.get('/entrantes', ctrl.listarEntrantes);
router.post('/entrantes/sincronizar', ctrl.sincronizarEntrantes);
router.get('/entrantes/:id/sugerencia', ctrl.sugerenciaEntrante);
router.post('/entrantes/:id/cliente', ctrl.clienteEntrante);
router.post('/entrantes/:id/descartar', ctrl.descartarEntrante);
router.post('/entrantes/:id/reabrir', ctrl.reabrirEntrante);
// Pasar con un clic un pago que el sistema reconoció sin dudas (queda esperando confirmación).
router.post('/entrantes/:id/pasar', ctrl.pasarEntrante);

// Link de pago de Mercado Pago con el monto de lo que debe el cliente (17/12/2026).
router.get('/clientes/:id/link-pago', ctrl.datosLinkPago);
router.post('/clientes/:id/link-pago', ctrl.crearLinkPago);

// Plazo de pago de uno o varios clientes (carga rápida desde la pantalla de saldos).
router.post('/plazos', ctrl.guardarPlazos);

// Reclamos de cobranza: se anotan, no se borran (16/12/2026).
router.get('/clientes/:id/reclamos', ctrl.listarReclamos);
router.post('/clientes/:id/reclamos', ctrl.crearReclamo);
// Observaciones de gestión: se anotan y se marcan hechas, no se borran (16/12/2026).
router.get('/clientes/:id/observaciones', ctrl.listarObservaciones);
router.post('/clientes/:id/observaciones', ctrl.crearObservacion);
router.post('/observaciones/:id/hecha', ctrl.marcarObservacion);

// Copia automática del GECOM: cuándo fue la última y cómo salió (solo lectura).
// Cheques en cartera, nota de crédito desde la deuda y saldo a favor (21/12/2026).
router.get('/cheques', ctrl.listarCheques);
router.post('/cheques/:id/acreditar', ctrl.acreditarCheque);
router.post('/cheques/:id/rebotar', ctrl.rebotarCheque);
router.post('/comprobantes/:id/nota-credito', ctrl.notaCredito);
router.post('/creditos/:id/aplicar', ctrl.aplicarCredito);
// Anular una nota de crédito hecha por error en el sistema (la deuda vuelve a como estaba).
router.post('/notas-credito/:id/anular', ctrl.anularNotaCredito);
router.get('/clientes/:id/aplicaciones', ctrl.listarAplicaciones);
router.post('/aplicaciones/:id/deshacer', ctrl.deshacerAplicacion);

router.get('/gecom-estado', ctrl.gecomEstado);

module.exports = router;
