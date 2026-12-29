const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3');
const config = require('../config');

let rawDb;
let dbApi;

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    rawDb.run(sql, params, function onRun(err) {
      if (err) reject(err);
      else resolve({ lastInsertRowid: this.lastID, changes: this.changes });
    });
  });
}

function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    rawDb.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    rawDb.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

function exec(sql) {
  return new Promise((resolve, reject) => {
    rawDb.exec(sql, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function prepare(sql) {
  return {
    run: (...params) => run(sql, params),
    get: (...params) => get(sql, params),
    all: (...params) => all(sql, params),
  };
}

// ── Transacciones serializadas ──────────────────────────────────────────────
// Toda la app comparte UNA sola conexión sqlite3 (`rawDb`). BEGIN/COMMIT/ROLLBACK
// son estado global de esa conexión, y los handlers son async: sin una cola, los
// statements de dos requests simultáneos se intercalan DENTRO de la misma
// transacción. Consecuencias reales observadas al reproducirlo:
//
//   · el segundo BEGIN falla con "cannot start a transaction within a transaction";
//   · el ROLLBACK del que falla aborta la transacción del que iba bien, y el
//     usuario que ya recibió 200 OK pierde lo que guardó.
//
// `txQueue` encadena las transacciones: cada llamada espera a que termine la
// anterior antes de emitir su BEGIN. La cola guarda siempre una promesa YA
// resuelta o rechazada-y-atrapada, así que un fallo no la deja envenenada para
// las siguientes.
//
// Nota: esto serializa solo las transacciones, no las lecturas sueltas. Las
// operaciones largas (importación de Excel) hacen esperar a las demás — eso es
// correcto y preferible a perder escrituras. El arreglo de fondo es una conexión
// por request; esto cierra el agujero sin reescribir la capa de acceso.
let txQueue = Promise.resolve();
// Transacción ANIDADA (29/09/2026): un db.transaction() llamado desde adentro de otro
// esperaba en la cola a que terminara el exterior, que esperaba al interior → el request
// quedaba colgado para siempre, sin error. Con AsyncLocalStorage se sabe si el código que
// llama ya está dentro de una transacción; en ese caso corre en la misma (SAVEPOINT).
const { AsyncLocalStorage } = require('async_hooks');
const txContext = new AsyncLocalStorage();
let savepointN = 0;

async function transactionAnidada(fn) {
  const sp = `sp_${++savepointN}`;
  await run(`SAVEPOINT ${sp}`);
  try {
    const value = await fn();
    await run(`RELEASE SAVEPOINT ${sp}`);
    return value;
  } catch (e) {
    try { await run(`ROLLBACK TO SAVEPOINT ${sp}`); await run(`RELEASE SAVEPOINT ${sp}`); } catch { /* la exterior hace ROLLBACK */ }
    throw e;
  }
}

function transaction(fn) {
  if (txContext.getStore()) return transactionAnidada(fn);
  const result = txQueue.then(async () => {
    await run('BEGIN TRANSACTION');
    try {
      const value = await txContext.run(true, fn);
      await run('COMMIT');
      return value;
    } catch (e) {
      // Si el ROLLBACK también falla (conexión caída, transacción ya abortada por
      // SQLite) no lo dejamos tapar el error original, que es el que explica qué pasó.
      try {
        await run('ROLLBACK');
      } catch (rollbackErr) {
        console.error('[db] ROLLBACK falló tras un error de transacción:', rollbackErr.message);
      }
      throw e;
    }
  });

  // La cola avanza pase lo que pase; el catch acá evita un unhandled rejection
  // y evita que un fallo bloquee a las transacciones siguientes. El error real
  // se propaga por `result`, que es lo que recibe quien llamó.
  txQueue = result.then(
    () => undefined,
    () => undefined
  );

  return result;
}

function buildDbApi() {
  return {
    prepare,
    transaction,
    exec,
    pragma: (value) => exec(`PRAGMA ${value}`),
  };
}

async function initDb() {
  if (rawDb) return dbApi;

  const dir = path.dirname(config.dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  rawDb = await new Promise((resolve, reject) => {
    const instance = new sqlite3.Database(config.dbPath, (err) => {
      if (err) reject(err);
      else resolve(instance);
    });
  });

  dbApi = buildDbApi();
  // Si otro proceso tiene la base tomada un instante (la copia externa, un script, el
  // sqlite3 de consola), esperar hasta 5 s en vez de fallar de una con SQLITE_BUSY: en
  // producción hubo 3 "database is locked" (14/12/2026).
  await dbApi.pragma('busy_timeout = 5000');
  await dbApi.pragma('journal_mode = WAL');
  await dbApi.pragma('foreign_keys = ON');
  await initSchema();
  return dbApi;
}

function getDb() {
  if (!dbApi) {
    throw new Error('Base de datos no inicializada. Ejecutá initDb() antes de usar getDb().');
  }
  return dbApi;
}

async function migrateClientes() {
  const existingCols = (await dbApi.prepare('PRAGMA table_info(clientes)').all()).map((c) => c.name);
  const toAdd = [
    ['nombre_nova',           'TEXT'],
    ['cuit',                  'TEXT'],
    ['direccion_recoleccion', 'TEXT'],
    ['contacto',              'TEXT'],
    ['email',                 'TEXT'],
    ['whatsapp',              'TEXT'],
    ['codigo_postal',         'TEXT'],
    ['localidad',             'TEXT'],
    ['tipo_facturacion',      "TEXT DEFAULT 'Responsable inscripto'"],
    ['tarifa_pct',            'REAL DEFAULT 0'],
    // Modo de tarifa de venta: 'porcentaje' (histórico) o 'por_kg' (precio fijo por kilo,
    // ver tarifa_kg_overrides). El DEFAULT hace que todos los clientes que ya existen
    // queden en 'porcentaje', o sea que nada cambia de precio al aplicar esta migración.
    // El CHECK de schema.sql no se puede agregar por ALTER TABLE; la validación la hace
    // el service antes de escribir.
    ['modo_tarifa',           "TEXT DEFAULT 'porcentaje'"],
    // Fuel propio del cliente en %. NULL = usa el de Configuración.
    ['fuel_pct_propio',       'REAL'],
    // Seguro propio del cliente. NULL = regla de siempre de cada courier
    // (UPS: 0 / 15 fijo / 1,5% · DHL: max(17,50 ; 1,5%)). Con valor cargado, ese cliente
    // paga max(seguro_min_propio ; valor declarado × seguro_pct_propio) en LOS DOS
    // couriers. Hay clientes con 1% negociado en vez del 1,5% (Gianastasio, Cueros).
    // El mínimo va en su propia columna porque no es el mismo para todos: se carga por
    // cliente y, vacío, no hay piso.
    ['seguro_pct_propio',     'REAL'],
    ['seguro_min_propio',     'REAL'],
    // Cobranzas (17/09/2026, de la charla con Leandro): plazo de pago acordado en días
    // (NULL = sin definir; hoy es informal) y qué cotización del Nación se toma para los
    // pagos en pesos: 'venta' (lo normal) o 'promedio' (algunos clientes).
    ['plazo_pago_dias',       'INTEGER'],
    ['tipo_cambio',           "TEXT DEFAULT 'venta'"],
    // Cuenta corriente (21/09/2026): libro al que va la liquidación confirmada
    // ('SF' sin factura en USD / 'CF' con factura en pesos) y códigos de agenda del
    // GECOM por punto de venta para la migración del histórico.
    ['libro_default',         "TEXT NOT NULL DEFAULT 'SF'"],
    ['gecom_agenda_cf',       'TEXT'],
    ['gecom_agenda_sf',       'TEXT'],
  ];
  for (const [col, def] of toAdd) {
    if (!existingCols.includes(col)) {
      await dbApi.exec(`ALTER TABLE clientes ADD COLUMN ${col} ${def}`);
    }
  }

  // Filas viejas creadas antes de la columna: SQLite les pone el DEFAULT, pero si alguna
  // quedó en NULL (por un INSERT explícito con NULL) el resolvedor la trataría como sin
  // modo. Se normaliza acá para que nunca haya un cliente sin modo de tarifa.
  await dbApi.exec(
    "UPDATE clientes SET modo_tarifa = 'porcentaje' WHERE modo_tarifa IS NULL OR modo_tarifa = ''"
  );
}

async function migratePickups() {
  const cols = (await dbApi.prepare('PRAGMA table_info(pickups)').all()).map((c) => c.name);
  const toAdd = [
    ['estado',          "TEXT DEFAULT 'pendiente'"],
    ['check_datos',     'INTEGER DEFAULT 0'],
    ['check_guia',      'INTEGER DEFAULT 0'],
    ['check_proforma',  'INTEGER DEFAULT 0'],
    ['check_despachado','INTEGER DEFAULT 0'],
    ['courier',            'TEXT'],
    ['confirmado_ricardo', 'TEXT'],
    ['confirmado_juanqui', 'TEXT'],
    ['en_deposito_at',     'TEXT'],
    ['recolector',         'TEXT'],
    ['visto_juanqui_at',   'TEXT'],
    ['tiene_cobro',        'INTEGER DEFAULT 0'],
    ['tipo_recoleccion',   "TEXT DEFAULT 'normal'"],
    ['titulo',             'TEXT'],
    ['llevar_plata',          'INTEGER DEFAULT 0'],
    ['mostrar_en_operaciones','INTEGER DEFAULT 1'],
    // 04/09: entrega de una importación (la caja ya está en el depósito y se lleva al
    // cliente). Misma cadena de chofer, último paso 'entregado'; nunca va a Operaciones.
    ['entrega_impo',          'INTEGER NOT NULL DEFAULT 0'],
    // 06/10: horario a confirmar (se carga el pickup sin hora y queda marcado hasta que el
    // cliente confirme) y segunda franja horaria (ej. 9-12 y 14-17, con corte al mediodía).
    ['horario_pendiente',     'INTEGER NOT NULL DEFAULT 0'],
    ['hora2_inicio',          'TEXT'],
    ['hora2_fin',             'TEXT'],
    // 15/10: orden a mano dentro del día (arrastrar la tarjeta). NULL = por horario.
    // Es una "posición en minutos" (ver pickups.routes.js): la tarjeta movida queda entre
    // sus vecinas y las demás siguen ordenándose solas por la hora.
    ['orden_manual',          'REAL'],
  ];
  for (const [col, def] of toAdd) {
    if (!cols.includes(col)) {
      await dbApi.exec(`ALTER TABLE pickups ADD COLUMN ${col} ${def}`);
    }
  }

  // Pickups anteriores al modelo con depósito: confirmado_juanqui implicaba "en depósito".
  // UNA sola vez: hoy "confirmado_juanqui sin en_deposito_at" es un estado vivo (en
  // camioneta), y correr esto en cada arranque lo pisaba (29/09/2026).
  await unaVez('pickups_backfill_deposito', async () => {
    // Si ya hay pickups con en_deposito_at, el modelo nuevo ya está en uso y el backfill
    // viejo ya corrió: no se toca nada (en producción corrió en cada deploy hasta hoy).
    const enUso = await dbApi.prepare('SELECT 1 FROM pickups WHERE en_deposito_at IS NOT NULL LIMIT 1').get();
    if (enUso) return;
    await dbApi.exec(`
      UPDATE pickups
      SET en_deposito_at = confirmado_juanqui, estado = 'en_deposito'
      WHERE confirmado_juanqui IS NOT NULL AND en_deposito_at IS NULL
    `);
  });
}

async function migrateEnvios() {
  const cols = (await dbApi.prepare('PRAGMA table_info(envios)').all()).map((c) => c.name);
  const toAdd = [
    ['estado_operativo', "TEXT DEFAULT 'pendiente'"],
    ['check_datos',      'INTEGER DEFAULT 0'],
    ['check_guia',       'INTEGER DEFAULT 0'],
    ['check_proforma',   'INTEGER DEFAULT 0'],
    ['check_despachado', 'INTEGER DEFAULT 0'],
    // Nota/título operativo editable por envío (consistente con cuadrantes.titulo).
    // Persiste para que los envíos arrastrados de un día a otro no pierdan la nota.
    ['titulo',           'TEXT'],
    // Columnas módulo Salidas
    ['numero_salida',    'INTEGER'],
    ['bulto',            'TEXT'],
    ['tipo_paquete',     'TEXT'],
    ['asegurado',        'INTEGER DEFAULT 0'],
    ['ddp',              'INTEGER DEFAULT 0'],
    // Protección de Documentos de DHL (USD 7,50 por envío). Servicio OPCIONAL del
    // tarifario, se pide con una tilde. DEFAULT 0 = ningún envío que ya existe cambia
    // de precio al aplicar esta migración.
    ['proteccion_doc',   'INTEGER DEFAULT 0'],
    // Entrega residencial de UPS (USD 6,00; 08/10/2026). UPS lo cobraba en el 30 % de las
    // guías y el alta no tenía forma de preverlo: saltaba siempre como anomalía de factura.
    ['residencial',      'INTEGER DEFAULT 0'],
    // De DONDE salio el fuel de este envio: 'nova' | 'dhl' | 'ups' | 'cliente' | 'manual'.
    // El porcentaje se sigue congelando en fuel_pct; esto guarda POR QUE es ese. Sin esto,
    // dentro de un mes nadie puede explicar por que un envio tiene 27% si Nova estaba en 30%.
    ['fuel_origen',      'TEXT'],
    ['remota',           'INTEGER DEFAULT 0'],
    // Zona de entrega: NULL/'' normal · 'extendida' · 'remota'. Son dos cargos distintos
    // de UPS. Los envíos viejos con remota=1 se leen como 'extendida', que es la tarifa
    // que ya se les cobró, así que ninguno cambia de precio.
    ['entrega',          'TEXT'],
    // Código postal de destino (21/09/2026): con él se consulta la tabla ups_areas y se
    // marca sola la zona de entrega (extendida / remota).
    ['cp_destino',       'TEXT'],
    // 16/10: nombre del destinatario tipeado en Cargar envío (opcional). Cuando el envío
    // viene de una guía, manda destinatarios.nombre vía destinatario_id.
    ['destinatario_nombre', 'TEXT'],
    // Descuento especial sobre el flete de venta, en % (02/10/2026). Viene de la
    // cotización guardada (o se tipea en Cargar envío) y se conserva al recotizar.
    ['descuento_venta_pct', 'REAL'],
    ['flete',            'REAL'],
    ['descuento',        'REAL'],
    ['seguro',           'REAL'],
    ['fuel',             'REAL'],
    ['fuel_pct',         'REAL'],
    ['derechos',         'REAL'],
    ['adicionales',      'REAL'],
    ['otros',            'REAL'],
    ['profit',           'REAL'],
    ['porcentaje',       'REAL'],
    // Desglose de extras por tipo (array reconciliado JSON; ver desglosarCosto)
    ['extras_json',      'TEXT'],
    // Desglose de VENTA ajustado a mano desde Salidas (02/11/2026): JSON {flete, fuel,
    // seguro, adicional} que suma total_cobrado. NULL = reparto automático (desgloseVenta).
    ['venta_json',       'TEXT'],
    ['destino_raw',      'TEXT'],
    ['direccion',        "TEXT DEFAULT 'expo'"],
    // Flag "envío número 0": 1 = envío raro que se muestra con #Sal 0, va arriba de
    // todos y no consume número correlativo. El renumerado es del frontend.
    ['num_sal_cero',     'INTEGER DEFAULT 0'],
    // Seguro DE VENTA congelado al alta, SOLO para clientes con seguro propio
    // (clientes.seguro_pct_propio): es el monto negociado que se le cobra al cliente por
    // asegurar este envío. NULL = el cliente no tenía seguro propio al cargarlo → la línea
    // "Seguro" del desglose de venta usa la columna `seguro` (escala de lista), que es lo
    // que valía siempre. Sin esta foto, el Excel de la liquidación mostraba la escala de
    // lista aunque el cliente tuviera un porcentaje negociado.
    ['seguro_venta',     'REAL'],
    // Fuel % DE VENTA congelado (04/12/2026), SOLO para clientes con fuel propio
    // (clientes.fuel_pct_propio): con qué fuel se le cobró este envío al cliente. `fuel_pct`
    // es el de la COMPRA (lo que nos cobra el courier) y antes servía para las dos cosas:
    // a un cliente "sin fuel" (0 %) había que elegir entre cobrarle fuel o anotar que el
    // courier tampoco nos lo cobraba. NULL = la venta usa el mismo fuel que la compra, que
    // es lo de todos los envíos anteriores y de todo cliente sin fuel propio.
    ['fuel_pct_venta',   'REAL'],
    // Columnas módulo Control de Facturas
    ['costo_facturado',  'REAL'],
    ['peso_facturado',   'REAL'],
    ['courier_facturado','TEXT'],
    ['fecha_facturado',  'TEXT'],
    ['estado_revision',  'TEXT'],
    // 03/12/2026: la guía quedó sin aprobar al CERRAR un período de revisión de facturas.
    // Solo lo prende "Cerrar período" (Facturas); cargar una factura nueva nunca lo prende.
    ['revision_atrasada', 'INTEGER DEFAULT 0'],
    ['servicio_ups',     'TEXT'],
    // EL PRECIO ACORDADO (caso Asaplast). Ver la tabla `cotizaciones` y el comentario
    // en schema.sql. Todas NULL en lo que ya está cargado: ningún envío existente
    // cambia de precio al aplicar esta migración.
    // NO VOLO: envio cargado con guia emitida que no salio ni va a salir por ahora.
    // Deja de contar en el dashboard, en el perfil del cliente, en el cierre de mes y no
    // se puede liquidar. Su plata y sus kilos NO se borran, y CONSERVA su numero de salida.
    ['no_volo',           'INTEGER NOT NULL DEFAULT 0'],
    ['no_volo_usuario',   'TEXT'],
    ['no_volo_en',        'TEXT'],
    // "Precio acordado" (cotización atada al envío): EN PAUSA desde el 17/09, ver
    // docs/claude/PRECIO-ACORDADO-EN-PAUSA.md. Las columnas existen pero nadie las escribe
    // ni las lee todavía; no es un bug, es una función a medio construir.
    ['cotizacion_id',     'INTEGER'],
    ['precio_acordado',   'REAL'],
    ['precio_recalculado','REAL'],
    ['decision_precio',   'TEXT'],
    ['decision_usuario',  'TEXT'],
    ['decision_en',       'TEXT'],
    // Semáforo automático (31/08): la última palabra de UPS sobre este envío.
    //   tracking_estado   'rojo' | 'amarillo' | 'verde' (lo que pintó el job)
    //   tracking_detalle  descripción humana (estado — ubicación, o el error)
    //   tracking_fecha    cuándo se consultó por última vez (hora local)
    // Todas NULL en lo ya cargado; las llena el job de tracking-auto.service.
    ['tracking_estado',   'TEXT'],
    ['tracking_detalle',  'TEXT'],
    ['tracking_fecha',    'TEXT'],
    // Tarifa DHL "MAS 50 KGS" (01/09): 1 cuando el envío se despacha por la OTRA cuenta de
    // DHL. Se congela con el costo. En 0 todo lo ya cargado, que es la verdad: hasta hoy
    // el sistema cotizaba todo por la cuenta de siempre.
    ['tarifa_50',         'INTEGER NOT NULL DEFAULT 0'],
    // GoGreen de VENTA (15/12/2026): DHL dejó de cobrarlo, sale del costo, pero al cliente
    // se le sigue cobrando hasta 50 kg. Acá queda lo que se le cobra y NO está en el costo.
    // NULL = envío cargado antes del cambio: su GoGreen sigue dentro de `adicionales`.
    ['gogreen_venta',     'REAL'],
    // Impuestos DDP (03/09/2026): cuando un envío sale DDP, UPS le factura a Nova los
    // impuestos de destino en una factura aparte, 1-2 meses después. Se cruzan por guía
    // y quedan acá, SEPARADOS del costo del flete (costo_facturado), porque se liquidan
    // al cliente en un documento propio.
    //   impuestos_facturados  USD que UPS facturó por impuestos de destino
    //   impuestos_factura_id  la factura (facturas_cargadas) de donde salió
    //   impuestos_fecha       fecha de esa factura
    ['impuestos_facturados', 'REAL'],
    ['impuestos_factura_id', 'INTEGER'],
    ['impuestos_fecha',      'TEXT'],
    // Guías y proformas automáticas, etapa 1 (08/09/2026):
    //   destinatario_id  la entrada de la libreta de destinatarios (tabla destinatarios)
    //   contenido        descripción de la mercadería (va a la guía y a la proforma)
    //   proforma_numero  el número que lleva la proforma
    //   guia_id          la guía emitida desde el módulo Guías de la que nació el envío
    //                    (tabla guias). Las precargas viven en `guias`, NO acá: un envío
    //                    existe recién cuando la oficina lo confirma a Salidas.
    ['destinatario_id',   'INTEGER'],
    ['contenido',         'TEXT'],
    ['proforma_numero',   'TEXT'],
    ['guia_id',           'INTEGER'],    //   remitente_id     perfil de remitente elegido (tabla remitentes); NULL = la ficha
    ['remitente_id',      'INTEGER'],
    // Posición a mano dentro del mes para el #Sal (20/10/2026): clave de orden, ver
    // shared/salidas/numeracion.js. NULL = orden automático por fecha e id.
    ['orden_salida',      'REAL'],
  ];
  for (const [col, def] of toAdd) {
    if (!cols.includes(col)) {
      await dbApi.exec(`ALTER TABLE envios ADD COLUMN ${col} ${def}`);
    }
  }

  // La tarifa +50 es de DHL y de nadie más. Hasta el 07/09 cambiar el courier a UPS desde
  // el modal de Salidas dejaba la marca pegada (solo la actualizaba un Recalcular, que en
  // UPS fallaba por falta de servicio): filas UPS con chip +50. Esto NO es un dato cargado
  // por la oficina, es una marca que calcula el sistema, así que se corrige acá. Idempotente:
  // corre en cada arranque y solo escribe si encuentra alguna.
  const marcadas = await dbApi.prepare(
    "SELECT COUNT(*) AS n FROM envios WHERE tarifa_50 = 1 AND courier <> 'DHL'"
  ).get();
  if (marcadas && marcadas.n > 0) {
    await dbApi.exec("UPDATE envios SET tarifa_50 = 0 WHERE tarifa_50 = 1 AND courier <> 'DHL'");
    console.log(`[db] tarifa_50: se sacó la marca +50 (que es solo de DHL) a ${marcadas.n} envío(s) UPS`);
  }
}

// Libreta de destinatarios por cliente + renglones de la proforma (guías, etapa 1 — 08/09/2026).
// Los mismos datos que la oficina tipea hoy en la página de UPS y en el Excel de la proforma,
// guardados UNA vez. El tax id va en su propio campo (en UPS lo metían en la dirección).
async function migrateGuias() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS destinatarios (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id     INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
      nombre         TEXT NOT NULL,
      contacto       TEXT,
      direccion1     TEXT,
      direccion2     TEXT,
      direccion3     TEXT,
      codigo_postal  TEXT,
      ciudad         TEXT,
      estado         TEXT,
      pais           TEXT NOT NULL,
      telefono       TEXT,
      email          TEXT,
      tax_id         TEXT,
      activo         INTEGER NOT NULL DEFAULT 1,
      ultimo_uso     TEXT,
      created_at     TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    )
  `);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_destinatarios_cliente ON destinatarios(cliente_id, activo)');
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS envio_items (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      envio_id       INTEGER NOT NULL REFERENCES envios(id) ON DELETE CASCADE,
      orden          INTEGER NOT NULL DEFAULT 1,
      cantidad       REAL NOT NULL DEFAULT 1,
      descripcion    TEXT NOT NULL,
      valor_unitario REAL NOT NULL DEFAULT 0
    )
  `);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_envio_items_envio ON envio_items(envio_id)');
  // Guías emitidas desde el sistema (etapa 2). Cada fila es UNA guía pedida a UPS: lo que
  // se mandó, lo que contestó, la etiqueta, y los datos del envío para precargarlo en
  // Cargar envío (datos_json). `estado`: emitida (precarga pendiente) → confirmada (ya es
  // un envío, envio_id) · anulada. `entorno` distingue las de prueba (wwwcie) de las reales.
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS guias (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id       INTEGER NOT NULL REFERENCES clientes(id),
      destinatario_id  INTEGER REFERENCES destinatarios(id),
      fecha            TEXT NOT NULL,
      courier          TEXT NOT NULL DEFAULT 'UPS',
      servicio         TEXT NOT NULL,
      cuenta           TEXT,
      entorno          TEXT NOT NULL DEFAULT 'test',
      numero_guia      TEXT,
      estado           TEXT NOT NULL DEFAULT 'emitida' CHECK (estado IN ('emitida', 'confirmada', 'anulada')),
      ddp              INTEGER NOT NULL DEFAULT 0,
      fob              REAL NOT NULL DEFAULT 0,
      contenido        TEXT,
      proforma_numero  TEXT,
      datos_json       TEXT NOT NULL,
      request_json     TEXT,
      response_json    TEXT,
      etiqueta_gif     TEXT,
      cargo_ups        REAL,
      envio_id         INTEGER REFERENCES envios(id),
      usuario          TEXT,
      nota             TEXT,
      created_at       TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at       TEXT,
      anulada_at       TEXT
    )
  `);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_guias_estado ON guias(estado, fecha)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_guias_numero ON guias(numero_guia)');
  // Perfiles de remitente por cliente (pedido de Felipe, 08/09): algunos clientes
  // despachan con otro nombre/CUIT/dirección según el envío. El perfil "principal" es la
  // ficha del cliente (no se duplica); los demás viven acá, completos. guias.remitente_id
  // y envios.remitente_id en NULL = la ficha del cliente.
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS remitentes (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id     INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
      nombre         TEXT NOT NULL,
      cuit           TEXT,
      direccion      TEXT,
      codigo_postal  TEXT,
      ciudad         TEXT,
      provincia      TEXT,
      telefono       TEXT,
      contacto       TEXT,
      email          TEXT,
      activo         INTEGER NOT NULL DEFAULT 1,
      ultimo_uso     TEXT,
      created_at     TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    )
  `);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_remitentes_cliente ON remitentes(cliente_id, activo)');
  // 11/09: el perfil que arranca elegido en Guías para ese cliente (uno por cliente; si no
  // hay ninguno marcado, arranca la ficha del cliente).
  const colsR = (await dbApi.prepare('PRAGMA table_info(remitentes)').all()).map((c) => c.name);
  if (!colsR.includes('predeterminado')) await dbApi.exec('ALTER TABLE remitentes ADD COLUMN predeterminado INTEGER NOT NULL DEFAULT 0');
  // Guías a medio hacer (administración, 11/09): el formulario guardado sin llamar a UPS.
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS guias_borradores (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id     INTEGER REFERENCES clientes(id),
      titulo         TEXT,
      datos_json     TEXT NOT NULL,
      usuario        TEXT,
      created_at     TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at     TEXT
    )
  `);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_guias_borradores_cliente ON guias_borradores(cliente_id)');
  const colsG = (await dbApi.prepare('PRAGMA table_info(guias)').all()).map((c) => c.name);
  if (!colsG.includes('remitente_id')) await dbApi.exec('ALTER TABLE guias ADD COLUMN remitente_id INTEGER');
  // Proforma de UPS (03/11/2026): el PDF de la factura comercial que arma UPS, cuando se pidió.
  if (!colsG.includes('proforma_pdf')) await dbApi.exec('ALTER TABLE guias ADD COLUMN proforma_pdf BLOB');
  // Remitente completo del cliente (para la guía y la proforma): teléfono y provincia. La
  // dirección (direccion_recoleccion), CP (codigo_postal), ciudad (localidad), CUIT y mail ya estaban.
  const cols = (await dbApi.prepare('PRAGMA table_info(clientes)').all()).map((c) => c.name);
  if (!cols.includes('telefono')) await dbApi.exec('ALTER TABLE clientes ADD COLUMN telefono TEXT');
  if (!cols.includes('provincia')) await dbApi.exec('ALTER TABLE clientes ADD COLUMN provincia TEXT');
  // 16/10: formato preferido de sus liquidaciones ('estandar' | 'detallado').
  if (!cols.includes('liquidacion_formato')) await dbApi.exec("ALTER TABLE clientes ADD COLUMN liquidacion_formato TEXT NOT NULL DEFAULT 'estandar'");
}

async function migrateEnvioBultos() {
  const cols = (await dbApi.prepare('PRAGMA table_info(envio_bultos)').all()).map((c) => c.name);
  const toAdd = [
    ['numero_guia', 'TEXT'],
    // Semáforo de estado de caja por bulto: 'rojo' | 'amarillo' | 'verde' | NULL.
    // NULL se interpreta como rojo (nunca escaneada) en la lectura; sin DEFAULT.
    ['estado_caja', 'TEXT'],
  ];
  for (const [col, def] of toAdd) {
    if (!cols.includes(col)) {
      await dbApi.exec(`ALTER TABLE envio_bultos ADD COLUMN ${col} ${def}`);
    }
  }
}

async function migrateCuadrantes() {
  const cols = (await dbApi.prepare('PRAGMA table_info(cuadrantes)').all()).map((c) => c.name);
  const toAdd = [
    // Vínculo opcional a un pickup standalone (mutuamente excluyente con envio_origen_id).
    // SQLite no permite agregar FK por ALTER; basta la columna INTEGER.
    ['pickup_id', 'INTEGER'],
  ];
  for (const [col, def] of toAdd) {
    if (!cols.includes(col)) {
      await dbApi.exec(`ALTER TABLE cuadrantes ADD COLUMN ${col} ${def}`);
    }
  }
}

async function migrateConfiguracion() {
  const cols = (await dbApi.prepare('PRAGMA table_info(configuracion)').all()).map((c) => c.name);
  if (!cols.includes('ganancia_minima_pct')) {
    await dbApi.exec('ALTER TABLE configuracion ADD COLUMN ganancia_minima_pct REAL DEFAULT 20');
  }
  // Tolerancias de comparación con la factura del courier (módulo Control de Facturas /
  // Salidas). Desvío máximo aceptable en %: si el courier facturó MÁS peso/costo que lo
  // nuestro y el desvío supera la tolerancia, la celda se pinta en rojo. Solo alertamos
  // cuando el desvío va en contra nuestra (facturó de más).
  if (!cols.includes('tolerancia_peso_pct')) {
    await dbApi.exec('ALTER TABLE configuracion ADD COLUMN tolerancia_peso_pct REAL DEFAULT 10');
  }
  if (!cols.includes('tolerancia_costo_pct')) {
    await dbApi.exec('ALTER TABLE configuracion ADD COLUMN tolerancia_costo_pct REAL DEFAULT 10');
  }
  // Segundo disparador del semáforo por MONTO ABSOLUTO (independiente del %): si el desvío
  // en contra nuestra supera estos umbrales en USD/kg, se pinta rojo aunque el % no llegue.
  // Alcanza con superar UNO de los dos (% o absoluto) para pintar. Atrapa el envío grande
  // donde un desvío chico en % es mucha plata.
  if (!cols.includes('tolerancia_costo_usd')) {
    await dbApi.exec('ALTER TABLE configuracion ADD COLUMN tolerancia_costo_usd REAL DEFAULT 50');
  }
  if (!cols.includes('tolerancia_peso_kg')) {
    await dbApi.exec('ALTER TABLE configuracion ADD COLUMN tolerancia_peso_kg REAL DEFAULT 5');
  }
}

// Matriz de profit por cliente. Cada fila es un override sobre el escalar
// clientes.tarifa_pct, resuelto por precedencia celda > banda > zona > tabla > cliente
// (ver services/profit.service.js). La banda se guarda como par numérico peso_min/peso_max
// (ej 5 y 10; la banda 50+ es peso_min 50, peso_max NULL). zona/peso_min NULL modelan
// los niveles menos específicos. UNIQUE por las coordenadas para poder upsertear.
async function migrateProfitOverrides() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS profit_overrides (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
      servicio   TEXT NOT NULL CHECK (servicio IN ('DHL', 'UPS_EXP', 'UPS_SAVER')),
      tipo       TEXT NOT NULL CHECK (tipo IN ('export', 'import')),
      zona       INTEGER CHECK (zona IS NULL OR (zona BETWEEN 1 AND 6)),
      peso_min   REAL,
      peso_max   REAL,
      profit_pct REAL NOT NULL,
      UNIQUE (cliente_id, servicio, tipo, zona, peso_min)
    )
  `);
  await dbApi.exec(
    'CREATE INDEX IF NOT EXISTS idx_profit_overrides_cliente ON profit_overrides(cliente_id)'
  );
}

// Tarifas de venta en USD POR KILO (clientes con modo_tarifa = 'por_kg').
// Misma forma que profit_overrides, con dos diferencias: el rango de peso lo define cada
// cliente (no hay bandas fijas) y el valor guardado es el PRECIO DE VENTA del flete, no un
// porcentaje. Ver services/profit.service.js para la precedencia y schema.sql para la
// definición canónica.
async function migrateTarifaKg() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS tarifa_kg_overrides (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
      servicio   TEXT NOT NULL CHECK (servicio IN ('DHL', 'UPS_EXP', 'UPS_SAVER')),
      tipo       TEXT NOT NULL CHECK (tipo IN ('export', 'import')),
      zona       INTEGER CHECK (zona IS NULL OR (zona BETWEEN 1 AND 6)),
      peso_min   REAL,
      peso_max   REAL,
      precio_kg  REAL NOT NULL,
      UNIQUE (cliente_id, servicio, tipo, zona, peso_min)
    )
  `);
  await dbApi.exec(
    'CREATE INDEX IF NOT EXISTS idx_tarifa_kg_cliente ON tarifa_kg_overrides(cliente_id)'
  );
  /* "Manda lo último que se cargó" (27/10/2026, pedido de Felipe): cada valor de tarifa
     guarda CUÁNDO se cargó (vigente_desde) y el motor elige el más nuevo entre los que
     aplican (% general del cliente, celda de %, precio por kilo). Las filas sin fecha son
     las cargadas antes de esta regla y se resuelven como siempre (por kilo > celda de % >
     general). Ver profit.service elegirCandidato. */
  // clientes.aumento_2027_desde (21/12/2026, pedido de Felipe): cliente al que el aumento 2027
  // (UPS y DHL) le rige recién desde esa fecha de envío; hasta entonces paga lo de antes.
  // Vacío = como todos (20/12/2026). Ver puente en services/aumento-{ups,dhl}-2027.service.js.
  for (const [tabla, col] of [['profit_overrides', 'vigente_desde'], ['tarifa_kg_overrides', 'vigente_desde'], ['clientes', 'tarifa_pct_desde'], ['clientes', 'aumento_2027_desde']]) {
    const cols = (await dbApi.prepare(`PRAGMA table_info(${tabla})`).all()).map((c) => c.name);
    if (!cols.includes(col)) await dbApi.exec(`ALTER TABLE ${tabla} ADD COLUMN ${col} TEXT`);
  }
}

// Tramos de peso PROPIOS de un cliente (12/08/2026).
//
// Toda la tarifa —la de porcentaje y la de precio por kilo— se apoya en un juego de tramos
// de peso. Por defecto son los de 5 en 5 hasta 50 y después 50+, definidos en
// services/profit.service.js. Un cliente SIN filas acá hereda ese juego.
//
// Existe porque hay tarifas negociadas que no cortan donde cortan las nuestras: la de PIO
// ALVAREZ corta en los 32 kg y la oficina confirmó que no se puede cambiar. La alternativa
// —meter el 32 como tramo global— le habría ensuciado la tabla a los otros 90 clientes.
//
// La garantía no la da esta tabla sino `validarJuegoDeTramos()`: el juego tiene que ser
// continuo desde 0, sin solapes, con el último abierto. Así ningún peso queda sin tramo y
// ningún peso cae en dos.
async function migrateClienteTramos() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS cliente_tramos (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
      peso_min   REAL NOT NULL,
      peso_max   REAL,
      UNIQUE (cliente_id, peso_min)
    )
  `);
  await dbApi.exec(
    'CREATE INDEX IF NOT EXISTS idx_cliente_tramos_cliente ON cliente_tramos(cliente_id)'
  );
}

