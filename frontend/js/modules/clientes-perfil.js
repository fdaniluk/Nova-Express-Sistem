(function () {
  const alertBox = document.getElementById('alert-box');
  const params = new URLSearchParams(window.location.search);
  const clienteId = params.get('id');
  const btnCC = document.getElementById('btn-cuenta-corriente');
  if (btnCC && clienteId) btnCC.href = `cobranzas.html?cliente=${clienteId}`;

  let clienteData = null;
  let enEdicion = false;
  let guiasCliente = [];

  // Todo lo que viene de la base pasa por acá antes de ir al HTML (17/09): una razón
  // social con comilla doble rompía el input del perfil y guardaba el nombre cortado.
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function init() {
    if (!clienteId) {
      document.getElementById('info-grid').innerHTML =
        '<p class="alert alert-error">No se especificó un cliente.</p>';
      return;
    }
    try {
      const perfil = await NovaAPI.clientes.perfil(clienteId);
      clienteData = perfil.cliente;
      guiasCliente = perfil.guias || [];
      renderCabecera(clienteData);
      renderInfoGrid(clienteData);
      renderStats(perfil.stats, perfil.guias);
      renderChart(perfil.utilidad_mensual);
      renderGuias(perfil.guias);
      renderResumenTarifas(clienteData);
      bindEdicion();
      bindDirecciones();
      bindRazones();
      bindTarifas();
      bindAumento();
      bindTarifario();
      bindLinks();
      bindCotizaciones();
      bindBuscadorEnvios();
      // Lo demás se pide EN PARALELO (antes era una cascada: perfil → direcciones → links →
      // cotizaciones, una atrás de otra).
      await Promise.all([cargarDirecciones(), cargarLinks(), cargarCotizacionesCliente(), cargarLibretas(), cargarRazones()]);
    } catch (err) {
      NovaUtils.showAlert(alertBox, 'Error al cargar perfil: ' + err.message);
    }
  }

  // ── Cabecera: nombre, razón social, chips y acciones ─────────────────────────

  function margenDe(c) {
    const pct = Number(c.tarifa_pct) || 0;
    // "+ matriz" solo si alguna celda cobra DISTINTO del general y está vigente (28/10):
    // con todas las celdas iguales al general el cliente cobra un solo %.
    const celdas = Number(c.matriz_distintas) || 0;
    const kg = Number(c.kg_celdas) || 0;
    // Solo si tiene precios por kilo CARGADOS: el modo del cliente es una marca vieja que
    // no cobra nada (Arenasa decía "por kilo" sin tener ninguno, 20/10).
    if (kg > 0) return { texto: 'por kilo', clase: 'kg' };
    if (celdas > 0) return { texto: `${pct} % + matriz`, clase: 'matriz' };
    if (pct > 0) return { texto: `Margen ${pct} %`, clase: 'cobro' };
    return { texto: 'sin margen', clase: 'sin-margen' };
  }

  function iniciales(nombre) {
    const partes = String(nombre || '').trim().split(/\s+/).filter(Boolean);
    return (partes.length >= 2 ? partes[0][0] + partes[1][0] : String(nombre || '?').slice(0, 2)).toUpperCase();
  }

  function renderCabecera(c) {
    const nombre = c.nombre_nova || c.nombre;
    document.title = `${nombre} – Nova Express`;
    document.getElementById('page-title').textContent = nombre;
    document.getElementById('per-avatar').textContent = iniciales(nombre);
    const desde = c.created_at ? new Date(c.created_at).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' }) : '';
    document.getElementById('per-razon').innerHTML = [c.nombre_nova ? esc(c.nombre) : '', c.cuit ? `CUIT ${esc(c.cuit)}` : '', desde ? `cliente desde ${esc(desde)}` : '']
      .filter(Boolean).join(' · ');
    const m = margenDe(c);
    document.getElementById('per-chips').innerHTML = [
      `<span class="cli-chip cobro">${esc(NovaUtils.tipoCobroLabel(c.tipo_cobro))}</span>`,
      c.tipo_facturacion ? `<span class="cli-chip fact">${esc(c.tipo_facturacion)}</span>` : '',
      c.activo ? '<span class="cli-chip activo">Activo</span>' : '<span class="cli-chip inactivo">Inactivo</span>',
      `<span class="cli-chip ${m.clase}">${esc(m.texto)}</span>`,
    ].join('');
    document.getElementById('per-cab').classList.toggle('inactivo', !c.activo);
    document.getElementById('btn-cotizar').href = `cotizador.html?cliente=${c.id}`;
    document.getElementById('btn-cargar-envio').href = `envios.html?cliente=${c.id}`;
  }

  // Resumen de la matriz, arriba de la grilla: "75 % general · 6 celdas propias" por
  // servicio. La grilla completa se abre con "Editar tarifas" (pedido de Felipe: que el
  // número de arriba no mienta cuando la matriz dice otra cosa).
  // Aviso al cambiar el % general de un cliente con matriz (27/10). Mismo texto que en
  // Clientes (clientes.js confirmarCambioGeneral).
  async function confirmarCambioGeneral(c, nuevoPct) {
    if (!c) return true;
    const actual = Number(c.tarifa_pct) || 0;
    if (Number(nuevoPct) === actual) return true;
    const celdas = Number(c.matriz_celdas) || 0;
    const kg = Number(c.kg_celdas) || 0;
    if (!celdas && !kg) return true;
    const que = [celdas ? `${window.NovaUtils.plural(celdas, 'celda', 'celdas')} de %` : null, kg ? `${window.NovaUtils.plural(kg, 'precio', 'precios')} por kilo` : null].filter(Boolean).join(' y ');
    return await NovaUtils.confirmar(`OJO: vas a cambiar el % general de ${c.nombre} de ${actual} % a ${nuevoPct} %.\n\nEste cliente tiene ${que} cargados. Desde ahora manda lo último que se carga: el ${nuevoPct} % va a pisar TODAS esas tarifas (se cobra ${nuevoPct} % en todo) hasta que vuelvas a cargar una celda o un precio por kilo, que ahí vuelve a mandar esa celda.\n\nLas celdas no se borran. ¿Seguir?`);
  }

  function renderResumenTarifas(c) {
    const cont = document.getElementById('tarifas-resumen');
    const extra = document.getElementById('tarifas-extra');
    if (!cont) return;
    const pct = Number(c.tarifa_pct) || 0;
    const celdas = Number(c.matriz_celdas) || 0;
    const kg = Number(c.kg_celdas) || 0;
    const tramos = Number(c.tramos_propios) || 0;
    const vacio = (v) => v === null || v === undefined || v === '';
    // Cuatro tarjetas (27/10): general, matriz, fuel propio y seguro propio. Los textos
    // "X % sobre el flete" y "N celda(s) propia(s)" los leen las tandas de pantalla.
    const distintas = Number(c.matriz_distintas) || 0;
    const igualTxt = celdas && !distintas ? ' · todas iguales al general' : '';
    const matrizTxt = kg
      ? `${kg} precio(s) por kilo${celdas ? ` · ${celdas} celda(s) propia(s)${igualTxt}` : ''}`
      : (celdas ? `${celdas} celda(s) propia(s)${igualTxt}` : 'sin celdas propias');
    cont.innerHTML = `
      <div class="tarifas-serv"><b>General</b><span class="v">${pct ? `${pct} %` : '—'}</span><small>${pct ? `${pct} % sobre el flete` : 'sin % general'}</small></div>
      <div class="tarifas-serv"><b>Matriz</b><span class="v">${kg ? `${kg} por kilo` : (celdas ? `${celdas} celdas` : '—')}</span><small>${matrizTxt}${tramos ? ' <span class="cli-chip cobro">tramos propios</span>' : ''}${!kg && !celdas ? (pct ? ' <span class="cli-chip cobro">solo el general</span>' : ' <span class="cli-chip sin-margen">sin margen</span>') : ''}</small></div>
      <div class="tarifas-serv"><b>Fuel propio</b><span class="v">${vacio(c.fuel_pct_propio) ? '—' : esc(c.fuel_pct_propio) + ' %'}</span><small>${vacio(c.fuel_pct_propio) ? 'usa Configuración' : 'en vez del de Configuración'}</small></div>
      <div class="tarifas-serv"><b>Seguro propio</b><span class="v">${vacio(c.seguro_pct_propio) ? '—' : esc(c.seguro_pct_propio) + ' %'}</span><small>${vacio(c.seguro_pct_propio) ? 'el del courier' : (vacio(c.seguro_min_propio) ? 'sin mínimo' : 'mín. USD ' + Number(c.seguro_min_propio).toFixed(2))}</small></div>`;
    if (extra) extra.innerHTML = '';
  }

  // Libretas de Guías (17/09): cuántos remitentes y destinatarios tiene el cliente y a
  // dónde ir a cargarlos. Se administran desde Guías; acá se ven.
  async function cargarLibretas() {
    const ul = document.getElementById('libretas-lista');
    if (!ul) return;
    try {
      const [rem, dest] = await Promise.all([
        NovaAPI.clientes.remitentes.listar(clienteId).catch(() => []),
        NovaAPI.clientes.destinatarios.listar(clienteId).catch(() => []),
      ]);
      const perfiles = rem.filter((r) => r.id != null);
      const ficha = rem.find((r) => r.id == null);
      const faltaFicha = ficha && (!ficha.direccion || !ficha.ciudad || !ficha.codigo_postal || !ficha.telefono);
      const ultimo = dest[0];
      ul.innerHTML = `
        <li><div class="txt"><b>Remitentes</b><small>La ficha del cliente${faltaFicha ? ' <span style="color:var(--cli-ambar);font-weight:700">(faltan datos para la guía)</span>' : ''}${perfiles.length ? ` + ${perfiles.length} perfil${perfiles.length === 1 ? '' : 'es'}` : ''}</small></div>
          <a class="btn btn-sm btn-outline" href="guias.html?cliente=${clienteId}">Ver</a></li>
        <li><div class="txt"><b>Destinatarios</b><small>${dest.length ? `${dest.length} guardado${dest.length === 1 ? '' : 's'}${ultimo ? ` · último: ${esc(ultimo.nombre)}${ultimo.pais ? ', ' + esc(ultimo.pais) : ''}` : ''}` : 'ninguno todavía'}</small></div>
          <a class="btn btn-sm btn-outline" href="guias.html?cliente=${clienteId}">Ver</a></li>`;
    } catch (e) {
      ul.innerHTML = `<li class="vacio">No se pudieron cargar: ${esc(e.message)}</li>`;
    }
  }

  // ── Info del cliente ──────────────────────────────────

  // Las mismas secciones que el alta en clientes.html. `guia: true` marca lo que UPS
  // imprime como remitente: si falta, se ve en ámbar (Guías no deja emitir sin eso).
  const CAMPOS = [
    { sec: 'Identificación' },
    { key: 'nombre',               label: 'Razón social',          type: 'text' },
    { key: 'nombre_nova',          label: 'Nombre Nova',           type: 'text' },
    { key: 'cuit',                 label: 'CUIT',                  type: 'text', guia: true },
    { key: 'tipo_facturacion',     label: 'Tipo facturación',      type: 'select', opts: ['Responsable inscripto','Monotributista','Exento','Consumidor final'] },
    { sec: 'Cobro' },
    { key: 'tipo_cobro',           label: 'Tipo de cobro',         type: 'select', opts: ['D','S','Q','CC'], labels: ['Diario','Semanal','Quincenal','Cta. Cte.'] },
    { key: 'tarifa_pct',           label: '% Tarifa general',      type: 'number' },
    { key: 'plazo_pago_dias',      label: 'Plazo de pago (días)',  type: 'number', vacioTxt: 'sin definir' },
    { key: 'tipo_cambio',          label: 'Tipo de cambio',        type: 'select', opts: ['venta','promedio'], labels: ['Nación venta','Nación promedio'] },
    { sec: 'Contacto y recolección' },
    { key: 'contacto',             label: 'Contacto',              type: 'text' },
    { key: 'whatsapp',             label: 'WhatsApp',              type: 'text' },
    { key: 'email',                label: 'Email',                 type: 'email' },
    { key: 'direccion_recoleccion',label: 'Dirección de recolección', type: 'text', full: true, guia: true },
    { sec: 'Datos para guías y proforma' },
    { key: 'telefono',             label: 'Teléfono',              type: 'text', guia: true },
    { key: 'localidad',            label: 'Localidad',             type: 'text', guia: true },
    { key: 'provincia',            label: 'Provincia',             type: 'text', guia: true },
    { key: 'codigo_postal',        label: 'Código postal',         type: 'text', guia: true },
  ];

  function renderInfoGrid(c) {
    const grid = document.getElementById('info-grid');
    const faltanGuia = [];
    grid.innerHTML = CAMPOS.map((campo) => {
      if (campo.sec) return `<div class="per-ficha-sec">${campo.sec}</div>`;
      const raw = c[campo.key];
      const vacio = raw == null || raw === '';
      let displayVal = vacio ? (campo.vacioTxt || '—') : String(raw);

      // Para select con labels legibles
      if (campo.type === 'select' && campo.labels && raw != null) {
        const idx = campo.opts.indexOf(raw);
        if (idx >= 0) displayVal = campo.labels[idx];
      }
      if (campo.key === 'tarifa_pct') {
        const m = margenDe(c);
        displayVal = m.clase === 'kg' ? `${raw != null ? raw : 0} % · cobra por kilo` : (m.clase === 'matriz' ? `${raw} % + matriz` : `${raw != null ? raw : 0} %`);
      }
      if (campo.guia && vacio) faltanGuia.push(campo.label);

      let inputEl = '';
      if (campo.type === 'select') {
        const opts = campo.opts
          .map((o, i) => `<option value="${esc(o)}" ${o === raw ? 'selected' : ''}>${esc(campo.labels ? campo.labels[i] : o)}</option>`)
          .join('');
        inputEl = `<select id="pf-${campo.key}">${opts}</select>`;
      } else {
        const attrs = campo.key === 'tarifa_pct' ? 'min="0" max="500" step="0.5"' : (campo.key === 'plazo_pago_dias' ? 'min="0" step="1" placeholder="sin definir"' : '');
        inputEl = `<input type="${campo.type}" id="pf-${campo.key}" value="${esc(vacio ? '' : raw)}" ${attrs}>`;
      }

      return `<div class="info-field${campo.full ? ' full' : ''}" id="field-${campo.key}">
        <span class="field-label">${campo.label}</span>
        <span class="field-value${vacio ? (campo.guia ? ' falta' : ' vacio') : ''}">${esc(displayVal)}</span>
        ${inputEl}
      </div>`;
    }).join('');
    const aviso = document.createElement('div');
    aviso.className = 'per-ficha-aviso';
    aviso.textContent = faltanGuia.length ? `Para emitir guías falta: ${faltanGuia.join(', ')}.` : '';
    grid.appendChild(aviso);
  }

  // ── Stats ─────────────────────────────────────────────

  function renderStats(stats, guias = []) {
    const mesActual = new Date().toISOString().slice(0, 7);
    const esteMes = guias.filter((g) => !g.no_volo && String(g.fecha || '').startsWith(mesActual)).length;
    const pend = guias.filter((g) => g.estado === 'pendiente');
    const pendTotal = pend.reduce((s, g) => s + (Number(g.total_cobrado_usd) || 0), 0);
    document.getElementById('stat-guias').textContent = stats.total_guias;
    document.getElementById('stat-guias-sub').textContent = esteMes ? `${esteMes} este mes` : '';
    document.getElementById('stat-utilidad').textContent = NovaUtils.formatMoney(stats.utilidad_total_usd);
    document.getElementById('stat-utilidad-sub').textContent = stats.total_guias
      ? `promedio ${NovaUtils.formatMoney(stats.utilidad_total_usd / stats.total_guias)} por envío` : '';
    document.getElementById('stat-sin-liquidar').textContent = String(pend.length);
    document.getElementById('stat-sin-liquidar-sub').textContent = pend.length ? NovaUtils.formatMoney(pendTotal) : 'todo liquidado';
    // Viene como "2026-08": se muestra como mes/año.
    const ul = stats.ultima_liquidacion;
    document.getElementById('stat-ultima-liq').textContent = ul && /^\d{4}-\d{2}$/.test(ul) ? `${ul.slice(5, 7)}/${ul.slice(0, 4)}` : (ul || '—');
  }

  // ── Chart utilidad mensual ────────────────────────────
  // Hasta el 29/09 se dibujaba a mano en un canvas de 700×200 estirado por CSS: se veía
  // borroso y con dos barras sueltas cuando había pocos meses. Ahora es Chart.js, el mismo
  // que usa el Dashboard (nítido en cualquier pantalla), con los 12 meses seguidos —los
  // vacíos en cero— y la cantidad de envíos en el tooltip.
  let chartMensual = null;
  const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  function renderChart(mensual) {
    const canvas = document.getElementById('chart-mensual');
    const emptyMsg = document.getElementById('chart-empty');
    if (!mensual || !mensual.length || !window.Chart) {
      canvas.classList.add('hidden');
      emptyMsg.classList.remove('hidden');
      return;
    }
    canvas.classList.remove('hidden');
    emptyMsg.classList.add('hidden');

    // Los últimos 12 meses SEGUIDOS, terminando en el mes de hoy: un mes sin envíos es una
    // barra en cero, no un hueco que hace que dos meses parezcan vecinos.
    const porMes = new Map(mensual.map((m) => [m.mes, m]));
    const hoy = new Date();
    const meses = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(hoy.getFullYear(), hoy.getMonth() - i, 1);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const m = porMes.get(k) || { mes: k, utilidad_usd: 0, cantidad_envios: 0 };
      meses.push({ ...m, label: `${MESES_CORTOS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}` });
    }
    const valores = meses.map((m) => Number(m.utilidad_usd) || 0);
    const maxAbs = Math.max(1, ...valores.map((v) => Math.abs(v)));

    Chart.defaults.font.family = "'Segoe UI', system-ui, -apple-system, sans-serif";
    Chart.defaults.font.size = 11;
    Chart.defaults.color = '#64748b';
    if (chartMensual) chartMensual.destroy();
    chartMensual = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: meses.map((m) => m.label),
        datasets: [{
          data: valores,
          backgroundColor: valores.map((v) => (v < 0 ? '#EA6749' : '#2A3661')),
          borderRadius: 4,
          maxBarThickness: 42,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 250 },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (items) => items[0].label,
              label: (it) => {
                const m = meses[it.dataIndex];
                const n = Number(m.cantidad_envios) || 0;
                return [`Utilidad ${NovaUtils.formatMoney(it.parsed.y)}`, `${n} envío${n === 1 ? '' : 's'}`];
              },
            },
          },
        },
        scales: {
          x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: false } },
          y: {
            beginAtZero: true,
            suggestedMax: maxAbs * 1.15,
            grid: { color: '#eef1f5' },
            ticks: { callback: (v) => NovaUtils.formatMoney(v), maxTicksLimit: 5 },
          },
        },
      },
    });
  }

  // ── Tabla de guías ────────────────────────────────────

  let busquedaEnvios = '';

  function bindBuscadorEnvios() {
    const input = document.getElementById('buscador-envios');
    if (!input) return;
    input.addEventListener('input', () => { busquedaEnvios = input.value; renderGuias(guiasCliente); });
  }

  function renderGuias(guias) {
    const tbody = document.getElementById('tabla-guias');
    if (!guias || !guias.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="empty">Este cliente no tiene envíos registrados.</td></tr>';
      return;
    }
    const q = busquedaEnvios.trim().toLowerCase();
    const lista = q ? guias.filter((g) => `${g.numero_guia} ${g.pais}`.toLowerCase().includes(q)) : guias;
    if (!lista.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="empty">Ningún envío coincide.</td></tr>';
      return;
    }
    const estadoTxt = { no_volo: 'no voló', liquidado: 'liquidado', pendiente: 'sin liquidar' };
    tbody.innerHTML = lista
      .map(
        (g) => `<tr class="${g.no_volo ? 'no-volo' : ''}">
        <td>${NovaUtils.formatDate(g.fecha)}</td>
        <td><span class="guia-num">${esc(g.numero_guia)}</span></td>
        <td>${esc(g.pais)}</td>
        <td><span class="cli-chip courier-${esc(String(g.courier || '').toUpperCase())}">${esc(g.courier)}</span></td>
        <td>${g.asegurado ? 'Sí' : 'No'}</td>
        <td class="n">${NovaUtils.formatMoney(g.total_cobrado_usd)}</td>
        <td class="n ${g.no_volo ? '' : 'util'}">${g.no_volo ? '—' : NovaUtils.formatMoney(g.utilidad_usd)}</td>
        <td><span class="cli-chip ${esc(g.estado)}">${estadoTxt[g.estado] || esc(g.estado)}</span></td>
      </tr>`
      )
      .join('');
  }

  // ── Edición inline ────────────────────────────────────

  function bindEdicion() {
    const btnEditar = document.getElementById('btn-editar');
    const btnGuardar = document.getElementById('btn-guardar');
    const btnCancelar = document.getElementById('btn-cancelar-edit');

    btnEditar.addEventListener('click', () => {
      enEdicion = true;
      document.querySelectorAll('.info-field').forEach((f) => f.classList.add('editing'));
      btnEditar.classList.add('hidden');
      btnGuardar.classList.remove('hidden');
      btnCancelar.classList.remove('hidden');
    });

    btnCancelar.addEventListener('click', () => {
      enEdicion = false;
      document.querySelectorAll('.info-field').forEach((f) => f.classList.remove('editing'));
      btnEditar.classList.remove('hidden');
      btnGuardar.classList.add('hidden');
      btnCancelar.classList.add('hidden');
      // Restaurar valores originales
      renderInfoGrid(clienteData);
    });

    btnGuardar.addEventListener('click', async () => {
      try {
        const data = {};
        CAMPOS.forEach((campo) => {
          if (!campo.key) return;
          const el = document.getElementById(`pf-${campo.key}`);
          if (!el) return;
          const val = el.value.trim();
          if (campo.key === 'tarifa_pct') data[campo.key] = parseFloat(val) || 0;
          else if (campo.key === 'plazo_pago_dias') data[campo.key] = val === '' ? null : parseInt(val, 10);
          else if (campo.key === 'nombre') data.razon_social = val;
          // Los textos viajan SIEMPRE (vacío = ''): así el servidor los puede vaciar.
          else data[campo.key] = val;
        });

        // Cambiar el % general pisa toda la matriz (27/10: manda lo último que se cargó).
        if (!(await confirmarCambioGeneral(clienteData, data.tarifa_pct))) return;
        const updated = await NovaAPI.clientes.actualizar(clienteId, data);
        clienteData = updated;
        NovaUtils.showAlert(alertBox, 'Datos actualizados correctamente', 'success');
        // Si cambió el general, la grilla de "lo que se cobra" cambia entera: se redibuja.
        if (tarifasCargado) renderGrid();

        enEdicion = false;
        document.querySelectorAll('.info-field').forEach((f) => f.classList.remove('editing'));
        btnEditar.classList.remove('hidden');
        btnGuardar.classList.add('hidden');
        btnCancelar.classList.add('hidden');
        renderCabecera(updated);
        renderInfoGrid(updated);
        renderResumenTarifas(updated);
        // Las stats y las guías no cambian por editar la ficha: no se vuelve a pedir el perfil.
      } catch (err) {
        NovaUtils.showAlert(alertBox, err.message);
      }
    });
  }


  // ── Razones sociales (24/09/2026) ─────────────────────────────────────────────

  let razones = [];
  const fARS = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' });
  const fUSD = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'USD' });
  const IVA_LABEL = { RI: 'Resp. inscripto', MT: 'Monotributo', EX: 'Exento', CF: 'Cons. final', EXT: 'Exterior' };

  async function cargarRazones() {
    try {
      const r = await NovaAPI.clientes.razonesSociales.listar(clienteId);
      razones = r.razones_sociales || [];
      renderRazones();
    } catch (err) {
      NovaUtils.showAlert(alertBox, 'Error al cargar razones sociales: ' + err.message);
    }
  }

  function renderRazones() {
    const list = document.getElementById('rs-lista');
    if (!razones.length) { list.innerHTML = '<li class="vacio">Sin razones sociales cargadas.</li>'; return; }
    const esAdmin = window.currentUser && window.currentUser.rol === 'admin';
    list.innerHTML = razones.map((r) => `<li data-rid="${r.id}">
        <span class="txt"><b>${esc(r.razon_social)}</b>
          <small>${r.cuit ? `CUIT ${esc(r.cuit)}` : 'sin CUIT'}${r.condicion_iva ? ` · ${esc(IVA_LABEL[r.condicion_iva] || r.condicion_iva)}` : ''}${r.nota ? ` · ${esc(r.nota)}` : ''}</small>
          <span class="rs-chips">
            ${r.principal ? '<span class="rs-chip principal">principal</span>' : ''}
            ${r.es_tercero ? '<span class="rs-chip tercero">tercero</span>' : ''}
            ${r.activa ? '' : '<span class="rs-chip inactiva">inactiva</span>'}
            ${r.gecom_agenda ? `<span class="rs-chip" title="Agenda del GECOM">GECOM ${esc(r.gecom_agenda)}</span>` : ''}
            ${r.comprobantes ? `<span class="rs-chip">${r.comprobantes} comprobantes</span>` : ''}
            ${Math.abs(r.saldo_cf) > 0.005 ? `<span class="rs-chip saldo" title="Saldo con factura">${r.saldo_cf < 0 ? 'a favor ' : 'debe '}${fARS.format(Math.abs(r.saldo_cf))}</span>` : ''}
            ${Math.abs(r.saldo_sf) > 0.005 ? `<span class="rs-chip saldo" title="Saldo sin factura">${r.saldo_sf < 0 ? 'a favor ' : 'debe '}${fUSD.format(Math.abs(r.saldo_sf))}</span>` : ''}
          </span>
        </span>
        <span class="rs-acc">
          <button type="button" data-rs="editar">Editar</button>
          ${r.activa ? '<button type="button" data-rs="baja" title="Deja de proponerse; conserva sus comprobantes">Dar de baja</button>' : '<button type="button" data-rs="alta">Reactivar</button>'}
          ${esAdmin ? '<button type="button" data-rs="mover" title="Pasar esta razón social, con todos sus comprobantes, a otro cliente">Mover</button>' : ''}
        </span>
      </li>`).join('');
    list.querySelectorAll('button[data-rs]').forEach((btn) => btn.addEventListener('click', () => {
      const rid = Number(btn.closest('li').dataset.rid);
      const r = razones.find((x) => x.id === rid);
      const a = btn.dataset.rs;
      if (a === 'editar') abrirFormRazon(r);
      else if (a === 'baja' || a === 'alta') guardarRazon(rid, { activa: a === 'alta' ? 1 : 0 });
      else if (a === 'mover') moverRazon(r, btn.closest('li'));
    }));
  }

  function abrirFormRazon(r = null) {
    const f = document.getElementById('rs-form');
    document.getElementById('rs-id').value = r ? r.id : '';
    document.getElementById('rs-razon').value = r ? r.razon_social : '';
    document.getElementById('rs-cuit').value = r ? (r.cuit || '') : '';
    document.getElementById('rs-iva').value = r ? (r.condicion_iva || '') : '';
    document.getElementById('rs-principal').checked = r ? !!r.principal : !razones.length;
    document.getElementById('rs-tercero').checked = r ? !!r.es_tercero : false;
    document.getElementById('rs-nota').value = r ? (r.nota || '') : '';
    f.classList.add('visible');
    document.getElementById('btn-agregar-rs').style.display = 'none';
    document.getElementById('rs-razon').focus();
  }

  function cerrarFormRazon() {
    document.getElementById('rs-form').classList.remove('visible');
    document.getElementById('btn-agregar-rs').style.display = '';
  }

  async function guardarRazon(rid, data) {
    try {
      if (rid) await NovaAPI.clientes.razonesSociales.editar(rid, data);
      else await NovaAPI.clientes.razonesSociales.crear(clienteId, data);
      cerrarFormRazon();
      await cargarRazones();
    } catch (err) {
      NovaUtils.showAlert(alertBox, err.message);
    }
  }

  // Mover una razón social (29/09/2026): una lista con los clientes, debajo de la razón
  // social, en vez de dos prompt() (uno para buscar y otro con una lista numerada).
  async function moverRazon(r, li) {
    if (li.querySelector('.rs-mover')) return;
    let lista;
    try { lista = await NovaAPI.clientes.listar({ todos: 1 }); } catch (err) { NovaUtils.showAlert(alertBox, err.message); return; }
    const cs = (lista.clientes || lista).filter((c) => String(c.id) !== String(clienteId))
      .sort((x, y) => String(x.nombre_nova || x.nombre).localeCompare(String(y.nombre_nova || y.nombre), 'es'));
    const box = document.createElement('div');
    box.className = 'rs-mover';
    box.innerHTML = `<span>Mover a</span>
      <select><option value="">Elegí el cliente…</option>${cs.map((c) => `<option value="${c.id}">${esc(c.nombre_nova || c.nombre)}${c.activo ? '' : ' (inactivo)'}</option>`).join('')}</select>
      <button type="button" class="btn btn-sm btn-primary">Mover</button>
      <button type="button" class="btn btn-sm btn-secondary">Cancelar</button>`;
    li.appendChild(box);
    const sel = box.querySelector('select');
    const [ok, cancel] = box.querySelectorAll('button');
    sel.focus();
    cancel.addEventListener('click', () => box.remove());
    ok.addEventListener('click', async () => {
      const dest = cs.find((c) => String(c.id) === sel.value);
      if (!dest) { sel.focus(); return; }
      if (!await NovaUtils.confirmar(`¿Mover "${r.razon_social}" y sus ${r.comprobantes || 0} comprobantes a "${dest.nombre_nova || dest.nombre}"?`)) return;
      try {
        const res = await NovaAPI.clientes.razonesSociales.mover(r.id, dest.id);
        NovaUtils.showAlert(alertBox, `Movida a ${dest.nombre_nova || dest.nombre} (${res.movidos} comprobantes).`, 'success');
        await cargarRazones();
      } catch (err) { NovaUtils.showAlert(alertBox, err.message); }
    });
  }

  function bindRazones() {
    document.getElementById('btn-agregar-rs').addEventListener('click', () => abrirFormRazon(null));
    document.getElementById('btn-cancelar-rs').addEventListener('click', cerrarFormRazon);
    document.getElementById('btn-guardar-rs').addEventListener('click', () => {
      const razon_social = document.getElementById('rs-razon').value.trim();
      if (!razon_social) { NovaUtils.showAlert(alertBox, 'La razón social es obligatoria.'); return; }
      guardarRazon(Number(document.getElementById('rs-id').value) || null, {
        razon_social,
        cuit: document.getElementById('rs-cuit').value.trim() || null,
        condicion_iva: document.getElementById('rs-iva').value || null,
        principal: document.getElementById('rs-principal').checked ? 1 : 0,
        es_tercero: document.getElementById('rs-tercero').checked ? 1 : 0,
        nota: document.getElementById('rs-nota').value.trim() || null,
      });
    });
    window.addEventListener('nova:usuario', () => { if (razones.length) renderRazones(); }, { once: true });
  }

  // ── Direcciones de recolección ────────────────────────

  let direcciones = [];

  async function cargarDirecciones() {
    try {
      direcciones = await NovaAPI.clientes.direcciones.listar(clienteId);
      renderDirecciones();
    } catch (err) {
      NovaUtils.showAlert(alertBox, 'Error al cargar direcciones: ' + err.message);
    }
  }

  function renderDirecciones() {
    const list = document.getElementById('dirs-list');
    if (!direcciones.length) {
      list.innerHTML = '<li class="vacio">Sin direcciones registradas.</li>';
      return;
    }
    list.innerHTML = direcciones
      .map(
        (d) => `<li>
          <span class="txt dir-text">${esc(d.direccion)}</span>
          ${d.es_principal ? '<span class="badge-principal">principal</span>' : ''}
          <button class="btn-borrar-dir" data-dir-id="${d.id}" title="${d.es_principal ? 'La principal se edita en la ficha' : 'Eliminar'}" ${d.es_principal ? 'disabled' : ''}>✕</button>
        </li>`
      )
      .join('');

    list.querySelectorAll('.btn-borrar-dir:not(:disabled)').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const dirId = btn.dataset.dirId;
        if (!await NovaUtils.confirmar('¿Eliminar esta dirección?')) return;
        try {
          await NovaAPI.clientes.direcciones.borrar(clienteId, dirId);
          await cargarDirecciones();
        } catch (err) {
          NovaUtils.showAlert(alertBox, err.message);
        }
      });
    });
  }

  function bindDirecciones() {
    const btnAgregar = document.getElementById('btn-agregar-dir');
    const addForm = document.getElementById('add-dir-form');
    const inputDir = document.getElementById('nueva-direccion');
    const btnGuardar = document.getElementById('btn-guardar-dir');
    const btnCancelar = document.getElementById('btn-cancelar-dir');

    btnAgregar.addEventListener('click', () => {
      addForm.classList.add('visible');
      btnAgregar.style.display = 'none';
      inputDir.focus();
    });

    btnCancelar.addEventListener('click', () => {
      addForm.classList.remove('visible');
      btnAgregar.style.display = '';
      inputDir.value = '';
    });

    btnGuardar.addEventListener('click', async () => {
      const dir = inputDir.value.trim();
      if (!dir) return;
      try {
        await NovaAPI.clientes.direcciones.agregar(clienteId, dir);
        inputDir.value = '';
        addForm.classList.remove('visible');
        btnAgregar.style.display = '';
        await cargarDirecciones();
        NovaUtils.showAlert(alertBox, 'Dirección agregada', 'success');
      } catch (err) {
        NovaUtils.showAlert(alertBox, err.message);
      }
    });

    inputDir.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') btnGuardar.click();
      if (e.key === 'Escape') btnCancelar.click();
    });
  }

  // ── Matriz de tarifas ─────────────────────────────────
  // UI de edición. Un cliente puede cobrar de DOS maneras y esta pantalla las edita a las
  // dos, con la misma grilla:
  //   'porcentaje' → % de ganancia sobre el flete del courier (tabla profit_overrides).
  //                  Bandas de peso FIJAS, las mismas para todos.
  //   'por_kg'     → precio fijo en USD por kilo (tabla tarifa_kg_overrides). Los rangos
  //                  de peso los define cada cliente.
  // El modo lo guarda clientes.modo_tarifa y vale para las seis tablas del cliente.

  // ── Matriz unificada (13/08/2026) ──────────────────────────────────────────
  // TODA la matriz del cliente se ve de una: los tres servicios uno debajo del otro,
  // exportación e importación, con el precio por kilo y el porcentaje en la misma celda.
  // Los botones de arriba LLEVAN a cada servicio, no ocultan nada. Fue un pedido directo
  // de Felipe: "que se pueda ver la matriz de las tarifas todo de una, no en distintas
  // cosas". Antes había seis pestañas y un selector que obligaba a elegir qué mirar.
  //
  // Se guardan las DOCE matrices (3 servicios × expo/impo × kg/pct), clave "SERV|tipo".
  let matrices = {};
  // Impo sin datos arranca plegada en una línea; este set recuerda cuáles abrió la persona.
  const impoAbierta = { DHL: false, UPS_EXP: false, UPS_SAVER: false };
  let tarifasCargado = false;
  // La pantalla tiene DOS estados, pedido de Felipe (13/08): la VISTA, que muestra lo que
  // se cobra (un solo número por celda, sin edición), y la EDICIÓN, donde se elige qué
  // tabla se está tocando: 'pct' (porcentaje) o 'kg' (precio por kilo). null = vista.
  let editando = null;

  const SERVICIOS_MATRIZ = [
    { serv: 'DHL', nombre: 'DHL', chip: 'dhl', chipTxt: 'DHL' },
    { serv: 'UPS_EXP', nombre: 'UPS Expedited', chip: 'ups', chipTxt: 'UPS' },
    { serv: 'UPS_SAVER', nombre: 'UPS Saver', chip: 'ups', chipTxt: 'UPS' },
  ];
  const TIPOS_MATRIZ = ['export', 'import'];
  const claveM = (serv, tipo) => `${serv}|${tipo}`;

  const esPorKg = () => (clienteData && clienteData.modo_tarifa) === 'por_kg';

  // Tramos de peso del cliente (kg sobre peso facturable). NO son fijos: cada cliente puede
  // tener el suyo. Se traen del backend, que es el que manda; acá solo se dibujan. El juego
  // por defecto que hereda quien no tiene propios también viene en la respuesta, para poder
  // decirle a la persona si está viendo lo heredado o algo negociado.
  //
  // Arrancan en el por defecto por si la grilla se dibuja antes de que conteste el servidor.
  //
  // El juego por defecto viene de shared/cotizador/tramos.js, el MISMO archivo que usa el
  // backend (antes estaba duplicado a mano acá). Es solo el arranque: lo que manda es lo
  // que devuelve la API del cliente. No son los de 5 en 5 hasta 50 — esos son los
  // SUGERIDOS, y llegan por `r.sugeridos`.
  let TARIFAS_BANDAS = (window.NovaTramos && window.NovaTramos.TRAMOS_POR_DEFECTO || []).map((t) => ({ ...t }));
  let TARIFAS_SUGERIDOS = [];
  let tramosPropios = false;
  let pasoActual = 5;          // 5 | 1 | 0.5 | null (juego irregular, cargado a mano)
  let buscarPeso = '';         // filtro de la grilla cuando el juego es largo (1 o 0,5 kg)
  const TARIFAS_ZONAS = [1, 2, 3, 4, 5, 6];

  // Trae los tramos del cliente. Si falla, se sigue con los que haya: es preferible una
  // grilla dibujada con el juego por defecto a una pantalla en blanco.
  async function cargarTramos() {
    try {
      const r = await NovaAPI.clientes.tramos.obtener(clienteId);
      if (r && Array.isArray(r.tramos) && r.tramos.length > 0) {
        TARIFAS_BANDAS = r.tramos;
        tramosPropios = Boolean(r.propios);
        pasoActual = r.paso === undefined ? (tramosPropios ? null : 5) : r.paso;
      }
      if (r && Array.isArray(r.sugeridos)) TARIFAS_SUGERIDOS = r.sugeridos;
    } catch { /* se dibuja con los por defecto */ }
  }

  // En modo porcentaje la última banda es la de 50+; en modo por kilo el rango sin tope lo
  // define el cliente, así que la etiqueta sale del propio "desde" y no de un 50 fijo.
  function bandaLabel(b) {
    return b.max === null ? `${b.min}+ kg` : `${b.min}-${b.max} kg`;
  }

  // Overrides de UNA matriz por nivel. La matriz llega por parámetro porque ahora hay doce
  // a la vez, no una "activa".
  function overrideCelda(m, zona, min) {
    return m ? m.overrides.find((o) => o.zona === zona && o.peso_min === min) || null : null;
  }
  function overrideBanda(m, min) {
    return m ? m.overrides.find((o) => o.zona === null && o.peso_min === min) || null : null;
  }
  function overrideZona(m, zona) {
    return m ? m.overrides.find((o) => o.zona === zona && o.peso_min === null) || null : null;
  }

  // Valor efectivo dentro de una matriz, con la precedencia clásica del backend:
  // celda → banda → zona → general de tabla. Sólo la celda cuenta como "propio".
  function efectivoEn(m, campo, zona, banda) {
    const c = overrideCelda(m, zona, banda.min);
    if (c) return { val: c[campo], propio: true, desde: c.vigente_desde || null, nivel: 'celda' };
    const b = overrideBanda(m, banda.min);
    if (b) return { val: b[campo], propio: false, desde: b.vigente_desde || null, nivel: 'banda' };
    const z = overrideZona(m, zona);
    if (z) return { val: z[campo], propio: false, desde: z.vigente_desde || null, nivel: 'zona' };
    if (m && m.general_tabla) return { val: m.general_tabla[campo], propio: false, general: true, desde: m.general_tabla.vigente_desde || null, nivel: 'tabla' };
    return { val: null, propio: false };
  }

  // Los candidatos que aplican a una zona + tramo, con su fecha de carga, en el MISMO orden
  // de especificidad que el motor (profit.service candidatosKg/candidatosProfit).
  function candidatosDe(m, zona, banda) {
    const out = [];
    const push = (tabla, campo, unidad, base) => {
      if (!tabla) return;
      const c = overrideCelda(tabla, zona, banda.min); if (c) out.push({ val: c[campo], unidad, prio: base + 1, desde: c.vigente_desde || null, nivel: 'celda' });
      const b = overrideBanda(tabla, banda.min);       if (b) out.push({ val: b[campo], unidad, prio: base + 2, desde: b.vigente_desde || null, nivel: 'banda' });
      const z = overrideZona(tabla, zona);             if (z) out.push({ val: z[campo], unidad, prio: base + 3, desde: z.vigente_desde || null, nivel: 'zona' });
      if (tabla.general_tabla) out.push({ val: tabla.general_tabla[campo], unidad, prio: base + 4, desde: tabla.general_tabla.vigente_desde || null, nivel: 'tabla' });
    };
    push(m.kg, 'precio_kg', 'kg', 0);
    push(m.pct, 'profit_pct', 'pct', 4);
    out.push({ val: clienteData && clienteData.tarifa_pct != null ? clienteData.tarifa_pct : 0, unidad: 'pct', prio: 9, desde: (clienteData && clienteData.tarifa_pct_desde) || null, nivel: 'cliente' });
    return out;
  }
  // La MISMA regla que el motor (profit.service elegirCandidato, 27/10): entre los que
  // tienen fecha gana el más nuevo (empate: el más específico); sin fechas, el más específico.
  function elegirCandidato(cands) {
    const conFecha = cands.filter((c) => c.desde);
    const pool = conFecha.length ? conFecha.slice() : cands.slice();
    pool.sort((a, b) => {
      if (conFecha.length && a.desde !== b.desde) return a.desde < b.desde ? 1 : -1;
      return a.prio - b.prio;
    });
    return pool[0];
  }

  // LA CELDA MUESTRA UN SOLO NÚMERO. En la VISTA es lo que se cobra: el candidato que
  // manda según la regla de arriba. En EDICIÓN es el valor crudo de la tabla que se está
  // editando ('—' si no hay nada); si ese valor está PISADO por algo más nuevo (un % general
  // cargado después, un precio por kilo más nuevo), la celda lo dice. Pedido de Felipe
  // (13/08): "o dice 70 o dice 5,50", nada de dos números en la misma celda.
  function valorEfectivo(serv, tipo, zona, banda) {
    const m = matrices[claveM(serv, tipo)] || {};
    const kg = efectivoEn(m.kg, 'precio_kg', zona, banda);
    const pct = efectivoEn(m.pct, 'profit_pct', zona, banda);
    const pctConCliente = pct.val !== null ? pct.val
      : (clienteData && clienteData.tarifa_pct != null ? clienteData.tarifa_pct : 0);
    const gana = elegirCandidato(candidatosDe(m, zona, banda));
    const pisadaPor = (unidadEditada, ef) => {
      if (ef.val === null || !gana) return '';
      if (gana.unidad === unidadEditada && gana.nivel === ef.nivel) return '';
      // Mismo número y misma unidad que lo que manda (ej.: la fila "Todas" en 90 % sobre
      // celdas en 90 %): se cobra lo que dice la celda, tacharla sería mentir.
      if (gana.unidad === unidadEditada && Number(gana.val) === Number(ef.val)) return '';
      if (gana.nivel === 'cliente') return `Pisada por el % general del cliente (${gana.val} %), cargado después. Volvé a cargarla y manda de nuevo.`;
      return `Pisada por ${gana.unidad === 'kg' ? 'un precio por kilo' : 'un %'} (${formatoValor(gana.val, gana.unidad)}, ${gana.nivel === 'celda' ? 'esta celda' : gana.nivel === 'banda' ? 'la fila "Todas"' : gana.nivel === 'zona' ? 'la zona' : 'la tabla'}) cargado después. Volvé a cargarla y manda de nuevo.`;
    };

    if (editando === 'kg') {
      return { val: kg.val, propio: kg.propio, cero: kg.val === 0, unidad: 'kg', pisada: pisadaPor('kg', kg) };
    }
    if (editando === 'pct') {
      return { val: pct.val !== null ? pct.val : pctConCliente, propio: pct.propio, unidad: 'pct', pisada: pisadaPor('pct', pct) };
    }
    // Vista: lo que cobra el motor.
    if (gana && gana.unidad === 'kg') {
      return { val: gana.val, propio: false, cero: gana.val === 0, unidad: 'kg' };
    }
    return { val: gana ? gana.val : pctConCliente, propio: false, unidad: 'pct', porPct: esPorKg() };
  }

  // Cómo se muestra un valor según su unidad.
  function formatoValor(val, unidad) {
    if (val === null || val === undefined) return '—';
    return unidad === 'kg' ? `USD ${Number(val).toFixed(2)}` : `${val}%`;
  }

  // Filas de la grilla: SIEMPRE los tramos del cliente, cobre por porcentaje o por kilo.
  //
  // Hasta el 11/08/2026 el modo por kilo dejaba que cada cliente inventara sus rangos, y la
  // grilla mostraba solo los que tuviera cargados. Eso hacía que la pantalla NO mostrara los
  // huecos: si alguien cargaba 1 a 3 kg, la fila de 3 a 5 no existía —ni en la pantalla ni
  // en la cabeza de nadie— y un envío de 4 kg terminaba cobrándose por porcentaje sin que se
  // enterara nadie. Encima los rangos podían pisarse entre sí.
  //
  // Ahora los tramos del cliente se muestran siempre, llenos o vacíos: un hueco pasa a ser
  // una celda gris que se ve. Y el juego está validado de punta a punta en el backend, así
  // que no puede tener agujeros ni solapes.
  //
  // ⚠️ Las filas que NO caen en ningún tramo del cliente se siguen mostrando, marcadas.
  // Son cargas viejas que todavía no se migraron. Si se mostraran solo los tramos, esas
  // filas desaparecerían de la pantalla mientras el sistema les sigue cobrando esos
  // precios. Un precio que se cobra y no se ve es exactamente lo que estamos evitando.
  function filasDeGrilla(serv, tipo) {
    const m = matrices[claveM(serv, tipo)] || {};
    const todas = [...(m.kg ? m.kg.overrides : []), ...(m.pct ? m.pct.overrides : [])];
    const viejas = todas
      .filter((o) => o.peso_min !== null && !TARIFAS_BANDAS.some((b) => b.min === o.peso_min && b.max === o.peso_max));
    const vistas = new Map();
    viejas.forEach((o) => {
      const k = `${o.peso_min}|${o.peso_max}`;
      if (!vistas.has(k)) vistas.set(k, { min: o.peso_min, max: o.peso_max, vieja: true });
    });
    if (vistas.size === 0) return TARIFAS_BANDAS;
    return [...TARIFAS_BANDAS, ...vistas.values()].sort((a, b) => a.min - b.min || (a.vieja ? 1 : -1));
  }

  // Trae TODO de una: los tramos y las doce matrices (3 servicios × expo/impo × kg/pct).
  // Son pedidos chicos y en paralelo; así cada celda puede mostrar el precio por kilo y el
  // porcentaje juntos sin volver al servidor.
  async function cargarMatriz() {
    try {
      await cargarTramos();
      const pedidos = [];
      for (const s of SERVICIOS_MATRIZ) {
        for (const tipo of TIPOS_MATRIZ) {
          pedidos.push((async () => {
            const [kg, pct] = await Promise.all([
              NovaAPI.clientes.tarifaKg.matriz(clienteId, s.serv, tipo),
              NovaAPI.clientes.profit.matriz(clienteId, s.serv, tipo),
            ]);
            matrices[claveM(s.serv, tipo)] = { kg, pct };
          })());
        }
      }
      await Promise.all(pedidos);
      renderModo();
      renderGrid();
      // Los conteos de la cabecera ("75 % + matriz") salen del servidor: se refrescan
      // después de cada cambio en la grilla para que el número de arriba no mienta.
      try {
        clienteData = await NovaAPI.clientes.obtener(clienteId);
        renderCabecera(clienteData);
        renderResumenTarifas(clienteData);
        if (!enEdicion) renderInfoGrid(clienteData);
      } catch (_) { /* el resumen viejo queda hasta la próxima recarga */ }
    } catch (err) {
      NovaUtils.showAlert(alertBox, 'Error al cargar tarifas: ' + err.message);
    }
  }

  // Encabezado del panel: modo, fuel propio y la explicación de qué se está editando.
  function renderModo() {
    const fuel = document.getElementById('tarifas-fuel-input');
    const btnBorrarFuel = document.getElementById('btn-borrar-fuel');
    if (!fuel) return;

    const fuelPropio = clienteData ? clienteData.fuel_pct_propio : null;
    fuel.value = fuelPropio === null || fuelPropio === undefined ? '' : fuelPropio;
    btnBorrarFuel.classList.toggle('hidden', fuelPropio === null || fuelPropio === undefined);

    renderPaso();
    const ayuda = document.getElementById('tarifas-grid-ayuda');
    if (ayuda) {
      const deQuienSonLosTramos = tramosPropios
        ? (pasoActual ? `Este cliente tiene su tarifa con tramos de ${pasoActual === 0.5 ? '0,5' : pasoActual} kg (${TARIFAS_BANDAS.length} tramos).` : 'Este cliente tiene tramos de peso propios, negociados con él: no son los que usa el resto.')
        : 'Los tramos de peso son los generales (de 5 kg).';
      // Corta (27/10): la explicación larga queda en el tooltip (?), no en la pantalla.
      ayuda.textContent = `Cada celda muestra lo que se cobra: manda lo último que se cargó (% general, celda de % o precio por kilo). Para cambiar algo, Editar % o Editar precio por kilo.`;
      ayuda.title = `${deQuienSonLosTramos} Desde el 27/10 entre el % general, las celdas de % y los precios por kilo gana el que se cargó último: un % general nuevo pisa toda la matriz; una celda cargada después vuelve a mandar en su lugar. Las tarifas cargadas antes de esa fecha se cobran como siempre (precio por kilo > celda > general). Las celdas rayadas heredan el valor de "Todas" o el general; las vacías caen al % general.`;
    }

    renderSeguro();
  }

  // ── Paso de la tarifa (29/09/2026) ─────────────────────────────────────────────
  function renderPaso() {
    const seg = document.getElementById('paso-seg');
    if (!seg) return;
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.paso) === pasoActual));
    const hasta = document.getElementById('paso-hasta');
    const lbl = document.getElementById('paso-hasta-lbl');
    const fino = pasoActual === 1 || pasoActual === 0.5;
    hasta.classList.toggle('hidden', !fino); lbl.classList.toggle('hidden', !fino);
    const uni = document.getElementById('paso-hasta-uni'); if (uni) uni.classList.toggle('hidden', !fino);
    if (fino) {
      const ultimo = TARIFAS_BANDAS[TARIFAS_BANDAS.length - 1];
      if (ultimo && ultimo.max === null) hasta.value = ultimo.min;
    }
    const hint = document.getElementById('paso-hint');
    // Cortes de kilos altos: el paso que se marca es el de abajo del tope.
    const pc = partesDeTramos();
    const inC = document.getElementById('cortes-altos');
    if (inC) {
      if (document.activeElement !== inC) inC.value = pc.cortes.join(', ');
      document.getElementById('cortes-altos-lbl').textContent = `Cortes arriba de ${fmtKgCorte(pc.tope)} kg`;
    }
    if (pasoActual === null && pc.cortes.length && pc.paso) {
      seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.paso) === pc.paso));
      hint.textContent = `Tramos de ${fmtKgCorte(pc.paso)} kg hasta ${fmtKgCorte(pc.tope)} kg, y después cortes en ${pc.cortes.map(fmtKgCorte).join(', ')} kg. El % de cada tramo se carga con Editar %.`;
      return;
    }
    hint.textContent = pasoActual === null
      ? 'Tramos cargados a mano (irregulares). Elegí un paso para reordenarlos; los valores se conservan.'
      : (fino ? `${TARIFAS_BANDAS.length} tramos. Cambiar el paso conserva los precios: los tramos nuevos heredan el valor del que los contenía.`
        : 'Los tramos generales. Con 1 kg o 0,5 kg cada tramo puede tener su propio %, como en los tarifarios viejos.');
  }

  // ── Cortes de kilos altos (16/11/2026, Felipe) ─────────────────────────────────
  // Por arriba del tope (50 kg con el paso de 5; el "hasta" con 1 o 0,5) la tarifa tenía un
  // solo tramo abierto, así que no se le podía dar otro % a los envíos grandes. Acá se
  // parten los kilos altos: "100, 150, 200, 300" → 50-100, 100-150, 150-200, 200-300, 300+.
  // Los tramos de abajo no se tocan. Devuelve { base, tope, cortes, paso }.
  const fmtKgCorte = (n) => String(n).replace('.', ',');
  function partesDeTramos() {
    const t = TARIFAS_BANDAS || [];
    const cerrados = t.filter((x) => x.max !== null);
    const ancho = (x) => Math.round((x.max - x.min) * 10) / 10;
    let tope;
    const w0 = cerrados.length ? ancho(cerrados[0]) : 5;
    if (w0 < 5) {
      // Paso fino: el tope es donde se termina la tira de tramos parejos.
      let k = 0; while (k < cerrados.length && ancho(cerrados[k]) === w0) k++;
      tope = k ? cerrados[k - 1].max : 0;
    } else {
      const hasta50 = cerrados.filter((x) => x.max <= 50);
      tope = hasta50.length ? hasta50[hasta50.length - 1].max : (cerrados.length ? cerrados[0].max : 50);
    }
    const base = cerrados.filter((x) => x.max <= tope);
    const cortes = cerrados.filter((x) => x.max > tope).map((x) => x.max);
    return { base, tope, cortes, paso: [5, 1, 0.5].includes(w0) ? w0 : null };
  }
  async function aplicarCortesAltos() {
    const pc = partesDeTramos();
    const txt = document.getElementById('cortes-altos').value.trim();
    const nums = txt ? txt.split(/[\s,;]+/).filter(Boolean).map((x) => Number(String(x).replace(',', '.'))) : [];
    if (nums.some((n) => !Number.isFinite(n))) { NovaUtils.showAlert(alertBox, 'Cortes: escribí los kilos separados por coma, por ejemplo 100, 150, 200, 300.', 'error'); return; }
    const cortes = [...new Set(nums)].sort((a, b) => a - b);
    if (cortes.length && cortes[0] <= pc.tope) { NovaUtils.showAlert(alertBox, `Los cortes tienen que ser mayores a ${fmtKgCorte(pc.tope)} kg (hasta ahí la tarifa ya tiene sus tramos).`, 'error'); return; }
    if (cortes.join('|') === pc.cortes.join('|')) return;
    const bordes = [pc.tope, ...cortes];
    const altos = bordes.map((b, i) => ({ min: b, max: i + 1 < bordes.length ? bordes[i + 1] : null }));
    const etiqueta = (x) => (x.max === null ? `${fmtKgCorte(x.min)}+` : `${fmtKgCorte(x.min)}-${fmtKgCorte(x.max)}`);
    const msg = cortes.length
      ? `¿Partir los kilos altos en estos tramos?\n\n${altos.map(etiqueta).join('  ·  ')}\n\nLos tramos nuevos arrancan sin % propio: cobran el % general del cliente hasta que les cargues uno con Editar %.`
      : `¿Sacar los cortes y volver a un solo tramo de ${fmtKgCorte(pc.tope)} kg en adelante?`;
    if (!await NovaUtils.confirmar(msg)) { renderPaso(); return; }
    try {
      await NovaAPI.clientes.tramos.guardar(clienteId, [...pc.base.map((x) => ({ min: x.min, max: x.max })), ...altos]);
      NovaUtils.showAlert(alertBox, cortes.length ? `Listo: tramos ${altos.map(etiqueta).join(', ')} kg. Ahora cargales el % con Editar %.` : 'Listo: se sacaron los cortes de kilos altos.', 'success');
      await cargarMatriz();
    } catch (err) {
      const h = err && err.data && err.data.huerfanos;
      NovaUtils.showAlert(alertBox, `${err.message}${h ? ' Borrá primero esas celdas (o pasalas a mano) y volvé a aplicar.' : ''}`, 'error');
      renderPaso();
    }
  }

  async function cambiarPaso(paso) {
    const hastaEl = document.getElementById('paso-hasta');
    const hasta = paso === 5 ? undefined : Math.max(paso, Number(hastaEl.value) || 70);
    const mismo = paso === pasoActual && (paso === 5 || Number(hastaEl.value) === (TARIFAS_BANDAS[TARIFAS_BANDAS.length - 1] || {}).min);
    if (mismo) return;
    const aFino = pasoActual !== null && paso < pasoActual;
    const msg = aFino
      ? `¿Pasar la tarifa a tramos de ${paso === 0.5 ? '0,5' : paso} kg hasta ${hasta} kg? No se mueve ningún precio: cada tramo nuevo hereda el valor del tramo actual que lo contiene. Después podés afinar celda por celda.`
      : `¿Pasar la tarifa a tramos de ${paso === 0.5 ? '0,5' : paso} kg${paso === 5 ? ' (los generales)' : ` hasta ${hasta} kg`}? OJO: al agrandar los tramos, cada tramo nuevo se queda con el PROMEDIO de los tramos que abarca. Donde hoy hay valores distintos dentro de un mismo tramo nuevo, el precio cambia.`;
    if (!await NovaUtils.confirmar(msg)) { renderPaso(); return; }
    try {
      const r = await NovaAPI.clientes.tramos.paso(clienteId, paso, hasta);
      buscarPeso = '';
      NovaUtils.showAlert(alertBox, `Tarifa en tramos de ${paso === 0.5 ? '0,5' : paso} kg: ${r.tramos.length} tramos, ${r.celdas_pct} celdas de % y ${r.celdas_kg} precios por kilo rearmados${r.tramos_promediados ? ` (${r.tramos_promediados} tramos quedaron con el promedio)` : ' sin cambiar ningún precio'}.`, 'success');
      await cargarMatriz();
    } catch (err) {
      NovaUtils.showAlert(alertBox, err.message, 'error');
      renderPaso();
    }
  }

  function bindPaso() {
    const seg = document.getElementById('paso-seg');
    if (!seg) return;
    seg.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => cambiarPaso(Number(b.dataset.paso))));
    document.getElementById('paso-hasta').addEventListener('change', () => { if (pasoActual === 1 || pasoActual === 0.5) cambiarPaso(pasoActual); });
    const btnC = document.getElementById('btn-cortes-altos');
    if (btnC) {
      btnC.addEventListener('click', aplicarCortesAltos);
      document.getElementById('cortes-altos').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); aplicarCortesAltos(); } });
    }
  }

  // Seguro negociado del cliente. Vale para DHL y UPS por igual: cuando esta cargado,
  // reemplaza la escala del courier entera (ni el escalon de USD 15 de UPS ni el minimo
  // de 17,50 de DHL siguen aplicando).
  function renderSeguro() {
    const pct = document.getElementById('tarifas-seguro-pct');
    const min = document.getElementById('tarifas-seguro-min');
    const btnBorrar = document.getElementById('btn-borrar-seguro');
    const hint = document.getElementById('tarifas-seguro-hint');
    if (!pct) return;

    const vacio = (v) => v === null || v === undefined || v === '';
    const segPct = clienteData ? clienteData.seguro_pct_propio : null;
    const segMin = clienteData ? clienteData.seguro_min_propio : null;
    pct.value = vacio(segPct) ? '' : segPct;
    min.value = vacio(segMin) ? '' : segMin;
    btnBorrar.classList.toggle('hidden', vacio(segPct));

    if (vacio(segPct)) {
      hint.textContent =
        'Sin seguro propio usa la escala de cada courier: UPS 0 hasta USD 100, USD 15 fijo hasta 1.000 y 1,5% arriba; DHL el mayor entre USD 17,50 y el 1,5%.';
      return;
    }
    const piso = vacio(segMin) ? 'sin minimo' : `minimo USD ${Number(segMin).toFixed(2)}`;
    hint.textContent =
      `Este cliente paga ${segPct}% del valor declarado (${piso}) en DHL y en UPS. ` +
      'Reemplaza la escala del courier: no se le cobra el escalon de USD 15 ni el minimo de 17,50.';
  }

  // El general de cada tabla vive en el encabezado de su sección: con las seis tablas a la
  // vista ya no hay "tabla activa" a la que pueda referirse un input global.
  function generalHtml(serv, tipo) {
    const m = matrices[claveM(serv, tipo)] || {};
    const gKg = m.kg && m.kg.general_tabla ? m.kg.general_tabla.precio_kg : null;
    const gPct = m.pct && m.pct.general_tabla ? m.pct.general_tabla.profit_pct : null;

    if (editando === null) {
      // Vista: el general se informa, no se edita.
      const partes = [];
      if (gPct !== null) partes.push(`General ${gPct}%`);
      if (gKg !== null) partes.push(gKg === 0
        ? `<span style="color:#d03b3b;font-weight:600" title="General por kilo en USD 0: todo peso sin precio específico vende el flete GRATIS en esta tabla.">General USD ${Number(gKg).toFixed(2)}/kg</span>`
        : `General USD ${Number(gKg).toFixed(2)}/kg`);
      return `<span class="tarifa-general-linea">${partes.join(' · ') || ''}</span>`;
    }

    const esKg = editando === 'kg';
    const g = esKg ? gKg : gPct;
    return `<span class="tarifa-general-linea">General (${esKg ? 'USD/kg' : '%'})
      <input type="number" min="0" step="0.5" class="gen-input" value="${g === null ? '' : g}"
        data-serv="${serv}" data-tipo="${tipo}" placeholder="sin general">
      <button class="btn btn-primary btn-sm gen-guardar" data-serv="${serv}" data-tipo="${tipo}" title="Guarda SOLO el general de esta tabla. Los casilleros de la grilla se guardan solos al escribirlos.">Guardar general</button>
      <button class="btn btn-secondary btn-sm gen-quitar ${g === null ? 'hidden' : ''}" data-serv="${serv}" data-tipo="${tipo}">Quitar</button>
      <button class="btn btn-secondary btn-sm gen-vaciar" data-serv="${serv}" data-tipo="${tipo}" title="Borra TODAS las celdas, rangos, zonas y el general de esta tabla, para arrancar de cero. No toca las otras tablas ni la tarifa general del cliente.">Vaciar matriz</button>
    </span>`;
  }

  function tablaHtml(serv, tipo) {
    let filas = filasDeGrilla(serv, tipo);
    // Juegos largos (1 kg = 71 filas, 0,5 kg = 141): la tabla tiene scroll propio y un
    // buscador de peso arriba, para ir directo al tramo que se quiere ver o tocar.
    const largo = filas.length > 15;
    if (largo && buscarPeso !== '') {
      const w = Number(String(buscarPeso).replace(',', '.'));
      if (Number.isFinite(w)) {
        filas = filas.filter((b) => (b.max === null ? w > b.min : (b.min === 0 ? w <= b.max : w > b.min && w <= b.max)) || Math.abs(b.min - w) <= (pasoActual || 1) * 2);
      }
    }
    let html = '';
    if (largo) {
      html += `<div class="grid-buscar"><label>Ir al peso</label><input type="number" step="0.5" min="0" class="grid-buscar-input" data-serv="${serv}" data-tipo="${tipo}" value="${buscarPeso}" placeholder="kg"> <span class="tarifas-hint">${buscarPeso !== '' ? `mostrando los tramos alrededor de ${buscarPeso} kg · ` : ''}${filasDeGrilla(serv, tipo).length} tramos</span>${buscarPeso !== '' ? `<button type="button" class="btn btn-secondary btn-sm grid-buscar-todo">Ver todos</button>` : ''}</div>`;
    }
    const m = matrices[claveM(serv, tipo)] || {};
    // Escalones al revés (09/10): el servidor avisa cuando al pasar de un tramo al siguiente
    // el precio del flete BAJA (GIANNASTACIO: 105 % en 45–50 y 90 % en 50+ → un envío de
    // 50,5 kg salía más barato que uno de 50). Se listan arriba y se pintan las dos celdas.
    const saltos = (m.pct && Array.isArray(m.pct.saltos)) ? m.pct.saltos : [];
    const saltoEn = new Set();
    saltos.forEach((x) => { saltoEn.add(`${x.zona}|${x.tramo}`); saltoEn.add(`${x.zona}|${x.tramo_siguiente}`); });
    if (saltos.length) {
      // Plegado en una línea (27/10); "Ver cuáles" abre el detalle. Si el % es el mismo a los
      // dos lados, el salto no viene del %: viene del costo del tramo siguiente (DHL 50+ se
      // cotiza por la cuenta +50, más barata), y se dice.
      const mismoPct = saltos.every((x) => x.desde_pct === x.hasta_pct);
      html += `<details class="tarifas-saltos" data-serv="${serv}" data-tipo="${tipo}"><summary>⚠ <strong>La tarifa baja al subir de peso</strong> en ${saltos.length === 1 ? 'un tramo' : `${saltos.length} tramos`}${mismoPct ? ' (mismo %: baja el costo del tramo siguiente, p. ej. la cuenta +50 de DHL)' : ': revisá el % de esos tramos'}.<span class="ver">Ver cuáles ▸</span></summary><ul>${saltos.slice(0, 8).map((x) => `<li>Zona ${x.zona}: a los ${x.peso} kg pasa de ${x.desde_pct} % (${x.tramo} kg) a ${x.hasta_pct} % (${x.tramo_siguiente} kg): USD ${x.precio_antes.toFixed(2)} → ${x.precio_despues.toFixed(2)}</li>`).join('')}${saltos.length > 8 ? `<li>… y ${saltos.length - 8} más</li>` : ''}</ul></details>`;
    }
    html += `<div class="tarifas-grid-wrap${largo ? ' largo' : ''}"><table class="tarifas-grid"><thead><tr><th></th><th class="col-todas">Todas</th>`;
    TARIFAS_ZONAS.forEach((z) => { html += `<th>Zona ${z}</th>`; });
    html += '</tr></thead><tbody>';
    filas.forEach((banda) => {
      const maxAttr = banda.max === null ? '' : banda.max;
      const dataST = `data-serv="${serv}" data-tipo="${tipo}"`;
      const borrarFila = banda.vieja && esPorKg()
        ? `<span class="rango-del" title="Borrar todo el rango" ${dataST} data-min="${banda.min}" data-max="${maxAttr}">✕</span>`
        : '';
      const etiqueta = banda.vieja
        ? `${bandaLabel(banda)} <span class="tramo-viejo" title="Este tramo no está en el juego de tramos de este cliente: quedó de una carga vieja. Sigue cobrando igual que siempre, pero no se puede editar desde acá. Borralo y volvé a cargarlo sobre los tramos del cliente.">fuera de los tramos</span>`
        : bandaLabel(banda);
      html += `<tr class="${banda.vieja ? 'fila-vieja' : ''}"><td class="banda-label">${etiqueta}${borrarFila}</td>`;

      // Columna "Todas": el precio de ese tramo para las seis zonas de una. Solo se toca
      // en edición; en la vista muestra el de la tabla que manda.
      {
        let tablaTodas; let unidadTodas;
        if (editando === 'pct') { tablaTodas = m.pct; unidadTodas = 'pct'; }
        else if (editando === 'kg') { tablaTodas = m.kg; unidadTodas = 'kg'; }
        else if (overrideBanda(m.kg, banda.min)) { tablaTodas = m.kg; unidadTodas = 'kg'; }
        else { tablaTodas = m.pct; unidadTodas = 'pct'; }
        const ob = overrideBanda(tablaTodas, banda.min);
        const propio = !!ob;
        const val = ob ? (unidadTodas === 'kg' ? ob.precio_kg : ob.profit_pct) : null;
        let extra = unidadTodas === 'kg' && propio && val === 0 ? ' cero' : '';
        // Pisada (30/12): la fila "Todas" está cargada pero en NINGUNA zona se cobra su
        // número (un general o un precio cargado después la tapa). Antes se veía sana.
        let pisadaTodas = '';
        if (propio && editando !== null && !banda.vieja) {
          const ganan = TARIFAS_ZONAS.map((z) => elegirCandidato(candidatosDe(m, z, banda)));
          const seCobra = ganan.some((g) => g && g.unidad === unidadTodas && Number(g.val) === Number(val));
          if (!seCobra && ganan[0]) {
            const g = ganan[0];
            pisadaTodas = g.nivel === 'cliente'
              ? `Pisada por el % general del cliente (${g.val} %), cargado después. Volvé a cargarla y manda de nuevo.`
              : `Pisada por ${g.unidad === 'kg' ? 'un precio por kilo' : 'un %'} (${formatoValor(g.val, g.unidad)}, ${g.nivel === 'tabla' ? 'el general de la tabla' : g.nivel === 'zona' ? 'la zona' : 'las celdas'}) cargado después. Volvé a cargarla y manda de nuevo.`;
            extra += ' pisada';
          }
        }
        html += `<td class="${banda.vieja ? 'celda-vieja' : 'tarifa-cell'} col-todas ${propio ? 'propio' : 'heredado sin-valor'}${extra}"`
          + ` ${dataST} data-zona="" data-min="${banda.min}" data-max="${maxAttr}" data-val="${propio && val !== null ? val : ''}"`
          + ` title="${editando === null ? 'Precio de este tramo para las seis zonas.' : (pisadaTodas ? pisadaTodas + ' Clic para cambiarla.' : 'Precio de este tramo para las seis zonas. Hacé clic para ponerlo.')}">`
          + `${propio && editando !== null ? '<span class="cell-del" title="Quitar el precio de todas las zonas">✕</span>' : ''}`
          + `${propio && editando !== null && !banda.vieja ? ASA_RELLENO : ''}`
          + `<span class="cell-val">${propio ? formatoValor(val, unidadTodas) : '—'}</span></td>`;
      }

      TARIFAS_ZONAS.forEach((zona) => {
        const ef = valorEfectivo(serv, tipo, zona, banda);
        let cls = ef.propio ? 'tarifa-cell propio' : 'tarifa-cell heredado';
        if (ef.porPct) cls += ' por-pct';
        if (ef.cero) cls += ' cero';
        if (ef.pisada) cls += ' pisada';
        if (!ef.propio && ef.val === null) cls += ' sin-valor';
        const del = ef.propio && editando !== null ? '<span class="cell-del" title="Quitar override">✕</span>' : '';
        const title = editando === null
          ? (ef.porPct ? 'Sin precio por kilo: este peso se cobra con este porcentaje.'
            : (ef.cero ? 'PRECIO CERO: esta zona vende el flete a USD 0,00.'
              : 'Lo que se cobra en esta zona y este tramo. Para cambiarlo, botón Editar.'))
          : (ef.pisada ? ef.pisada + ' Clic para cambiarla.' : 'Hacé clic para cambiar el valor de esta zona');
        if (banda.vieja) cls = cls.replace('tarifa-cell', 'celda-vieja');
        if (saltoEn.has(`${zona}|${banda.max === null ? `${banda.min}+` : `${banda.min}-${banda.max}`}`)) cls += ' salto';
        const asa = editando !== null && !banda.vieja && ef.val !== null && ef.val !== undefined ? ASA_RELLENO : '';
        html += `<td class="${cls}" ${dataST} data-zona="${zona}" data-min="${banda.min}" data-max="${maxAttr}" data-val="${ef.val !== null && ef.val !== undefined ? ef.val : ''}"`
          + ` title="${banda.vieja ? 'Tramo viejo: se cobra igual que siempre, pero no se puede editar desde acá.' : title}">`
          + `${banda.vieja ? '' : del}${asa}<span class="cell-val">${banda.vieja ? '' : formatoValor(ef.val, ef.unidad)}</span></td>`;
      });
      html += '</tr>';
    });
    html += '</tbody></table></div>';
    return html;
  }

  function renderGrid() {
    const wrap = document.getElementById('tarifas-grid');
    if (Object.keys(matrices).length === 0) {
      wrap.innerHTML = '';
      return;
    }
    // El conmutador vista/edición. La vista es la tabla general de lo que se cobra;
    // Editar abre la tabla elegida (porcentaje o precio por kilo) con las celdas vivas.
    let html = `<div class="tarifas-vista" id="tarifas-vista">
      <button class="vista-btn ${editando === null ? 'on' : ''}" data-vista="cobra">Lo que se cobra</button>
      <button class="vista-btn ${editando === 'pct' ? 'on' : ''}" data-vista="pct">Editar porcentaje</button>
      <button class="vista-btn ${editando === 'kg' ? 'on' : ''}" data-vista="kg">Editar precio por kilo</button>
      ${editando === null ? '' : `<span class="tarifas-hint" style="flex-basis:auto">${editando === 'kg' ? 'Editando los PRECIOS POR KILO: clic en una celda; la ✕ quita ese precio.' : 'Editando los PORCENTAJES: clic en una celda; la ✕ quita ese valor.'} Para copiar un valor a varias celdas, arrastrá el cuadradito de la esquina de abajo.</span>`}
    </div>`;
    for (const s of SERVICIOS_MATRIZ) {
      html += `<div class="tarifa-seccion" id="sec-${s.serv}">`;
      for (const tipo of TIPOS_MATRIZ) {
        const m = matrices[claveM(s.serv, tipo)] || {};
        const hayDatos = (m.kg && m.kg.overrides.length > 0) || (m.pct && m.pct.overrides.length > 0)
          || (m.kg && m.kg.general_tabla) || (m.pct && m.pct.general_tabla);
        const esImpo = tipo === 'import';
        if (esImpo && !hayDatos && !impoAbierta[s.serv]) {
          // Impo sin nada cargado: una línea, no una tabla vacía de cien celdas. El link la
          // abre para poder cargar; los envíos de impo mientras tanto usan el porcentaje.
          html += `<div class="tarifa-impo-vacia">Importación: sin tarifas propias → se cobra con el porcentaje general del cliente.
            <a class="impo-abrir" data-serv="${s.serv}">Cargar tarifas de impo</a></div>`;
          continue;
        }
        html += `<div class="tarifa-sec-head">
          <span class="serv-chip ${s.chip}">${s.chipTxt}</span><h3>${s.nombre}</h3>
          <span class="tipo-tag">${esImpo ? 'Importación' : 'Exportación'}</span>
          ${generalHtml(s.serv, tipo)}</div>`;
        html += tablaHtml(s.serv, tipo);
      }
      html += '</div>';
    }
    wrap.innerHTML = html;
    bindGridEvents();
    renderAlertaCeros();
  }

  // Cuenta las celdas de tarifa por kilo en USD 0 de TODO el cliente y lo dice arriba,
  // en rojo. Un 0 no es "sin precio": vende el flete a cero (pasó con PIO ALVAREZ).
  function renderAlertaCeros() {
    const alerta = document.getElementById('tarifas-alerta');
    if (!alerta) return;
    let ceros = 0;
    for (const k of Object.keys(matrices)) {
      const kg = matrices[k].kg;
      if (kg) ceros += kg.overrides.filter((o) => o.precio_kg === 0).length;
      if (kg && kg.general_tabla && kg.general_tabla.precio_kg === 0) ceros += 1;
    }
    if (ceros > 0) {
      alerta.innerHTML = `● <b>${window.NovaUtils.plural(ceros, 'precio', 'precios')} por kilo en USD 0,00:</b> esas celdas venden el flete GRATIS — un 0 no es "sin precio". Están en rojo en la grilla. Si no es a propósito, cambialas o quitalas.`;
      alerta.style.display = 'block';
    } else {
      alerta.style.display = 'none';
    }
  }

  function bindGridEvents() {
    const wrap = document.getElementById('tarifas-grid');
    // Buscador de peso de los juegos largos (29/09): filtra las filas sin volver al servidor.
    wrap.querySelectorAll('.grid-buscar-input').forEach((inp) => {
      let t = null;
      inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { buscarPeso = inp.value; const s = inp.dataset.serv; renderGrid(); const n = document.querySelector(`#sec-${s} .grid-buscar-input`); if (n) n.focus(); }, 350); });
    });
    wrap.querySelectorAll('.grid-buscar-todo').forEach((b) => b.addEventListener('click', () => { buscarPeso = ''; renderGrid(); }));
    // En la VISTA no se edita nada: para eso está el botón Editar. Pedido de Felipe (13/08).
    if (editando !== null) {
      wrap.querySelectorAll('td.tarifa-cell').forEach((td) => {
        td.addEventListener('click', (e) => {
          if (e.target.classList.contains('cell-del') || e.target.classList.contains('cell-fill')) return;
          if (Date.now() - rellenoSoltado < 300) return; // el clic que cierra un arrastre no abre el editor
          abrirEditorCelda(td);
        });
      });
    }
    wrap.querySelectorAll('.cell-del').forEach((x) => {
      x.addEventListener('click', (e) => {
        e.stopPropagation();
        borrarCelda(x.closest('td'));
      });
    });
    // Borrar un rango viejo entero (solo quedan en cargas anteriores a los tramos).
    wrap.querySelectorAll('.rango-del').forEach((x) => {
      x.addEventListener('click', (e) => {
        e.stopPropagation();
        borrarRango(x.dataset.serv, x.dataset.tipo, Number(x.dataset.min), x.dataset.max === '' ? null : Number(x.dataset.max));
      });
    });
    // Conmutador vista/edición.
    wrap.querySelectorAll('.vista-btn').forEach((b) => {
      b.addEventListener('click', () => {
        editando = b.dataset.vista === 'cobra' ? null : b.dataset.vista;
        renderGrid();
      });
    });
    // Abrir la tabla de impo de un servicio que no tiene nada cargado.
    wrap.querySelectorAll('.impo-abrir').forEach((a) => {
      a.addEventListener('click', () => {
        impoAbierta[a.dataset.serv] = true;
        renderGrid();
      });
    });
    // General por tabla: guardar y quitar, con el servicio y el tipo en el botón.
    wrap.querySelectorAll('.gen-guardar').forEach((b) => {
      b.addEventListener('click', () => guardarGeneral(b.dataset.serv, b.dataset.tipo));
    });
    wrap.querySelectorAll('.gen-quitar').forEach((b) => {
      b.addEventListener('click', () => borrarGeneral(b.dataset.serv, b.dataset.tipo));
    });
    wrap.querySelectorAll('.gen-vaciar').forEach((b) => {
      b.addEventListener('click', () => vaciarMatriz(b.dataset.serv, b.dataset.tipo));
    });
  }

  // Vaciar UNA tabla entera (02/10/2026): para rehacer una matriz que tiene todos los
  // casilleros cargados a mano y no deja aplicar un general nuevo.
  async function vaciarMatriz(serv, tipo) {
    const que = editando === 'kg' ? 'precios por kilo' : 'porcentajes';
    const nombre = `${serv === 'DHL' ? 'DHL' : serv === 'UPS_EXP' ? 'UPS Expedited' : 'UPS Saver'} ${tipo === 'import' ? 'importación' : 'exportación'}`;
    if (!await NovaUtils.confirmar(`¿Vaciar la tabla de ${que} de ${nombre}?\n\nSe borran TODAS sus celdas, rangos, zonas y el general de tabla. No se puede deshacer. Las otras tablas y la tarifa general del cliente quedan como están.`)) return;
    try {
      const r = await NovaAPI.clientes.profit.vaciar(clienteId, { servicio: serv, tipo, tabla: editando === 'kg' ? 'kg' : 'profit' });
      await cargarMatriz();
      NovaUtils.showAlert(alertBox, `Tabla vaciada: ${r.borradas} casillero(s) borrado(s)`, 'success');
    } catch (err) {
      NovaUtils.showAlert(alertBox, err.message);
    }
  }

  async function guardarGeneral(serv, tipo) {
    const input = document.querySelector(`.gen-input[data-serv="${serv}"][data-tipo="${tipo}"]`);
    const val = input ? input.value.trim() : '';
    const n = parseFloat(val);
    if (val === '' || !Number.isFinite(n)) return;
    const cuerpo = { servicio: serv, tipo, zona: null, peso_min: null, peso_max: null };
    // "Manda lo último que se cargó": guardar el general le pone fecha de AHORA y pasa a
    // pisar todos los casilleros de la tabla. El botón está al lado de la grilla y se lo
    // apretaba como "guardar la matriz" después de cargar celdas (30/12, Francisco Novoa:
    // el 90 % recién cargado quedaba tachado por el mismo 79,68 de siempre). Por eso:
    //   · si el número es el que ya estaba, no se guarda nada (los casilleros ya se guardaron);
    //   · si cambia y hay casilleros cargados, se avisa antes de pisarlos.
    {
      const m = matrices[claveM(serv, tipo)] || {};
      const tabla = editando === 'kg' ? m.kg : m.pct;
      const campo = editando === 'kg' ? 'precio_kg' : 'profit_pct';
      const unidad = editando === 'kg' ? 'kg' : 'pct';
      const actual = tabla && tabla.general_tabla ? Number(tabla.general_tabla[campo]) : null;
      const cargados = tabla && Array.isArray(tabla.overrides) ? tabla.overrides.length : 0;
      if (actual !== null && actual === n) {
        NovaUtils.showAlert(alertBox, `El general de esta tabla ya era ${formatoValor(n, unidad)}: no se cambió nada. Los casilleros se guardan solos al escribirlos, no hace falta apretar Guardar.`, 'success');
        return;
      }
      if (cargados && !await NovaUtils.confirmar(`OJO: vas a ${actual === null ? 'poner' : 'cambiar'} el general de esta tabla${actual === null ? '' : ` de ${formatoValor(actual, unidad)}`} a ${formatoValor(n, unidad)}.\n\nLa tabla tiene ${NovaUtils.plural(cargados, 'casillero cargado', 'casilleros cargados')}. Manda lo último que se carga: el ${formatoValor(n, unidad)} va a pisar TODOS esos casilleros hasta que los vuelvas a cargar.\n\nLos casilleros no se borran. ¿Seguir?`)) return;
    }
    try {
      if (editando === 'kg') await NovaAPI.clientes.tarifaKg.guardar(clienteId, { ...cuerpo, precio_kg: n });
      else await NovaAPI.clientes.profit.guardar(clienteId, { ...cuerpo, profit_pct: n });
      await cargarMatriz();
      NovaUtils.showAlert(alertBox, 'General de tabla guardado', 'success');
    } catch (err) {
      NovaUtils.showAlert(alertBox, err.message);
    }
  }

  async function borrarGeneral(serv, tipo) {
    const cuerpo = { servicio: serv, tipo, zona: null, peso_min: null, peso_max: null };
    try {
      if (editando === 'kg') await NovaAPI.clientes.tarifaKg.borrar(clienteId, cuerpo);
      else await NovaAPI.clientes.profit.borrar(clienteId, cuerpo);
      await cargarMatriz();
    } catch (err) {
      NovaUtils.showAlert(alertBox, err.message);
    }
  }
  // zona vacía = la columna "Todas", que es el nivel BANDA: un solo precio para las seis
  // zonas de ese tramo de peso. Es lo que antes hacía la barra de "agregar rango", ahora
  // en un clic y en el mismo lugar donde se mira todo lo demás.
  function coordsDeCelda(td) {
    return {
      zona: td.dataset.zona === '' ? null : Number(td.dataset.zona),
      peso_min: Number(td.dataset.min),
      peso_max: td.dataset.max === '' ? null : Number(td.dataset.max),
    };
  }

  function abrirEditorCelda(td) {
    if (td.querySelector('input')) return;
    const coords = coordsDeCelda(td);
    // El texto de la celda trae el formato ("12%" o "USD 5.00"); acá se necesita el número.
    const crudo = td.querySelector('.cell-val').textContent;
    // Una celda por-pct muestra el porcentaje con el que CAE, no un precio por kilo: el
    // editor arranca vacío para no ofrecer "70" como precio.
    const actual = (crudo === '—' || td.classList.contains('por-pct'))
      ? '' : crudo.replace('%', '').replace('USD', '').trim();
    td.innerHTML = `<input type="number" min="0" step="${editando === 'kg' ? '0.1' : '0.5'}" value="${actual}">`;
    const input = td.querySelector('input');
    input.focus();
    input.select();

    let cerrado = false;
    const cancelar = () => {
      if (cerrado) return;
      cerrado = true;
      renderGrid();
    };
    const confirmar = async () => {
      if (cerrado) return;
      cerrado = true;
      const val = input.value.trim();
      const pct = parseFloat(val);
      if (val === '' || !Number.isFinite(pct)) {
        renderGrid();
        return;
      }
      const cuerpo = {
        servicio: td.dataset.serv,
        tipo: td.dataset.tipo,
        zona: coords.zona,
        peso_min: coords.peso_min,
        peso_max: coords.peso_max,
      };
      try {
        if (editando === 'kg') {
          await NovaAPI.clientes.tarifaKg.guardar(clienteId, { ...cuerpo, precio_kg: pct });
        } else {
          await NovaAPI.clientes.profit.guardar(clienteId, { ...cuerpo, profit_pct: pct });
        }
        await cargarMatriz();
      } catch (err) {
        NovaUtils.showAlert(alertBox, err.message);
        renderGrid();
      }
    };

    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') confirmar();
      else if (ev.key === 'Escape') cancelar();
    });
    input.addEventListener('blur', confirmar);
  }

  // ── Arrastrar para copiar, como en Excel (27/11/2026, Felipe) ──────────────
  // "Supongamos que a un cliente le quiero poner 50 % en zona 1 a 4 y de 5 a 50 kg: escribo
  // en uno de los casilleros, arrastro y se rellenan los casilleros seleccionados."
  // En edición, cada celda con valor tiene un cuadradito abajo a la derecha. Se arrastra y
  // el valor de ESA celda se copia a todo el rectángulo. Reglas:
  //   · no sale de su tabla (un servicio y expo/impo por vez);
  //   · desde una zona se copia a zonas; desde "Todas", solo a la columna "Todas";
  //   · los tramos viejos (fuera del juego del cliente) no se tocan;
  //   · si pisa celdas que ya tenían OTRO valor propio, pregunta antes;
  //   · nada se graba hasta soltar; Escape cancela.
  // Los % van en un solo pedido (el /bulk, que valida todo antes de grabar: o entran todas
  // o ninguna). Los precios por kilo van de a tandas por el mismo camino que la carga a mano.
  const ASA_RELLENO = '<span class="cell-fill" title="Arrastrá para copiar este valor a otras celdas"></span>';
  let relleno = null;        // { origen, valor, celdas, x, y, timer }
  let rellenoSoltado = 0;    // cuándo se soltó el último arrastre

  function celdasDelRelleno(origen, destino) {
    const tabla = origen.closest('table');
    if (!destino || destino.closest('table') !== tabla) return null;
    const filas = [...tabla.tBodies[0].rows];
    const f0 = filas.indexOf(origen.parentNode);
    const f1 = filas.indexOf(destino.parentNode);
    if (f0 < 0 || f1 < 0) return null;
    const enTodas = origen.dataset.zona === '';
    const z0 = enTodas ? null : Number(origen.dataset.zona);
    const z1 = enTodas ? null : (destino.dataset.zona === '' ? TARIFAS_ZONAS[0] : Number(destino.dataset.zona));
    const out = [];
    for (let f = Math.min(f0, f1); f <= Math.max(f0, f1); f++) {
      filas[f].querySelectorAll('td.tarifa-cell').forEach((td) => {
        if (enTodas) { if (td.dataset.zona === '') out.push(td); return; }
        if (td.dataset.zona === '') return;
        const z = Number(td.dataset.zona);
        if (z >= Math.min(z0, z1) && z <= Math.max(z0, z1)) out.push(td);
      });
    }
    return out;
  }

  // Qué se está por copiar, en palabras: "50% → Zona 1 a 4 · 5 a 50 kg · 28 celdas". Es plata:
  // el rango exacto se lee antes de soltar, no se adivina por el dibujo.
  function textoRelleno(r) {
    const zonas = [...new Set(r.celdas.map((td) => td.dataset.zona))];
    const mins = r.celdas.map((td) => Number(td.dataset.min));
    const tope = r.celdas.reduce((m, td) => (m === null || td.dataset.max === '' ? null : Math.max(m, Number(td.dataset.max))), 0);
    const desde = Math.min(...mins);
    const zTxt = zonas[0] === '' ? 'Todas las zonas'
      : (zonas.length === 1 ? `Zona ${zonas[0]}` : `Zona ${Math.min(...zonas.map(Number))} a ${Math.max(...zonas.map(Number))}`);
    const kgTxt = tope === null ? `desde ${desde} kg` : `${desde} a ${tope} kg`;
    return `${formatoValor(r.valor, editando)} → ${zTxt} · ${kgTxt} · ${r.celdas.length === 1 ? '1 celda' : `${r.celdas.length} celdas`}`;
  }

  function pintarRelleno() {
    document.querySelectorAll('#tarifas-grid td.fill-sel').forEach((td) => td.classList.remove('fill-sel'));
    let cartel = document.getElementById('relleno-cartel');
    if (!relleno) { if (cartel) cartel.remove(); return; }
    relleno.celdas.forEach((td) => td.classList.add('fill-sel'));
    if (!cartel) {
      cartel = document.createElement('div');
      cartel.id = 'relleno-cartel';
      document.body.appendChild(cartel);
    }
    cartel.textContent = textoRelleno(relleno);
    cartel.style.left = `${Math.min(relleno.x + 16, window.innerWidth - 330)}px`;
    cartel.style.top = `${Math.max(relleno.y - 38, 6)}px`;
  }

  function moverRelleno() {
    if (!relleno) return;
    const bajo = document.elementFromPoint(relleno.x, relleno.y);
    const td = bajo && bajo.closest ? bajo.closest('td.tarifa-cell') : null;
    const celdas = td ? celdasDelRelleno(relleno.origen, td) : null;
    if (celdas && celdas.length) relleno.celdas = celdas;
    pintarRelleno();
  }

  function terminarRelleno() {
    if (!relleno) return null;
    const r = relleno;
    clearInterval(r.timer);
    relleno = null;
    rellenoSoltado = Date.now();
    document.body.classList.remove('rellenando');
    r.origen.classList.remove('fill-origen');
    const cartel = document.getElementById('relleno-cartel');
    if (cartel) cartel.remove();
    return r;
  }

  async function soltarRelleno() {
    const r = terminarRelleno();
    if (!r) return;
    const destinos = r.celdas.filter((td) => td !== r.origen);
    if (!destinos.length) { pintarRelleno(); return; }
    const unidad = editando;
    const pisa = destinos.filter((td) => td.classList.contains('propio') && td.dataset.val !== '' && Number(td.dataset.val) !== r.valor).length;
    if (pisa && !await NovaUtils.confirmar(`${pisa === 1 ? 'Una de esas celdas ya tiene' : `${pisa} de esas celdas ya tienen`} otro valor cargado. ¿Pisar con ${formatoValor(r.valor, unidad)}?`)) {
      pintarRelleno();
      return;
    }
    const serv = r.origen.dataset.serv;
    const tipo = r.origen.dataset.tipo;
    const coords = destinos.map((td) => coordsDeCelda(td));
    document.getElementById('tarifas-grid').classList.add('guardando-relleno');
    try {
      if (unidad === 'kg') {
        for (let i = 0; i < coords.length; i += 4) {
          await Promise.all(coords.slice(i, i + 4).map((c) => NovaAPI.clientes.tarifaKg.guardar(clienteId, { servicio: serv, tipo, ...c, precio_kg: r.valor })));
        }
      } else {
        await NovaAPI.put(`/clientes/${clienteId}/profit-matrix/bulk`, { servicio: serv, tipo, celdas: coords.map((c) => ({ ...c, profit_pct: r.valor })) });
      }
      NovaUtils.showAlert(alertBox, `Listo: ${formatoValor(r.valor, unidad)} copiado a ${destinos.length === 1 ? 'una celda' : `${destinos.length} celdas`}.`, 'success');
    } catch (err) {
      NovaUtils.showAlert(alertBox, err.message);
    }
    document.getElementById('tarifas-grid').classList.remove('guardando-relleno');
    await cargarMatriz();
  }

  function bindRelleno() {
    const wrap = document.getElementById('tarifas-grid');
    if (!wrap) return;
    wrap.addEventListener('mousedown', (e) => {
      const asa = e.target.closest ? e.target.closest('.cell-fill') : null;
      if (!asa || editando === null || e.button !== 0) return;
      const td = asa.closest('td.tarifa-cell');
      if (!td || td.dataset.val === '' || td.dataset.val === undefined) return;
      const valor = Number(td.dataset.val);
      if (!Number.isFinite(valor)) return;
      e.preventDefault();
      e.stopPropagation();
      relleno = { origen: td, valor, celdas: [td], x: e.clientX, y: e.clientY, timer: null };
      td.classList.add('fill-origen');
      document.body.classList.add('rellenando');
      pintarRelleno();
      // Si el puntero llega al borde, la página (o la tabla larga, que tiene scroll propio)
      // se corre sola, para poder arrastrar hasta tramos que no entran en pantalla.
      relleno.timer = setInterval(() => {
        if (!relleno) return;
        // Solo con el puntero casi AFUERA (27/11): con un margen ancho, soltar cerca del borde
        // corría la página sola y el rectángulo agarraba una fila de más.
        const caja = relleno.origen.closest('.tarifas-grid-wrap.largo');
        const margen = 10;
        let movio = false;
        if (caja) {
          const rc = caja.getBoundingClientRect();
          if (relleno.y > rc.bottom - margen && caja.scrollTop < caja.scrollHeight - caja.clientHeight) { caja.scrollTop += 14; movio = true; }
          else if (relleno.y < rc.top + margen && caja.scrollTop > 0) { caja.scrollTop -= 14; movio = true; }
        }
        if (!movio) {
          if (relleno.y > window.innerHeight - margen) { window.scrollBy(0, 14); movio = true; }
          else if (relleno.y < margen) { window.scrollBy(0, -14); movio = true; }
        }
        if (movio) moverRelleno();
      }, 60);
    });
    document.addEventListener('mousemove', (e) => {
      if (!relleno) return;
      relleno.x = e.clientX;
      relleno.y = e.clientY;
      moverRelleno();
    });
    document.addEventListener('mouseup', () => { if (relleno) soltarRelleno(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && relleno) { terminarRelleno(); pintarRelleno(); }
    });
  }

  async function borrarCelda(td) {
    const coords = coordsDeCelda(td);
    const cuerpo = {
      servicio: td.dataset.serv,
      tipo: td.dataset.tipo,
      zona: coords.zona,
      peso_min: coords.peso_min,
      peso_max: coords.peso_max,
    };
    try {
      if (editando === 'kg') await NovaAPI.clientes.tarifaKg.borrar(clienteId, cuerpo);
      else await NovaAPI.clientes.profit.borrar(clienteId, cuerpo);
      await cargarMatriz();
    } catch (err) {
      NovaUtils.showAlert(alertBox, err.message);
    }
  }

  // Borra un rango de peso completo: la fila de todas las zonas más la de "todas las
  // zonas". Se hace de a una porque cada fila es un registro propio; los 404 de las celdas
  // que no existían se ignoran a propósito (no son un error, simplemente no estaban).
  async function borrarRango(serv, tipo, min, max) {
    const zonas = [...TARIFAS_ZONAS, null];
    let falla = null;
    for (const zona of zonas) {
      try {
        await NovaAPI.clientes.tarifaKg.borrar(clienteId, {
          servicio: serv,
          tipo,
          zona,
          peso_min: min,
          peso_max: max,
        });
      } catch (err) {
        if (!/no encontrada/i.test(err.message || '')) falla = err;
      }
    }
    if (falla) NovaUtils.showAlert(alertBox, falla.message);
    await cargarMatriz();
  }

  function bindTarifas() {
    bindPaso();
    bindRelleno();
    const btnEditar = document.getElementById('btn-editar-tarifas');
    const panel = document.getElementById('tarifas-panel');
    const tabs = document.getElementById('tarifas-tabs');

    btnEditar.addEventListener('click', () => {
      const abrir = panel.classList.contains('hidden');
      panel.classList.toggle('hidden');
      btnEditar.textContent = abrir ? 'Ocultar tarifas' : 'Editar tarifas';
      if (abrir && !tarifasCargado) {
        tarifasCargado = true;
        cargarMatriz();
      }
    });

    // Los botones de servicio LLEVAN a su sección, no cargan nada: toda la matriz ya está
    // en la página. Se marca el activo al hacer clic y también al scrollear (scrollspy).
    tabs.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        tabs.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        const sec = document.getElementById('sec-' + tab.dataset.serv);
        if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
    window.addEventListener('scroll', () => {
      const pills = [...tabs.querySelectorAll('.tab')];
      let activo = 0;
      pills.forEach((p, i) => {
        const sec = document.getElementById('sec-' + p.dataset.serv);
        if (sec && sec.getBoundingClientRect().top < 130) activo = i;
      });
      pills.forEach((p, i) => p.classList.toggle('active', i === activo));
    }, { passive: true });

    // ── Fuel propio ─────────────────────────────────────────────────────────

    const inputFuel = document.getElementById('tarifas-fuel-input');
    async function guardarFuel(valor) {
      try {
        clienteData = await NovaAPI.clientes.actualizar(clienteId, { fuel_pct_propio: valor });
        renderResumenTarifas(clienteData);
        renderModo();
        NovaUtils.showAlert(
          alertBox,
          valor === null ? 'El cliente vuelve al fuel de Configuracion' : 'Fuel propio guardado',
          'success'
        );
      } catch (err) {
        NovaUtils.showAlert(alertBox, err.message);
      }
    }
    document.getElementById('btn-guardar-fuel').addEventListener('click', () => {
      // Cualquier decimal, con coma o con punto (05/10/2026): antes el step de 0,5 rechazaba 31,75.
      const val = inputFuel.value.trim().replace(',', '.');
      if (val === '') return guardarFuel(null);
      const n = Math.round(parseFloat(val) * 100) / 100;
      if (!Number.isFinite(n) || n < 0) {
        NovaUtils.showAlert(alertBox, 'El fuel propio tiene que ser un numero mayor o igual a 0');
        return;
      }
      guardarFuel(n);
    });
    document.getElementById('btn-borrar-fuel').addEventListener('click', () => guardarFuel(null));

    // Seguro propio: los dos campos se guardan juntos. Sin porcentaje no hay regla posible,
    // asi que vaciar el porcentaje borra tambien el minimo y el cliente vuelve al courier.
    const inputSegPct = document.getElementById('tarifas-seguro-pct');
    const inputSegMin = document.getElementById('tarifas-seguro-min');
    async function guardarSeguro(pctVal, minVal) {
      try {
        clienteData = await NovaAPI.clientes.actualizar(clienteId, {
          seguro_pct_propio: pctVal,
          seguro_min_propio: pctVal === null ? null : minVal,
        });
        renderSeguro();
        renderResumenTarifas(clienteData);
        NovaUtils.showAlert(
          alertBox,
          pctVal === null
            ? 'El cliente vuelve al seguro de cada courier'
            : 'Seguro propio guardado',
          'success'
        );
      } catch (err) {
        NovaUtils.showAlert(alertBox, err.message);
      }
    }
    document.getElementById('btn-guardar-seguro').addEventListener('click', () => {
      const valPct = inputSegPct.value.trim();
      if (valPct === '') return guardarSeguro(null, null);
      const n = parseFloat(valPct);
      if (!Number.isFinite(n) || n < 0) {
        NovaUtils.showAlert(alertBox, 'El seguro propio tiene que ser un numero mayor o igual a 0');
        return;
      }
      const valMin = inputSegMin.value.trim();
      let m = null;
      if (valMin !== '') {
        m = parseFloat(valMin);
        if (!Number.isFinite(m) || m < 0) {
          NovaUtils.showAlert(alertBox, 'El minimo tiene que ser un numero mayor o igual a 0');
          return;
        }
      }
      guardarSeguro(n, m);
    });
    document.getElementById('btn-borrar-seguro').addEventListener('click', () => guardarSeguro(null, null));

  }

  // ── El tarifario que se le manda AL CLIENTE ───────────────────────────────
  //
  // El panel NO calcula nada: junta las opciones, arma el query string y se lo pasa a
  // pages/tarifario.html, que es la hoja de verdad. La vista previa y el PDF son la MISMA
  // página; por eso "Imprimir" es literalmente imprimir el iframe que se está viendo.
  //
  // Los cuatro escenarios de arriba existen para que el empleado que no conoce el detalle
  // no tenga que entender quince casillas: elige uno y ya queda bien.

  const ESCENARIOS = {
    uno: {
      ayuda: 'El cliente pidió un servicio concreto. Sale ese, con su nombre y sus notas.',
      aplicar: (o) => { o.nombrar = true; },
    },
    varios: {
      ayuda: 'Comparativa: una tabla por servicio, cada una con su nombre. Para cuando el cliente elige.',
      aplicar: (o) => { o.nombrar = true; },
    },
    unico: {
      ayuda: 'Elegí un servicio y el tarifario sale sin decir cuál es, para después despachar '
        + 'por donde convenga. Las notas tampoco nombran couriers.',
      aplicar: (o) => { o.nombrar = false; },
    },
    libre: { ayuda: 'Todo a mano.', aplicar: () => {} },
  };

  // ── Aumento de tarifa (20/10/2026) ────────────────────────────────────────
  // Un % sobre el PRECIO DE VENTA, aplicado de una vez al % general, a las celdas de las tres
  // matrices (export e import) y a los precios por kilo. Nada se graba hasta "Aplicar"; la
  // vista previa lista cada valor antes → después. El último aumento se puede deshacer.
  const NOMBRE_SERV = { DHL: 'DHL', UPS_EXP: 'UPS Expedited', UPS_SAVER: 'UPS Saver' };
  const NOMBRE_TIPO = { export: 'Exportación', import: 'Importación' };
  // Lo último que pasó al deshacer (resultado o error): se muestra al lado del botón.
  let avisoAumento = null;
  async function cargarUltimoAumento() {
    const cont = document.getElementById('tarifas-ultimo-aumento');
    if (!cont) return;
    try {
      const h = await NovaAPI.clientes.aumento.historial(clienteId);
      const vivo = h.find((x) => !x.revertido_en);
      const ultimo = h[0];
      if (!ultimo) { cont.innerHTML = ''; return; }
      const f = (d) => NovaUtils.formatDate ? NovaUtils.formatDate(String(d).slice(0, 10)) : String(d).slice(0, 10);
      const sg = (x) => `${x.pct > 0 ? '+' : ''}${esc(x.pct)} %`;
      // Arriba, el último aumento que sigue aplicado (el único que se puede deshacer).
      let html = '<div class="aum-linea">';
      if (vivo) {
        html += `Último aumento: <b>${sg(vivo)}</b> sobre ${vivo.cambios} valor(es), el ${f(vivo.creado_en)}${vivo.usuario ? ' por ' + esc(vivo.usuario) : ''}.<button class="btn btn-sm btn-outline" id="btn-deshacer-aumento" title="Vuelve cada valor a lo que era antes de ese aumento">Deshacer</button>`;
      } else {
        html += `Último aumento (${sg(ultimo)}, ${f(ultimo.creado_en)}) fue deshecho el ${f(ultimo.revertido_en)}.`;
      }
      html += '</div>';
      // Abajo, el historial completo (02/12/2026): cada aumento queda a la vista aunque se
      // apliquen otros después. Va plegado para que no moleste cuando haya varios.
      if (h.length > 1) {
        const vivos = h.filter((x) => !x.revertido_en).length;
        html += `<details class="aum-historial"><summary>Historial de aumentos (${h.length}${vivos !== h.length ? `, ${vivos} aplicado${vivos === 1 ? '' : 's'}` : ''})</summary>
          <table><thead><tr><th>Fecha</th><th>Aumento</th><th>Valores</th><th>Usuario</th><th>Estado</th></tr></thead><tbody>${
            h.map((x) => `<tr class="${x.revertido_en ? 'aum-deshecho' : ''}"><td>${f(x.creado_en)}</td><td><b>${sg(x)}</b></td><td>${x.cambios}</td><td>${esc(x.usuario || '—')}</td><td>${x.revertido_en ? `Deshecho el ${f(x.revertido_en)}${x.revertido_por ? ' por ' + esc(x.revertido_por) : ''}${x.revertido_nota ? ` <span class="aum-nota" title="${esc(x.revertido_nota)}">(en parte)</span>` : ''}` : 'Aplicado'}</td></tr>`).join('')
          }</tbody></table></details>`;
      }
      if (avisoAumento) html += `<p class="aum-aviso ${avisoAumento.tipo === 'error' ? 'es-error' : 'es-ok'}" role="status">${esc(avisoAumento.texto)}</p>`;
      cont.innerHTML = html;
      const btnDes = document.getElementById('btn-deshacer-aumento');
      if (btnDes) {
        // 03/12/2026: antes de deshacer se mira la matriz de HOY y se dice qué va a pasar.
        // Si se tocó después del aumento, se deshace lo que sigue igual y se avisa el resto.
        // El resultado (o el error) queda escrito acá, al lado del botón: antes salía arriba
        // de todo de la pantalla y la oficina no lo veía ("el botón no surte efecto").
        btnDes.addEventListener('click', async () => {
          const titulo = `el aumento de ${vivo.pct > 0 ? '+' : ''}${vivo.pct} % del ${f(vivo.creado_en)}`;
          btnDes.disabled = true;
          try {
            const plan = await NovaAPI.clientes.aumento.planDeshacer(clienteId, vivo.id);
            const r = plan.resumen;
            if (!r.restaurar) {
              avisoAumento = { tipo: 'error', texto: `No hay nada para volver atrás: ningún valor quedó como lo dejó ${titulo} (${r.cambiadas} se cambiaron después${r.desaparecidas ? ` y ${r.desaparecidas} celdas ya no existen` : ''}). Si hace falta, corregí la matriz a mano.` };
              await cargarUltimoAumento(); return;
            }
            let pregunta = `¿Deshacer ${titulo}? Cada valor vuelve a lo que era antes.`;
            if (!plan.completo) {
              const ej = (plan.cambiadas || []).slice(0, 4).map((c) => `  · ${c.celda}: hoy ${c.actual}${c.esperaba != null ? ` (el aumento lo había dejado en ${c.esperaba})` : ''}`).join('\n');
              pregunta = `La matriz cambió después de ${titulo}.\n\n`
                + `· ${r.restaurar} valor(es) siguen como los dejó el aumento: VUELVEN al valor de antes.\n`
                + (r.cambiadas ? `· ${r.cambiadas} se cambiaron a mano después: NO se tocan.\n${ej}${plan.cambiadas.length > 4 ? '\n  · …' : ''}\n` : '')
                + (r.ya ? `· ${r.ya} ya están en el valor de antes.\n` : '')
                + (r.desaparecidas ? `· ${r.desaparecidas} celda(s) del aumento ya no existen en la matriz.\n` : '')
                + (r.nuevas ? `· ${r.nuevas} celda(s) son nuevas (no eran parte del aumento): no se tocan.\n` : '')
                + '\n¿Deshacer lo que se puede?';
            }
            if (!await NovaUtils.confirmar(pregunta)) { btnDes.disabled = false; return; }
            const out = await NovaAPI.clientes.aumento.revertir(clienteId, vivo.id, !plan.completo);
            avisoAumento = { tipo: 'ok', texto: out.parcial
              ? `Aumento deshecho en parte: ${out.resumen.restaurar} valor(es) volvieron a lo de antes${out.resumen.cambiadas ? `; ${out.resumen.cambiadas} no se tocaron porque se habían cambiado después` : ''}.`
              : 'Aumento deshecho: las tarifas volvieron a lo de antes.' };
            NovaUtils.showAlert(alertBox, avisoAumento.texto, 'success');
            tarifasCargado = true;
            await cargarMatriz();
            await cargarUltimoAumento();
          } catch (e) {
            avisoAumento = { tipo: 'error', texto: e.message || 'No se pudo deshacer el aumento.' };
            NovaUtils.showAlert(alertBox, avisoAumento.texto, 'error');
            await cargarUltimoAumento();
          }
        });
      }
    } catch (_) { cont.innerHTML = ''; }
  }

  function bindAumento() {
    const $ = (id) => document.getElementById(id);
    const modal = $('aumento-modal');
    const btn = $('btn-aumentar-tarifa');
    if (!modal || !btn) return;
    const inPct = $('aumento-pct');
    const que = $('aumento-que');
    const prevEl = $('aumento-preview');
    const totalEl = $('aumento-total');
    const btnAplicar = $('aumento-aplicar');
    let incluir = { general: true, kg: true, tablas: {} }; // tablas: 'SERV|tipo' → bool
    let preview = null;
    let timer = null;
    let pidiendo = 0;
    const fmt2 = (n) => Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const coord = (f) => `${f.zona != null ? 'zona ' + f.zona : 'todas las zonas'} · ${f.peso_min != null ? (f.peso_max != null ? `${f.peso_min}–${f.peso_max} kg` : `${f.peso_min}+ kg`) : 'todos los pesos'}`;

    const pedidoActual = () => {
      const pct = Number(String(inPct.value).replace(',', '.'));
      const tablas = Object.keys(incluir.tablas).filter((k) => incluir.tablas[k]).map((k) => { const [servicio, tipo] = k.split('|'); return { servicio, tipo }; });
      return { pct, general: incluir.general, kg: incluir.kg, tablas };
    };

    function renderQue(p) {
      // Tildes: general, cada tabla con lo que tiene, precio por kilo.
      const gen = p.general;
      const partes = [];
      partes.push(`<label class="${gen.antes ? '' : 'vacia'}"><input type="checkbox" data-que="general" ${incluir.general ? 'checked' : ''} ${gen.antes ? '' : 'disabled'}> % general${gen.antes ? ` (${esc(gen.antes)} %)` : ' (no tiene)'}</label>`);
      for (const t of p.por_tabla) {
        const k = `${t.servicio}|${t.tipo}`;
        const n = t.celdas_pct + t.celdas_kg;
        if (incluir.tablas[k] === undefined) incluir.tablas[k] = true;
        partes.push(`<label class="${n ? '' : 'vacia'}"><input type="checkbox" data-que="tabla" data-k="${k}" ${incluir.tablas[k] ? 'checked' : ''} ${n ? '' : 'disabled'}> ${NOMBRE_SERV[t.servicio]} ${NOMBRE_TIPO[t.tipo].toLowerCase()}${n ? ` (${t.celdas_pct ? t.celdas_pct + ' %' : ''}${t.celdas_pct && t.celdas_kg ? ' + ' : ''}${t.celdas_kg ? t.celdas_kg + ' por kilo' : ''})` : ' (vacía)'}</label>`);
      }
      const totKg = p.por_tabla.reduce((s, t) => s + t.celdas_kg, 0);
      partes.push(`<label class="${totKg ? '' : 'vacia'}"><input type="checkbox" data-que="kg" ${incluir.kg ? 'checked' : ''} ${totKg ? '' : 'disabled'}> precios por kilo</label>`);
      que.innerHTML = partes.join('');
      que.querySelectorAll('input[type=checkbox]').forEach((cb) => cb.addEventListener('change', () => {
        if (cb.dataset.que === 'general') incluir.general = cb.checked;
        else if (cb.dataset.que === 'kg') incluir.kg = cb.checked;
        else incluir.tablas[cb.dataset.k] = cb.checked;
        pedirPreview();
      }));
    }

    function renderPreview(p) {
      const pct = p.pct;
      const clase = pct < 0 ? 'despues baja' : 'despues';
      let html = '';
      if (p.general.incluido && p.general.antes) {
        html += `<h4>% general del cliente</h4><table><thead><tr><th>Qué</th><th class="n">Hoy</th><th class="n">Después</th></tr></thead><tbody><tr><td>Ganancia sobre el flete</td><td class="n">${fmt2(p.general.antes)} %</td><td class="n ${clase}">${fmt2(p.general.despues)} %</td></tr></tbody></table>`;
      }
      const grupos = new Map();
      for (const f of p.filas_pct) { const k = `${f.servicio}|${f.tipo}`; if (!grupos.has(k)) grupos.set(k, { pct: [], kg: [] }); grupos.get(k).pct.push(f); }
      for (const f of p.filas_kg) { const k = `${f.servicio}|${f.tipo}`; if (!grupos.has(k)) grupos.set(k, { pct: [], kg: [] }); grupos.get(k).kg.push(f); }
      for (const [k, g] of grupos) {
        const [servicio, tipo] = k.split('|');
        // Una matriz de paso 0,5 kg tiene miles de celdas (Cavalier: 3.606 por servicio): se
        // listan las primeras y se dice cuántas más cambian igual.
        const TOPE = 40;
        html += `<h4>${esc(NOMBRE_SERV[servicio])} · ${esc(NOMBRE_TIPO[tipo])} <small style="font-weight:normal;color:#666">(${g.pct.length + g.kg.length} valores)</small></h4><table><thead><tr><th>Celda</th><th>Tipo</th><th class="n">Hoy</th><th class="n">Después</th></tr></thead><tbody>`;
        for (const f of g.pct.slice(0, TOPE)) html += `<tr><td>${esc(coord(f))}</td><td>% ganancia</td><td class="n">${fmt2(f.antes)} %</td><td class="n ${clase}">${fmt2(f.despues)} %</td></tr>`;
        for (const f of g.kg.slice(0, Math.max(0, TOPE - g.pct.length))) html += `<tr><td>${esc(coord(f))}</td><td>USD por kilo</td><td class="n">${fmt2(f.antes)}</td><td class="n ${clase}">${fmt2(f.despues)}</td></tr>`;
        const resto = g.pct.length + g.kg.length - TOPE;
        if (resto > 0) html += `<tr><td colspan="4" class="tarifas-hint">… y ${resto.toLocaleString('es-AR')} celda(s) más de esta tabla, todas × ${(1 + pct / 100).toLocaleString('es-AR', { maximumFractionDigits: 4 })} sobre el precio.</td></tr>`;
        html += '</tbody></table>';
      }
      if (!html) html = '<p class="tarifas-hint">Con lo tildado no hay nada que cambiar.</p>';
      prevEl.innerHTML = html;
      totalEl.textContent = p.total_cambios ? `${p.total_cambios} valor(es) van a cambiar. El precio de venta ${pct > 0 ? 'sube' : 'baja'} ${Math.abs(pct)} %.` : '';
      btnAplicar.disabled = !p.total_cambios;
    }

    function pedirPreview() {
      clearTimeout(timer);
      const { pct } = pedidoActual();
      if (!Number.isFinite(pct) || pct === 0) { prevEl.innerHTML = '<p class="tarifas-hint">Escribí el porcentaje para ver qué cambiaría.</p>'; totalEl.textContent = ''; btnAplicar.disabled = true; preview = null; return; }
      timer = setTimeout(async () => {
        const n = ++pidiendo;
        try {
          const p = await NovaAPI.clientes.aumento.preview(clienteId, pedidoActual());
          if (n !== pidiendo) return;
          preview = p;
          renderQue(p);
          renderPreview(p);
        } catch (e) {
          if (n !== pidiendo) return;
          preview = null; btnAplicar.disabled = true; totalEl.textContent = '';
          prevEl.innerHTML = `<p class="tarifas-hint" style="color:#b71c1c">${esc(e.message)}</p>`;
        }
      }, 250);
    }

    btn.addEventListener('click', async () => {
      incluir = { general: true, kg: true, tablas: {} };
      inPct.value = '';
      preview = null; btnAplicar.disabled = true; totalEl.textContent = '';
      prevEl.innerHTML = '<p class="tarifas-hint">Escribí el porcentaje para ver qué cambiaría.</p>';
      modal.classList.remove('hidden');
      // Los tildes se arman con una previa a +1 % (solo para contar qué tiene el cliente).
      try { renderQue(await NovaAPI.clientes.aumento.preview(clienteId, { pct: 1 })); } catch (_) { que.innerHTML = ''; }
      inPct.focus();
    });
    inPct.addEventListener('input', pedirPreview);
    $('aumento-cerrar').addEventListener('click', () => modal.classList.add('hidden'));
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.add('hidden'); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.classList.contains('hidden')) modal.classList.add('hidden'); });

    btnAplicar.addEventListener('click', async () => {
      if (!preview || !preview.total_cambios) return;
      const pct = preview.pct;
      if (!await NovaUtils.confirmar(`¿Aplicar ${pct > 0 ? '+' : ''}${pct} % a ${preview.total_cambios} valor(es) de ${preview.cliente.nombre}? El precio de venta ${pct > 0 ? 'sube' : 'baja'} ${Math.abs(pct)} %. Se puede deshacer desde la tarjeta de tarifas.`)) return;
      btnAplicar.disabled = true;
      try {
        const out = await NovaAPI.clientes.aumento.aplicar(clienteId, pedidoActual());
        modal.classList.add('hidden');
        NovaUtils.showAlert(alertBox, `Tarifa ${pct > 0 ? 'aumentada' : 'bajada'} ${Math.abs(pct)} %: ${out.total_cambios} valor(es) actualizados.`, 'success');
        tarifasCargado = true;
        await cargarMatriz();
        await cargarUltimoAumento();
      } catch (e) {
        btnAplicar.disabled = false;
        NovaUtils.showAlert(alertBox, 'No se aplicó: ' + e.message, 'error');
      }
    });
    cargarUltimoAumento();
  }

  function bindTarifario() {
    const modal = document.getElementById('tarifario-modal');
    if (!modal) return;
    const $ = (id) => document.getElementById(id);
    const preview = $('t-preview');
    const alerta = $('t-alerta');
    let escenario = 'uno';

    const serviciosElegidos = () => {
      const s = [];
      if ($('t-dhl').checked) s.push('DHL');
      if ($('t-ups-exp').checked) s.push('UPS_EXP');
      if ($('t-ups-sav').checked) s.push('UPS_SAVER');
      return s;
    };

    // El juego COMPLETO de opciones como objeto. Es lo que viaja en el query string de la
    // vista previa, lo que se emite al imprimir, y lo que se guarda en un preset: una
    // sola fuente para las tres cosas.
    function opcionesObj() {
      const combinar = escenario === 'unico' || (escenario === 'libre' && !$('t-nombrar').checked);
      return {
        escenario,
        servicios: serviciosElegidos().join(','),
        tipo: $('t-tipo').value,
        desde: $('t-desde').value || '0.5',
        hasta: $('t-hasta').value || '50',
        paso: $('t-paso').value,
        combinar: combinar ? '1' : '0',
        // Fijo en el más caro, sin selector: ver el comentario del HTML donde estaba.
        base: 'alto',
        documentos: $('t-documentos').checked ? '1' : '0',
        marca: $('t-marca').value,
        logo: $('t-logo').checked ? '1' : '0',
        nombrar: $('t-nombrar').checked ? '1' : '0',
        nombre_cliente: $('t-nombre-cliente').checked ? '1' : '0',
        notas: $('t-notas').checked ? '1' : '0',
        destinos: $('t-destinos').checked ? '1' : '0',
        fuel: $('t-fuel').checked ? '1' : '0',
        vence: $('t-vence').value || '0',
      };
    }

    function queryString() {
      return new URLSearchParams({ cliente: clienteId, ...opcionesObj() }).toString();
    }

    /** Aplica un juego de opciones guardado (preset) a los controles del panel. */
    function aplicarOpciones(o) {
      if (!o) return;
      const servicios = String(o.servicios || 'DHL').split(',');
      $('t-dhl').checked = servicios.includes('DHL');
      $('t-ups-exp').checked = servicios.includes('UPS_EXP');
      $('t-ups-sav').checked = servicios.includes('UPS_SAVER');
      if (o.tipo) $('t-tipo').value = o.tipo;
      if (o.desde) $('t-desde').value = o.desde;
      if (o.hasta) $('t-hasta').value = o.hasta;
      if (o.paso) $('t-paso').value = o.paso;
      if (o.marca) $('t-marca').value = o.marca;
      const chk = (id, v, def) => { $(id).checked = v === undefined ? def : String(v) === '1'; };
      chk('t-documentos', o.documentos, true);
      chk('t-logo', o.logo, true);
      chk('t-nombrar', o.nombrar, true);
      chk('t-nombre-cliente', o.nombre_cliente, true);
      chk('t-notas', o.notas, true);
      chk('t-destinos', o.destinos, true);
      chk('t-fuel', o.fuel, false);
      if (o.vence !== undefined) $('t-vence').value = o.vence;
      aplicarEscenario(o.escenario || 'libre');
    }

    let pedido = null;
    function refrescar() {
      const servicios = serviciosElegidos();
      const avisos = [];
      if (!servicios.length) avisos.push('Elegí al menos un servicio.');
      if (escenario === 'unico' && servicios.length > 1) {
        avisos.push('Tildaste más de un servicio y el tarifario no los va a nombrar: en cada '
          + 'casilla se imprime <b>el precio más caro</b> de los tildados, para que no quede '
          + 'corto si después despachás por el otro.');
      }
      // Avisos, no frenos. Felipe pidió expresamente que no bloquee: la oficina se asegura
      // de que el cliente tenga las tarifas completas antes de mandarlo.
      if (avisos.length) { alerta.innerHTML = avisos.join('<br>'); alerta.classList.remove('hidden'); } else {
        alerta.classList.add('hidden');
      }
      if (!servicios.length) return;

      // Un respiro antes de pedir: cada tecleo en "hasta" dispararía cientos de celdas.
      clearTimeout(pedido);
      pedido = setTimeout(() => { preview.src = `tarifario.html?${queryString()}`; }, 350);
    }

    function aplicarEscenario(nombre) {
      escenario = nombre;
      modal.querySelectorAll('.t-esc').forEach((b) => b.classList.toggle('active', b.dataset.esc === nombre));
      $('t-esc-ayuda').textContent = ESCENARIOS[nombre].ayuda;
      const o = {};
      ESCENARIOS[nombre].aplicar(o);
      if (o.nombrar !== undefined) $('t-nombrar').checked = o.nombrar;
      refrescar();
    }

    modal.querySelectorAll('.t-esc').forEach((b) => {
      b.addEventListener('click', () => aplicarEscenario(b.dataset.esc));
    });
    modal.querySelectorAll('.t-rango').forEach((b) => {
      b.addEventListener('click', () => {
        modal.querySelectorAll('.t-rango').forEach((x) => x.classList.toggle('active', x === b));
        $('t-desde').value = b.dataset.desde;
        $('t-hasta').value = b.dataset.hasta;
        $('t-paso').value = b.dataset.paso;
        refrescar();
      });
    });
    modal.querySelectorAll('input, select').forEach((el) => {
      el.addEventListener('change', refrescar);
      if (el.type === 'number') el.addEventListener('input', refrescar);
    });

    document.getElementById('btn-armar-tarifario').addEventListener('click', () => {
      modal.classList.remove('hidden');
      aplicarEscenario(escenario);
      // Al abrir se refrescan presets y enviados: otro usuario pudo haber agregado.
      cargarPresets();
      cargarEnviados();
    });
    $('tarifario-cerrar').addEventListener('click', () => modal.classList.add('hidden'));
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.add('hidden'); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !modal.classList.contains('hidden')) modal.classList.add('hidden');
    });

    // ── Imprimir = EMITIR: generar, registrar y recién ahí imprimir ─────────
    //
    // El orden importa: primero se emite (el servidor genera la grilla y la archiva con
    // fecha y usuario), después el iframe se redibuja DESDE lo archivado, y eso es lo que
    // se imprime. Así lo registrado y lo impreso son la misma hoja por construcción, y
    // ante un "vos me pasaste este precio" se reabre tal cual desde "Enviados".
    $('t-imprimir').addEventListener('click', async () => {
      const btn = $('t-imprimir');
      btn.disabled = true;
      const textoOriginal = btn.textContent;
      btn.textContent = 'Registrando…';
      try {
        const { id } = await NovaAPI.clientes.tarifarioEmitir(clienteId, opcionesObj());
        await new Promise((res, rej) => {
          preview.onload = res;
          preview.onerror = rej;
          preview.src = `tarifario.html?emitido=${id}`;
        });
        // El onload dispara con el HTML cargado pero los datos todavía en viaje: un
        // respiro para que la hoja termine de dibujarse antes del diálogo de imprimir.
        await new Promise((res) => setTimeout(res, 600));
        preview.contentWindow.focus();
        preview.contentWindow.print();
        cargarEnviados();
      } catch (err) {
        // Si el registro falla, imprimir lo que se está viendo sigue siendo posible:
        // el registro es un respaldo, no una traba para mandarle el precio al cliente.
        NovaUtils.showAlert(alertBox, `No se pudo registrar la emisión (${err.message}); se imprime sin registrar.`);
        preview.contentWindow.focus();
        preview.contentWindow.print();
      } finally {
        btn.disabled = false;
        btn.textContent = textoOriginal;
      }
    });
    $('t-excel').addEventListener('click', () => {
      // El Excel queda registrado del lado del servidor (bajarlo ES mandarlo).
      window.location.href = NovaAPI.clientes.tarifarioExcelUrl(clienteId, queryString());
      setTimeout(cargarEnviados, 1500);
    });

    // ── Presets ─────────────────────────────────────────────────────────────
    let presetsCache = [];
    async function cargarPresets() {
      try {
        presetsCache = await NovaAPI.tarifario.presets();
        const sel = $('t-preset');
        const actual = sel.value;
        sel.innerHTML = '<option value="">— elegir —</option>'
          + presetsCache.map((p) => `<option value="${p.id}">${p.nombre}</option>`).join('');
        sel.value = actual;
      } catch { /* sin presets no se rompe nada */ }
    }
    $('t-preset').addEventListener('change', () => {
      const p = presetsCache.find((x) => String(x.id) === $('t-preset').value);
      $('t-preset-borrar').classList.toggle('hidden', !p);
      if (p) aplicarOpciones(p.opciones);
    });
    $('t-preset-guardar').addEventListener('click', async () => {
      const elegido = presetsCache.find((x) => String(x.id) === $('t-preset').value);
      const nombre = await NovaUtils.pedir('Nombre del preset (el mismo nombre lo pisa):', elegido ? elegido.nombre : '');
      if (!nombre || !nombre.trim()) return;
      try {
        await NovaAPI.tarifario.guardarPreset(nombre.trim(), opcionesObj());
        await cargarPresets();
        const nuevo = presetsCache.find((x) => x.nombre === nombre.trim());
        if (nuevo) { $('t-preset').value = String(nuevo.id); $('t-preset-borrar').classList.remove('hidden'); }
      } catch (err) {
        NovaUtils.showAlert(alertBox, `No se pudo guardar el preset: ${err.message}`);
      }
    });
    $('t-preset-borrar').addEventListener('click', async () => {
      const p = presetsCache.find((x) => String(x.id) === $('t-preset').value);
      if (!p || !await NovaUtils.confirmar(`¿Borrar el preset "${p.nombre}"?`)) return;
      await NovaAPI.tarifario.borrarPreset(p.id);
      $('t-preset').value = '';
      $('t-preset-borrar').classList.add('hidden');
      cargarPresets();
    });

    // ── Enviados a este cliente ─────────────────────────────────────────────
    async function cargarEnviados() {
      try {
        const lista = await NovaAPI.clientes.tarifarioEmitidos(clienteId);
        const ul = $('t-enviados');
        if (!lista.length) {
          ul.innerHTML = '<li class="t-env-vacio">Ninguno todavía.</li>';
          return;
        }
        ul.innerHTML = lista.map((e) => {
          const o = e.opciones || {};
          const que = [
            o.combinar === '1' ? 'único' : (o.servicios || '').replaceAll('UPS_EXP', 'UPS Exp').replaceAll('UPS_SAVER', 'UPS Sav'),
            `${o.desde || '?'}–${o.hasta || '?'} kg`,
            e.formato === 'excel' ? 'Excel' : 'PDF',
          ].join(' · ');
          const cuando = String(e.creado_en || '').slice(0, 16).replace('-', '/').replace('-', '/');
          return `<li data-emitido="${e.id}" title="Reabrir la hoja tal como salió, con sus precios y su fecha">`
            + `<span class="t-env-que">${que}${e.usuario ? ` — ${e.usuario}` : ''}</span>`
            + `<span class="t-env-cuando">${cuando}</span></li>`;
        }).join('');
      } catch { /* la lista es informativa; si falla no rompe el panel */ }
    }
    $('t-enviados').addEventListener('click', (e) => {
      const li = e.target.closest('li[data-emitido]');
      if (!li) return;
      // La vista previa pasa a mostrar la emisión archivada (precios y fecha de ESE día).
      modal.querySelectorAll('#t-enviados li').forEach((x) => x.classList.toggle('activo', x === li));
      clearTimeout(pedido);
      preview.src = `tarifario.html?emitido=${li.dataset.emitido}`;
    });
    // Tocar cualquier opción vuelve a la vista previa en vivo (refrescar() ya lo hace);
    // solo hay que soltar el resaltado de la emisión.
    modal.querySelectorAll('.tarifario-opciones input, .tarifario-opciones select').forEach((el) => {
      el.addEventListener('change', () => {
        modal.querySelectorAll('#t-enviados li').forEach((x) => x.classList.remove('activo'));
      });
    });

    cargarPresets();
    cargarEnviados();
  }

  // ── Links de cotización ───────────────────────────────
  // La cara de oficina de la puerta pública. El link se arma acá y la URL se copia y
  // se manda por WhatsApp; el cliente cotiza solo, con la tarifa de ESTE cliente,
  // resuelta en el servidor. Dar de baja lo apaga al instante (la página pública del
  // link muestra el motivo y el WhatsApp).

  // ── Cotizaciones del cliente ─────────────────────────────────────────────────
  // La lista vivia abajo del cotizador y Felipe pidio sacarla de ahi (26/08): contaminaba
  // la vista y su casa natural es este perfil. ACA vive el boton Aceptar — el unico lugar
  // del sistema donde se marca que opcion confirmo el cliente (el precio acordado del
  // caso Asaplast). El ▸ abre la misma tabla que se le envio, para reenviarla.
  const ctzAbiertas = new Set();

  function ctzFmt(n) {
    return n == null ? '—'
      : 'USD ' + Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function ctzServicioCorto(svc) {
    if (/Expedited/i.test(svc)) return 'UPS W.E';
    if (/Saver/i.test(svc)) return 'UPS W.S';
    if (/DHL/i.test(svc)) return 'DHL';
    return svc || '—';
  }

  function ctzFecha(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
  }

  async function cargarCotizacionesCliente() {
    const cont = document.getElementById('ctz-lista');
    if (!cont) return;
    const estado = document.getElementById('ctz-filtro-estado').value;
    try {
      const filas = await NovaAPI.cotizaciones.listar({
        cliente_id: clienteId, estado: estado || undefined, limite: 60,
      });
      if (!filas.length) {
        cont.innerHTML = '<div class="ctz-vacio">Este cliente no tiene cotizaciones guardadas.'
          + ' Se guardan desde el cotizador, con el botón "Guardar este precio".</div>';
        return;
      }
      cont.innerHTML = '<table class="ctz-tabla"><thead><tr>'
        + '<th></th><th>N°</th><th>Fecha</th><th>Destino</th><th>Peso fact.</th><th>Opciones</th>'
        + '<th>Acordado</th><th>Estado</th><th>Vence</th><th></th></tr></thead><tbody>'
        + filas.map((f) => {
          const ops = f.opciones_resumen || [];
          /* Qué opciones se GUARDARON (el botón "Guardar este precio" está al lado de cada
             servicio, así que la marca `viaja` dice cuál eligió la oficina). Pedido de Felipe
             (10/09): volver a preguntar qué servicio se confirmó era redundante. Con UNA
             guardada, el botón es directo "Aceptada ✓"; con varias, se elige solo entre esas;
             sin marca (cotizaciones viejas), como antes. */
          const conocenMarca = ops.some((o) => o.viaja !== undefined);
          const guardadas = conocenMarca ? ops.filter((o) => o.viaja) : ops;
          const acciones = f.estado === 'aceptada'
            ? `<button data-accion="estado" data-id="${f.id}" data-estado="emitida">Desmarcar</button>`
            : (guardadas.length === 1
              ? `<button data-accion="aceptar" data-id="${f.id}" data-servicio="${guardadas[0].servicio}" class="ctz-btn-ok"`
                + ` title="El cliente aceptó la cotización (${guardadas[0].servicio})">✓ Aceptada</button>`
              : guardadas.map((o) => `<button data-accion="aceptar" data-id="${f.id}" data-servicio="${o.servicio}"`
                + ` title="El cliente aceptó ${o.servicio}">Aceptar ${ctzServicioCorto(o.servicio)}</button>`).join(''))
              + `<button data-accion="estado" data-id="${f.id}" data-estado="rechazada">Rechazar</button>`;
          const abierta = ctzAbiertas.has(f.id);
          return `<tr>
            <td><button data-accion="desglose" data-id="${f.id}" title="Ver la tabla que se le envió"
                 style="border:none;background:none;cursor:pointer;font-size:13px">${abierta ? '▾' : '▸'}</button></td>
            <td style="font-weight:700">CTZ-${f.numero}</td>
            <td style="font-size:11.5px">${ctzFecha(f.creado_en)}</td>
            <td>${f.pais}<br><span style="font-size:11px;color:#64748b">${f.tipo_envio === 'importacion' ? 'Impo' : 'Expo'} · Zona ${f.zona || '—'}</span>${f.profit && f.profit.manual ? `<br><span class="ctz-chip manual" title="Se cotizó sin la tarifa del cliente, con una ganancia tipeada a mano">profit manual ${f.profit.pct}%</span>` : ''}</td>
            <td>${Number(f.peso_facturable).toFixed(1)} kg</td>
            <td style="font-size:11.5px">${ops.map((o) => {
              const enviada = conocenMarca && o.viaja;
              return `<span class="${enviada ? 'ctz-op-enviada' : (conocenMarca ? 'ctz-op-no' : '')}" title="${enviada ? 'Guardada / enviada al cliente' : (conocenMarca ? 'No se guardó para el cliente' : '')}">${enviada ? '✓ ' : ''}${ctzServicioCorto(o.servicio)}: ${ctzFmt(o.total)}</span>`;
            }).join('<br>') || '—'}</td>
            <td>${f.estado === 'aceptada' ? `<b>${ctzFmt(f.total_acordado)}</b><br><span style="font-size:11px;color:#64748b">${f.servicio_aceptado || ''}</span>` : '—'}</td>
            <td><span class="ctz-chip ${f.estado}">${f.estado}</span></td>
            <td style="font-size:11.5px">${f.vence_en || '—'}</td>
            <td><div class="ctz-acciones">${acciones}</div></td>
          </tr>${abierta ? `<tr class="ctz-desglose"><td colspan="10" data-desglose-de="${f.id}">Cargando…</td></tr>` : ''}`;
        }).join('')
        + '</tbody></table>';
      // Las abiertas se re-pueblan (la tabla se redibujo entera).
      for (const id of ctzAbiertas) pintarDesglose(id);
    } catch (e) {
      cont.innerHTML = `<div class="ctz-vacio">No se pudieron cargar: ${e.message || e}</div>`;
    }
  }

  /* La tabla que se le envió: el desglose de cada opción tal cual salió (flete, surge,
     fuel, extras, total). Sale de /:id — la lista no lo trae a propósito. Se muestran
     SOLO los renglones del cliente: nuestro costo, aunque acá lo mira la oficina, no
     hace falta para reenviar. */
  async function pintarDesglose(id) {
    const celda = document.querySelector(`[data-desglose-de="${id}"]`);
    if (!celda) return;
    try {
      const q = await NovaAPI.cotizaciones.obtener(id);
      let ops = [];
      try { ops = JSON.parse(q.opciones || '[]'); } catch { ops = []; }
      celda.innerHTML = `<div class="ctz-desglose-caja">${ops.map((o) => {
        const filas = [['Flete internacional', o.flete]];
        if (o.surge > 0) filas.push([/DHL/i.test(String(o.courier || o.servicio || '')) ? 'Extracargo por demanda DHL' : 'Surge fee UPS', o.surge]);
        filas.push(['Subtotal', o.subtotal]);
        filas.push([`Fuel (${o.fuel_pct}%)`, o.fuel_monto]);
        (o.extras || []).forEach(([n, v]) => filas.push([n, v]));
        return `<div class="ctz-desglose-op"><div class="dg-tit">${o.servicio}${o.viaja ? '' : ' <span style="font-weight:400;color:#9ca3af">(no enviada)</span>'}</div>`
          + filas.map(([n, v]) => `<div class="dg-row"><span>${n}</span><span>${ctzFmt(v)}</span></div>`).join('')
          + `<div class="dg-row dg-total"><span>Total</span><span>${ctzFmt(o.total)}</span></div>`
          /* El cuadro tal cual se le manda al cliente, para reenviarlo (Felipe, 10/09). */
          + `<button type="button" class="ctz-ver-cuadro" data-id="${q.id}" data-servicio="${o.servicio}" title="Ver el cuadro de la cotización tal cual se le manda al cliente, para copiarlo y reenviarlo">🖼 Ver cuadro</button>`
          + `</div>`;
      }).join('')}</div>`;
      ctzCache.set(q.id, q);
    } catch (e) {
      celda.textContent = `No se pudo traer el desglose: ${e.message || e}`;
    }
  }

  // Las cotizaciones completas ya traídas (para armar el cuadro sin volver a pedirlas).
  const ctzCache = new Map();

  /* ── El cuadro de la cotización (10/09/2026) ──
     Vuelve a dibujar EXACTAMENTE el cuadro que el cotizador copia al portapapeles, con
     los números guardados (no recalcula nada: es lo que se le mandó al cliente) y lo
     muestra en un modal con "Copiar imagen" y "Descargar", para reenviarlo. */
  async function verCuadro(id, servicio) {
    let q = ctzCache.get(id);
    if (!q) { q = await NovaAPI.cotizaciones.obtener(id); ctzCache.set(id, q); }
    let ops = [];
    try { ops = JSON.parse(q.opciones || '[]'); } catch { ops = []; }
    const op = ops.find((o) => o.servicio === servicio) || ops[0];
    if (!op) { NovaUtils.aviso('Esta cotización no tiene esa opción.'); return; }
    await CotizacionImagen.esperarFuentes();
    const canvas = await CotizacionImagen.dibujar(CotizacionImagen.datosDeGuardada(q, op));

    let overlay = document.getElementById('ctz-cuadro-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'ctz-cuadro-overlay';
      overlay.className = 'ctz-cuadro-overlay';
      overlay.innerHTML = `
        <div class="ctz-cuadro-box">
          <div class="ctz-cuadro-head">
            <b id="ctz-cuadro-tit"></b>
            <span id="ctz-cuadro-sub" class="ctz-cuadro-sub"></span>
            <button type="button" class="btn btn-outline btn-sm ctz-cuadro-x" id="ctz-cuadro-cerrar">Cerrar</button>
          </div>
          <div class="ctz-cuadro-img"><img id="ctz-cuadro-img" alt="Cuadro de la cotización"></div>
          <div class="ctz-cuadro-pie">
            <span class="ctz-cuadro-nota">Es el mismo cuadro que copia el cotizador, con los números guardados.</span>
            <button type="button" class="btn btn-secondary" id="ctz-cuadro-bajar">Descargar PNG</button>
            <button type="button" class="btn btn-coral" id="ctz-cuadro-copiar">Copiar imagen</button>
          </div>
        </div>`;
      document.body.appendChild(overlay);
      overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.remove('on'); });
      document.getElementById('ctz-cuadro-cerrar').addEventListener('click', () => overlay.classList.remove('on'));
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') overlay.classList.remove('on'); });
    }
    overlay._canvas = canvas;
    overlay._archivo = `CTZ-${q.numero}-${String(op.servicio).toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
    document.getElementById('ctz-cuadro-tit').textContent = `CTZ-${q.numero} · ${ctzServicioCorto(op.servicio)}`;
    document.getElementById('ctz-cuadro-sub').textContent = `${ctzFecha(q.creado_en)}${q.vence_en ? ' · válida hasta el ' + ctzFecha(q.vence_en) : ''}${q.estado === 'vencida' ? ' · VENCIDA: revisar el precio antes de reenviar' : ''}`;
    document.getElementById('ctz-cuadro-img').src = canvas.toDataURL('image/png');
    const btnCopiar = document.getElementById('ctz-cuadro-copiar');
    const btnBajar = document.getElementById('ctz-cuadro-bajar');
    btnCopiar.onclick = async () => {
      const como = await CotizacionImagen.copiarODescargar(overlay._canvas, overlay._archivo);
      btnCopiar.textContent = como === 'copiada' ? '¡Copiada! Ctrl+V' : 'Descargada';
      setTimeout(() => { btnCopiar.textContent = 'Copiar imagen'; }, 2200);
    };
    btnBajar.onclick = async () => {
      const blob = await CotizacionImagen.aBlob(overlay._canvas);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = overlay._archivo; a.click(); URL.revokeObjectURL(a.href);
    };
    overlay.classList.add('on');
  }

  function bindCotizaciones() {
    const cont = document.getElementById('ctz-lista');
    if (!cont) return;
    cont.addEventListener('click', (e) => {
      const b = e.target.closest('.ctz-ver-cuadro');
      if (!b) return;
      e.preventDefault();
      verCuadro(Number(b.dataset.id), b.dataset.servicio).catch((err) => NovaUtils.aviso('No se pudo armar el cuadro: ' + (err.message || err)));
    });
    document.getElementById('ctz-filtro-estado').addEventListener('change', cargarCotizacionesCliente);
    document.getElementById('btn-ctz-actualizar').addEventListener('click', cargarCotizacionesCliente);
    cont.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-accion]');
      if (!btn) return;
      const id = Number(btn.dataset.id);
      try {
        if (btn.dataset.accion === 'aceptar') {
          await NovaAPI.cotizaciones.aceptar(id, btn.dataset.servicio);
        } else if (btn.dataset.accion === 'estado') {
          await NovaAPI.cotizaciones.cambiarEstado(id, btn.dataset.estado);
        } else if (btn.dataset.accion === 'desglose') {
          if (ctzAbiertas.has(id)) ctzAbiertas.delete(id); else ctzAbiertas.add(id);
        }
        await cargarCotizacionesCliente();
      } catch (err) {
        NovaUtils.aviso('No se pudo: ' + (err.message || err));
      }
    });
  }

  async function cargarLinks() {
    const ul = document.getElementById('links-list');
    if (!ul) return;
    try {
      const links = await NovaAPI.cotizadorLinks.deCliente(clienteId);
      if (!links.length) {
        ul.innerHTML = '<li class="vacio">Este cliente no tiene links todavía.</li>';
        return;
      }
      ul.innerHTML = links.map((l) => {
        const url = `${location.origin}/cotizar/${l.codigo}`;
        const estado = !l.activo ? '<span class="cli-chip inactivo">dado de baja</span>'
          : (l.vence_en < new Date().toISOString().slice(0, 10)
            ? '<span class="cli-chip pendiente">vencido</span>'
            : `<span class="cli-chip activo">activo</span> · vence ${esc(l.vence_en)}`);
        return `<li>
            <div class="txt">
              <div class="code" title="${esc(url)}">${esc(url)}</div>
              <small>${estado} · ${esc(l.couriers)}${l.sentido === 'export' ? ' · solo expo' : l.sentido === 'import' ? ' · solo impo' : ''}${l.nombrar ? '' : ' · sin nombrar el servicio'} · ${l.consultas} consulta${l.consultas === 1 ? '' : 's'}</small>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0">
              <button class="btn btn-outline btn-sm" data-copiar="${esc(url)}">Copiar</button>
              ${l.activo ? `<button class="btn btn-outline btn-sm" data-baja="${l.id}">Baja</button>` : ''}
            </div>
          </li>`;
      }).join('');
      ul.querySelectorAll('[data-copiar]').forEach((b) => b.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(b.dataset.copiar); b.textContent = '¡Copiado!'; }
        catch { await NovaUtils.pedir('Copialo a mano:', b.dataset.copiar); }
        setTimeout(() => { b.textContent = 'Copiar'; }, 1800);
      }));
      ul.querySelectorAll('[data-baja]').forEach((b) => b.addEventListener('click', async () => {
        if (!await NovaUtils.confirmar('¿Dar de baja este link? El cliente deja de poder cotizar con él.')) return;
        try { await NovaAPI.cotizadorLinks.darDeBaja(b.dataset.baja); await cargarLinks(); }
        catch (e) { NovaUtils.showAlert(alertBox, 'No se pudo dar de baja: ' + e.message); }
      }));
    } catch (e) {
      ul.innerHTML = `<li class="empty" style="padding:0">No se pudieron cargar: ${e.message}</li>`;
    }
  }

  function bindLinks() {
    const btn = document.getElementById('btn-crear-link');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await NovaAPI.cotizadorLinks.crear({
          cliente_id: Number(clienteId),
          couriers: document.getElementById('link-couriers').value,
          sentido: document.getElementById('link-sentido').value,
          dias: Number(document.getElementById('link-dias').value) || 30,
          nombrar: document.getElementById('link-nombrar').checked,
        });
        await cargarLinks();
      } catch (e) {
        NovaUtils.showAlert(alertBox, 'No se pudo armar el link: ' + e.message);
      }
      btn.disabled = false;
    });
  }

  init();
})();
