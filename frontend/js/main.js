// Utilidades compartidas Nova Express

function formatMoney(n) {
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
  }).format(n || 0);
}

// Fecha de HOY en hora local, formato 'YYYY-MM-DD'.
//
// NO usar `new Date().toISOString().slice(0,10)` para esto: toISOString() devuelve UTC
// y Buenos Aires es UTC−3, así que entre las 21:00 y las 23:59 hora local devuelve el
// día SIGUIENTE. Para un courier que opera de tarde eso pasaba todos los días: envíos
// guardados con la fecha de mañana, el semáforo de antigüedad de Salidas contando un día
// de más (rojo un día antes), y una liquidación confirmada el 31 a las 22:00 quedando
// fechada el 1 del mes siguiente.
function hoyLocal(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Mes actual en hora local, 'YYYY-MM'. Mismo motivo que hoyLocal().
function mesLocal(d = new Date()) {
  return hoyLocal(d).slice(0, 7);
}

function formatDate(d) {
  if (!d) return '—';
  const [y, m, day] = String(d).slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
}

// Los errores NO se borran solos (29/09/2026): a los 6 s desaparecían listas largas (los
// errores de UPS al emitir una guía) antes de que la oficina las leyera. Llevan una × para
// cerrarlos. Los avisos de éxito/info sí se van a los 6 s. Cada aviso nuevo cancela el
// temporizador del anterior (antes el viejo borraba el nuevo antes de tiempo).
function showAlert(container, message, type = 'error') {
  if (!container) return;
  clearTimeout(container._novaAlertTimer);
  const cerrable = type === 'error' || type === 'danger';
  container.innerHTML = `<div class="alert alert-${type}">${cerrable ? '<button type="button" class="alert-cerrar" aria-label="Cerrar">×</button>' : ''}${message}</div>`;
  if (cerrable) {
    const b = container.querySelector('.alert-cerrar');
    if (b) b.addEventListener('click', () => { container.innerHTML = ''; });
  } else {
    container._novaAlertTimer = setTimeout(() => { container.innerHTML = ''; }, 6000);
  }
}

function tipoCobroLabel(t) {
  const map = { D: 'Diario', S: 'Semanal', Q: 'Quincenal', CC: 'Cuenta Corriente' };
  return map[t] || t;
}


// "1 envío" / "3 envíos": en vez de escribir "envío(s)" en pantalla (14/12/2026).
function plural(n, uno, varios) {
  return `${n} ${Number(n) === 1 ? uno : varios}`;
}

window.NovaUtils = {
  plural,
  formatMoney,
  formatDate,
  hoyLocal,
  mesLocal,
  showAlert,
  tipoCobroLabel,
};

// ── Menú plegable (27/10/2026) ───────────────────────────────────────────────
// Pliega la barra de módulos a solo íconos para que las tablas anchas (Salidas) tengan más
// lugar. El estado se guarda por navegador (localStorage nova_menu = 'plegado'). El botón
// se inserta acá y no en cada HTML para que valga en las 20 pantallas a la vez.
(function menuPlegable() {
  const layout = document.querySelector('.app-layout');
  const sidebar = layout && layout.querySelector('.sidebar');
  if (!sidebar) return;
  const KEY = 'nova_menu';
  let plegado = false;
  try { plegado = localStorage.getItem(KEY) === 'plegado'; } catch {}
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'sidebar-toggle'; btn.id = 'sidebar-toggle';
  const pintar = () => {
    layout.classList.toggle('sb-colapsado', plegado);
    btn.innerHTML = plegado
      ? '<span class="st-ico" aria-hidden="true">›</span>'
      : '<span class="st-txt">Plegar menú</span><span class="st-ico" aria-hidden="true">‹</span>';
    btn.title = plegado ? 'Desplegar el menú' : 'Plegar el menú (deja solo los íconos)';
    btn.setAttribute('aria-expanded', plegado ? 'false' : 'true');
    // Con el menú plegado, el nombre del módulo queda como tooltip del ícono.
    sidebar.querySelectorAll('.nav-item').forEach((a) => {
      const txt = a.querySelector('span:last-child');
      if (txt) a.title = plegado ? txt.textContent.trim() : '';
    });
  };
  btn.addEventListener('click', () => {
    plegado = !plegado;
    try { localStorage.setItem(KEY, plegado ? 'plegado' : 'abierto'); } catch {}
    pintar();
  });
  const brand = sidebar.querySelector('.sidebar-brand');
  if (brand) brand.insertAdjacentElement('afterend', btn); else sidebar.prepend(btn);
  pintar();
})();

// ── Contador de Salud en el menú (04/11/2026) ────────────────────────────────
// El servidor corre el panel de Salud una vez por día. Si la última corrida dejó cosas en
// rojo, el ítem "Salud" del menú lleva un globito con la cantidad (y los títulos al pasar
// el mouse), en todas las pantallas. Quien no tiene permiso de Salud recibe 403 y no ve
// nada. No corre ningún chequeo: lee el resumen guardado.
(function contadorSalud() {
  const link = document.querySelector('.sidebar-nav a[href$="salud.html"]');
  if (!link || !window.NovaAPI || !NovaAPI.salud || !NovaAPI.salud.ultima) return;
  // Un usuario de un punto de venta (29/12/2026) no tiene Salud ni nada de la oficina: no se
  // le pregunta. Si todavía no se sabe quién es (primera entrada), se espera al aviso del
  // portero (auth-guard.js) en vez de preguntar a ciegas.
  const pedir = () => {
  NovaAPI.salud.ultima().then((u) => {
    if (!u || !(u.rojo > 0)) return;
    const b = document.createElement('span');
    b.className = 'nav-badge';
    b.textContent = u.rojo;
    b.title = `${u.rojo} chequeo${u.rojo === 1 ? '' : 's'} en rojo (${String(u.corrida_en || '').slice(0, 16)}): ` + (u.rojos || []).map((r) => r.titulo).join(' · ');
    link.appendChild(b);
  }).catch(() => {});
  };
  let decidido = false;
  const decidir = (u) => { if (decidido || !u) return; decidido = true; if (!u.punto_id) pedir(); };
  decidir(window.currentUser);
  window.addEventListener('nova:usuario', (e) => decidir(e.detail));
})();

// ── Cambio de módulo más rápido (03/11/2026) ─────────────────────────────────
// 1) Pre-carga: al pasar el mouse por un ítem del menú, Chrome baja el HTML de esa
//    pantalla antes del clic (speculation rules, solo el documento; los datos los pide
//    la pantalla cuando se abre, así nunca se muestran viejos). Otros navegadores lo
//    ignoran.
// 2) Tablas vacías: el tbody que arranca sin filas se marca "nova-cargando" (gris animado,
//    main.css) y se desmarca solo apenas el módulo escribe algo adentro.
(function cambioDeModulo() {
  try {
    if (window.HTMLScriptElement && HTMLScriptElement.supports && HTMLScriptElement.supports('speculationrules')) {
      const s = document.createElement('script');
      s.type = 'speculationrules';
      s.textContent = JSON.stringify({
        prefetch: [{ where: { selector_matches: '.sidebar-nav a' }, eagerness: 'moderate' }],
      });
      document.head.appendChild(s);
    }
  } catch {}

  document.querySelectorAll('table thead ~ tbody').forEach((tb) => {
    if (tb.children.length || tb.textContent.trim()) return;
    tb.classList.add('nova-cargando');
    const obs = new MutationObserver(() => { tb.classList.remove('nova-cargando'); obs.disconnect(); });
    obs.observe(tb, { childList: true, characterData: true, subtree: true });
    // Por las dudas (módulo que nunca escribe): a los 8 s se saca igual.
    setTimeout(() => { tb.classList.remove('nova-cargando'); obs.disconnect(); }, 8000);
  });
})();

// ── La flecha "atrás" del navegador vuelve UN paso dentro del sistema (03/11/2026) ──────
// Pedido de Felipe: en el Dashboard tocó una tarjeta (se abre el panel del detalle), quiso
// volver con la flecha de Chrome y lo mandó al módulo anterior. Lo mismo con cualquier
// modal o pestaña: la gente no se acostumbra a buscar el botón del sistema.
//
// Cómo funciona, sin tocar cada módulo:
//   1) PESTAÑAS: un clic en cualquier `button[data-tab]` deja un paso en el historial.
//      "Atrás" vuelve a la pestaña anterior (se hace clic en ella por el usuario).
//   2) CAPAS (modales, paneles): un observador mira el DOM; cuando aparece un elemento
//      fijo que tapa al menos un tercio de la pantalla (el fondo de un modal, el panel
//      del detalle) deja un paso en el historial. "Atrás" lo cierra apretando su botón
//      de cerrar/cancelar (el mismo camino que a mano, así el módulo limpia su estado);
//      si no tiene, manda Escape; si tampoco, lo esconde. Si se cierra a mano, el paso
//      sobrante se saca solo para que el siguiente "atrás" sí cambie de módulo.
// Las capas que aparecen juntas (fondo + panel) cuentan como UNA.
(function atrasDelNavegador() {
  if (!window.history || !window.MutationObserver) return;
  const TAB_ACTIVA = ['active', 'activa', 'on'];
  let restaurando = false; // clic programático: no dejar paso
  let ignorarPop = 0;      // history.back() propio: no cerrar nada
  let n = 0;               // contador de capas; el estado guarda hasta cuál está abierta
  const abiertas = [];     // [{ n, els: [el, …] }]

  const estado = () => (history.state && typeof history.state === 'object') ? history.state : {};
  const tabActiva = () => document.querySelector(TAB_ACTIVA.map((c) => `button[data-tab].${c}`).join(', '));

  // ── 1) Pestañas ──
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (!b || restaurando) return;
    const actual = tabActiva();
    if (actual && actual.dataset.tab === b.dataset.tab) return;
    try { history.pushState({ ...estado(), novaTab: b.dataset.tab, novaCapa: 0 }, ''); } catch {}
  }, true);
  const inicial = tabActiva();
  if (inicial && estado().novaTab === undefined) {
    try { history.replaceState({ ...estado(), novaTab: inicial.dataset.tab, novaCapa: 0 }, ''); } catch {}
  }

  // ── 2) Capas ──
  const esCapa = (el) => {
    if (!(el instanceof Element) || el.classList.contains('sidebar') || el.closest('.sidebar')) return false;
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed' || cs.display === 'none' || cs.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width * r.height >= (innerWidth * innerHeight) / 3;
  };
  const visible = (el) => el.isConnected && esCapa(el);
  const cerrar = (el) => {
    const btn = el.querySelector('[id$="-close"], [id$="-cerrar"], [id$="-cancel"], [id$="-cancelar"], .modal-close, .cerrar, [aria-label="Cerrar"], [data-cerrar]');
    if (btn) { btn.click(); return; }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    if (visible(el)) el.classList.add('hidden');
  };
  const candidatos = (muts) => {
    const set = new Set();
    for (const m of muts) {
      if (m.type === 'attributes') set.add(m.target);
      for (const nodo of m.addedNodes) if (nodo instanceof Element) { set.add(nodo); nodo.querySelectorAll('[class],[style]').forEach((x) => set.add(x)); }
    }
    return set;
  };
  const obs = new MutationObserver((muts) => {
    // Las que se cerraron a mano: sacar el paso sobrante del historial.
    for (let i = abiertas.length - 1; i >= 0; i--) {
      const g = abiertas[i];
      if (g.els.some(visible)) continue;
      abiertas.splice(i, 1);
      if (!g.porPop && estado().novaCapa === g.n) { ignorarPop++; try { history.back(); } catch { ignorarPop--; } }
    }
    // Las que aparecieron: un paso nuevo (todas las de esta tanda, juntas).
    const nuevas = [];
    for (const el of candidatos(muts)) {
      if (!visible(el) || abiertas.some((g) => g.els.includes(el))) continue;
      if (el.closest('[data-nova-sin-historial]')) continue;
      nuevas.push(el);
    }
    if (nuevas.length) {
      n++;
      abiertas.push({ n, els: nuevas, porPop: false });
      try { history.pushState({ ...estado(), novaCapa: n }, ''); } catch {}
    }
  });
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open'], childList: true, subtree: true });

  window.addEventListener('popstate', (e) => {
    if (ignorarPop > 0) { ignorarPop--; return; }
    const st = (e.state && typeof e.state === 'object') ? e.state : {};
    const hasta = Number(st.novaCapa) || 0;
    // Capas abiertas después del estado al que volvimos: se cierran.
    for (let i = abiertas.length - 1; i >= 0; i--) {
      const g = abiertas[i];
      if (g.n <= hasta) continue;
      g.porPop = true;
      g.els.filter(visible).forEach(cerrar);
    }
    if (st.novaTab) {
      const b = document.querySelector(`button[data-tab="${CSS.escape(st.novaTab)}"]`);
      const actual = tabActiva();
      if (b && (!actual || actual !== b)) { restaurando = true; try { b.click(); } finally { restaurando = false; } }
    }
  });
})();

