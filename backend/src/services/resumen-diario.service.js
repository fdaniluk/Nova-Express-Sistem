/**
 * Resumen del día al celular (15/12/2026, pedido de Felipe para Marcelo).
 *
 * De lunes a viernes a las 19:00 (hora del servidor, Argentina) le llega un aviso corto a
 * quien tenga usuarios.resumen_diario = 1: cuántos pickups hubo, cuántos envíos y kilos, y
 * el valor del kilo (a cuánto se compró, a cuánto se vendió y cuánto dejó).
 *
 * Los números de envíos, kilos y plata son LOS DEL DASHBOARD (analitica.service, rango de
 * un día): no hay una cuenta aparte. Si el Dashboard cambia una regla, el resumen cambia con él.
 *
 * Un día sin pickups y sin envíos (feriado) no manda nada. Se manda una sola vez por día
 * (tabla resumen_diario_envios), aunque el servidor se reinicie.
 */
const { getDb } = require('../db');
const analitica = require('./analitica.service');
const push = require('./push.service');

const HORA_ENVIO = 19; // 19:00
const DIAS_HABILES = [1, 2, 3, 4, 5]; // lunes a viernes

function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
// 1234.5 → "1.234,5"; sin decimales si es entero.
function num(n, dec = 1) {
  const v = Number(n) || 0;
  return v.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: dec });
}
function usd(n) {
  return `USD ${(Number(n) || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Arma el resumen de una fecha (YYYY-MM-DD). Devuelve { fecha, vacio, titulo, cuerpo, datos }. */
async function armar(fecha) {
  const db = getDb();
  // Pickups del día: los que pasan por la pantalla de Pickups (no las impo sin recolección).
  const pk = await db.prepare(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN confirmado_juanqui IS NOT NULL OR en_deposito_at IS NOT NULL THEN 1 ELSE 0 END) AS levantados
     FROM pickups
     WHERE fecha = ? AND COALESCE(tipo_recoleccion, 'normal') IN ('normal', 'cobranza')`
  ).get(fecha);
  const total = Number(pk.total) || 0;
  const levantados = Number(pk.levantados) || 0;
  const pendientes = total - levantados;

  const a = await analitica.analitica({ periodo: 'rango', desde: fecha, hasta: fecha });
  const k = a.kpis;

  const vacio = total === 0 && !k.envios;
  const renglon1 = total
    ? `${plural(total, 'pickup', 'pickups')} (${pendientes ? `${levantados} levantados, ${plural(pendientes, 'pendiente', 'pendientes')}` : 'todos levantados'})`
    : 'Sin pickups';
  const renglon2 = `${plural(k.envios, 'envío', 'envíos')} · ${num(k.kg_fact)} kg`;
  const renglones = [renglon1, renglon2];
  if (k.venta_kg != null) {
    renglones.push(`Por kilo: compra ${usd(k.compra_kg)} · venta ${usd(k.venta_kg)} · dejó ${usd(k.utilidad_kg)}`);
  }
  if (k.sin_venta && k.sin_venta.n) {
    renglones.push(`${plural(k.sin_venta.n, 'envío', 'envíos')} sin precio todavía (no entran en la cuenta por kilo)`);
  }
  const [y, m, d] = fecha.split('-').map(Number);
  return {
    fecha, vacio,
    titulo: `Resumen del día ${d}/${m}`,
    cuerpo: renglones.join('\n'),
    datos: { pickups: total, levantados, pendientes, envios: k.envios, kg: k.kg_fact, compra_kg: k.compra_kg, venta_kg: k.venta_kg, utilidad_kg: k.utilidad_kg },
  };
}

// Lo que se muestra de un bloque de KPIs del Dashboard (un día o el mes).
function recorte(k) {
  return {
    envios: k.envios, kg: k.kg_fact, venta: k.venta, compra: k.compra, dejo: k.profit,
    compra_kg: k.compra_kg, venta_kg: k.venta_kg, dejo_kg: k.utilidad_kg,
    sin_precio: k.sin_venta ? k.sin_venta.n : 0,
  };
}

/**
 * La pantalla "Resumen del día" (16/12/2026, pedido de Felipe para Marcelo): lo mismo que
 * el aviso de las 19:00 y un poco más. Los pickups del día uno por uno, los números del día,
 * los clientes del día y el acumulado del mes hasta esa fecha. Todo lo de envíos y plata
 * sale del Dashboard (analitica.service), igual que el aviso.
 */