// Detalle por guía de cada factura UPS cargada (módulo Control de Facturas).
// Idempotente para bases existentes en el VPS; ver schema.sql para la definición
// canónica y la explicación de cada columna.
async function migrateFacturaGuias() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS factura_guias (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      factura_id      INTEGER REFERENCES facturas_cargadas(id) ON DELETE CASCADE,
      envio_id        INTEGER REFERENCES envios(id) ON DELETE SET NULL,
      numero_guia     TEXT NOT NULL,
      pais            TEXT,
      peso_facturado  REAL,
      neto            REAL,
      total_recargos  REAL,
      -- Parte de la percepción de Ingresos Brutos que le tocó a esta guía. Ya está
      -- sumada dentro de costo_total; se guarda aparte para poder auditarla.
      percepcion      REAL,
      costo_total     REAL,
      cargos_json     TEXT,
      encontrada      INTEGER NOT NULL DEFAULT 0,
      created_at      TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    )
  `);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_factura_guias_factura ON factura_guias(factura_id)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_factura_guias_envio   ON factura_guias(envio_id)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_factura_guias_guia    ON factura_guias(numero_guia)');

  // La tabla se crea con CREATE TABLE IF NOT EXISTS: en una base donde YA existe
  // (producción) las columnas nuevas no aparecen solas y hay que agregarlas.
  const cols = (await dbApi.prepare('PRAGMA table_info(factura_guias)').all()).map((c) => c.name);
  if (!cols.includes('percepcion')) {
    await dbApi.exec('ALTER TABLE factura_guias ADD COLUMN percepcion REAL');
  }
  // Flete neto y fuel de la factura por guía (05/10/2026): las columnas del PDF que antes
  // se descartaban. Sirven para el cruce "fuel cargado vs fuel facturado". NULL en lo viejo.
  if (!cols.includes('flete_facturado')) await dbApi.exec('ALTER TABLE factura_guias ADD COLUMN flete_facturado REAL');
  if (!cols.includes('fuel_facturado')) await dbApi.exec('ALTER TABLE factura_guias ADD COLUMN fuel_facturado REAL');
  // Fuel que UPS no facturó en esa guía (09/12/2026): NULL en las guías que sí traen fuel.
  if (!cols.includes('fuel_no_cobrado')) await dbApi.exec('ALTER TABLE factura_guias ADD COLUMN fuel_no_cobrado REAL');

  // Totales de la cabecera de la factura. El parser ya los calcula (total declarado en
  // el pie del PDF, subtotal antes de percepciones, y la percepción que se repartió),
  // pero no se guardaban: solo se veían en el resumen de la carga y se perdían.
  //
  // Sin esto no hay forma de verificar, después, que la suma de las guías dé el total
  // de la factura — que es justo el agujero por donde se colaron los USD 91,22 de
  // percepción de Ingresos Brutos de la factura de ejemplo. El panel de salud usa
  // estas tres columnas para el chequeo "facturas que no cuadran".
  // 05/10/2026 — la percepción de Ingresos Brutos deja de repartirse entre los envíos
  // (pedido de Felipe: confundía a administración). Las facturas cargadas antes tenían la
  // parte de cada guía sumada adentro de costo_total y copiada a envios.costo_facturado.
  // Una sola vez se la saca de los dos lados; la columna `percepcion` queda como registro
  // de lo que se había repartido. El total de la percepción sigue en la cabecera
  // (facturas_cargadas.percepciones), que es donde vive desde ahora.
  await dbApi.exec(`CREATE TABLE IF NOT EXISTS migraciones_una_vez (clave TEXT PRIMARY KEY, hecho_at TEXT NOT NULL DEFAULT (datetime('now','localtime')))`);
  const hechoIibb = await dbApi.prepare("SELECT 1 FROM migraciones_una_vez WHERE clave = 'iibb_fuera_de_envios'").get();
  if (!hechoIibb) {
    const filas = await dbApi.prepare('SELECT id, envio_id, percepcion, costo_total FROM factura_guias WHERE percepcion IS NOT NULL AND percepcion <> 0 AND costo_total IS NOT NULL').all();
    for (const f of filas) {
      const nuevo = Math.round((f.costo_total - f.percepcion) * 100) / 100;
      await dbApi.prepare('UPDATE factura_guias SET costo_total = ? WHERE id = ?').run(nuevo, f.id);
      // Solo si el envío todavía tiene ESE costo (si se recargó otra factura después, no se toca).
      if (f.envio_id) {
        await dbApi.prepare(
          `UPDATE envios SET costo_facturado = ?, updated_at = datetime('now','localtime')
           WHERE id = ? AND costo_facturado IS NOT NULL AND ABS(costo_facturado - ?) < 0.011`
        ).run(nuevo, f.envio_id, f.costo_total);
      }
    }
    await dbApi.prepare("INSERT INTO migraciones_una_vez (clave) VALUES ('iibb_fuera_de_envios')").run();
    if (filas.length) console.log(`[db] IIBB fuera de los envíos: ${filas.length} guía(s) de factura corregidas`);
  }

  const colsF = (await dbApi.prepare('PRAGMA table_info(facturas_cargadas)').all()).map((c) => c.name);
  for (const [col, def] of [
    ['total_declarado', 'REAL'],
    ['subtotal_factura', 'REAL'],
    ['percepciones', 'REAL'],
    // 'flete' (la de siempre, con el costo del envío) o 'impuestos' (DDP: los impuestos
    // de destino que UPS le factura a Nova aparte, 03/09/2026). Todo lo cargado antes
    // era de flete.
    ['tipo', "TEXT NOT NULL DEFAULT 'flete'"],
    // IVA de la factura (07/10/2026, facturas DHL): crédito fiscal, fuera de los envíos.
    ['iva', 'REAL'],
  ]) {
    if (!colsF.includes(col)) {
      await dbApi.exec(`ALTER TABLE facturas_cargadas ADD COLUMN ${col} ${def}`);
    }
  }
}

// Permisos por usuario. editar_config habilita entrar y guardar en Configuración
// sin ser admin (regla admin OR editar_config); ver middleware requireConfig.
// ver_salud hace lo mismo con el panel de salud (regla admin OR ver_salud; ver
// middleware requireSalud). Se separó de ver_dashboard a propósito: el dashboard
// muestra la plata que se hizo, el panel de salud muestra lo que está roto.
// Idempotente para bases existentes en el VPS; DEFAULT 0 deja a los empleados sin
// acceso hasta que un admin se los otorgue.
async function migrateUsuarios() {
  const cols = (await dbApi.prepare('PRAGMA table_info(usuarios)').all()).map((c) => c.name);
  const toAdd = [
    ['editar_config', 'INTEGER NOT NULL DEFAULT 0'],
    ['ver_salud', 'INTEGER NOT NULL DEFAULT 0'],
    // Cierre de mes/semana: bajar el Excel de las salidas del período para archivarlo
    // fuera del sistema. Es un permiso aparte a propósito: se le da a administración,
    // que no tiene por qué ser admin ni ver el panel de salud, y lo que se lleva es la
    // planilla del período entero.
    ['cerrar_mes', 'INTEGER NOT NULL DEFAULT 0'],
    // Cobranzas: confirmar pagos informados (transferencias, etc.). Ver requireConfirmarPagos.
    ['confirmar_pagos', 'INTEGER NOT NULL DEFAULT 0'],
    // Costos de la empresa (08/10/2026): ver TODO el módulo (sueldos, alquiler, totales,
    // resultado neto) y confirmar lo que cargan los empleados. Regla admin OR ver_costos.
    // Sin el permiso se entra igual, pero solo a los gastos del día a día.
    ['ver_costos', 'INTEGER NOT NULL DEFAULT 0'],
    // App del celular (14/12/2026): qué chofer es este usuario (uno de los RECOLECTORES de
    // pickups.service: 'Juanqui', 'Felipe'...). Cuando a ese chofer le asignan, cambian o
    // sacan un pickup, le llega el aviso a los celulares de este usuario. NULL = no es chofer.
    ['chofer', 'TEXT'],
    // Recibe en el celular un aviso por cada pickup nuevo que entra (cargado por el bot o
    // por otra persona), para confirmarlo y asignar chofer. Pensado para Ricardo.
    ['aviso_pickups_nuevos', 'INTEGER NOT NULL DEFAULT 0'],
    // Resumen del día al celular (15/12/2026): a las 19:00 le llega un aviso con los
    // pickups, envíos, kilos y el valor del kilo. Pensado para Marcelo.
    ['resumen_diario', 'INTEGER NOT NULL DEFAULT 0'],
  ];
  for (const [col, def] of toAdd) {
    if (!cols.includes(col)) {
      await dbApi.exec(`ALTER TABLE usuarios ADD COLUMN ${col} ${def}`);
    }
  }
  // Cambios de datos que tienen que correr UNA vez (no en cada arranque).
  await dbApi.exec(`CREATE TABLE IF NOT EXISTS migraciones_una_vez (
    clave TEXT PRIMARY KEY, hecho_at TEXT NOT NULL DEFAULT (datetime('now','localtime')))`);
  // 24/09/2026: confirma pagos Marcelo. Una sola vez: si después se lo sacan desde
  // Usuarios, no vuelve solo al reiniciar.
  const hecho = await dbApi.prepare("SELECT 1 FROM migraciones_una_vez WHERE clave = 'confirmar_pagos_marcelo'").get();
  if (!hecho) {
    await dbApi.prepare("UPDATE usuarios SET confirmar_pagos = 1 WHERE LOWER(usuario) = 'marcelo'").run();
    await dbApi.prepare("INSERT INTO migraciones_una_vez (clave) VALUES ('confirmar_pagos_marcelo')").run();
  }
  // 08/10/2026: el módulo de costos es para Marcelo. Una sola vez, igual que arriba.
  const hechoCostos = await dbApi.prepare("SELECT 1 FROM migraciones_una_vez WHERE clave = 'ver_costos_marcelo'").get();
  if (!hechoCostos) {
    await dbApi.prepare("UPDATE usuarios SET ver_costos = 1 WHERE LOWER(usuario) = 'marcelo'").run();
    await dbApi.prepare("INSERT INTO migraciones_una_vez (clave) VALUES ('ver_costos_marcelo')").run();
  }
  // 09/10/2026: desde hoy el tilde "Asegurado" manda sobre el seguro. Los envíos viejos a los
  // que se les cobró seguro pero quedaron sin tilde (importados, bot, API) se marcan como
  // asegurados para que un Recalcular no les saque el seguro en silencio. Una sola vez.
  const hechoAseg = await dbApi.prepare("SELECT 1 FROM migraciones_una_vez WHERE clave = 'asegurado_segun_seguro'").get();
  if (!hechoAseg) {
    await dbApi.prepare('UPDATE envios SET asegurado = 1 WHERE COALESCE(asegurado, 0) = 0 AND COALESCE(seguro, 0) > 0').run();
    await dbApi.prepare("INSERT INTO migraciones_una_vez (clave) VALUES ('asegurado_segun_seguro')").run();
  }
}

// ── Costos de la empresa (08/10/2026) ─────────────────────────────────────────────────
// Registro mensual de lo que cuesta tener la empresa abierta (sueldos, alquiler, IIBB,
// insumos…), para que el Dashboard pueda mostrar "utilidad de envíos − costos". Cada costo
// se carga en la moneda en que se paga; la conversión usa el dólar del mes.
//   · costos_categorias: lista fija + las que se agregan a mano. `oficina` = la puede cargar
//     cualquier empleado (gastos del día a día); `automatica` = la llena el sistema (IIBB
//     sale de las facturas del courier) y no se edita.
//   · costos: un renglón por costo y mes. `fijo` se copia al mes siguiente como
//     "por_confirmar"; lo que carga un empleado también entra "por_confirmar" hasta que
//     alguien con ver_costos lo confirma.
//   · costos_meses: dólar del mes elegido a mano (si no, el promedio de cc_tipo_cambio).
async function migrateCostos() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS costos_categorias (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre     TEXT NOT NULL UNIQUE,
      orden      INTEGER NOT NULL DEFAULT 100,
      oficina    INTEGER NOT NULL DEFAULT 0,
      automatica TEXT,
      activa     INTEGER NOT NULL DEFAULT 1
    )`);
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS costos (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      mes           TEXT NOT NULL,
      categoria_id  INTEGER NOT NULL REFERENCES costos_categorias(id),
      detalle       TEXT NOT NULL,
      monto         REAL NOT NULL,
      moneda        TEXT NOT NULL CHECK (moneda IN ('ARS', 'USD')),
      fijo          INTEGER NOT NULL DEFAULT 0,
      estado        TEXT NOT NULL DEFAULT 'confirmado' CHECK (estado IN ('confirmado', 'por_confirmar')),
      nota          TEXT,
      origen_id     INTEGER,
      creado_por    INTEGER REFERENCES usuarios(id),
      creado_en     TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      confirmado_por INTEGER REFERENCES usuarios(id),
      confirmado_en TEXT
    )`);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_costos_mes ON costos(mes)');
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS costos_meses (
      mes        TEXT PRIMARY KEY,
      tc         REAL,
      tc_fuente  TEXT,
      actualizado_en TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    )`);
  // Categorías iniciales (Felipe, 08/10). Solo se insertan si no existen: las que la
  // oficina renombre o desactive quedan como las dejó.
  const n = await dbApi.prepare('SELECT COUNT(*) AS n FROM costos_categorias').get();
  if (!n || !n.n) {
    const iniciales = [
      ['Sueldos', 10, 0, null], ['Alquiler', 20, 0, null], ['Servicios', 30, 1, null],
      ['Impuestos y contador', 40, 0, null], ['Ingresos Brutos', 50, 0, 'iibb'],
      ['Insumos y embalaje', 60, 1, null], ['Courier no refacturable', 70, 0, null],
      ['Vehículo y combustible', 80, 1, null], ['Mensajería y viáticos', 90, 1, null], ['Otros', 100, 1, null],
    ];
    for (const [nombre, orden, oficina, automatica] of iniciales) {
      await dbApi.prepare('INSERT INTO costos_categorias (nombre, orden, oficina, automatica) VALUES (?, ?, ?, ?)').run(nombre, orden, oficina, automatica);
    }
  }
}

