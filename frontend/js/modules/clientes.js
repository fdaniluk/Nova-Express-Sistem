/* ═══════════════════════════════════════════════════════════════════════════════════
   CLIENTES — la lista y el alta / edición (rediseño 17/09/2026, ítem 5 de estética).

   Lo que cambió respecto de la versión anterior, además del dibujo:
   - La columna "Margen" ya no muestra `tarifa_pct` pelado: dice "75 %", "75 % + matriz"
     o "por kilo", según lo que el servidor cuenta en `matriz_celdas` / `kg_celdas`.
     Pedido de Felipe: "si edito las tarifas y dejo un profit diferente a 75, me sigue
     marcando 75 arriba".
   - Los datos que van a la GUÍA (teléfono, localidad, provincia, CP) son una sección
     aparte con "Usar los mismos datos"; no son obligatorios en el alta.
   - Eliminar solo si el cliente no dejó rastro; si tiene envíos, guías, liquidaciones o
     pickups, el sistema ofrece DESACTIVAR. Los inactivos se ven con el filtro.
   - Los campos vaciados se guardan vacíos (antes el servidor no dejaba borrar un CUIT).
   - Todo lo que viene de la base se escapa antes de ir al HTML.
   ═══════════════════════════════════════════════════════════════════════════════════ */
