#!/usr/bin/env node
// Resumen del día (15/12/2026): verlo o mandarlo a mano.
//   node scripts/resumen-diario.js                     → muestra el de hoy (no manda nada)
//   node scripts/resumen-diario.js --fecha=2026-12-15  → muestra el de ese día
//   node scripts/resumen-diario.js --enviar=felipe     → además lo manda a los celulares de ese usuario
// No toca el registro de "ya enviado": el de las 19:00 sale igual.
const { initDb, getDb } = require('../src/db');
const resumen = require('../src/services/resumen-diario.service');
const arg = (n) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.split('=')[1] : null; };
(async () => {
  await initDb();
  const d = new Date();
  const hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fecha = arg('fecha') || hoy;
  const a = arg('enviar');
  if (!a) {
    const r = await resumen.armar(fecha);
    console.log(`${r.titulo}\n${r.cuerpo}${r.vacio ? '\n(día sin movimiento: a las 19:00 no se mandaría)' : ''}`);
  } else {
    const u = await getDb().prepare('SELECT id FROM usuarios WHERE LOWER(usuario) = LOWER(?)').get(a);
    if (!u) { console.error(`No existe el usuario ${a}`); process.exit(1); }
    const r = await resumen.enviar(fecha, [u.id]);
    console.log(`${r.titulo}\n${r.cuerpo}\n→ enviado a ${r.enviados} dispositivo(s) de ${a}`);
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
