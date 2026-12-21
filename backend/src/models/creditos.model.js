// Cobranzas — cheques en cartera, nota de crédito desde la deuda y saldo a favor (21/12/2026).
// Diseño: AUDITORIA-GECOM-Y-REDISENO-COBRANZAS.md §4.3 y §4.5.
//
//  · CHEQUES: un pago con cheque queda INFORMADO y el cheque "en cartera". La deuda no baja
//    hasta que alguien marca que ACREDITÓ (y confirma quien confirma pagos). Si REBOTÓ, el pago
//    se elimina con ese motivo (queda el rastro) y la deuda sigue como estaba.
//  · NOTA DE CRÉDITO: se hace desde la deuda, con motivo, y se aplica sola a esa deuda. Si es
//    por más de lo que falta cobrar, el resto queda a favor del cliente.
//  · SALDO A FAVOR: un AC o una NC con saldo se usa contra una o más deudas del mismo libro.
//    Queda anotado en cc_aplicaciones y se puede deshacer (no se borra).
const { getDb } = require('../db');
const { hoyLocal } = require('../utils/fecha');
const cc = require('./cuenta-corriente.model');
const recibos = require('./recibos.model');

const DEBITOS = ['FA', 'LQ', 'ND'];
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const err = (msg, status = 400) => Object.assign(new Error(msg), { status });
const ahora = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }).replace('T', ' ');

// ── Cheques ─────────────────────────────────────────────────────────────────────────
const SQL_CHEQUE = `
  SELECT ch.*, COALESCE(NULLIF(c.nombre_nova,''), c.nombre) AS cliente, rv.recibo_id,
         r.estado AS recibo_estado, r.numero_sistema, rc.libro, rc.anulado_at AS recibo_anulado_at, rc.anulado_motivo
  FROM cc_cheques ch JOIN clientes c ON c.id = ch.cliente_id
  LEFT JOIN cc_recibo_valores rv ON rv.id = ch.recibo_valor_id
  LEFT JOIN cc_recibos r ON r.id = rv.recibo_id
  LEFT JOIN cc_comprobantes rc ON rc.id = r.comprobante_id`;

function conDias(ch, hoy) {
  const dias = ch.fecha_vto ? Math.round((new Date(ch.fecha_vto) - new Date(hoy)) / 86400000) : null;
  return { ...ch, dias_para_cobro: dias, ya_se_puede_cobrar: dias != null && dias <= 0 };
}

// En cartera (estado 'recibido'), por fecha de cobro. Con clienteId: todos los del cliente
// menos los de pagos eliminados por error de carga.
async function listarCheques({ clienteId = null } = {}) {
  const db = getDb();
  const hoy = hoyLocal();
  const rows = clienteId
    ? await db.prepare(`${SQL_CHEQUE} WHERE ch.cliente_id = ? AND ch.estado != 'anulado' ORDER BY (ch.estado != 'recibido'), ch.fecha_vto, ch.id LIMIT 60`).all(clienteId)
    : await db.prepare(`${SQL_CHEQUE} WHERE ch.estado = 'recibido' ORDER BY ch.fecha_vto, ch.id`).all();
  return rows.map((ch) => conDias(ch, hoy));
}

async function obtenerCheque(id, db = getDb()) {
  const ch = await db.prepare(`${SQL_CHEQUE} WHERE ch.id = ?`).get(id);
  return ch ? conDias(ch, hoyLocal()) : null;
}

