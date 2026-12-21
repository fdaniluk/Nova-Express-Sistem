const API_BASE = `${window.location.origin}/api`;

async function request(path, options = {}) {
  const url = `${API_BASE}${path}`;
  const config = {
    headers: {},
    ...options,
  };

  if (config.body && !(config.body instanceof FormData)) {
    config.headers['Content-Type'] = 'application/json';
    config.body = JSON.stringify(config.body);
  }

  let res;
  try {
    res = await fetch(url, config);
  } catch {
    // Sin red o con el servidor caído, fetch tira "Failed to fetch" (en inglés y técnico)
    // y las pantallas lo mostraban tal cual (29/09/2026).
    throw new Error('No hay conexión con el servidor. Revisá internet y probá de nuevo.');
  }
  if (res.status === 401 && !path.startsWith('/auth/')) {
    location.replace('/pages/login.html');
    throw new Error('Sesión expirada');
  }
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    let errores = null;
    let borradores = null;
    let puedeForzar = false;
    let codigo = null;
    try {
      const data = await res.json();
      msg = data.error || msg;
      // Guías (16/09): UPS no aceptó el void, pero la guía se puede anular solo en el sistema.
      puedeForzar = data.puede_forzar === true;
      // Guías: la API devuelve la lista de lo que falta / lo que dijo UPS.
      if (Array.isArray(data.errores) && data.errores.length) errores = data.errores;
      // Liquidaciones (pendiente 52): el 409 de crear trae los borradores que ya tienen esos envíos.
      if (Array.isArray(data.borradores) && data.borradores.length) borradores = data.borradores;
      // Liquidaciones (05/11): el 409 de confirmar dice por qué (borrador_desactualizado).
      if (data.codigo) codigo = data.codigo;
    } catch {
      /* ignore */
    }
    // El código HTTP viaja con el error: hay pantallas que deciden por él (la carga
    // de facturas en lote distingue un 409 "ya estaba cargada" de un error real).
    const err = new Error(msg);
    err.status = res.status;
    if (errores) err.errores = errores;
    if (borradores) err.borradores = borradores;
    if (puedeForzar) err.puede_forzar = true;
    if (codigo) err.codigo = codigo;
    throw err;
  }

  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) return res.json();
  return res.blob();
}