// ── Avisos propios en vez de los cuadros grises de Chrome (14/12/2026) ─────────
// NovaUtils.confirmar / aviso / pedir reemplazan a confirm() / alert() / prompt(): mismo
// texto, pero con la marca y devolviendo una promesa (hay que usarlos con await).
// · El primer renglón que termina en "?" pasa a ser el título; el resto, el cuerpo.
// · El botón dice lo que hace ("Eliminar", "Aprobar"…) tomando el verbo de la pregunta,
//   y es rojo cuando la acción borra o anula algo; naranja para lo demás.
// · Enter confirma, Escape cancela, el foco queda adentro del aviso.
(function avisosNova() {
  const PELIGRO = /^(eliminar|borrar|anular|quitar|sacar|vaciar|desactivar|dar de baja|desvincular|pisar)/i;
  const ICONO = {
    peligro: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
    pregunta: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5V14"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><circle cx="12" cy="7.6" r=".6" fill="currentColor"/>',
  };

  function partir(msg) {
    const txt = String(msg == null ? '' : msg).trim();
    const lineas = txt.split('\n');
    const primera = lineas[0].trim();
    // Pregunta corta arriba de todo = título.
    const m = primera.match(/^(.{3,140}?\?)\s*(.*)$/);
    if (m) {
      const resto = [m[2], ...lineas.slice(1)].join('\n').trim();
      return { titulo: m[1], cuerpo: resto };
    }
    return { titulo: '', cuerpo: txt };
  }

  function verbo(titulo) {
    const m = String(titulo || '').match(/^¿\s*((?:dar de baja)|[A-Za-zÁÉÍÓÚáéíóúñÑ]+(?:ar|er|ir|arla|arlo|arlas|arlos))\b/i);
    if (!m) return '';
    let v = m[1].replace(/(la|lo|las|los)$/i, (x) => (/(ar|er|ir)$/i.test(m[1].slice(0, -x.length)) ? '' : x));
    return v.charAt(0).toUpperCase() + v.slice(1).toLowerCase();
  }

  function abrir({ tipo, titulo, cuerpo, ok, cancelar, peligro, campo, valor }) {
    return new Promise((resolve) => {
      const previo = document.activeElement;
      const ov = document.createElement('div');
      ov.className = 'nova-aviso-fondo';
      const icono = peligro ? 'peligro' : (tipo === 'aviso' ? 'info' : 'pregunta');
      ov.innerHTML = `
        <div class="nova-aviso" role="${tipo === 'aviso' ? 'alertdialog' : 'dialog'}" aria-modal="true" aria-labelledby="nova-aviso-t">
          <div class="nova-aviso-cab">
            <span class="nova-aviso-ico ${peligro ? 'rojo' : 'naranja'}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONO[icono]}</svg></span>
            <h3 id="nova-aviso-t"></h3>
          </div>
          <div class="nova-aviso-cuerpo"></div>
          ${campo ? '<input class="nova-aviso-campo" type="text" autocomplete="off">' : ''}
          <div class="nova-aviso-pie">
            ${cancelar ? '<button type="button" class="btn btn-outline nova-aviso-no"></button>' : ''}
            <button type="button" class="btn ${peligro ? 'btn-danger' : 'btn-coral'} nova-aviso-si"></button>
          </div>
        </div>`;
      const caja = ov.querySelector('.nova-aviso');
      const h = ov.querySelector('h3');
      const c = ov.querySelector('.nova-aviso-cuerpo');
      h.textContent = titulo || (tipo === 'aviso' ? 'Aviso' : 'Confirmar');
      c.textContent = cuerpo || '';
      if (!cuerpo) c.remove();
      const si = ov.querySelector('.nova-aviso-si');
      const no = ov.querySelector('.nova-aviso-no');
      const inp = ov.querySelector('.nova-aviso-campo');
      si.textContent = ok;
      if (no) no.textContent = cancelar;
      if (inp) inp.value = valor == null ? '' : String(valor);

      const cerrar = (res) => {
        document.removeEventListener('keydown', teclas, true);
        ov.classList.add('saliendo');
        setTimeout(() => ov.remove(), 120);
        document.documentElement.classList.remove('nova-aviso-abierto');
        if (previo && previo.focus) { try { previo.focus({ preventScroll: true }); } catch {} }
        resolve(res);
      };
      const aceptar = () => cerrar(tipo === 'pedir' ? inp.value : (tipo === 'confirmar' ? true : undefined));
      const negar = () => cerrar(tipo === 'pedir' ? null : (tipo === 'confirmar' ? false : undefined));
      function teclas(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); negar(); }
        else if (e.key === 'Enter' && !e.shiftKey && (e.target === inp || !caja.contains(e.target) || e.target === si || e.target === caja)) { e.preventDefault(); e.stopPropagation(); aceptar(); }
        else if (e.key === 'Tab') {
          const f = [...caja.querySelectorAll('button, input')];
          const i = f.indexOf(document.activeElement);
          e.preventDefault();
          f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
        }
      }
      si.addEventListener('click', aceptar);
      if (no) no.addEventListener('click', negar);
      ov.addEventListener('mousedown', (e) => { if (e.target === ov) ov.dataset.afuera = '1'; });
      ov.addEventListener('click', (e) => { if (e.target === ov && ov.dataset.afuera) negar(); delete ov.dataset.afuera; });
      document.addEventListener('keydown', teclas, true);
      document.body.appendChild(ov);
      document.documentElement.classList.add('nova-aviso-abierto');
      requestAnimationFrame(() => {
        if (inp) { inp.focus(); inp.select(); }
        else if (peligro && no) no.focus();   // en lo que borra, el foco arranca en Cancelar
        else si.focus();
      });
    });
  }

  function confirmar(msg, op = {}) {
    const { titulo, cuerpo } = partir(msg);
    const t = op.titulo || titulo;
    const v = op.ok || verbo(t) || 'Aceptar';
    const peligro = op.peligro != null ? op.peligro : PELIGRO.test(v);
    return abrir({ tipo: 'confirmar', titulo: t, cuerpo: op.titulo ? String(msg) : cuerpo, ok: v, cancelar: op.cancelar || 'Cancelar', peligro });
  }
  function aviso(msg, op = {}) {
    const { titulo, cuerpo } = partir(msg);
    return abrir({ tipo: 'aviso', titulo: op.titulo || titulo, cuerpo: op.titulo ? String(msg) : cuerpo, ok: op.ok || 'Entendido', cancelar: '', peligro: !!op.peligro });
  }
  function pedir(msg, valor, op = {}) {
    const { titulo, cuerpo } = partir(msg);
    return abrir({ tipo: 'pedir', titulo: op.titulo || titulo || String(msg), cuerpo: titulo ? cuerpo : '', ok: op.ok || 'Aceptar', cancelar: 'Cancelar', peligro: !!op.peligro, campo: true, valor });
  }
  Object.assign(window.NovaUtils, { confirmar, aviso, pedir });
})();