async function acreditarCheque(id, usuario) {
  const db = getDb();
  const ch = await obtenerCheque(id, db);
  if (!ch) throw err('Cheque inexistente', 404);
  if (ch.estado !== 'recibido') throw err('Ese cheque ya no está en cartera', 409);
  await db.prepare("UPDATE cc_cheques SET estado = 'acreditado', estado_at = ?, estado_por = ? WHERE id = ?").run(ahora(), usuario.usuario, id);
  // Si era el último cheque del pago y quien lo marca es quien confirma, el pago se confirma acá.
  let pagoConfirmado = false;
  let faltaConfirmar = false;
  if (ch.recibo_id && !ch.recibo_anulado_at && ch.recibo_estado === 'informado') {
    const r = await recibos.obtenerRecibo(ch.recibo_id);
    if (!r.espera_cheque && usuario.confirmar_pagos === 1) {
      await recibos.confirmarPago(ch.recibo_id, usuario);
      pagoConfirmado = true;
    } else faltaConfirmar = true;
  }
  return { cheque: await obtenerCheque(id, db), pago_confirmado: pagoConfirmado, falta_confirmar: faltaConfirmar };
}

async function rebotarCheque(id, usuario) {
  const db = getDb();
  const ch = await obtenerCheque(id, db);
  if (!ch) throw err('Cheque inexistente', 404);
  if (ch.estado !== 'recibido') throw err('Ese cheque ya no está en cartera', 409);
  let otros = [];
  if (ch.recibo_id && !ch.recibo_anulado_at) {
    const r = await recibos.obtenerRecibo(ch.recibo_id);
    otros = r.valores.filter((v) => Number(v.cheque_id) !== Number(id)).map((v) => ({ medio: v.medio, moneda: v.moneda, importe: v.importe }));
    await recibos.eliminarPago(ch.recibo_id, `Rebotó el cheque ${ch.numero || ''} del ${ch.banco || 'banco'}`.replace(/\s+/g, ' '), usuario, { rebote: id });
  } else {
    await db.prepare("UPDATE cc_cheques SET estado = 'rechazado' WHERE id = ?").run(id);
  }
  await db.prepare('UPDATE cc_cheques SET estado_at = ?, estado_por = ? WHERE id = ?').run(ahora(), usuario.usuario, id);
  return { cheque: await obtenerCheque(id, db), otros_valores: otros };
}

// ── Nota de crédito desde la deuda ──────────────────────────────────────────────────
async function notaCredito(comprobanteId, datos, usuario) {
  const db = getDb();
  const c = await db.prepare('SELECT * FROM cc_comprobantes WHERE id = ?').get(comprobanteId);
  if (!c || c.anulado_at || !DEBITOS.includes(c.tipo)) throw err('Esa deuda no existe o está anulada', 404);
  const importe = r2(datos.importe);
  if (!(importe > 0)) throw err('El importe tiene que ser mayor a 0');
  if (importe > r2(c.importe) + 0.005) throw err(`La nota de crédito no puede ser por más que el comprobante (${r2(c.importe).toFixed(2)})`);
  // Si la deuda ya tiene un pago cargado que espera confirmación, la nota de crédito no puede
  // comerse esa parte: después el pago no se podría confirmar (auditoría 21/12/2026).
  const comprometido = r2((await db.prepare(
    `SELECT COALESCE(SUM(i.importe),0) AS s FROM cc_recibo_imputaciones i
     JOIN cc_recibos r ON r.id = i.recibo_id JOIN cc_comprobantes rc ON rc.id = r.comprobante_id
     WHERE i.comprobante_id = ? AND i.estado = 'pendiente_valor' AND rc.anulado_at IS NULL`
  ).get(c.id)).s);
  if (comprometido > 0.005 && importe > r2(c.saldo - comprometido) + 0.005) {
    throw err(`Esta deuda tiene un pago sin confirmar por ${comprometido.toFixed(2)}. La nota de crédito puede ser de hasta ${Math.max(0, r2(c.saldo - comprometido)).toFixed(2)}; si tiene que ser por más, primero hay que confirmar o eliminar ese pago.`, 409);
  }
  const motivo = String(datos.motivo || '').trim();
  if (motivo.length < 3) throw err('Escribí el motivo de la nota de crédito');
  const fecha = String(datos.fecha || hoyLocal());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha > hoyLocal()) throw err('Fecha inválida');
  const numero = String(datos.numero || '').trim() || null;
  const aplicado = Math.min(importe, r2(c.saldo));
  const id = await cc.crearComprobante({
    cliente_id: c.cliente_id, libro: c.libro, tipo: 'NC', numero, fecha, moneda: c.moneda, importe,
    referencia_id: c.id, razon_social_id: c.razon_social_id,
    descripcion: `Nota de crédito sobre ${c.tipo} ${c.numero || ''}: ${motivo}`.replace(/\s+/g, ' ').slice(0, 300),
    usuario: usuario ? usuario.usuario : null,
  });
  return { id, aplicado: r2(aplicado), a_favor: r2(importe - aplicado) };
}