const api = {
  get: (path) => request(path),
  post: (path, body) => request(path, { method: 'POST', body }),
  put: (path, body) => request(path, { method: 'PUT', body }),
  patch: (path, body) => request(path, { method: 'PATCH', body }),
  delete: (path) => request(path, { method: 'DELETE' }),

  clientes: {
    // Sin parámetros trae SOLO los activos (los selectores de todo el sistema). La
    // pantalla de Clientes pide { todos: 1 } para ver también a los inactivos (17/09).
    listar: (params) => {
      const q = params ? new URLSearchParams(params).toString() : '';
      return api.get(`/clientes${q ? `?${q}` : ''}`);
    },
    obtener: (id) => api.get(`/clientes/${id}`),
    crear: (data) => api.post('/clientes', data),
    actualizar: (id, data) => api.put(`/clientes/${id}`, data),
    activar: (id, activo = true) => api.put(`/clientes/${id}/activo`, { activo }),
    eliminar: (id) => api.delete(`/clientes/${id}`),
    perfil: (id) => api.get(`/clientes/${id}/perfil`),
    // Cargos sin envío (30/10): extracargos de guías que no están en el sistema.
    cargos: (id) => api.get(`/clientes/${id}/cargos`),
    agregarCargo: (id, formData) => request(`/clientes/${id}/cargos`, { method: 'POST', body: formData }),
    anularCargo: (id, cargoId) => api.delete(`/clientes/${id}/cargos/${cargoId}`),
    // Unir clientes duplicados (admin). El origen desaparece; todo pasa al destino.
    duplicados: () => api.get('/clientes/duplicados'),
    unirPreview: (origenId, destinoId) => api.post(`/clientes/${origenId}/unir/preview`, { destino_id: destinoId }),
    unir: (origenId, destinoId) => api.post(`/clientes/${origenId}/unir`, { destino_id: destinoId }),
  },

  envios: {
    listar: (params) => {
      const q = new URLSearchParams(params).toString();
      return api.get(`/envios${q ? `?${q}` : ''}`);
    },
    obtener: (id) => api.get(`/envios/${id}`),
    crear: (data) => api.post('/envios', data),
    actualizar: (id, data) => api.put(`/envios/${id}`, data),
    calcularPesos: (data) => api.post('/envios/calcular-pesos', data),
    importar: (file) => {
      const fd = new FormData();
      fd.append('archivo', file);
      return request('/envios/importar', { method: 'POST', body: fd });
    },
  },

  liquidaciones: {
    pendientes: (params) => {
      const q = new URLSearchParams(params).toString();
      return api.get(`/liquidaciones/pendientes${q ? `?${q}` : ''}`);
    },
    preview: (data) => api.post('/liquidaciones/preview', data),
    crear: (data) => api.post('/liquidaciones', data),
    cotizar: (data) => api.post('/liquidaciones/cotizar', data),
    // `envio_ids` es la selección que la pantalla está mostrando: el backend la compara
    // con el borrador y rechaza con 409 si difieren (el "borrador pegado").
    confirmar: (id, envio_ids, formato) => request(`/liquidaciones/${id}/confirmar`, { method: 'PATCH', body: (envio_ids || formato) ? { ...(envio_ids ? { envio_ids } : {}), ...(formato ? { formato } : {}) } : undefined }),
    eliminarBorrador: (id) => api.delete(`/liquidaciones/${id}`),
    anular: (id, motivo) => request(`/liquidaciones/${id}/anular`, { method: 'POST', body: { motivo } }),
    obtener: (id) => api.get(`/liquidaciones/${id}`),
    listar: (params) => {
      const q = new URLSearchParams(params).toString();
      return api.get(`/liquidaciones${q ? `?${q}` : ''}`);
    },
    obtener: (id) => api.get(`/liquidaciones/${id}`),
    exportarUrl: (id) => `${API_BASE}/liquidaciones/${id}/export`,
    // PDF de la liquidación (04/11/2026): mismo documento que el Excel.
    exportarPdfUrl: (id) => `${API_BASE}/liquidaciones/${id}/export.pdf`,
  },

  configuracion: {
    fuel: () => api.get('/configuracion/fuel'),
    actualizarFuel: (courier, fuel_pct) =>
      api.put(`/configuracion/fuel/${courier}`, { fuel_pct }),
    historialFuel: (courier) => {
      const q = courier ? `?courier=${courier}` : '';
      return api.get(`/configuracion/fuel/historial${q}`);
    },
    umbral: () => api.get('/configuracion/umbral'),
    actualizarUmbral: (courier, ganancia_minima_pct) =>
      api.put(`/configuracion/umbral/${courier}`, { ganancia_minima_pct }),
    historialUmbral: (courier) => {
      const q = courier ? `?courier=${courier}` : '';
      return api.get(`/configuracion/umbral/historial${q}`);
    },
    margenObjetivo: () => api.get('/configuracion/margen-objetivo'),
    actualizarMargenObjetivo: (margen_objetivo_pct) => api.put('/configuracion/margen-objetivo', { margen_objetivo_pct }),
    // Cotizador de la web pública (11/12/2026).
    cotizadorWeb: () => api.get('/configuracion/cotizador-web'),
    // `ganancias` = { ganancia_pct, ganancia_20_50_pct, ganancia_mas_50_pct } (por tramos de peso).
    actualizarCotizadorWeb: (ganancias) => api.put('/configuracion/cotizador-web', ganancias),
    probarCotizadorWeb: (datos) => api.post('/configuracion/cotizador-web/probar', datos),
    proforma: () => api.get('/configuracion/proforma'),
    actualizarProforma: (proforma_proximo) => api.put('/configuracion/proforma', { proforma_proximo }),
    corte: () => api.get('/configuracion/corte'),
    actualizarCorte: (fecha_corte_control) => api.put('/configuracion/corte', { fecha_corte_control }),
    tolerancias: () => api.get('/configuracion/tolerancias'),
    actualizarTolerancias: (
      courier, tolerancia_peso_pct, tolerancia_costo_pct,
      tolerancia_costo_usd, tolerancia_peso_kg
    ) =>
      api.put(`/configuracion/tolerancias/${courier}`, {
        tolerancia_peso_pct,
        tolerancia_costo_pct,
        tolerancia_costo_usd,
        tolerancia_peso_kg,
      }),
  },
};

