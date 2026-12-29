const { getDb } = require('../db');

async function listarUsuarios() {
  return getDb()
    // ultimo_acceso (08/10/2026): la sesión más reciente del usuario (las vencidas se purgan,
    // así que es "último acceso" mientras la sesión viva; después queda vacío).
    .prepare(`SELECT u.id, u.usuario, u.rol, u.ver_dashboard, u.editar_config, u.ver_salud, u.cerrar_mes, u.confirmar_pagos, u.ver_costos, u.activo, u.creado_en, u.chofer, u.aviso_pickups_nuevos, u.resumen_diario, u.punto_id,
                     (SELECT pt.nombre FROM pdv_puntos pt WHERE pt.id = u.punto_id) AS punto,
                     (SELECT COUNT(*) FROM push_suscripciones p WHERE p.usuario_id = u.id) AS celulares_con_avisos,
                     (SELECT MAX(s.creado_en) FROM sesiones s WHERE s.usuario_id = u.id) AS ultimo_acceso
              FROM usuarios u ORDER BY u.id`)
    .all();
}

async function buscarUsuarioPorId(id) {
  return getDb()
    .prepare('SELECT id, usuario, rol, ver_dashboard, editar_config, ver_salud, cerrar_mes, confirmar_pagos, ver_costos, activo, creado_en, chofer, aviso_pickups_nuevos, resumen_diario, punto_id, (SELECT pt.nombre FROM pdv_puntos pt WHERE pt.id = usuarios.punto_id) AS punto FROM usuarios WHERE id = ?')
    .get(id);
}

async function buscarUsuarioPorNombre(nombre) {
  return getDb()
    .prepare('SELECT id FROM usuarios WHERE usuario = ? COLLATE NOCASE')
    .get(nombre);
}

async function crearUsuario({ usuario, password_hash, rol, ver_dashboard, editar_config, ver_salud, cerrar_mes, confirmar_pagos = 0, ver_costos = 0, punto_id = null }) {
  const result = await getDb()
    .prepare('INSERT INTO usuarios (usuario, password_hash, rol, ver_dashboard, editar_config, ver_salud, cerrar_mes, confirmar_pagos, ver_costos, punto_id, activo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)')
    .run(usuario, password_hash, rol, ver_dashboard, editar_config, ver_salud, cerrar_mes, confirmar_pagos, ver_costos, punto_id);
  return result.lastInsertRowid;
}

async function actualizarUsuario(id, campos) {
  const keys = Object.keys(campos);
  if (keys.length === 0) return;
  const sets = keys.map(k => `${k} = ?`).join(', ');
  const values = [...Object.values(campos), id];
  await getDb().prepare(`UPDATE usuarios SET ${sets} WHERE id = ?`).run(...values);
}

async function resetearPassword(id, password_hash) {
  await getDb().prepare('UPDATE usuarios SET password_hash = ? WHERE id = ?').run(password_hash, id);
}

async function contarAdminsActivos() {
  const row = await getDb()
    .prepare("SELECT COUNT(*) as count FROM usuarios WHERE rol = 'admin' AND activo = 1")
    .get();
  return row.count;
}

async function borrarSesionesDeUsuario(id) {
  await getDb().prepare('DELETE FROM sesiones WHERE usuario_id = ?').run(id);
}

module.exports = {
  listarUsuarios,
  buscarUsuarioPorId,
  buscarUsuarioPorNombre,
  crearUsuario,
  actualizarUsuario,
  resetearPassword,
  contarAdminsActivos,
  borrarSesionesDeUsuario,
};