// Cobros en pickup (antes "cobranzas"): registro/log informativo de la plata que el
// chofer levanta en los pickups. NO se vincula con liquidaciones, saldos ni cuenta
// corriente. Renombrado el 21/09/2026 para liberar el nombre "Cobranzas" al módulo
// de cuenta corriente. Idempotente: en bases viejas renombra la tabla conservando
// los datos; en bases nuevas la crea.
async function migrateCobrosPickup() {
  const tablas = (await dbApi.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('cobranzas', 'cobros_pickup')"
  ).all()).map((t) => t.name);
  if (tablas.includes('cobranzas')) {
    if (tablas.includes('cobros_pickup')) {
      // schema.sql corre antes y puede haber creado la tabla nueva vacía.
      const n = (await dbApi.prepare('SELECT COUNT(*) AS n FROM cobros_pickup').get()).n;
      if (n === 0) await dbApi.exec('DROP TABLE cobros_pickup');
    }
    const quedan = (await dbApi.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'cobros_pickup'"
    ).all()).length;
    if (!quedan) {
      await dbApi.exec('DROP INDEX IF EXISTS idx_cobranzas_cliente');
      await dbApi.exec('DROP INDEX IF EXISTS idx_cobranzas_fecha');
      await dbApi.exec('DROP INDEX IF EXISTS idx_cobranzas_pickup');
      await dbApi.exec('ALTER TABLE cobranzas RENAME TO cobros_pickup');
      console.log('Migración: tabla cobranzas renombrada a cobros_pickup');
    }
  }
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS cobros_pickup (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id  INTEGER NOT NULL REFERENCES clientes(id),
      fecha       TEXT NOT NULL,
      monto       REAL NOT NULL,
      moneda      TEXT NOT NULL DEFAULT 'ARS' CHECK (moneda IN ('ARS','USD')),
      forma_pago  TEXT NOT NULL CHECK (forma_pago IN ('efectivo','cheque','transferencia','otro')),
      pickup_id   INTEGER REFERENCES pickups(id) ON DELETE SET NULL,
      nota        TEXT,
      usuario     TEXT,
      created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )
  `);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_cobros_pickup_cliente ON cobros_pickup(cliente_id)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_cobros_pickup_fecha   ON cobros_pickup(fecha)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_cobros_pickup_pickup  ON cobros_pickup(pickup_id)');
}

// Cuenta corriente / Cobranzas (21/09/2026). Las tablas cc_* están en schema.sql (son
// nuevas, no hace falta ALTER). Acá van las columnas que se suman a liquidaciones y el
// backfill: toda liquidación ya confirmada pasa a ser un débito LQ en el libro del
// cliente, una sola vez (índice único por liquidacion_id). Idempotente.
async function migrateLiquidacionesCC() {
  const cols = (await dbApi.prepare('PRAGMA table_info(liquidaciones)').all()).map((c) => c.name);
  const toAdd = [
    ['moneda',             "TEXT NOT NULL DEFAULT 'USD'"],
    ['numero_factura',     'TEXT'],
    ['fecha_confirmacion', 'TEXT'],
    // 16/10: formato del Excel ('estandar' | 'detallado': columna DESTINATARIO y extracargos
    // debajo de cada envío). Se elige al liquidar; el cliente tiene su preferido.
    ['formato',            "TEXT NOT NULL DEFAULT 'estandar'"],
  ];
  for (const [col, def] of toAdd) {
    if (!cols.includes(col)) await dbApi.exec(`ALTER TABLE liquidaciones ADD COLUMN ${col} ${def}`);
  }
  // Fecha de confirmación de las ya confirmadas: la mejor aproximación que hay es
  // updated_at (es lo que tocaba confirmar()).
  await dbApi.exec(`
    UPDATE liquidaciones SET fecha_confirmacion = substr(updated_at, 1, 10)
    WHERE estado = 'confirmada' AND fecha_confirmacion IS NULL
  `);
}

async function migrateCuentaCorriente() {
  // Una sola vez (29/09/2026): confirmar() registra su propio débito con razón social y TC;
  // este backfill solo cubría las liquidaciones confirmadas ANTES de la cuenta corriente.
  await unaVez('cc_backfill_liquidaciones', migrateCuentaCorrienteBackfill);
}
async function migrateCuentaCorrienteBackfill() {
  const r = await dbApi.prepare(`
    INSERT INTO cc_comprobantes (cliente_id, libro, tipo, numero, fecha, vencimiento, moneda,
                                 importe, saldo, liquidacion_id, descripcion, origen, creado_por)
    SELECT l.cliente_id,
           COALESCE(c.libro_default, 'SF'),
           'LQ',
           'LQ-' || l.id,
           COALESCE(l.fecha_confirmacion, l.fecha),
           date(COALESCE(l.fecha_confirmacion, l.fecha), '+' || COALESCE(c.plazo_pago_dias, 0) || ' days'),
           COALESCE(l.moneda, 'USD'),
           l.total,
           l.total,
           l.id,
           'Liquidación #' || l.id || ' (' || l.periodo_desde || ' a ' || l.periodo_hasta || ')',
           'sistema',
           'migracion'
    FROM liquidaciones l
    JOIN clientes c ON c.id = l.cliente_id
    WHERE l.estado = 'confirmada'
      AND NOT EXISTS (SELECT 1 FROM cc_comprobantes cc WHERE cc.liquidacion_id = l.id)
  `).run();
  if (r.changes > 0) console.log(`Migración cuenta corriente: ${r.changes} liquidaciones confirmadas cargadas como débitos`);
}

// Razones sociales (22/09/2026): columna en cc_comprobantes + una razón social principal
// por cliente a partir de su nombre y CUIT, y una por cada agenda del GECOM ya cruzada
// (gecom_agenda_cf/sf). Idempotente.
async function migrateRazonesSociales() {
  const cols = (await dbApi.prepare('PRAGMA table_info(cc_comprobantes)').all()).map((c) => c.name);
  if (!cols.includes('razon_social_id')) await dbApi.exec('ALTER TABLE cc_comprobantes ADD COLUMN razon_social_id INTEGER REFERENCES clientes_razones_sociales(id)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_cc_comprobantes_rs ON cc_comprobantes(razon_social_id)');
  const r = await dbApi.prepare(`
    INSERT INTO clientes_razones_sociales (cliente_id, razon_social, cuit, condicion_iva, principal, gecom_agenda)
    SELECT c.id, COALESCE(NULLIF(c.nombre,''), c.nombre_nova), NULLIF(c.cuit,''), c.tipo_facturacion, 1,
           COALESCE(NULLIF(c.gecom_agenda_cf,''), NULLIF(c.gecom_agenda_sf,''))
    FROM clientes c
    WHERE NOT EXISTS (SELECT 1 FROM clientes_razones_sociales r WHERE r.cliente_id = c.id)
      AND (COALESCE(NULLIF(c.gecom_agenda_cf,''), NULLIF(c.gecom_agenda_sf,'')) IS NULL
           OR NOT EXISTS (SELECT 1 FROM clientes_razones_sociales r2 WHERE r2.gecom_agenda = COALESCE(NULLIF(c.gecom_agenda_cf,''), NULLIF(c.gecom_agenda_sf,''))))
  `).run();
  if (r.changes > 0) console.log(`Migración razones sociales: ${r.changes} clientes con su razón social principal`);
  // Comprobantes sin razón social → la principal del cliente (o la de su agenda GECOM).
  const r2 = await dbApi.prepare(`
    UPDATE cc_comprobantes SET razon_social_id = COALESCE(
      (SELECT id FROM clientes_razones_sociales r WHERE r.gecom_agenda = cc_comprobantes.gecom_agenda AND r.cliente_id = cc_comprobantes.cliente_id),
      (SELECT id FROM clientes_razones_sociales r WHERE r.cliente_id = cc_comprobantes.cliente_id AND r.principal = 1),
      (SELECT MIN(id) FROM clientes_razones_sociales r WHERE r.cliente_id = cc_comprobantes.cliente_id))
    WHERE razon_social_id IS NULL
  `).run();
  if (r2.changes > 0) console.log(`Migración razones sociales: ${r2.changes} comprobantes asignados`);
}

// Áreas de entrega de UPS (21/09/2026): carga el TSV comprimido de backend/data en la
// tabla ups_areas la primera vez (o después de vaciarla para recargar un archivo nuevo).
async function migrateUpsAreas() {
  const n = (await dbApi.prepare('SELECT COUNT(*) AS n FROM ups_areas').get()).n;
  if (n > 0) return;
  const fs = require('fs');
  const path = require('path');
  const zlib = require('zlib');
  const archivo = path.join(__dirname, '../../data/ups_areas.tsv.gz');
  if (!fs.existsSync(archivo)) {
    console.warn('[ups_areas] falta backend/data/ups_areas.tsv.gz: la tabla queda vacía');
    return;
  }
  const texto = zlib.gunzipSync(fs.readFileSync(archivo)).toString('utf8');
  const lineas = texto.split('\n').filter(Boolean);
  await dbApi.transaction(async () => {
    const ins = dbApi.prepare(
      `INSERT INTO ups_areas (iso, cp_desde, cp_hasta, numerico, cp_desde_num, cp_hasta_num, ciudad, recargo_origen, recargo_destino)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const l of lineas) {
      const [iso, lo, hi, num, ciudad, ro, rd] = l.split('\t');
      const numerico = num === '1' && lo !== '' ? 1 : 0;
      await ins.run(iso, lo, hi, numerico, numerico ? Number(lo) : null, numerico ? Number(hi) : null, ciudad || '', ro || '', rd);
    }
  });
  console.log(`[ups_areas] cargadas ${lineas.length} áreas de entrega de UPS`);
}