(function () {
  const alertBox = document.getElementById('alert-box');
  const formPanel = document.getElementById('form-panel');
  const formTitle = document.getElementById('form-title');
  const formCliente = document.getElementById('form-cliente');
  const clienteIdInput = document.getElementById('cliente-id');
  const tabla = document.getElementById('tabla-clientes');

  let clientes = [];
  let modoEdicion = false;
  // Lo tipeado en el buscador. La lista se filtra en memoria mientras se escribe: con
  // ~100 clientes no hay nada que pedirle al servidor.
  let busqueda = '';
  let filtroCobro = '';
  let filtroEstado = 'activos';
  let filtroMargen = 'todos';

  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function init() {
    await cargarClientes();
    bindBtnNuevo();
    bindBtnCancelar();
    bindForm();
    bindBuscador();
    bindFiltros();
    bindMenu();
    bindCopiarGuia();
    bindUnir();
  }

  // Sin tildes y en minúsculas, para que "Perez" encuentre a "PÉREZ" — el mismo criterio
  // que canonizarPais en el motor: lo que uno tipea rara vez coincide letra por letra.
  function normalizar(s) {
    return String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  }

  // "75 %", "75 % + matriz", "por kilo" o "sin margen". Es lo que la oficina necesita
  // leer de un vistazo; el detalle está en el perfil.
  function margenDe(c) {
    const pct = Number(c.tarifa_pct) || 0;
    // "+ matriz" solo si alguna celda cobra DISTINTO del general y está vigente (28/10):
    // con todas las celdas iguales al general el cliente cobra un solo %.
    const celdas = Number(c.matriz_distintas) || 0;
    const kg = Number(c.kg_celdas) || 0;
    // Solo si tiene precios por kilo CARGADOS (el modo del cliente es una marca vieja).
    if (kg > 0) {
      return { texto: 'por kilo', clase: 'kg', sin: false, titulo: `${kg} precio(s) por kilo cargado(s)${celdas ? ` · ${celdas} celda(s) de % para lo que no cubre` : ''}` };
    }
    if (celdas > 0) {
      return { texto: `${pct} % + matriz`, clase: 'matriz', sin: false, titulo: `${pct} % general y ${celdas} celda(s) propia(s) por servicio / zona / peso` };
    }
    if (pct > 0) return { texto: `${pct} %`, clase: 'pct', sin: false, titulo: 'Un solo % para todo' };
    return { texto: 'sin margen', clase: 'sin-margen', sin: true, titulo: 'Sin % general, sin matriz y sin precio por kilo: cotiza al costo' };
  }

  function clientesFiltrados() {
    const q = normalizar(busqueda).trim();
    const palabras = q ? q.split(/\s+/) : [];
    return clientes.filter((c) => {
      if (filtroEstado === 'activos' && !c.activo) return false;
      if (filtroEstado === 'inactivos' && c.activo) return false;
      if (filtroCobro && c.tipo_cobro !== filtroCobro) return false;
      if (filtroMargen === 'sin' && !margenDe(c).sin) return false;
      if (!palabras.length) return true;
      // Cada palabra tipeada tiene que aparecer en ALGÚN campo (en cualquiera): "perez cc"
      // encuentra al Pérez de cuenta corriente sin exigir que estén juntos en el mismo campo.
      const pajar = normalizar([c.nombre, c.nombre_nova, c.cuit, c.contacto, c.email, c.localidad,
        c.provincia, c.whatsapp, c.telefono].filter(Boolean).join(' '));
      return palabras.every((p) => pajar.includes(p));
    });
  }

  function bindBuscador() {
    const input = document.getElementById('buscador-clientes');
    if (!input) return;
    input.addEventListener('input', () => { busqueda = input.value; renderTabla(); });
    // Escape limpia y devuelve la lista entera, sin sacar el foco del campo.
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { input.value = ''; busqueda = ''; renderTabla(); }
    });
  }

  function bindFiltros() {
    document.getElementById('filtro-cobro').addEventListener('change', (e) => { filtroCobro = e.target.value; renderTabla(); });
    const segmentos = (contId, attr, setter) => {
      const cont = document.getElementById(contId);
      cont.querySelectorAll('.cli-seg').forEach((b) => b.addEventListener('click', () => {
        cont.querySelectorAll('.cli-seg').forEach((x) => x.classList.toggle('on', x === b));
        setter(b.dataset[attr]);
        renderTabla();
      }));
    };
    segmentos('filtro-estado', 'estado', (v) => { filtroEstado = v; });
    segmentos('filtro-margen', 'margen', (v) => { filtroMargen = v; });
  }

  async function cargarClientes() {
    try {
      // ?todos=1: la lista de Clientes es el único lugar que ve a los inactivos.
      clientes = await NovaAPI.clientes.listar({ todos: 1 });
      renderTabla();
    } catch (err) {
      NovaUtils.showAlert(alertBox, 'Error al cargar clientes: ' + err.message);
    }
  }

  function renderPill() {
    const pill = document.getElementById('cli-pill');
    if (!pill) return;
    const activos = clientes.filter((c) => c.activo);
    const sinMargen = activos.filter((c) => margenDe(c).sin).length;
    pill.textContent = activos.length
      ? `${activos.length} cliente${activos.length === 1 ? '' : 's'}${sinMargen ? ` · ${sinMargen} sin margen` : ''}`
      : '';
  }

  function renderTabla() {
    const lista = clientesFiltrados();
    const cuenta = document.getElementById('buscador-cuenta');
    renderPill();
    cerrarMenu();
    // La cantidad total ya está en la píldora de arriba: acá solo se dice cuántos quedaron
    // cuando hay un filtro puesto (10/12/2026, antes el número aparecía dos veces).
    if (cuenta) {
      const filtrado = busqueda.trim() || filtroCobro || filtroEstado !== 'activos' || filtroMargen !== 'todos';
      cuenta.textContent = filtrado ? `${lista.length} de ${clientes.length}` : '';
    }
    // La columna Estado solo sirve cuando el filtro deja ver inactivos: con "Activos" diría
    // "Activo" en todas las filas.
    const conEstado = filtroEstado !== 'activos';
    const cols = conEstado ? 8 : 7;
    document.getElementById('th-estado').classList.toggle('hidden', !conEstado);
    document.getElementById('cli-tabla').classList.toggle('con-estado', conEstado);
    if (!clientes.length) {
      tabla.innerHTML = `<tr><td colspan="${cols}" class="empty">No hay clientes registrados.</td></tr>`;
      return;
    }
    if (!lista.length) {
      tabla.innerHTML = `<tr><td colspan="${cols}" class="empty">Ningún cliente coincide con la búsqueda.</td></tr>`;
      return;
    }
    tabla.innerHTML = lista.map((c) => {
      const m = margenDe(c);
      const nombre = c.nombre_nova || c.nombre;
      // Contacto: se muestra lo que haya (nombre, mail, WhatsApp), cada renglón entero en una
      // línea. Lo que no entra se corta con "…" y se lee completo al pasar el mouse.
      const datos = [c.contacto, c.email, c.whatsapp].map((x) => String(x ?? '').trim()).filter(Boolean);
      const resto = datos.slice(1).join(' · ');
      return `
      <tr class="${c.activo ? '' : 'inactivo'}" data-cliente-id="${c.id}">
        <td class="cli-nombre">
          <a href="clientes-perfil.html?id=${c.id}">${esc(nombre)}</a>
          ${c.nombre_nova ? `<span class="cli-sub">${esc(c.nombre)}</span>` : ''}
        </td>
        <td class="cuit"${c.cuit ? ` title="${esc(c.cuit)}"` : ''}>${c.cuit ? esc(c.cuit) : VACIO}</td>
        <td class="cli-contacto"${datos.length ? ` title="${esc(datos.join(' · '))}"` : ''}>${datos.length
          ? `<span class="cli-linea">${esc(datos[0])}</span>${resto ? `<small class="cli-linea">${esc(resto)}</small>` : ''}`
          : VACIO}</td>
        <td class="cli-localidad"${c.localidad ? ` title="${esc(c.localidad)}"` : ''}>${c.localidad ? `<span class="cli-linea">${esc(c.localidad)}</span>` : VACIO}</td>
        <td><span class="cli-chip cobro">${esc(NovaUtils.tipoCobroLabel(c.tipo_cobro))}</span></td>
        <td class="n"><span class="cli-chip ${m.clase}" title="${esc(m.titulo)}">${esc(m.texto)}</span></td>
        ${conEstado ? `<td>${c.activo ? '<span class="cli-chip activo">Activo</span>' : '<span class="cli-chip inactivo">Inactivo</span>'}</td>` : ''}
        <td class="acciones">
          <a class="btn btn-sm btn-outline" href="clientes-perfil.html?id=${c.id}">Perfil</a>
          <a class="btn btn-sm btn-outline" href="cotizador.html?cliente=${c.id}" title="Abre el cotizador con este cliente elegido">Cotizar</a>
          <button type="button" class="btn btn-sm btn-outline cli-mas" data-id="${c.id}" aria-haspopup="menu" aria-expanded="false" title="Editar, unir, desactivar…" aria-label="Más acciones de ${esc(nombre)}">Más <span class="cli-mas-flecha" aria-hidden="true">▾</span></button>
        </td>
      </tr>`;
    }).join('');

    tabla.querySelectorAll('.cli-mas').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (menu.boton === btn) cerrarMenu(); else abrirMenu(btn);
      });
    });
  }

  // ── Menú "Más" de la fila (10/12/2026) ──────────────────────────────────────────
  // Editar, Unir, Desactivar / Activar y Eliminar se usan poco y ocupaban media tabla: van
  // en un menú. Es uno solo para toda la lista, flotante, y se arma al abrirlo con lo que
  // corresponde a ESE cliente. "Unir" es solo para administradores, como antes.
  const VACIO = '<span class="cli-vacio">—</span>';
  const menu = { el: document.getElementById('cli-menu'), boton: null };

  function ejecutarAccion(a, id) {
    if (a === 'editar') abrirEdicion(id);
    else if (a === 'eliminar') confirmarEliminar(id);
    else if (a === 'desactivar') cambiarActivo(id, false);
    else if (a === 'activar') cambiarActivo(id, true);
    else if (a === 'unir') abrirUnir(id);
  }

  function abrirMenu(btn) {
    cerrarMenu();
    const id = Number(btn.dataset.id);
    const c = clientes.find((x) => x.id === id);
    if (!c || !menu.el) return;
    const esAdmin = !!(window.currentUser && window.currentUser.rol === 'admin');
    const item = (a, texto, ayuda, clase = '') => `<button type="button" role="menuitem" class="cli-menu-item ${clase}" data-action="${a}">${texto}${ayuda ? `<small>${ayuda}</small>` : ''}</button>`;
    menu.el.innerHTML = [
      item('editar', 'Editar', 'Cambiar los datos de la ficha'),
      esAdmin ? item('unir', 'Unir', 'Fundir esta ficha en otra del mismo cliente') : '',
      c.activo
        ? item('desactivar', 'Desactivar', 'Lo saca de los selectores; conserva su historial', 'peligro')
        : item('activar', 'Activar', 'Vuelve a aparecer en los selectores')
          + item('eliminar', 'Eliminar', 'Solo si no tiene envíos, guías ni liquidaciones', 'peligro'),
    ].join('');
    menu.el.querySelectorAll('[data-action]').forEach((b) => b.addEventListener('click', () => {
      const a = b.dataset.action;
      cerrarMenu();
      ejecutarAccion(a, id);
    }));
    menu.boton = btn;
    btn.setAttribute('aria-expanded', 'true');
    btn.closest('tr')?.classList.add('menu-abierto');
    menu.el.classList.remove('hidden');
    // Debajo del botón y alineado a su borde derecho; si no entra abajo, se abre hacia arriba.
    const r = btn.getBoundingClientRect();
    const alto = menu.el.offsetHeight;
    const ancho = menu.el.offsetWidth;
    const abajo = r.bottom + 4 + alto <= window.innerHeight - 8;
    menu.el.style.top = `${Math.max(8, abajo ? r.bottom + 4 : r.top - 4 - alto)}px`;
    menu.el.style.left = `${Math.max(8, Math.min(r.right - ancho, window.innerWidth - ancho - 8))}px`;
    menu.el.querySelector('[data-action]')?.focus({ preventScroll: true });
  }

  function cerrarMenu(devolverFoco = false) {
    if (!menu.el || !menu.boton) return;
    const btn = menu.boton;
    menu.boton = null;
    menu.el.classList.add('hidden');
    menu.el.innerHTML = '';
    btn.setAttribute('aria-expanded', 'false');
    btn.closest('tr')?.classList.remove('menu-abierto');
    if (devolverFoco && document.contains(btn)) btn.focus();
  }

  function bindMenu() {
    if (!menu.el) return;
    document.addEventListener('click', (e) => { if (menu.boton && !menu.el.contains(e.target)) cerrarMenu(); });
    // Si la página se mueve, el menú quedaría flotando lejos de su fila: se cierra.
    window.addEventListener('scroll', () => cerrarMenu(), true);
    window.addEventListener('resize', () => cerrarMenu());
    document.addEventListener('keydown', (e) => {
      if (!menu.boton) return;
      if (e.key === 'Escape') { e.preventDefault(); cerrarMenu(true); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Tab') return;
      const items = [...menu.el.querySelectorAll('[data-action]')];
      if (e.key === 'Tab') { cerrarMenu(); return; }
      e.preventDefault();
      const i = items.indexOf(document.activeElement);
      const sig = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
      items[sig]?.focus();
    });
  }

  // ── Unir clientes duplicados (admin) ────────────────────────────────────────────
  const unir = {
    modal: document.getElementById('unir-modal'), origen: null, destino: null, preview: null,
  };
  const $u = (id) => document.getElementById(id);

  function abrirUnir(origenId = null) {
    unir.origen = origenId; unir.destino = null; unir.preview = null;
    unir.modal.classList.remove('hidden');
    mostrarPasoUnir('elegir');
    const opts = clientes.slice().sort((a, b) => normalizar(a.nombre_nova || a.nombre).localeCompare(normalizar(b.nombre_nova || b.nombre)))
      .map((c) => `<option value="${c.id}">${esc(c.nombre_nova || c.nombre)}${c.nombre_nova && c.nombre !== c.nombre_nova ? ` (${esc(c.nombre)})` : ''}${c.cuit ? ` · ${esc(c.cuit)}` : ''}${c.activo ? '' : ' · inactivo'}</option>`).join('');
    $u('unir-origen').innerHTML = '<option value="">Elegir…</option>' + opts;
    $u('unir-destino').innerHTML = '<option value="">Elegir…</option>' + opts;
    if (origenId) $u('unir-origen').value = String(origenId);
    actualizarSiguiente();
    cargarSugerenciasUnir();
  }

  async function cargarSugerenciasUnir() {
    const box = $u('unir-sugerencias');
    try {
      const { pares } = await NovaAPI.clientes.duplicados();
      if (!pares.length) { box.innerHTML = '<span class="vacio">No encontré fichas con el mismo nombre o CUIT.</span>'; return; }
      box.innerHTML = pares.map((p) => `<button type="button" data-a="${p.a.id}" data-b="${p.b.id}"><b>${esc(p.a.nombre_nova || p.a.nombre)}</b> <span>#${p.a.id}</span> + <b>${esc(p.b.nombre_nova || p.b.nombre)}</b> <span>#${p.b.id}</span><small>${esc(p.motivo)}</small></button>`).join('');
      box.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
        // Provisorio: la vista previa decide cuál queda (la que tiene más cosas cargadas).
        const a = Number(b.dataset.a), c = Number(b.dataset.b);
        $u('unir-destino').value = String(Math.min(a, c));
        $u('unir-origen').value = String(Math.max(a, c));
        actualizarSiguiente();
        previewUnir(true);
      }));
    } catch (e) { box.innerHTML = `<span class="vacio">${esc(e.message)}</span>`; }
  }

  function actualizarSiguiente() {
    const o = Number($u('unir-origen').value), d = Number($u('unir-destino').value);
    $u('unir-siguiente').disabled = !(o && d && o !== d);
  }

  function mostrarPasoUnir(paso) {
    $u('unir-paso-elegir').classList.toggle('hidden', paso !== 'elegir');
    $u('unir-paso-preview').classList.toggle('hidden', paso !== 'preview');
    $u('unir-paso-listo').classList.toggle('hidden', paso !== 'listo');
    $u('unir-volver').classList.toggle('hidden', paso !== 'preview');
    $u('unir-siguiente').classList.toggle('hidden', paso !== 'elegir');
    $u('unir-confirmar').classList.toggle('hidden', paso !== 'preview');
    $u('unir-ok').checked = false; $u('unir-confirmar').disabled = true;
  }

  const fARS = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' });
  const fUSD = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'USD' });

  // `elegirLaMasLlena`: si la ficha que iba a desaparecer tiene MÁS datos que la que queda,
  // se invierten solas. Nada se pierde en ningún caso (todo se mueve), pero conviene que
  // quede la que la oficina ya usa. El botón "Invertir" deja elegir lo contrario.
  async function previewUnir(elegirLaMasLlena = false) {
    unir.origen = Number($u('unir-origen').value); unir.destino = Number($u('unir-destino').value);
    try {
      let p = await NovaAPI.clientes.unirPreview(unir.origen, unir.destino);
      if (elegirLaMasLlena) {
        const tot = (k) => p.filas.reduce((a, f) => a + (f[k] || 0), 0);
        if (tot('origen') > tot('destino')) {
          [unir.origen, unir.destino] = [unir.destino, unir.origen];
          $u('unir-origen').value = String(unir.origen); $u('unir-destino').value = String(unir.destino);
          p = await NovaAPI.clientes.unirPreview(unir.origen, unir.destino);
        }
      }
      unir.preview = p;
      const lado = (c, rol, clase) => `<div class="unir-lado ${clase}"><div class="rol">${rol}</div><div class="nombre">${esc(c.nombre_nova || c.nombre)}</div>
        <small>${esc(c.nombre)}${c.cuit ? ` · ${esc(c.cuit)}` : ' · sin CUIT'} · #${c.id}${c.activo ? '' : ' · inactivo'}</small>
        <small>${NovaUtils.tipoCobroLabel(c.tipo_cobro)} · saldo ${fARS.format(c.saldo_cf)} · ${fUSD.format(c.saldo_sf)}</small></div>`;
      $u('unir-lados').innerHTML = lado(p.origen, 'Se vacía y desaparece', 'origen') + lado(p.destino, 'Queda, con todo', 'destino');
      $u('unir-tabla').innerHTML = p.filas.length
        ? p.filas.map((f) => `<tr><td>${esc(f.nombre)}${f.nota ? ` <small class="unir-nota">(${esc(f.nota)})</small>` : ''}</td><td class="n ${f.origen ? '' : 'cero'}">${f.origen || '—'}</td><td class="n ${f.destino ? '' : 'cero'}">${f.destino || '—'}</td></tr>`).join('')
        : '<tr><td colspan="3" class="empty">Ninguna de las dos fichas tiene datos asociados.</td></tr>';
      const tot = (k) => p.filas.reduce((a, f) => a + (f[k] || 0), 0);
      $u('unir-tabla').insertAdjacentHTML('beforeend', `<tr><td><b>Después de unir</b></td><td class="n cero">0</td><td class="n"><b>${tot('origen') + tot('destino')}</b></td></tr>`);
      const comp = Object.keys(p.completa);
      $u('unir-completa').textContent = comp.length
        ? `La ficha que queda tiene vacío ${comp.join(', ')}: se completa con lo de la que desaparece.`
        : 'La ficha que queda conserva todos sus datos; nada se sobreescribe.';
      $u('unir-ok-texto').textContent = `Entiendo: todo lo de "${p.origen.nombre_nova || p.origen.nombre}" (#${p.origen.id}) pasa a "${p.destino.nombre_nova || p.destino.nombre}" (#${p.destino.id}), y la ficha #${p.origen.id} queda vacía y se elimina.`;
      mostrarPasoUnir('preview');
    } catch (e) { NovaUtils.showAlert(alertBox, e.message); }
  }

  async function confirmarUnir() {
    const btn = $u('unir-confirmar');
    btn.disabled = true; btn.textContent = 'Uniendo…';
    try {
      const r = await NovaAPI.clientes.unir(unir.origen, unir.destino);
      const det = Object.entries(r.detalle || {});
      $u('unir-paso-listo').innerHTML = `<div class="unir-resultado"><b>Listo.</b> "${esc(r.origen)}" se unió a "${esc(r.destino)}".
        ${det.length ? `<ul>${det.map(([t, v]) => `<li>${esc((unir.preview.filas.find((f) => f.tabla === t) || {}).nombre || t)}: ${esc(v)}</li>`).join('')}</ul>` : ''}</div>
        <p class="unir-nota">Quedó registrado quién lo unió y cuándo. Si hay que revisar algo, está en <b>clientes_uniones</b>.</p>`;
      mostrarPasoUnir('listo');
      await cargarClientes();
    } catch (e) {
      NovaUtils.showAlert(alertBox, e.message);
    } finally { btn.textContent = 'Unir clientes'; }
  }

  function bindUnir() {
    if (!unir.modal) return;
    document.getElementById('btn-unir').addEventListener('click', () => abrirUnir());
    $u('unir-cerrar').addEventListener('click', () => unir.modal.classList.add('hidden'));
    unir.modal.addEventListener('click', (e) => { if (e.target === unir.modal) unir.modal.classList.add('hidden'); });
    ['unir-origen', 'unir-destino'].forEach((id) => $u(id).addEventListener('change', actualizarSiguiente));
    $u('unir-siguiente').addEventListener('click', () => previewUnir(false));
    $u('unir-invertir').addEventListener('click', () => {
      const o = $u('unir-origen').value; $u('unir-origen').value = $u('unir-destino').value; $u('unir-destino').value = o;
      previewUnir(false);
    });
    $u('unir-volver').addEventListener('click', () => mostrarPasoUnir('elegir'));
    $u('unir-ok').addEventListener('change', () => { $u('unir-confirmar').disabled = !$u('unir-ok').checked; });
    $u('unir-confirmar').addEventListener('click', confirmarUnir);
  }

  function bindBtnNuevo() {
    document.getElementById('btn-nuevo').addEventListener('click', () => {
      modoEdicion = false;
      formTitle.textContent = 'Nuevo cliente';
      limpiarForm();
      formPanel.classList.remove('hidden');
      formPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      document.getElementById('f-razon_social').focus();
    });
  }

  function bindBtnCancelar() {
    document.getElementById('btn-cancelar').addEventListener('click', () => {
      formPanel.classList.add('hidden');
      limpiarForm();
    });
  }

  // "Usar los mismos datos": la dirección de recolección suele ser la del remitente. Se
  // copia lo que tiene sentido copiar; nada se pisa si el campo ya tiene algo.
  function bindCopiarGuia() {
    const btn = document.getElementById('btn-copiar-guia');
    if (!btn) return;
    btn.addEventListener('click', () => {
      const pares = [['f-whatsapp', 'f-telefono']];
      let copiados = 0;
      pares.forEach(([de, a]) => {
        const src = document.getElementById(de).value.trim();
        const dst = document.getElementById(a);
        if (src && !dst.value.trim()) { dst.value = src; copiados += 1; }
      });
      // De "Av. Mitre 2450, Munro" se intenta sacar la localidad (lo que va después de la
      // última coma) si el campo está vacío.
      const dir = document.getElementById('f-direccion_recoleccion').value.trim();
      const loc = document.getElementById('f-localidad');
      if (dir && !loc.value.trim() && dir.includes(',')) {
        loc.value = dir.slice(dir.lastIndexOf(',') + 1).trim();
        copiados += 1;
      }
      NovaUtils.showAlert(alertBox, copiados ? `Se copiaron ${copiados} dato(s). Revisá provincia y código postal.` : 'No había nada para copiar: cargá WhatsApp y dirección primero.', copiados ? 'success' : 'info');
    });
  }

  function bindForm() {
    formCliente.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = getFormData();
      const btn = document.getElementById('btn-guardar-cliente');
      // Cambiar el % general pisa toda la matriz del cliente (27/10: manda lo último que se
      // cargó). Se avisa antes, con lo que tiene cargado.
      if (modoEdicion && !(await confirmarCambioGeneral(clientes.find((x) => x.id === Number(clienteIdInput.value)), data.tarifa_pct))) return;
      btn.disabled = true;
      try {
        if (modoEdicion) {
          await NovaAPI.clientes.actualizar(clienteIdInput.value, data);
          NovaUtils.showAlert(alertBox, 'Cliente actualizado', 'success');
        } else {
          const nuevo = await NovaAPI.clientes.crear(data);
          NovaUtils.showAlert(alertBox, `Cliente creado. <a href="clientes-perfil.html?id=${nuevo.id}">Abrir el perfil</a> para cargar su matriz de tarifas.`, 'success');
        }
        formPanel.classList.add('hidden');
        limpiarForm();
        await cargarClientes();
      } catch (err) {
        NovaUtils.showAlert(alertBox, err.message);
      } finally {
        btn.disabled = false;
      }
    });
  }

  function abrirEdicion(id) {
    const c = clientes.find((x) => x.id === id);
    if (!c) return;
    modoEdicion = true;
    formTitle.textContent = 'Editar cliente';
    clienteIdInput.value = c.id;
    setField('f-razon_social', c.nombre);
    setField('f-nombre_nova', c.nombre_nova || '');
    setField('f-cuit', c.cuit || '');
    setField('f-tipo_cobro', c.tipo_cobro || 'CC');
    setField('f-tarifa_pct', c.tarifa_pct != null ? c.tarifa_pct : 0);
    setField('f-tipo_facturacion', c.tipo_facturacion || 'Responsable inscripto');
    setField('f-plazo_pago_dias', c.plazo_pago_dias != null ? c.plazo_pago_dias : '');
    setField('f-tipo_cambio', c.tipo_cambio || 'venta');
    setField('f-contacto', c.contacto || '');
    setField('f-email', c.email || '');
    setField('f-whatsapp', c.whatsapp || '');
    setField('f-codigo_postal', c.codigo_postal || '');
    setField('f-localidad', c.localidad || '');
    setField('f-provincia', c.provincia || '');
    setField('f-telefono', c.telefono || '');
    setField('f-direccion_recoleccion', c.direccion_recoleccion || '');
    formPanel.classList.remove('hidden');
    formPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function cambiarActivo(id, activo) {
    const c = clientes.find((x) => x.id === id);
    if (!c) return;
    const nombre = c.nombre_nova || c.nombre;
    if (!activo && !await NovaUtils.confirmar(`¿Desactivar a "${nombre}"?\n\nDeja de aparecer en los selectores del sistema (Cargar envío, Liquidaciones, Cotizador). Su historial se conserva y se puede volver a activar desde el filtro "Inactivos".`)) return;
    try {
      await NovaAPI.clientes.activar(id, activo);
      NovaUtils.showAlert(alertBox, activo ? `"${esc(nombre)}" vuelve a estar activo.` : `"${esc(nombre)}" quedó inactivo.`, 'success');
      await cargarClientes();
    } catch (err) {
      NovaUtils.showAlert(alertBox, err.message);
    }
  }

  async function confirmarEliminar(id) {
    const c = clientes.find((x) => x.id === id);
    if (!c) return;
    if (!await NovaUtils.confirmar(`¿Eliminar el cliente "${c.nombre}"? Esta acción no se puede deshacer.`)) return;
    try {
      await NovaAPI.clientes.eliminar(id);
      NovaUtils.showAlert(alertBox, 'Cliente eliminado', 'success');
      await cargarClientes();
    } catch (err) {
      // 409: tiene historial. El servidor dice qué, y la salida es desactivarlo.
      NovaUtils.showAlert(alertBox, err.message);
    }
  }

  // Los campos de texto viajan SIEMPRE (vacío = ''): así el servidor los puede vaciar.
  function getFormData() {
    const v = (id) => document.getElementById(id).value.trim();
    return {
      razon_social: v('f-razon_social'),
      nombre_nova: v('f-nombre_nova'),
      cuit: v('f-cuit'),
      tipo_cobro: v('f-tipo_cobro'),
      tarifa_pct: parseFloat(v('f-tarifa_pct')) || 0,
      tipo_facturacion: v('f-tipo_facturacion'),
      plazo_pago_dias: v('f-plazo_pago_dias') === '' ? null : parseInt(v('f-plazo_pago_dias'), 10),
      tipo_cambio: v('f-tipo_cambio') || 'venta',
      contacto: v('f-contacto'),
      email: v('f-email'),
      whatsapp: v('f-whatsapp'),
      codigo_postal: v('f-codigo_postal'),
      localidad: v('f-localidad'),
      provincia: v('f-provincia'),
      telefono: v('f-telefono'),
      direccion_recoleccion: v('f-direccion_recoleccion'),
    };
  }

  // Aviso al cambiar el % general de un cliente con matriz (27/10): desde ese momento el %
  // nuevo manda sobre TODAS las celdas y precios por kilo cargados antes. Devuelve false si
  // la persona se arrepiente.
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
  window.NovaConfirmarCambioGeneral = confirmarCambioGeneral;

  function limpiarForm() {
    formCliente.reset();
    clienteIdInput.value = '';
  }

  function setField(id, value) {
    const el = document.getElementById(id);
    if (el) el.value = value;
  }

  init();
})();