// ── Saldo a favor ───────────────────────────────────────────────────────────────────
// imputaciones: [{ comprobante_id, importe }]
async function aplicarCredito(creditoId, imputaciones, usuario) {
  const db = getDb();
  const cr = await db.prepare('SELECT * FROM cc_comprobantes WHERE id = ?').get(creditoId);
  if (!cr || cr.anulado_at || !['AC', 'NC'].includes(cr.tipo)) throw err('Ese saldo a favor no existe', 404);
  const lista = [];
  let total = 0;
  for (const im of (Array.isArray(imputaciones) ? imputaciones : [])) {
    const importe = r2(im.importe);
    if (!(importe > 0)) continue;
    const d = await db.prepare('SELECT * FROM cc_comprobantes WHERE id = ?').get(Number(im.comprobante_id));
    if (!d || Number(d.cliente_id) !== Number(cr.cliente_id) || d.libro !== cr.libro || d.anulado_at || !DEBITOS.includes(d.tipo)) {
      throw err('Una de las deudas elegidas no es de este cliente o de este libro');
    }
    const comprometido = (await db.prepare(
      `SELECT COALESCE(SUM(i.importe),0) AS s FROM cc_recibo_imputaciones i
       JOIN cc_recibos r ON r.id = i.recibo_id JOIN cc_comprobantes rc ON rc.id = r.comprobante_id
       WHERE i.comprobante_id = ? AND i.estado = 'pendiente_valor' AND rc.anulado_at IS NULL`
    ).get(d.id)).s;
    const disponible = r2(d.saldo - comprometido);
    if (importe > disponible + 0.005) {
      throw err(`${d.numero || d.tipo} debe ${disponible.toFixed(2)}${comprometido > 0.005 ? ' (descontando un pago sin confirmar)' : ''}: no se le pueden aplicar ${importe.toFixed(2)}`);
    }
    lista.push({ comprobante_id: d.id, importe });
    total = r2(total + importe);
  }
  if (!lista.length) throw err('Elegí a qué deuda se aplica y por cuánto');
  if (total > r2(cr.saldo) + 0.005) throw err(`Se quieren aplicar ${total.toFixed(2)} y a favor hay ${r2(cr.saldo).toFixed(2)}`);
  await db.transaction(async () => {
    for (const im of lista) {
      await db.prepare('UPDATE cc_comprobantes SET saldo = MAX(0, ROUND(saldo - ?, 2)) WHERE id = ?').run(im.importe, im.comprobante_id);
      await db.prepare('INSERT INTO cc_aplicaciones (credito_id, comprobante_id, importe, usuario) VALUES (?, ?, ?, ?)')
        .run(cr.id, im.comprobante_id, im.importe, usuario ? usuario.usuario : null);
    }
    await db.prepare('UPDATE cc_comprobantes SET saldo = MAX(0, ROUND(saldo - ?, 2)) WHERE id = ?').run(total, cr.id);
  });
  return { aplicado: total, queda_a_favor: r2(cr.saldo - total) };
}

