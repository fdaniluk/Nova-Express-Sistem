const { Router } = require('express');
const { getDb } = require('../db');
const { RECOLECTORES, TIPOS_RECOLECCION, TIPOS_ENTREGA, derivarEstado, procesarConfirmacion } = require('../services/pickups.service');
const { avisarPickup } = require('../services/push.service');

// entrega_impo llega como 0/1, true/false o '0'/'1'. Cualquier otra cosa se descarta
// (undefined) para no pisar el dato con basura. Devuelve 0, 1 o undefined.
function normalizarEntrega(v) {
  if (v === undefined || v === null) return undefined;
  if (v === true || v === 1 || v === '1') return 1;
  if (v === false || v === 0 || v === '0' || v === '') return 0;
  return undefined;
}

const router = Router();

// GET /recolectores — antes de rutas /:id para evitar colisiones futuras
router.get('/recolectores', (req, res) => {
  res.json(RECOLECTORES);
});

const POSICION = `COALESCE(p.orden_manual, CASE WHEN p.hora_inicio IS NULL OR p.hora_inicio = '' THEN 100000 ELSE CAST(substr(p.hora_inicio, 1, 2) AS INTEGER) * 60 + CAST(substr(p.hora_inicio, 4, 2) AS INTEGER) END)`;

router.get('/', async (req, res, next) => {
  try {
    const db = getDb();
    const { desde, hasta } = req.query;

    // Cada pickup viaja con el agregado de sus cobranzas ya cargadas (cobranzas_count
    // + totales por moneda), resuelto con un LEFT JOIN a una subconsulta agrupada por
    // pickup_id — una sola query, sin N+1. Con esto el frontend distingue:
    //   tiene_cobro=1 y cobranzas_count=0  -> pendiente (botón titila)
    //   cobranzas_count>0                  -> ya cargada.
    const base = `
      SELECT p.*,
             COALESCE(co.cobranzas_count, 0)     AS cobranzas_count,
             COALESCE(co.cobranzas_total_ars, 0) AS cobranzas_total_ars,
             COALESCE(co.cobranzas_total_usd, 0) AS cobranzas_total_usd
      FROM pickups p
      LEFT JOIN (
        SELECT pickup_id,
               COUNT(*) AS cobranzas_count,
               SUM(CASE WHEN moneda = 'ARS' THEN monto ELSE 0 END) AS cobranzas_total_ars,
               SUM(CASE WHEN moneda = 'USD' THEN monto ELSE 0 END) AS cobranzas_total_usd
        FROM cobros_pickup
        WHERE pickup_id IS NOT NULL
        GROUP BY pickup_id
      ) co ON co.pickup_id = p.id`;
    // Orden del día (15/10): cada pickup tiene una "posición en minutos": la de su hora de
    // inicio, salvo que se lo haya arrastrado a mano (orden_manual, que es un número en ese
    // mismo espacio: entre las posiciones de sus dos vecinas). Así los demás siguen
    // acomodándose solos por horario y el movido queda donde lo dejaron. Los "a confirmar"
    // (sin hora) van al final del día.
    const orderBy = ` ORDER BY p.fecha ASC, ${POSICION} ASC, p.hora_inicio ASC, p.id ASC`;

    // Las tarjetas 'ninguna' (envíos sin recolección, cargados desde Operaciones) nunca
    // aparecen en esta pantalla: acá se organiza a los choferes, y estos envíos no los
    // pasa a buscar nadie. Viven solo en el módulo de Operaciones.
    const conds = ["COALESCE(p.tipo_recoleccion,'normal') != 'ninguna'"];
    const params = [];
    if (desde) { conds.push('p.fecha >= ?'); params.push(desde); }
    if (hasta) { conds.push('p.fecha <= ?'); params.push(hasta); }
    const where = conds.length ? ` WHERE ${conds.join(' AND ')}` : '';

    const rows = await db.prepare(base + where + orderBy).all(...params);
    res.json(rows);
  } catch (e) {
    next(e);
  }
});

