// Avisos al celular (14/12/2026). Ver services/push.service.js.
const { Router } = require('express');
const push = require('../services/push.service');

const router = Router();

// La clave pública VAPID: el celular la necesita para suscribirse.
router.get('/clave', (req, res) => {
  res.json({ clave: push.clavePublica() });
});

router.post('/suscripcion', async (req, res, next) => {
  try {
    await push.guardarSuscripcion(req.usuario.id, req.body && req.body.suscripcion, req.body && req.body.dispositivo);
    res.json({ ok: true });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.delete('/suscripcion', async (req, res, next) => {
  try {
    await push.borrarSuscripcion(req.usuario.id, req.body && req.body.endpoint);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// "Probar aviso": manda uno de prueba a los celulares de quien lo pide.
router.post('/probar', async (req, res, next) => {
  try {
    const n = await push.enviarAUsuarios([req.usuario.id], {
      titulo: 'Avisos activados',
      cuerpo: 'Así te van a llegar los avisos de pickups.',
      url: '/pages/pickups.html',
      tag: 'prueba',
    });
    res.json({ ok: true, enviados: n });
  } catch (e) { next(e); }
});

module.exports = router;