// Asiento de los cierres: cada vez que alguien baja el Excel de un período queda la
// fila. NO guarda el archivo (eso vive en la computadora de administración): guarda que
// se hizo, quién y cuántas filas tenía. Con eso el panel de salud puede avisar el mes
// que nadie lo bajó, que es el modo en que este tipo de rutina se muere: sin ruido.
async function migrateCierres() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS cierres (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      tipo        TEXT NOT NULL CHECK (tipo IN ('mes','semana','rango')),
      desde       TEXT NOT NULL,
      hasta       TEXT NOT NULL,
      filas       INTEGER NOT NULL DEFAULT 0,
      usuario_id  INTEGER REFERENCES usuarios(id),
      usuario     TEXT,
      creado_en   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )
  `);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_cierres_desde ON cierres(desde)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_cierres_tipo  ON cierres(tipo, desde)');
}

// El FUEL NOVA: el porcentaje de combustible que pone Nova y que se le cobra al cliente,
// distinto del que nos cobra cada courier. Va en su propia tabla y NO como una fila mas de
// `configuracion` a proposito: esa tabla tiene la clave `courier` con un CHECK que solo
// acepta DHL y UPS, y en SQLite cambiar un CHECK obliga a recrear la tabla entera y copiar
// las filas. Recrear la tabla de configuracion de produccion para agregar un porcentaje es
// un riesgo que no vale la pena. Ademas Nova no tiene tolerancias ni ganancia minima, asi
// que la mitad de esa tabla quedaria vacia.
//
// Que viva aparte NO fragmenta la logica: el unico lugar que decide que fuel se aplica
// sigue siendo resolverFuel() en cotizacion.service.js.
async function migrateFuelNova() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS configuracion_nova (
      id                   INTEGER PRIMARY KEY CHECK (id = 1),
      fuel_pct             REAL NOT NULL DEFAULT 0,
      fecha_actualizacion  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )
  `);
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS configuracion_nova_historial (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      fuel_pct_anterior REAL NOT NULL,
      fuel_pct_nuevo    REAL NOT NULL,
      fecha_cambio      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )
  `);
  // Arranca en 0 y NO se inventa un valor: un fuel inventado es plata mal cobrada. Con 0
  // el sistema avisa (el panel de salud lo va a marcar) hasta que Felipe cargue el real.
  await dbApi.exec('INSERT OR IGNORE INTO configuracion_nova (id, fuel_pct) VALUES (1, 0)');

  // Fecha de corte del control (07/09/2026, pedido de Felipe): el sistema se usó a medias
  // hasta agosto y hay envíos viejos sin venta, de prueba, etc. Desde esta fecha el panel de
  // salud y las bandejas de revisión de Facturas miran en serio; lo anterior se puede ver a
  // pedido pero no se destaca. Se edita en Configuración. Vive en la fila única de
  // configuracion_nova (un parámetro general, no por courier).
  const colsNova = (await dbApi.prepare('PRAGMA table_info(configuracion_nova)').all()).map((c) => c.name);
  if (!colsNova.includes('fecha_corte_control')) {
    await dbApi.exec("ALTER TABLE configuracion_nova ADD COLUMN fecha_corte_control TEXT NOT NULL DEFAULT '2026-09-01'");
  }
  // Numeración automática de las proformas (10/09/2026, pedido de Felipe): el número lo
  // inventaba la oficina tratando de que fuera correlativo. Ahora lo pone el sistema al
  // emitir la guía si el campo quedó vacío: este es el PRÓXIMO que va a usar. Se edita en
  // Configuración (arranca en 1300, el número que dio Felipe).
  if (!colsNova.includes('proforma_proximo')) {
    await dbApi.exec('ALTER TABLE configuracion_nova ADD COLUMN proforma_proximo INTEGER NOT NULL DEFAULT 1300');
  }
  // Revisión mensual de recargos UPS/DHL (04/11/2026): fecha en que la oficina marcó "ya
  // los revisé" en el panel de Salud. El chequeo avisa en ámbar cada mes hasta que se marque.
  if (!colsNova.includes('recargos_revisados')) {
    await dbApi.exec('ALTER TABLE configuracion_nova ADD COLUMN recargos_revisados TEXT');
  }
  // Corridas automáticas del panel de Salud (04/11/2026): una por día desde el servidor; el
  // menú muestra cuántos rojos dejó la última sin volver a correr nada.
  await dbApi.exec(`CREATE TABLE IF NOT EXISTS salud_corridas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    corrida_en TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    rojo INTEGER NOT NULL DEFAULT 0,
    ambar INTEGER NOT NULL DEFAULT 0,
    error INTEGER NOT NULL DEFAULT 0,
    rojos_json TEXT
  )`);
  // Margen objetivo del dashboard (10/09/2026): la línea punteada del gráfico "Margen por
  // mes". NULL = sin línea (no se inventa un objetivo).
  if (!colsNova.includes('margen_objetivo_pct')) {
    await dbApi.exec('ALTER TABLE configuracion_nova ADD COLUMN margen_objetivo_pct REAL');
  }
  // Ganancia del cotizador de la web pública (11/12/2026). NULL = sin definir, y sin
  // definir el cotizador de la web NO cotiza: una ganancia inventada es plata mal cobrada.
  if (!colsNova.includes('web_ganancia_pct')) {
    await dbApi.exec('ALTER TABLE configuracion_nova ADD COLUMN web_ganancia_pct REAL');
  }
  // Ganancia de la web por tramos de peso (21/12/2026): más de 20 y hasta 50 kg, y más de
  // 50 kg. NULL = ese tramo usa la de hasta 20 kg (web_ganancia_pct).
  for (const col of ['web_ganancia_20_50_pct', 'web_ganancia_mas_50_pct']) {
    if (!colsNova.includes(col)) {
      await dbApi.exec(`ALTER TABLE configuracion_nova ADD COLUMN ${col} REAL`);
    }
  }
}

// Cotizador de la web pública (11/12/2026): cada consulta que entra por
// POST /api/publico/web/cotizar queda guardada acá. Sirve para tres cosas: los topes
// anti-abuso (se cuentan las filas de la última hora por visitante y las del día), saber
// qué pregunta la gente, y poder ver con qué servicio salió cada precio (eso NO viaja a
// la web: allá solo llega el precio final).
async function migrateWebCotizaciones() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS web_cotizaciones (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      creado_en          TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      ip                 TEXT,
      origen             TEXT,
      tipo               TEXT,
      pais               TEXT,
      bultos             INTEGER,
      peso_real          REAL,
      peso_facturable    REAL,
      valor              REAL,
      detalle_json       TEXT,
      resultado          TEXT NOT NULL,
      motivo             TEXT,
      precio_economico   REAL,
      precio_rapido      REAL,
      servicio_economico TEXT,
      servicio_rapido    TEXT,
      ganancia_pct       REAL,
      fuel_pct           REAL,
      navegador          TEXT
    )
  `);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_web_cotizaciones_fecha ON web_cotizaciones(creado_en)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_web_cotizaciones_ip ON web_cotizaciones(ip, creado_en)');
}

