(function () {
  const alertBox = document.getElementById('alert-box');
  let clientes = [];
  let fuelPctActual = { DHL: 39, UPS: 39 };
  // true cuando el usuario pisó a mano el % profit: en ese caso su valor GANA sobre la
  // matriz y no se re-precarga. Se resetea al cambiar cliente / courier / servicio /
  // tipo / país, porque ahí corresponde volver a resolver el profit desde la matriz.
  let profitTocado = false;
  // true cuando alguien tocó la tilde del seguro A MANO: desde ahí la decisión es de la
  // persona y el automático no la pisa. Mismo criterio que profitTocado.
  let seguroTocado = false;
  // Precarga del módulo Guías que se está confirmando (null = alta o edición normal).
  // Lleva guia_id, destinatario, contenido y renglones de la proforma al alta del envío.
  let precargaActual = null;
  // Otros conceptos de la cotización usada, a cargar como cargos del envío al guardarlo (28/10).
  // Gastos externos del envío (16/11/2026, Felipe): Vía Cargo, flete interno, etc. Se cargan
  // en la lista #gastos-lista (a mano, o solos al usar una cotización que los traía) y al
  // guardar el envío quedan como cargos al costo, con su nombre. Antes solo llegaban desde
  // la cotización y no se veían en pantalla.
  function agregarGastoExterno(datos) {
    const lista = document.getElementById('gastos-lista');
    if (!lista) return null;
    const row = document.createElement('div');
    row.className = 'env-gasto-row';
    row.innerHTML = '<input type="text" class="g-concepto" maxlength="80" placeholder="Concepto (ej: Vía Cargo)">'
      + '<input type="number" class="g-monto" min="0" step="0.01" placeholder="USD">'
      + '<button type="button" class="g-quitar" title="Quitar">✕</button>'
      // ¿Se le cobra al cliente? Sin opción por defecto: hay que elegir (16/11, Felipe).
      + '<select class="g-cobra" title="Sí, aparte: se suma a lo que paga el cliente. No, solo costo: lo absorbe Nova (o ya está en el precio) y baja el profit.">'
      + '<option value="">¿Se le cobra al cliente?</option><option value="si">Sí, se cobra aparte</option><option value="no">No, solo es costo</option></select>';
    row.querySelector('.g-quitar').addEventListener('click', () => { row.remove(); actualizarResumen(); });
    if (datos) { row.querySelector('.g-concepto').value = datos.concepto || ''; row.querySelector('.g-monto').value = datos.monto || ''; row.querySelector('.g-cobra').value = datos.cobra || ''; }
    lista.appendChild(row);
    if (!datos) row.querySelector('.g-concepto').focus();
    return row;
  }
  // Lo escrito en la lista. Los renglones vacíos se ignoran; `incompleto` avisa si alguno
  // tiene importe sin nombre o nombre sin importe (no se guarda a medias: es plata).
  function gastosExternos() {
    const gastos = []; let incompleto = null;
    document.querySelectorAll('#gastos-lista .env-gasto-row').forEach((r) => {
      const concepto = r.querySelector('.g-concepto').value.trim();
      const monto = Math.round((parseFloat(r.querySelector('.g-monto').value) || 0) * 100) / 100;
      const cobra = r.querySelector('.g-cobra').value;
      if (!concepto && !(monto > 0)) return;
      if (!concepto || !(monto > 0) || !cobra) { if (!incompleto) incompleto = r; return; }
      gastos.push({ concepto, monto, solo_costo: cobra === 'no' });
    });
    return { gastos, incompleto };
  }
  function limpiarGastosExternos() { const l = document.getElementById('gastos-lista'); if (l) l.innerHTML = ''; }
  // Al editar un envío ya cargado los gastos se manejan desde Salidas (ahí se ven los que
  // ya tiene y cuáles se cobraron): acá se oculta el alta para no duplicarlos.
  function modoGastosExternos(editando) {
    const btn = document.getElementById('btn-gasto-externo'); if (!btn) return;
    btn.classList.toggle('hidden', !!editando);
    document.getElementById('gastos-ayuda').classList.toggle('hidden', !!editando);
    document.getElementById('gastos-edicion').classList.toggle('hidden', !editando);
    if (editando) limpiarGastosExternos();
  }

  async function init() {
    // hoyLocal(): toISOString() es UTC y adelantaba la fecha un día después de las 21:00.
    document.getElementById('fecha').value = NovaUtils.hoyLocal();
    rellenarSelectPaises();
    updatePaisLabel();
    // Si falla la carga de clientes o del fuel, la pantalla igual queda andando (pestañas y
    // botones enganchados) y dice qué pasó. Antes quedaba muerta sin ningún aviso (29/09).
    try { await loadClientes(); } catch (e) { NovaUtils.showAlert(alertBox, 'No se pudieron cargar los clientes: ' + e.message, 'error'); }
    try { await loadFuelConfig(); } catch (e) { NovaUtils.showAlert(alertBox, 'No se pudo cargar el fuel: ' + e.message, 'error'); }
    bindTabs();
    bindForm();
    bindFilters();
    bindImport();
    bindPesoCalc();
    bindNuevoCliente();
    bindClienteProfit();
    bindCotizador();
    // El panel arranca con el mensaje de "elegi un cliente"; el boton lo recarga a mano
    // (una cotizacion recien guardada en otra pestaña aparece sin recargar la pagina).
    pintarCotizacionesDelCliente();
    await loadPrecargas();
    const qGuia = new URLSearchParams(location.search).get('guia');
    if (qGuia) {
      const g = precargas.find((x) => String(x.id) === String(qGuia));
      if (g) cargarPrecarga(g);
      else NovaUtils.showAlert(alertBox, 'Esa guía ya no está para confirmar (ya se confirmó o se anuló).', 'error');
    }
    document.getElementById('ctzr-refrescar')
      .addEventListener('click', pintarCotizacionesDelCliente);
    document.getElementById('btn-cancelar-edit').addEventListener('click', resetForm);
    document.getElementById('cantidad_bultos').addEventListener('change', renderBultos);
    bindResumen();
  }

  // ── Resumen lateral (rediseño en pasos, 12/09/2026) ─────────────────────────
  // Espeja lo cargado en la tarjeta de la derecha. Solo lectura: no decide nada.
  function textoOpcion(sel) {
    const el = document.getElementById(sel);
    if (!el) return '';
    const o = el.options && el.options[el.selectedIndex];
    return o ? o.textContent.trim() : (el.value || '');
  }
  function actualizarResumen() {
    const dl = document.getElementById('env-resumen');
    if (!dl) return;
    const set = (k, v) => { const dd = dl.querySelector(`[data-r="${k}"]`); if (dd) dd.textContent = v || '—'; };
    const clienteId = document.getElementById('cliente_id').value;
    set('cliente', clienteId ? textoOpcion('cliente_id') : '');
    const courier = document.getElementById('courier').value;
    const ups = document.getElementById('cot-ups-wrap').style.display !== 'none' ? textoOpcion('cot-ups-variante') : '';
    set('courier', courier === 'UPS' ? `UPS ${ups}` : courier);
    set('guia', document.getElementById('numero_guia').value.trim());
    const pais = document.getElementById('pais_destino').value;
    const zona = document.getElementById('zona').value;
    set('destino', pais ? `${pais}${zona ? ' · zona ' + zona : ''}` : '');
    const n = parseInt(document.getElementById('cantidad_bultos').value, 10) || 1;
    const fact = document.getElementById('peso-preview').dataset.facturable;
    set('bultos', `${n}${fact ? ' · ' + fact + ' kg facturables' : ''}`);
    const fob = parseFloat(document.getElementById('fob').value) || 0;
    set('fobr', `${fmt(fob)}${document.getElementById('asegurado').checked ? ' · asegurado' : ''}`);
    const total = parseFloat(document.getElementById('total_cobrado').value);
    set('fob', Number.isFinite(total) && total > 0 ? fmt(total) : '');
    const gx = gastosExternos().gastos;
    const sumaCob = gx.filter((g) => !g.solo_costo).reduce((s, g) => s + g.monto, 0);
    const sumaAbs = gx.filter((g) => g.solo_costo).reduce((s, g) => s + g.monto, 0);
    const sumaG = sumaCob + sumaAbs;
    set('gastos', [sumaCob > 0 ? `+ ${fmt(sumaCob)}` : '', sumaAbs > 0 ? `${fmt(sumaAbs)} sin cobrar` : ''].filter(Boolean).join(' · '));
    dl.querySelectorAll('[data-r="gastos"], [data-r-dt="gastos"]').forEach((el) => el.classList.toggle('hidden', !(sumaG > 0)));
  }
  function bindResumen() {
    const form = document.getElementById('form-envio');
    if (!form) return;
    form.addEventListener('input', actualizarResumen);
    const btnGasto = document.getElementById('btn-gasto-externo');
    if (btnGasto) btnGasto.addEventListener('click', () => { agregarGastoExterno(); actualizarResumen(); });
    form.addEventListener('change', actualizarResumen);
    // El peso facturable llega por API después del input: se refresca cuando cambia el preview.
    const preview = document.getElementById('peso-preview');
    if (preview && window.MutationObserver) {
      new MutationObserver(actualizarResumen).observe(preview, { childList: true, characterData: true, subtree: true, attributes: true });
    }
    // "+ Agregar bulto": suma uno a la cantidad y dispara el mismo change de siempre.
    const btnMas = document.getElementById('btn-agregar-bulto');
    if (btnMas) {
      btnMas.addEventListener('click', () => {
        const inp = document.getElementById('cantidad_bultos');
        inp.value = (parseInt(inp.value, 10) || 1) + 1;
        inp.dispatchEvent(new Event('change'));
        actualizarResumen();
      });
    }
    actualizarResumen();
  }

  // ── Precargas del módulo Guías ─────────────────────────────────────────────
  let precargas = [];
  async function loadPrecargas() {
    const panel = document.getElementById('precargas-panel');
    try {
      precargas = await NovaAPI.guias.pendientes();
    } catch {
      precargas = [];
    }
    panel.classList.toggle('hidden', precargas.length === 0);
    document.getElementById('precargas-count').textContent = precargas.length ? String(precargas.length) : '';
    const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    document.getElementById('precargas-lista').innerHTML = precargas.map((g) => `
      <div class="precargas-row${precargaActual && precargaActual.id === g.id ? ' activa' : ''}" data-guia="${g.id}">
        <span>${esc(NovaUtils.formatDate(g.fecha))}</span>
        <span class="guia">${esc(g.numero_guia || '—')}${g.entorno === 'test' ? '<span class="precargas-test">prueba</span>' : ''}</span>
        <span><b>${esc(g.cliente_nombre)}</b>${g.remitente_nombre ? ` (rem. ${esc(g.remitente_nombre)})` : ''} → ${esc(g.destinatario_nombre || '')}, ${esc([g.destinatario_ciudad, g.destinatario_pais].filter(Boolean).join(', '))}
          · ${g.bultos.length} bulto(s) · ${esc(g.peso_real)} kg · FOB ${esc(g.fob)}${g.ddp ? ' · DDP' : ''}</span>
        <span class="docs">
          <a href="${NovaAPI.guias.etiquetaUrl(g.id, 'a4')}" target="_blank" rel="noopener">Etiqueta</a>
          <a href="${NovaAPI.guias.proformaUrl(g.id)}" target="_blank" rel="noopener">Proforma</a>
        </span>
        <button type="button" class="btn btn-primary btn-sm" data-cargar="${g.id}">Cargar</button>
      </div>`).join('');
    document.querySelectorAll('[data-cargar]').forEach((b) => {
      b.addEventListener('click', () => {
        const g = precargas.find((x) => String(x.id) === b.dataset.cargar);
        if (g) cargarPrecarga(g);
      });
    });
  }

  // Llena el formulario con la precarga. Es el mismo alta de siempre: administración
  // cotiza, pone el precio, corrige lo que haga falta y guarda.
  function cargarPrecarga(g) {
    resetForm();
    precargaActual = g;
    const e = g.envio;
    document.querySelector('.tab[data-tab="nuevo"]').click();
    document.getElementById('guia-id').value = g.id;
    document.getElementById('form-title').textContent = `Confirmar guía ${g.numero_guia || '#' + g.id} → Salidas`;
    document.getElementById('btn-cancelar-edit').classList.remove('hidden');
    document.getElementById('cliente_id').value = e.cliente_id;
    pintarCotizacionesDelCliente();
    document.getElementById('fecha').value = e.fecha;
    document.getElementById('courier').value = 'UPS';
    document.getElementById('cot-ups-wrap').style.display = '';
    document.getElementById('cot-ups-variante').value = e.servicio_ups || 'UPS_SAV';
    document.getElementById('tipo_envio').value = 'exportacion';
    updatePaisLabel();
    document.getElementById('tipo_paquete').value = 'm';
    aplicarReglaDocumentos();
    document.getElementById('numero_guia').value = e.numero_guia || '';
    document.getElementById('pais_destino').value = e.pais_destino || '';
    if (document.getElementById('pais_destino').value !== (e.pais_destino || '')) {
      NovaUtils.showAlert(alertBox, `El país "${e.pais_destino}" no está en la lista del cotizador: elegilo a mano.`, 'error');
    }
    document.getElementById('cantidad_bultos').value = e.cantidad_bultos || 1;
    document.getElementById('peso_real').value = e.peso_real || '';
    document.getElementById('largo').value = e.largo || '';
    document.getElementById('ancho').value = e.ancho || '';
    document.getElementById('alto').value = e.alto || '';
    document.getElementById('fob').value = e.fob || 0;
    document.getElementById('ddp').checked = Boolean(e.ddp);
    // Seguro (20/11/2026, Felipe): si la guía se emitió asegurada, el envío nace con la
    // tilde "Asegurado" puesta (antes había que ponerla a mano en Salidas). Manda lo que
    // se hizo en la guía, así que queda como tocada: editar el FOB no la cambia sola.
    document.getElementById('asegurado').checked = Boolean(g.asegurada);
    seguroTocado = true;
    document.getElementById('observaciones').value = e.observaciones || '';
    renderBultos();
    if (e.bultos?.length) {
      for (const b of e.bultos) {
        const set = (field, val) => {
          const el = document.querySelector(`[data-bulto="${b.numero_bulto}"][data-field="${field}"]`);
          if (el) el.value = val || '';
        };
        set('largo', b.largo);
        set('ancho', b.ancho);
        set('alto', b.alto);
        set('peso_real', b.peso_real);
      }
    }
    aplicarBloqueoMultibulto();
    updatePesosYCotizacion();
    loadPrecargas();
    actualizarResumen();
    document.getElementById('form-title').scrollIntoView({ block: 'start' });
  }

  function rellenarSelectPaises() {
    const sel = document.getElementById('pais_destino');
    const paises = [...new Set([
      ...Object.keys(ZONAS_DHL),
      ...Object.keys(ZONAS_UPS),
      ...Object.keys(ZONAS_UPS_I),
    ])].sort();
    sel.innerHTML = '<option value="">Elegí el país</option>';
    for (const p of paises) {
      const opt = document.createElement('option');
      opt.value = p;
      opt.textContent = p;
      sel.appendChild(opt);
    }
  }

  // Los envíos siempre salen de o llegan a Argentina: en importación el país
  // seleccionado es el de origen; en exportación, el de destino. Solo cambia el label.
  function updatePaisLabel() {
    const impo = document.getElementById('tipo_envio').value === 'importacion';
    document.getElementById('lbl_pais_destino').textContent = impo ? 'País origen *' : 'País destino *';
  }

  function autocompletarZona() {
    const pais = document.getElementById('pais_destino').value;
    if (!pais) { document.getElementById('zona').value = ''; return; }
    const courier = document.getElementById('courier').value;
    const tipo = document.getElementById('tipo_envio').value === 'exportacion' ? 'export' : 'import';
    const zona = resolverZona(pais, courier, tipo);
    document.getElementById('zona').value = zona !== null ? zona : '';
  }

  // Carga los % fuel actuales desde el backend
  async function loadFuelConfig() {
    try {
      const configs = await NovaAPI.configuracion.fuel();
      for (const c of configs) {
        fuelPctActual[c.courier] = c.fuel_pct;
      }
    } catch (err) {
      console.warn('[envios] No se pudo cargar fuel config, usando defaults:', err.message);
    }
    setFuelPctDefault();
  }

  // Completa el % segun la FUENTE elegida en el desplegable. Desde el 07/08/2026 hay tres
  // fuels —Nova, DHL y UPS— y el predeterminado es Nova, que es el que le cobramos al
  // cliente; los otros dos son lo que nos cobran a nosotros.
  //
  // El campo del % queda de solo lectura salvo en "A mano": si se pudiera editar con
  // "Fuel Nova" elegido, la etiqueta diria una cosa y el numero seria otro.
  function setFuelPctDefault() {
    const sel = document.getElementById('fuel_origen');
    const input = document.getElementById('fuel_pct');
    if (!sel || !input) return;
    const fuente = sel.value;
    if (fuente === 'manual') {
      input.readOnly = false;
      input.focus();
    } else {
      input.readOnly = true;
      const mapa = { nova: 'NOVA', dhl: 'DHL', ups: 'UPS' };
      input.value = fuelPctActual[mapa[fuente]] ?? '';
    }
    avisarFuelDelCliente();
  }

  // Cliente con fuel propio (04/12/2026): la VENTA se calcula sola con su fuel, elija lo
  // que elija este desplegable, que desde hoy define solo nuestro COSTO (el courier nos
  // cobra el combustible igual). Antes era al reves: mandaba el desplegable, el fuel del
  // cliente habia que ponerlo a mano y, si se ponia, el costo del envio quedaba sin fuel.
  function avisarFuelDelCliente() {
    const aviso = document.getElementById('fuel-aviso-cliente');
    if (!aviso) return;
    const id = parseInt(document.getElementById('cliente_id').value, 10);
    const cli = clientes.find((c) => c.id === id);
    const propio = cli && cli.fuel_pct_propio;
    if (propio === null || propio === undefined || propio === '') {
      aviso.classList.add('hidden');
      aviso.textContent = '';
      return;
    }
    aviso.classList.remove('hidden');
    aviso.textContent = `Este cliente tiene fuel propio de ${propio} %: la venta se calcula sola con ese fuel. `
      + 'El de arriba se usa solo para nuestro costo.';
  }

  // Fuel % vigente en el form: es el que quedo en el input, sea el de la fuente o el
  // escrito a mano.
  function getFuelPctForm() {
    const v = parseFloat(document.getElementById('fuel_pct').value);
    return (!isNaN(v) && v >= 0) ? v : 0;
  }

  function getFuelOrigenForm() {
    const sel = document.getElementById('fuel_origen');
    return sel ? sel.value : 'nova';
  }

  async function loadClientes() {
    clientes = await NovaAPI.clientes.listar();
    const selects = [document.getElementById('cliente_id'), document.getElementById('filtro-cliente')];
    for (const sel of selects) {
      const isFilter = sel.id === 'filtro-cliente';
      sel.innerHTML = isFilter ? '<option value="">Todos</option>' : '';
      for (const c of clientes) {
        const opt = document.createElement('option');
        opt.value = c.id;
        opt.textContent = c.nombre_nova || c.nombre;
        sel.appendChild(opt);
      }
    }
    // ?cliente=ID (17/09): "Cargar envío" desde el perfil del cliente llega con él elegido.
    const pre = new URLSearchParams(location.search).get('cliente');
    const selCli = document.getElementById('cliente_id');
    if (pre && selCli && selCli.querySelector(`option[value="${pre}"]`)) {
      selCli.value = pre;
      selCli.dispatchEvent(new Event('change'));
    }
  }

  function bindTabs() {
    document.querySelectorAll('.tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        const name = tab.dataset.tab;
        document.getElementById('panel-nuevo').classList.toggle('hidden', name !== 'nuevo');
        document.getElementById('panel-listado').classList.toggle('hidden', name !== 'listado');
        document.getElementById('panel-importar').classList.toggle('hidden', name !== 'importar');
        if (name === 'listado') loadListado();
      });
    });
  }

  function esMultibulto() {
    return (parseInt(document.getElementById('cantidad_bultos').value, 10) || 1) >= 2;
  }

  // Habilita/atenúa un campo del form superior (readonly + estilo gris).
  function setCampoBloqueado(el, bloqueado) {
    if (!el) return;
    el.readOnly = bloqueado;
    el.classList.toggle('campo-bloqueado', bloqueado);
  }

  // En multi-bulto, el PESO BALANZA de arriba = suma de los pesos de cada bulto.
  // Suma directa de los inputs de peso (independiente de si el bulto tiene medidas),
  // recalculada en vivo. No toca el peso facturable (ese sale del motor).
  function recalcPesoBalanza() {
    if (!esMultibulto()) return;
    let suma = 0;
    document
      .querySelectorAll('#bultos-container [data-field="peso_real"]')
      .forEach((inp) => { suma += parseFloat(inp.value) || 0; });
    document.getElementById('peso_real').value = Math.round(suma * 1000) / 1000;
  }

  // Bloquea (multi-bulto) o libera (1 bulto) los campos superiores:
  // las medidas salen de los bultos y el peso balanza es la suma de sus pesos.
  function aplicarBloqueoMultibulto() {
    const multi = esMultibulto();
    ['peso_real', 'largo', 'ancho', 'alto'].forEach((id) => {
      setCampoBloqueado(document.getElementById(id), multi);
    });
    if (multi) recalcPesoBalanza();
  }

  function renderBultos() {
    const n = parseInt(document.getElementById('cantidad_bultos').value, 10) || 1;
    const section = document.getElementById('bultos-extra');
    const container = document.getElementById('bultos-container');
    if (n <= 1) {
      section.classList.add('hidden');
      container.innerHTML = '';
      aplicarBloqueoMultibulto();
      updatePesos();
      return;
    }
    section.classList.remove('hidden');
    container.innerHTML = '';
    for (let i = 1; i <= n; i++) {
      const row = document.createElement('div');
      row.className = 'bulto-row';
      row.innerHTML = `
        <span>Bulto ${i}</span>
        <input type="number" data-bulto="${i}" data-field="largo" placeholder="Largo" step="0.1" min="0">
        <input type="number" data-bulto="${i}" data-field="ancho" placeholder="Ancho" step="0.1" min="0">
        <input type="number" data-bulto="${i}" data-field="alto" placeholder="Alto" step="0.1" min="0">
        <input type="number" data-bulto="${i}" data-field="peso_real" placeholder="Peso (kg) *" step="0.001" min="0">
      `;
      container.appendChild(row);
    }
    container.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('input', debounce(updatePesosYCotizacion, 300));
    });
    // El peso balanza de arriba se suma al vuelo (sin esperar al debounce).
    container.querySelectorAll('[data-field="peso_real"]').forEach((inp) => {
      inp.addEventListener('input', recalcPesoBalanza);
    });
    aplicarBloqueoMultibulto();
    updatePesosYCotizacion();
  }

  function getBultosFromForm() {
    const n = parseInt(document.getElementById('cantidad_bultos').value, 10) || 1;
    if (n <= 1) return [];
    const bultos = [];
    for (let i = 1; i <= n; i++) {
      const largo = parseFloat(document.querySelector(`[data-bulto="${i}"][data-field="largo"]`)?.value);
      const ancho = parseFloat(document.querySelector(`[data-bulto="${i}"][data-field="ancho"]`)?.value);
      const alto = parseFloat(document.querySelector(`[data-bulto="${i}"][data-field="alto"]`)?.value);
      const pesoReal = parseFloat(
        document.querySelector(`[data-bulto="${i}"][data-field="peso_real"]`)?.value
      ) || null;
      // ⚠️ Defecto 4 de AUDITORIA-NUMEROS.md: antes solo se agregaba el bulto
      // `if (largo && ancho && alto)`. Un bulto PESADO pero sin medir pasaba la
      // validación (que solo exige peso) y desaparecía CON SU PESO ADENTRO: 20 kg
      // sin medidas facturaban como 0 kg, y el "peso balanza" de la pantalla sí los
      // mostraba, así que el faltante era invisible (USD 64 de menos reproducidos).
      // Un bulto entra si tiene medidas O peso: sin medidas su volumétrico es 0 y
      // factura por peso real, que es lo correcto.
      if ((largo && ancho && alto) || pesoReal) {
        bultos.push({
          numero_bulto: i,
          largo: largo || null,
          ancho: ancho || null,
          alto: alto || null,
          peso_real: pesoReal,
        });
      }
    }
    return bultos;
  }

  // Bultos canónicos para cálculo: MISMA fuente que usa el peso facturable
  // (calcularPesos en el backend). Multi-bulto -> los N bultos reales;
  // bulto único -> el bulto armado con los campos sueltos del form.
  function getBultosParaCalculo() {
    const reales = getBultosFromForm();
    if (reales.length > 0) {
      return reales.map(b => ({
        pesoReal: b.peso_real || 0,
        largo: b.largo,
        ancho: b.ancho,
        alto: b.alto,
      }));
    }
    return [{
      pesoReal: parseFloat(document.getElementById('peso_real').value) || 0,
      largo: parseFloat(document.getElementById('largo').value) || 0,
      ancho: parseFloat(document.getElementById('ancho').value) || 0,
      alto: parseFloat(document.getElementById('alto').value) || 0,
    }];
  }

  function bindPesoCalc() {
    ['peso_real', 'largo', 'ancho', 'alto', 'cantidad_bultos'].forEach((id) => {
      document.getElementById(id).addEventListener('input', debounce(updatePesosYCotizacion, 300));
    });
  }

  // ── Cotizador integrado ──────────────────────────────────────────
  function bindCotizador() {
    // Autocompletar zona al cambiar país, courier o tipo (síncrono, antes de re-precargar)
    ['pais_destino', 'courier', 'tipo_envio'].forEach((id) => {
      document.getElementById(id).addEventListener('change', autocompletarZona);
    });

    // El label del país (destino/origen) sigue al tipo de envío.
    document.getElementById('tipo_envio').addEventListener('change', updatePaisLabel);

    // El panel de cotizaciones del cliente sigue al país (10/09): con país elegido,
    // solo las cotizaciones a ese país.
    document.getElementById('pais_destino').addEventListener('change', debounce(pintarCotizacionesDelCliente, 250));

    // Cambiar país, courier o tipo cambia el contexto de la matriz: reset + re-precarga.
    const resetRecotizar = debounce(() => { profitTocado = false; precargarYCotizar(); }, 400);
    ['pais_destino', 'courier', 'tipo_envio', 'fecha'].forEach((id) => {
      document.getElementById(id).addEventListener('change', resetRecotizar);
      document.getElementById(id).addEventListener('input', resetRecotizar);
    });

    // El FOB no afecta el profit de la matriz: solo recotiza.
    document.getElementById('fob').addEventListener('change', debounce(updateCotizacion, 400));
    document.getElementById('fob').addEventListener('input', debounce(updateCotizacion, 400));

    // ── El seguro se tilda solo (pedido de Felipe, 26/08) ─────────────────────────
    // Un envío declarado en USD 100 o más casi siempre viaja asegurado, y el olvido de
    // la tilde es plata que se queda sin cobrar. Regla: al cargar un FOB que llega a
    // 100, la tilde se prende sola; abajo de 100 se apaga sola. El corte es 100 y no
    // "más de 100" porque el motor cobra el seguro DESDE 100 exacto (calcSeguroUPS).
    //
    // Los pocos envíos caros que van sin seguro los destilda administración a mano — y
    // desde ese momento la decisión es de la persona: el automático no vuelve a tocar
    // la tilde (seguroTocado), ni siquiera si siguen editando el FOB.
    document.getElementById('asegurado').addEventListener('click', () => { seguroTocado = true; });
    document.getElementById('fob').addEventListener('input', () => {
      if (seguroTocado) return;
      // En un documento DHL "Asegurado" es la protección de documentos, no sigue al FOB.
      if (esDocumentoDHL()) return;
      const fob = parseFloat(document.getElementById('fob').value) || 0;
      document.getElementById('asegurado').checked = fob >= 100;
    });

    // Mostrar selector de variante UPS solo cuando courier = UPS y precargar el fuel del courier
    document.getElementById('courier').addEventListener('change', function () {
      document.getElementById('cot-ups-wrap').style.display = this.value === 'UPS' ? '' : 'none';
      aplicarVisibilidadProteccionDoc(true);
      setFuelPctDefault();
    });

    // La variante UPS es el servicio: reset + re-precarga.
    document.getElementById('cot-ups-variante').addEventListener('change', resetRecotizar);

    // Edición manual del % profit: gana sobre la matriz y borra la etiqueta de origen.
    document.getElementById('cot-profit').addEventListener('input', () => {
      profitTocado = true;
      setProfitOrigen('');
    });
    document.getElementById('cot-profit').addEventListener('input', debounce(updateCotizacion, 400));
    // Descuento especial (02/10/2026): recotiza al cambiarlo.
    document.getElementById('descuento_venta_pct').addEventListener('input', debounce(updateCotizacion, 400));
    document.getElementById('fuel_pct').addEventListener('input', debounce(updateCotizacion, 400));
    document.getElementById('fuel_origen').addEventListener('change', () => {
      setFuelPctDefault();
      updateCotizacion();
    });

    // Recalcular al tildar/destildar DDP (passthrough +24.05)
    document.getElementById('ddp').addEventListener('change', debounce(updateCotizacion, 400));
    document.getElementById('proteccion_doc').addEventListener('change', debounce(updateCotizacion, 400));
    // Entrega residencial (UPS, USD 6): recotiza al tildar.
    document.getElementById('residencial').addEventListener('change', debounce(updateCotizacion, 400));
    document.getElementById('asegurado').addEventListener('change', debounce(updateCotizacion, 400));

    // Recalcular al cambiar la zona de entrega (el recargo lo resuelve el motor).
    // Son DOS cargos distintos de UPS: extendida (42.15 o 0.92/kg) y remota (5.86 por
    // envío a EE.UU.). Antes había un solo casillero y todo pagaba la de extendida.
    document.getElementById('entrega').addEventListener('change', debounce(updateCotizacion, 400));
    // CP destino → tabla de áreas de UPS → marca sola la zona de entrega (se puede corregir).
    document.getElementById('cp_destino').addEventListener('input', debounce(buscarAreaPorCp, 500));
    document.getElementById('pais_destino').addEventListener('change', debounce(buscarAreaPorCp, 500));

    // Aviso de guía mal tipeada. El número lleva un dígito verificador, así que un error
    // de tipeo se detecta al instante y sin consultar al courier. AVISA, no bloquea: si
    // frenara la carga por una sospecha sería peor que el problema.
    const inputGuia = document.getElementById('numero_guia');
    const avisoGuia = document.getElementById('aviso-guia');
    function revisarGuia() {
      if (!inputGuia || !avisoGuia || typeof validarGuia !== 'function') return;
      const courier = document.getElementById('courier').value;
      const v = validarGuia(courier, inputGuia.value);
      if (v.estado === 'sospechosa') {
        avisoGuia.textContent = '⌦ ' + v.motivo;
        avisoGuia.style.display = '';
      } else {
        avisoGuia.style.display = 'none';
      }
    }
    inputGuia?.addEventListener('blur', revisarGuia);
    inputGuia?.addEventListener('input', debounce(revisarGuia, 500));
    document.getElementById('courier').addEventListener('change', revisarGuia);

    // Recalcular al cambiar mercadería/documento: en DHL cambia la tabla de tarifa
    // (documento hasta 2 kg), así que el precio cambia. Sin este listener el operador
    // tildaba documento y el número de arriba seguía siendo el de mercadería.
    document.getElementById('tipo_paquete').addEventListener('change', () => {
      aplicarReglaDocumentos();
      aplicarVisibilidadProteccionDoc(true);
      updateCotizacion();
    });
    aplicarReglaDocumentos();
    aplicarVisibilidadProteccionDoc(true);
  }

  // ── Visibilidad de la Proteccion de Documentos de DHL ───────────────────────
  // El servicio cubre documentos valiosos (pasaportes, visas, certificados), asi que la
  // tilde solo tiene sentido cuando el envio ES un documento y va por DHL. Pedido de
  // Felipe el 04/08: que no aparezca en los demas casos.
  //
  // El parametro `destildar` existe por una razon concreta: cuando el usuario cambia el
  // courier o el tipo de paquete, destildar es la consecuencia correcta de SU accion. Pero
  // al ABRIR un envio guardado no se puede tocar: destildarlo ahi seria cambiarle la plata
  // a un envio sin que nadie lo haya pedido. Por eso, al cargar, un envio que tenga el
  // cargo puesto se muestra igual aunque hoy no califique — asi se ve y se decide, en vez
  // de esconder un cobro activo.
  // Documento por DHL (30/10/2026, pedido de Felipe): un documento no tiene valor que
  // asegurar; lo único asegurable es la Protección de Documentos de DHL (USD 7,50). La
  // oficina tildaba "Asegurado" y el envío salía sin los 7,50 (Kasdorf #742). Ahora en un
  // documento por DHL el tilde "Asegurado" ES la protección: el chip "Protección doc." se
  // esconde y el rótulo de "Asegurado" dice lo que cobra. El backend aplica la misma regla.
  function esDocumentoDHL() {
    const tipoPaq = document.getElementById('tipo_paquete');
    const courier = document.getElementById('courier');
    return !!(tipoPaq && courier && courier.value === 'DHL' && tipoPaq.value === 'd');
  }
  function proteccionDocEfectiva() {
    const chk = document.getElementById('proteccion_doc');
    if (esDocumentoDHL()) return document.getElementById('asegurado').checked;
    return !!(chk && chk.checked);
  }
  function aplicarVisibilidadProteccionDoc(destildar = false) {
    const grupo = document.getElementById('grupo-proteccion-doc');
    const chk = document.getElementById('proteccion_doc');
    const tipoPaq = document.getElementById('tipo_paquete');
    const courier = document.getElementById('courier');
    if (!grupo || !chk || !tipoPaq || !courier) return;

    const esDoc = esDocumentoDHL();
    const aplica = courier.value === 'DHL' && tipoPaq.value === 'd';
    if (!aplica && destildar) chk.checked = false;
    // En un documento DHL el chip propio no se muestra: lo cubre "Asegurado".
    grupo.style.display = (!esDoc && chk.checked) ? '' : 'none';
    // Si el envío guardado tenía la protección, en pantalla se ve como "Asegurado".
    if (esDoc && chk.checked) { document.getElementById('asegurado').checked = true; seguroTocado = true; }
    const hint = document.querySelector('label[for="asegurado"] small');
    if (hint) hint.textContent = esDoc ? 'documento: protección DHL USD 7,50' : 'FOB ≥ 100 se marca solo';
  }

  // ── Regla de negocio: los DOCUMENTOS solo se despachan por DHL ──────────────
  // Definida por Felipe el 28/07/2026. Es una decisión operativa, no técnica: hasta
  // nuevo aviso Nova solo manda documentos por DHL. Al elegir "Documento" se fuerza el
  // courier a DHL y se bloquea UPS, para que nadie cargue un envío con el courier
  // equivocado. Si la regla cambia, se cambia acá y en cotizador.html.
  function aplicarReglaDocumentos() {
    const tipoPaq = document.getElementById('tipo_paquete');
    const courier = document.getElementById('courier');
    if (!tipoPaq || !courier) return;

    const esDoc = tipoPaq.value === 'd';
    for (const opt of courier.options) {
      if (opt.value !== 'DHL') opt.disabled = esDoc;
    }

    let aviso = document.getElementById('aviso-doc-dhl');
    if (!aviso) {
      aviso = document.createElement('div');
      aviso.id = 'aviso-doc-dhl';
      aviso.style.cssText = 'font-size:11px;color:var(--color-muted);margin-top:4px';
      aviso.textContent = 'Los documentos se despachan solo por DHL.';
      tipoPaq.parentNode.appendChild(aviso);
    }
    aviso.style.display = esDoc ? '' : 'none';

    if (esDoc && courier.value !== 'DHL') {
      courier.value = 'DHL';
      // Cambiar el value por código NO dispara 'change'. En vez de duplicar acá lo que
      // hacen los handlers del courier (ocultar la variante UPS, re-precargar el fuel,
      // resolver la zona, resetear el profit y recotizar), se despacha el evento y los
      // corre a todos. Menos código y no se desincroniza si mañana se agrega otro.
      courier.dispatchEvent(new Event('change'));
    }
  }

  async function updatePesosYCotizacion() {
    await updatePesos();
    // Con el peso facturable ya recalculado, re-precargamos el profit desde la matriz
    // (respeta profitTocado) antes de cotizar.
    await precargarProfit();
    await updateCotizacion();
  }

  async function updatePesos() {
    const payload = {
      peso_real: parseFloat(document.getElementById('peso_real').value) || 0,
      largo: parseFloat(document.getElementById('largo').value) || null,
      ancho: parseFloat(document.getElementById('ancho').value) || null,
      alto: parseFloat(document.getElementById('alto').value) || null,
      bultos: getBultosFromForm(),
    };
    try {
      const p = await NovaAPI.envios.calcularPesos(payload);
      document.getElementById('peso-preview').textContent =
        `Peso volumétrico: ${p.pesoVolumetrico} kg | Peso facturable: ${p.pesoFacturable} kg`;
      document.getElementById('peso-preview').dataset.facturable = p.pesoFacturable;
    } catch (err) {
      console.warn('[envios] Error al calcular pesos:', err.message);
      document.getElementById('peso-preview').textContent = 'Peso volumétrico: — | Peso facturable: —';
      document.getElementById('peso-preview').dataset.facturable = '';
    }
  }

  // Consulta /api/ups-areas/buscar con país + CP. Si UPS lo tiene como área extendida o
  // remota, setea el select de zona de entrega y recotiza; si no, lo deja en normal.
  async function buscarAreaPorCp() {
    const cp = document.getElementById('cp_destino').value.trim();
    const pais = document.getElementById('pais_destino').value;
    const hint = document.getElementById('cp_destino_hint');
    if (!cp || !pais) { if (hint) hint.textContent = ''; return; }
    try {
      const r = await NovaAPI.get('/ups-areas/buscar?pais=' + encodeURIComponent(pais) + '&cp=' + encodeURIComponent(cp));
      const sel = document.getElementById('entrega');
      if (r.zona && r.zona !== 'normal') {
        sel.value = r.zona;
        if (hint) hint.textContent = 'UPS: ' + r.etiqueta;
      } else {
        sel.value = 'normal';
        // EE.UU.: la lista de UPS lo marca pero no se cobra (ver ups-areas.service): solo se informa.
        if (hint) hint.textContent = r.informativo ? 'UPS: ' + r.etiqueta : (r.iso ? 'Sin recargo de área' : '');
      }
      updateCotizacion();
    } catch (e) {
      if (hint) hint.textContent = '';
    }
  }

  async function updateCotizacion() {
    const pais = document.getElementById('pais_destino').value.trim();
    const courier = document.getElementById('courier').value;
    const tipo_envio = document.getElementById('tipo_envio').value;
    const fob = parseFloat(document.getElementById('fob').value) || 0;
    const profitPct = parseFloat(document.getElementById('cot-profit').value) || 0;
    const descuentoPct = Math.min(100, Math.max(0, parseFloat(document.getElementById('descuento_venta_pct').value) || 0));
    const pesoFacturable = parseFloat(document.getElementById('peso-preview').dataset.facturable) || 0;

    const zona = parseInt(document.getElementById('zona')?.value, 10) || undefined;
    const panel = document.getElementById('cot-panel');
    const resultado = document.getElementById('cot-resultado');

    // Necesita al menos país (o zona manual) y peso para cotizar
    if ((!pais && !zona) || pesoFacturable <= 0) {
      panel.classList.add('hidden');
      return;
    }

    // Mapear courier del form al servicio del cotizador
    const servicioUPS = document.getElementById('cot-ups-variante')?.value || 'UPS_EXP';
    const servicio = courier === 'DHL' ? 'DHL' : servicioUPS;
    const tipo = tipo_envio === 'exportacion' ? 'export' : 'import';
    const fuelPct = getFuelPctForm();

    try {
      const clienteId = parseInt(document.getElementById('cliente_id').value, 10) || undefined;
      const bultosParaCotizar = getBultosParaCalculo();
      const res = await NovaAPI.liquidaciones.cotizar({
        pais,
        tipo,
        servicio,
        pesoFacturable,
        fob,
        fuelPct,
        fuenteFuel: getFuelOrigenForm(),
        profitPct,
        zona,
        bultos: bultosParaCotizar,
        ddp: document.getElementById('ddp').checked,
        proteccionDoc: proteccionDocEfectiva(),
        residencial: document.getElementById('residencial').checked,
        // El tilde "Asegurado" manda sobre el seguro (09/10): se tilda solo a partir de
        // USD 100 (DHL y UPS por igual) y se puede sacar o poner a mano.
        asegurado: document.getElementById('asegurado').checked,
        entrega: document.getElementById('entrega').value,
        // Tipo de paquete → tarifa de DOCUMENTO de DHL (hasta 2 kg). El formulario ya tenía
        // el selector y lo guardaba en el envío, pero nunca se lo mandaba al cotizador: por
        // eso esta pantalla y el cotizador manual daban números distintos para el mismo
        // documento (hasta 60% en un DHL de 0,5 kg).
        contenido: document.getElementById('tipo_paquete').value === 'd' ? 'documento' : 'paquete',
        cliente_id: clienteId,
        // Si el usuario pisó el profit a mano, el backend usa profitPct; si no, lo resuelve
        // por la matriz del cliente e ignora el número (retrocompatible en ambos sentidos).
        profitManual: profitTocado,
        descuentoPct,
        // La fecha del envío (21/12/2026): las tablas 2027 y el 7 % rigen por fecha. Sin esto
        // un envío de la semana anterior cargado hoy se cotizaba con la tarifa de hoy.
        fecha: (document.getElementById('fecha')?.value || '').slice(0, 10) || undefined,
      });

      // El backend puede haber resuelto el profit por matriz: sincronizamos el input
      // (sin marcar profitTocado) y la etiqueta de origen con lo efectivamente aplicado.
      const profitMostrar = res.profit_aplicado != null ? res.profit_aplicado : profitPct;
      if (res.profit_aplicado != null && !profitTocado) {
        document.getElementById('cot-profit').value = res.profit_aplicado;
        setProfitOrigen(origenLabel(res.profit_origen));
      }

      panel.classList.remove('hidden');
      panel.classList.remove('cot-aplicado');

      // Tarifa DHL +50 kg: la guía se emite contra OTRA cuenta de DHL. Es la primera
      // línea del panel a propósito — el operador tiene que verlo antes que el precio.
      const cartel50 = res.tarifa50
        ? `<div class="aviso-tarifa50">⚑ ${res.avisoTarifa50 || 'Tarifa +50 kg — se despacha por la OTRA cuenta de DHL'}</div>`
        : '';

      resultado.innerHTML = `
        ${cartel50}
        <div class="cot-desglose">
          <div class="cot-fila">
            <span>Servicio</span>
            <span><strong>${res.servicio}</strong> · Zona ${res.zona}</span>
          </div>
          <div class="cot-fila">
            <span>Precio base (con fuel ${res.fuel_costo_aplicado != null ? res.fuel_costo_aplicado : fuelPct}%)</span>
            <span>${fmt(res.precioBase)}</span>
          </div>
          ${res.fuel_origen === 'cliente' && Number(res.fuel_costo_aplicado) !== Number(res.fuel_aplicado) ? `<div class="cot-fila" style="color:#b45309"><span>Venta con el fuel propio del cliente</span><span>${res.fuel_aplicado} %</span></div>` : ''}
          <div class="cot-fila cot-profit-row">
            <span>Profit ${profitMostrar}%</span>
            <span>+ ${fmt(res.profitMonto)}</span>
          </div>
          ${Number(res.descuento_pct) > 0 ? `<div class="cot-fila" style="color:#b45309"><span>Descuento especial ${res.descuento_pct}% sobre el flete</span><span>− ${fmt(res.descuento_monto)}</span></div>` : ''}
          <div class="cot-fila cot-total-row">
            <span>Precio sugerido</span>
            <span>${fmt(res.precioFinal)}</span>
          </div>
          <div class="cot-fila cot-utilidad-row">
            <span>💰 Utilidad empresa</span>
            <span>${fmt(res.utilidad)}</span>
          </div>
        </div>
        <div class="cot-aplicar">
          <label>Precio a cobrar (editable):</label>
          <input type="number" id="cot-precio-editable" step="0.01" value="${res.precioFinal.toFixed(2)}">
          <button type="button" class="btn btn-primary btn-sm" id="btn-aplicar-precio">Usar este precio →</button>
          <span id="cot-estado" class="cot-estado"></span>
        </div>
      `;

      // Re-bind botón aplicar porque innerHTML lo regeneró
      document.getElementById('btn-aplicar-precio').addEventListener('click', () => {
        const precio = parseFloat(document.getElementById('cot-precio-editable').value);
        if (!isNaN(precio) && precio > 0) {
          document.getElementById('total_cobrado').value = precio.toFixed(2);
          actualizarResumen();
          panel.classList.add('cot-aplicado');
          document.getElementById('cot-estado').textContent = '✓ Precio aplicado al envío';
        }
      });

    } catch (err) {
      panel.classList.remove('hidden');
      // 409 venta_a_costo (14/12/2026): cliente por kilo sin precio en esa zona y con % 0.
      // Se muestra el motivo real, no el "no se encontró tarifa" genérico.
      resultado.innerHTML = err && err.status === 409
        ? `<p class="cot-aviso">⚠ ${String(err.message || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`
        : `<p class="cot-aviso">⚠ No se encontró tarifa para "${pais}" en ${courier}. Ingresá el precio manualmente.</p>`;
    }
  }

  function fmt(n) {
    return 'US$ ' + Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  // ────────────────────────────────────────────────────────────────

  function bindForm() {
    document.getElementById('form-envio').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('envio-id').value;

      // Multi-bulto: peso obligatorio por bulto; el peso balanza guardado = suma.
      if (esMultibulto()) {
        const pesos = [...document.querySelectorAll('#bultos-container [data-field="peso_real"]')];
        const faltaPeso = pesos.some((inp) => !(parseFloat(inp.value) > 0));
        if (faltaPeso) {
          NovaUtils.showAlert(alertBox, 'En multi-bulto cada bulto debe tener un peso mayor a 0.', 'error');
          return;
        }
        recalcPesoBalanza();
      }

      const bultos = getBultosFromForm();
      const data = {
        cliente_id: parseInt(document.getElementById('cliente_id').value, 10),
        fecha: document.getElementById('fecha').value,
        courier: document.getElementById('courier').value,
        tipo_envio: document.getElementById('tipo_envio').value,
        tipo_paquete: document.getElementById('tipo_paquete').value,
        numero_guia: document.getElementById('numero_guia').value.trim(),
        pais_destino: document.getElementById('pais_destino').value.trim(),
        zona: document.getElementById('zona').value.trim() || null,
        cantidad_bultos: parseInt(document.getElementById('cantidad_bultos').value, 10) || 1,
        peso_real: parseFloat(document.getElementById('peso_real').value),
        largo: parseFloat(document.getElementById('largo').value) || null,
        ancho: parseFloat(document.getElementById('ancho').value) || null,
        alto: parseFloat(document.getElementById('alto').value) || null,
        fob: parseFloat(document.getElementById('fob').value) || 0,
        fuel_pct: getFuelPctForm(),
        fuel_origen: getFuelOrigenForm(),
        asegurado: document.getElementById('asegurado').checked ? 1 : 0,
        ddp: document.getElementById('ddp').checked ? 1 : 0,
        proteccion_doc: proteccionDocEfectiva() ? 1 : 0,
        residencial: document.getElementById('residencial').checked ? 1 : 0,
        // "Sin numerar" (salida 0): marcable ya en el alta, pedido de administración (14/08).
        num_sal_cero: document.getElementById('sin_numerar').checked ? 1 : 0,
        entrega: document.getElementById('entrega').value,
        cp_destino: document.getElementById('cp_destino').value.trim() || null,
        destinatario_nombre: document.getElementById('destinatario_nombre').value.trim() || null,
        // `remota` se sigue guardando por compatibilidad: hay pantallas y consultas que
        // lo leen, y los envíos viejos solo tienen ese flag.
        remota: document.getElementById('entrega').value !== 'normal' ? 1 : 0,
        total_cobrado: parseFloat(document.getElementById('total_cobrado').value) || 0,
        descuento_venta_pct: parseFloat(document.getElementById('descuento_venta_pct').value) || null,
        observaciones: document.getElementById('observaciones').value.trim() || null,
        bultos: bultos.length ? bultos : undefined,
        servicio_ups: document.getElementById('courier').value === 'UPS'
          ? (document.getElementById('cot-ups-variante').value || null)
          : null,
      };
      // Gastos externos: se leen ANTES de guardar. Un renglón a medias frena el guardado.
      const ge = id ? { gastos: [], incompleto: null } : gastosExternos();
      if (ge.incompleto) {
        NovaUtils.showAlert(alertBox, 'Gastos externos: hay un renglón incompleto. Poné el concepto, el importe y si se le cobra al cliente, o quitalo con la ✕.');
        (!ge.incompleto.querySelector('.g-concepto').value.trim() ? ge.incompleto.querySelector('.g-concepto') : (!(parseFloat(ge.incompleto.querySelector('.g-monto').value) > 0) ? ge.incompleto.querySelector('.g-monto') : ge.incompleto.querySelector('.g-cobra'))).focus();
        return;
      }
      const gastosAlGuardar = ge.gastos;
      // Confirmación de una precarga: el envío nace de la guía emitida y se lleva el
      // destinatario, el contenido y los renglones de la proforma.
      if (precargaActual && !id) {
        const e = precargaActual.envio;
        data.guia_id = precargaActual.id;
        data.destinatario_id = e.destinatario_id;
        data.remitente_id = e.remitente_id || null;
        data.contenido = e.contenido;
        data.proforma_numero = e.proforma_numero;
        data.items = e.items;
      }
      try {
        if (id) {
          await NovaAPI.envios.actualizar(id, data);
          NovaUtils.showAlert(alertBox, 'Envío actualizado correctamente', 'success');
        } else {
          const creado = await NovaAPI.envios.crear(data);
          // Otros conceptos de la cotización usada (28/10): cargos del envío, al costo,
          // con su nombre. Si alguno falla se avisa: el envío ya quedó guardado.
          let avisoOtros = '';
          if (creado && creado.id && gastosAlGuardar.length) {
            for (const o of gastosAlGuardar) {
              try { await NovaAPI.salidas.agregarCargo(creado.id, { tipo: 'otro', label: o.concepto, monto: o.monto, fecha: data.fecha, externo: true, solo_costo: !!o.solo_costo }); }
              catch (e2) { avisoOtros += ` No se pudo cargar "${o.concepto}" (${e2.message}): agregalo desde Salidas.`; }
            }
            if (!avisoOtros) avisoOtros = ` Se ${gastosAlGuardar.length === 1 ? 'cargó el gasto externo' : 'cargaron los ' + gastosAlGuardar.length + ' gastos externos'}.`;
          }
          NovaUtils.showAlert(alertBox, (precargaActual ? 'Guía confirmada: el envío ya está en Salidas' : 'Envío registrado correctamente') + avisoOtros, avisoOtros.includes('No se pudo') ? 'error' : 'success');
        }
        resetForm();
        loadPrecargas();
      } catch (err) {
        NovaUtils.showAlert(alertBox, err.message, 'error');
      }
    });
  }

  function resetForm() {
    precargaActual = null;
    limpiarGastosExternos();
    modoGastosExternos(false);
    document.getElementById('guia-id').value = '';
    document.getElementById('form-envio').reset();
    const dnR = document.getElementById('destinatario_nombre'); if (dnR) { dnR.readOnly = false; dnR.title = ''; }
    updatePaisLabel();
    profitTocado = false;
    seguroTocado = false;
    setProfitOrigen('');
    document.getElementById('envio-id').value = '';
    document.getElementById('form-title').textContent = 'Cargar envío';
    document.getElementById('fecha').value = NovaUtils.hoyLocal();
    document.getElementById('cantidad_bultos').value = 1;
    setFuelPctDefault();
    document.getElementById('bultos-extra').classList.add('hidden');
    document.getElementById('bultos-container').innerHTML = '';
    aplicarBloqueoMultibulto();
    // form.reset() devuelve tipo_paquete a 'm': hay que re-habilitar UPS.
    aplicarReglaDocumentos();
    aplicarVisibilidadProteccionDoc(true);
    document.getElementById('btn-cancelar-edit').classList.add('hidden');
    document.getElementById('cot-panel').classList.add('hidden');
    document.getElementById('cot-resultado').innerHTML = '';
    // El form.reset() vacia el cliente: el panel y el aviso del sugerido lo siguen, si no
    // quedaria en pantalla la cotizacion del cliente anterior sobre un formulario vacio.
    document.getElementById('ctzr-sugerido').classList.add('hidden');
    pintarCotizacionesDelCliente();
    updatePesos();
    actualizarResumen();
  }

  async function editarEnvio(id) {
    const envio = await NovaAPI.envios.obtener(id);
    // Al abrir un envío para editar re-precargamos el profit desde la matriz.
    profitTocado = false;
    document.querySelector('.tab[data-tab="nuevo"]').click();
    document.getElementById('envio-id').value = envio.id;
    document.getElementById('form-title').textContent = 'Editar envío';
    modoGastosExternos(true);
    document.getElementById('btn-cancelar-edit').classList.remove('hidden');
    document.getElementById('cliente_id').value = envio.cliente_id;
    pintarCotizacionesDelCliente();
    document.getElementById('fecha').value = envio.fecha?.slice(0, 10);
    document.getElementById('courier').value = envio.courier;
    document.getElementById('cot-ups-wrap').style.display = envio.courier === 'UPS' ? '' : 'none';
    if (envio.courier === 'UPS' && envio.servicio_ups) {
      document.getElementById('cot-ups-variante').value = envio.servicio_ups;
    }
    document.getElementById('tipo_envio').value = envio.tipo_envio;
    updatePaisLabel();
    document.getElementById('tipo_paquete').value = envio.tipo_paquete || 'm';
    // Un envío guardado como documento tiene que abrir con UPS bloqueado.
    aplicarReglaDocumentos();
    document.getElementById('numero_guia').value = envio.numero_guia;
    document.getElementById('pais_destino').value = envio.pais_destino;
    document.getElementById('zona').value = envio.zona || '';
    document.getElementById('cantidad_bultos').value = envio.cantidad_bultos;
    document.getElementById('peso_real').value = envio.peso_real;
    document.getElementById('largo').value = envio.largo || '';
    document.getElementById('ancho').value = envio.ancho || '';
    document.getElementById('alto').value = envio.alto || '';
    document.getElementById('fob').value = envio.fob;
    // Fuel% guardado del envío; si es viejo (NULL) cae al de config del courier.
    // Al abrir un envio guardado se repone SU fuente y SU porcentaje congelado: recotizar
    // un envio viejo no le puede cambiar el fuel sin que nadie lo pida.
    const selOrigen = document.getElementById('fuel_origen');
    if (selOrigen) selOrigen.value = envio.fuel_origen || 'manual';
    document.getElementById('fuel_pct').readOnly = (selOrigen && selOrigen.value !== 'manual');
    document.getElementById('fuel_pct').value =
      envio.fuel_pct != null ? envio.fuel_pct : (fuelPctActual[envio.courier] ?? '');
    document.getElementById('asegurado').checked = Boolean(envio.asegurado);
    // La tilde guardada es una decisión ya tomada: el automático del FOB no la pisa.
    seguroTocado = true;
    document.getElementById('ddp').checked = Boolean(envio.ddp);
    document.getElementById('proteccion_doc').checked = Boolean(envio.proteccion_doc);
    document.getElementById('residencial').checked = Boolean(envio.residencial);
    document.getElementById('sin_numerar').checked = Boolean(envio.num_sal_cero);
    // Sin destildar: si el envio ya tiene el cargo, se muestra aunque hoy no califique.
    aplicarVisibilidadProteccionDoc(false);
    // Envío viejo: solo tiene el flag `remota`, que equivalía a la tarifa de extendida.
    document.getElementById('entrega').value = envio.entrega || (envio.remota ? 'extendida' : 'normal');
    document.getElementById('cp_destino').value = envio.cp_destino || '';
    // Destinatario: si vino de una guía manda el de la libreta (solo lectura); si no, lo tipeado.
    const dn = document.getElementById('destinatario_nombre');
    dn.value = (envio.destinatario && envio.destinatario.nombre) || envio.destinatario_nombre || '';
    dn.readOnly = !!(envio.destinatario && envio.destinatario.nombre);
    dn.title = dn.readOnly ? 'Viene de la guía emitida: se cambia desde Guías' : '';
    document.getElementById('total_cobrado').value = envio.total_cobrado;
    document.getElementById('descuento_venta_pct').value = envio.descuento_venta_pct || '';
    document.getElementById('observaciones').value = envio.observaciones || '';
    renderBultos();
    if (envio.bultos?.length) {
      for (const b of envio.bultos) {
        const set = (field, val) => {
          const el = document.querySelector(
            `[data-bulto="${b.numero_bulto}"][data-field="${field}"]`
          );
          if (el) el.value = val || '';
        };
        set('largo', b.largo);
        set('ancho', b.ancho);
        set('alto', b.alto);
        set('peso_real', b.peso_real);
      }
    }
    // Tras cargar los pesos de cada bulto, sincronizar el peso balanza y el bloqueo.
    aplicarBloqueoMultibulto();
    updatePesosYCotizacion();
    actualizarResumen();
  }

  function bindFilters() {
    document.getElementById('btn-filtrar').addEventListener('click', loadListado);
  }

  async function loadListado() {
    const params = {};
    const cid = document.getElementById('filtro-cliente').value;
    if (cid) params.cliente_id = cid;
    const desde = document.getElementById('filtro-desde').value;
    if (desde) params.fecha_desde = desde;
    const hasta = document.getElementById('filtro-hasta').value;
    if (hasta) params.fecha_hasta = hasta;
    const courier = document.getElementById('filtro-courier').value;
    if (courier) params.courier = courier;
    const tipo = document.getElementById('filtro-tipo').value;
    if (tipo) params.tipo_envio = tipo;
    const liq = document.getElementById('filtro-liquidado').value;
    if (liq !== '') params.liquidado = liq;

    const tbody = document.getElementById('tabla-envios');
    try {
      const envios = await NovaAPI.envios.listar(params);
      if (!envios.length) {
        tbody.innerHTML = '<tr><td colspan="9" class="empty">Sin resultados</td></tr>';
        return;
      }
      tbody.innerHTML = envios.map((e) => `
        <tr>
          <td>${NovaUtils.formatDate(e.fecha)}</td>
          <td>${e.numero_guia}</td>
          <td>${e.cliente_nombre}</td>
          <td>${e.pais_destino}</td>
          <td><span class="badge badge-${e.courier.toLowerCase()}">${e.courier}</span></td>
          <td>${e.peso_facturable} kg</td>
          <td>${NovaUtils.formatMoney(e.total_cobrado)}</td>
          <td><span class="badge ${e.liquidado ? 'badge-liquidado' : 'badge-pendiente'}">${e.liquidado ? 'Liquidado' : 'Pendiente'}</span></td>
          <td>${e.liquidado ? '' : `<button type="button" class="btn btn-sm btn-secondary" data-edit="${e.id}">Editar</button>`}</td>
        </tr>`
      ).join('');
      tbody.querySelectorAll('[data-edit]').forEach((btn) => {
        btn.addEventListener('click', () => editarEnvio(btn.dataset.edit));
      });
    } catch (err) {
      NovaUtils.showAlert(alertBox, err.message, 'error');
    }
  }

  function bindImport() {
    document.getElementById('btn-importar').addEventListener('click', async () => {
      const file = document.getElementById('archivo-excel').files[0];
      if (!file) {
        NovaUtils.showAlert(alertBox, 'Seleccione un archivo', 'error');
        return;
      }
      try {
        const res = await NovaAPI.envios.importar(file);
        document.getElementById('import-result').textContent = JSON.stringify(res, null, 2);
        NovaUtils.showAlert(
          alertBox,
          `Importados: ${res.importados}, omitidos: ${res.omitidos || 0}, errores: ${res.errores?.length || 0}`,
          'success'
        );
        await loadClientes();
      } catch (err) {
        NovaUtils.showAlert(alertBox, err.message, 'error');
      }
    });
  }

  function bindClienteProfit() {
    // Cambiar de cliente re-precarga el profit desde la matriz del nuevo cliente.
    document.getElementById('cliente_id').addEventListener('change', () => {
      profitTocado = false;
      // El aviso del fuel negociado depende del cliente: se re-evalua al cambiarlo.
      avisarFuelDelCliente();
      precargarYCotizar();
      // Y las cotizaciones que se le mandaron: son de ESE cliente.
      pintarCotizacionesDelCliente();
    });
  }

  // ── Cotizaciones recientes del cliente ───────────────────────────────────────
  // Idea de Felipe (25/08/2026): la lista de cotizaciones no sirve guardada en el perfil,
  // sirve ACA, cuando se esta cargando el envio. La oficina ve el destino, el peso y las
  // medidas, reconoce cual es este envio y se trae el precio que se le habia pasado.
  //
  // EL PRECIO ES UN SUGERIDO. Se escribe en "Total cobrado" y ahi termina: se puede pisar,
  // borrar o recalcular. El envio NO queda atado a la cotizacion.
  //
  // 10/09/2026 (Felipe): al pinchar una cotización se completa TODO lo que ella sabe —
  // país, tipo, courier y servicio, bultos con medidas y pesos, FOB, DDP, zona de
  // entrega, protección de documentos— además del precio. Y al revés: si el país ya está
  // elegido, el panel muestra solo las cotizaciones a ese país.
  function pintarCotizacionesDelCliente() {
    const cont = document.getElementById('ctzr-panel');
    if (!cont || !window.CotizacionesRecientes) return;
    const clienteId = document.getElementById('cliente_id').value;
    window.CotizacionesRecientes.montar(cont, {
      clienteId,
      pais: document.getElementById('pais_destino').value || '',
      onUsar: (total, ctx) => {
        if (ctx && ctx.cotizacion) aplicarCotizacion(ctx.cotizacion, ctx.opcion);
        const campo = document.getElementById('total_cobrado');
        // Otros conceptos de la cotización (28/10): van al costo, con nombre, como cargos
        // del envío — NO adentro del precio (si no, en Salidas figurarían como ganancia).
        // Se descuentan del total y se cargan apenas se guarda el envío (ver submit).
        const otros = (ctx && ctx.cotizacion && ctx.cotizacion.datos && Array.isArray(ctx.cotizacion.datos.otros_conceptos)) ? ctx.cotizacion.datos.otros_conceptos : [];
        const sumaOtros = Math.round(otros.reduce((s, o) => s + (Number(o.monto) || 0), 0) * 100) / 100;
        limpiarGastosExternos();
        if (!document.getElementById('envio-id').value) otros.forEach((o) => agregarGastoExterno({ concepto: o.concepto, monto: Number(o.monto) || 0, cobra: 'si' }));
        campo.value = (Number(total) - sumaOtros).toFixed(2);
        actualizarResumen();
        // El cotizador automatico pudo haber dejado su propio numero: se avisa cual quedo
        // puesto, para que nadie descubra despues que el precio salio de otro lado.
        const nota = document.getElementById('ctzr-sugerido');
        if (nota) {
          const descCtz = ctx && ctx.cotizacion && ctx.cotizacion.datos ? Number(ctx.cotizacion.datos.descuento_pct) || 0 : 0;
          const otrosTxt = sumaOtros > 0
            ? ` La cotización incluía ${otros.length === 1 ? 'un concepto' : otros.length + ' conceptos'} sin ganancia (${otros.map((o) => `${o.concepto} USD ${Number(o.monto).toFixed(2)}`).join(', ')}): va aparte del precio, como cargo del envío, al guardar.`
            : '';
          nota.textContent = ctx && ctx.cotizacion
            ? `Precio y datos traídos de la CTZ-${ctx.cotizacion.numero} — son un sugerido, se puede cambiar todo.${descCtz > 0 ? ` Esa cotización tenía ${descCtz}% de descuento: si el peso cambió, el cotizador automático lo vuelve a aplicar.` : ''}${otrosTxt}`
            : 'Precio traido de una cotizacion — es un sugerido, se puede cambiar.';
          nota.classList.remove('hidden');
        }
        campo.focus();
        campo.select();
      },
    });
  }

  // Pega en el formulario lo que la cotización guardada sabe del envío. No toca el
  // cliente (ya es el mismo), ni la fecha, ni la guía, ni las observaciones. Los campos
  // quedan editables: es un punto de partida, no una orden. Misma mecánica que
  // cargarPrecarga (las precargas de Guías).
  function aplicarCotizacion(q, opcion) {
    const setVal = (id, v) => { const el = document.getElementById(id); if (el && v !== undefined && v !== null) el.value = v; };
    const tipo = q.tipo_envio === 'importacion' ? 'importacion' : 'exportacion';
    setVal('tipo_envio', tipo);
    updatePaisLabel();
    const servicio = String((opcion && opcion.servicio) || '');
    if (servicio) {
      const esUps = /UPS/i.test(servicio);
      setVal('courier', esUps ? 'UPS' : 'DHL');
      document.getElementById('cot-ups-wrap').style.display = esUps ? '' : 'none';
      if (esUps) setVal('cot-ups-variante', /Saver/i.test(servicio) ? 'UPS_SAV' : 'UPS_EXP');
      aplicarVisibilidadProteccionDoc(true);
      setFuelPctDefault();
    }
    const paisSel = document.getElementById('pais_destino');
    if (q.pais) {
      paisSel.value = q.pais;
      if (paisSel.value !== q.pais) {
        // Por si el nombre no coincide exacto con la lista (mayúsculas / acentos).
        const n = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
        const opt = [...paisSel.options].find((o) => n(o.value) === n(q.pais));
        if (opt) paisSel.value = opt.value;
        else NovaUtils.showAlert(alertBox, `El país "${q.pais}" de la cotización no está en la lista: elegilo a mano.`, 'error');
      }
    }
    aplicarReglaDocumentos();
    autocompletarZona();

    const bultos = Array.isArray(q.bultos) ? q.bultos : [];
    const n = bultos.length || Number(q.cantidad_bultos) || 1;
    setVal('cantidad_bultos', n);
    renderBultos();
    if (n <= 1) {
      const b = bultos[0] || {};
      setVal('peso_real', b.pr ?? '');
      setVal('largo', b.l ?? '');
      setVal('ancho', b.a ?? '');
      setVal('alto', b.al ?? '');
    } else {
      bultos.forEach((b, i) => {
        const set = (field, val) => {
          const el = document.querySelector(`[data-bulto="${i + 1}"][data-field="${field}"]`);
          if (el) el.value = val ?? '';
        };
        set('largo', b.l); set('ancho', b.a); set('alto', b.al); set('peso_real', b.pr);
      });
    }
    setVal('fob', Number(q.valor_declarado) || 0);
    // El tilde de asegurado sigue al FOB (misma regla que al tipearlo: ≥ 100 → asegurado).
    document.getElementById('asegurado').checked = (Number(q.valor_declarado) || 0) >= 100;
    const d = q.datos || {};
    document.getElementById('ddp').checked = Boolean(d.ddp);
    setVal('entrega', d.entrega || 'normal');
    const prot = document.getElementById('proteccion_doc');
    if (prot) prot.checked = Boolean(d.proteccion_doc);
    const resi = document.getElementById('residencial');
    if (resi) resi.checked = Boolean(d.residencial);
    // Descuento especial (02/10/2026): si la cotización se hizo con descuento, el envío
    // sale con el mismo % aunque el peso haya cambiado (el cotizador automático lo aplica).
    const desc = Number(d.descuento_pct) || 0;
    setVal('descuento_venta_pct', desc > 0 ? desc : '');
    aplicarVisibilidadProteccionDoc(false);
    aplicarBloqueoMultibulto();
    updatePesosYCotizacion();
  }

  // ── Precarga de % profit desde la matriz ─────────────────────────
  // Etiqueta discreta de dónde salió el valor precargado.
  function origenLabel(origen) {
    switch (origen) {
      case 'celda': return 'matriz: celda';
      case 'banda': return 'matriz: banda';
      case 'zona': return 'matriz: zona';
      case 'tabla': return 'matriz: tabla';
      case 'cliente': return 'general cliente';
      default: return ''; // manual / body: es el número tipeado, no se rotula
    }
  }

  // Muestra (o limpia) el origen del profit junto al input, creando el <small> una vez.
  function setProfitOrigen(texto) {
    let el = document.getElementById('cot-profit-origen');
    if (!el) {
      el = document.createElement('small');
      el.id = 'cot-profit-origen';
      el.style.cssText = 'color:#2563eb;font-size:11px;margin-left:6px;';
      document.getElementById('cot-profit').insertAdjacentElement('afterend', el);
    }
    el.textContent = texto || '';
  }

  // Precarga cot-profit desde la matriz del cliente cuando hay contexto suficiente
  // (cliente + servicio + tipo + país + peso facturable). Si falta algo, cae a la
  // precarga simple con tarifa_pct del cliente. No pisa lo tipeado a mano.
  async function precargarProfit() {
    if (profitTocado) return;
    const id = parseInt(document.getElementById('cliente_id').value, 10);
    if (!id) return;
    const cliente = clientes.find((c) => c.id === id);

    const precargaSimple = () => {
      if (cliente && cliente.tarifa_pct != null && cliente.tarifa_pct > 0) {
        document.getElementById('cot-profit').value = cliente.tarifa_pct;
      }
      setProfitOrigen('');
    };

    const pais = document.getElementById('pais_destino').value.trim();
    const pf = parseFloat(document.getElementById('peso-preview').dataset.facturable) || 0;
    if (!pais || pf <= 0) { precargaSimple(); return; }

    const courier = document.getElementById('courier').value;
    const servicioUPS = document.getElementById('cot-ups-variante')?.value || 'UPS_EXP';
    const servicio = courier === 'DHL' ? 'DHL' : servicioUPS;
    // El resolver valida contra el enum de la matriz: UPS_SAV -> UPS_SAVER solo acá.
    const servicioResolve = servicio === 'UPS_SAV' ? 'UPS_SAVER' : servicio;
    const tipo = document.getElementById('tipo_envio').value === 'exportacion' ? 'export' : 'import';
    const zona = parseInt(document.getElementById('zona')?.value, 10);

    // EL PAIS VA SIEMPRE. Sin pais el resolvedor no puede sacar la zona, y sin zona nunca
    // encuentra la celda de la matriz: devolvia el porcentaje general del cliente. La
    // pantalla mostraba 75% y el sistema cobraba el 70% de la celda (07/08/2026).
    const params = { servicio: servicioResolve, tipo, pf, pais };
    if (!isNaN(zona)) params.zona = zona;
    // La fecha del envío: el 7 % de DHL 2027 rige desde el 20/12/2026 y la ganancia depende de ella.
    const fechaEnvio = (document.getElementById('fecha')?.value || '').slice(0, 10);
    if (fechaEnvio) params.fecha = fechaEnvio;

    try {
      const r = await NovaAPI.clientes.profit.resolver(id, params);
      if (r && r.profitPct != null) {
        document.getElementById('cot-profit').value = r.profitPct;
        setProfitOrigen(origenLabel(r.origen));
      } else {
        precargaSimple();
      }
    } catch (err) {
      console.warn('[envios] profit-resolve falló, uso precarga simple:', err.message);
      precargaSimple();
    }
  }

  async function precargarYCotizar() {
    await precargarProfit();
    await updateCotizacion();
  }

  // Alta rápida de cliente desde Cargar envío (29/09/2026): mini formulario debajo del
  // selector, con el tipo de cobro en una lista. Antes eran dos prompt() y el tipo se
  // tipeaba a mano ("D/S/Q/CC").
  function bindNuevoCliente() {
    const btn = document.getElementById('btn-nuevo-cliente');
    btn.addEventListener('click', () => {
      const fila = btn.closest('.cliente-row');
      if (document.getElementById('nuevo-cli-box')) { document.getElementById('nuevo-cli-nombre').focus(); return; }
      const box = document.createElement('div');
      box.id = 'nuevo-cli-box';
      box.className = 'nuevo-cli-box';
      box.innerHTML = `
        <input type="text" id="nuevo-cli-nombre" placeholder="Nombre del cliente nuevo">
        <select id="nuevo-cli-cobro" title="Tipo de cobro">
          <option value="D">Diario</option><option value="S">Semanal</option>
          <option value="Q">Quincenal</option><option value="CC">Cuenta corriente</option>
        </select>
        <button type="button" class="btn btn-sm btn-primary" id="nuevo-cli-ok">Crear</button>
        <button type="button" class="btn btn-sm btn-secondary" id="nuevo-cli-cancel">Cancelar</button>`;
      fila.after(box);
      const nombre = document.getElementById('nuevo-cli-nombre');
      nombre.focus();
      const cerrar = () => box.remove();
      const crear = async () => {
        const n = nombre.value.trim();
        if (!n) { nombre.focus(); return; }
        try {
          const c = await NovaAPI.clientes.crear({ nombre: n, tipo_cobro: document.getElementById('nuevo-cli-cobro').value });
          await loadClientes();
          document.getElementById('cliente_id').value = c.id;
          document.getElementById('cliente_id').dispatchEvent(new Event('change', { bubbles: true }));
          cerrar();
          NovaUtils.showAlert(alertBox, `Cliente "${n}" creado.`, 'success');
        } catch (err) {
          NovaUtils.showAlert(alertBox, err.message, 'error');
        }
      };
      document.getElementById('nuevo-cli-ok').addEventListener('click', crear);
      document.getElementById('nuevo-cli-cancel').addEventListener('click', cerrar);
      nombre.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); crear(); }
        if (ev.key === 'Escape') cerrar();
      });
    });
  }

  function debounce(fn, ms) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  document.getElementById('btn-cancelar-edit').classList.add('hidden');
  init().catch((e) => NovaUtils.showAlert(alertBox, 'No se pudo cargar la pantalla: ' + e.message, 'error'));
})();
