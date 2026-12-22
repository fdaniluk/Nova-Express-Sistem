(function () {
  // ── State ──────────────────────────────────────────────────────────────
  let vistaActual = 'dia';
  let semanaLunes = getMondayOfWeek(new Date());
  let diaActual = getDefaultDia(semanaLunes);
  let pickups = [];
  let clientes = [];
  let pickupEditandoId = null;
  let detallePickupId = null;
  let recolectores = [];
  let pickupChoferPendienteId = null;
  let modoChoferAccion = null; // 'confirmar-ricardo' | 'reasignar'
  /* Filtro por estado de la vista Día (06/11/2026, pedido de Felipe): null = todos;
     'pend' | 'conf' | 'cam' | 'dep' | 'ent' | 'gris' = solo los pickups en ese estado.
     Se mantiene al cambiar de día (sirve para recorrer la semana viendo "qué hay en la
     camioneta"); se limpia tocando el mismo botón o "Ver todos". */
  let filtroEstado = null;

  // ── DOM refs ───────────────────────────────────────────────────────────
  const alertBox      = document.getElementById('alert-box');
  const weekLabel     = document.getElementById('week-label');
  const dayStrip      = document.getElementById('day-strip');
  const vistaDiaEl    = document.getElementById('vista-dia');
  const vistaSemanaEl = document.getElementById('vista-semana');
  const modalOverlay  = document.getElementById('modal-overlay');
  const modalTitle    = document.getElementById('modal-title');
  const btnEliminar   = document.getElementById('btn-eliminar-pickup');
  const detalleOverlay = document.getElementById('detalle-overlay');
  const modalChoferOverlay = document.getElementById('modal-chofer-overlay');
  const modalCobranzaOverlay = document.getElementById('modal-cobranza-overlay');

  // Pickup para el que se está cargando la cobranza (modal abierto).
  let cobranzaPickupId = null;

  // ── Formato de moneda (para el botón "ya cargada") ─────────────────────
  const fmtArs = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
  const fmtUsd = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

  // ── Fecha helpers ──────────────────────────────────────────────────────

  function getMondayOfWeek(d) {
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    const monday = new Date(d);
    monday.setDate(d.getDate() + diff);
    monday.setHours(0, 0, 0, 0);
    return monday;
  }

  function addDays(d, n) {
    const r = new Date(d);
    r.setDate(d.getDate() + n);
    r.setHours(0, 0, 0, 0);
    return r;
  }

  function toYMD(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function fromYMD(ymd) {
    const [y, m, d] = ymd.split('-').map(Number);
    const r = new Date(y, m - 1, d);
    r.setHours(0, 0, 0, 0);
    return r;
  }

  function getDefaultDia(lunes) {
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    const hoyYmd = toYMD(hoy);
    for (let i = 0; i < 5; i++) {
      if (toYMD(addDays(lunes, i)) === hoyYmd) return hoy;
    }
    return new Date(lunes);
  }

  function getDiaOffset(d) {
    const day = d.getDay();
    const offset = day === 0 ? 6 : day - 1;
    return Math.min(offset, 4);
  }

  function formatSemanaLabel(lunes) {
    const viernes = addDays(lunes, 4);
    const mes = viernes.toLocaleDateString('es-AR', { month: 'short' });
    return `Semana ${lunes.getDate()} – ${viernes.getDate()} ${mes}`;
  }

  function formatDiaTitulo(d) {
    return d.toLocaleDateString('es-AR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
  }

  const DIAS_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie'];

  // ── Data loading ───────────────────────────────────────────────────────

  async function cargarClientes() {
    try {
      clientes = await NovaAPI.clientes.listar();
    } catch (e) {
      NovaUtils.showAlert(alertBox, 'Error al cargar clientes: ' + e.message);
    }
  }

  async function cargarPickups() {
    const desde = toYMD(semanaLunes);
    const hasta = toYMD(addDays(semanaLunes, 4));
    try {
      pickups = await NovaAPI.pickups.listar(desde, hasta);
    } catch (e) {
      NovaUtils.showAlert(alertBox, 'Error al cargar pickups: ' + e.message);
    }
  }

  async function cargarRecolectores() {
    try {
      recolectores = await NovaAPI.get('/pickups/recolectores');
    } catch (e) {
      console.warn('[pickups] No se pudieron cargar recolectores:', e.message);
    }
  }

  // ── Estado 4-color ────────────────────────────────────────────────────

  function estadoPickup(p) {
    // Tipos especiales: 'cliente' y 'courier' se muestran en gris (estado propio),
    // fuera de la cadena de chofer. El 'normal' deriva exactamente como antes.
    const tipo = p.tipo_recoleccion || 'normal';
    if (tipo === 'cliente' || tipo === 'courier') return tipo;
    if (p.en_deposito_at)     return 'dep';
    if (p.confirmado_juanqui) return 'cam';
    if (p.confirmado_ricardo) return 'conf';
    return 'pend';
  }

  // ── Render ─────────────────────────────────────────────────────────────

  function render() {
    weekLabel.textContent = formatSemanaLabel(semanaLunes);
    if (vistaActual === 'dia') {
      dayStrip.classList.remove('hidden');
      vistaDiaEl.classList.remove('hidden');
      vistaSemanaEl.classList.add('hidden');
      renderDayStrip();
      renderVistaDia();
    } else {
      dayStrip.classList.add('hidden');
      vistaDiaEl.classList.add('hidden');
      vistaSemanaEl.classList.remove('hidden');
      renderVistaSemana();
    }
  }

  function renderDayStrip() {
    const hoyYmd = toYMD(new Date());
    const activoYmd = toYMD(diaActual);
    let html = '';
    for (let i = 0; i < 5; i++) {
      const d = addDays(semanaLunes, i);
      const ymd = toYMD(d);
      const isActive = ymd === activoYmd;
      const isHoy = ymd === hoyYmd;
      const delDia = pickups.filter(p => p.fecha === ymd);
      // El dot agregado se calcula solo sobre los 'normal' (comportamiento intacto).
      // Si el día solo tiene cliente/courier, se muestra en gris.
      const normales = delDia.filter(p => (p.tipo_recoleccion || 'normal') === 'normal');
      let dotClass = '';
      if (normales.length > 0) {
        if (normales.every(p => !!p.en_deposito_at)) {
          dotClass = 'dep';
        } else if (normales.some(p => !!p.confirmado_juanqui && !p.en_deposito_at)) {
          dotClass = 'cam';
        } else if (normales.some(p => !!p.confirmado_ricardo && !p.confirmado_juanqui)) {
          dotClass = 'conf';
        } else {
          dotClass = 'pend';
        }
      } else if (delDia.length > 0) {
        dotClass = 'gris';
      }
      const classes = ['day-pill', isActive ? 'active' : '', isHoy && !isActive ? 'today' : '']
        .filter(Boolean).join(' ');
      html += `<button class="${classes}" data-ymd="${ymd}">
        <span class="day-pill-label">${DIAS_SHORT[i]}</span>
        <span class="day-pill-num">${d.getDate()}</span>
        <span class="day-pill-dot ${dotClass}"></span>
      </button>`;
    }
    dayStrip.innerHTML = html;
    dayStrip.querySelectorAll('.day-pill').forEach(pill => {
      pill.addEventListener('click', () => {
        diaActual = fromYMD(pill.dataset.ymd);
        renderDayStrip();
        renderVistaDia();
      });
    });
  }

  /* Los mismos criterios que los contadores del resumen, pickup por pickup. */
  function pasaFiltro(p, filtro) {
    if (!filtro) return true;
    const tipo = p.tipo_recoleccion || 'normal';
    const esGris = tipo === 'cliente' || tipo === 'courier';
    if (filtro === 'gris') return esGris;
    if (filtro === 'ent') return !!p.entrega_impo;
    if (esGris) return false;
    if (filtro === 'dep') return !!p.en_deposito_at && !p.entrega_impo;
    if (filtro === 'cam') return !!p.confirmado_juanqui && !p.en_deposito_at;
    if (filtro === 'conf') return !!p.confirmado_ricardo && !p.confirmado_juanqui;
    if (filtro === 'pend') return !p.confirmado_ricardo;
    return true;
  }
  const FILTRO_NOMBRE = { pend: 'sin confirmar', conf: 'confirmados por Ricardo', cam: 'en camioneta', dep: 'en depósito', ent: 'de entrega de importación', gris: 'del cliente o del courier' };
  function setFiltro(filtro) {
    filtroEstado = filtroEstado === filtro ? null : filtro;
    render();
  }
  // Pinta el filtro activo en las dos barras (Día y Semana comparten el filtro).
  function pintarFiltro() {
    document.querySelectorAll('.resumen-bar').forEach((bar) => {
      bar.classList.toggle('filtrando', !!filtroEstado);
      bar.querySelectorAll('.resumen-card').forEach((b) => {
        const activo = b.dataset.filtro === filtroEstado;
        b.classList.toggle('activo', activo);
        b.setAttribute('aria-pressed', activo ? 'true' : 'false');
      });
      bar.querySelectorAll('.resumen-todos').forEach((t) => t.classList.toggle('hidden', !filtroEstado));
    });
  }

  function renderVistaDia() {
    const ymd = toYMD(diaActual);
    const delDia = pickups.filter(p => p.fecha === ymd);
    /* Los contadores del resumen cuentan SOLO los pickups con cadena de chofer. Un
       'cliente' (lo trae al depósito) o un 'courier' (lo levanta UPS/DHL) no tiene nada
       que confirmar, y contarlo como "sin confirmar" hacía parecer que faltaba alguien
       cuando el día estaba completo (lo vio Felipe el 26/08). Van en su propia cuenta
       gris, que solo aparece si hay alguno. */
    const normales = delDia.filter(p => (p.tipo_recoleccion || 'normal') !== 'cliente'
      && (p.tipo_recoleccion || 'normal') !== 'courier');
    const grisCount = delDia.length - normales.length;
    /* Las entregas de importación van por la misma cadena de chofer, así que mientras
       faltan cuentan en sin confirmar / Ricardo / camioneta como cualquier otra. Lo que
       no cuentan es "en depósito": su último paso es "entregado", y va en su propia
       cuenta (entregadas / total del día), que solo aparece si hay alguna. */
    const entregas = delDia.filter(p => !!p.entrega_impo);
    const entCount = entregas.filter(p => !!p.en_deposito_at).length;
    const depCount  = normales.filter(p => !!p.en_deposito_at && !p.entrega_impo).length;
    const camCount  = normales.filter(p => !!p.confirmado_juanqui && !p.en_deposito_at).length;
    const confCount = normales.filter(p => !!p.confirmado_ricardo && !p.confirmado_juanqui).length;
    const pendCount = normales.filter(p => !p.confirmado_ricardo).length;

    const titulo = formatDiaTitulo(diaActual);
    document.getElementById('dia-titulo').textContent = titulo.charAt(0).toUpperCase() + titulo.slice(1);
    document.getElementById('dia-count').textContent = delDia.length === 0
      ? 'Sin pickups'
      : `${delDia.length} pickup${delDia.length !== 1 ? 's' : ''}`;
    document.getElementById('count-dep').innerHTML  = `<i class="rc-dot"></i><b>${depCount}</b> en depósito`;
    document.getElementById('count-cam').innerHTML  = `<i class="rc-dot"></i><b>${camCount}</b> en camioneta`;
    document.getElementById('count-conf').innerHTML = `<i class="rc-dot"></i><b>${confCount}</b> Ricardo`;
    document.getElementById('count-pend').innerHTML = `<i class="rc-dot"></i><b>${pendCount}</b> sin confirmar`;
    const grisEl = document.getElementById('count-gris');
    if (grisEl) {
      grisEl.innerHTML = `<i class="rc-dot"></i><b>${grisCount}</b> cliente/courier`;
      grisEl.style.display = grisCount > 0 ? '' : 'none';
    }
    const entEl = document.getElementById('count-ent');
    if (entEl) {
      entEl.innerHTML = `<i class="rc-dot"></i><b>${entCount}/${entregas.length}</b> entrega${entregas.length !== 1 ? 's' : ''} impo`;
      entEl.style.display = entregas.length > 0 ? '' : 'none';
    }

    pintarFiltro();
    const list = document.getElementById('pickups-dia-list');
    if (delDia.length === 0) {
      list.innerHTML = '<div class="dia-empty">Sin pickups programados para este día</div>';
      return;
    }
    const visibles = filtroEstado ? delDia.filter((p) => pasaFiltro(p, filtroEstado)) : delDia;
    if (visibles.length === 0) {
      list.innerHTML = `<div class="dia-empty dia-empty-filtro">Ningún pickup ${FILTRO_NOMBRE[filtroEstado] || ''} este día · <button type="button" class="link-btn" data-action="filtro-todos">ver los ${delDia.length}</button></div>`;
      list.querySelector('[data-action="filtro-todos"]').addEventListener('click', () => setFiltro(null));
      return;
    }

    list.innerHTML = visibles.map(p => buildPickupCard(p)).join('');

    list.querySelectorAll('[data-action="conf-ricardo"]').forEach(btn => {
      btn.addEventListener('click', () => toggleConfirmacion(Number(btn.dataset.id), 'ricardo', true, btn));
    });
    list.querySelectorAll('[data-action="desconf-ricardo"]').forEach(btn => {
      btn.addEventListener('click', () => toggleConfirmacion(Number(btn.dataset.id), 'ricardo', false, btn));
    });
    list.querySelectorAll('[data-action="conf-visto"]').forEach(btn => {
      btn.addEventListener('click', () => toggleConfirmacion(Number(btn.dataset.id), 'visto', true, btn));
    });
    list.querySelectorAll('[data-action="desconf-visto"]').forEach(btn => {
      btn.addEventListener('click', () => toggleConfirmacion(Number(btn.dataset.id), 'visto', false, btn));
    });
    list.querySelectorAll('[data-action="conf-juanqui"]').forEach(btn => {
      btn.addEventListener('click', () => toggleConfirmacion(Number(btn.dataset.id), 'juanqui', true, btn));
    });
    list.querySelectorAll('[data-action="desconf-juanqui"]').forEach(btn => {
      btn.addEventListener('click', () => toggleConfirmacion(Number(btn.dataset.id), 'juanqui', false, btn));
    });
    list.querySelectorAll('[data-action="conf-deposito"]').forEach(btn => {
      btn.addEventListener('click', () => toggleConfirmacion(Number(btn.dataset.id), 'deposito', true, btn));
    });
    list.querySelectorAll('[data-action="desconf-deposito"]').forEach(btn => {
      btn.addEventListener('click', () => toggleConfirmacion(Number(btn.dataset.id), 'deposito', false, btn));
    });
    list.querySelectorAll('[data-action="detalle"]').forEach(btn => {
      btn.addEventListener('click', () => abrirDetalle(Number(btn.dataset.id)));
    });
    list.querySelectorAll('[data-action="reasignar-rec"]').forEach(el => {
      el.addEventListener('click', () => abrirModalChofer(Number(el.dataset.id), 'reasignar'));
    });
    list.querySelectorAll('[data-action="cargar-cobranza"]').forEach(btn => {
      btn.addEventListener('click', () => abrirModalCobranza(Number(btn.dataset.id)));
    });
    list.querySelectorAll('[data-action="orden-auto"]').forEach(btn => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); guardarOrden(Number(btn.dataset.id), null); });
    });
    activarArrastre(list);
  }

  /* ── Orden a mano (15/10, pedido de Felipe) ─────────────────────────────────────
     Las tarjetas del día se ordenan solas por el horario (eso se mantiene). Pero si hace
     falta darle prioridad visual a un pickup, se lo agarra y se lo arrastra a donde uno
     quiera: queda ahí (📌) y las demás siguen acomodándose por la hora. Cada tarjeta tiene
     una "posición": la de su hora en minutos, o la que se le dio a mano; la movida recibe
     una posición entre sus dos vecinas nuevas. El 📌 vuelve al orden por horario. Si se le
     cambia la hora o el día, el servidor también vuelve al orden automático. */
  function posicionDe(p) {
    if (p.orden_manual != null) return Number(p.orden_manual);
    if (!p.hora_inicio) return 100000;
    return Number(p.hora_inicio.slice(0, 2)) * 60 + Number(p.hora_inicio.slice(3, 5));
  }
  async function guardarOrden(id, orden) {
    try {
      await NovaAPI.pickups.orden(id, orden);
      await cargarPickups();
      render();
    } catch (e) {
      NovaUtils.showAlert(alertBox, 'No se pudo cambiar el orden: ' + e.message);
    }
  }
  /* La tarjeta que se está arrastrando vive acá afuera: la lista se vuelve a dibujar en
     cada render y los listeners de la lista se cuelgan UNA sola vez (si no, cada render
     sumaba otro par con su propia tarjeta "colgada" y una tarjeta vieja ya fuera del DOM
     terminaba volviendo a la lista en el siguiente arrastre). */
  let arrastrada = null;
  function activarArrastre(list) {
    const cards = [...list.querySelectorAll('.pickup-card-v2')];
    arrastrada = null;
    if (cards.length < 2) return;
    cards.forEach((card) => {
      card.setAttribute('draggable', 'true');
      card.addEventListener('dragstart', (e) => {
        arrastrada = card;
        card.classList.add('arrastrando');
        try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', card.id); } catch (_) { /* sin dataTransfer */ }
      });
      card.addEventListener('dragend', () => { card.classList.remove('arrastrando'); arrastrada = null; list.classList.remove('soltando'); });
    });
    if (list.dataset.arrastre) return;
    list.dataset.arrastre = '1';
    list.addEventListener('dragover', (e) => {
      if (!arrastrada || !arrastrada.isConnected) return;
      e.preventDefault();
      list.classList.add('soltando');
      const sobre = e.target.closest('.pickup-card-v2');
      if (!sobre || sobre === arrastrada) return;
      const r = sobre.getBoundingClientRect();
      const antes = e.clientY < r.top + r.height / 2;
      if (antes) list.insertBefore(arrastrada, sobre); else list.insertBefore(arrastrada, sobre.nextSibling);
    });
    list.addEventListener('drop', (e) => {
      if (!arrastrada || !arrastrada.isConnected) return;
      e.preventDefault();
      const card = arrastrada; arrastrada = null;
      soltarEnPosicion(list, card);
    });
  }
  function soltarEnPosicion(list, card) {
    const id = Number(card.id.replace('pickup-card-', ''));
    const orden = [...list.querySelectorAll('.pickup-card-v2')].map((c) => Number(c.id.replace('pickup-card-', '')));
    const i = orden.indexOf(id);
    const porId = Object.fromEntries(pickups.map((p) => [p.id, p]));
    const prev = i > 0 ? porId[orden[i - 1]] : null;
    const next = i < orden.length - 1 ? porId[orden[i + 1]] : null;
    const kPrev = prev ? posicionDe(prev) : null;
    const kNext = next ? posicionDe(next) : null;
    const yo = posicionDe(porId[id]);
    // Si ya está entre sus vecinas (la soltaron en el mismo lugar), no hay nada que guardar.
    if ((kPrev == null || kPrev <= yo) && (kNext == null || yo <= kNext) && porId[id].orden_manual == null) return;
    let nueva;
    if (kPrev == null && kNext == null) return;
    if (kPrev == null) nueva = kNext - 1;
    else if (kNext == null) nueva = kPrev + 1;
    else nueva = (kPrev + kNext) / 2;
    // Dos vecinas con la misma posición (misma hora): se pone la movida justo después de
    // la primera y la segunda se fija apenas más abajo para que el orden quede como se ve.
    if (kPrev != null && kNext != null && kNext - kPrev < 0.001) {
      nueva = kPrev + 0.01;
      NovaAPI.pickups.orden(next.id, kPrev + 0.02).catch(() => {});
    }
    guardarOrden(id, nueva);
  }

  // Google Maps (22/12/2026): si la dirección tiene calle y número y todavía hay que ir,
  // la dirección entera es un botón que abre Maps con el recorrido desde donde está el
  // chofer (en el celular abre la app). Con solo la zona ("Hurlingham") queda como texto.
  const PIN_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
  const IR_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M21.2 2.8 2.9 10.4c-.8.3-.7 1.4.1 1.6l7 1.9 1.9 7c.2.8 1.3.9 1.6.1L21.2 2.8z"/></svg>';
  function tieneCalleYNumero(dir) {
    return /[a-záéíóúñü]{3,}[^\d]*\d{1,5}/i.test(String(dir || ''));
  }
  // Lo que se le pasa a Maps. Muchas direcciones se cargan sin localidad ("Zuviria 230"):
  // si es la dirección de recolección de la ficha del cliente, se le suman la localidad y
  // el código postal de la ficha para que Maps no la confunda con otra calle igual.
  const sinAcentos = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  function destinoMaps(p) {
    const partes = [String(p.direccion || '').trim()];
    const c = clientes.find((x) => x.id === p.cliente_id);
    if (c && sinAcentos(c.direccion_recoleccion) === sinAcentos(p.direccion)) {
      const dir = sinAcentos(p.direccion);
      if (c.localidad && !dir.includes(sinAcentos(c.localidad))) partes.push(String(c.localidad).trim());
      if (c.codigo_postal && !dir.includes(sinAcentos(c.codigo_postal))) partes.push(String(c.codigo_postal).trim());
    }
    if (!/argentina/i.test(partes[0])) partes.push('Buenos Aires', 'Argentina');
    return partes.join(', ');
  }
  function mapsUrl(p, comoLlegar) {
    const q = encodeURIComponent(destinoMaps(p));
    return comoLlegar
      ? `https://www.google.com/maps/dir/?api=1&destination=${q}`
      : `https://www.google.com/maps/search/?api=1&query=${q}`;
  }
  function direccionHtml(p, esEntrega, tipo, sc) {
    const texto = `${esEntrega && tipo !== 'cliente' ? 'Entregar en: ' : ''}${escHtml(p.direccion)}`;
    const hayQueIr = tipo !== 'cliente' && tipo !== 'courier' && sc !== 'dep';
    if (hayQueIr && tieneCalleYNumero(p.direccion)) {
      return `<a class="pickup-direccion pickup-dir-maps" href="${escAttr(mapsUrl(p, true))}" target="_blank" rel="noopener" draggable="false" title="Abrir el recorrido en Google Maps">${PIN_SVG}<span class="dir-texto">${texto}</span><span class="dir-ir">${IR_SVG}Cómo llegar</span></a>`;
    }
    return `<div class="pickup-direccion">${PIN_SVG}<span>${texto}</span></div>`;
  }

  function buildPickupCard(p) {
    const tipo = p.tipo_recoleccion || 'normal';
    const esGris = tipo === 'cliente' || tipo === 'courier';
    const sc = estadoPickup(p);
    /* Entrega de importación: misma cadena que un pickup normal, pero la caja va del
       depósito a lo del cliente, así que el último paso se llama "Entregado" y la
       tarjeta lo dice de entrada con el chip 📦 y "Entregar en:". */
    const esEntrega = !!p.entrega_impo;
    const textoFinal = esEntrega ? 'Entregado' : 'En depósito';

    const cardExtra = (esGris ? ' tipo-gris'
      : sc === 'dep' ? ' en-deposito' : sc === 'cam' ? ' en-camioneta' : sc === 'conf' ? ' confirmado' : '')
      + (esEntrega ? ' entrega-impo' : '');
    const badgeText = tipo === 'cliente' ? (esEntrega ? (p.en_deposito_at ? 'retirada por el cliente' : 'la retira el cliente') : 'lo trae el cliente')
      : tipo === 'courier' ? 'lo levanta UPS/DHL'
      : sc === 'dep' ? textoFinal : sc === 'cam' ? 'En camioneta'
      : sc === 'conf' ? (p.visto_juanqui_at ? 'Ricardo ✓ · 👁' : 'Ricardo ✓') : 'Sin confirmar';
    const stripeClass = p.recolector === 'Juanqui' ? 'stripe-juanqui' : p.recolector ? 'stripe-otro' : 'stripe-ninguno';
    /* Un 'cliente' o 'courier' no lleva chofer: decirle "Sin asignar" hacía creer que
       faltaba asignárselo a alguien (Felipe, 26/08). La tira dice quién lo mueve. */
    const stripeLabel = esGris
      ? (tipo === 'courier' ? 'UPS/DHL' : (esEntrega ? 'La retira el cliente' : 'Lo trae el cliente'))
      : (p.recolector || 'Sin asignar');
    const stripeAttrs = (!esGris && p.confirmado_ricardo) ? ` data-action="reasignar-rec" data-id="${p.id}" style="cursor:pointer"` : '';

    let actionsHtml;
    if (tipo === 'courier') {
      // Terminal: lo levanta UPS/DHL, sin botones de confirmación.
      actionsHtml = `<div class="pickup-actions-row">
            <button class="btn-detalle" data-action="detalle" data-id="${p.id}">Ver detalle</button>
          </div>`;
    } else if (tipo === 'cliente') {
      // Solo el paso de depósito, reversible (reusa el toggle conf/desconf-deposito).
      // En una entrega de impo ese paso es "Retirada" (el cliente la pasó a buscar).
      const horaD = p.en_deposito_at ? p.en_deposito_at.slice(11, 16) : null;
      const textoCli = esEntrega ? 'Retirada' : 'En depósito';
      const btnDeposito = horaD
        ? `<button class="btn-conf btn-conf-on btn-conf-deposito" data-action="desconf-deposito" data-id="${p.id}" title="${textoCli} a las ${horaD} — clic para deshacer">✓ ${textoCli} ${horaD}</button>`
        : `<button class="btn-conf btn-conf-off btn-conf-deposito" data-action="conf-deposito" data-id="${p.id}">${textoCli}</button>`;
      actionsHtml = `<div class="pickup-actions-row">
            ${btnDeposito}
            <button class="btn-detalle" data-action="detalle" data-id="${p.id}">Ver detalle</button>
          </div>`;
    } else {
      // 'normal': cadena de chofer completa, idéntica a hoy.
      const horaR = p.confirmado_ricardo ? p.confirmado_ricardo.slice(11, 16) : null;
      const horaJ = p.confirmado_juanqui ? p.confirmado_juanqui.slice(11, 16) : null;
      const horaD = p.en_deposito_at ? p.en_deposito_at.slice(11, 16) : null;
      const horaV = p.visto_juanqui_at ? p.visto_juanqui_at.slice(11, 16) : null;

      const btnRicardo = horaR
        ? `<button class="btn-conf btn-conf-on btn-conf-ricardo" data-action="desconf-ricardo" data-id="${p.id}" title="Confirma a las ${horaR} — clic para deshacer">✓ Ricardo ${horaR}</button>`
        : `<button class="btn-conf btn-conf-off btn-conf-ricardo" data-action="conf-ricardo" data-id="${p.id}">Confirmar Ricardo</button>`;

      const btnVisto = horaV
        ? `<button class="btn-conf btn-conf-on btn-conf-visto" data-action="desconf-visto" data-id="${p.id}" title="Visto a las ${horaV} — clic para desmarcar">✓ Visto ${horaV}</button>`
        : `<button class="btn-conf btn-conf-off btn-conf-visto" data-action="conf-visto" data-id="${p.id}"${!horaR ? ' disabled' : ''}>Marcar visto</button>`;

      const btnJuanqui = horaJ
        ? `<button class="btn-conf btn-conf-on btn-conf-juanqui" data-action="desconf-juanqui" data-id="${p.id}" title="Confirma a las ${horaJ} — clic para deshacer">✓ En camioneta ${horaJ}</button>`
        : `<button class="btn-conf btn-conf-off btn-conf-juanqui" data-action="conf-juanqui" data-id="${p.id}"${!horaR ? ' disabled' : ''}>En camioneta</button>`;

      const btnDeposito = horaD
        ? `<button class="btn-conf btn-conf-on btn-conf-deposito" data-action="desconf-deposito" data-id="${p.id}" title="${textoFinal} a las ${horaD} — clic para deshacer">✓ ${textoFinal} ${horaD}</button>`
        : `<button class="btn-conf btn-conf-off btn-conf-deposito" data-action="conf-deposito" data-id="${p.id}"${!horaJ ? ' disabled' : ''}>${esEntrega ? 'Entregado' : 'Confirmar depósito'}</button>`;

      actionsHtml = `<div class="pickup-actions-row">
            ${btnRicardo}
            ${btnVisto}
          </div>
          <div class="pickup-actions-row">
            ${btnJuanqui}
            ${btnDeposito}
            <button class="btn-detalle" data-action="detalle" data-id="${p.id}">Ver detalle</button>
          </div>`;
    }

    const cobroBadgeHtml = p.tiene_cobro ? '<span class="cobro-badge">$ Cobro</span>' : '';
    const entregaBadgeHtml = esEntrega ? '<span class="entrega-badge" title="Entrega de importación: la caja ya está en el depósito y se lleva al cliente">ENTREGA IMPO</span>' : '';
    const llevarPlataBadgeHtml = p.llevar_plata ? '<span class="cobro-badge">Llevar plata</span>' : '';

    // Botón "Cargar cobranza": aparece sólo si el pickup tiene cobro. Titila mientras
    // no se cargó plata (cobranzas_count=0); una vez cargado muestra el total en calma.
    const tieneCobro = !!p.tiene_cobro || tipo === 'cobranza';
    let cobranzaRowHtml = '';
    if (tieneCobro) {
      const count = Number(p.cobranzas_count) || 0;
      const cobranzaBtn = count > 0
        ? `<button class="btn-cobranza cargada" data-action="cargar-cobranza" data-id="${p.id}" title="Cobranza cargada — clic para ver o agregar más líneas">✓ ${escHtml(cobranzaResumenTexto(p))}</button>`
        : `<button class="btn-cobranza titila" data-action="cargar-cobranza" data-id="${p.id}">$ Cargar cobranza</button>`;
      cobranzaRowHtml = `<div class="pickup-actions-row">${cobranzaBtn}</div>`;
    }

    return `<div class="pickup-card-v2${cardExtra}" id="pickup-card-${p.id}">
      <div class="pickup-rec-stripe ${stripeClass}"${stripeAttrs}>${escHtml(stripeLabel)}</div>
      <div class="pickup-card-v2-content">
        <div class="pickup-card-v2-header">
          <div class="pickup-header-top">
            <div class="pickup-avatar ${sc}">${escHtml(getInitials(p.cliente_nombre))}</div>
            <div class="pickup-hora">${horarioHtml(p)}${p.orden_manual != null ? `<button type="button" class="pin-orden" data-action="orden-auto" data-id="${p.id}" title="Movido a mano — clic para volver al orden por horario">📌</button>` : ''}</div>
            <div class="pickup-header-badges">
              ${entregaBadgeHtml}
              ${courierBadgeHtml(p.courier)}
              <span class="pickup-badge ${sc}">${badgeText}</span>
              ${cobroBadgeHtml}
              ${llevarPlataBadgeHtml}
            </div>
          </div>
          <div class="pickup-client-name">${escHtml(p.cliente_nombre)}</div>
        </div>
        ${direccionHtml(p, esEntrega, tipo, sc)}
        <div class="pickup-actions">
          ${actionsHtml}
          ${cobranzaRowHtml}
        </div>
      </div>
    </div>`;
  }

  function recChipHtml(recolector, tipoRecoleccion) {
    /* Mismo criterio que la tira de la tarjeta: un 'cliente'/'courier' no lleva chofer,
       así que el chip dice quién lo mueve en vez de "Sin asignar". */
    const tipo = tipoRecoleccion || 'normal';
    if (tipo === 'courier') return '<span class="semana-rec-chip chip-ninguno">UPS/DHL</span>';
    if (tipo === 'cliente') return '<span class="semana-rec-chip chip-ninguno">Lo trae el cliente</span>';
    if (!recolector) return '<span class="semana-rec-chip chip-ninguno">Sin asignar</span>';
    const cls = recolector === 'Juanqui' ? 'chip-juanqui' : 'chip-otro';
    return `<span class="semana-rec-chip ${cls}">${escHtml(recolector)}</span>`;
  }

  function renderVistaSemana() {
    const hoyYmd = toYMD(new Date());
    // Totales de la semana para la barra de filtros (mismos criterios que en Día).
    const bar = document.getElementById('resumen-semana');
    if (bar) {
      const n = (f) => pickups.filter((p) => pasaFiltro(p, f)).length;
      const entregas = pickups.filter((p) => p.entrega_impo);
      const entHechas = entregas.filter((p) => p.en_deposito_at).length;
      const set = (f, txt, mostrar = true) => {
        const b = bar.querySelector(`[data-filtro="${f}"]`);
        if (!b) return;
        b.innerHTML = `<i class="rc-dot"></i>${txt}`;
        b.style.display = mostrar ? '' : 'none';
      };
      set('pend', `<b>${n('pend')}</b> sin confirmar`);
      set('conf', `<b>${n('conf')}</b> Ricardo`);
      set('cam', `<b>${n('cam')}</b> en camioneta`);
      set('dep', `<b>${n('dep')}</b> en depósito`);
      set('ent', `<b>${entHechas}/${entregas.length}</b> entrega${entregas.length !== 1 ? 's' : ''} impo`, entregas.length > 0);
      set('gris', `<b>${n('gris')}</b> cliente/courier`, n('gris') > 0);
    }
    pintarFiltro();
    let html = '<div class="semana-list">';
    for (let i = 0; i < 5; i++) {
      const d = addDays(semanaLunes, i);
      const ymd = toYMD(d);
      const esHoy = ymd === hoyYmd;
      const todosDelDia = pickups.filter(p => p.fecha === ymd);
      const delDia = filtroEstado ? todosDelDia.filter((p) => pasaFiltro(p, filtroEstado)) : todosDelDia;
      const countText = todosDelDia.length === 0
        ? 'sin pickups'
        : filtroEstado
          ? `${delDia.length} de ${todosDelDia.length} ${FILTRO_NOMBRE[filtroEstado] || ''}`
          : `${todosDelDia.length} pickup${todosDelDia.length !== 1 ? 's' : ''}`;
      const diaLabel = d.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric' });
      const diaLabelCap = diaLabel.charAt(0).toUpperCase() + diaLabel.slice(1);
      const hoyBadge = esHoy ? ' <span class="semana-hoy-badge">hoy</span>' : '';

      const rowsHtml = delDia.length === 0
        ? `<div class="semana-empty">${todosDelDia.length === 0 ? 'Sin pickups programados' : `Ninguno ${FILTRO_NOMBRE[filtroEstado] || ''}`}</div>`
        : delDia.map(p => {
            const sc = estadoPickup(p);
            const badgeLabel = sc === 'cliente' ? (p.entrega_impo ? 'la retira el cliente' : 'lo trae el cliente')
              : sc === 'courier' ? 'lo levanta UPS/DHL'
              : sc === 'dep' ? (p.entrega_impo ? 'Entregado' : 'En depósito') : sc === 'cam' ? 'En camioneta'
              : sc === 'conf' ? (p.visto_juanqui_at ? 'Ricardo ✓ · 👁' : 'Ricardo ✓') : 'Sin confirmar';
            const cobroChip = p.tiene_cobro ? '<span class="cobro-chip-sm">$</span>' : '';
            const entregaChip = p.entrega_impo ? '<span class="entrega-chip-sm" title="Entrega de importación">📦 IMPO</span>' : '';
            return `<div class="semana-row ${sc}" data-action="goto-dia" data-ymd="${ymd}">
              <span class="semana-dot ${sc}"></span>
              <span class="semana-row-name">${escHtml(p.cliente_nombre)}</span>
              ${entregaChip}
              ${courierBadgeHtml(p.courier)}
              ${cobroChip}
              <span class="semana-row-hora">${horarioHtml(p, true)}</span>
              ${recChipHtml(p.recolector, p.tipo_recoleccion)}
              <span class="semana-row-badge ${sc}">${badgeLabel}</span>
            </div>`;
          }).join('');

      html += `<div class="semana-dia-block">
        <div class="semana-dia-header">
          <span class="semana-dia-titulo">${diaLabelCap}${hoyBadge}</span>
          <span class="semana-dia-count">${countText}</span>
        </div>
        <div class="semana-dia-rows">${rowsHtml}</div>
      </div>`;
    }
    html += '</div>';
    document.getElementById('semana-list').innerHTML = html;

    vistaSemanaEl.querySelectorAll('[data-action="goto-dia"]').forEach(row => {
      row.addEventListener('click', () => {
        diaActual = fromYMD(row.dataset.ymd);
        cambiarVista('dia');
      });
    });
  }

  // ── Vista switching ────────────────────────────────────────────────────

  function cambiarVista(vista) {
    vistaActual = vista;
    document.getElementById('btn-vista-dia').classList.toggle('active', vista === 'dia');
    document.getElementById('btn-vista-semana').classList.toggle('active', vista === 'semana');
    render();
  }

  // ── Confirmaciones ────────────────────────────────────────────────────

  async function toggleConfirmacion(id, quien, valor, btn) {
    if (quien === 'ricardo' && valor === true) {
      abrirModalChofer(id, 'confirmar-ricardo');
      return;
    }
    if (btn) { btn.disabled = true; btn.classList.add('loading'); }
    try {
      let payload;
      if (quien === 'ricardo') {
        payload = { confirmar_ricardo: valor };
      } else if (quien === 'visto') {
        payload = { confirmar_visto: valor };
      } else if (quien === 'juanqui') {
        payload = { confirmar_juanqui: valor };
      } else {
        payload = { confirmar_deposito: valor };
      }
      const updated = await NovaAPI.pickups.confirmar(id, payload);
      const idx = pickups.findIndex(p => p.id === id);
      if (idx !== -1) pickups[idx] = { ...pickups[idx], ...updated };
      renderDayStrip();
      renderVistaDia();
    } catch (e) {
      NovaUtils.showAlert(alertBox, e.message);
      if (btn) { btn.disabled = false; btn.classList.remove('loading'); }
    }
  }

  // ── Panel detalle ──────────────────────────────────────────────────────

  function abrirDetalle(id) {
    const p = pickups.find(x => x.id === id);
    if (!p) return;
    detallePickupId = id;
    document.getElementById('detalle-cliente').textContent = p.cliente_nombre;
    document.getElementById('detalle-fecha').textContent = NovaUtils.formatDate(p.fecha);
    document.getElementById('detalle-hora').innerHTML = horarioHtml(p);
    document.getElementById('detalle-dir').textContent = p.direccion;
    const dm = document.getElementById('detalle-maps');
    if (dm) dm.href = mapsUrl(p, tieneCalleYNumero(p.direccion));
    document.getElementById('detalle-notas').textContent = p.notas || '—';
    document.getElementById('detalle-courier').textContent = p.courier || '—';
    const sc = estadoPickup(p);
    const horaR = p.confirmado_ricardo ? p.confirmado_ricardo.slice(11, 16) : null;
    const horaV = p.visto_juanqui_at ? p.visto_juanqui_at.slice(11, 16) : null;
    const horaJ = p.confirmado_juanqui ? p.confirmado_juanqui.slice(11, 16) : null;
    const horaD = p.en_deposito_at ? p.en_deposito_at.slice(11, 16) : null;
    const estadoTexto = sc === 'dep'
      ? `✓ ${p.entrega_impo ? 'Entregado' : 'En depósito'} (${horaD})`
      : sc === 'cam'
      ? `🚐 En camioneta — Juanqui ${horaJ}`
      : sc === 'conf'
      ? `⚑ Confirmado Ricardo ${horaR} — pendiente Juanqui`
      : '● Sin confirmar';
    document.getElementById('detalle-estado').textContent = (p.entrega_impo ? '📦 Entrega de importación · ' : '') + estadoTexto;
    const vistoWrap = document.getElementById('detalle-visto-wrap');
    if (vistoWrap) {
      if (horaV) {
        vistoWrap.style.display = '';
        document.getElementById('detalle-visto').textContent = `${p.visto_juanqui_at.slice(0, 10)} ${horaV}`;
      } else {
        vistoWrap.style.display = 'none';
      }
    }
    detalleOverlay.classList.remove('hidden');
  }

  function cerrarDetalle() {
    detalleOverlay.classList.add('hidden');
    detallePickupId = null;
  }

  // ── Modal nuevo/editar ─────────────────────────────────────────────────

  function poblarSelectClientes() {
    const sel = document.getElementById('m-cliente');
    sel.innerHTML = clientes
      .map(c => `<option value="${c.id}">${escHtml(c.nombre_nova || c.nombre)}</option>`)
      .join('');
  }

  async function cargarDirecciones(clienteId) {
    const wrap = document.getElementById('dir-input-wrap');
    wrap.innerHTML = '<span style="color:var(--color-muted);font-size:0.85rem">Cargando...</span>';
    try {
      const dirs = await NovaAPI.clientes.direcciones.listar(clienteId);
      renderDirInput(dirs);
    } catch (e) {
      console.warn('[pickups] No se pudieron cargar direcciones del cliente:', e.message);
      wrap.innerHTML = '<input type="text" id="m-direccion" placeholder="Dirección de pickup">';
    }
  }

  function renderDirInput(dirs) {
    const wrap = document.getElementById('dir-input-wrap');
    if (dirs.length === 0) {
      wrap.innerHTML = '<input type="text" id="m-direccion" placeholder="Dirección de pickup">';
      return;
    }
    if (dirs.length === 1) {
      wrap.innerHTML = `<input type="text" id="m-direccion" value="${escAttr(dirs[0].direccion)}">`;
      return;
    }
    const opts = dirs
      .map(d => `<option value="${escAttr(d.direccion)}">${escHtml(d.direccion)}</option>`)
      .join('');
    wrap.innerHTML = `
      <select id="m-dir-select" style="width:100%">
        ${opts}
        <option value="__otra__">Otra dirección...</option>
      </select>
      <input type="text" id="m-direccion" placeholder="Escribir dirección" style="display:none;margin-top:0.4rem">`;
    const sel = document.getElementById('m-dir-select');
    const inp = document.getElementById('m-direccion');
    sel.addEventListener('change', () => {
      if (sel.value === '__otra__') {
        inp.style.display = '';
        inp.value = '';
        inp.focus();
      } else {
        inp.style.display = 'none';
        inp.value = sel.value;
      }
    });
    inp.value = sel.value;
  }

  function getDireccionDelModal() {
    const sel = document.getElementById('m-dir-select');
    const inp = document.getElementById('m-direccion');
    if (sel) return sel.value === '__otra__' ? inp.value.trim() : sel.value;
    return inp ? inp.value.trim() : '';
  }

  function setDireccionEnModal(dir) {
    const sel = document.getElementById('m-dir-select');
    const inp = document.getElementById('m-direccion');
    if (sel) {
      let found = false;
      for (const opt of sel.options) {
        if (opt.value === dir) { sel.value = dir; found = true; break; }
      }
      if (!found) {
        sel.value = '__otra__';
        inp.style.display = '';
        inp.value = dir;
      } else {
        inp.style.display = 'none';
        inp.value = dir;
      }
    } else if (inp) {
      inp.value = dir;
    }
  }

  // Horario de cara a la gente (06/10): "A confirmar" si está pendiente, una o dos franjas
  // si no. `corto` = solo el inicio (vista semana).
  function horarioTexto(p, corto = false) {
    if (p.horario_pendiente) return 'A confirmar';
    if (corto) return p.hora2_inicio ? `${p.hora_inicio} / ${p.hora2_inicio}` : (p.hora_inicio || '—');
    let t = `${p.hora_inicio || '—'} – ${p.hora_fin || '—'}`;
    if (p.hora2_inicio) t += ` · ${p.hora2_inicio} – ${p.hora2_fin}`;
    return t;
  }
  function horarioHtml(p, corto = false) {
    if (p.horario_pendiente) return `<span class="hora-pendiente" title="El cliente todavía no confirmó el horario">⏳ A confirmar</span>`;
    return escHtml(horarioTexto(p, corto));
  }

  function aplicarHorarioPendienteEnModal() {
    const pend = document.getElementById('m-horario-pendiente').checked;
    document.getElementById('m-hora-row-1').classList.toggle('hora-row-off', pend);
    document.getElementById('m-hora-row-2').classList.toggle('hora-row-off', pend);
    ['m-hora-inicio', 'm-hora-fin', 'm-hora2-inicio', 'm-hora2-fin', 'm-hora2-add', 'm-hora2-del'].forEach((id) => { document.getElementById(id).disabled = pend; });
  }
  function mostrarFranja2(ver) {
    document.getElementById('m-hora-row-2').classList.toggle('hidden', !ver);
    document.getElementById('m-hora2-add').classList.toggle('hidden', ver);
    if (!ver) { document.getElementById('m-hora2-inicio').value = ''; document.getElementById('m-hora2-fin').value = ''; }
  }

  function abrirModal(fechaDefault) {
    pickupEditandoId = null;
    modalTitle.textContent = 'Nuevo pickup';
    btnEliminar.classList.add('hidden');
    poblarSelectClientes();
    const fecha = fechaDefault || (vistaActual === 'dia' ? toYMD(diaActual) : toYMD(semanaLunes));
    document.getElementById('m-fecha').value = fecha;
    document.getElementById('m-hora-inicio').value = '09:00';
    document.getElementById('m-hora-fin').value = '11:00';
    document.getElementById('m-horario-pendiente').checked = false;
    mostrarFranja2(false);
    aplicarHorarioPendienteEnModal();
    document.getElementById('m-courier').value = '';
    document.getElementById('m-tipo-recoleccion').value = 'normal';
    document.getElementById('m-tiene-cobro').checked = false;
    document.getElementById('m-llevar-plata').checked = false;
    document.getElementById('m-mostrar-operaciones').checked = true;
    document.getElementById('m-entrega-impo').checked = false;
    aplicarEntregaEnModal();
    document.getElementById('m-notas').value = '';
    const primerCliente = clientes[0];
    if (primerCliente) cargarDirecciones(primerCliente.id);
    else document.getElementById('dir-input-wrap').innerHTML = '<input type="text" id="m-direccion" placeholder="Dirección de pickup">';
    modalOverlay.classList.remove('hidden');
  }

  async function abrirModalEditar(id) {
    const p = pickups.find(x => x.id === id);
    if (!p) return;
    pickupEditandoId = id;
    modalTitle.textContent = 'Editar pickup';
    btnEliminar.classList.remove('hidden');
    poblarSelectClientes();
    document.getElementById('m-cliente').value = p.cliente_id;
    document.getElementById('m-fecha').value = p.fecha;
    document.getElementById('m-hora-inicio').value = p.hora_inicio || '';
    document.getElementById('m-hora-fin').value = p.hora_fin || '';
    document.getElementById('m-horario-pendiente').checked = !!p.horario_pendiente;
    mostrarFranja2(!!p.hora2_inicio);
    document.getElementById('m-hora2-inicio').value = p.hora2_inicio || '';
    document.getElementById('m-hora2-fin').value = p.hora2_fin || '';
    aplicarHorarioPendienteEnModal();
    document.getElementById('m-courier').value = p.courier || '';
    document.getElementById('m-tipo-recoleccion').value = p.tipo_recoleccion || 'normal';
    document.getElementById('m-tiene-cobro').checked = !!p.tiene_cobro;
    document.getElementById('m-llevar-plata').checked = !!p.llevar_plata;
    document.getElementById('m-mostrar-operaciones').checked = !!p.mostrar_en_operaciones;
    document.getElementById('m-entrega-impo').checked = !!p.entrega_impo;
    aplicarEntregaEnModal();
    document.getElementById('m-notas').value = p.notas || '';
    await cargarDirecciones(p.cliente_id);
    setDireccionEnModal(p.direccion);
    modalOverlay.classList.remove('hidden');
  }

  function cerrarModal() {
    modalOverlay.classList.add('hidden');
    pickupEditandoId = null;
  }

  /* El casillero "Entrega de importación" pintado cambia el modal: el tipo se reduce a
     "la lleva el chofer" / "la retira el cliente" (courier y cobranza no significan nada
     para una caja que ya está en el depósito), y "Mostrar en Operaciones" se apaga y se
     esconde, porque la entrega no pasa por ahí. Al despintarlo vuelve todo como estaba. */
  const TIPOS_ENTREGA_LABEL = { normal: 'La lleva el chofer', cliente: 'La retira el cliente en el depósito' };
  const TIPOS_NORMAL_LABEL = {
    normal: 'Normal (lo levanta el chofer)', cliente: 'Lo trae el cliente',
    courier: 'Lo levanta UPS/DHL', cobranza: 'Solo cobranza (ir a buscar plata)',
  };
  function aplicarEntregaEnModal() {
    const esEntrega = document.getElementById('m-entrega-impo').checked;
    const sel = document.getElementById('m-tipo-recoleccion');
    const label = document.getElementById('m-tipo-recoleccion-label');
    const grupoOper = document.getElementById('m-mostrar-operaciones-group');
    const chkOper = document.getElementById('m-mostrar-operaciones');
    Array.from(sel.options).forEach((opt) => {
      const permitido = !esEntrega || opt.value in TIPOS_ENTREGA_LABEL;
      opt.hidden = !permitido;
      opt.disabled = !permitido;
      opt.textContent = esEntrega ? (TIPOS_ENTREGA_LABEL[opt.value] || opt.textContent) : (TIPOS_NORMAL_LABEL[opt.value] || opt.textContent);
    });
    if (esEntrega && !(sel.value in TIPOS_ENTREGA_LABEL)) sel.value = 'normal';
    if (label) label.textContent = esEntrega ? 'Cómo se entrega' : 'Tipo de recolección';
    if (esEntrega) chkOper.checked = false;
    if (grupoOper) grupoOper.style.display = esEntrega ? 'none' : '';
  }

  async function guardarPickup() {
    const cliente_id = document.getElementById('m-cliente').value;
    const direccion = getDireccionDelModal();
    const fecha = document.getElementById('m-fecha').value;
    const horario_pendiente = document.getElementById('m-horario-pendiente').checked ? 1 : 0;
    const hora_inicio = document.getElementById('m-hora-inicio').value;
    const hora_fin = document.getElementById('m-hora-fin').value;
    const hora2_inicio = document.getElementById('m-hora2-inicio').value || null;
    const hora2_fin = document.getElementById('m-hora2-fin').value || null;
    const courierEl = document.getElementById('m-courier');
    const courier = courierEl ? (courierEl.value || null) : null;
    const tiene_cobro = document.getElementById('m-tiene-cobro').checked ? 1 : 0;
    const llevar_plata = document.getElementById('m-llevar-plata').checked ? 1 : 0;
    const mostrar_en_operaciones = document.getElementById('m-mostrar-operaciones').checked ? 1 : 0;
    const tipo_recoleccion = document.getElementById('m-tipo-recoleccion').value || 'normal';
    const entrega_impo = document.getElementById('m-entrega-impo').checked ? 1 : 0;
    const notas = document.getElementById('m-notas').value.trim() || null;
    if (!cliente_id || !direccion || !fecha || (!horario_pendiente && (!hora_inicio || !hora_fin))) {
      NovaUtils.showAlert(alertBox, 'Completá todos los campos obligatorios (o marcá "horario a confirmar").');
      return;
    }
    if (!horario_pendiente && ((hora2_inicio && !hora2_fin) || (!hora2_inicio && hora2_fin))) {
      NovaUtils.showAlert(alertBox, 'La segunda franja necesita desde y hasta (o quitala).');
      return;
    }
    try {
      const datos = { cliente_id, direccion, fecha, hora_inicio, hora_fin, horario_pendiente, hora2_inicio, hora2_fin, courier, tiene_cobro, llevar_plata, mostrar_en_operaciones, tipo_recoleccion, entrega_impo, notas };
      if (pickupEditandoId) {
        await NovaAPI.pickups.editar(pickupEditandoId, datos);
      } else {
        await NovaAPI.pickups.crear(datos);
      }
      cerrarModal();
      await cargarPickups();
      render();
    } catch (e) {
      NovaUtils.showAlert(alertBox, e.message);
    }
  }

  async function eliminarPickup() {
    if (!pickupEditandoId) return;
    const p = pickups.find(x => x.id === pickupEditandoId);
    if (!await NovaUtils.confirmar(`¿Eliminar el pickup de ${p ? p.cliente_nombre : 'este cliente'}?`)) return;
    try {
      await NovaAPI.pickups.borrar(pickupEditandoId);
      cerrarModal();
      await cargarPickups();
      render();
    } catch (e) {
      NovaUtils.showAlert(alertBox, e.message);
    }
  }

  // ── Modal chofer (confirmar Ricardo / reasignar) ──────────────────────

  function poblarSelectChofer(valorActual) {
    const sel = document.getElementById('m-chofer-select');
    sel.innerHTML = '<option value="">— Elegir chofer —</option>' +
      recolectores.map(r => `<option value="${escAttr(r)}"${valorActual === r ? ' selected' : ''}>${escHtml(r)}</option>`).join('');
    document.getElementById('btn-chofer-confirmar').disabled = !sel.value;
  }

  function abrirModalChofer(id, modo) {
    pickupChoferPendienteId = id;
    modoChoferAccion = modo;
    const p = pickups.find(x => x.id === id);
    const valorActual = modo === 'reasignar' && p ? (p.recolector || '') : '';
    document.getElementById('modal-chofer-title').textContent =
      modo === 'reasignar' ? 'Cambiar chofer asignado' : '¿Qué chofer pasa a buscar?';
    poblarSelectChofer(valorActual);
    modalChoferOverlay.classList.remove('hidden');
  }

  function cerrarModalChofer() {
    modalChoferOverlay.classList.add('hidden');
    pickupChoferPendienteId = null;
    modoChoferAccion = null;
  }

  async function confirmarModalChofer() {
    const recolector = document.getElementById('m-chofer-select').value;
    if (!recolector) return;
    const id = pickupChoferPendienteId;
    const modo = modoChoferAccion;
    cerrarModalChofer();
    try {
      let updated;
      if (modo === 'confirmar-ricardo') {
        updated = await NovaAPI.pickups.confirmar(id, { confirmar_ricardo: true, recolector });
      } else {
        updated = await NovaAPI.pickups.editar(id, { recolector });
      }
      const idx = pickups.findIndex(p => p.id === id);
      if (idx !== -1) pickups[idx] = { ...pickups[idx], ...updated };
      renderDayStrip();
      renderVistaDia();
    } catch (e) {
      NovaUtils.showAlert(alertBox, e.message);
    }
  }

  // ── Cobranza (cargar plata del pickup) ─────────────────────────────────

  const FORMAS_PAGO = [
    ['efectivo', 'Efectivo'],
    ['cheque', 'Cheque'],
    ['transferencia', 'Transferencia'],
    ['otro', 'Otro'],
  ];
  const FORMAS_LABEL = Object.fromEntries(FORMAS_PAGO);

  function formatMonto(monto, moneda) {
    return moneda === 'USD' ? 'US$' + fmtUsd.format(monto || 0) : fmtArs.format(monto || 0);
  }

  // Texto del botón "ya cargada": total por moneda (sin mezclar ARS/USD).
  function cobranzaResumenTexto(p) {
    const partes = [];
    const ars = Number(p.cobranzas_total_ars) || 0;
    const usd = Number(p.cobranzas_total_usd) || 0;
    if (ars > 0) partes.push(formatMonto(ars, 'ARS'));
    if (usd > 0) partes.push(formatMonto(usd, 'USD'));
    return partes.length ? partes.join(' + ') : 'Cobranza cargada';
  }

  function nuevaLineaCobranzaHtml() {
    const opts = FORMAS_PAGO.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    return `<div class="cobranza-linea">
      <div class="cobranza-linea-campos">
        <input type="number" class="cl-monto" placeholder="Monto" min="0" step="0.01" inputmode="decimal">
        <select class="cl-moneda">
          <option value="ARS">ARS</option>
          <option value="USD">USD</option>
        </select>
        <select class="cl-forma">${opts}</select>
        <button type="button" class="cl-quitar" title="Quitar línea">✕</button>
      </div>
      <input type="text" class="cl-nota" placeholder="Nota (opcional)">
    </div>`;
  }

  function agregarLineaCobranza() {
    const cont = document.getElementById('cobranza-lineas');
    cont.insertAdjacentHTML('beforeend', nuevaLineaCobranzaHtml());
    const linea = cont.lastElementChild;
    linea.querySelector('.cl-quitar').addEventListener('click', () => {
      // Nunca dejar el form sin ninguna línea.
      if (cont.querySelectorAll('.cobranza-linea').length > 1) linea.remove();
      else linea.querySelectorAll('input').forEach(i => (i.value = ''));
    });
    return linea;
  }

  function renderCobranzasExistentes(lista) {
    const wrap = document.getElementById('cobranza-existentes');
    if (!lista || !lista.length) {
      wrap.classList.add('hidden');
      wrap.innerHTML = '';
      return;
    }
    const filas = lista
      .map(c => `<div class="cobranza-exist-row">
        <span class="ce-monto">${escHtml(formatMonto(Number(c.monto), c.moneda))}</span>
        <span class="ce-forma">${escHtml(FORMAS_LABEL[c.forma_pago] || c.forma_pago || '—')}</span>
        <span class="ce-fecha">${escHtml(NovaUtils.formatDate(c.fecha))}</span>
        ${c.nota ? `<span class="ce-nota">${escHtml(c.nota)}</span>` : ''}
      </div>`)
      .join('');
    wrap.innerHTML = `<div class="cobranza-exist-title">Ya cargadas (${lista.length})</div>${filas}`;
    wrap.classList.remove('hidden');
  }

  async function abrirModalCobranza(id) {
    const p = pickups.find(x => x.id === id);
    if (!p) return;
    cobranzaPickupId = id;
    document.getElementById('modal-cobranza-title').textContent =
      (Number(p.cobranzas_count) || 0) > 0 ? 'Cobranza del pickup' : 'Cargar cobranza';
    document.getElementById('cobranza-cliente-nombre').textContent = p.cliente_nombre;
    document.getElementById('m-cobranza-fecha').value = p.fecha;
    document.getElementById('cobranza-lineas').innerHTML = '';
    agregarLineaCobranza();
    renderCobranzasExistentes([]);
    modalCobranzaOverlay.classList.remove('hidden');

    // Traemos las cobranzas ya cargadas de este pickup (filtrando por pickup_id sobre
    // las del cliente) para poder verlas y agregar más líneas.
    try {
      const res = await NovaAPI.cobrosPickup.listar({ cliente_id: p.cliente_id });
      const existentes = (res.cobranzas || []).filter(c => Number(c.pickup_id) === Number(id));
      if (cobranzaPickupId === id) renderCobranzasExistentes(existentes);
    } catch (e) {
      console.warn('[pickups] No se pudieron cargar cobranzas del pickup:', e.message);
    }
  }

  function cerrarModalCobranza() {
    modalCobranzaOverlay.classList.add('hidden');
    cobranzaPickupId = null;
  }

  async function guardarCobranzas() {
    const p = pickups.find(x => x.id === cobranzaPickupId);
    if (!p) return;
    const fecha = document.getElementById('m-cobranza-fecha').value;
    if (!fecha) {
      NovaUtils.showAlert(alertBox, 'Indicá la fecha del pago.');
      return;
    }

    const lineas = [...document.querySelectorAll('#cobranza-lineas .cobranza-linea')];
    const nuevas = [];
    for (const linea of lineas) {
      const montoRaw = linea.querySelector('.cl-monto').value.trim();
      if (montoRaw === '') continue; // línea vacía: se ignora
      const monto = parseFloat(montoRaw);
      if (!(monto > 0)) {
        NovaUtils.showAlert(alertBox, 'Cada línea debe tener un monto mayor a 0.');
        return;
      }
      nuevas.push({
        cliente_id: p.cliente_id,
        fecha,
        monto,
        moneda: linea.querySelector('.cl-moneda').value,
        forma_pago: linea.querySelector('.cl-forma').value,
        pickup_id: p.id,
        nota: linea.querySelector('.cl-nota').value.trim() || null,
      });
    }

    if (!nuevas.length) {
      NovaUtils.showAlert(alertBox, 'Agregá al menos una línea con monto.');
      return;
    }

    const btn = document.getElementById('btn-cobranza-guardar');
    btn.disabled = true;
    try {
      // Un POST por línea; se muestran los errores del backend tal cual.
      for (const c of nuevas) {
        await NovaAPI.cobrosPickup.crear(c);
      }
      cerrarModalCobranza();
      await cargarPickups();
      render();
      NovaUtils.showAlert(alertBox, `Cobranza registrada (${nuevas.length} línea${nuevas.length !== 1 ? 's' : ''}).`, 'success');
    } catch (e) {
      NovaUtils.showAlert(alertBox, e.message);
    } finally {
      btn.disabled = false;
    }
  }

  // ── HTML helpers ───────────────────────────────────────────────────────

  function getInitials(nombre) {
    return (nombre || '').split(' ').slice(0, 2).map(w => w[0] || '').join('').toUpperCase();
  }

  function courierBadgeHtml(courier) {
    if (!courier) return '';
    const c = String(courier).toUpperCase().trim();
    if (c === 'DHL') return '<span class="courier-badge courier-badge-dhl">DHL</span>';
    if (c === 'UPS') return '<span class="courier-badge courier-badge-ups">UPS</span>';
    return '';
  }

  function escHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escAttr(s) {
    return String(s || '').replace(/"/g, '&quot;');
  }

  // ── Bind eventos ───────────────────────────────────────────────────────

  function bindEventos() {
    // Resumen del día = filtros (06/11/2026). Mismo botón de nuevo o "Ver todos" lo saca.
    document.querySelectorAll('#resumen-bar .resumen-card').forEach((b) => {
      b.addEventListener('click', () => setFiltro(b.dataset.filtro));
    });
    document.getElementById('btn-filtro-todos').addEventListener('click', () => { filtroEstado = null; render(); });
    document.querySelectorAll('#resumen-semana .resumen-card').forEach((b) => {
      b.addEventListener('click', () => setFiltro(b.dataset.filtro));
    });
    document.querySelector('#resumen-semana [data-action="filtro-todos"]').addEventListener('click', () => { filtroEstado = null; render(); });
    document.getElementById('btn-vista-dia').addEventListener('click', () => cambiarVista('dia'));
    document.getElementById('btn-vista-semana').addEventListener('click', () => cambiarVista('semana'));

    document.getElementById('btn-prev-week').addEventListener('click', async () => {
      const offset = getDiaOffset(diaActual);
      semanaLunes = addDays(semanaLunes, -7);
      diaActual = addDays(semanaLunes, offset);
      await cargarPickups();
      render();
    });

    document.getElementById('btn-next-week').addEventListener('click', async () => {
      const offset = getDiaOffset(diaActual);
      semanaLunes = addDays(semanaLunes, 7);
      diaActual = addDays(semanaLunes, offset);
      await cargarPickups();
      render();
    });

    document.getElementById('btn-nuevo-pickup').addEventListener('click', () => abrirModal());

    document.getElementById('m-cliente').addEventListener('change', e => {
      cargarDirecciones(e.target.value);
    });
    document.getElementById('m-entrega-impo').addEventListener('change', aplicarEntregaEnModal);

    document.getElementById('btn-modal-cancelar').addEventListener('click', cerrarModal);
    document.getElementById('modal-close').addEventListener('click', cerrarModal);
    modalOverlay.addEventListener('click', e => { if (e.target === modalOverlay) cerrarModal(); });
    document.getElementById('btn-modal-guardar').addEventListener('click', guardarPickup);
    btnEliminar.addEventListener('click', eliminarPickup);
    document.getElementById('m-horario-pendiente').addEventListener('change', aplicarHorarioPendienteEnModal);
    document.getElementById('m-hora2-add').addEventListener('click', () => { mostrarFranja2(true); document.getElementById('m-hora2-inicio').focus(); });
    document.getElementById('m-hora2-del').addEventListener('click', () => mostrarFranja2(false));

    document.getElementById('modal-chofer-close').addEventListener('click', cerrarModalChofer);
    document.getElementById('btn-chofer-cancelar').addEventListener('click', cerrarModalChofer);
    modalChoferOverlay.addEventListener('click', e => { if (e.target === modalChoferOverlay) cerrarModalChofer(); });
    document.getElementById('m-chofer-select').addEventListener('change', e => {
      document.getElementById('btn-chofer-confirmar').disabled = !e.target.value;
    });
    document.getElementById('btn-chofer-confirmar').addEventListener('click', confirmarModalChofer);

    document.getElementById('modal-cobranza-close').addEventListener('click', cerrarModalCobranza);
    document.getElementById('btn-cobranza-cancelar').addEventListener('click', cerrarModalCobranza);
    modalCobranzaOverlay.addEventListener('click', e => { if (e.target === modalCobranzaOverlay) cerrarModalCobranza(); });
    document.getElementById('btn-cobranza-agregar').addEventListener('click', () => agregarLineaCobranza());
    document.getElementById('btn-cobranza-guardar').addEventListener('click', guardarCobranzas);

    document.getElementById('detalle-close').addEventListener('click', cerrarDetalle);
    document.getElementById('detalle-btn-cerrar').addEventListener('click', cerrarDetalle);
    detalleOverlay.addEventListener('click', e => { if (e.target === detalleOverlay) cerrarDetalle(); });
    document.getElementById('detalle-btn-editar').addEventListener('click', () => {
      const id = detallePickupId;
      cerrarDetalle();
      if (id) abrirModalEditar(id);
    });
  }

  // ── Init ───────────────────────────────────────────────────────────────

  async function init() {
    await cargarRecolectores();
    await cargarClientes();
    await cargarPickups();
    render();
    bindEventos();
    await abrirDesdeAviso();
  }

  // App del celular (14/12/2026): al tocar un aviso se abre /pages/pickups.html?pickup=ID
  // (con &visto=1 si es el aviso al chofer). Se va a la semana y al día del pickup, se abre
  // el detalle y, si quien lo abre es el chofer asignado, queda marcado como visto (👁).
  async function abrirDesdeAviso() {
    const params = new URLSearchParams(location.search);
    const id = Number(params.get('pickup'));
    if (!id) return;
    const marcarVisto = params.get('visto') === '1';
    history.replaceState(null, '', location.pathname);
    try {
      let p = pickups.find(x => x.id === id);
      if (!p) {
        const suelto = await NovaAPI.get(`/pickups/${id}`);
        if (!suelto || !suelto.fecha) return;
        semanaLunes = getMondayOfWeek(fromYMD(suelto.fecha));
        await cargarPickups();
        p = pickups.find(x => x.id === id);
        if (!p) return;
      }
      diaActual = fromYMD(p.fecha);
      if (marcarVisto && p.confirmado_ricardo && !p.visto_juanqui_at) {
        let yo = null;
        try { yo = JSON.parse(localStorage.getItem('nova_me') || 'null'); } catch (e) { yo = null; }
        if (yo && yo.chofer && p.recolector === yo.chofer) {
          const upd = await NovaAPI.pickups.confirmar(id, { confirmar_visto: true });
          if (upd) Object.assign(p, upd);
        }
      }
      render();
      abrirDetalle(id);
    } catch (e) {
      NovaUtils.showAlert(alertBox, 'No se pudo abrir el pickup del aviso: ' + e.message);
    }
  }

  init();
})();