// Índices que faltaban sobre las consultas que ya están en producción. Todos son
// CREATE INDEX IF NOT EXISTS: correr esto de nuevo no hace nada y no cambia ningún
// resultado, solo el plan de ejecución. Verificado con EXPLAIN QUERY PLAN contra la
// base real: sin estos, cada consulta hace un scan completo de la tabla.
//
//   pickups(fecha)              -> pantalla de Operaciones del día y rezagados
//   liquidacion_items(envio_id) -> borrado de envío (el UNIQUE existente arranca por
//                                  liquidacion_id, así que no sirve para buscar por envío)
//   envios(estado_revision)     -> bandeja de revisión de facturas
//   envio_bultos(numero_guia)   -> búsqueda de guía por bulto en multi-bulto
//   cuadrantes(pickup_id)       -> cuadrantes de un pickup
//
// NO se agrega acá el índice único que impediría que un mismo envío entre en dos
// liquidaciones: la base de producción HOY tiene dos casos (envíos 31 y 147, cada uno
// en un borrador y en una confirmada). Crear ese índice ahora haría fallar el arranque
// del servidor. Primero hay que limpiar esos dos borradores; recién después se agrega.
async function migrateIndices() {
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_pickups_fecha            ON pickups(fecha)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_liquidacion_items_envio  ON liquidacion_items(envio_id)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_envios_estado_revision   ON envios(estado_revision)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_envio_bultos_guia        ON envio_bultos(numero_guia)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_cuadrantes_pickup        ON cuadrantes(pickup_id)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_facturas_numero        ON facturas_cargadas(numero_factura)');

  // Único: una guía no puede aparecer dos veces en el detalle de la MISMA factura.
  // Junto con el INSERT OR IGNORE de facturas.routes.js evita que un reintento deje
  // el ledger con el doble de filas que las que declara la cabecera.
  // Seguro de crear: `factura_guias` está vacía en producción (el módulo no se estrenó).
  // Si alguna vez tuviera duplicados, esta línea haría fallar el arranque — en ese caso
  // hay que limpiarlos primero.
  await dbApi.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_factura_guias_factura_guia ON factura_guias(factura_id, numero_guia)'
  );
}