async function listarAplicaciones(clienteId) {
  return getDb().prepare(
    `SELECT a.id, a.importe, a.usuario, a.creado_at, a.deshecha_at, a.deshecha_por, cr.libro, cr.moneda,
            cr.tipo AS credito_tipo, cr.numero AS credito_numero, d.tipo AS deuda_tipo, d.numero AS deuda_numero, d.fecha AS deuda_fecha
     FROM cc_aplicaciones a JOIN cc_comprobantes cr ON cr.id = a.credito_id JOIN cc_comprobantes d ON d.id = a.comprobante_id
     WHERE cr.cliente_id = ? ORDER BY (a.deshecha_at IS NOT NULL), a.id DESC LIMIT 50`
  ).all(clienteId);
}

async function deshacerAplicacion(id, usuario) {
  const db = getDb();
  const a = await db.prepare('SELECT * FROM cc_aplicaciones WHERE id = ?').get(id);
  if (!a) throw err('No existe', 404);
  if (a.deshecha_at) throw err('Eso ya se había deshecho', 409);
  const cr = await db.prepare('SELECT anulado_at FROM cc_comprobantes WHERE id = ?').get(a.credito_id);
  if (cr.anulado_at) throw err('El saldo a favor de origen está anulado: no se puede deshacer', 409);
  await db.transaction(async () => {
    await db.prepare('UPDATE cc_comprobantes SET saldo = ROUND(saldo + ?, 2) WHERE id = ?').run(a.importe, a.comprobante_id);
    await db.prepare('UPDATE cc_comprobantes SET saldo = ROUND(saldo + ?, 2) WHERE id = ?').run(a.importe, a.credito_id);
    await db.prepare('UPDATE cc_aplicaciones SET deshecha_at = ?, deshecha_por = ? WHERE id = ?').run(ahora(), usuario ? usuario.usuario : null, id);
  });
  return { ok: true };
}

// ── Anular una nota de crédito hecha por error (21/12/2026) ─────────────────────────
// Solo las hechas en el sistema. La deuda recupera lo que la nota le había bajado. Si parte
// de la nota se usó después contra otra deuda ("Usar"), primero hay que deshacer eso.
async function anularNotaCredito(id, motivo, usuario) {
  const db = getDb();
  motivo = String(motivo || '').trim();
  if (motivo.length < 3) throw err('Escribí por qué se anula la nota de crédito');
  const nc = await db.prepare('SELECT * FROM cc_comprobantes WHERE id = ?').get(id);
  if (!nc || nc.tipo !== 'NC') throw err('Esa nota de crédito no existe', 404);
  if (nc.anulado_at) throw err('Esa nota de crédito ya está anulada', 409);
  if (nc.origen !== 'sistema') throw err('Esta nota de crédito viene del GECOM: se anula en el GECOM', 409);
  const usada = r2((await db.prepare('SELECT COALESCE(SUM(importe),0) AS s FROM cc_aplicaciones WHERE credito_id = ? AND deshecha_at IS NULL').get(id)).s);
  if (usada > 0.005) throw err('Parte de esta nota de crédito se usó contra otra deuda. Primero deshacé eso en "Saldo a favor usado".', 409);
  const devolver = nc.referencia_id ? r2(nc.importe - nc.saldo) : 0;
  await db.transaction(async () => {
    if (devolver > 0.005) {
      await db.prepare("UPDATE cc_comprobantes SET saldo = MIN(importe, ROUND(saldo + ?, 2)) WHERE id = ? AND tipo IN ('FA','LQ','ND') AND anulado_at IS NULL").run(devolver, nc.referencia_id);
    }
    await db.prepare('UPDATE cc_comprobantes SET anulado_at = ?, anulado_por = ?, anulado_motivo = ?, saldo = 0 WHERE id = ?')
      .run(ahora(), usuario ? usuario.usuario : null, motivo, id);
  });
  return { ok: true, devuelto: devolver };
}

module.exports = {
  anularNotaCredito,
  listarCheques, acreditarCheque, rebotarCheque, notaCredito, aplicarCredito, listarAplicaciones, deshacerAplicacion,
};