// Razones sociales del cliente (varios CUIT / facturar a un tercero), 24/09/2026.
api.clientes.razonesSociales = {
  listar: (clienteId) => api.get(`/clientes/${clienteId}/razones-sociales`),
  crear: (clienteId, data) => api.post(`/clientes/${clienteId}/razones-sociales`, data),
  editar: (rid, data) => api.put(`/clientes/razones-sociales/${rid}`, data),
  mover: (rid, clienteDestinoId) => api.post(`/clientes/razones-sociales/${rid}/mover`, { cliente_id: clienteDestinoId }),
};

api.clientes.direcciones = {
  listar: (clienteId) => api.get(`/clientes/${clienteId}/direcciones`),
  agregar: (clienteId, dir) =>
    api.post(`/clientes/${clienteId}/direcciones`, { direccion: dir }),
  borrar: (clienteId, dirId) =>
    api.delete(`/clientes/${clienteId}/direcciones/${dirId}`),
};

// Libreta de destinatarios del cliente (guías, etapa 1).
api.clientes.destinatarios = {
  listar: (clienteId, todos) => api.get(`/clientes/${clienteId}/destinatarios${todos ? '?todos=1' : ''}`),
  crear: (clienteId, data) => api.post(`/clientes/${clienteId}/destinatarios`, data),
  actualizar: (clienteId, destId, data) => api.put(`/clientes/${clienteId}/destinatarios/${destId}`, data),
  borrar: (clienteId, destId) => api.delete(`/clientes/${clienteId}/destinatarios/${destId}`),
};
// Módulo Guías (etapa 2).
api.guias = {
  configuracion: () => api.get('/guias/configuracion'),
  listar: (params) => {
    const q = new URLSearchParams(params || {}).toString();
    return api.get(`/guias${q ? `?${q}` : ''}`);
  },
  pendientes: () => api.get('/guias/pendientes'),
  borradores: {
    listar: () => api.get('/guias/borradores'),
    guardar: (datos, titulo, id) => (id ? api.put(`/guias/borradores/${id}`, { datos, titulo }) : api.post('/guias/borradores', { datos, titulo })),
    borrar: (id) => api.delete(`/guias/borradores/${id}`),
  },
  obtener: (id) => api.get(`/guias/${id}`),
  emitir: (data) => api.post('/guias', data),
  actualizar: (id, data) => api.put(`/guias/${id}`, data),
  anular: (id, nota, soloSistema = false) => api.post(`/guias/${id}/anular`, { nota, solo_sistema: soloSistema }),
  etiquetaUrl: (id, formato) => `${API_BASE}/guias/${id}/etiqueta.html?formato=${formato || 'a4'}`,
  etiquetaPdfUrl: (id, giro) => `${API_BASE}/guias/${id}/etiqueta.pdf${giro ? '?giro=180' : ''}`,
  etiquetaZplUrl: (id, o = {}) => `${API_BASE}/guias/${id}/etiqueta.zpl?${o.b64 ? 'b64=1&' : ''}${o.giro180 ? 'giro=180' : ''}`,
  etiquetaGifUrl: (id, bulto) => `${API_BASE}/guias/${id}/etiqueta.gif${bulto ? `?bulto=${bulto}` : ''}`,
  proformaUrl: (id) => `${API_BASE}/guias/${id}/proforma.html`,
  proformaUpsUrl: (id) => `${API_BASE}/guias/${id}/proforma-ups.pdf`,
  leerProformaExcel: (formData) => request('/guias/proforma-excel', { method: 'POST', body: formData }),
};
// Perfiles de remitente del cliente (la ficha primero, id null).
api.clientes.remitentes = {
  listar: (clienteId, todos) => api.get(`/clientes/${clienteId}/remitentes${todos ? '?todos=1' : ''}`),
  crear: (clienteId, data) => api.post(`/clientes/${clienteId}/remitentes`, data),
  actualizar: (clienteId, remId, data) => api.put(`/clientes/${clienteId}/remitentes/${remId}`, data),
  borrar: (clienteId, remId) => api.delete(`/clientes/${clienteId}/remitentes/${remId}`),
};