// EL TARIFARIO PARA EL CLIENTE: presets del panel y registro de lo emitido.
//
// `tarifario_presets` guarda combinaciones de opciones con nombre ("Cliente nuevo -
// generico", "UPS Expedited con logo Exportalo") para aplicarlas de un clic, en vez de
// tildar quince casillas cada vez.
//
// `tarifario_emitidos` es el registro de que tarifario se le mando a que cliente: guarda
// LA GRILLA COMPLETA (datos), no solo las opciones. Es a proposito y es la mitad del
// valor: las tarifas cambian, y ante un "vos me pasaste este precio" lo que hace falta es
// reabrir EXACTAMENTE la hoja que salio, no regenerarla con los precios de hoy.
async function migrateTarifario() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS tarifario_presets (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre     TEXT NOT NULL UNIQUE,
      opciones   TEXT NOT NULL,
      creado_en  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )
  `);
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS tarifario_emitidos (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id  INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
      usuario_id  INTEGER REFERENCES usuarios(id),
      usuario     TEXT,
      formato     TEXT NOT NULL CHECK (formato IN ('pdf','excel')),
      opciones    TEXT NOT NULL,
      datos       TEXT NOT NULL,
      creado_en   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )
  `);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_tarifario_emitidos_cliente ON tarifario_emitidos(cliente_id, creado_en)');
}

/* Cotizaciones guardadas y el precio acordado.
   Ver el comentario largo en database/schema/schema.sql: nacen del caso Asaplast, donde
   el precio que el cliente aceptó y el que el sistema recalculó con las medidas reales
   dejaron de ser el mismo número. En bases que ya existen se crean vacías, así que
   ningún envío cargado cambia de precio por esta migración. */
