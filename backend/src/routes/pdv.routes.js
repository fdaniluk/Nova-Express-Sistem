// Puntos de venta (01/12/2026). Por ahora solo administradores (ver routes/index.js).
const express = require('express');
const pdv = require('../services/pdv.service');

const router = express.Router();

// Tarifa y porcentajes vigentes del cotizador de puntos de venta.
router.get('/config', (req, res) => res.json(pdv.config()));

module.exports = router;