async function pantalla(fecha) {
  const db = getDb();
  const lista = await db.prepare(
    `SELECT id, cliente_nombre, direccion, hora_inicio, hora_fin, hora2_inicio, hora2_fin, horario_pendiente,
            recolector, tipo_recoleccion, entrega_impo, confirmado_ricardo, confirmado_juanqui, en_deposito_at
     FROM pickups
     WHERE fecha = ? AND COALESCE(tipo_recoleccion, 'normal') IN ('normal', 'cobranza')
     ORDER BY COALESCE(orden_manual, 9999), COALESCE(hora_inicio, '99'), id`
  ).all(fecha);
  const estado = (p) => (p.en_deposito_at ? (p.entrega_impo ? 'entregado' : 'en_deposito')
    : p.confirmado_juanqui ? 'en_camioneta' : p.confirmado_ricardo ? 'confirmado' : 'sin_confirmar');
  const pickups = lista.map((p) => ({
    id: p.id, cliente: p.cliente_nombre, direccion: p.direccion,
    horario: p.horario_pendiente ? 'a confirmar'
      : [[p.hora_inicio, p.hora_fin], [p.hora2_inicio, p.hora2_fin]].filter((h) => h[0] || h[1]).map((h) => h.filter(Boolean).join(' a ')).join(' y '),
    chofer: p.recolector, estado: estado(p), cobranza: p.tipo_recoleccion === 'cobranza', entrega: !!p.entrega_impo,
  }));
  const cuenta = (e) => pickups.filter((p) => p.estado === e).length;
  const levantados = pickups.filter((p) => ['en_camioneta', 'en_deposito', 'entregado'].includes(p.estado)).length;

  const dia = await analitica.analitica({ periodo: 'rango', desde: fecha, hasta: fecha });
  const mes = await analitica.analitica({ periodo: 'rango', desde: `${fecha.slice(0, 7)}-01`, hasta: fecha });
  const clientes = (dia.top_clientes || [])
    .map((c) => ({ nombre: c.nombre, envios: c.envios, kg: c.kg_fact, venta: c.venta }))
    .sort((a, b) => b.kg - a.kg).slice(0, 8);

  return {
    fecha,
    pickups: {
      total: pickups.length, levantados, pendientes: pickups.length - levantados,
      sin_confirmar: cuenta('sin_confirmar'), confirmados: cuenta('confirmado'), en_camioneta: cuenta('en_camioneta'),
      en_deposito: cuenta('en_deposito') + cuenta('entregado'),
      lista: pickups,
    },
    dia: recorte(dia.kpis),
    mes: { desde: `${fecha.slice(0, 7)}-01`, hasta: fecha, ...recorte(mes.kpis) },
    clientes,
  };
}

async function destinatarios() {
  const rows = await getDb().prepare('SELECT id FROM usuarios WHERE activo = 1 AND resumen_diario = 1').all();
  return rows.map((r) => r.id);
}

/** Manda el resumen de esa fecha a los destinatarios (o a `usuarioIds` si se pasan). */
async function enviar(fecha, usuarioIds = null) {
  const r = await armar(fecha);
  const ids = usuarioIds || await destinatarios();
  const enviados = r.vacio ? 0 : await push.enviarAUsuarios(ids, {
    titulo: r.titulo, cuerpo: r.cuerpo, url: `/pages/resumen-dia.html?fecha=${fecha}`, tag: `resumen-${fecha}`,
  });
  return { ...r, enviados };
}

/**
 * Lo llama el reloj del servidor cada minuto: si es día hábil, ya son las 19 y el resumen
 * de hoy no salió, lo manda. `ahora` se puede pasar para los tests.
 */
async function revisar(ahora = new Date()) {
  if (!DIAS_HABILES.includes(ahora.getDay()) || ahora.getHours() < HORA_ENVIO) return null;
  const fecha = ymd(ahora);
  const db = getDb();
  // Se anota ANTES de mandar: si algo falla a mitad, no se repite el aviso en cada minuto.
  const r = await db.prepare('INSERT OR IGNORE INTO resumen_diario_envios (fecha) VALUES (?)').run(fecha);
  if (!r.changes) return null;
  const res = await enviar(fecha);
  await db.prepare('UPDATE resumen_diario_envios SET enviados = ?, cuerpo = ? WHERE fecha = ?')
    .run(res.enviados, res.vacio ? '(día sin movimiento: no se mandó)' : res.cuerpo, fecha);
  console.log(`[resumen] ${fecha}: ${res.vacio ? 'sin movimiento, no se mandó' : `enviado a ${res.enviados} dispositivo(s)`}`);
  return res;
}

function programar() {
  const tick = () => revisar().catch((e) => console.error('[resumen] falló el resumen del día:', e.message));
  setInterval(tick, 60 * 1000);
}

module.exports = { armar, pantalla, enviar, revisar, programar, HORA_ENVIO };
