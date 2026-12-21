// Cobranzas — saldos por cliente (lo que mira Victoria) y ficha de cuenta corriente.
// Solo lectura (entrega 2, 23/09/2026). Diseño: AUDITORIA-GECOM-Y-REDISENO-COBRANZAS.md.
(function () {
  const api = window.NovaAPI;
  const { formatDate, showAlert, tipoCobroLabel, hoyLocal } = window.NovaUtils;
  const $ = (id) => document.getElementById(id);
  const alertBox = $('alert-box');

  // ---------- formato ----------
  const fARS = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 });
  const fUSD = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
  const money = (n, moneda) => (moneda === 'ARS' ? fARS : fUSD).format(Number(n) || 0);
  const monto = (n, moneda) => (Math.abs(Number(n) || 0) < 0.005 ? '<span class="cob-cero">—</span>' : money(n, moneda));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TIPO_LABEL = { FA: 'Factura', LQ: 'Liquidación', ND: 'Nota de débito', NC: 'Nota de crédito', RC: 'Recibo', AC: 'A cuenta' };

  function comprobanteRef(c) {
    if (c.tipo === 'LQ' && c.liquidacion_id) return `Liquidación #${c.liquidacion_id}`;
    const num = [c.punto_venta, c.numero].filter(Boolean).join('-');
    const letra = c.letra ? ` ${c.letra}` : '';
    return `${TIPO_LABEL[c.tipo] || c.tipo}${letra}${num ? ' ' + num : ''}`;
  }

  // "Vencido" solo tiene sentido si el cliente tiene plazo de pago cargado. Sin plazo, el
  // vencimiento coincide con la fecha (herencia del GECOM) y todo aparecería vencido el
  // mismo día: en ese caso se muestra la antigüedad y se avisa que falta el plazo.
  const tienePlazo = (r) => Number(r.plazo_pago_dias) > 0;
  function estadoBadge(r) {
    if (!(r.abiertos > 0)) return '<span class="badge badge-aldia">Sin deuda</span>';
    if (!tienePlazo(r)) return `<span class="badge badge-origen" title="Cargar el plazo de pago en el perfil del cliente">Sin plazo definido</span>`;
    if (r.dias_vencido > 30) return `<span class="badge badge-mora">Vencido ${r.dias_vencido} días</span>`;
    if (r.dias_vencido > 0) return `<span class="badge badge-mora-leve">Vencido ${r.dias_vencido} días</span>`;
    return '<span class="badge badge-aldia">Al día</span>';
  }
  const estaVencido = (r) => tienePlazo(r) && r.dias_vencido > 0;
  // Color de la franja de la fila: rojo vencido, ámbar vencido leve, gris sin plazo, verde al día.
  function estadoClase(r) {
    if (!(r.abiertos > 0)) return 'ok';
    if (!tienePlazo(r)) return 'sinplazo';
    if (r.dias_vencido > 30) return 'mora';
    if (r.dias_vencido > 0) return 'leve';
    return 'ok';
  }

  // ---------- estado ----------
  let filas = [];
  let modoPlazos = false;   // carga rápida de plazos: la columna Estado es un casillero
  let clienteActual = null;
  let libroHist = 'CF';
  let plazoActual = 0;      // plazo de pago del cliente abierto (0 = sin plazo)
  let mostrarRS = false;    // mostrar la razón social por renglón solo si el cliente tiene más de una

  // ---------- Vista 1: saldos ----------
  async function cargarSaldos() {
    window.dispatchEvent(new CustomEvent('cob:saldos'));
    cargarGecomEstado();
    const libro = $('f-libro').value;
    const tipo_cobro = $('f-tipo').value;
    const todos = $('f-todos').checked;
    try {
      const data = await api.cobranzas.saldos({ libro, tipo_cobro, todos });
      filas = data.clientes || [];
      renderResumen(filas);
      renderTabla();
    } catch (e) {
      showAlert(alertBox, e.message || 'No se pudieron cargar los saldos');
      $('tabla-saldos').innerHTML = '<tr><td colspan="8" class="empty">Error al cargar</td></tr>';
    }
  }

  // Copia automática del GECOM: cuándo se actualizaron los saldos por última vez. Si nunca
  // corrió no se muestra nada; si la de hoy falló, se dice, con la fecha de la última buena.
  async function cargarGecomEstado() {
    const box = $('gecom-estado');
    if (!box) return;
    try {
      const { ultima, sin_gecom: sinGecom } = await api.cobranzas.gecomEstado();
      const sg = $('sin-gecom');
      if (sg) {
        const lista = sinGecom || [];
        sg.classList.toggle('hidden', !lista.length);
        if (lista.length) {
          const total = lista.reduce((a, r) => a + (Number(r.importe) || 0), 0);
          $('sg-titulo').textContent = `${lista.length} liquidaciones del sistema que no están en el GECOM (${money(total, 'USD')})`;
          $('sg-lista').innerHTML = lista.map((r) => `<tr>
            <td>${formatDate(r.fecha)}</td>
            <td><a href="cobranzas.html?cliente=${r.cliente_id}">${esc(r.cliente)}</a> <span class="cob-desc">${esc(tipoCobroLabel(r.tipo_cobro) || '')}</span></td>
            <td>#${r.liquidacion_id}</td>
            <td class="num">${money(r.importe, r.moneda)}</td>
            <td>${r.dias} días</td>
            <td>${r.cliente_en_gecom ? 'El cliente tiene cuenta: revisar importe o si se facturó en pesos' : '<b>El cliente no tiene nada cargado</b>'}</td>
          </tr>`).join('');
        }
      }
      if (!ultima || !ultima.cuando) return;
      const cuando = (t) => (t ? `${formatDate(t.slice(0, 10))} a las ${t.slice(11, 16)}` : '');
      box.classList.remove('hidden', 'es-error', 'es-prueba');
      if (ultima.aplicado) {
        box.textContent = `Saldos del GECOM actualizados el ${cuando(ultima.cuando)}.`
          + (ultima.sin_identificar && ultima.sin_identificar.length ? ` Hay ${ultima.sin_identificar.length} cliente(s) del GECOM sin reconocer: ${ultima.sin_identificar.map((c) => c.nombre).join(', ')}.` : '');
      } else if (ultima.ok) {
        box.classList.add('es-prueba');
        box.textContent = `Copia del GECOM en prueba: la del ${cuando(ultima.cuando)} cerró bien, todavía no se graba.`
          + (ultima.ultima_aplicada ? ` Saldos actualizados por última vez el ${cuando(ultima.ultima_aplicada)}.` : '');
      } else {
        box.classList.add('es-error');
        box.textContent = `La copia del GECOM del ${cuando(ultima.cuando)} no se pudo hacer: ${ultima.mensaje || 'error'}`
          + (ultima.ultima_aplicada ? ` Los saldos son los del ${cuando(ultima.ultima_aplicada)}.` : '');
      }
    } catch (_) { /* si no se puede leer el estado, la pantalla sigue igual que siempre */ }
  }

  function renderResumen(rows) {
    const sum = (k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    const cf = sum('saldo_cf'), sf = sum('saldo_sf');
    const favCf = sum('a_favor_cf'), favSf = sum('a_favor_sf');
    const vencidos = rows.filter(estaVencido);
    const sinPlazo = rows.filter((r) => r.abiertos > 0 && !tienePlazo(r)).length;
    const vCf = vencidos.reduce((a, r) => a + r.saldo_cf, 0);
    const vSf = vencidos.reduce((a, r) => a + r.saldo_sf, 0);
    $('tot-cf').textContent = money(cf, 'ARS');
    $('tot-cf-sub').textContent = `${rows.filter((r) => r.saldo_cf > 0.005).length} clientes · neto de créditos ${money(cf - favCf, 'ARS')}`;
    $('tot-sf').textContent = money(sf, 'USD');
    $('tot-sf-sub').textContent = `${rows.filter((r) => r.saldo_sf > 0.005).length} clientes · neto de créditos ${money(sf - favSf, 'USD')}`;
    $('tot-venc').textContent = String(vencidos.length);
    $('card-venc').classList.toggle('alerta', vencidos.length > 0);
    $('tot-venc-sub').textContent = vencidos.length ? `${money(vCf, 'ARS')} · ${money(vSf, 'USD')}` : (sinPlazo ? `${sinPlazo} clientes con deuda sin plazo de pago cargado` : 'nadie vencido');
    $('tot-favor').innerHTML = favCf > 0.005 || favSf > 0.005
      ? `${favCf > 0.005 ? `<span>${money(favCf, 'ARS')}</span>` : ''}${favSf > 0.005 ? `<span>${money(favSf, 'USD')}</span>` : ''}`
      : '—';
    $('tot-favor-sub').textContent = `${rows.filter((r) => r.a_favor_cf > 0.005 || r.a_favor_sf > 0.005).length} clientes con crédito sin aplicar`;
  }

  function filasVisibles() {
    const q = $('f-buscar').value.trim().toLowerCase();
    const soloVenc = $('f-vencidos').checked;
    const orden = $('f-orden').value;
    let rows = filas.filter((r) => (!q || String(r.cliente).toLowerCase().includes(q)) && (!soloVenc || estaVencido(r)));
    const cmp = {
      nombre: (a, b) => String(a.cliente).localeCompare(String(b.cliente), 'es'),
      deuda: (a, b) => (b.saldo_sf + b.saldo_cf / 1000) - (a.saldo_sf + a.saldo_cf / 1000), // USD manda; $ como desempate grueso
      mora: (a, b) => ((estaVencido(b) ? b.dias_vencido : 0) - (estaVencido(a) ? a.dias_vencido : 0)) || ((b.antiguedad_dias || 0) - (a.antiguedad_dias || 0)),
      antiguedad: (a, b) => (b.antiguedad_dias || 0) - (a.antiguedad_dias || 0),
    }[orden];
    return rows.sort(cmp);
  }

  function renderTabla() {
    const rows = filasVisibles();
    const tb = $('tabla-saldos');
    if (!rows.length) {
      tb.innerHTML = '<tr><td colspan="8" class="empty">Ningún cliente con estos filtros</td></tr>';
      $('pie-saldos').innerHTML = '';
      return;
    }
    tb.innerHTML = rows.map((r) => `
      <tr class="fila-cliente est-${estadoClase(r)}" data-id="${r.cliente_id}">
        <td><div class="cliente-nombre">${esc(r.cliente)}</div><div class="cliente-sub">${esc(tipoCobroLabel(r.tipo_cobro) || 'sin tipo de cobro')}${r.cheques_en_cartera ? ` · <span class="badge badge-cheque">${r.cheques_en_cartera} cheque${r.cheques_en_cartera > 1 ? 's' : ''} en cartera</span>` : ''}</div></td>
        <td class="num">${monto(r.saldo_cf, 'ARS')}${r.a_favor_cf > 0.005 ? `<div class="cob-favor">a favor ${money(r.a_favor_cf, 'ARS')}</div>` : ''}</td>
        <td class="num">${monto(r.saldo_sf, 'USD')}${r.a_favor_sf > 0.005 ? `<div class="cob-favor">a favor ${money(r.a_favor_sf, 'USD')}</div>` : ''}</td>
        <td class="num">${r.abiertos || '<span class="cob-cero">—</span>'}</td>
        <td>${r.fecha_mas_vieja ? `${formatDate(r.fecha_mas_vieja)} <span class="cliente-sub">(${r.antiguedad_dias} días)</span>` : '<span class="cob-cero">—</span>'}</td>
        <td>${modoPlazos ? `<label class="pl-celda"><input type="number" class="pl-input" min="0" max="365" step="1" value="${tienePlazo(r) ? Number(r.plazo_pago_dias) : ''}" data-plazo="${r.cliente_id}" aria-label="Plazo de pago de ${esc(r.cliente)} en días"> días</label>` : estadoBadge(r)}</td>
        <td>${r.ultimo_reclamo ? esc(formatDate(r.ultimo_reclamo.slice(0, 10)) + r.ultimo_reclamo.slice(10)) : '<span class="cob-cero">nunca</span>'}${r.promesa_pago && r.abiertos > 0 ? `<span class="cob-promesa${r.promesa_pago < hoyLocal() ? ' vencida' : ''}">${r.promesa_pago < hoyLocal() ? 'prometió pagar el' : 'promete pagar el'} ${formatDate(r.promesa_pago)}</span>` : ''}</td>
        <td class="cob-ver"><button class="cob-ver-btn">Ver cuenta <span>›</span></button></td>
      </tr>`).join('');
    const sum = (k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    $('pie-saldos').innerHTML = `<tr><td>${rows.length} clientes</td><td class="num">${money(sum('saldo_cf'), 'ARS')}</td><td class="num">${money(sum('saldo_sf'), 'USD')}</td><td class="num">${sum('abiertos')}</td><td colspan="4"></td></tr>`;
  }

  // ---------- Vista 2: ficha ----------
  async function abrirFicha(id, push = true) {
    clienteActual = Number(id);
    if (push) history.pushState({ cliente: clienteActual }, '', `?cliente=${clienteActual}`);
    $('vista-saldos').classList.add('hidden');
    $('vista-ficha').classList.remove('hidden');
    $('btn-volver').classList.remove('hidden');
    $('btn-perfil').classList.remove('hidden');
    $('btn-perfil').href = `clientes-perfil.html?id=${clienteActual}`;
    $('titulo').textContent = 'Cobranzas · cuenta corriente';
    $('fc-nombre').textContent = 'Cargando…';
    $('fc-sub').textContent = '';
    $('fc-razones').innerHTML = '';
    try {
      const [cli, pend, razones] = await Promise.all([
        api.clientes.obtener(clienteActual),
        api.cobranzas.pendientes(clienteActual),
        api.get(`/clientes/${clienteActual}/razones-sociales`).catch(() => null),
      ]);
      const c = cli.cliente || cli;
      $('fc-nombre').textContent = c.nombre_nova || c.nombre || `Cliente #${clienteActual}`;
      const partes = [];
      if (c.nombre_nova && c.nombre && c.nombre !== c.nombre_nova) partes.push(c.nombre);
      if (c.tipo_cobro) partes.push(tipoCobroLabel(c.tipo_cobro));
      if (c.plazo_pago_dias != null) partes.push(`plazo ${c.plazo_pago_dias} días`);
      plazoActual = Number(c.plazo_pago_dias) || 0;
      if (!plazoActual) partes.push('sin plazo de pago cargado');
      $('fc-sub').textContent = partes.join(' · ');
      const lista = Array.isArray(razones) ? razones : (razones && (razones.razones_sociales || razones.razones)) || [];
      mostrarRS = lista.length > 1;
      if (lista.length) {
        $('fc-razones').innerHTML = lista.map((r) => `<span>${esc(r.razon_social)}${r.cuit ? ` <b>${esc(r.cuit)}</b>` : ''}${r.es_tercero ? ' <b>(tercero)</b>' : ''}</span>`).join('');
      }
      $('btn-estado').href = `estado-cuenta.html?cliente=${clienteActual}`;
      $('btn-estado').classList.remove('hidden');
      renderLibro('CF', pend.CF, pend.saldo_cf, 'ARS');
      renderLibro('SF', pend.SF, pend.saldo_sf, 'USD');
      // Pagos (cobranzas-pagos.js): lista del cliente y botón "Cargar pago".
      window.dispatchEvent(new CustomEvent('cob:ficha', { detail: { clienteId: clienteActual, nombre: $('fc-nombre').textContent, pend } }));
      // El historial arranca en el libro que tiene movimiento.
      libroHist = pend.CF.length || !pend.SF.length ? 'CF' : 'SF';
      document.querySelectorAll('.cob-hist-filtros .tab').forEach((t) => t.classList.toggle('active', t.dataset.libro === libroHist));
      await cargarHistorial();
    } catch (e) {
      showAlert(alertBox, e.message || 'No se pudo abrir la cuenta del cliente');
      if ($('fc-nombre').textContent === 'Cargando…') $('fc-nombre').textContent = 'No se pudo abrir esta cuenta';
    }
  }

  function renderLibro(libro, items, saldo, moneda) {
    const hoy = hoyLocal();
    const debitos = items.filter((x) => ['FA', 'LQ', 'ND'].includes(x.tipo));
    const creditos = items.filter((x) => ['NC', 'AC'].includes(x.tipo));
    $(`fc-saldo-${libro.toLowerCase()}`).textContent = money(saldo, moneda);
    const favor = creditos.reduce((a, x) => a + x.saldo, 0);
    $(`fc-favor-${libro.toLowerCase()}`).textContent = favor > 0.005 ? `a favor ${money(favor, moneda)}` : '';
    const tb = $(`fc-abiertos-${libro.toLowerCase()}`);
    if (!items.length) { tb.innerHTML = '<tr><td colspan="8" class="empty">Nada pendiente</td></tr>'; return; }
    let acum = 0; // como el "Acumulado" del GECOM: lo que debe sumando hasta ese comprobante
    const fila = (x, cred) => {
      const venc = plazoActual > 0 && x.vencimiento && x.vencimiento < hoy && !cred;
      const dias = Math.floor((new Date(hoy) - new Date(x.fecha)) / 86400000);
      const detalle = [mostrarRS ? x.razon_social : null, x.descripcion].filter(Boolean).join(' · ');
      acum += cred ? -x.saldo : x.saldo;
      return `<tr class="${venc ? 'vencido' : ''}">
        <td>${formatDate(x.fecha)}</td>
        <td><span class="badge badge-tipo ${x.tipo}" title="${TIPO_LABEL[x.tipo] || x.tipo}">${x.tipo}</span> ${esc(comprobanteRef(x))}${x.envios ? ` <span class="cob-desc">${x.envios} envíos</span>` : ''}${detalle ? `<div class="cob-desc">${esc(detalle)}</div>` : ''}${x.origen === 'gecom' ? ' <span class="badge badge-origen" title="Este comprobante viene de la copia del GECOM">GECOM</span>' : ''}</td>
        <td class="num">${cred ? '-' : ''}${money(x.importe, moneda)}</td>
        <td class="num"><b>${cred ? '-' : ''}${money(x.saldo, moneda)}</b></td>
        <td class="num acum">${money(acum, moneda)}</td>
        <td>${cred || !(plazoActual > 0) ? '<span class="cob-cero">—</span>' : formatDate(x.vencimiento)}</td>
        <td class="num">${cred ? '' : (plazoActual > 0 ? (venc ? `<span class="badge badge-mora">${x.mora_dias} días</span>` : '<span class="cob-cero">—</span>') : `<span class="cob-desc">${dias} días</span>`)}</td>
        <td class="cob-acc">${cred
    ? (debitos.length ? `<button type="button" class="cob-mini" data-usar="${x.id}" title="Usar este saldo a favor para bajar una deuda de este cliente.">Usar</button>` : '')
    : `<button type="button" class="cob-mini" data-nc="${x.id}" title="Hacer una nota de crédito sobre este comprobante: baja lo que falta cobrar y queda anotado el motivo.">Nota de crédito</button>`}</td>
      </tr>`;
    };
    tb.innerHTML = debitos.map((x) => fila(x, false)).join('') + creditos.map((x) => fila(x, true)).join('');
  }

  async function cargarHistorial() {
    if (!clienteActual) return;
    const tb = $('fc-historial');
    tb.innerHTML = '<tr><td colspan="7" class="empty">Cargando…</td></tr>';
    const moneda = libroHist === 'CF' ? 'ARS' : 'USD';
    try {
      const data = await api.cobranzas.historial(clienteActual, {
        libro: libroHist, desde: $('h-desde').value, hasta: $('h-hasta').value, anulados: $('h-anulados').checked,
      });
      const movs = (data.movimientos || []).slice().reverse(); // lo más nuevo arriba
      if (!movs.length) { tb.innerHTML = '<tr><td colspan="7" class="empty">Sin movimientos en este libro</td></tr>'; return; }
      tb.innerHTML = movs.map((m) => {
        const detalle = [mostrarRS ? m.razon_social : null, m.descripcion, m.ref_tipo ? `sobre ${m.ref_tipo} ${m.ref_numero || ''}` : '', m.recibo_estado === 'informado' && !m.anulado_at ? 'SIN CONFIRMAR (todavía no bajó la deuda)' : ''].filter(Boolean).join(' · ');
        const pend = m.anulado_at ? '' : (m.saldo > 0.005 ? money(m.saldo, moneda) : '<span class="cob-cero">—</span>');
        return `<tr class="${m.anulado_at ? 'anulado' : ''}">
          <td>${formatDate(m.fecha)}</td>
          <td><span class="badge badge-tipo ${m.tipo}" title="${TIPO_LABEL[m.tipo] || m.tipo}">${m.tipo}</span></td>
          <td>${esc(comprobanteRef(m))}${m.origen === 'gecom' ? ' <span class="badge badge-origen" title="Este comprobante viene de la copia del GECOM">GECOM</span>' : ''}</td>
          <td class="cob-desc">${esc(detalle)}${m.anulado_at ? ` · anulado${m.anulado_motivo ? ': ' + esc(m.anulado_motivo) : ''}` : ''}${m.tipo === 'NC' && m.origen === 'sistema' && !m.anulado_at ? ` <button type="button" class="pg-link-del" data-nc-anular="${m.id}" title="Si esta nota de crédito se hizo por error: se anula y la deuda vuelve a como estaba.">Anular</button>` : ''}</td>
          <td class="num">${monto(m.debito, moneda)}</td>
          <td class="num">${monto(m.credito, moneda)}</td>
          <td class="num acum">${pend}</td>
        </tr>`;
      }).join('');
    } catch (e) {
      tb.innerHTML = `<tr><td colspan="7" class="empty">${esc(e.message || 'Error')}</td></tr>`;
    }
  }

  function volverASaldos(push = true) {
    clienteActual = null;
    if (push) history.pushState({}, '', location.pathname);
    $('vista-ficha').classList.add('hidden');
    $('vista-saldos').classList.remove('hidden');
    $('btn-volver').classList.add('hidden');
    $('btn-perfil').classList.add('hidden');
    $('btn-estado').classList.add('hidden');
    $('btn-link-mp').classList.add('hidden');
    $('titulo').textContent = 'Cobranzas';
    cargarSaldos();
  }

  // ---------- eventos ----------
  ['f-libro', 'f-tipo', 'f-todos'].forEach((id) => $(id).addEventListener('change', cargarSaldos));
  ['f-buscar', 'f-orden', 'f-vencidos'].forEach((id) => $(id).addEventListener('input', () => { renderTabla(); if (modoPlazos) contarSinPlazo(); }));
  // ---------- Carga rápida de plazos de pago (16/12/2026) ----------
  function contarSinPlazo() { $('pl-cuantos').textContent = filasVisibles().filter((r) => !tienePlazo(r)).length; }
  function ponerModoPlazos(ver) {
    modoPlazos = ver;
    $('pl-barra').classList.toggle('hidden', !ver);
    $('pl-abrir').classList.toggle('hidden', ver);
    $('pl-aviso').textContent = '';
    if (ver) { contarSinPlazo(); renderTabla(); } else cargarSaldos(); // al salir se recalcula quién está vencido
  }
  async function guardarPlazo(input) {
    const id = Number(input.dataset.plazo);
    const txt = input.value.trim();
    const dias = txt === '' ? null : Number(txt);
    input.classList.remove('guardado', 'error');
    if (dias !== null && (!Number.isInteger(dias) || dias < 0 || dias > 365)) { input.classList.add('error'); $('pl-aviso').textContent = 'El plazo va en días enteros, de 0 a 365.'; return; }
    try {
      await api.cobranzas.guardarPlazos([{ cliente_id: id, dias }]);
      const r = filas.find((x) => Number(x.cliente_id) === id);
      if (r) r.plazo_pago_dias = dias || null;
      input.classList.add('guardado'); $('pl-aviso').textContent = '';
      contarSinPlazo();
    } catch (e) { input.classList.add('error'); $('pl-aviso').textContent = e.message || 'No se pudo guardar'; }
  }
  $('pl-abrir').addEventListener('click', () => ponerModoPlazos(true));
  $('pl-listo').addEventListener('click', () => ponerModoPlazos(false));
  $('tabla-saldos').addEventListener('change', (e) => { if (e.target.matches('.pl-input')) guardarPlazo(e.target); });
  $('pl-aplicar').addEventListener('click', async () => {
    const dias = Number($('pl-dias').value);
    const sin = filasVisibles().filter((r) => !tienePlazo(r));
    if (!Number.isInteger(dias) || dias < 1 || dias > 365) { $('pl-aviso').textContent = 'Poné los días (de 1 a 365).'; return; }
    if (!sin.length) { $('pl-aviso').textContent = 'En esta lista todos tienen plazo.'; return; }
    const btn = $('pl-aplicar');
    // Dos toques: el primero avisa a cuántos clientes les cambia, el segundo lo hace.
    if (btn.dataset.confirmar !== String(dias) + ':' + sin.length) {
      btn.dataset.confirmar = String(dias) + ':' + sin.length;
      btn.textContent = `Confirmar: ${dias} días a ${sin.length} clientes`;
      setTimeout(() => { btn.textContent = 'Aplicar'; delete btn.dataset.confirmar; }, 6000);
      return;
    }
    delete btn.dataset.confirmar; btn.textContent = 'Aplicar'; btn.disabled = true;
    try {
      await api.cobranzas.guardarPlazos(sin.map((r) => ({ cliente_id: r.cliente_id, dias })));
      sin.forEach((r) => { r.plazo_pago_dias = dias; });
      $('pl-aviso').textContent = '';
      renderTabla(); contarSinPlazo();
    } catch (e) { $('pl-aviso').textContent = e.message || 'No se pudo guardar'; } finally { btn.disabled = false; }
  });

  $('tabla-saldos').addEventListener('click', (e) => {
    if (e.target.closest('.pl-celda')) return;   // tocar el casillero del plazo no abre la cuenta
    const tr = e.target.closest('tr.fila-cliente');
    if (tr) abrirFicha(tr.dataset.id);
  });
  $('btn-volver').addEventListener('click', () => volverASaldos());
  document.querySelectorAll('.cob-hist-filtros .tab').forEach((t) => t.addEventListener('click', () => {
    libroHist = t.dataset.libro;
    document.querySelectorAll('.cob-hist-filtros .tab').forEach((x) => x.classList.toggle('active', x === t));
    cargarHistorial();
  }));
  ['h-desde', 'h-hasta', 'h-anulados'].forEach((id) => $(id).addEventListener('change', cargarHistorial));
  window.addEventListener('popstate', () => {
    const id = new URLSearchParams(location.search).get('cliente');
    if (id) abrirFicha(id, false); else volverASaldos(false);
  });

  // Para cobranzas-pagos.js: refrescar después de cargar / confirmar / eliminar un pago.
  window.NovaCobranzas = {
    recargarFicha: () => (clienteActual ? abrirFicha(clienteActual, false) : cargarSaldos()),
    recargarSaldos: () => cargarSaldos(),
    abrirFicha: (id) => abrirFicha(id),
  };

  // ---------- arranque ----------
  const inicial = new URLSearchParams(location.search).get('cliente');
  if (inicial) abrirFicha(inicial, false); else cargarSaldos();
})();
