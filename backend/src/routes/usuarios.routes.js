const { Router } = require('express');
const { RECOLECTORES } = require('../services/pickups.service');
const bcrypt = require('bcryptjs');
const model = require('../models/usuarios.model');
const pdv = require('../services/pdv.service');

// Usuario de un punto de venta (29/12/2026): es gente de afuera. Va siempre como 'empleado'
// y sin ningún permiso de la oficina; lo que lo define es el local (punto_id).


const router = Router();

router.get('/', async (req, res, next) => {
  try {
    const usuarios = await model.listarUsuarios();
    res.json(usuarios);
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { usuario, password, ver_dashboard, editar_config, ver_salud, cerrar_mes, confirmar_pagos, ver_costos } =
      req.body || {};
    let { rol } = req.body || {};
    // rol 'pdv' = usuario de un punto de venta: se guarda como empleado, con su local.
    const esPdv = rol === 'pdv';
    if (esPdv) {
      rol = 'empleado';
      if (!String((req.body || {}).punto || '').trim())
        return res.status(400).json({ error: 'Falta el nombre del local (punto de venta)' });
    }

    if (!usuario || !String(usuario).trim())
      return res.status(400).json({ error: 'El nombre de usuario es requerido' });
    if (!password || String(password).length < 6)
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });
    if (!['admin', 'empleado'].includes(rol))
      return res.status(400).json({ error: "El rol debe ser 'admin' o 'empleado'" });
    if (!esPdv && ![0, 1].includes(Number(ver_dashboard)))
      return res.status(400).json({ error: 'ver_dashboard debe ser 0 o 1' });
    if (!esPdv && ![0, 1].includes(Number(editar_config)))
      return res.status(400).json({ error: 'editar_config debe ser 0 o 1' });
    // ver_salud es opcional al crear: un usuario nuevo arranca sin acceso al panel.
    if (ver_salud !== undefined && ![0, 1].includes(Number(ver_salud)))
      return res.status(400).json({ error: 'ver_salud debe ser 0 o 1' });
    // cerrar_mes, igual: opcional al crear, arranca en 0.
    if (cerrar_mes !== undefined && ![0, 1].includes(Number(cerrar_mes)))
      return res.status(400).json({ error: 'cerrar_mes debe ser 0 o 1' });
    if (confirmar_pagos !== undefined && ![0, 1].includes(Number(confirmar_pagos)))
      return res.status(400).json({ error: 'confirmar_pagos debe ser 0 o 1' });
    if (ver_costos !== undefined && ![0, 1].includes(Number(ver_costos)))
      return res.status(400).json({ error: 'ver_costos debe ser 0 o 1' });

    const existente = await model.buscarUsuarioPorNombre(String(usuario).trim());
    if (existente) return res.status(409).json({ error: 'Ya existe un usuario con ese nombre' });

    const password_hash = await bcrypt.hash(String(password), 10);
    const punto = esPdv ? await pdv.puntoPorNombre(req.body.punto, { crear: true }) : null;
    const id = await model.crearUsuario({
      usuario: String(usuario).trim(),
      password_hash,
      rol,
      ver_dashboard: esPdv ? 0 : Number(ver_dashboard),
      editar_config: esPdv ? 0 : Number(editar_config),
      ver_salud: esPdv || ver_salud === undefined ? 0 : Number(ver_salud),
      cerrar_mes: esPdv || cerrar_mes === undefined ? 0 : Number(cerrar_mes),
      confirmar_pagos: esPdv || confirmar_pagos === undefined ? 0 : Number(confirmar_pagos),
      ver_costos: esPdv || ver_costos === undefined ? 0 : Number(ver_costos),
      punto_id: punto ? punto.id : null,
    });

    const nuevo = await model.buscarUsuarioPorId(id);
    res.status(201).json(nuevo);
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rol, ver_dashboard, editar_config, ver_salud, cerrar_mes, confirmar_pagos, ver_costos, activo, chofer, aviso_pickups_nuevos, resumen_diario } = req.body || {};
    const campos = {};

    // App del celular (14/12/2026): qué chofer de pickups es y si recibe los pickups nuevos.
    if (chofer !== undefined) {
      if (chofer !== null && chofer !== '' && !RECOLECTORES.includes(chofer))
        return res.status(400).json({ error: `Chofer inválido. Valores permitidos: ${RECOLECTORES.join(', ')}` });
      campos.chofer = chofer || null;
    }
    if (resumen_diario !== undefined) {
      if (![0, 1].includes(Number(resumen_diario)))
        return res.status(400).json({ error: 'resumen_diario debe ser 0 o 1' });
      campos.resumen_diario = Number(resumen_diario);
    }
    if (aviso_pickups_nuevos !== undefined) {
      if (![0, 1].includes(Number(aviso_pickups_nuevos)))
        return res.status(400).json({ error: 'aviso_pickups_nuevos debe ser 0 o 1' });
      campos.aviso_pickups_nuevos = Number(aviso_pickups_nuevos);
    }

    if (rol !== undefined) {
      if (!['admin', 'empleado'].includes(rol))
        return res.status(400).json({ error: "El rol debe ser 'admin' o 'empleado'" });
      campos.rol = rol;
    }
    if (ver_dashboard !== undefined) {
      if (![0, 1].includes(Number(ver_dashboard)))
        return res.status(400).json({ error: 'ver_dashboard debe ser 0 o 1' });
      campos.ver_dashboard = Number(ver_dashboard);
    }
    if (editar_config !== undefined) {
      if (![0, 1].includes(Number(editar_config)))
        return res.status(400).json({ error: 'editar_config debe ser 0 o 1' });
      campos.editar_config = Number(editar_config);
    }
    if (ver_salud !== undefined) {
      if (![0, 1].includes(Number(ver_salud)))
        return res.status(400).json({ error: 'ver_salud debe ser 0 o 1' });
      campos.ver_salud = Number(ver_salud);
    }
    if (cerrar_mes !== undefined) {
      if (![0, 1].includes(Number(cerrar_mes)))
        return res.status(400).json({ error: 'cerrar_mes debe ser 0 o 1' });
      campos.cerrar_mes = Number(cerrar_mes);
    }
    if (confirmar_pagos !== undefined) {
      if (![0, 1].includes(Number(confirmar_pagos)))
        return res.status(400).json({ error: 'confirmar_pagos debe ser 0 o 1' });
      campos.confirmar_pagos = Number(confirmar_pagos);
    }
    if (ver_costos !== undefined) {
      if (![0, 1].includes(Number(ver_costos)))
        return res.status(400).json({ error: 'ver_costos debe ser 0 o 1' });
      campos.ver_costos = Number(ver_costos);
    }
    if (activo !== undefined) {
      if (![0, 1].includes(Number(activo)))
        return res.status(400).json({ error: 'activo debe ser 0 o 1' });
      campos.activo = Number(activo);
    }

    if (Object.keys(campos).length === 0)
      return res.status(400).json({ error: 'No se enviaron campos para actualizar' });

    const objetivo = await model.buscarUsuarioPorId(id);
    if (!objetivo) return res.status(404).json({ error: 'Usuario no encontrado' });

    // Un usuario de un punto de venta no puede recibir rol ni permisos de la oficina: lo
    // único que se le toca es activarlo o desactivarlo (y la contraseña, por su botón).
    if (objetivo.punto_id) {
      const otros = Object.keys(campos).filter((k) => k !== 'activo');
      if (otros.length) return res.status(400).json({ error: 'Es un usuario de un punto de venta: no lleva rol ni permisos de la oficina' });
    }

    if (objetivo.rol === 'admin' && objetivo.activo === 1) {
      if (campos.rol === 'empleado' || campos.activo === 0) {
        const totalAdmins = await model.contarAdminsActivos();
        if (totalAdmins === 1)
          return res.status(400).json({ error: 'No podes desactivar o degradar al ultimo admin activo' });
      }
    }

    if (campos.activo === 0 && id === req.usuario.id)
      return res.status(400).json({ error: 'No podes desactivarte a vos mismo' });

    await model.actualizarUsuario(id, campos);

    if (campos.activo === 0) {
      await model.borrarSesionesDeUsuario(id);
    }

    const actualizado = await model.buscarUsuarioPorId(id);
    res.json(actualizado);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/reset-password', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { password } = req.body || {};

    if (!password || String(password).length < 6)
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });

    const objetivo = await model.buscarUsuarioPorId(id);
    if (!objetivo) return res.status(404).json({ error: 'Usuario no encontrado' });

    const password_hash = await bcrypt.hash(String(password), 10);
    await model.resetearPassword(id, password_hash);
    await model.borrarSesionesDeUsuario(id);

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
