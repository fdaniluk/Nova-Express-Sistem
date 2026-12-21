// Cobranzas — cheques en cartera, nota de crédito desde la deuda y saldo a favor (21/12/2026).
//  · Cheques: lista de los que están en cartera con "Acreditó" / "Rebotó". Mientras el cheque
//    no acredita, el pago queda sin confirmar y la deuda no baja.
//  · Nota de crédito: botón en cada deuda de la cuenta del cliente. Se aplica sola a esa deuda.
//  · Saldo a favor: botón "Usar" en cada saldo a favor; se elige a qué deuda va. Se puede deshacer.
(function () {
  const api = window.NovaAPI;
  const { formatDate, showAlert } = window.NovaUtils;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fARS = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 });
  const fNum = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (n, moneda) => (moneda === 'ARS' ? fARS.format(Number(n) || 0) : 'US$ ' + fNum.format(Number(n) || 0));
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const TIPO = { FA: 'Factura', LQ: 'Liquidación', ND: 'Nota de débito', NC: 'Nota de crédito', AC: 'Pago a cuenta' };
  const ref = (x) => `${TIPO[x.tipo] || x.tipo}${x.numero ? ' ' + x.numero : ''}`;
  const alertBox = $('alert-box') || document.querySelector('.alert-box');
  const avisar = (m) => (alertBox ? showAlert(alertBox, m) : NovaUtils.aviso(m));
  let ficha = null;

  const recargar = async () => {
    if (window.NovaCobranzas) await (ficha ? window.NovaCobranzas.recargarFicha() : window.NovaCobranzas.recargarSaldos());
  };

  // ══ Cheques ═════════════════════════════════════════════════════════════════════════
  const ESTADO_CH = {
    recibido: '<span class="badge pg-est-pend">En cartera</span>',
    acreditado: '<span class="badge pg-est-ok">Acreditado</span>',
    rechazado: '<span class="badge pg-est-anulado">Rebotó</span>',
  };
  function cuando(ch) {
    if (ch.estado !== 'recibido') return `${ESTADO_CH[ch.estado] || ''}<div class="cob-desc">${esc(ch.estado_por || '')}${ch.estado_at ? ' · ' + formatDate(String(ch.estado_at).slice(0, 10)) : ''}</div>`;
    if (ch.ya_se_puede_cobrar) return '<span class="badge ch-ya">Ya se puede cobrar</span>';
    return `<span class="cob-desc">faltan ${ch.dias_para_cobro} día${ch.dias_para_cobro === 1 ? '' : 's'}</span>`;
  }
  function filaCheque(ch, conCliente) {
    const acc = ch.estado === 'recibido'
      ? `<button class="btn btn-primary btn-sm" data-ch-acredito="${ch.id}" title="El banco ya acreditó el cheque. El pago queda listo para confirmar y recién ahí baja la deuda.">Acreditó</button>
         <button class="pg-link-del" data-ch-reboto="${ch.id}" title="El banco rechazó el cheque. El pago se elimina y la deuda del cliente sigue abierta.">Rebotó</button>` : '';
    return `<tr data-ch="${ch.id}" data-cual="${esc(`${ch.banco || ''} nº ${ch.numero || ''} por ${money(ch.importe, ch.moneda)}`)}">
      ${conCliente ? `<td><a href="?cliente=${ch.cliente_id}" class="pg-cli" data-ir-cliente="${ch.cliente_id}">${esc(ch.cliente)}</a></td>` : ''}
      <td>${esc(ch.banco || '')} <span class="cob-desc">nº ${esc(ch.numero || '')}</span></td>
      <td class="num"><b>${money(ch.importe, ch.moneda)}</b></td>
      <td>${formatDate(ch.fecha_vto)}</td>
      <td>${cuando(ch)}</td>
      <td class="pg-acciones">${acc}</td>
    </tr>`;
  }
  const cabecera = (conCliente) => `<thead><tr>
      ${conCliente ? '<th title="De qué cliente es el cheque. Tocá el nombre para abrir su cuenta.">Cliente</th>' : ''}
      <th title="Banco y número del cheque, como se cargaron con el pago.">Cheque</th>
      <th class="num" title="Importe del cheque.">Importe</th>
      <th title="Fecha desde la que el cheque se puede cobrar.">Se cobra el</th>
      <th title="En cartera: todavía no se cobró, la deuda sigue abierta. Acreditado: el banco lo pagó. Rebotó: el banco lo rechazó y la deuda sigue.">Estado</th>
      <th></th></tr></thead>`;

  async function cargarCartera() {
    const box = $('cheques-cartera');
    if (!box) return;
    try {
      const { cheques } = await api.cobranzas.cheques();
      box.classList.toggle('hidden', !cheques.length);
      if (!cheques.length) return;
      $('ch-n').textContent = cheques.length;
      const tot = {};
      cheques.forEach((c) => { tot[c.moneda] = r2((tot[c.moneda] || 0) + c.importe); });
      $('ch-total').textContent = Object.keys(tot).map((m) => money(tot[m], m)).join(' + ');
      $('ch-lista').innerHTML = `<div class="table-wrap"><table class="pg-tabla">${cabecera(true)}<tbody>${cheques.map((c) => filaCheque(c, true)).join('')}</tbody></table></div>`;
    } catch (e) { box.classList.add('hidden'); }
  }
  async function cargarChequesCliente() {
    const card = $('card-cheques');
    try {
      const { cheques } = await api.cobranzas.cheques(ficha.clienteId);
      card.classList.toggle('hidden', !cheques.length);
      const enCartera = cheques.filter((c) => c.estado === 'recibido').length;
      $('chc-n').textContent = enCartera ? `${enCartera} en cartera` : '';
      $('chc-lista').innerHTML = `<div class="table-wrap"><table class="pg-tabla">${cabecera(false)}<tbody>${cheques.map((c) => filaCheque(c, false)).join('')}</tbody></table></div>`;
    } catch (e) { card.classList.add('hidden'); }
  }

  document.addEventListener('click', async (e) => {
    const ba = e.target.closest('[data-ch-acredito]');
    const br = e.target.closest('[data-ch-reboto]');
    if (!ba && !br) return;
    const btn = ba || br;
    const cual = (btn.closest('tr') || {}).dataset ? btn.closest('tr').dataset.cual : '';
    try {
      if (ba) {
        const ok = await NovaUtils.confirmar(`¿El cheque ${cual} ya se acreditó en el banco?`, { ok: 'Sí, acreditó' });
        if (!ok) return;
        btn.disabled = true;
        const r = await api.cobranzas.acreditarCheque(ba.dataset.chAcredito);
        await recargar();
        if (r.falta_confirmar) NovaUtils.aviso('Cheque acreditado. El pago quedó listo para que lo confirme quien confirma pagos: recién ahí baja la deuda.');
      } else {
        const ok = await NovaUtils.confirmar(`¿Rebotó el cheque ${cual}? El pago se elimina y la deuda del cliente sigue abierta.`, { ok: 'Sí, rebotó', peligro: true });
        if (!ok) return;
        btn.disabled = true;
        const r = await api.cobranzas.rebotarCheque(br.dataset.chReboto);
        await recargar();
        if (r.otros_valores && r.otros_valores.length) {
          NovaUtils.aviso(`El pago tenía además ${r.otros_valores.map((v) => `${v.medio} ${money(v.importe, v.moneda)}`).join(' y ')}. Como se eliminó el pago completo, eso hay que volver a cargarlo.`);
        }
      }
    } catch (err) { btn.disabled = false; avisar(err.message || 'No se pudo guardar'); }
  });

  // ══ Nota de crédito desde la deuda ══════════════════════════════════════════════════
  let ncDeuda = null;
  const buscar = (id) => ['CF', 'SF'].flatMap((l) => (ficha && ficha.pend[l]) || []).find((x) => Number(x.id) === Number(id));
  const avisoGecom = () => (ficha && ficha.pend.manda_gecom ? 'Mientras se siga usando el GECOM, cargalo también ahí: la copia de cada noche vuelve a poner los saldos del GECOM.' : '');

  function abrirNc(id) {
    ncDeuda = buscar(id);
    if (!ncDeuda) return;
    $('nc-sobre').textContent = `${ref(ncDeuda)} del ${formatDate(ncDeuda.fecha)}`;
    $('nc-datos').textContent = `Importe ${money(ncDeuda.importe, ncDeuda.moneda)} · falta cobrar ${money(ncDeuda.saldo, ncDeuda.moneda)}`;
    $('nc-importe').value = Number(ncDeuda.saldo).toFixed(2);
    $('nc-importe-l').textContent = `Importe de la nota de crédito (${ncDeuda.moneda === 'ARS' ? 'pesos' : 'dólares'})`;
    $('nc-numero').value = ''; $('nc-motivo').value = ''; $('nc-error').textContent = '';
    $('nc-gecom').textContent = avisoGecom();
    pintarNc();
    $('modal-nc').classList.remove('hidden');
    $('nc-motivo').focus();
  }
  function pintarNc() {
    const imp = r2($('nc-importe').value);
    const queda = r2(ncDeuda.saldo - Math.min(imp, ncDeuda.saldo));
    const favor = r2(imp - Math.min(imp, ncDeuda.saldo));
    $('nc-resultado').textContent = !(imp > 0) ? '' : `Después de la nota de crédito va a faltar cobrar ${money(queda, ncDeuda.moneda)}${favor > 0.005 ? ` y quedan ${money(favor, ncDeuda.moneda)} a favor del cliente` : ''}.`;
  }
  const cerrarNc = () => $('modal-nc').classList.add('hidden');
  $('nc-importe').addEventListener('input', pintarNc);
  $('nc-cerrar').addEventListener('click', cerrarNc);
  $('nc-cancelar').addEventListener('click', cerrarNc);
  $('nc-guardar').addEventListener('click', async () => {
    const btn = $('nc-guardar');
    $('nc-error').textContent = '';
    if (!(r2($('nc-importe').value) > 0)) { $('nc-error').textContent = 'Escribí el importe de la nota de crédito.'; return; }
    if ($('nc-motivo').value.trim().length < 3) { $('nc-error').textContent = 'Escribí el motivo de la nota de crédito.'; return; }
    btn.disabled = true;
    try {
      await api.cobranzas.notaCredito(ncDeuda.id, { importe: r2($('nc-importe').value), motivo: $('nc-motivo').value, numero: $('nc-numero').value });
      cerrarNc();
      await recargar();
    } catch (e) { $('nc-error').textContent = e.message || 'No se pudo guardar la nota de crédito'; } finally { btn.disabled = false; }
  });

  // ══ Usar saldo a favor ══════════════════════════════════════════════════════════════
  let credito = null;
  let deudas = [];
  function abrirUsar(id) {
    credito = buscar(id);
    if (!credito) return;
    deudas = (ficha.pend[credito.libro] || []).filter((x) => ['FA', 'LQ', 'ND'].includes(x.tipo));
    $('us-credito').textContent = `${ref(credito)} del ${formatDate(credito.fecha)}`;
    $('us-disponible').textContent = money(credito.saldo, credito.moneda);
    $('us-error').textContent = '';
    $('us-gecom').textContent = avisoGecom();
    // Propuesta: de la deuda más vieja a la más nueva, hasta agotar el saldo a favor.
    let queda = r2(credito.saldo);
    $('us-deudas').innerHTML = deudas.map((d) => {
      const va = Math.min(queda, r2(d.saldo)); queda = r2(queda - va);
      return `<tr>
        <td>${formatDate(d.fecha)}</td>
        <td>${esc(ref(d))}</td>
        <td class="num">${money(d.saldo, d.moneda)}</td>
        <td class="num"><input type="number" class="us-imp" data-us="${d.id}" data-max="${d.saldo}" min="0" step="0.01" inputmode="decimal" value="${va > 0 ? va.toFixed(2) : ''}" aria-label="Cuánto se aplica a ${esc(ref(d))}"></td>
      </tr>`;
    }).join('');
    pintarUsar();
    $('modal-usar').classList.remove('hidden');
  }
  const elegido = () => [...document.querySelectorAll('#us-deudas .us-imp')].map((i) => ({ comprobante_id: Number(i.dataset.us), importe: r2(i.value), max: r2(i.dataset.max) })).filter((x) => x.importe > 0);
  function pintarUsar() {
    const tot = r2(elegido().reduce((a, x) => a + x.importe, 0));
    const queda = r2(credito.saldo - tot);
    $('us-total').textContent = `Se aplican ${money(tot, credito.moneda)}. ${queda >= -0.005 ? `Quedan ${money(Math.max(0, queda), credito.moneda)} a favor.` : `Es más de lo que hay a favor (sobran ${money(-queda, credito.moneda)}).`}`;
  }
  const cerrarUsar = () => $('modal-usar').classList.add('hidden');
  $('us-deudas').addEventListener('input', pintarUsar);
  $('us-cerrar').addEventListener('click', cerrarUsar);
  $('us-cancelar').addEventListener('click', cerrarUsar);
  $('us-guardar').addEventListener('click', async () => {
    const btn = $('us-guardar');
    const lista = elegido();
    $('us-error').textContent = '';
    if (!lista.length) { $('us-error').textContent = 'Escribí cuánto se aplica a cada deuda.'; return; }
    const pasada = lista.find((x) => x.importe > x.max + 0.005);
    if (pasada) { $('us-error').textContent = 'Una de las deudas recibe más de lo que falta cobrar.'; return; }
    if (r2(lista.reduce((a, x) => a + x.importe, 0)) > r2(credito.saldo) + 0.005) { $('us-error').textContent = 'Es más de lo que el cliente tiene a favor.'; return; }
    btn.disabled = true;
    try {
      await api.cobranzas.aplicarCredito(credito.id, lista.map(({ comprobante_id, importe }) => ({ comprobante_id, importe })));
      cerrarUsar();
      await recargar();
    } catch (e) { $('us-error').textContent = e.message || 'No se pudo aplicar el saldo a favor'; } finally { btn.disabled = false; }
  });

  async function cargarAplicaciones() {
    const card = $('card-aplicaciones');
    try {
      const { aplicaciones } = await api.cobranzas.aplicaciones(ficha.clienteId);
      card.classList.toggle('hidden', !aplicaciones.length);
      $('ap-lista').innerHTML = aplicaciones.map((a) => `<tr class="${a.deshecha_at ? 'anulado' : ''}">
        <td>${formatDate(String(a.creado_at).slice(0, 10))}<div class="cob-desc">${esc(a.usuario || '')}</div></td>
        <td>${esc(ref({ tipo: a.credito_tipo, numero: a.credito_numero }))}</td>
        <td>${esc(ref({ tipo: a.deuda_tipo, numero: a.deuda_numero }))} <span class="cob-desc">del ${formatDate(a.deuda_fecha)}</span></td>
        <td class="num"><b>${money(a.importe, a.moneda)}</b></td>
        <td class="pg-acciones">${a.deshecha_at ? `<span class="cob-desc">deshecho${a.deshecha_por ? ' por ' + esc(a.deshecha_por) : ''}</span>` : `<button class="pg-link-del" data-ap-deshacer="${a.id}" title="Vuelve la deuda y el saldo a favor a como estaban antes.">Deshacer</button>`}</td>
      </tr>`).join('');
    } catch (e) { card.classList.add('hidden'); }
  }

  document.addEventListener('click', async (e) => {
    const bn = e.target.closest('[data-nc]');
    const bu = e.target.closest('[data-usar]');
    const bd = e.target.closest('[data-ap-deshacer]');
    const ba = e.target.closest('[data-nc-anular]');
    if (ba) {
      const motivo = await NovaUtils.pedir('¿Por qué se anula esta nota de crédito? (la deuda vuelve a como estaba antes)');
      if (motivo === null) return undefined;
      ba.disabled = true;
      try { await api.cobranzas.anularNotaCredito(ba.dataset.ncAnular, motivo); await recargar(); } catch (err) { ba.disabled = false; avisar(err.message || 'No se pudo anular'); }
      return undefined;
    }
    if (bn) return abrirNc(bn.dataset.nc);
    if (bu) return abrirUsar(bu.dataset.usar);
    if (!bd) return undefined;
    const ok = await NovaUtils.confirmar('¿Deshacer? La deuda vuelve a quedar abierta por ese importe y el cliente recupera el saldo a favor.', { ok: 'Sí, deshacer', peligro: true });
    if (!ok) return undefined;
    bd.disabled = true;
    try { await api.cobranzas.deshacerAplicacion(bd.dataset.apDeshacer); await recargar(); } catch (err) { bd.disabled = false; avisar(err.message || 'No se pudo deshacer'); }
    return undefined;
  });

  window.addEventListener('cob:ficha', (e) => {
    ficha = e.detail;
    cargarChequesCliente();
    cargarAplicaciones();
  });
  window.addEventListener('cob:saldos', () => { ficha = null; cargarCartera(); });
  cargarCartera();
})();