// ── Horario (06/10/2026) ──────────────────────────────────────────────────────
// Pedido de Felipe: poder dejar un pickup "a confirmar horario" (sin hora, marcado hasta
// que el cliente confirme) y poder cargar DOS franjas (ej. 09:00-12:00 y 14:00-17:00).
// Devuelve { ok, error, valores } con lo que hay que guardar. `actual` es la fila existente
// (PUT) para completar lo que el body no manda.
const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
function resolverHorario(body, actual = null) {
  const pend = body.horario_pendiente !== undefined ? (body.horario_pendiente ? 1 : 0) : (actual ? (actual.horario_pendiente ? 1 : 0) : 0);
  const v = (k) => (body[k] !== undefined ? (body[k] === '' ? null : body[k]) : (actual ? actual[k] : null));
  let hi = v('hora_inicio'), hf = v('hora_fin'), h2i = v('hora2_inicio'), h2f = v('hora2_fin');
  if (pend) {
    // A confirmar: sin horas. Lo que hubiera cargado se descarta.
    // hora_inicio/hora_fin son NOT NULL en la tabla: se guardan vacías ('').
    return { ok: true, valores: { horario_pendiente: 1, hora_inicio: '', hora_fin: '', hora2_inicio: null, hora2_fin: null } };
  }
  if (!hi || !hf) return { ok: false, error: 'Cargá el horario (desde y hasta) o marcá "horario a confirmar".' };
  for (const h of [hi, hf, h2i, h2f]) if (h && !HORA_RE.test(String(h))) return { ok: false, error: `Hora inválida: ${h} (formato HH:MM).` };
  if (hf <= hi) return { ok: false, error: 'En la primera franja, "hasta" tiene que ser posterior a "desde".' };
  if ((h2i && !h2f) || (!h2i && h2f)) return { ok: false, error: 'La segunda franja necesita desde y hasta.' };
  if (h2i) {
    if (h2f <= h2i) return { ok: false, error: 'En la segunda franja, "hasta" tiene que ser posterior a "desde".' };
    if (h2i < hf) return { ok: false, error: 'La segunda franja tiene que empezar después de que termine la primera.' };
  }
  return { ok: true, valores: { horario_pendiente: 0, hora_inicio: hi, hora_fin: hf, hora2_inicio: h2i || null, hora2_fin: h2f || null } };
}

// Un pickup suelto (14/12/2026): lo usa la app del celular al tocar un aviso, para saber
// en qué semana cae y abrirlo.
router.get('/:id(\\d+)', async (req, res, next) => {
  try {
    const p = await getDb().prepare('SELECT * FROM pickups WHERE id = ?').get(req.params.id);
    if (!p) return res.status(404).json({ error: 'Pickup no encontrado' });
    res.json(p);
  } catch (e) { next(e); }
});

