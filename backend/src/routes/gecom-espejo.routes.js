/**
 * gecom-espejo.routes.js — la puerta por donde la PC de la oficina manda la copia diaria
 * del GECOM (15/12/2026). Ver services/gecom-espejo.service.js.
 *
 * Va SIN sesión: del otro lado hay una tarea programada de Windows, no una persona. Por eso:
 *   · si GECOM_TOKEN no está en el `.env`, la ruta ni escucha (404);
 *   · hay que traer ese token en la cabecera X-Gecom-Token (comparación en tiempo constante);
 *   · lo único que se puede hacer es ENTREGAR un ZIP: no devuelve saldos ni datos de clientes,
 *     solo si la copia quedó bien o no;
 *   · GRABA solo si el `.env` tiene GECOM_APLICAR=1. Sin eso, simula y deja el informe: así
 *     los primeros días se mira que cierre antes de dejarlo tocar la base.
 */
const { Router } = require('express');
const express = require('express');
const crypto = require('crypto');
const espejo = require('../services/gecom-espejo.service');

const router = Router();
const token = () => (process.env.GECOM_TOKEN || '').trim();

function igual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

router.post('/', (req, res, next) => {
  if (!token()) return res.status(404).json({ error: 'No encontrado' });
  if (!igual(req.get('x-gecom-token') || '', token())) return res.status(401).json({ error: 'Token inválido' });
  next();
}, express.raw({ type: () => true, limit: '150mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ ok: false, mensaje: 'No llegó ningún archivo.' });
  try {
    const soloSimular = process.env.GECOM_APLICAR !== '1' || req.query.simular === '1';
    const est = await espejo.recibir(req.body, { origen: String(req.get('x-gecom-origen') || '').slice(0, 60) || null, soloSimular });
    res.status(est.ok ? 200 : 422).json({ ok: est.ok, aplicado: est.aplicado, mensaje: est.mensaje });
  } catch (e) {
    res.status(e.status || 500).json({ ok: false, mensaje: e.message });
  }
});

module.exports = router;