api.clientes.profit = {
  matriz: (id, servicio, tipo) => {
    const q = new URLSearchParams({ servicio, tipo }).toString();
    return api.get(`/clientes/${id}/profit-matrix?${q}`);
  },
  guardar: (id, body) => api.put(`/clientes/${id}/profit-matrix`, body),
  // api.delete no acepta body; se usa request() directo para enviar las coordenadas.
  borrar: (id, body) => request(`/clientes/${id}/profit-matrix`, { method: 'DELETE', body }),
  // Vacía la matriz entera de un servicio/tipo ({ servicio, tipo, tabla: 'profit'|'kg' }).
  vaciar: (id, body) => request(`/clientes/${id}/profit-matrix/todo`, { method: 'DELETE', body }),
  // Resuelve la tarifa de VENTA del cliente. Devuelve { modo, profitPct, precioKg,
  // origen, advertencia, fuelPctPropio }: el backend decide solo si ese cliente cobra
  // por porcentaje o por precio por kilo.
  resolver: (id, params) => {
    const q = new URLSearchParams(params).toString();
    return api.get(`/clientes/${id}/profit-resolve?${q}`);
  },
};

// Aumento de tarifa en bloque (20/10/2026): un % sobre el general, las celdas de las tres
// matrices y los precios por kilo. preview no escribe; aplicar graba y registra; revertir
// deshace el último.
api.clientes.aumento = {
  preview: (id, body) => api.post(`/clientes/${id}/tarifa-aumento/preview`, body),
  aplicar: (id, body) => api.post(`/clientes/${id}/tarifa-aumento`, body),
  historial: (id) => api.get(`/clientes/${id}/tarifa-aumento`),
  planDeshacer: (id, aid) => api.get(`/clientes/${id}/tarifa-aumento/${aid}/deshacer`),
  revertir: (id, aid, parcial) => api.post(`/clientes/${id}/tarifa-aumento/${aid}/revertir`, parcial ? { parcial: true } : {}),
};

// Tarifa en USD por kilo, para los clientes con modo_tarifa = 'por_kg'.
api.clientes.tarifaKg = {
  matriz: (id, servicio, tipo) => {
    const q = new URLSearchParams({ servicio, tipo }).toString();
    return api.get(`/clientes/${id}/tarifa-kg?${q}`);
  },
  guardar: (id, body) => api.put(`/clientes/${id}/tarifa-kg`, body),
  borrar: (id, body) => request(`/clientes/${id}/tarifa-kg`, { method: 'DELETE', body }),
};

// El tarifario que se le manda AL CLIENTE. Solo lectura; el servidor devuelve precios de
// venta ya resueltos (nunca costos ni margenes). `qs` son las opciones del panel.
api.clientes.tarifario = (id, qs) => api.get(`/clientes/${id}/tarifario?${qs}`);
api.clientes.tarifarioExcelUrl = (id, qs) => `${API_BASE}/clientes/${id}/tarifario.xlsx?${qs}`;
// Emitir = generar la grilla Y dejarla registrada (quien, cuando, y la hoja completa).
api.clientes.tarifarioEmitir = (id, opciones) => api.post(`/clientes/${id}/tarifario/emitir`, opciones);
api.clientes.tarifarioEmitidos = (id) => api.get(`/clientes/${id}/tarifario/emitidos`);
// Lo del tarifario que no cuelga de un cliente: presets del panel y emisiones por id.
api.tarifario = {
  emitido: (id) => api.get(`/tarifario/emitidos/${id}`),
  presets: () => api.get('/tarifario/presets'),
  guardarPreset: (nombre, opciones) => api.put('/tarifario/presets', { nombre, opciones }),
  borrarPreset: (id) => api.delete(`/tarifario/presets/${id}`),
};

// Tramos de peso del cliente. Los usan las DOS matrices: la de porcentaje y la de kilo.
// Un cliente sin tramos propios hereda los por defecto; la respuesta dice cual es el caso.
api.clientes.tramos = {
  obtener: (id) => api.get(`/clientes/${id}/tramos`),
  guardar: (id, tramos) => api.put(`/clientes/${id}/tramos`, { tramos }),
  // Paso de la tarifa (29/09): 5 (general) / 1 / 0,5 kg. Rearma la matriz sin mover precios.
  paso: (id, paso, hasta) => api.put(`/clientes/${id}/tramos/paso`, { paso, hasta }),
};

api.dashboard = {
  // Rediseño 10/09/2026: todo el dashboard en una llamada; `q` es el query string armado.
  analitica: (q) => api.get(`/dashboard/analitica${q ? `?${q}` : ''}`),
  // Detalle de una tarjeta (15/10/2026): los envíos que componen el número.
  detalle: (q) => api.get(`/dashboard/detalle?${q}`),
  analiticaExcelUrl: (q) => `${API_BASE}/dashboard/analitica.xlsx${q ? `?${q}` : ''}`,
};

