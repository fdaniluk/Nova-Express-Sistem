// Puntos de venta (01/12/2026). Entran los administradores y los usuarios de cada local
// (29/12/2026, ver routes/index.js y middleware/auth.js). Todo lo de acá lo puede llamar
// alguien de afuera: no se entrega nada que no sea de su propio local.
const express = require('express');
const pdv = require('../services/pdv.service');
const Configuracion = require('../models/configuracion.model');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();
const seguro = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    console.error('[pdv]', e);
    res.status(500).json({ error: 'No se pudo completar la operación' });
  }
};

// Lo que la pantalla necesita para dibujarse: topes de caja y países. La tabla de tarifa y
// los porcentajes NO viajan (el precio se calcula en /cotizar).
router.get('/pantalla', seguro(async (req, res) => {
  res.json({ ...pdv.configPantalla(), punto: req.usuario.punto || null, es_oficina: !req.usuario.punto_id });
}));

// La tarifa y los porcentajes completos: solo la oficina.
router.get('/config', requireAdmin, seguro(async (req, res) => {
  const fuel = await Configuracion.obtenerFuelNova();
  res.json({ ...pdv.config(), fuel_pct: Number(fuel && fuel.fuel_pct) || 0, motivos: pdv.MOTIVOS });
}));

// El precio de un envío. Se calcula acá y vuelve solo el resultado.
router.post('/cotizar', seguro(async (req, res) => {
  const r = await pdv.cotizar(req.body || {});
  delete r.cotizacion; // la foto que se guarda la arma el servidor al crear el pedido
  res.json(r);
}));

// ¿Ese código postal queda en zona alejada? (para avisarlo apenas se tipea)
router.get('/zona', seguro(async (req, res) => {
  res.json({ zona: await pdv.zonaDeEntrega(String(req.query.pais || '').slice(0, 80), String(req.query.cp || '').slice(0, 12)) });
}));

// Los locales cargados (para el alta de usuarios): solo la oficina.
router.get('/puntos', requireAdmin, seguro(async (req, res) => res.json(await pdv.listarPuntos())));

// Pedidos: los datos del envío que el local le manda a la oficina. Cada local ve los suyos.
router.get('/pedidos', seguro(async (req, res) => res.json(await pdv.listarPedidos(req.usuario))));
router.get('/pedidos/:id', seguro(async (req, res) => {
  const p = await pdv.obtenerPedido(Number(req.params.id), req.usuario);
  if (!p) return res.status(404).json({ error: 'Pedido no encontrado' });
  res.json(p);
}));
router.post('/pedidos', seguro(async (req, res) => res.status(201).json(await pdv.crearPedido(req.body, req.usuario))));

module.exports = router;
