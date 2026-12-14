/**
 * publico.routes.js — las ÚNICAS rutas de la API sin sesión, aparte de /auth y /health.
 * Se montan ANTES de requireAuth en routes/index.js, a propósito y a la vista: si algún
 * día alguien agrega una ruta acá, que le pese. Solo cotizan; no leen ni escriben nada
 * más de la base que el propio link.
 */
const { Router } = require('express');
const ctrl = require('../controllers/publico.controller');
const web = require('../controllers/publico-web.controller');

const router = Router();
router.get('/cotizador/:codigo', ctrl.abrir);
router.post('/cotizador/:codigo/cotizar', ctrl.cotizar);

// Cotizador de la web pública (11/12/2026). El filtro por dominio y su CORS propio están
// en server.js (middleware/origen-web), ANTES del CORS general: acá ya llega filtrado.
router.get('/web/cotizador', web.info);
router.post('/web/cotizar', web.cotizar);

module.exports = router;
