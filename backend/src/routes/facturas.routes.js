const { Router } = require('express');
const multer = require('multer');
const { getDb } = require('../db');
const { extraerFacturaUPS } = require('../services/factura-ups.service');
// DHL (07/10/2026): el mismo endpoint lee facturas de los dos couriers; el lector se elige por
// el texto del PDF (factura-dhl.service.js).
const { extraerFacturaCourier } = require('../services/factura-dhl.service');
const { hoyLocal, aISO } = require('../utils/fecha');
const configuracionModel = require('../models/configuracion.model');
const cargosModel = require('../models/envio-cargos.model');
const { detectarAnomalias } = require('../utils/anomalias-factura');

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});
// multer tira sus propios errores (archivo muy grande, campo inesperado) sin `status`, y
// pdf-parse revienta con un archivo que no es PDF: los dos terminaban en un 500 genérico
// (29/09/2026). Se envuelven para que el usuario lea qué pasó.
function subirPdf(req, res, next) {
  upload.single('pdf')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'El PDF pesa más de 20 MB.' });
    return res.status(400).json({ error: `No se pudo recibir el archivo: ${err.message}` });
  });
}
async function extraerOFallar(file, res) {
  const esPdf = file.buffer && file.buffer.subarray(0, 5).toString('latin1') === '%PDF-';
  if (!esPdf) { res.status(422).json({ error: `"${file.originalname}" no es un PDF.` }); return null; }
  try {
    return await extraerFacturaCourier(file.buffer, extraerFacturaUPS);
  } catch (e) {
    res.status(422).json({ error: `No se pudo leer "${file.originalname}": ${e.message}` });
    return null;
  }
}

// 'pendiente' = neutro: la factura entró pero nadie la miró. Es el estado inicial al
// cargar. No aparece en la bandeja de Facturas ni resaltado en Salidas. El tilde verde
// ('revisado_ok') lo pone SOLO un humano; nunca el auto-marcado.
const ESTADOS_VALIDOS = ['pendiente', 'a_revisar', 'revisado_ok', 'reclamar'];

// Las guías se persisten normalizadas a mayúsculas y sin espacios (envio.model.js,
// salidas.routes.js). Normalizar acá con la MISMA regla permite buscar por igualdad
// directa sobre la columna, que es lo que deja usar el índice único.
function normalizarGuia(g) {
  return String(g ?? '').trim().toUpperCase();
}

// ── Cargo fijo del DDP (20/11/2026) ────────────────────────────────────────────────────
// Lo que el courier factura como cargo fijo por pagar los impuestos en destino, dentro de
// la factura de impuestos. DHL lo nombra "DUTIES AND TAXES PAID" (también "Duty Tax Paid").
// UPS no lo separa ("Gastos de importación en destino"): ahí no se puede distinguir.
const esFijoDdp = (nombre) => /^dut(y|ies)\s*(and|&)?\s*tax(es)?\s*paid$/i.test(String(nombre || '').replace(/[^a-z&]+/gi, ' ').trim());
function cargoFijoDdpFacturado(guia) {
  const suma = ((guia && guia.cargos) || []).filter((c) => esFijoDdp(c.nombre)).reduce((a, c) => a + (Number(c.monto) || 0), 0);
  return Math.round(suma * 100) / 100;
}
// ¿El envío ya tiene el DDP dentro de su precio? Lo dice su desglose (extras), no la tilde:
// un envío puede estar tildado DDP y haberse cargado sin el cargo.
function ddpCobradoEnElPrecio(envio) {
  try {
    const extras = JSON.parse((envio && envio.extras_json) || '[]');
    return Array.isArray(extras) && extras.some((x) => x && (x.tipo === 'ddp' || /^ddp$/i.test(String(x.label || '').trim())) && Number(x.monto) > 0);
  } catch { return false; }
}