async function migrateCotizaciones() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS cotizaciones (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      numero            INTEGER NOT NULL UNIQUE,
      cliente_id        INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
      cliente_nombre    TEXT,
      estado            TEXT NOT NULL DEFAULT 'emitida'
                          CHECK (estado IN ('emitida','aceptada','rechazada','vencida')),
      pais              TEXT NOT NULL,
      tipo_envio        TEXT NOT NULL CHECK (tipo_envio IN ('exportacion','importacion')),
      contenido         TEXT,
      zona              TEXT,
      peso_facturable   REAL NOT NULL DEFAULT 0,
      cantidad_bultos   INTEGER NOT NULL DEFAULT 1,
      valor_declarado   REAL NOT NULL DEFAULT 0,
      entrada           TEXT NOT NULL,
      opciones          TEXT NOT NULL,
      servicio_aceptado TEXT,
      total_acordado    REAL,
      vence_en          TEXT,
      usuario_id        INTEGER REFERENCES usuarios(id),
      usuario           TEXT,
      aceptada_por_id   INTEGER REFERENCES usuarios(id),
      aceptada_por      TEXT,
      aceptada_en       TEXT,
      viaja_al_cliente  INTEGER NOT NULL DEFAULT 0,
      envio_id          INTEGER REFERENCES envios(id) ON DELETE SET NULL,
      notas             TEXT,
      creado_en         TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      actualizado_en    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )
  `);
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS cotizacion_historial (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      cotizacion_id  INTEGER NOT NULL REFERENCES cotizaciones(id) ON DELETE CASCADE,
      accion         TEXT NOT NULL,
      antes          TEXT,
      despues        TEXT,
      usuario_id     INTEGER REFERENCES usuarios(id),
      usuario        TEXT,
      creado_en      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )
  `);
  /* viaja_al_cliente: ¿la cotización queda en el historial del cliente? Arranca apagada
     porque el cotizador se usa mucho para tantear. Pero las que YA estaban guardadas se
     marcan en 1: se guardaron a propósito, en un módulo que todavía no tenía la tilde, y
     dejarlas afuera del historial sería esconder trabajo que la oficina ya hizo. El UPDATE
     va adentro del `if`, así que corre UNA sola vez: el día que se agrega la columna. */
  const colsCtz = (await dbApi.prepare('PRAGMA table_info(cotizaciones)').all()).map((c) => c.name);
  if (!colsCtz.includes('viaja_al_cliente')) {
    await dbApi.exec('ALTER TABLE cotizaciones ADD COLUMN viaja_al_cliente INTEGER NOT NULL DEFAULT 0');
    await dbApi.exec('UPDATE cotizaciones SET viaja_al_cliente = 1');
  }

  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_cotizaciones_cliente ON cotizaciones(cliente_id, estado, creado_en)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_cotizaciones_estado  ON cotizaciones(estado, vence_en)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_cotizaciones_envio   ON cotizaciones(envio_id)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_cotizacion_historial ON cotizacion_historial(cotizacion_id, creado_en)');
}

/* Links de cotización para clientes (punto A del doc de ideas). Primera puerta sin
   contraseña del sistema: el detalle de las reglas de seguridad está en schema.sql.
   Tabla nueva, vacía al migrar: no toca nada existente. */
/* El asistente de la oficina (14/09/2026): las conversaciones y sus mensajes, en el formato
   de bloques de la API (texto / tool_use / tool_result), para retomarlas y para que
   Telegram, cuando llegue, use el mismo historial. `accion_pendiente` es la carga que el
   asistente propuso y todavía nadie confirmó (hoy: un pickup). */
async function migrateBot() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS bot_conversaciones (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id       INTEGER REFERENCES usuarios(id),
      usuario          TEXT,
      canal            TEXT NOT NULL DEFAULT 'panel',
      titulo           TEXT,
      accion_pendiente TEXT,
      creado_en        TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      actualizado_en   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )
  `);
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS bot_mensajes (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      conversacion_id  INTEGER NOT NULL REFERENCES bot_conversaciones(id) ON DELETE CASCADE,
      rol              TEXT NOT NULL,
      contenido        TEXT NOT NULL,
      creado_en        TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    )
  `);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_bot_mensajes_conv ON bot_mensajes(conversacion_id, id)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_bot_conversaciones_usuario ON bot_conversaciones(usuario_id, actualizado_en)');
}

/* Los teléfonos vinculados al asistente (15/09/2026). Un vínculo ata un identificador de
   un canal (chat de Telegram, teléfono de WhatsApp) a un usuario del sistema, y sin vínculo
   activo el asistente NO contesta. `audiencia` y `cliente_id` están de entrada pensando en
   el paso siguiente que quiere Felipe: que un día un CLIENTE pueda escribirle al bot por
   WhatsApp para ver su estado de cuenta y pagar. Hoy solo se usa 'interno'. */
async function migrateBotCanales() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS bot_vinculos (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      canal            TEXT NOT NULL,
      identificador    TEXT,
      usuario_id       INTEGER REFERENCES usuarios(id),
      usuario          TEXT,
      audiencia        TEXT NOT NULL DEFAULT 'interno',
      cliente_id       INTEGER REFERENCES clientes(id),
      etiqueta         TEXT,
      codigo           TEXT,
      codigo_vence_en  TEXT,
      estado           TEXT NOT NULL DEFAULT 'pendiente',
      creado_en        TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      vinculado_en     TEXT,
      ultimo_uso_en    TEXT,
      baja_en          TEXT
    )
  `);
  /* Un mismo teléfono no puede estar vinculado a dos usuarios A LA VEZ. El índice es
     parcial (solo sobre los activos) para que las bajas y los códigos sin usar no
     estorben. */
  await dbApi.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_vinculos_activo ON bot_vinculos(canal, identificador) WHERE estado = 'activo'");
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_bot_vinculos_usuario ON bot_vinculos(usuario_id, estado)');
  await dbApi.exec("CREATE INDEX IF NOT EXISTS idx_bot_vinculos_codigo ON bot_vinculos(codigo) WHERE estado = 'pendiente'");
}

/* Consultas de la publicidad (14/10/2026): una fila por teléfono que escribe por el
   WhatsApp de la pauta. El hilo vive en bot_conversaciones (usuario_id NULL: no es nadie
   del sistema). `estado`: bot (lo atiende el asistente) · derivada (vale: la mira Felipe)
   · atendida (alguien de la oficina ya contestó) · cerrada. Las reglas del filtro son texto
   editable desde la pantalla. Ver services/consultas.service.js. */
async function migrateConsultas() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS consultas (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      canal              TEXT NOT NULL,
      telefono           TEXT NOT NULL,
      nombre             TEXT,
      estado             TEXT NOT NULL DEFAULT 'bot',
      datos              TEXT NOT NULL DEFAULT '{}',
      resumen            TEXT,
      motivo             TEXT,
      conversacion_id    INTEGER REFERENCES bot_conversaciones(id),
      no_leidos          INTEGER NOT NULL DEFAULT 0,
      atendida_por       TEXT,
      creado_en          TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      actualizado_en     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      ultimo_mensaje_en  TEXT,
      derivada_en        TEXT,
      cerrada_en         TEXT
    )
  `);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_consultas_tel ON consultas(canal, telefono, id)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_consultas_estado ON consultas(estado, actualizado_en)');
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS consultas_reglas (
      id             INTEGER PRIMARY KEY CHECK (id = 1),
      texto          TEXT NOT NULL,
      actualizado_en TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      usuario        TEXT
    )
  `);
}

async function migrateCotizadorLinks() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS cotizador_links (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      codigo          TEXT NOT NULL UNIQUE,
      cliente_id      INTEGER REFERENCES clientes(id) ON DELETE CASCADE,
      nombre          TEXT,
      couriers        TEXT NOT NULL DEFAULT 'ambos',
      nombrar         INTEGER NOT NULL DEFAULT 1,
      profit_pct      REAL,
      vence_en        TEXT NOT NULL,
      activo          INTEGER NOT NULL DEFAULT 1,
      consultas       INTEGER NOT NULL DEFAULT 0,
      consultas_hoy   INTEGER NOT NULL DEFAULT 0,
      dia_consultas   TEXT,
      usuario_id      INTEGER REFERENCES usuarios(id),
      usuario         TEXT,
      creado_en       TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      baja_en         TEXT
    )
  `);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_cotizador_links_cliente ON cotizador_links(cliente_id, activo)');
  // Resguardo para una base que haya creado la tabla antes de que existiera `nombrar`.
  const colsLinks = (await dbApi.prepare('PRAGMA table_info(cotizador_links)').all()).map((c) => c.name);
  if (!colsLinks.includes('nombrar')) {
    await dbApi.exec('ALTER TABLE cotizador_links ADD COLUMN nombrar INTEGER NOT NULL DEFAULT 1');
  }
  // Sentido del link (30/09/2026): 'ambos' | 'export' | 'import'. Un cliente de importación
  // no tiene por qué ver los precios de exportación.
  if (!colsLinks.includes('sentido')) {
    await dbApi.exec("ALTER TABLE cotizador_links ADD COLUMN sentido TEXT NOT NULL DEFAULT 'ambos'");
  }
}

