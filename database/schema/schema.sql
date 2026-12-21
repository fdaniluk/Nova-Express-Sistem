-- Nova Express — Esquema completo (SQLite)
-- Este archivo refleja el estado real de la base de datos incluyendo
-- todas las columnas que antes se agregaban vía migraciones en db/index.js.

PRAGMA foreign_keys = ON;

-- Clientes
CREATE TABLE IF NOT EXISTS clientes (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre               TEXT NOT NULL UNIQUE,
  nombre_nova          TEXT,
  tipo_cobro           TEXT NOT NULL CHECK (tipo_cobro IN ('D', 'S', 'Q', 'CC')),
  tarifa_especial      TEXT,
  activo               INTEGER NOT NULL DEFAULT 1,
  created_at           TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at           TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  cuit                 TEXT,
  direccion_recoleccion TEXT,
  contacto             TEXT,
  email                TEXT,
  whatsapp             TEXT,
  codigo_postal        TEXT,
  localidad            TEXT,
  tipo_facturacion     TEXT DEFAULT 'Responsable inscripto',
  tarifa_pct           REAL DEFAULT 0,
  -- Cómo se arma el PRECIO DE VENTA del flete de este cliente:
  --   'porcentaje' → flete de tabla + % de ganancia (matriz profit_overrides). Es el modo
  --                  histórico y el que tienen todos los clientes salvo que se cambie.
  --   'por_kg'     → precio fijo en USD por kilo según zona y rango de peso
  --                  (tabla tarifa_kg_overrides). El precio por kilo REEMPLAZA el flete;
  --                  fuel, seguro y recargos del courier se suman igual.
  modo_tarifa          TEXT DEFAULT 'porcentaje' CHECK (modo_tarifa IN ('porcentaje', 'por_kg')),
  -- Fuel propio del cliente, en %. NULL = usa el de Configuración (lo normal).
  -- Solo cambia la cotización; el envío igual congela en fuel_pct el % que se le aplicó.
  fuel_pct_propio      REAL,
  -- Remitente completo para la guía y la proforma (guías, 08/09/2026). Dirección, CP,
  -- ciudad, CUIT y mail ya estaban en el cliente.
  telefono             TEXT,
  provincia            TEXT,
  -- Seguro propio del cliente. NULL en las dos = regla de siempre de cada courier
  -- (UPS: 0 si el valor < 100, USD 15 fijo hasta 1.000, 1,5% arriba ·
  --  DHL: el mayor entre USD 17,50 y el 1,5%).
  -- Con seguro_pct_propio cargado, ese cliente paga en LOS DOS couriers:
  --     valor declarado = 0            → 0
  --     si no                          → max(seguro_min_propio ; valor × seguro_pct_propio)
  -- seguro_min_propio vacío = sin piso. Existe porque el mínimo negociado no es igual
  -- para todos los clientes.
  seguro_pct_propio    REAL,
  seguro_min_propio    REAL,
  -- Cobranzas (17/09/2026): plazo de pago acordado en días (NULL = sin definir) y qué
  -- cotización del Banco Nación se toma para los pagos en pesos ('venta' o 'promedio').
  plazo_pago_dias      INTEGER,
  tipo_cambio          TEXT DEFAULT 'venta',
  -- Cuenta corriente (21/09/2026): a qué libro va la liquidación confirmada.
  -- 'SF' = sin factura (USD), 'CF' = con factura (pesos). Los dos libros existen igual.
  libro_default        TEXT NOT NULL DEFAULT 'SF',
  -- Código de agenda del GECOM en cada punto de venta (0003 = CF, 1900 = SF), para
  -- cruzar la migración del histórico.
  gecom_agenda_cf      TEXT,
  gecom_agenda_sf      TEXT,
  -- Agregadas a schema.sql el 14/12/2026 (ya estaban en la base por migración):
  liquidacion_formato TEXT NOT NULL DEFAULT 'estandar',
  tarifa_pct_desde TEXT,
  -- Aumento 2027 (UPS y DHL) recién desde esta fecha de envío para este cliente (21/12/2026).
  aumento_2027_desde TEXT
);

-- Configuración por courier (fuel y umbrales de negocio)
CREATE TABLE IF NOT EXISTS configuracion (
  courier              TEXT PRIMARY KEY CHECK (courier IN ('DHL', 'UPS')),
  fuel_pct             REAL NOT NULL,
  fecha_actualizacion  TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  ganancia_minima_pct  REAL DEFAULT 20,
  -- Desvío máximo aceptable (%) al comparar contra la factura del courier: si facturó
  -- MÁS peso/costo que lo nuestro y el desvío supera la tolerancia, se pinta en rojo.
  tolerancia_peso_pct  REAL DEFAULT 10,
  tolerancia_costo_pct REAL DEFAULT 10,
  -- Segundo disparador del semáforo por MONTO ABSOLUTO (USD/kg), independiente del %.
  -- Alcanza con superar UNO de los dos umbrales (% o absoluto) para pintar rojo.
  tolerancia_costo_usd REAL DEFAULT 50,
  tolerancia_peso_kg   REAL DEFAULT 5
);

-- El FUEL NOVA: el porcentaje de combustible que pone Nova y que se le cobra al cliente,
-- distinto del que nos cobra cada courier. Vive aparte de `configuracion` porque esa tabla
-- tiene la clave `courier` con un CHECK que solo acepta DHL y UPS, y en SQLite cambiar un
-- CHECK obliga a recrear la tabla y copiar las filas: no vale el riesgo por un porcentaje.
-- Ademas Nova no tiene tolerancias ni ganancia minima. Una sola fila, id = 1.
CREATE TABLE IF NOT EXISTS configuracion_nova (
  id                   INTEGER PRIMARY KEY CHECK (id = 1),
  fuel_pct             REAL NOT NULL DEFAULT 0,
  fecha_actualizacion  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  -- Desde qué fecha el panel de salud y las bandejas de revisión de Facturas controlan en
  -- serio (07/09/2026). Lo anterior se ve a pedido, no se destaca.
  fecha_corte_control  TEXT NOT NULL DEFAULT '2026-09-01',
  -- Próximo Nº de proforma que asigna el sistema al emitir una guía sin número (10/09/2026).
  proforma_proximo     INTEGER NOT NULL DEFAULT 1300,
  -- Margen objetivo (%) que dibuja el dashboard como línea de referencia; NULL = sin línea.
  margen_objetivo_pct  REAL,
  -- Ganancia (%) con la que cotiza la web pública (11/12/2026). NULL = sin definir: el
  -- cotizador de la web responde "no disponible" hasta que alguien la cargue.
  web_ganancia_pct     REAL,
  -- Ganancia de la web por tramos de peso facturable (21/12/2026). web_ganancia_pct es la
  -- de hasta 20 kg; estas dos, la de más de 20 y hasta 50 kg y la de más de 50 kg.
  -- NULL = ese tramo usa la de hasta 20 kg.
  web_ganancia_20_50_pct  REAL,
  web_ganancia_mas_50_pct REAL,
  -- Agregadas a schema.sql el 14/12/2026 (ya estaban en la base por migración):
  recargos_revisados TEXT
);

