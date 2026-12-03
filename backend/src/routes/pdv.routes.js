// Puntos de venta (01/12/2026). Por ahora solo administradores (ver routes/index.js).
const express = require('express');
const pdv = require('../services/pdv.service');
const Configuracion = require('../models/configuracion.model');

const router = express.Router();
const seguro = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    console.error('[pdv]', e);
    res.status(500).json({ error: 'No se pudo completar la operación' });
  }
};

// Tarifa y porcentajes vigentes del cotizador de puntos de venta.
// Lleva también el fuel de Nova (el de Configuración): el cotizador lo usa en segundo plano.
router.get('/config', seguro(async (req, res) => {
  const fuel = await Configuracion.obtenerFuelNova();
  res.json({ ...pdv.config(), fuel_pct: Number(fuel && fuel.fuel_pct) || 0, motivos: pdv.MOTIVOS });
}));

// Pedidos: los datos del envío que el local le manda a la oficina.
router.get('/pedidos', seguro(async (req, res) => res.json(await pdv.listarPedidos())));
router.get('/pedidos/:id', seguro(async (req, res) => {
  const p = await pdv.obtenerPedido(Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'Pedido no encontrado' });
  res.json(p);
}));
router.post('/pedidos', seguro(async (req, res) => res.status(201).json(await pdv.crearPedido(req.body, req.usuario))));

module.exports = router;