api.pickups = {
  listar: (desde, hasta) => api.get(`/pickups?desde=${desde}&hasta=${hasta}`),
  crear: (data) => api.post('/pickups', data),
  editar: (id, data) => api.put(`/pickups/${id}`, data),
  borrar: (id) => api.delete(`/pickups/${id}`),
  confirmar: (id, data) => api.patch(`/pickups/${id}`, data),
  orden: (id, orden_manual) => api.patch(`/pickups/${id}/orden`, { orden_manual }),
};

api.operaciones = {
  delDia: (fecha) => api.get(`/operaciones?fecha=${fecha}`),
  actualizarEnvio: (id, data) => request(`/operaciones/envios/${id}`, { method: 'PATCH', body: data }),
  actualizarPickup: (id, data) => request(`/operaciones/pickups/${id}`, { method: 'PATCH', body: data }),
  // Envios SIN pickup (impo y parecidos): tarjetas propias de operaciones, que la
  // pantalla de Pickups nunca muestra.
  crearSuelto: (data) => api.post('/operaciones/sueltos', data),
  borrarSuelto: (id) => api.delete(`/operaciones/sueltos/${id}`),
};

api.salidas = {
  listar: (params) => {
    const q = params ? new URLSearchParams(params).toString() : '';
    return api.get(`/salidas${q ? `?${q}` : ''}`);
  },
  actualizar: (id, data) => request(`/salidas/${id}`, { method: 'PATCH', body: data }),
  recalcular: (id, data) => request(`/salidas/${id}/recalcular`, { method: 'POST', body: data }),
  actualizarBulto: (id, data) => request(`/salidas/bultos/${id}`, { method: 'PATCH', body: data }),
  actualizarEstadoBultoUnico: (envioId, data) =>
    request(`/salidas/envios/${envioId}/estado-bulto-unico`, { method: 'PATCH', body: data }),
  eliminar: (id) => request(`/salidas/${id}`, { method: 'DELETE' }),
  // NO VOLO: marcar / desmarcar un envio que no salio. no_volo: 1 marca, 0 deshace.
  noVolo: (id, noVolo) =>
    request(`/salidas/${id}/no-volo`, { method: 'PATCH', body: { no_volo: noVolo ? 1 : 0 } }),
  // Cargos posteriores (25/09/2026): extracargos después de cargado el envío.
  cargos: (id) => api.get(`/salidas/${id}/cargos`),
  agregarCargo: (id, data) => request(`/salidas/${id}/cargos`, { method: 'POST', body: data }),
  anularCargo: (id, cargoId) => request(`/salidas/${id}/cargos/${cargoId}`, { method: 'DELETE' }),
  anomalias: (id) => request(`/salidas/${id}/anomalias`),
};

api.tracking = {
  ups: (guia) => api.get(`/tracking/ups/${encodeURIComponent(guia)}`),
  dhl: (guia) => api.get(`/tracking/dhl/${encodeURIComponent(guia)}`),
};

api.cobrosPickup = {
  listar: (filtros = {}) => {
    const params = {};
    if (filtros.cliente_id) params.cliente_id = filtros.cliente_id;
    if (filtros.desde) params.desde = filtros.desde;
    if (filtros.hasta) params.hasta = filtros.hasta;
    const q = new URLSearchParams(params).toString();
    return api.get(`/cobros-pickup${q ? `?${q}` : ''}`);
  },
  crear: (data) => api.post('/cobros-pickup', data),
  actualizar: (id, data) => api.patch(`/cobros-pickup/${id}`, data),
  eliminar: (id) => api.delete(`/cobros-pickup/${id}`),
};