router.post('/', async (req, res, next) => {
  try {
    const db = getDb();
    const { cliente_id, direccion, fecha, notas, courier, recolector, tiene_cobro, tipo_recoleccion, llevar_plata, mostrar_en_operaciones } = req.body;
    const entregaImpo = normalizarEntrega(req.body.entrega_impo) || 0;

    if (!cliente_id || !direccion || !fecha) {
      return res
        .status(400)
        .json({ error: 'cliente_id, direccion y fecha son obligatorios' });
    }
    const hor = resolverHorario(req.body);
    if (!hor.ok) return res.status(400).json({ error: hor.error });
    const { hora_inicio, hora_fin, hora2_inicio, hora2_fin, horario_pendiente } = hor.valores;

    if (recolector != null && !RECOLECTORES.includes(recolector)) {
      return res.status(400).json({ error: `Recolector inválido. Valores permitidos: ${RECOLECTORES.join(', ')}` });
    }

    if (tipo_recoleccion != null && !TIPOS_RECOLECCION.includes(tipo_recoleccion)) {
      return res.status(400).json({ error: `Tipo de recolección inválido. Valores permitidos: ${TIPOS_RECOLECCION.join(', ')}` });
    }

    const cliente = await db
      .prepare('SELECT nombre, nombre_nova FROM clientes WHERE id = ?')
      .get(cliente_id);
    if (!cliente) return res.status(404).json({ error: 'Cliente no encontrado' });
    const clienteNombreMostrar = (cliente.nombre_nova && cliente.nombre_nova.trim()) || cliente.nombre;

    const tipo = tipo_recoleccion || 'normal';
    // Una entrega de importación la lleva el chofer o la retira el cliente; con
    // courier/cobranza/ninguna no significa nada. Y nunca va a Operaciones: la caja ya
    // pasó por ahí cuando entró.
    if (entregaImpo && !TIPOS_ENTREGA.includes(tipo)) {
      return res.status(400).json({ error: 'Una entrega de importación la lleva el chofer o la retira el cliente (tipo normal o cliente)' });
    }
    const mostrarEnOperaciones = entregaImpo ? 0 : (mostrar_en_operaciones ? 1 : 0);
    // Estado inicial: 'courier' nace terminal; los demás nacen 'pendiente'.
    const estadoInicial = derivarEstado(null, null, tipo, entregaImpo);

    const result = await db
      .prepare(
        `INSERT INTO pickups
           (cliente_id, cliente_nombre, direccion, fecha, hora_inicio, hora_fin, notas, courier, recolector, tiene_cobro, tipo_recoleccion, estado, llevar_plata, mostrar_en_operaciones, entrega_impo, horario_pendiente, hora2_inicio, hora2_fin)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        cliente_id,
        clienteNombreMostrar,
        direccion,
        fecha,
        hora_inicio,
        hora_fin,
        notas || null,
        courier || null,
        recolector || null,
        tiene_cobro ? 1 : 0,
        tipo,
        estadoInicial,
        llevar_plata ? 1 : 0,
        mostrarEnOperaciones,
        entregaImpo,
        horario_pendiente,
        hora2_inicio,
        hora2_fin
      );

    const created = await db.prepare('SELECT * FROM pickups WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json(created);
    // Aviso al celular de Ricardo (pickup nuevo para confirmar). Sale después de responder.
    avisarPickup(null, created, req.usuario && req.usuario.id);
  } catch (e) {
    next(e);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const db = getDb();
    const { id } = req.params;

    const existing = await db.prepare('SELECT * FROM pickups WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Pickup no encontrado' });

    // `estado` no se acepta como campo libre: se deriva de los timestamps actuales
    const { cliente_id, direccion, fecha, notas, courier, recolector, tiene_cobro, tipo_recoleccion, llevar_plata, mostrar_en_operaciones } = req.body;
    const hor = resolverHorario(req.body, existing);
    if (!hor.ok) return res.status(400).json({ error: hor.error });
    const { hora_inicio, hora_fin, hora2_inicio, hora2_fin, horario_pendiente } = hor.valores;

    if (recolector != null && !RECOLECTORES.includes(recolector)) {
      return res.status(400).json({ error: `Recolector inválido. Valores permitidos: ${RECOLECTORES.join(', ')}` });
    }

    if (tipo_recoleccion != null && !TIPOS_RECOLECCION.includes(tipo_recoleccion)) {
      return res.status(400).json({ error: `Tipo de recolección inválido. Valores permitidos: ${TIPOS_RECOLECCION.join(', ')}` });
    }

    const newClienteId = cliente_id != null ? cliente_id : existing.cliente_id;
    let clienteNombre = existing.cliente_nombre;

    if (cliente_id != null && String(cliente_id) !== String(existing.cliente_id)) {
      const cliente = await db.prepare('SELECT nombre FROM clientes WHERE id = ?').get(cliente_id);
      if (!cliente) return res.status(404).json({ error: 'Cliente no encontrado' });
      clienteNombre = cliente.nombre;
    }

    // tipo_recoleccion: si viene actualiza, si no conserva.
    const newTipo = tipo_recoleccion !== undefined ? tipo_recoleccion : existing.tipo_recoleccion;

    // entrega_impo: si viene (0/1) actualiza, si no conserva. Con la marca puesta, el
    // tipo tiene que ser normal/cliente y Operaciones no la ve.
    const entregaBody = normalizarEntrega(req.body.entrega_impo);
    const newEntrega = entregaBody !== undefined ? entregaBody : (existing.entrega_impo ? 1 : 0);
    if (newEntrega && !TIPOS_ENTREGA.includes(newTipo || 'normal')) {
      return res.status(400).json({ error: 'Una entrega de importación la lleva el chofer o la retira el cliente (tipo normal o cliente)' });
    }
    const newMostrar = newEntrega ? 0
      : (mostrar_en_operaciones !== undefined ? (mostrar_en_operaciones ? 1 : 0) : existing.mostrar_en_operaciones);

    // El PUT no altera los timestamps de confirmación; estado se re-deriva de ellos
    // y del tipo de recolección resultante.
    const estado = derivarEstado(existing.confirmado_juanqui, existing.en_deposito_at, newTipo, newEntrega);

    await db
      .prepare(
        `UPDATE pickups
         SET cliente_id=?, cliente_nombre=?, direccion=?, fecha=?, hora_inicio=?, hora_fin=?,
             notas=?, estado=?, courier=?, recolector=?, tiene_cobro=?, tipo_recoleccion=?,
             llevar_plata=?, mostrar_en_operaciones=?, entrega_impo=?,
             horario_pendiente=?, hora2_inicio=?, hora2_fin=?, orden_manual=?
         WHERE id=?`
      )
      .run(
        newClienteId,
        clienteNombre,
        direccion     != null      ? direccion     : existing.direccion,
        fecha         != null      ? fecha         : existing.fecha,
        hora_inicio,
        hora_fin,
        notas         !== undefined ? notas         : existing.notas,
        estado,
        courier       !== undefined ? courier       : existing.courier,
        recolector    !== undefined ? recolector    : existing.recolector,
        tiene_cobro   !== undefined ? (tiene_cobro ? 1 : 0) : existing.tiene_cobro,
        newTipo,
        llevar_plata           !== undefined ? (llevar_plata ? 1 : 0)           : existing.llevar_plata,
        newMostrar,
        newEntrega,
        horario_pendiente,
        hora2_inicio,
        hora2_fin,
        // Si cambia la hora o el día, el orden a mano deja de tener sentido: vuelve al
        // horario. Si no, se conserva.
        (hora_inicio !== existing.hora_inicio || (fecha != null && fecha !== existing.fecha)) ? null : existing.orden_manual,
        id
      );

    const updated = await db.prepare('SELECT * FROM pickups WHERE id = ?').get(id);
    res.json(updated);
    avisarPickup(existing, updated, req.usuario && req.usuario.id);
  } catch (e) {
    next(e);
  }
});

// Orden a mano (15/10, pedido de Felipe): arrastrar una tarjeta del día a otra posición.
// El frontend manda la posición ya calculada (entre las de sus vecinas) o null para
// volver al orden por horario.
router.patch('/:id/orden', async (req, res, next) => {
  try {
    const db = getDb();
    const existing = await db.prepare('SELECT id FROM pickups WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Pickup no encontrado' });
    const v = req.body.orden_manual;
    if (v !== null && v !== undefined && !Number.isFinite(Number(v))) return res.status(400).json({ error: 'orden_manual tiene que ser un número o null' });
    await db.prepare('UPDATE pickups SET orden_manual = ? WHERE id = ?').run(v == null ? null : Number(v), req.params.id);
    res.json(await db.prepare('SELECT * FROM pickups WHERE id = ?').get(req.params.id));
  } catch (e) {
    next(e);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const db = getDb();
    const antes = await db.prepare('SELECT * FROM pickups WHERE id = ?').get(req.params.id);
    const updated = await procesarConfirmacion(db, req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Pickup no encontrado' });
    res.json(updated);
    // Asignar chofer / sacarlo: aviso al celular del chofer.
    avisarPickup(antes, updated, req.usuario && req.usuario.id);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const db = getDb();
    const antes = await db.prepare('SELECT * FROM pickups WHERE id = ?').get(req.params.id);
    const result = await db.prepare('DELETE FROM pickups WHERE id = ?').run(req.params.id);
    if (result.changes === 0) return res.status(404).json({ error: 'Pickup no encontrado' });
    res.json({ ok: true });
    if (antes) avisarPickup(antes, null, req.usuario && req.usuario.id);
  } catch (e) {
    next(e);
  }
});

module.exports = router;