CREATE TABLE IF NOT EXISTS configuracion_nova_historial (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  fuel_pct_anterior REAL NOT NULL,
  fuel_pct_nuevo    REAL NOT NULL,
  fecha_cambio      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS configuracion_historial (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  courier          TEXT NOT NULL CHECK (courier IN ('DHL', 'UPS')),
  fuel_pct_anterior REAL NOT NULL,
  fuel_pct_nuevo   REAL NOT NULL,
  fecha_cambio     TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS configuracion_ganancia_historial (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  courier                 TEXT NOT NULL CHECK (courier IN ('DHL', 'UPS')),
  ganancia_pct_anterior   REAL NOT NULL,
  ganancia_pct_nuevo      REAL NOT NULL,
  fecha_cambio            TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- Liquidaciones (cabecera) — antes de envios por FK opcional
CREATE TABLE IF NOT EXISTS liquidaciones (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id     INTEGER NOT NULL,
  periodo_desde  TEXT NOT NULL,
  periodo_hasta  TEXT NOT NULL,
  fecha          TEXT NOT NULL DEFAULT (date('now', 'localtime')),
  total          REAL NOT NULL DEFAULT 0,
  estado         TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'confirmada')),
  created_at     TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  -- Cuenta corriente (21/09/2026): moneda del total (hoy siempre USD), número de la
  -- factura A/B si la liquidación se facturó, y fecha real de confirmación (antes solo
  -- quedaba en updated_at).
  moneda             TEXT NOT NULL DEFAULT 'USD',
  numero_factura     TEXT,
  fecha_confirmacion TEXT,
  -- 16/10/2026: formato del Excel ('estandar' | 'detallado').
  formato            TEXT NOT NULL DEFAULT 'estandar',
  -- Agregadas a schema.sql el 14/12/2026 (ya estaban en la base por migración):
  anulada_at TEXT,
  anulada_por TEXT,
  anulada_motivo TEXT,
  FOREIGN KEY (cliente_id) REFERENCES clientes(id)
);

-- Envíos
CREATE TABLE IF NOT EXISTS envios (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id          INTEGER NOT NULL,
  fecha               TEXT NOT NULL,
  courier             TEXT NOT NULL CHECK (courier IN ('DHL', 'UPS')),
  tipo_envio          TEXT NOT NULL CHECK (tipo_envio IN ('exportacion', 'importacion')),
  numero_guia         TEXT NOT NULL,
  pais_destino        TEXT NOT NULL,
  zona                TEXT,
  cantidad_bultos     INTEGER NOT NULL DEFAULT 1,
  peso_real           REAL NOT NULL,
  largo               REAL,
  ancho               REAL,
  alto                REAL,
  peso_volumetrico    REAL NOT NULL DEFAULT 0,
  peso_facturable     REAL NOT NULL DEFAULT 0,
  fob                 REAL NOT NULL DEFAULT 0,
  total_cobrado       REAL NOT NULL DEFAULT 0,
  observaciones       TEXT,
  liquidado           INTEGER NOT NULL DEFAULT 0,
  fecha_liquidacion   TEXT,
  liquidacion_id      INTEGER,
  created_at          TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  -- Operaciones
  estado_operativo    TEXT DEFAULT 'pendiente',
  check_datos         INTEGER DEFAULT 0,
  check_guia          INTEGER DEFAULT 0,
  check_proforma      INTEGER DEFAULT 0,
  check_despachado    INTEGER DEFAULT 0,
  titulo              TEXT,
  -- Salidas
  numero_salida       INTEGER,
  bulto               TEXT,
  tipo_paquete        TEXT,
  asegurado           INTEGER DEFAULT 0,
  ddp                 INTEGER DEFAULT 0,
  -- Protección de Documentos de DHL: USD 7,50 por envío. Es un servicio OPCIONAL del
  -- tarifario (documentos valiosos, pasaportes, certificados legales), así que se pide
  -- con una tilde. Solo aplica en DHL. Va como recargo al costo, sin margen ni fuel,
  -- igual que el DDP.
  proteccion_doc      INTEGER DEFAULT 0,
  remota              INTEGER DEFAULT 0,
  entrega             TEXT,
  flete               REAL,
  descuento           REAL,
  seguro              REAL,
  fuel                REAL,
  fuel_pct            REAL,
  -- De DONDE salio el fuel de este envio: 'nova' | 'dhl' | 'ups' | 'cliente' | 'manual'.
  -- El porcentaje se congela en fuel_pct; esto guarda POR QUE es ese. Sin esto, dentro de
  -- un mes nadie puede explicar por que un envio tiene 27% si Nova estaba en 30%.
  fuel_origen         TEXT,
  derechos            REAL,
  adicionales         REAL,
  otros               REAL,
  profit              REAL,
  porcentaje          REAL,
  extras_json         TEXT,
  destino_raw         TEXT,
  direccion           TEXT DEFAULT 'expo',
  -- Flag "envío número 0": 1 = envío raro que se muestra con #Sal 0, va arriba de
  -- todos y no consume número correlativo. El renumerado es del frontend; acá solo
  -- persiste el flag.
  num_sal_cero        INTEGER DEFAULT 0,
  -- Seguro DE VENTA congelado al alta, SOLO para clientes con seguro propio negociado
  -- (clientes.seguro_pct_propio). NULL = sin seguro propio al cargarlo → el desglose de
  -- venta usa `seguro` (escala de lista), como siempre.
  seguro_venta        REAL,
  -- GoGreen de VENTA (15/12/2026): lo que se le cobra al cliente de GoGreen y NO está en el
  -- costo, porque DHL dejó de facturarlo. NULL = envío anterior al cambio (el GoGreen va
  -- dentro de `adicionales`).
  gogreen_venta       REAL,
  -- Control de Facturas
  costo_facturado     REAL,
  peso_facturado      REAL,
  courier_facturado   TEXT,
  fecha_facturado     TEXT,
  estado_revision     TEXT,
  servicio_ups        TEXT,
  -- EL PRECIO ACORDADO (caso Asaplast). Ver la tabla `cotizaciones`.
  -- cotizacion_id      la cotización que el cliente aceptó, si la hubo
  -- precio_acordado    lo que el cliente aceptó pagar, congelado de esa cotización
  -- precio_recalculado lo que da el cotizador con las medidas REALES de la caja
  -- decision_precio    'acordado' | 'recalculado' — qué eligió la oficina cuando no
  --                    coincidieron. NULL = no hubo cotización previa, o dieron igual.
  -- Todo NULL en los envíos que ya existen: ninguno cambia de precio por esta migración.
  -- NO VOLO: el envio se cargo, se emitio la guia, pero no salio ni va a salir por ahora.
  -- La oficina lo venia marcando a mano en el Excel: renglon pintado, leyenda "NO VOLO" y
  -- venta y kilos en blanco, para que un envio que nunca salio no ensucie la estadistica
  -- del mes. Aca la plata NO se borra: se conserva y deja de contar.
  --   no_volo          1 = marcado. El envio SIGUE en Salidas y CONSERVA su numero de
  --                    salida (pedido de la oficina: el envio 27 sigue siendo el 27).
  --   no_volo_usuario  quien lo marco   no_volo_en  cuando
  no_volo             INTEGER NOT NULL DEFAULT 0,
  no_volo_usuario     TEXT,
  no_volo_en          TEXT,
  cotizacion_id       INTEGER,
  precio_acordado     REAL,
  precio_recalculado  REAL,
  decision_precio     TEXT,
  decision_usuario    TEXT,
  decision_en         TEXT,
  -- Semaforo automatico de tracking (31/08/2026): lo escribe el job de
  -- tracking-auto.service cada 4 horas preguntandole a UPS por cada envio en curso.
  --   tracking_estado   'rojo' (sin escanear) | 'amarillo' (en transito) | 'verde' (entregada)
  --   tracking_detalle  el estado en palabras (o el error de la consulta, a la vista)
  --   tracking_fecha    cuando se consulto por ultima vez
  -- Pinta envio_bultos.estado_caja (gana UPS siempre); DHL sigue manual.
  tracking_estado     TEXT,
  tracking_detalle    TEXT,
  tracking_fecha      TEXT,
  -- Tarifa DHL "MAS 50 KGS" (01/09/2026): en 1 cuando el envio se despacha por la OTRA
  -- cuenta de DHL. Arriba de 50 kg en exportacion el motor compara costo completo
  -- (flete + fuel + GoGreen) contra esa tarifa, que no cobra GoGreen, y se queda con la
  -- mas barata. Se congela con el costo porque decide contra que cuenta se emite la guia.
  -- En 0 todo lo cargado antes: hasta hoy se cotizaba todo por la cuenta de siempre.
  tarifa_50           INTEGER NOT NULL DEFAULT 0,
  -- Impuestos DDP (03/09/2026): los impuestos de destino que UPS le factura a Nova aparte,
  -- 1-2 meses despues de la entrega, cruzados por guia. Separados del costo del flete
  -- (costo_facturado) porque se liquidan al cliente en un documento propio.
  impuestos_facturados REAL,
  impuestos_factura_id INTEGER,
  impuestos_fecha      TEXT,
  -- Guías (08/09/2026): destinatario de la libreta, contenido declarado, Nº de proforma y
  -- la guía emitida desde el módulo Guías de la que nació (tabla guias). Las precargas
  -- viven en `guias`: un envío existe recién cuando la oficina lo confirma a Salidas.
  -- Los renglones de la proforma van en envio_items.
  destinatario_id      INTEGER,
  contenido            TEXT,
  proforma_numero      TEXT,
  guia_id              INTEGER,
  remitente_id         INTEGER,
  -- 16/10/2026: destinatario tipeado a mano en Cargar envío (opcional); si hay destinatario_id, manda la libreta.
  destinatario_nombre  TEXT,
  -- Agregadas a schema.sql el 14/12/2026 (ya estaban en la base por migración):
  residencial INTEGER DEFAULT 0,
  cp_destino TEXT,
  descuento_venta_pct REAL,
  venta_json TEXT,
  fuel_pct_venta REAL,
  revision_atrasada INTEGER DEFAULT 0,
  orden_salida REAL,
  FOREIGN KEY (cliente_id) REFERENCES clientes(id),
  FOREIGN KEY (liquidacion_id) REFERENCES liquidaciones(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_envios_numero_guia ON envios(numero_guia);

-- Dimensiones por bulto (opcional, para múltiples bultos)
CREATE TABLE IF NOT EXISTS envio_bultos (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  envio_id         INTEGER NOT NULL,
  numero_bulto     INTEGER NOT NULL,
  peso_real        REAL,
  largo            REAL NOT NULL,
  ancho            REAL NOT NULL,
  alto             REAL NOT NULL,
  peso_volumetrico REAL NOT NULL DEFAULT 0,
  numero_guia      TEXT,
  estado_caja      TEXT,
  FOREIGN KEY (envio_id) REFERENCES envios(id) ON DELETE CASCADE,
  UNIQUE (envio_id, numero_bulto)
);

-- Líneas de liquidación por envío
CREATE TABLE IF NOT EXISTS liquidacion_items (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  liquidacion_id   INTEGER NOT NULL,
  envio_id         INTEGER NOT NULL,
  flete            REAL NOT NULL DEFAULT 0,
  fuel             REAL NOT NULL DEFAULT 0,
  seguro           REAL NOT NULL DEFAULT 0,
  adicional        REAL NOT NULL DEFAULT 0,
  total_usd        REAL NOT NULL DEFAULT 0,
  fuel_pct_usado   REAL NOT NULL,
  precio_cotizado  REAL,
  profit_pct       REAL,
  utilidad_usd     REAL,
  servicio_cotizado TEXT,
  -- Agregadas a schema.sql el 14/12/2026 (ya estaban en la base por migración):
  adicional_detalle_json TEXT,
  FOREIGN KEY (liquidacion_id) REFERENCES liquidaciones(id) ON DELETE CASCADE,
  FOREIGN KEY (envio_id) REFERENCES envios(id),
  UNIQUE (liquidacion_id, envio_id)
);

-- Cargos adicionales por envío (en liquidación o pendientes)
CREATE TABLE IF NOT EXISTS cargos_adicionales (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  envio_id       INTEGER NOT NULL,
  liquidacion_id INTEGER,
  descripcion    TEXT NOT NULL,
  monto          REAL NOT NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  FOREIGN KEY (envio_id) REFERENCES envios(id) ON DELETE CASCADE,
  FOREIGN KEY (liquidacion_id) REFERENCES liquidaciones(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_envios_cliente    ON envios(cliente_id);
CREATE INDEX IF NOT EXISTS idx_envios_fecha      ON envios(fecha);
CREATE INDEX IF NOT EXISTS idx_envios_liquidado  ON envios(liquidado);
CREATE INDEX IF NOT EXISTS idx_liquidaciones_cliente ON liquidaciones(cliente_id);

-- Direcciones adicionales de recolección por cliente
CREATE TABLE IF NOT EXISTS cliente_direcciones (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  direccion  TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

-- Libreta de destinatarios por cliente (guías, 08/09/2026). Lo que hoy se tipea en la
-- página de UPS y en la proforma, guardado una vez. tax_id en su propio campo.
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
);
CREATE INDEX IF NOT EXISTS idx_destinatarios_cliente ON destinatarios(cliente_id, activo);

-- Renglones de la proforma de un envío (cantidad × descripción × valor unitario).
CREATE TABLE IF NOT EXISTS envio_items (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  envio_id       INTEGER NOT NULL REFERENCES envios(id) ON DELETE CASCADE,
  orden          INTEGER NOT NULL DEFAULT 1,
  cantidad       REAL NOT NULL DEFAULT 1,
  descripcion    TEXT NOT NULL,
  valor_unitario REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_envio_items_envio ON envio_items(envio_id);

-- Guías emitidas desde el sistema (guías, etapa 2). Una fila por guía pedida a UPS: lo que
-- se mandó, lo que contestó, la etiqueta (GIF en base64) y los datos del envío para
-- precargarlo en Cargar envío (datos_json). estado: emitida (precarga pendiente) →
-- confirmada (ya es un envío: envio_id) · anulada. entorno: test (wwwcie) / prod.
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
  anulada_at       TEXT,
  remitente_id     INTEGER,
  -- Agregadas a schema.sql el 14/12/2026 (ya estaban en la base por migración):
  proforma_pdf BLOB
);
CREATE INDEX IF NOT EXISTS idx_guias_estado ON guias(estado, fecha);
CREATE INDEX IF NOT EXISTS idx_guias_numero ON guias(numero_guia);

-- Perfiles de remitente por cliente (08/09/2026): algunos clientes despachan con otro
-- nombre/CUIT/dirección según el envío. El "principal" es la ficha del cliente (no se
-- duplica); estos son los otros, completos. remitente_id NULL en guias/envios = la ficha.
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
  created_at     TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  predeterminado INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_remitentes_cliente ON remitentes(cliente_id, activo);

-- Guías a medio hacer (pedido de administración, 11/09/2026): el formulario de Guías
-- guardado tal cual, sin llamar a UPS, para retomarlo después. Varias en paralelo. Se
-- borra sola cuando la guía se emite desde ella.
CREATE TABLE IF NOT EXISTS guias_borradores (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id     INTEGER REFERENCES clientes(id),
  titulo         TEXT,
  datos_json     TEXT NOT NULL,
  usuario        TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_guias_borradores_cliente ON guias_borradores(cliente_id);


-- Pickups / retiros
CREATE TABLE IF NOT EXISTS pickups (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id       INTEGER NOT NULL REFERENCES clientes(id),
  cliente_nombre   TEXT NOT NULL,
  direccion        TEXT NOT NULL,
  fecha            TEXT NOT NULL,
  hora_inicio      TEXT NOT NULL,
  hora_fin         TEXT NOT NULL,
  notas            TEXT,
  created_at       TEXT DEFAULT (datetime('now','localtime')),
  estado           TEXT DEFAULT 'pendiente',
  check_datos         INTEGER DEFAULT 0,
  check_guia          INTEGER DEFAULT 0,
  check_proforma      INTEGER DEFAULT 0,
  check_despachado    INTEGER DEFAULT 0,
  courier             TEXT,
  confirmado_ricardo  TEXT,
  confirmado_juanqui  TEXT,
  en_deposito_at      TEXT,
  recolector          TEXT,
  visto_juanqui_at    TEXT,
  tiene_cobro         INTEGER DEFAULT 0,
  tipo_recoleccion    TEXT DEFAULT 'normal',
  titulo              TEXT,
  llevar_plata             INTEGER DEFAULT 0,
  mostrar_en_operaciones   INTEGER DEFAULT 1,
  entrega_impo             INTEGER NOT NULL DEFAULT 0,
  horario_pendiente        INTEGER NOT NULL DEFAULT 0,
  hora2_inicio             TEXT,
  hora2_fin                TEXT,
  -- 15/10: orden a mano dentro del día (NULL = por horario). Posición "en minutos".
  orden_manual             REAL
);

-- Cuadrantes: "envíos manuales" que operaciones crea copiando el cliente de un
-- envío existente, para trackear por separado un segundo envío del mismo cliente
-- en un mismo pickup. Persisten, tienen los 4 checks y se arrastran como rezagados.
CREATE TABLE IF NOT EXISTS cuadrantes (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id        INTEGER NOT NULL REFERENCES clientes(id),
  envio_origen_id   INTEGER REFERENCES envios(id),
  pickup_id         INTEGER REFERENCES pickups(id),
  titulo            TEXT,
  fecha             TEXT NOT NULL,
  check_datos       INTEGER DEFAULT 0,
  check_guia        INTEGER DEFAULT 0,
  check_proforma    INTEGER DEFAULT 0,
  check_despachado  INTEGER DEFAULT 0,
  estado_operativo  TEXT DEFAULT 'en_deposito',
  created_at        TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_cuadrantes_fecha  ON cuadrantes(fecha);

-- Historial de facturas cargadas (módulo Control de Facturas)
CREATE TABLE IF NOT EXISTS facturas_cargadas (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  courier               TEXT NOT NULL DEFAULT 'UPS',
  numero_factura        TEXT,
  fecha_factura         TEXT,
  fecha_carga           TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  cantidad_guias        INTEGER NOT NULL DEFAULT 0,
  guias_cruzadas        INTEGER NOT NULL DEFAULT 0,
  guias_no_encontradas  INTEGER NOT NULL DEFAULT 0,
  usuario               TEXT DEFAULT NULL,
  -- Totales del pie del PDF, tal como los leyó el parser. Se guardan para poder
  -- verificar despues que la suma de las guias del detalle de la factura de el total
  -- declarado; sin esto, la diferencia (percepcion de Ingresos Brutos y cualquier otro
  -- cargo de cabecera) queda sin rastro una vez cargada la factura.
  total_declarado       REAL,
  subtotal_factura      REAL,
  percepciones          REAL,
  -- 'flete' (costo del envio) o 'impuestos' (DDP: impuestos de destino, 03/09/2026).
  tipo                  TEXT NOT NULL DEFAULT 'flete',
  -- Agregadas a schema.sql el 14/12/2026 (ya estaban en la base por migración):
  iva REAL
);

-- Detalle por guía de cada factura cargada (módulo Control de Facturas).
-- Persiste lo que UPS facturó por guía: peso, neto, recargos desglosados y costo
-- total. envio_id es NULL cuando la guía no matcheó ningún envío del sistema
-- (guías "no encontradas"), que igual quedan registradas para revisión.
CREATE TABLE IF NOT EXISTS factura_guias (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  factura_id      INTEGER REFERENCES facturas_cargadas(id) ON DELETE CASCADE,
  envio_id        INTEGER REFERENCES envios(id) ON DELETE SET NULL,
  numero_guia     TEXT NOT NULL,
  pais            TEXT,
  peso_facturado  REAL,
  neto            REAL,
  total_recargos  REAL,
  percepcion      REAL,
  costo_total     REAL,
  cargos_json     TEXT,   -- [{ "nombre": ..., "monto": ... }, ...] desglose de recargos UPS
  encontrada      INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  -- Agregadas a schema.sql el 14/12/2026 (ya estaban en la base por migración):
  flete_facturado REAL,
  fuel_facturado REAL,
  fuel_no_cobrado REAL
);

CREATE INDEX IF NOT EXISTS idx_factura_guias_factura ON factura_guias(factura_id);
CREATE INDEX IF NOT EXISTS idx_factura_guias_envio   ON factura_guias(envio_id);
CREATE INDEX IF NOT EXISTS idx_factura_guias_guia    ON factura_guias(numero_guia);

-- Cobros en pickup (antes "cobranzas", renombrada 21/09/2026): registro/log informativo
-- de la plata que el chofer levanta en los pickups. NO se vincula con liquidaciones,
-- saldos ni cuenta corriente (eso es el módulo Cobranzas, tablas cc_*). pickup_id es
-- opcional y queda en NULL si el pickup se borra. ARS y USD se totalizan por separado.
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
);

CREATE INDEX IF NOT EXISTS idx_cobros_pickup_cliente ON cobros_pickup(cliente_id);
CREATE INDEX IF NOT EXISTS idx_cobros_pickup_fecha   ON cobros_pickup(fecha);

-- Asiento de los cierres de período. Cada vez que alguien baja el Excel de las salidas
-- de un mes o una semana para archivarlo, queda la fila. NO guarda el archivo: guarda
-- que se hizo, quién y cuántas filas tenía. El panel de salud lo lee para avisar el mes
-- que nadie lo bajó — que es como esta clase de rutina se muere, en silencio.
CREATE TABLE IF NOT EXISTS cierres (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo        TEXT NOT NULL CHECK (tipo IN ('mes','semana','rango')),
  desde       TEXT NOT NULL,
  hasta       TEXT NOT NULL,
  filas       INTEGER NOT NULL DEFAULT 0,
  usuario_id  INTEGER REFERENCES usuarios(id),
  usuario     TEXT,
  creado_en   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_cierres_desde ON cierres(desde);
CREATE INDEX IF NOT EXISTS idx_cierres_tipo  ON cierres(tipo, desde);
CREATE INDEX IF NOT EXISTS idx_cobros_pickup_pickup  ON cobros_pickup(pickup_id);

-- Índices sobre las consultas más calientes (ver migrateIndices() en db/index.js).
-- Sin estos, la pantalla de Operaciones del día, el borrado de un envío y la bandeja
-- de revisión de facturas hacen un scan completo de su tabla en cada request.
CREATE INDEX IF NOT EXISTS idx_pickups_fecha           ON pickups(fecha);
CREATE INDEX IF NOT EXISTS idx_liquidacion_items_envio ON liquidacion_items(envio_id);
CREATE INDEX IF NOT EXISTS idx_envios_estado_revision  ON envios(estado_revision);
CREATE INDEX IF NOT EXISTS idx_envio_bultos_guia       ON envio_bultos(numero_guia);
CREATE INDEX IF NOT EXISTS idx_cuadrantes_pickup       ON cuadrantes(pickup_id);

-- Una guía no puede repetirse dentro del detalle de la misma factura.
CREATE UNIQUE INDEX IF NOT EXISTS uq_factura_guias_factura_guia ON factura_guias(factura_id, numero_guia);

-- Matriz de profit por cliente. Cada fila es un override sobre el escalar
-- clientes.tarifa_pct, resuelto por precedencia celda > banda > zona > tabla > cliente
-- (ver services/profit.service.js). La banda se guarda como par numérico peso_min/peso_max
-- (ej 5 y 10; la banda 50+ es peso_min 50, peso_max NULL). zona/peso_min NULL modelan
-- los niveles menos específicos. UNIQUE por las coordenadas para poder upsertear.
CREATE TABLE IF NOT EXISTS profit_overrides (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  servicio   TEXT NOT NULL CHECK (servicio IN ('DHL', 'UPS_EXP', 'UPS_SAVER')),
  tipo       TEXT NOT NULL CHECK (tipo IN ('export', 'import')),
  zona       INTEGER CHECK (zona IS NULL OR (zona BETWEEN 1 AND 6)),
  peso_min   REAL,
  peso_max   REAL,
  profit_pct REAL NOT NULL,
  -- Agregadas a schema.sql el 14/12/2026 (ya estaban en la base por migración):
  vigente_desde TEXT,
  UNIQUE (cliente_id, servicio, tipo, zona, peso_min)
);

CREATE INDEX IF NOT EXISTS idx_profit_overrides_cliente ON profit_overrides(cliente_id);

-- Tarifas de venta en USD POR KILO, para los clientes que no trabajan con % de ganancia
-- sino con un precio fijo por kilo según el peso y la zona.
--
-- Misma forma que profit_overrides (cliente + servicio + tipo + zona + rango de peso) con
-- dos diferencias: acá el rango lo define cada cliente (no hay bandas fijas) y el valor es
-- el PRECIO DE VENTA del flete, no un porcentaje.
--
-- El precio por kilo reemplaza ÚNICAMENTE el flete. Fuel, seguro y los recargos del
-- courier (surge, DDP, zona de entrega) se calculan y se suman igual que a cualquier otro
-- cliente.
CREATE TABLE IF NOT EXISTS tarifa_kg_overrides (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  servicio   TEXT NOT NULL CHECK (servicio IN ('DHL', 'UPS_EXP', 'UPS_SAVER')),
  tipo       TEXT NOT NULL CHECK (tipo IN ('export', 'import')),
  zona       INTEGER CHECK (zona IS NULL OR (zona BETWEEN 1 AND 6)),
  -- Tramo de peso facturable. Tiene que coincidir exactamente con un tramo del juego DEL
  -- CLIENTE (tabla cliente_tramos, o el juego por defecto si no tiene propios).
  -- Límite inferior EXCLUSIVO, superior INCLUSIVO, salvo el primero que incluye el 0.
  -- peso_max NULL = "de peso_min en adelante" (solo el último tramo).
  -- peso_min NULL = vale para cualquier peso (el nivel menos específico, igual que en
  -- profit_overrides).
  peso_min   REAL,
  peso_max   REAL,
  precio_kg  REAL NOT NULL,
  -- Agregadas a schema.sql el 14/12/2026 (ya estaban en la base por migración):
  vigente_desde TEXT,
  UNIQUE (cliente_id, servicio, tipo, zona, peso_min)
);

CREATE INDEX IF NOT EXISTS idx_tarifa_kg_cliente ON tarifa_kg_overrides(cliente_id);

-- Tramos de peso PROPIOS de un cliente. Un cliente SIN filas acá hereda el juego por
-- defecto definido en services/profit.service.js (de 5 en 5 hasta 50, y después 50+).
--
-- Existe porque hay tarifas negociadas que no cortan donde cortan las nuestras: la de PIO
-- ALVAREZ corta en los 32 kg y la oficina confirmó que no se puede cambiar. Meter el 32
-- como tramo global le habría ensuciado la tabla a los otros 90 clientes.
--
-- La garantía no la da esta tabla sino validarJuegoDeTramos(): el juego tiene que ser
-- continuo desde 0, sin solapes, con el último abierto. Así ningún peso queda sin tramo y
-- ningún peso cae en dos.
CREATE TABLE IF NOT EXISTS cliente_tramos (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  peso_min   REAL NOT NULL,
  peso_max   REAL,
  UNIQUE (cliente_id, peso_min)
);

CREATE INDEX IF NOT EXISTS idx_cliente_tramos_cliente ON cliente_tramos(cliente_id);

-- Fuel inicial DHL y UPS al 39.5%
INSERT OR IGNORE INTO configuracion (courier, fuel_pct) VALUES ('DHL', 39.5);
INSERT OR IGNORE INTO configuracion (courier, fuel_pct) VALUES ('UPS', 39.5);

-- Autenticación
CREATE TABLE IF NOT EXISTS usuarios (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario        TEXT UNIQUE NOT NULL,
  password_hash  TEXT NOT NULL,
  rol            TEXT NOT NULL DEFAULT 'empleado' CHECK(rol IN ('admin','empleado')),
  ver_dashboard  INTEGER NOT NULL DEFAULT 0,
  editar_config  INTEGER NOT NULL DEFAULT 0,
  -- Panel de salud: admin OR ver_salud = 1 (ver middleware requireSalud).
  ver_salud      INTEGER NOT NULL DEFAULT 0,
  -- Cierre de mes/semana: admin OR cerrar_mes = 1 (ver middleware requireCierre).
  -- Permite bajar el Excel de las salidas de un período para archivarlo fuera del
  -- sistema. Va aparte de ver_salud porque lo usa administración, no dirección.
  cerrar_mes     INTEGER NOT NULL DEFAULT 0,
  -- Cobranzas: puede confirmar pagos informados (admin OR confirmar_pagos = 1).
  confirmar_pagos INTEGER NOT NULL DEFAULT 0,
  -- Costos de la empresa: ver todo el módulo y confirmar (admin OR ver_costos = 1).
  ver_costos     INTEGER NOT NULL DEFAULT 0,
  activo         INTEGER NOT NULL DEFAULT 1,
  creado_en      TEXT DEFAULT (datetime('now')),
  -- App del celular (14/12/2026): qué chofer de pickups es este usuario, y si recibe
  -- aviso de cada pickup nuevo. Ver push.service.js.
  chofer               TEXT,
  aviso_pickups_nuevos INTEGER NOT NULL DEFAULT 0,
  -- Resumen del día al celular a las 19:00 (15/12/2026). Ver resumen-diario.service.js.
  resumen_diario       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS resumen_diario_envios (
  fecha      TEXT PRIMARY KEY,
  enviado_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  enviados   INTEGER,
  cuerpo     TEXT
);

-- Avisos al celular (14/12/2026): un registro por celular/navegador con avisos activados.
CREATE TABLE IF NOT EXISTS push_suscripciones (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  dispositivo TEXT,
  creado_en   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  ultimo_ok   TEXT
);
CREATE INDEX IF NOT EXISTS idx_push_suscripciones_usuario ON push_suscripciones(usuario_id);

CREATE TABLE IF NOT EXISTS sesiones (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash  TEXT UNIQUE NOT NULL,
  usuario_id  INTEGER NOT NULL,
  creado_en   TEXT DEFAULT (datetime('now')),
  expira_en   TEXT NOT NULL,
  FOREIGN KEY(usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

-- El tarifario para el cliente: presets del panel y registro de lo emitido.
-- `tarifario_emitidos.datos` guarda la GRILLA COMPLETA que salio, no solo las opciones:
-- las tarifas cambian, y el registro sirve para reabrir exactamente la hoja que se mando.
CREATE TABLE IF NOT EXISTS tarifario_presets (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre     TEXT NOT NULL UNIQUE,
  opciones   TEXT NOT NULL,
  creado_en  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS tarifario_emitidos (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id  INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  usuario_id  INTEGER REFERENCES usuarios(id),
  usuario     TEXT,
  formato     TEXT NOT NULL CHECK (formato IN ('pdf','excel')),
  opciones    TEXT NOT NULL,
  datos       TEXT NOT NULL,
  creado_en   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_tarifario_emitidos_cliente ON tarifario_emitidos(cliente_id, creado_en);

-- ─────────────────────────────────────────────────────────────────────────────
-- COTIZACIONES GUARDADAS Y EL PRECIO ACORDADO
--
-- El caso que le dio origen (Asaplast, 30/07/2026): se cotizó una caja por 14 kg
-- facturables, el cliente aceptó y pagó ESE precio, la caja llegó y midió 10, y el
-- cotizador automático de Salidas recalculó y guardó el precio de 10. El envío quedó
-- bien cargado (las medidas reales son las que factura el courier) pero la plata
-- registrada dejó de ser la plata cobrada.
--
-- La raíz: el envío tiene UN número donde tiene que haber DOS. El precio ACORDADO sale
-- de la cotización que el cliente aceptó; el RECALCULADO sale de las medidas reales.
-- Esta tabla es la que guarda el primero, que hasta hoy no existía en ningún lado.
--
-- `entrada` y `opciones` son JSON a propósito: la cotización tiene que poder
-- reconstruirse tal cual se emitió aunque después cambien el fuel, el profit del
-- cliente o el tarifario. Las columnas sueltas son solo las que se filtran o se
-- muestran en listas.
CREATE TABLE IF NOT EXISTS cotizaciones (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  numero            INTEGER NOT NULL UNIQUE,
  cliente_id        INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
  -- Para cotizar a alguien que todavía no es cliente. Si hay cliente_id, este campo
  -- guarda igual el nombre que se usó, así la cotización no cambia si mañana le
  -- renombran el cliente.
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
  -- Todo lo que se tipeó (bultos con sus medidas, extras, fuel elegido, ganancia).
  entrada           TEXT NOT NULL,
  -- Las tarjetas tal cual se le mostraron al cliente, una por servicio.
  opciones          TEXT NOT NULL,
  -- Se llenan al ACEPTAR: qué opción eligió el cliente y por cuánta plata.
  servicio_aceptado TEXT,
  total_acordado    REAL,
  vence_en          TEXT,
  usuario_id        INTEGER REFERENCES usuarios(id),
  usuario           TEXT,
  aceptada_por_id   INTEGER REFERENCES usuarios(id),
  aceptada_por      TEXT,
  aceptada_en       TEXT,
  -- ¿Esta cotización queda en el historial del cliente? Arranca APAGADA: la oficina
  -- tiene que marcarla al guardar. El cotizador se usa mucho para tantear, y un
  -- historial lleno de tanteos no le sirve a nadie para reconocer un envío.
  -- Es lo que alimenta el panel de "cotizaciones recientes" de Cargar envío y Salidas.
  viaja_al_cliente  INTEGER NOT NULL DEFAULT 0,
  -- Envío al que terminó atada. NULL = todavía no llegó la caja.
  envio_id          INTEGER REFERENCES envios(id) ON DELETE SET NULL,
  notas             TEXT,
  creado_en         TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  actualizado_en    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_cotizaciones_cliente ON cotizaciones(cliente_id, estado, creado_en);
CREATE INDEX IF NOT EXISTS idx_cotizaciones_estado  ON cotizaciones(estado, vence_en);
CREATE INDEX IF NOT EXISTS idx_cotizaciones_envio   ON cotizaciones(envio_id);

-- Una cotización aceptada SE PUEDE editar (el cliente negocia), pero no en silencio:
-- cada cambio deja acá la foto de cómo estaba antes, con quién lo hizo.
CREATE TABLE IF NOT EXISTS cotizacion_historial (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  cotizacion_id  INTEGER NOT NULL REFERENCES cotizaciones(id) ON DELETE CASCADE,
  accion         TEXT NOT NULL,
  antes          TEXT,
  despues        TEXT,
  usuario_id     INTEGER REFERENCES usuarios(id),
  usuario        TEXT,
  creado_en      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_cotizacion_historial ON cotizacion_historial(cotizacion_id, creado_en);

-- ─────────────────────────────────────────────────────────────────────────────
-- LINKS DE COTIZACIÓN PARA CLIENTES (punto A de IDEAS-COTIZACIONES-Y-BOT.md)
--
-- El caso que le dio origen: "una señora me pide diez cotizaciones a cinco destinos
-- diferentes... necesitaría algo que yo le paso con una tarifa ya precargada y que ella
-- se vaya armando la cotización sola". Es la PRIMERA puerta sin contraseña del sistema,
-- así que las reglas de seguridad viven acá y no en la pantalla:
--
--   · Es un LINK y no un archivo: el cálculo pasa en el servidor y el profit nunca viaja.
--   · `codigo` es un token aleatorio largo, único por link. No hay ids adivinables.
--   · El link solo cotiza. No lee la base, no lista clientes, no muestra costos.
--   · Vence (`vence_en`), se da de baja (`activo`), y tiene tope de consultas por día.
--
-- Con cliente_id, cotiza con la tarifa DE ESE CLIENTE (su profit o su precio por kilo,
-- resuelto por cotizacion.service como si cotizara la oficina). Sin cliente_id, usa el
-- `profit_pct` fijado al armar el link (gente que todavía no es cliente).
CREATE TABLE IF NOT EXISTS cotizador_links (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo          TEXT NOT NULL UNIQUE,
  cliente_id      INTEGER REFERENCES clientes(id) ON DELETE CASCADE,
  -- Para el saludo de la página y para links sin cliente.
  nombre          TEXT,
  -- Qué servicios ofrece: 'ambos' | 'dhl' | 'ups' | 'ups_exp' | 'ups_sav'
  couriers        TEXT NOT NULL DEFAULT 'ambos',
  -- 1 = las tarjetas nombran el servicio ("UPS W.E"); 0 = "a secas", como el tarifario
  -- sin nombrar: Felipe a veces manda una tarifa y despacha por el courier que le
  -- conviene. Con 0, la MISMA regla del tarifario: los renglones tampoco pueden
  -- nombrarlo ("Seguro DHL" abajo de un título genérico es nombrarlo igual).
  nombrar         INTEGER NOT NULL DEFAULT 1,
  profit_pct      REAL,
  vence_en        TEXT NOT NULL,
  activo          INTEGER NOT NULL DEFAULT 1,
  -- Contadores de uso. El tope diario corta el abuso sin molestar el uso normal.
  consultas       INTEGER NOT NULL DEFAULT 0,
  consultas_hoy   INTEGER NOT NULL DEFAULT 0,
  dia_consultas   TEXT,
  usuario_id      INTEGER REFERENCES usuarios(id),
  usuario         TEXT,
  creado_en       TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  baja_en         TEXT,
  -- Agregadas a schema.sql el 14/12/2026 (ya estaban en la base por migración):
  sentido TEXT NOT NULL DEFAULT 'ambos'
);

CREATE INDEX IF NOT EXISTS idx_cotizador_links_cliente ON cotizador_links(cliente_id, activo);

-- ── Cotizador de la web pública (11/12/2026) ──────────────────────────────────────
-- Cada consulta que entra por POST /api/publico/web/cotizar. Con estas filas se cuentan
-- los topes (por visitante en la última hora y general por día) y queda registro de qué
-- se pidió y con qué servicio salió cada precio. Los servicios y la ganancia son datos
-- INTERNOS: a la web solo le llega el precio final redondeado.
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
  -- 'ok' = se dio precio · 'consultar' = se lo mandó a WhatsApp (ver motivo)
  resultado          TEXT NOT NULL,
  motivo             TEXT,
  precio_economico   REAL,
  precio_rapido      REAL,
  servicio_economico TEXT,
  servicio_rapido    TEXT,
  ganancia_pct       REAL,
  fuel_pct           REAL,
  navegador          TEXT
);

CREATE INDEX IF NOT EXISTS idx_web_cotizaciones_fecha ON web_cotizaciones(creado_en);
CREATE INDEX IF NOT EXISTS idx_web_cotizaciones_ip ON web_cotizaciones(ip, creado_en);

-- ── El asistente de la oficina (14/09/2026) ─────────────────────────────────────────
-- Conversaciones con el asistente y sus mensajes, guardados en el formato de bloques de
-- la API del modelo (texto / tool_use / tool_result). `accion_pendiente` es la carga que
-- el asistente propuso y todavia nadie confirmo (hoy: un pickup). El detalle esta en
-- backend/src/services/bot.service.js.
CREATE TABLE IF NOT EXISTS bot_conversaciones (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id       INTEGER REFERENCES usuarios(id),
  usuario          TEXT,
  canal            TEXT NOT NULL DEFAULT 'panel',
  titulo           TEXT,
  accion_pendiente TEXT,
  creado_en        TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  actualizado_en   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS bot_mensajes (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  conversacion_id  INTEGER NOT NULL REFERENCES bot_conversaciones(id) ON DELETE CASCADE,
  rol              TEXT NOT NULL,
  contenido        TEXT NOT NULL,
  creado_en        TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_bot_mensajes_conv ON bot_mensajes(conversacion_id, id);
CREATE INDEX IF NOT EXISTS idx_bot_conversaciones_usuario ON bot_conversaciones(usuario_id, actualizado_en);

-- Telefonos vinculados al asistente (15/09/2026). Sin vinculo activo el asistente no
-- contesta por Telegram ni WhatsApp. `audiencia` y `cliente_id` quedan previstos para el
-- dia que un CLIENTE pueda escribirle al bot (estado de cuenta, pagos); hoy solo 'interno'.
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
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_vinculos_activo ON bot_vinculos(canal, identificador) WHERE estado = 'activo';
CREATE INDEX IF NOT EXISTS idx_bot_vinculos_usuario ON bot_vinculos(usuario_id, estado);
CREATE INDEX IF NOT EXISTS idx_bot_vinculos_codigo ON bot_vinculos(codigo) WHERE estado = 'pendiente';

-- Consultas de la publicidad (14/10/2026): un telefono sin vinculo que escribe por el
-- WhatsApp de la pauta de Instagram. El asistente filtra (estado 'bot'), deriva lo que vale
-- ('derivada'), la oficina contesta desde la pantalla ('atendida') o se cierra. El hilo
-- vive en bot_conversaciones con usuario_id NULL. Reglas del filtro: texto editable.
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
);
CREATE INDEX IF NOT EXISTS idx_consultas_tel ON consultas(canal, telefono, id);
CREATE INDEX IF NOT EXISTS idx_consultas_estado ON consultas(estado, actualizado_en);
CREATE TABLE IF NOT EXISTS consultas_reglas (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  texto          TEXT NOT NULL,
  actualizado_en TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  usuario        TEXT
);

-- ============================================================================
-- CUENTA CORRIENTE / COBRANZAS (módulo Cobranzas, 21/09/2026). Reemplaza al GECOM.
-- Diseño: claude/COBRANZAS-DISENO.md del proyecto.
-- Dos libros por cliente: CF (con factura, pesos) y SF (sin factura, dólares).
-- Los comprobantes NO se borran: FA/LQ/ND/NC se corrigen con contra-asiento;
-- RC/AC se anulan con baja lógica (anulado_at). Las columnas nuevas de clientes,
-- liquidaciones y usuarios que usa este módulo están en sus CREATE TABLE y en las
-- migraciones migrateClientes / migrateLiquidacionesCC / migrateUsuarios.
-- ============================================================================

-- Débitos y créditos de la cuenta corriente. El signo lo da `tipo`:
--   débito  (+): FA factura real · LQ liquidación confirmada (libro SF) · ND nota de débito
--   crédito (−): NC nota de crédito · RC recibo · AC a cuenta / saldo a favor
-- `saldo` = lo que falta cancelar de un débito (se recalcula desde cc_recibo_imputaciones).
-- ============================================================================
-- Razones sociales por cliente (22/09/2026). Un CLIENTE es el operativo (el que manda
-- envíos); puede facturar y pagar bajo VARIAS razones sociales (CUIT distintos: Leather
-- Factory / Sipecsa), o pedir que un envío se facture a un tercero (AE Leather). Cada
-- comprobante de la cuenta corriente dice a cuál va, y el estado de cuenta se puede ver
-- por razón social o sumado por cliente. Cada perfil viejo del GECOM (agenda) es una
-- razón social, no un cliente nuevo.
-- ============================================================================
CREATE TABLE IF NOT EXISTS clientes_razones_sociales (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id    INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  razon_social  TEXT NOT NULL,
  cuit          TEXT,
  condicion_iva TEXT,
  es_tercero    INTEGER NOT NULL DEFAULT 0,   -- 1 = tercero al que se le factura por pedido del cliente
  principal     INTEGER NOT NULL DEFAULT 0,   -- 1 = la que se propone por defecto
  activa        INTEGER NOT NULL DEFAULT 1,
  gecom_agenda  TEXT,                          -- código de agenda del GECOM que le corresponde
  nota          TEXT,
  creado_at     TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_crs_cliente ON clientes_razones_sociales(cliente_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_crs_gecom ON clientes_razones_sociales(gecom_agenda) WHERE gecom_agenda IS NOT NULL;

CREATE TABLE IF NOT EXISTS cc_comprobantes (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id      INTEGER NOT NULL REFERENCES clientes(id),
  libro           TEXT NOT NULL CHECK (libro IN ('CF','SF')),
  tipo            TEXT NOT NULL CHECK (tipo IN ('FA','LQ','ND','NC','RC','AC')),
  letra           TEXT,
  punto_venta     TEXT,
  numero          TEXT,
  fecha           TEXT NOT NULL,
  vencimiento     TEXT,
  moneda          TEXT NOT NULL CHECK (moneda IN ('ARS','USD')),
  importe         REAL NOT NULL,
  tc_dia          REAL,
  importe_usd     REAL,
  importe_ars     REAL,
  saldo           REAL NOT NULL DEFAULT 0,
  referencia_id   INTEGER REFERENCES cc_comprobantes(id),
  liquidacion_id  INTEGER REFERENCES liquidaciones(id),
  razon_social_id INTEGER REFERENCES clientes_razones_sociales(id),
  descripcion     TEXT,
  origen          TEXT NOT NULL DEFAULT 'sistema' CHECK (origen IN ('sistema','gecom','ajuste_migracion')),
  gecom_punto     TEXT,
  gecom_tipo      TEXT,
  gecom_numero    TEXT,
  gecom_agenda    TEXT,
  anulado_at      TEXT,
  anulado_por     TEXT,
  anulado_motivo  TEXT,
  creado_por      TEXT,
  creado_at       TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_cc_comprobantes_cliente ON cc_comprobantes(cliente_id, libro);
CREATE INDEX IF NOT EXISTS idx_cc_comprobantes_fecha   ON cc_comprobantes(fecha);
CREATE INDEX IF NOT EXISTS idx_cc_comprobantes_saldo   ON cc_comprobantes(cliente_id, libro, saldo);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cc_comprobantes_liquidacion ON cc_comprobantes(liquidacion_id) WHERE liquidacion_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_cc_comprobantes_gecom ON cc_comprobantes(gecom_punto, gecom_tipo, gecom_numero, gecom_agenda) WHERE gecom_numero IS NOT NULL;

-- Cabecera del recibo (extiende al comprobante tipo RC).
CREATE TABLE IF NOT EXISTS cc_recibos (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  comprobante_id    INTEGER NOT NULL UNIQUE REFERENCES cc_comprobantes(id),
  numero_sistema    INTEGER NOT NULL,
  numero_talonario  TEXT,
  cobrador_id       INTEGER REFERENCES usuarios(id),
  estado            TEXT NOT NULL DEFAULT 'informado' CHECK (estado IN ('informado','confirmado')),
  confirmado_por    TEXT,
  confirmado_at     TEXT,
  moneda_pago       TEXT,
  tc_pago           REAL,
  total             REAL NOT NULL DEFAULT 0,
  observaciones     TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cc_recibos_talonario ON cc_recibos(numero_talonario) WHERE numero_talonario IS NOT NULL;

-- Medios de pago de un recibo (varios por recibo).
CREATE TABLE IF NOT EXISTS cc_recibo_valores (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  recibo_id           INTEGER NOT NULL REFERENCES cc_recibos(id) ON DELETE CASCADE,
  medio               TEXT NOT NULL CHECK (medio IN ('efectivo','transferencia','cheque','mercadopago','otro')),
  moneda              TEXT NOT NULL CHECK (moneda IN ('ARS','USD')),
  importe             REAL NOT NULL,
  banco               TEXT,
  numero              TEXT,
  fecha_vto           TEXT,
  cuit_emisor         TEXT,
  comprobante_adjunto TEXT,
  cheque_id           INTEGER
);
CREATE INDEX IF NOT EXISTS idx_cc_recibo_valores_recibo ON cc_recibo_valores(recibo_id);

-- A qué débitos se aplica el recibo (parcial permitido, varias facturas por recibo).
CREATE TABLE IF NOT EXISTS cc_recibo_imputaciones (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  recibo_id       INTEGER NOT NULL REFERENCES cc_recibos(id) ON DELETE CASCADE,
  comprobante_id  INTEGER NOT NULL REFERENCES cc_comprobantes(id),
  importe         REAL NOT NULL,
  estado          TEXT NOT NULL DEFAULT 'aplicada' CHECK (estado IN ('aplicada','pendiente_valor','revertida'))
);
CREATE INDEX IF NOT EXISTS idx_cc_imputaciones_recibo ON cc_recibo_imputaciones(recibo_id);
CREATE INDEX IF NOT EXISTS idx_cc_imputaciones_cpte   ON cc_recibo_imputaciones(comprobante_id);

-- Cheques en cartera (reemplaza la planilla de la oficina). No cancelan deuda hasta acreditar.
CREATE TABLE IF NOT EXISTS cc_cheques (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id       INTEGER NOT NULL REFERENCES clientes(id),
  recibo_valor_id  INTEGER REFERENCES cc_recibo_valores(id),
  banco            TEXT,
  numero           TEXT,
  fecha_emision    TEXT,
  fecha_vto        TEXT,
  importe          REAL NOT NULL,
  moneda           TEXT NOT NULL DEFAULT 'ARS' CHECK (moneda IN ('ARS','USD')),
  cuit_emisor      TEXT,
  estado           TEXT NOT NULL DEFAULT 'recibido' CHECK (estado IN ('recibido','acreditado','rechazado','anulado')),
  estado_at        TEXT,
  estado_por       TEXT,
  creado_at        TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_cc_cheques_cliente ON cc_cheques(cliente_id, estado);

-- Saldo a favor (AC o NC con saldo) aplicado a una deuda. Deshacer no borra: marca.
CREATE TABLE IF NOT EXISTS cc_aplicaciones (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  credito_id      INTEGER NOT NULL REFERENCES cc_comprobantes(id),
  comprobante_id  INTEGER NOT NULL REFERENCES cc_comprobantes(id),
  importe         REAL NOT NULL,
  usuario         TEXT,
  creado_at       TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  deshecha_at     TEXT,
  deshecha_por    TEXT
);
CREATE INDEX IF NOT EXISTS idx_cc_aplicaciones_credito ON cc_aplicaciones(credito_id);
CREATE INDEX IF NOT EXISTS idx_cc_aplicaciones_cpte    ON cc_aplicaciones(comprobante_id);

-- Reclamos de cobranza (lo que hoy Victoria busca en WhatsApp).
CREATE TABLE IF NOT EXISTS cc_reclamos (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id          INTEGER NOT NULL REFERENCES clientes(id),
  fecha               TEXT NOT NULL,
  usuario             TEXT,
  medio               TEXT,
  texto               TEXT,
  respuesta_cliente   TEXT,
  promesa_pago_fecha  TEXT,
  creado_at           TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_cc_reclamos_cliente ON cc_reclamos(cliente_id, fecha);

-- Observaciones de gestión en la cuenta del cliente (16/12/2026): notas de administración
-- para aclarar algo o dejarlo anotado para el próximo movimiento. No se borran; se marcan hechas.
CREATE TABLE IF NOT EXISTS cc_observaciones (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id    INTEGER NOT NULL REFERENCES clientes(id),
  texto         TEXT NOT NULL,
  usuario       TEXT,
  creado_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  resuelta_at   TEXT,
  resuelta_por  TEXT
);
CREATE INDEX IF NOT EXISTS idx_cc_observaciones_cliente ON cc_observaciones(cliente_id, creado_at);

-- Tipo de cambio por día (Nación). Un valor por fecha.
CREATE TABLE IF NOT EXISTS cc_tipo_cambio (
  fecha     TEXT PRIMARY KEY,
  compra    REAL,
  venta     REAL,
  promedio  REAL,
  fuente    TEXT NOT NULL DEFAULT 'manual',
  creado_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- ============================================================================
-- Áreas de entrega de UPS (Extended Area Surcharge definitions), 21/09/2026.
-- Fuente: ea-surcharge-ar-es.xlsx de ups.com (68.549 rangos, 86 países). Se carga desde
-- backend/data/ups_areas.tsv.gz en migrateUpsAreas() cuando la tabla está vacía.
-- Rango de código postal (cp_desde..cp_hasta) o ciudad (cuando el país no usa CP).
-- recargo_destino: no_metropolitana · entrega · entrega_extendida · remota · remota_extendida
--   → el cotizador lo traduce a zona de entrega 'extendida' (los tres primeros) o 'remota'.
-- recargo_origen: lo que UPS cobra por RECOGER ahí (sirve para pickups en Argentina).
-- ============================================================================
CREATE TABLE IF NOT EXISTS ups_areas (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  iso             TEXT NOT NULL,
  cp_desde        TEXT NOT NULL DEFAULT '',
  cp_hasta        TEXT NOT NULL DEFAULT '',
  numerico        INTEGER NOT NULL DEFAULT 1,
  cp_desde_num    INTEGER,
  cp_hasta_num    INTEGER,
  ciudad          TEXT NOT NULL DEFAULT '',
  recargo_origen  TEXT NOT NULL DEFAULT '',
  recargo_destino TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ups_areas_iso_num ON ups_areas(iso, cp_desde_num, cp_hasta_num);
CREATE INDEX IF NOT EXISTS idx_ups_areas_iso_txt ON ups_areas(iso, cp_desde, cp_hasta);
CREATE INDEX IF NOT EXISTS idx_ups_areas_ciudad  ON ups_areas(iso, ciudad);

-- ─────────────────────────────────────────────────────────────────────────────
-- COMISIONES (24/09/2026): cada cliente pertenece a un vendedor; la comisión se
-- calcula sobre la UTILIDAD de los envíos que salieron en el período (fecha de Salidas,
-- no_volo = 0), con el % del vendedor o el % puntual de esa asignación.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS vendedores (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre        TEXT NOT NULL UNIQUE,
  usuario_id    INTEGER REFERENCES usuarios(id),
  comision_pct  REAL NOT NULL DEFAULT 0,      -- % sobre la utilidad
  piso_mensual  REAL,                         -- sueldo: la comisión se paga solo por encima de esto (NULL = sin piso)
  piso_moneda   TEXT NOT NULL DEFAULT 'ARS' CHECK (piso_moneda IN ('ARS','USD')),
  es_casa       INTEGER NOT NULL DEFAULT 0,   -- 1 = la casa (Nova Express): sin comisión
  activo        INTEGER NOT NULL DEFAULT 1,
  creado_at     TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Historial de asignaciones. La vigente es la que tiene hasta IS NULL. Un envío cuenta
-- para la asignación cuyo rango [desde, hasta) contiene su fecha.
CREATE TABLE IF NOT EXISTS clientes_vendedores (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id    INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  vendedor_id   INTEGER NOT NULL REFERENCES vendedores(id),
  desde         TEXT NOT NULL,                -- '2000-01-01' = desde siempre
  hasta         TEXT,                         -- NULL = vigente
  comision_pct  REAL,                         -- NULL = usa el % del vendedor
  usuario       TEXT,
  creado_at     TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_cv_cliente ON clientes_vendedores(cliente_id, desde);

-- ============================================================================
-- Costos de la empresa (08/10/2026). Ver db/index.js migrateCostos().
-- ============================================================================
CREATE TABLE IF NOT EXISTS costos_categorias (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre     TEXT NOT NULL UNIQUE,
  orden      INTEGER NOT NULL DEFAULT 100,
  oficina    INTEGER NOT NULL DEFAULT 0,   -- 1 = la puede cargar cualquier empleado
  automatica TEXT,                         -- 'iibb' = la llena el sistema desde las facturas
  activa     INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS costos (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  mes            TEXT NOT NULL,                 -- 'YYYY-MM'
  categoria_id   INTEGER NOT NULL REFERENCES costos_categorias(id),
  detalle        TEXT NOT NULL,
  monto          REAL NOT NULL,
  moneda         TEXT NOT NULL CHECK (moneda IN ('ARS', 'USD')),
  fijo           INTEGER NOT NULL DEFAULT 0,    -- se copia al mes siguiente como por_confirmar
  estado         TEXT NOT NULL DEFAULT 'confirmado' CHECK (estado IN ('confirmado', 'por_confirmar')),
  nota           TEXT,
  origen_id      INTEGER,                       -- el costo del mes anterior del que se copió
  creado_por     INTEGER REFERENCES usuarios(id),
  creado_en      TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  confirmado_por INTEGER REFERENCES usuarios(id),
  confirmado_en  TEXT
);
CREATE INDEX IF NOT EXISTS idx_costos_mes ON costos(mes);

CREATE TABLE IF NOT EXISTS costos_meses (
  mes            TEXT PRIMARY KEY,
  tc             REAL,                          -- dólar del mes elegido a mano
  tc_fuente      TEXT,
  actualizado_en TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- ============================================================================
-- Aumentos de tarifa por cliente (20/10/2026). Ver db/index.js migrateTarifaAumentos() y
-- services/aumento-tarifa.service.js: un % aplicado al general, a las celdas de las tres
-- matrices y a los precios por kilo, con la foto de antes/después para deshacer.
-- ============================================================================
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
  revertido_por TEXT,
  -- Agregadas a schema.sql el 14/12/2026 (ya estaban en la base por migración):
  revertido_nota TEXT
);
CREATE INDEX IF NOT EXISTS idx_tarifa_aumentos_cliente ON tarifa_aumentos(cliente_id, id);


-- ════════════════════════════════════════════════════════════════════════════════
-- Tablas e índices que las migraciones ya creaban y faltaban acá (14/12/2026).
-- Copiados tal cual de la base (sqlite_master). Ver backend/scripts/check-schema.js.
-- ════════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS cliente_cuentas (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id     INTEGER NOT NULL REFERENCES clientes(id),
      cuit           TEXT NOT NULL UNIQUE,
      nombre         TEXT,
      origen         TEXT,
      vinculada_por  TEXT,
      creado_at      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

CREATE TABLE IF NOT EXISTS "envio_cargos" (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      envio_id       INTEGER REFERENCES envios(id) ON DELETE CASCADE,
      cliente_id     INTEGER REFERENCES clientes(id) ON DELETE CASCADE,
      guia_texto     TEXT,
      adjunto_nombre TEXT,
      adjunto        BLOB,
      tipo           TEXT NOT NULL,
      label          TEXT NOT NULL,
      monto          REAL NOT NULL,
      origen         TEXT NOT NULL DEFAULT 'manual' CHECK (origen IN ('manual','impuestos_ddp')),
      fecha          TEXT NOT NULL,
      creado_por     TEXT,
      creado_at      TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      liquidacion_id INTEGER REFERENCES liquidaciones(id) ON DELETE SET NULL,
      anulado_at     TEXT,
      anulado_por    TEXT, externo INTEGER NOT NULL DEFAULT 0, solo_costo INTEGER NOT NULL DEFAULT 0,
      CHECK (envio_id IS NOT NULL OR cliente_id IS NOT NULL)
    );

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

CREATE TABLE IF NOT EXISTS integraciones_estado (
      clave          TEXT PRIMARY KEY,
      valor          TEXT,
      actualizado_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

CREATE TABLE IF NOT EXISTS liquidacion_conceptos (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      liquidacion_id INTEGER NOT NULL REFERENCES liquidaciones(id) ON DELETE CASCADE,
      concepto       TEXT NOT NULL,
      monto          REAL NOT NULL,
      created_at     TEXT DEFAULT (datetime('now','localtime'))
    );

CREATE TABLE IF NOT EXISTS migraciones_una_vez (
    clave TEXT PRIMARY KEY, hecho_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));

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

-- Links de pago de Mercado Pago (17/12/2026): un link con el monto ya cargado que la oficina
-- le manda al cliente. Cuando el cliente paga, el cobro entra a pagos_entrantes ya con su cliente.
CREATE TABLE IF NOT EXISTS mp_links (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id     INTEGER NOT NULL REFERENCES clientes(id),
      libro          TEXT NOT NULL CHECK (libro IN ('CF','SF')),
      importe        REAL NOT NULL,
      tc             REAL,
      importe_ars    REAL NOT NULL,
      referencia     TEXT,
      preferencia_id TEXT,
      url            TEXT,
      vence          TEXT,
      entrante_id    INTEGER REFERENCES pagos_entrantes(id),
      pagado_at      TEXT,
      creado_por     TEXT,
      creado_at      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
CREATE INDEX IF NOT EXISTS idx_mp_links_cliente ON mp_links(cliente_id, creado_at);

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

CREATE TABLE IF NOT EXISTS salud_corridas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    corrida_en TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    rojo INTEGER NOT NULL DEFAULT 0,
    ambar INTEGER NOT NULL DEFAULT 0,
    error INTEGER NOT NULL DEFAULT 0,
    rojos_json TEXT
  );

CREATE TABLE IF NOT EXISTS clientes_uniones (
    id INTEGER PRIMARY KEY AUTOINCREMENT, origen_id INTEGER NOT NULL, origen_nombre TEXT, origen_cuit TEXT,
    destino_id INTEGER NOT NULL, detalle TEXT, usuario TEXT, fecha TEXT NOT NULL DEFAULT (datetime('now','localtime')));

CREATE INDEX IF NOT EXISTS idx_cc_comprobantes_rs ON cc_comprobantes(razon_social_id);
CREATE INDEX IF NOT EXISTS idx_envio_cargos_cliente ON envio_cargos(cliente_id);
CREATE INDEX IF NOT EXISTS idx_envio_cargos_envio ON envio_cargos(envio_id);
CREATE INDEX IF NOT EXISTS idx_envio_cargos_liq ON envio_cargos(liquidacion_id);
CREATE INDEX IF NOT EXISTS idx_facturas_numero        ON facturas_cargadas(numero_factura);
CREATE INDEX IF NOT EXISTS idx_hist_cliente ON envios_historicos(cliente_id);
CREATE INDEX IF NOT EXISTS idx_hist_fecha ON envios_historicos(fecha);
CREATE INDEX IF NOT EXISTS idx_liquidacion_conceptos_liq ON liquidacion_conceptos(liquidacion_id);
CREATE INDEX IF NOT EXISTS idx_pagos_entrantes_estado ON pagos_entrantes(estado, fecha);
CREATE INDEX IF NOT EXISTS idx_pdv_pedidos_creado ON pdv_pedidos(creado_en);