// Comisiones (24/09/2026): las tablas las crea schema.sql; acá solo se siembran los
// vendedores iniciales si la tabla está vacía. Idempotente.
// Pagos que entran solos (24/09/2026): Mercado Pago por API; después Galicia (API o extracto).
// pagos_entrantes = cada movimiento de plata que vio el sistema, con su id del banco/MP
// para no duplicar. Circuito (Felipe, 24/09): el sistema lo avisa y SUGIERE a qué
// liquidación va → la oficina lo revisa y lo pasa → Marcelo lo aprueba. Nunca se aplica solo.
// cliente_cuentas = "este CUIT paga por este cliente": se aprende la primera vez que la
// oficina asigna un pago, y desde ahí el cliente se reconoce solo.
async function migratePagosEntrantes() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS pagos_entrantes (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      fuente             TEXT NOT NULL CHECK (fuente IN ('mercadopago','galicia','extracto')),
      id_externo         TEXT NOT NULL,
      fecha              TEXT NOT NULL,
      importe            REAL NOT NULL,
      moneda             TEXT NOT NULL DEFAULT 'ARS' CHECK (moneda IN ('ARS','USD')),
      cuit_emisor        TEXT,
      nombre_emisor      TEXT,
      email_emisor       TEXT,
      referencia         TEXT,
      medio_detalle      TEXT,
      crudo              TEXT,
      estado             TEXT NOT NULL DEFAULT 'nuevo' CHECK (estado IN ('nuevo','revisado','descartado')),
      cliente_id         INTEGER REFERENCES clientes(id),
      recibo_id          INTEGER REFERENCES cc_recibos(id),
      descartado_por     TEXT,
      descartado_motivo  TEXT,
      descartado_at      TEXT,
      creado_at          TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE (fuente, id_externo)
    );
    CREATE INDEX IF NOT EXISTS idx_pagos_entrantes_estado ON pagos_entrantes(estado, fecha);
    CREATE TABLE IF NOT EXISTS cliente_cuentas (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id     INTEGER NOT NULL REFERENCES clientes(id),
      cuit           TEXT NOT NULL UNIQUE,
      nombre         TEXT,
      origen         TEXT,
      vinculada_por  TEXT,
      creado_at      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS integraciones_estado (
      clave          TEXT PRIMARY KEY,
      valor          TEXT,
      actualizado_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `);
}

// Limpieza antes del cierre de mes (28/09/2026), una sola vez:
//   1. Las fechas de factura estaban guardadas como 'DD/MM/AAAA' (así vienen del PDF): la
//      fecha de corte del control las comparaba como texto y daba TODO como posterior al
//      corte (35 guías sin envío y 25 facturas de julio/agosto en rojo). Pasan a ISO, y
//      también las columnas que las copiaron (impuestos_fecha, envio_cargos.fecha).
//   2. Filas huérfanas de envio_bultos (apuntan a envíos que ya no existen): se borran.
async function migrateLimpiezaCierre() {
  await dbApi.exec(`CREATE TABLE IF NOT EXISTS migraciones_una_vez (clave TEXT PRIMARY KEY, hecho_at TEXT NOT NULL DEFAULT (datetime('now','localtime')))`);
  const hecho = await dbApi.prepare("SELECT 1 FROM migraciones_una_vez WHERE clave = 'limpieza_cierre_2809'").get();
  if (hecho) return;
  const ISO = (col) => `substr(${col},7,4) || '-' || substr(${col},4,2) || '-' || substr(${col},1,2)`;
  const arreglos = [
    ['facturas_cargadas', 'fecha_factura'],
    ['envios', 'impuestos_fecha'],
    ['envio_cargos', 'fecha'],
  ];
  for (const [tabla, col] of arreglos) {
    const r = await dbApi.prepare(`UPDATE ${tabla} SET ${col} = ${ISO(col)} WHERE ${col} LIKE '__/__/____'`).run();
    if (r.changes) console.log(`[migración] ${tabla}.${col}: ${r.changes} fecha(s) pasadas de DD/MM/AAAA a ISO`);
  }
  const h = await dbApi.prepare('DELETE FROM envio_bultos WHERE envio_id NOT IN (SELECT id FROM envios)').run();
  if (h.changes) console.log(`[migración] envio_bultos: ${h.changes} fila(s) huérfanas borradas`);
  await dbApi.prepare("INSERT INTO migraciones_una_vez (clave) VALUES ('limpieza_cierre_2809')").run();
}

async function migrateComisiones() {
  const cols = (await dbApi.prepare('PRAGMA table_info(vendedores)').all()).map((c) => c.name);
  if (!cols.includes('piso_mensual')) await dbApi.exec('ALTER TABLE vendedores ADD COLUMN piso_mensual REAL');
  if (!cols.includes('piso_moneda')) await dbApi.exec("ALTER TABLE vendedores ADD COLUMN piso_moneda TEXT NOT NULL DEFAULT 'ARS'");
  const n = (await dbApi.prepare('SELECT COUNT(*) AS n FROM vendedores').get()).n;
  if (n > 0) return;
  for (const [nombre, casa] of [['Felipe', 0], ['Victoria', 0], ['Ricardo', 0], ['Nova Express', 1]]) {
    await dbApi.prepare('INSERT INTO vendedores (nombre, es_casa, comision_pct) VALUES (?, ?, 0)').run(nombre, casa);
  }
  console.log('Comisiones: vendedores iniciales creados (Felipe, Victoria, Ricardo, Nova Express)');
}

// Cambios de DATOS que tienen que correr UNA sola vez, no en cada arranque (29/09/2026).
// Un backfill que corre siempre parece inofensivo hasta el día en que la condición vuelve a
// darse con datos vivos: migratePickups marcaba "en depósito" en cada reinicio lo que el
// chofer tenía arriba de la camioneta. La tabla migraciones_una_vez es la memoria.
async function unaVez(clave, fn) {
  await dbApi.exec(`CREATE TABLE IF NOT EXISTS migraciones_una_vez (
    clave TEXT PRIMARY KEY, hecho_at TEXT NOT NULL DEFAULT (datetime('now','localtime')))`);
  const hecho = await dbApi.prepare('SELECT 1 FROM migraciones_una_vez WHERE clave = ?').get(clave);
  if (hecho) return false;
  await fn();
  await dbApi.prepare('INSERT INTO migraciones_una_vez (clave) VALUES (?)').run(clave);
  return true;
}

async function initSchema() {
  const schema = fs.readFileSync(config.schemaPath, 'utf8');
  await dbApi.exec(schema);
  await migrateClientes();
  await migratePickups();
  await migrateEnvios();
  await migrateGuias();
  await migrateEnvioBultos();
  await migrateCuadrantes();
  await migrateConfiguracion();
  await migrateUsuarios();
  // Avisos al celular (14/12/2026): cada celular o navegador donde un usuario activó los
  // avisos. endpoint/p256dh/auth son los datos que da el navegador (Web Push); se borran
  // solos cuando el servicio de avisos contesta que ya no existen (404/410).
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS push_suscripciones (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      endpoint    TEXT NOT NULL UNIQUE,
      p256dh      TEXT NOT NULL,
      auth        TEXT NOT NULL,
      dispositivo TEXT,
      creado_en   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      ultimo_ok   TEXT
    )`);
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_push_suscripciones_usuario ON push_suscripciones(usuario_id)');
  // Resumen del día (15/12/2026): un renglón por día enviado, para no repetirlo.
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS resumen_diario_envios (
      fecha      TEXT PRIMARY KEY,
      enviado_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      enviados   INTEGER,
      cuerpo     TEXT
    )`);
  await unaVez('resumen_diario_marcelo', async () => {
    await dbApi.prepare("UPDATE usuarios SET resumen_diario = 1 WHERE LOWER(usuario) = 'marcelo'").run();
  });
  // Una sola vez: el usuario que se llama como un chofer (juanqui, marcelo...) queda como
  // ese chofer, y ricardo recibe los pickups nuevos. Después se cambia desde Usuarios.
  await unaVez('app_celular_choferes', async () => {
    for (const nombre of ['Juanqui', 'Felipe', 'Ricardo', 'Marcelo']) {
      await dbApi.prepare('UPDATE usuarios SET chofer = ? WHERE chofer IS NULL AND LOWER(usuario) = LOWER(?)').run(nombre, nombre);
    }
    await dbApi.prepare("UPDATE usuarios SET aviso_pickups_nuevos = 1 WHERE LOWER(usuario) = 'ricardo'").run();
  });
  await migrateProfitOverrides();
  await migrateTarifaKg();
  await migrateClienteTramos();
  await migrateFacturaGuias();
  await migrateCobrosPickup();
  await migrateLiquidacionesCC();
  await migrateCuentaCorriente();
  await migrateRazonesSociales();
  await migrateComisiones();
  await migratePagosEntrantes();
  // Cargos posteriores (extracargos desde Salidas + impuestos DDP) — 25/09/2026.
  await require('../models/envio-cargos.model').migrar(dbApi);
  // Otros conceptos de la liquidación (tabla liquidacion_conceptos) — 28/10/2026. Antes
  // migrarColumnas solo corría al crear una liquidación; la tabla se necesita al LEER.
  await require('../models/liquidacion.model').migrarColumnas();
  // Zona mostrada = zona del servicio usado (13/11/2026): corrige las etiquetas viejas o
  // vacías que quedaron (18 en producción). Solo la etiqueta; idempotente.
  try {
    const cambios = await require('../utils/zona-envio').sincronizarTodas(dbApi);
    if (cambios.length) console.log(`Migración: zona de ${cambios.length} envío(s) puesta al día → ${cambios.map((c) => `#${c.id} ${c.antes ?? '—'}→${c.ahora}`).join(', ')}`);
  } catch (e) { console.error('Migración de zonas: ', e.message); }
  await migrateLimpiezaCierre();
  await migrateUpsAreas();
  await migrateCierres();
  await migrateFuelNova();
  await migrateTarifario();
  await migrateCotizaciones();
  await migrateCotizadorLinks();
  await migrateWebCotizaciones();
  await migrateBot();
  await migrateBotCanales();
  await migrateConsultas();
  await migrateCostos();
  await migrateHistorico();
  await migrateTarifaAumentos();
  await migratePdvPedidos();
  await migrateIndices();
  await seedIfEmpty();
}

// Pedidos de puntos de venta (01/12/2026): lo que carga el local después de cotizar —quién
// manda, quién recibe y qué hay adentro— para que la oficina arme la guía y la proforma.
// Los bloques de datos van en JSON porque se guardan y se muestran enteros; la cotización
// queda como foto de lo que vio el vendedor (precio, ganancia y renglones).
async function migratePdvPedidos() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS pdv_pedidos (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      estado        TEXT NOT NULL DEFAULT 'enviado',
      usuario_id    INTEGER REFERENCES usuarios(id),
      usuario       TEXT,
      pais          TEXT NOT NULL,
      total         REAL NOT NULL DEFAULT 0,
      ganancia      REAL NOT NULL DEFAULT 0,
      cotizacion    TEXT NOT NULL,
      remitente     TEXT NOT NULL,
      destinatario  TEXT NOT NULL,
      items         TEXT NOT NULL,
      motivo        TEXT,
      nota          TEXT,
      creado_en     TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_pdv_pedidos_creado ON pdv_pedidos(creado_en);
  `);
  // Los locales (29/12/2026). Un usuario con punto_id es de un punto de venta: gente de
  // afuera, que entra SOLO a la pantalla de puntos de venta (ver middleware/auth.js) y ve
  // solo los pedidos de su local. No se agregó un rol nuevo porque la tabla usuarios de
  // producción tiene un CHECK(rol IN ('admin','empleado')) y cambiarlo obliga a rehacerla.
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS pdv_puntos (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre     TEXT NOT NULL UNIQUE COLLATE NOCASE,
      activo     INTEGER NOT NULL DEFAULT 1,
      creado_en  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `);
  const colsU = (await dbApi.prepare('PRAGMA table_info(usuarios)').all()).map((c) => c.name);
  if (!colsU.includes('punto_id')) await dbApi.exec('ALTER TABLE usuarios ADD COLUMN punto_id INTEGER REFERENCES pdv_puntos(id)');
  const colsP = (await dbApi.prepare('PRAGMA table_info(pdv_pedidos)').all()).map((c) => c.name);
  if (!colsP.includes('punto_id')) await dbApi.exec('ALTER TABLE pdv_pedidos ADD COLUMN punto_id INTEGER REFERENCES pdv_puntos(id)');
  await dbApi.exec('CREATE INDEX IF NOT EXISTS idx_pdv_pedidos_punto ON pdv_pedidos(punto_id, id)');
}

// Aumentos de tarifa por cliente (20/10/2026): cada vez que se aplica un % a todo lo que
// define el precio del cliente (general + matrices + precio por kilo) queda la foto de antes
// y después, para auditar y para deshacer. Ver services/aumento-tarifa.service.js.
async function migrateTarifaAumentos() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS tarifa_aumentos (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id    INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
      pct           REAL NOT NULL,
      cambios       INTEGER NOT NULL DEFAULT 0,
      usuario_id    INTEGER REFERENCES usuarios(id),
      usuario       TEXT,
      detalle       TEXT NOT NULL,
      creado_en     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      revertido_en  TEXT,
      revertido_por TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_tarifa_aumentos_cliente ON tarifa_aumentos(cliente_id, id);
  `);
  // 03/12/2026: deshacer puede ser parcial; la nota dice qué quedó sin tocar.
  const cols = (await dbApi.prepare('PRAGMA table_info(tarifa_aumentos)').all()).map((c) => c.name);
  if (!cols.includes('revertido_nota')) await dbApi.exec('ALTER TABLE tarifa_aumentos ADD COLUMN revertido_nota TEXT');
}

// Envíos HISTÓRICOS (16/10/2026): lo que está en las planillas SALIDAS de antes del sistema
// (dic-2023 en adelante), cargado con scripts/importar-historico.js para que el Dashboard
// muestre más de tres meses. Es una tabla APARTE a propósito: Salidas, Cobranzas,
// Liquidaciones, Facturas y Operaciones no la ven ni la tocan (ya están liquidados y
// cobrados en el mundo viejo). Solo la lee analitica.service.js, que los suma como si
// fueran envíos (misma venta, compra estimada y profit que un envío sin factura cruzada).
// Un envío de la planilla cuya guía ya está en `envios` no se importa: manda el sistema.
async function migrateHistorico() {
  await dbApi.exec(`
    CREATE TABLE IF NOT EXISTS envios_historicos (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id       INTEGER NOT NULL REFERENCES clientes(id),
      fecha            TEXT NOT NULL,
      courier          TEXT NOT NULL,
      tipo_envio       TEXT NOT NULL DEFAULT 'exportacion',
      numero_guia      TEXT,
      pais_destino     TEXT,
      tipo_cobro       TEXT,
      cantidad_bultos  INTEGER NOT NULL DEFAULT 1,
      peso_real        REAL,
      peso_volumetrico REAL,
      peso_facturable  REAL,
      total_cobrado    REAL NOT NULL DEFAULT 0,
      flete            REAL, descuento REAL, seguro REAL, fuel REAL, derechos REAL, adicionales REAL, otros REAL,
      cargos_post      REAL NOT NULL DEFAULT 0,
      cliente_excel    TEXT,
      hoja             TEXT,
      importado_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE (numero_guia, fecha)
    );
    CREATE INDEX IF NOT EXISTS idx_hist_fecha ON envios_historicos(fecha);
    CREATE INDEX IF NOT EXISTS idx_hist_cliente ON envios_historicos(cliente_id);
  `);
}

async function seedIfEmpty() {
  const row = await dbApi.prepare('SELECT COUNT(*) AS n FROM clientes').get();
  if (row.n === 0) {
    await dbApi
      .prepare(`INSERT INTO clientes (nombre, tipo_cobro) VALUES ('Cliente Demo', 'D')`)
      .run();
  }
}

function closeDb() {
  return new Promise((resolve, reject) => {
    if (!rawDb) {
      resolve();
      return;
    }
    rawDb.close((err) => {
      if (err) reject(err);
      else {
        rawDb = null;
        dbApi = null;
        resolve();
      }
    });
  });
}

module.exports = { initDb, getDb, closeDb };