// POST /api/facturas/chequear
// Solo lectura: extrae el PDF y devuelve qué guías ya tienen costo cargado en la BD.
router.post('/chequear', subirPdf, async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Se requiere un archivo PDF' });

    const extraido = await extraerOFallar(req.file, res);
    if (!extraido) return;
    const { guias, advertencias, total_declarado, suma_guias, diferencia, cuadra } = extraido;
    const tipo = extraido.tipo || 'flete';
    const esImpuestos = tipo === 'impuestos';

    // La reconciliación y las advertencias viajan SIEMPRE, también cuando no hay guías.
    // El punto de /chequear es que el operador vea los problemas ANTES de cargar.
    const reconciliacion = { total_declarado, suma_guias, diferencia, cuadra, percepciones: extraido.percepciones ?? null, iva: extraido.iva ?? null, courier: extraido.courier || 'UPS' };

    if (guias.length === 0) {
      return res.json({
        tipo,
        courier: extraido.courier || 'UPS',
        guias_total: 0,
        guias_ya_cargadas: [],
        conteo_ya_cargadas: 0,
        reconciliacion,
        advertencias,
      });
    }

    const db = getDb();
    const guias_ya_cargadas = [];
    // Solo impuestos: guías cuyo envío NO está marcado DDP. Es o un envío mal cargado o
    // un cobro indebido del courier; en los dos casos hay que verlo antes de cargar.
    const guias_no_ddp = [];

    if (esImpuestos) {
      for (const guia of guias) {
        const envio = await db
          .prepare('SELECT id, ddp, impuestos_facturados, impuestos_fecha FROM envios WHERE numero_guia = ?')
          .get(normalizarGuia(guia.numero_guia));
        if (!envio) continue;
        if (!envio.ddp) guias_no_ddp.push({ numero_guia: guia.numero_guia, envio_id: envio.id, importe: guia.costo_total });
        if (envio.impuestos_facturados != null) {
          guias_ya_cargadas.push({
            numero_guia: guia.numero_guia,
            costo_facturado_anterior: envio.impuestos_facturados,
            fecha_facturado_anterior: envio.impuestos_fecha,
            costo_nuevo: guia.costo_total,
          });
        }
      }
      return res.json({
        tipo,
        courier: extraido.courier || 'UPS',
        guias_total: guias.length,
        conteo_ya_cargadas: guias_ya_cargadas.length,
        guias_ya_cargadas,
        guias_no_ddp,
        guias_sin_costo: guias.filter((g) => g.costo_total == null).map((g) => g.numero_guia),
        reconciliacion,
        advertencias,
      });
    }

    for (const guia of guias) {
      // UPPER(numero_guia) en el WHERE anulaba el índice único idx_envios_numero_guia:
      // cada guía de la factura hacía un scan completo de `envios` (una factura de 200
      // guías = 200 scans, con la única conexión bloqueada todo ese rato). Las guías se
      // guardan siempre normalizadas a mayúsculas (envio.model.js), así que normalizamos
      // del lado de JS y la columna queda "limpia" para que el índice se use.
      const envio = await db
        .prepare('SELECT numero_guia, costo_facturado, fecha_facturado FROM envios WHERE numero_guia = ?')
        .get(normalizarGuia(guia.numero_guia));

      if (envio && envio.costo_facturado != null) {
        guias_ya_cargadas.push({
          numero_guia: guia.numero_guia,
          costo_facturado_anterior: envio.costo_facturado,
          fecha_facturado_anterior: envio.fecha_facturado,
          costo_nuevo: guia.costo_total,
        });
      }
    }

    res.json({
      tipo,
      courier: extraido.courier || 'UPS',
      guias_total: guias.length,
      conteo_ya_cargadas: guias_ya_cargadas.length,
      guias_ya_cargadas,
      // Guías cuyo importe no se pudo leer: no tienen costo y no se van a poder cargar.
      guias_sin_costo: guias.filter((g) => g.costo_total == null).map((g) => g.numero_guia),
      reconciliacion,
      advertencias,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/facturas/cargar
// Carga el PDF, actualiza envíos y registra en facturas_cargadas.
// Body (multipart): pdf (archivo), sobreescribir (string "true"/"false")
router.post('/cargar', subirPdf, async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Se requiere un archivo PDF' });

    const sobreescribir = req.body.sobreescribir === 'true' || req.body.sobreescribir === true;

    const extraido = await extraerOFallar(req.file, res);
    if (!extraido) return;
    const {
      numero_factura, guias,
      advertencias, total_declarado, suma_guias, diferencia, cuadra,
      subtotal_factura, percepciones,
    } = extraido;
    // La fecha de la factura se guarda en ISO (28/09): el PDF la trae 'DD/MM/AAAA' y así
    // guardada rompía la fecha de corte del control (se comparaba como texto).
    const fecha_factura = aISO(extraido.fecha_factura) || null;
    const tipo = extraido.tipo || 'flete';
    const esImpuestos = tipo === 'impuestos';
    const courier = extraido.courier === 'DHL' ? 'DHL' : 'UPS';

    const db = getDb();

    // Freno duro: si el PDF no dio ni una guía, no se registra una factura vacía.
    // Antes esto entraba igual y dejaba una cabecera con 0 guías, indistinguible de
    // una factura legítimamente vacía.
    if (guias.length === 0) {
      return res.status(422).json({
        error: 'No se detectó ninguna guía en el PDF. No se cargó nada.',
        advertencias,
      });
    }

    // Segundo freno: la misma factura cargada dos veces. `facturas_cargadas` no tiene
    // UNIQUE en numero_factura (y agregarlo sobre datos existentes es riesgoso), así
    // que se chequea acá. No es a prueba de dos requests simultáneos, pero cubre el
    // caso real: alguien sube el PDF, no ve el resultado, y lo vuelve a subir.
    if (numero_factura) {
      const yaCargada = await db
        .prepare('SELECT id, fecha_carga FROM facturas_cargadas WHERE numero_factura = ? ORDER BY id DESC')
        .get(numero_factura);
      if (yaCargada && !sobreescribir) {
        return res.status(409).json({
          error: `La factura ${numero_factura} ya fue cargada el ${yaCargada.fecha_carga}. `
            + 'Si querés volver a cargarla, marcá sobreescribir.',
          factura_id_anterior: yaCargada.id,
        });
      }
    }

    const config = await db
      .prepare('SELECT ganancia_minima_pct FROM configuracion WHERE courier = ?')
      .get(courier);
    const umbral = config?.ganancia_minima_pct ?? 20;

    // hoyLocal(): con toISOString() (UTC) una carga de facturas de noche dejaba
    // fecha_facturado un día adelantada.
    const hoy = hoyLocal();

    const resumen = {
      total_guias: guias.length,
      guardadas: 0,
      omitidas_duplicado: 0,
      no_encontradas: 0,
      a_revisar: 0,
      // Contadores que faltaban. Sin ellos, los números del resumen no sumaban al
      // total y las guías que fallaban desaparecían sin dejar rastro visible: el
      // operador veía "120 guías, 118 guardadas" sin saber cuáles dos se perdieron.
      sin_costo: 0,
      errores: 0,
      no_encontradas_lista: [],
      sin_costo_lista: [],
      errores_lista: [],
      // Solo impuestos: envíos que recibieron factura de impuestos sin estar marcados DDP.
      no_ddp: 0,
      no_ddp_lista: [],
      ddp_fijo_descontado: [],
      // Anomalías (05/10): guías con recargos que el envío no tenía previstos, más caros de
      // lo previsto, o con otro peso. Van a la bandeja de revisión y se listan en el resumen.
      con_anomalias: 0,
      anomalias_lista: [],
      // Fuel que UPS no facturó (09/12): guías que vinieron sin la columna de combustible
      // y cuánto fuel les hubiera correspondido. Informativo: no cambia ningún costo.
      sin_fuel: (extraido.sin_fuel && extraido.sin_fuel.guias) || 0,
      fuel_no_cobrado: (extraido.sin_fuel && extraido.sin_fuel.fuel_no_cobrado) || 0,
      sin_fuel_lista: (extraido.sin_fuel && extraido.sin_fuel.lista) || [],
    };
    // Solo impuestos: ids de envíos a los que hay que pegarles el id de la factura, que
    // recién existe después de insertar la cabecera (más abajo).
    const enviosConImpuestos = [];

    // Detalle por guía a persistir en factura_guias (encabezado primero para el id).
    // Se registra TODA guía de la factura, matchee o no un envío, para tener el
    // ledger completo de lo que UPS facturó.
    const detalle = [];

    await db.transaction(async () => {
      // Sobreescribir REEMPLAZA la carga anterior de la misma factura, no la
      // duplica (L10, visto en producción el 28/08: 26 filas para 14 facturas y la
      // pestaña "Sin envío" mostrando 62 guías donde eran 43). Se borran la
      // cabecera y el detalle viejos ANTES de insertar los nuevos, adentro de la
      // misma transacción: si algo falla, la carga anterior queda intacta.
      // Los costos ya escritos en `envios` no se tocan acá — los pisa (o no) el
      // recorrido de guías de abajo, con la misma regla de siempre.
      if (sobreescribir && numero_factura) {
        await db.prepare(`
          DELETE FROM factura_guias WHERE factura_id IN
            (SELECT id FROM facturas_cargadas WHERE numero_factura = ?)
        `).run(numero_factura);
        await db.prepare('DELETE FROM facturas_cargadas WHERE numero_factura = ?')
          .run(numero_factura);
      }

      for (const guia of guias) {
        // Guía sin importe legible (el parser no pudo leer el neto). NO se escribe
        // costo 0 en el envío: un costo cero hace que la comparación de margen ni
        // siquiera corra y la guía queda 'pendiente' sin ninguna alerta, que era
        // exactamente el modo de fallar en silencio que estamos sacando.
        if (guia.costo_total == null) {
          resumen.sin_costo++;
          resumen.sin_costo_lista.push({ numero_guia: guia.numero_guia, pais: guia.pais });
          detalle.push({ guia, envio_id: null, encontrada: 0 });
          continue;
        }

        await db.exec('SAVEPOINT factura_row');
        try {
          // Igual que en /chequear: igualdad directa para que entre por el índice único.
          const envio = await db
            .prepare('SELECT id, total_cobrado, costo_facturado, estado_revision, ddp, impuestos_facturados, extras_json, seguro, derechos, fuel, peso_facturable, entrega, remota, residencial, cliente_id, asegurado FROM envios WHERE numero_guia = ?')
            .get(normalizarGuia(guia.numero_guia));

          detalle.push({ guia, envio_id: envio ? envio.id : null, encontrada: envio ? 1 : 0 });

          if (!envio) {
            resumen.no_encontradas++;
            resumen.no_encontradas_lista.push({
              numero_guia: guia.numero_guia,
              pais: guia.pais,
              costo_total: guia.costo_total,
            });
            await db.exec('RELEASE SAVEPOINT factura_row');
            continue;
          }

          // ── Factura de IMPUESTOS DDP: otra columna, otra regla ──────────────────
          // No toca costo_facturado ni la revisión del flete: los impuestos de destino
          // son plata aparte, que se liquida al cliente en su propio documento.
          if (esImpuestos) {
            if (envio.impuestos_facturados != null && !sobreescribir) {
              resumen.omitidas_duplicado++;
              await db.exec('RELEASE SAVEPOINT factura_row');
              continue;
            }
            if (!envio.ddp) {
              // Se guarda igual —UPS lo cobró, es un hecho— pero a la vista: o el envío
              // se cargó sin la tilde DDP, o el courier cobró algo que no correspondía.
              resumen.no_ddp++;
              resumen.no_ddp_lista.push({ numero_guia: guia.numero_guia, envio_id: envio.id, importe: guia.costo_total });
            }
            await db.prepare(`
              UPDATE envios
              SET impuestos_facturados = ?,
                  impuestos_fecha      = ?,
                  updated_at           = datetime('now', 'localtime')
              WHERE id = ?
            `).run(guia.costo_total, fecha_factura || hoy, envio.id);
            // Cargo fijo del DDP (20/11/2026, Felipe): DHL factura junto con los impuestos su
            // cargo fijo por el servicio ("DUTIES AND TAXES PAID", USD 25). Si el envío ya se
            // cargó con el DDP en el precio, el cliente ese fijo YA lo pagó: se le cargan solo
            // los impuestos. Si no lo tenía en el precio, se le carga todo (como siempre).
            // impuestos_facturados guarda siempre lo que facturó el courier, entero.
            const fijoDdp = cargoFijoDdpFacturado(guia);
            const ddpYaCobrado = fijoDdp > 0 && ddpCobradoEnElPrecio(envio);
            const alCliente = ddpYaCobrado ? Math.round((guia.costo_total - fijoDdp) * 100) / 100 : guia.costo_total;
            if (ddpYaCobrado) resumen.ddp_fijo_descontado.push({ numero_guia: guia.numero_guia, envio_id: envio.id, fijo: fijoDdp, facturado: guia.costo_total, al_cliente: alCliente });
            // Cargo posterior (25/09): los impuestos se le cobran al cliente solos. Si el
            // envío todavía no se liquidó, entran en su liquidación; si ya se liquidó,
            // quedan pendientes y salen en la próxima del cliente como "cargo de envío
            // anterior". Si ya se le cobraron y la factura se recarga con otro monto, no
            // se toca: se avisa en el resumen.
            const rc = await cargosModel.registrarImpuestos(db, envio.id, alCliente, fecha_factura || hoy);
            if (rc.accion === 'ya_liquidado') {
              resumen.impuestos_ya_liquidados = (resumen.impuestos_ya_liquidados || 0) + 1;
              (resumen.impuestos_ya_liquidados_lista = resumen.impuestos_ya_liquidados_lista || []).push({ numero_guia: guia.numero_guia, liquidacion_id: rc.liquidacion_id, importe: alCliente });
            }
            enviosConImpuestos.push(envio.id);
            resumen.guardadas++;
            await db.exec('RELEASE SAVEPOINT factura_row');
            continue;
          }

          if (envio.costo_facturado != null && !sobreescribir) {
            resumen.omitidas_duplicado++;
            await db.exec('RELEASE SAVEPOINT factura_row');
            continue;
          }

          const total_cobrado = envio.total_cobrado ?? 0;
          const costo_facturado = guia.costo_total;
          // TODAS entran 'pendiente' (03/11/2026, pedido de Felipe): la oficina lee cada
          // guía a mano y decide con la botonera ✓/✕ de Salidas. El sistema ya NO marca
          // nada solo (antes el margen bajo o una anomalía la dejaban con la ✕ puesta).
          // Lo que sí hace es AVISAR: el ⚠ con las anomalías y el "margen bajo" siguen en
          // Salidas, en la bandeja de Facturas y en el resumen de la carga.
          let estado_revision = 'pendiente';
          let aviso = false;

          if (costo_facturado > 0) {
            const ganancia_pct = (total_cobrado - costo_facturado) / costo_facturado * 100;
            if (ganancia_pct < umbral) aviso = true;
          }
          // Anomalías (05/10): un recargo no previsto o un peso distinto. Se informan.
          const anomalias = detectarAnomalias({ ...envio, cargos_posteriores: await cargosModel.listarDeEnvio(envio.id, db) }, { cargos: guia.cargos, peso_facturado: guia.peso, fuel_facturado: guia.fuel });
          if (anomalias.length) {
            aviso = true;
            resumen.con_anomalias++;
            resumen.anomalias_lista.push({ numero_guia: guia.numero_guia, envio_id: envio.id, pais: guia.pais, anomalias });
          }
          // Sobreescribir NO pisa el trabajo de revisión (auditoría 07/10): si la guía ya
          // tenía una decisión (aprobada, a revisar, en reclamo) y la factura trae el MISMO
          // costo, se conserva. Si el costo cambió, vuelve a 'pendiente': es otro número.
          if (sobreescribir && envio.costo_facturado != null
              && (envio.estado_revision === 'revisado_ok' || envio.estado_revision === 'reclamar' || envio.estado_revision === 'a_revisar')
              && Math.abs(Number(envio.costo_facturado) - Number(costo_facturado)) < 0.01) {
            estado_revision = envio.estado_revision;
            resumen.revision_conservada = (resumen.revision_conservada || 0) + 1;
          }
          // Período de revisión (03/12/2026): una guía que vuelve a 'pendiente' con un costo
          // nuevo es trabajo del período ACTUAL; si conserva su decisión, conserva también en
          // qué pestaña estaba. Cargar una factura nunca manda nada a "Pendientes anteriores".
          const conservaRevision = estado_revision === envio.estado_revision && estado_revision !== 'pendiente';

          await db.prepare(`
            UPDATE envios
            SET costo_facturado   = ?,
                peso_facturado    = ?,
                courier_facturado = ?,
                fecha_facturado   = ?,
                estado_revision   = ?,
                revision_atrasada = CASE WHEN ? = 1 THEN revision_atrasada ELSE 0 END,
                updated_at        = datetime('now', 'localtime')
            WHERE id = ?
          `).run(costo_facturado, guia.peso ?? null, courier, fecha_factura || hoy, estado_revision, conservaRevision ? 1 : 0, envio.id); // fecha de la FACTURA, como la rama de impuestos (29/09)

          resumen.guardadas++;
          // a_revisar en el resumen = "con aviso" (margen bajo o anomalía): lo que conviene
          // mirar primero. Ya no es un estado que el sistema haya puesto.
          if (aviso) resumen.a_revisar++;

          await db.exec('RELEASE SAVEPOINT factura_row');
        } catch (e) {
          await db.exec('ROLLBACK TO SAVEPOINT factura_row');
          await db.exec('RELEASE SAVEPOINT factura_row');
          console.error(`[facturas/cargar] Error en guía ${guia.numero_guia}:`, e.message);
          // Antes esto solo iba al log del servidor y la guía no se contaba en NINGÚN
          // contador: el resumen decía "120 guías, 118 guardadas" y las dos que faltaban
          // eran invisibles. Ahora se cuentan y se listan.
          resumen.errores++;
          resumen.errores_lista.push({ numero_guia: guia.numero_guia, motivo: e.message });
          // Y se saca del detalle, para que el ledger no diga que se procesó algo que falló.
          const i = detalle.findIndex((d) => d.guia === guia);
          if (i !== -1) detalle.splice(i, 1);
        }
      }

      // Los tres totales del pie del PDF se guardan junto con la cabecera. El parser ya
      // los calculaba, pero antes solo se mostraban en el resumen de la carga y se
      // perdian: una vez cargada la factura no quedaba forma de verificar que la suma
      // de las guias diera el total. Es la diferencia entre poder auditar la percepcion
      // de Ingresos Brutos y tener que volver a abrir el PDF a mano.
      const header = await db.prepare(`
        INSERT INTO facturas_cargadas
          (courier, numero_factura, fecha_factura, cantidad_guias, guias_cruzadas, guias_no_encontradas, usuario,
           total_declarado, subtotal_factura, percepciones, tipo, iva)
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)
      `).run(
        courier, numero_factura, fecha_factura, guias.length, resumen.guardadas, resumen.no_encontradas,
        total_declarado ?? null, subtotal_factura ?? null, percepciones ?? null, tipo,
        // IVA de la factura (DHL: 21 % sobre lo gravado, ej. el seguro). Es crédito fiscal, no
        // costo de los envíos: queda en la cabecera, como la percepción.
        extraido.iva ?? null
      );

      const facturaId = header.lastInsertRowid;

      // Impuestos: recién ahora existe la cabecera para colgarle el id al envío.
      for (const envioId of enviosConImpuestos) {
        await db.prepare('UPDATE envios SET impuestos_factura_id = ? WHERE id = ?').run(facturaId, envioId);
      }

      // Detalle por guía (peso, neto, recargos desglosados y costo) para los cruces
      // de peso y de recargos facturados vs cobrados.
      // INSERT OR IGNORE + el índice único (factura_id, numero_guia): si por lo que
      // sea la misma guía apareciera dos veces en el detalle, no se duplica la fila
      // del ledger. Antes se insertaba incondicionalmente y un reintento dejaba el
      // detalle con el doble de filas que la cabecera declaraba.
      for (const d of detalle) {
        const g = d.guia;
        await db.prepare(`
          INSERT OR IGNORE INTO factura_guias
            (factura_id, envio_id, numero_guia, pais, peso_facturado, neto, total_recargos, percepcion, costo_total, cargos_json, encontrada, flete_facturado, fuel_facturado, fuel_no_cobrado)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          facturaId,
          d.envio_id,
          g.numero_guia,
          g.pais ?? null,
          g.peso ?? null,
          g.neto ?? null,
          g.total_recargos ?? null,
          g.percepcion ?? null,
          g.costo_total ?? null,
          JSON.stringify(g.cargos ?? []),
          d.encontrada,
          g.flete_neto ?? null,
          g.fuel ?? null,
          g.fuel_no_cobrado ?? null
        );
      }
    });

    // Chequeo de coherencia del propio resumen: los contadores tienen que sumar el
    // total. Si no suman, hay una guía que se perdió por un camino que no previmos, y
    // es mejor decirlo que devolver números que no cierran.
    const contadas = resumen.guardadas + resumen.omitidas_duplicado
      + resumen.no_encontradas + resumen.sin_costo + resumen.errores;
    if (contadas !== resumen.total_guias) {
      resumen.advertencia_conteo =
        `Los contadores suman ${contadas} pero la factura tenía ${resumen.total_guias} guías. `
        + 'Hay guías sin clasificar: revisar.';
    }

    if (esImpuestos && resumen.no_ddp > 0) {
      advertencias.push({
        tipo: 'envio_no_ddp',
        detalle: `${resumen.no_ddp} ${resumen.no_ddp === 1 ? 'envío recibió' : 'envíos recibieron'} factura de impuestos `
          + 'sin estar marcado como DDP: o se cargó sin la tilde, o UPS cobró algo que no correspondía. '
          + 'Revisalo en Salidas (queda marcado en rojo).',
      });
    }

    for (const d of (resumen.ddp_fijo_descontado || [])) {
      advertencias.push({
        tipo: 'ddp_fijo_ya_cobrado',
        guia: d.numero_guia,
        detalle: `${d.numero_guia} — el cargo fijo de DDP (USD ${d.fijo.toFixed(2)}) ya estaba cobrado en el precio del envío: `
          + `al cliente se le cargan solo los impuestos, USD ${d.al_cliente.toFixed(2)} (el courier facturó USD ${d.facturado.toFixed(2)}).`,
      });
    }

    res.json({
      ...resumen,
      tipo,
      courier,
      fecha_factura,
      // La pantalla de carga en lote muestra qué factura era cada PDF.
      numero_factura,
      // percepciones / iva / courier (07/10): la pantalla los muestra en el cuadre.
      reconciliacion: { total_declarado, suma_guias, diferencia, cuadra, percepciones: percepciones ?? null, iva: extraido.iva ?? null, courier },
      advertencias,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/facturas/guias
// Bandeja de problemas: los envíos facturados marcados como problema (a_revisar o
// reclamar) MÁS los pendientes con aviso (margen bajo el mínimo, anomalía de la factura o
// sin precio de venta), desde el 03/11/2026 en que la carga dejó de marcar sola. Los
// revisado_ok ya están aprobados y NO aparecen acá. Los a_revisar van primero.
// Desde el 07/09 la bandeja respeta la FECHA DE CORTE del control (Configuración): los
// envíos anteriores a esa fecha no se muestran salvo que se pida `?todo=1`. Pedido de
// Felipe: el sistema se usó a medias hasta agosto y la bandeja se llenaba de envíos viejos
// cargados sin venta (100 % de diferencia) que no son problemas reales. La respuesta pasó
// de ser la lista pelada a `{ guias, fecha_corte, anteriores, todo }` (07/09).
router.get('/guias', async (req, res, next) => {
  try {
    const db = getDb();
    const corte = await configuracionModel.obtenerFechaCorte();
    const todo = String(req.query.todo || '') === '1';
    const rows = await db.prepare(`
      SELECT
        e.id, e.numero_guia, e.pais_destino, e.fecha,
        e.total_cobrado, e.costo_facturado, e.courier_facturado,
        e.fecha_facturado, e.estado_revision, e.servicio_ups, e.revision_atrasada, e.liquidado,
        e.extras_json, e.seguro, e.derechos, e.fuel, e.peso_facturable, e.peso_facturado, e.entrega, e.remota, e.residencial, e.ddp,
        (SELECT fg.cargos_json FROM factura_guias fg WHERE fg.envio_id = e.id ORDER BY fg.id DESC LIMIT 1) AS cargos_json,
        (SELECT fg.fuel_facturado FROM factura_guias fg WHERE fg.envio_id = e.id ORDER BY fg.id DESC LIMIT 1) AS fuel_facturado,
        c.nombre AS cliente
      FROM envios e
      JOIN clientes c ON c.id = e.cliente_id
      WHERE e.costo_facturado IS NOT NULL
        AND e.estado_revision IN ('a_revisar', 'reclamar', 'pendiente')
        AND COALESCE(e.revision_atrasada, 0) < 2   -- 2 = sacada de la lista sin aprobar
        AND (? = 1 OR e.fecha >= ?)
      ORDER BY
        CASE e.estado_revision
          WHEN 'a_revisar'   THEN 0
          WHEN 'pendiente'   THEN 1
          WHEN 'reclamar'    THEN 2
          ELSE 3
        END,
        e.fecha_facturado DESC,
        e.id DESC
    `).all(todo ? 1 : 0, corte);
    const anteriores = todo ? 0 : (await db.prepare(`
      SELECT COUNT(*) AS n FROM envios e
      WHERE e.costo_facturado IS NOT NULL
        AND e.estado_revision IN ('a_revisar', 'reclamar')
        AND e.fecha < ?`).get(corte)).n;

    const cargosPorEnvio = await cargosModel.porEnvios(rows.map((r) => r.id), db);
    // Umbral de margen por courier (Configuración): una pendiente con margen bajo el mínimo
    // o con anomalías entra en la bandeja como "con aviso" (03/11/2026: ya no se marcan solas).
    const umbrales = {};
    for (const c of await db.prepare('SELECT courier, ganancia_minima_pct FROM configuracion').all()) umbrales[c.courier] = c.ganancia_minima_pct;
    const result = rows.map((r) => {
      const ganancia_usd = r.total_cobrado != null
        ? Math.round((r.total_cobrado - r.costo_facturado) * 100) / 100
        : null;
      const ganancia_pct = r.costo_facturado > 0 && ganancia_usd != null
        ? Math.round((ganancia_usd / r.costo_facturado) * 10000) / 100
        : null;
      return {
        id: r.id,
        numero_guia: r.numero_guia,
        cliente: r.cliente,
        pais_destino: r.pais_destino,
        fecha: r.fecha,
        total_cobrado: r.total_cobrado,
        costo_facturado: r.costo_facturado,
        courier_facturado: r.courier_facturado,
        fecha_facturado: r.fecha_facturado,
        ganancia_usd,
        ganancia_pct,
        estado_revision: r.estado_revision,
        // Quedó sin aprobar al cerrar un período: va en "Pendientes anteriores".
        atrasada: Number(r.revision_atrasada) === 1,
        liquidado: !!r.liquidado,
        servicio_ups: r.servicio_ups ?? null,
        // Anomalías (05/10): recargos no previstos / más caros / otro peso, contra la factura
        // más reciente cruzada a este envío.
        anomalias: detectarAnomalias({ ...r, cargos_posteriores: cargosPorEnvio.get(r.id) || [] }, { cargos_json: r.cargos_json, peso_facturado: r.peso_facturado, fuel_facturado: r.fuel_facturado }),
        margen_bajo: ganancia_pct != null && ganancia_pct < (umbrales[r.courier_facturado] ?? umbrales.UPS ?? 20),
      };
    }).filter((g) => g.estado_revision !== 'pendiente' || g.margen_bajo || g.anomalias.length || !(Number(g.total_cobrado) > 0));

    res.json({ guias: result, fecha_corte: corte, anteriores, todo });
  } catch (err) {
    next(err);
  }
});

// ── Guías facturadas sin envío ───────────────────────────────────────────────
//
// Cada fila acá es una guía que el courier COBRÓ y que no tiene envío en el sistema.
// O el envío nunca se cargó (y entonces no se le facturó a nadie: plata que se pagó y no
// se cobró), o el número de guía se tipeó mal al cargarlo.
//
// El backend ya las venía guardando (`factura_guias.encontrada = 0`), pero la única
// pantalla que las mostraba era el resumen del momento de cargar la factura: al salir
// de ahí no se volvían a ver nunca. Esto las consulta de todas las facturas cargadas.

// ── Percepción de Ingresos Brutos por factura (05/10/2026) ───────────────────
// Desde el 05/10 la percepción NO se reparte entre los envíos: es un costo de la empresa
// y vive en la cabecera de cada factura. Este listado es el "apartado" donde se la ve,
// factura por factura y por mes (base para el futuro módulo de costos de la empresa).
// GET /api/facturas/percepciones?desde=YYYY-MM-DD&hasta=YYYY-MM-DD
router.get('/percepciones', async (req, res, next) => {
  try {
    const db = getDb();
    const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.desde || '')) ? req.query.desde : null;
    const hasta = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.hasta || '')) ? req.query.hasta : null;
    const rows = await db.prepare(`
      SELECT f.id, f.numero_factura, f.fecha_factura, f.fecha_carga, f.courier, f.tipo,
             f.total_declarado, f.subtotal_factura, f.percepciones, f.iva,
             (SELECT COUNT(*) FROM factura_guias fg WHERE fg.factura_id = f.id) AS guias
      FROM facturas_cargadas f
      WHERE (COALESCE(f.percepciones, 0) <> 0 OR COALESCE(f.iva, 0) <> 0)
        AND (? IS NULL OR f.fecha_factura >= ?) AND (? IS NULL OR f.fecha_factura <= ?)
      ORDER BY f.fecha_factura DESC, f.id DESC
    `).all(desde, desde, hasta, hasta);
    const porMes = {};
    const ivaPorMes = {};
    let total = 0;
    let totalIva = 0;
    for (const r of rows) {
      const mes = String(r.fecha_factura || '').slice(0, 7) || 'sin fecha';
      porMes[mes] = Math.round(((porMes[mes] || 0) + (r.percepciones || 0)) * 100) / 100;
      ivaPorMes[mes] = Math.round(((ivaPorMes[mes] || 0) + (r.iva || 0)) * 100) / 100;
      total += r.percepciones || 0;
      totalIva += r.iva || 0;
    }
    // iva / iva_por_mes (07/10): el IVA de las facturas de DHL, también fuera de los envíos.
    res.json({ facturas: rows, por_mes: porMes, total: Math.round(total * 100) / 100, iva_por_mes: ivaPorMes, iva: Math.round(totalIva * 100) / 100 });
  } catch (err) {
    next(err);
  }
});

// GET /api/facturas/sin-envio
router.get('/sin-envio', async (req, res, next) => {
  try {
    const db = getDb();
    // Misma fecha de corte que la bandeja de revisión (07/09), acá por la fecha de la
    // FACTURA (una guía sin envío no tiene fecha de envío). Sin fecha de factura, se muestra.
    const corte = await configuracionModel.obtenerFechaCorte();
    const todo = String(req.query.todo || '') === '1';
    const rows = await db.prepare(`
      SELECT
        fg.id, fg.numero_guia, fg.pais, fg.peso_facturado, fg.costo_total, fg.percepcion,
        f.numero_factura, f.fecha_factura, f.fecha_carga, f.courier, f.tipo,
        (SELECT e.id FROM envios e WHERE e.numero_guia = UPPER(TRIM(fg.numero_guia))) AS envio_existente,
        (SELECT e.no_volo FROM envios e WHERE e.numero_guia = UPPER(TRIM(fg.numero_guia))) AS envio_no_volo
      FROM factura_guias fg
      JOIN facturas_cargadas f ON f.id = fg.factura_id
      WHERE fg.encontrada = 0
        AND (? = 1 OR f.fecha_factura IS NULL OR f.fecha_factura >= ?)
      ORDER BY f.fecha_carga DESC, fg.id DESC
    `).all(todo ? 1 : 0, corte);
    const anteriores = todo ? 0 : (await db.prepare(`
      SELECT COUNT(*) AS n FROM factura_guias fg
      JOIN facturas_cargadas f ON f.id = fg.factura_id
      WHERE fg.encontrada = 0 AND f.fecha_factura IS NOT NULL AND f.fecha_factura < ?`).get(corte)).n;

    const resultado = rows.map((r) => ({
      id: r.id,
      numero_guia: r.numero_guia,
      pais: r.pais,
      peso_facturado: r.peso_facturado,
      costo_total: r.costo_total,
      percepcion: r.percepcion,
      factura: r.numero_factura,
      fecha_factura: r.fecha_factura,
      fecha_carga: r.fecha_carga,
      courier: r.courier,
      // 'flete' o 'impuestos': una guía de impuestos DDP sin envío es otra cosa que una
      // de flete sin envío (la primera es un DDP que nadie cargó; la segunda, un envío
      // que no está en el sistema).
      tipo: r.tipo || 'flete',
      // Por qué está en esta lista (09/12/2026). No es lo mismo "esta guía no está en el
      // sistema" que "el envío está, pero de la factura no se pudo leer el importe": antes
      // las dos se mostraban igual y la oficina veía como inexistentes envíos que tenía
      // cargados. `envio_id` es el envío que hoy tiene esa guía, si lo hay.
      envio_id: r.envio_existente || null,
      motivo: r.costo_total == null ? 'importe_no_leido'
        : (!r.envio_existente ? 'sin_envio' : (r.envio_no_volo ? 'envio_no_volo' : 'sin_cruzar')),
      // Se puede tildar para "Cruzar con Salidas": tiene importe y un envío que voló.
      cruzable: r.costo_total != null && !!r.envio_existente && !r.envio_no_volo,
    }));

    // NO se sugiere "¿quisiste decir X?". Se probó y se sacó a pedido de Felipe (29/07):
    // todas las guías de Nova comparten el prefijo y solo cambian los últimos dígitos, así
    // que dos guías LEGÍTIMAS y distintas pueden diferir en un caracter. La sugerencia
    // apuntaría a un envío correcto y alguien podría "corregirlo" mal. Con marcar que la
    // guía no existe alcanza.

    res.json({
      total: resultado.length,
      costo_total: Math.round(resultado.reduce((s, g) => s + (g.costo_total || 0), 0) * 100) / 100,
      guias: resultado,
      fecha_corte: corte,
      anteriores,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/facturas/sin-envio/cruzar (03/11/2026): barre las guías facturadas sin envío
// que HOY sí tienen envío en el sistema (se cargó después, o se corrigió la guía) y les
// pasa los datos guardados de la factura. Lo mismo que hace solo al cargar un envío; el
// botón existe para los casos que quedaron de antes o si el automático falló.
// Con { ids: [...] } (09/12/2026, pedido de Felipe) cruza SOLO las filas que la persona
// tildó en la pantalla. Sin ids barre todas, como antes.
router.post('/sin-envio/cruzar', async (req, res, next) => {
  try {
    const ids = req.body && req.body.ids;
    if (ids !== undefined && ids !== null && !Array.isArray(ids)) {
      return res.status(400).json({ error: 'ids tiene que ser una lista.' });
    }
    res.json(await require('../services/cruce-facturas.service').pendientes(getDb(), Array.isArray(ids) ? ids : null));
  } catch (err) {
    next(err);
  }
});

// ── Período de revisión (03/12/2026, pedido de Felipe) ──────────────────────────────────
// "Revisar guías" juntaba lo de todas las facturas, mes tras mes, y lo que la oficina ya
// había visto en meses anteriores no salía nunca de la lista. Ahora hay dos pestañas:
//   · Revisar guías: lo del período que se está cargando. Todas las facturas que entran se
//     SUMAN acá; cargar una factura no saca ni mueve nada de otra.
//   · Pendientes anteriores: lo que quedó sin aprobar cuando la oficina cerró un período.
// La única forma de pasar algo a "anteriores" es este cierre, que hace una persona.
// POST /api/facturas/periodo/cerrar  { hasta: 'YYYY-MM-DD' }
router.post('/periodo/cerrar', async (req, res, next) => {
  try {
    const hasta = String((req.body && req.body.hasta) || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(hasta)) return res.status(400).json({ error: 'Falta la fecha: hasta qué fecha de factura se cierra el período' });
    const r = await getDb().prepare(`
      UPDATE envios SET revision_atrasada = 1
      WHERE costo_facturado IS NOT NULL
        AND estado_revision IN ('a_revisar', 'reclamar', 'pendiente')
        AND COALESCE(revision_atrasada, 0) = 0
        AND fecha_facturado <= ?`).run(hasta);
    res.json({ ok: true, hasta, pasadas: r.changes });
  } catch (err) { next(err); }
});

// Aprobar varias guías juntas (las que la oficina ya revisó en su momento y quedaron sin la
// ✓). POST /api/facturas/guias/aprobar  { ids: [..] }
router.post('/guias/aprobar', async (req, res, next) => {
  try {
    const ids = [...new Set((Array.isArray(req.body && req.body.ids) ? req.body.ids : []).map((x) => parseInt(x, 10)).filter(Number.isFinite))];
    if (!ids.length) return res.status(400).json({ error: 'No hay guías para aprobar' });
    if (ids.length > 1000) return res.status(400).json({ error: 'Demasiadas guías de una vez' });
    const db = getDb();
    let aprobadas = 0;
    await db.transaction(async () => {
      for (const id of ids) {
        const r = await db.prepare(`
          UPDATE envios SET estado_revision = 'revisado_ok', updated_at = datetime('now', 'localtime')
          WHERE id = ? AND costo_facturado IS NOT NULL AND estado_revision IN ('a_revisar', 'reclamar', 'pendiente')`).run(id);
        aprobadas += r.changes;
      }
    });
    res.json({ ok: true, aprobadas });
  } catch (err) { next(err); }
});

// Sacar de la lista SIN aprobar (03/12/2026, Felipe: "darles OK para sacarlas de encima y
// que los números queden como están"). Para lo viejo que la oficina ya vio pero nadie tildó:
// la guía deja de aparecer en Facturas y NO cambia de estado, así que su ganancia se sigue
// calculando con el costo estimado, igual que hasta ahora (aprobar la pasaría al costo de la
// factura). Si después la aprueban desde Salidas, o entra otra factura con otro costo, vuelve
// al circuito normal. POST /api/facturas/guias/archivar  { ids: [..] }
router.post('/guias/archivar', async (req, res, next) => {
  try {
    const ids = [...new Set((Array.isArray(req.body && req.body.ids) ? req.body.ids : []).map((x) => parseInt(x, 10)).filter(Number.isFinite))];
    if (!ids.length) return res.status(400).json({ error: 'No hay guías para sacar de la lista' });
    if (ids.length > 1000) return res.status(400).json({ error: 'Demasiadas guías de una vez' });
    const db = getDb();
    let sacadas = 0;
    await db.transaction(async () => {
      for (const id of ids) {
        const r = await db.prepare(`
          UPDATE envios SET revision_atrasada = 2
          WHERE id = ? AND costo_facturado IS NOT NULL AND revision_atrasada = 1
            AND estado_revision IN ('a_revisar', 'reclamar', 'pendiente')`).run(id);
        sacadas += r.changes;
      }
    });
    res.json({ ok: true, sacadas });
  } catch (err) { next(err); }
});

// PATCH /api/facturas/guias/:id/estado
// Actualiza estado_revision de un envío con costo facturado.
router.patch('/guias/:id/estado', async (req, res, next) => {
  try {
    const db = getDb();
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'ID inválido' });

    const { estado_revision } = req.body;
    if (!ESTADOS_VALIDOS.includes(estado_revision)) {
      return res.status(400).json({
        error: `estado_revision debe ser uno de: ${ESTADOS_VALIDOS.join(', ')}`,
      });
    }

    const envio = await db
      .prepare('SELECT id FROM envios WHERE id = ? AND costo_facturado IS NOT NULL')
      .get(id);
    if (!envio) return res.status(404).json({ error: 'Envío no encontrado o sin costo facturado' });

    await db.prepare(`
      UPDATE envios
      SET estado_revision = ?, updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(estado_revision, id);

    res.json({ ok: true, estado_revision });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