// Costos de la empresa (08/10/2026). Todos ven/cargan los gastos del día a día; con
// ver_costos se ve todo (ver costos.routes.js).
api.costos = {
  mes: (mes) => api.get(`/costos?mes=${encodeURIComponent(mes)}`),
  categorias: (todas) => api.get(`/costos/categorias${todas ? '?todas=1' : ''}`),
  crearCategoria: (data) => api.post('/costos/categorias', data),
  editarCategoria: (id, data) => api.put(`/costos/categorias/${id}`, data),
  tc: (mes) => api.get(`/costos/tc?mes=${encodeURIComponent(mes)}`),
  guardarTc: (mes, tc) => api.put('/costos/tc', { mes, tc }),
  traerFijos: (mes) => api.post('/costos/traer-fijos', { mes }),
  serie: (desde, hasta) => api.get(`/costos/serie?desde=${desde}&hasta=${hasta}`),
  crear: (data) => api.post('/costos', data),
  editar: (id, data) => api.put(`/costos/${id}`, data),
  eliminar: (id) => api.delete(`/costos/${id}`),
  confirmar: (id, monto) => api.post(`/costos/${id}/confirmar`, monto !== undefined ? { monto } : {}),
};

api.facturas = {
  chequear: (file) => {
    const fd = new FormData();
    fd.append('pdf', file);
    return request('/facturas/chequear', { method: 'POST', body: fd });
  },
  cargar: (file, sobreescribir) => {
    const fd = new FormData();
    fd.append('pdf', file);
    fd.append('sobreescribir', sobreescribir ? 'true' : 'false');
    return request('/facturas/cargar', { method: 'POST', body: fd });
  },
  guias: (todo = false) => api.get(`/facturas/guias${todo ? '?todo=1' : ''}`),
  cerrarPeriodo: (hasta) => api.post('/facturas/periodo/cerrar', { hasta }),
  aprobarVarias: (ids) => api.post('/facturas/guias/aprobar', { ids }),
  archivarVarias: (ids) => api.post('/facturas/guias/archivar', { ids }),
  // Guías que el courier facturó y que no tienen envío en el sistema.
  sinEnvio: (todo = false) => api.get(`/facturas/sin-envio${todo ? '?todo=1' : ''}`),
  // Con ids cruza solo las filas elegidas; sin ids, todas.
  cruzarSinEnvio: (ids) => request('/facturas/sin-envio/cruzar', { method: 'POST', body: Array.isArray(ids) ? { ids } : {} }),
  // Percepción de Ingresos Brutos por factura (costo de la empresa, fuera de los envíos).
  percepciones: (desde, hasta) => api.get(`/facturas/percepciones?desde=${desde || ''}&hasta=${hasta || ''}`),
  actualizarEstado: (id, estado_revision) =>
    request(`/facturas/guias/${id}/estado`, { method: 'PATCH', body: { estado_revision } }),
};

// Panel de salud. Solo lectura: no hay POST/PATCH/DELETE a proposito.
api.salud = {
  chequear: () => api.get('/salud'),
  // Solo el semaforo, para la franja del Dashboard.
  resumen: () => api.get('/salud/resumen'),
  // Última corrida automática del servidor (04/11/2026): para el contador del menú.
  ultima: () => api.get('/salud/ultima'),
  // Revisión mensual de recargos UPS/DHL: "Ya los revisé" (escribe en Configuración).
  marcarRecargosRevisados: () => api.put('/configuracion/recargos-revisados', {}),
};

// Cotizaciones guardadas y el precio acordado (caso Asaplast). El cotizador no
// persistia nada: sin esto, el precio que el cliente ACEPTO no existia en ningun lado y
// el de Salidas —recalculado con las medidas reales— era el unico que quedaba.
api.cotizaciones = {
  listar: (params) => {
    // OJO: URLSearchParams convierte undefined en el STRING "undefined". Si se le pasa
    // {estado: undefined} el servidor filtra por estado='undefined' y devuelve cero filas
    // sin ningun error a la vista. Se limpian los vacios antes de armar la query.
    const limpio = {};
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') limpio[k] = v;
    });
    const q = new URLSearchParams(limpio).toString();
    return api.get(`/cotizaciones${q ? `?${q}` : ''}`);
  },
  obtener: (id) => api.get(`/cotizaciones/${id}`),
  // Las aceptadas de un cliente que todavia no se usaron en ningun envio.
  aceptadasDe: (clienteId) => api.get(`/cotizaciones/cliente/${clienteId}/aceptadas`),
  // Las de los ultimos N dias corridos (30 por defecto) que la oficina marco para que
  // queden en el historial del cliente. Es lo que muestran Cargar envio y Salidas.
  recientesDe: (clienteId, dias) =>
    api.get(`/cotizaciones/cliente/${clienteId}/recientes${dias ? `?dias=${dias}` : ''}`),
  crear: (data) => api.post('/cotizaciones', data),
  // `servicio` es cual de las opciones eligio el cliente. El TOTAL no viaja: lo saca el
  // servidor de la opcion guardada, asi el precio acordado no se puede tipear.
  aceptar: (id, servicio) => api.post(`/cotizaciones/${id}/aceptar`, { servicio }),
  cambiarEstado: (id, estado) => api.patch(`/cotizaciones/${id}/estado`, { estado }),
  // Que opciones de una guardada viajan al historial del cliente ([{servicio, viaja}]).
  marcar: (id, marcas) => api.patch(`/cotizaciones/${id}/marcas`, { marcas }),
  editar: (id, data) => api.patch(`/cotizaciones/${id}`, data),
  eliminar: (id) => api.delete(`/cotizaciones/${id}`),
};