// ── Menú en el celular (14/12/2026) ──────────────────────────────────────────
// En pantallas chicas la columna de íconos sin nombre se reemplaza por una barra arriba
// con el logo y un botón que abre el menú completo (con nombres) de costado. El menú es
// el mismo .sidebar de siempre: en celular main.css lo convierte en panel deslizable.
// En la compu no cambia nada.
(function menuCelular() {
  const layout = document.querySelector('.app-layout');
  const sidebar = layout && layout.querySelector('.sidebar');
  const contenido = layout && layout.querySelector('.page-content');
  if (!sidebar || !contenido) return;
  // El Asistente ya tiene su propia cabecera de teléfono con botón de menú.
  if (document.body.classList.contains('pagina-asistente')) return;
  const barra = document.createElement('div');
  barra.className = 'mobile-bar';
  barra.innerHTML = `
    <a class="mobile-bar-logo" href="/index.html" aria-label="Nova Express, inicio"><svg viewBox="0 0 4200 1784" role="img" aria-label="Nova Express"><use href="/assets/logos/nova-sobre-azul.svg?v=20261214h#logo"/></svg></a>
    <button type="button" class="mobile-bar-btn" aria-label="Abrir menú" aria-expanded="false" aria-controls="nova-menu">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
      <span class="mobile-bar-dot" hidden></span>
    </button>`;
  contenido.prepend(barra);
  const fondo = document.createElement('div');
  fondo.className = 'mobile-menu-fondo';
  layout.appendChild(fondo);
  sidebar.id = sidebar.id || 'nova-menu';
  const cerrarBtn = document.createElement('button');
  cerrarBtn.type = 'button'; cerrarBtn.className = 'mobile-menu-cerrar'; cerrarBtn.setAttribute('aria-label', 'Cerrar menú');
  cerrarBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  const brand = sidebar.querySelector('.sidebar-brand');
  if (brand) brand.appendChild(cerrarBtn);
  const btn = barra.querySelector('.mobile-bar-btn');
  const poner = (abierto) => {
    layout.classList.toggle('menu-abierto', abierto);
    document.documentElement.classList.toggle('menu-celular-abierto', abierto);
    btn.setAttribute('aria-expanded', abierto ? 'true' : 'false');
    if (abierto) { const act = sidebar.querySelector('.nav-item.active') || sidebar.querySelector('.nav-item'); if (act) act.focus({ preventScroll: true }); act && act.scrollIntoView({ block: 'nearest' }); }
  };
  btn.addEventListener('click', () => poner(true));
  fondo.addEventListener('click', () => poner(false));
  cerrarBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); poner(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && layout.classList.contains('menu-abierto')) poner(false); });
  // Al volver con "atrás" (bfcache) el menú no tiene que quedar abierto.
  window.addEventListener('pageshow', () => poner(false));
  // Punto naranja en el botón cuando algún ítem del menú tiene globito (Salud, Consultas).
  const dot = barra.querySelector('.mobile-bar-dot');
  const revisar = () => { dot.hidden = ![...sidebar.querySelectorAll('.nav-badge')].some((b) => !b.hidden && b.textContent.trim()); };
  new MutationObserver(revisar).observe(sidebar, { subtree: true, childList: true, attributes: true, characterData: true });
  revisar();
})();