// Links de cotizacion para clientes (la puerta publica). Esta parte es la de OFICINA,
// con sesion; la cara publica va directo por fetch a /api/publico y no pasa por aca.
api.cotizadorLinks = {
  deCliente: (clienteId) => api.get(`/cotizador-links/cliente/${clienteId}`),
  crear: (data) => api.post('/cotizador-links', data),
  darDeBaja: (id) => api.post(`/cotizador-links/${id}/baja`),
};

// El asistente de la oficina (14/09/2026). Misma sesion, mismas reglas.
// Consultas de la publicidad (14/10/2026): las que entran por el WhatsApp de la pauta.
api.consultas = {
  listar: (estado) => api.get(`/consultas${estado ? `?estado=${encodeURIComponent(estado)}` : ''}`),
  resumen: () => api.get('/consultas/resumen'),
  obtener: (id) => api.get(`/consultas/${id}`),
  responder: (id, texto) => api.post(`/consultas/${id}/responder`, { texto }),
  estado: (id, estado, motivo) => api.post(`/consultas/${id}/estado`, { estado, motivo }),
  reglas: () => api.get('/consultas/reglas'),
  guardarReglas: (texto) => api.put('/consultas/reglas', { texto }),
  simular: (telefono, texto, nombre) => api.post('/consultas/simular', { telefono, texto, nombre }),
};

api.bot = {
  estado: () => api.get('/bot/estado'),
  mensaje: (texto, conversacion_id) => api.post('/bot/mensaje', { texto, conversacion_id: conversacion_id || null }),
  conversaciones: () => api.get('/bot/conversaciones'),
  conversacion: (id) => api.get(`/bot/conversaciones/${id}`),
  // Telefonos vinculados: el codigo sale de aca y viaja por el canal.
  vinculos: () => api.get('/bot/vinculos'),
  vincular: (canal, etiqueta) => api.post('/bot/vinculos', { canal, etiqueta }),
  desvincular: (id) => api.delete(`/bot/vinculos/${id}`),
  // El simulador: el servidor fuerza canal 'prueba' y el telefono del usuario logueado.
  simular: (texto) => api.post('/bot/simular', { texto }),
};

// Cobranzas: cuenta corriente por cliente (dos libros: CF pesos / SF dólares). Solo lectura por ahora.
api.cobranzas = {
  saldos: ({ libro, tipo_cobro, todos } = {}) => {
    const q = new URLSearchParams();
    if (libro) q.set('libro', libro);
    if (tipo_cobro) q.set('tipo_cobro', tipo_cobro);
    if (todos) q.set('todos', '1');
    const qs = q.toString();
    return api.get(`/cobranzas/saldos${qs ? '?' + qs : ''}`);
  },
  pendientes: (clienteId) => api.get(`/cobranzas/clientes/${clienteId}/pendientes`),
  historial: (clienteId, { libro, desde, hasta, anulados } = {}) => {
    const q = new URLSearchParams();
    if (libro) q.set('libro', libro);
    if (desde) q.set('desde', desde);
    if (hasta) q.set('hasta', hasta);
    if (anulados) q.set('anulados', '1');
    const qs = q.toString();
    return api.get(`/cobranzas/clientes/${clienteId}/historial${qs ? '?' + qs : ''}`);
  },
  // Pagos (entrega 3): multipart con `datos` (JSON) + un archivo por comprobante.
  cargarPago: (formData) => request('/cobranzas/pagos', { method: 'POST', body: formData }),
  pagosCliente: (clienteId, eliminados) => api.get(`/cobranzas/clientes/${clienteId}/pagos${eliminados ? '?eliminados=1' : ''}`),
  bandeja: () => api.get('/cobranzas/pagos/bandeja'),
  confirmarPago: (id) => api.post(`/cobranzas/pagos/${id}/confirmar`, {}),
  eliminarPago: (id, motivo) => api.post(`/cobranzas/pagos/${id}/eliminar`, { motivo }),
  // Pagos que entraron solos (Mercado Pago; después Galicia)
  entrantes: (estado) => api.get(`/cobranzas/entrantes${estado ? `?estado=${estado}` : ''}`),
  guardarPlazos: (plazos) => api.post('/cobranzas/plazos', { plazos }),
  reclamos: (clienteId) => api.get(`/cobranzas/clientes/${clienteId}/reclamos`),
  crearReclamo: (clienteId, datos) => api.post(`/cobranzas/clientes/${clienteId}/reclamos`, datos),
  observaciones: (clienteId) => api.get(`/cobranzas/clientes/${clienteId}/observaciones`),
  crearObservacion: (clienteId, texto) => api.post(`/cobranzas/clientes/${clienteId}/observaciones`, { texto }),
  marcarObservacion: (id, hecha) => api.post(`/cobranzas/observaciones/${id}/hecha`, { hecha }),
  gecomEstado: () => api.get('/cobranzas/gecom-estado'),
  cheques: (clienteId) => api.get(`/cobranzas/cheques${clienteId ? `?cliente=${clienteId}` : ''}`),
  acreditarCheque: (id) => api.post(`/cobranzas/cheques/${id}/acreditar`, {}),
  rebotarCheque: (id) => api.post(`/cobranzas/cheques/${id}/rebotar`, {}),
  notaCredito: (comprobanteId, datos) => api.post(`/cobranzas/comprobantes/${comprobanteId}/nota-credito`, datos),
  aplicarCredito: (creditoId, imputaciones) => api.post(`/cobranzas/creditos/${creditoId}/aplicar`, { imputaciones }),
  aplicaciones: (clienteId) => api.get(`/cobranzas/clientes/${clienteId}/aplicaciones`),
  deshacerAplicacion: (id) => api.post(`/cobranzas/aplicaciones/${id}/deshacer`, {}),
  linkPago: (clienteId) => api.get(`/cobranzas/clientes/${clienteId}/link-pago`),
  crearLinkPago: (clienteId, datos) => api.post(`/cobranzas/clientes/${clienteId}/link-pago`, datos),
  sincronizarEntrantes: () => api.post('/cobranzas/entrantes/sincronizar', {}),
  pasarEntrante: (id) => api.post(`/cobranzas/entrantes/${id}/pasar`, {}),
  clienteEntrante: (id, clienteId) => api.post(`/cobranzas/entrantes/${id}/cliente`, { cliente_id: Number(clienteId) }),
  descartarEntrante: (id, motivo) => api.post(`/cobranzas/entrantes/${id}/descartar`, { motivo }),
  reabrirEntrante: (id) => api.post(`/cobranzas/entrantes/${id}/reabrir`, {}),
  anularNotaCredito: (id, motivo) => api.post(`/cobranzas/notas-credito/${id}/anular`, { motivo }),
};

// Comisiones por vendedor (24/09/2026). Solo admin.
api.comisiones = {
  vendedores: () => api.get('/comisiones/vendedores'),
  crearVendedor: (data) => api.post('/comisiones/vendedores', data),
  editarVendedor: (id, data) => api.put(`/comisiones/vendedores/${id}`, data),
  clientes: () => api.get('/comisiones/clientes'),
  historial: (clienteId) => api.get(`/comisiones/clientes/${clienteId}/historial`),
  asignar: (clienteId, data) => api.put(`/comisiones/clientes/${clienteId}`, data),
  deshacer: (clienteId) => api.delete(`/comisiones/clientes/${clienteId}/vigente`),
  meses: () => api.get('/comisiones/meses'),
  resumen: (mes, tc) => api.get(`/comisiones/resumen?mes=${mes}${tc ? `&tc=${tc}` : ''}`),
  detalle: (mes, vendedor) => api.get(`/comisiones/detalle?mes=${mes}${vendedor != null ? `&vendedor=${vendedor}` : ''}`),
};

window.NovaAPI = api;
