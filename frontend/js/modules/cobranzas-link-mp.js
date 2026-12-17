// Cobranzas — link de pago de Mercado Pago con el monto cargado (17/12/2026).
// Desde la cuenta del cliente: propone lo que debe, arma el link y deja copiarlo o mandarlo
// por WhatsApp. El cobro entra después por "Pagos que entraron" (no aplica nada solo).
(function () {
  const api = window.NovaAPI;
  const { formatDate } = window.NovaUtils;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fARS = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 });
  const fNum = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const usd = (n) => 'US$ ' + fNum.format(Number(n) || 0);
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const ESTADO = { pagado: '<span class="badge pg-est-ok">Pagado</span>', pendiente: '<span class="badge pg-est-pend">Sin pagar</span>', vencido: '<span class="badge badge-origen">Vencido</span>' };
  let ficha = null;
  let datos = null;
  let libro = 'CF';
  let ultimo = null;

  const totalArs = () => (libro === 'CF' ? r2($('lk-importe').value) : r2((Number($('lk-importe').value) || 0) * (Number($('lk-tc').value) || 0)));
  const mensaje = (l) => `Hola, te paso el link para pagarle a Nova Express ${fARS.format(l.importe_ars)} por Mercado Pago: ${l.url} (vence el ${formatDate(l.vence)}).`;

  function pintarLibro() {
    document.querySelectorAll('#lk-libro button').forEach((b) => b.classList.toggle('active', b.dataset.libro === libro));
    const d = datos[libro];
    $('lk-importe-l').textContent = libro === 'CF' ? 'Cuánto se cobra (pesos)' : 'Cuánto se cobra (dólares)';
    $('lk-importe').value = d.saldo > 0 ? d.saldo.toFixed(2) : '';
    $('lk-tc-g').classList.toggle('hidden', libro !== 'SF');
    if (libro === 'SF') $('lk-tc').value = d.tc || '';
    const debe = libro === 'CF' ? fARS.format(d.saldo) : usd(d.saldo);
    $('lk-nota').textContent = (d.saldo > 0 ? `Hoy debe ${debe} ${libro === 'CF' ? 'con factura' : 'sin factura'}. Se puede cambiar el importe para cobrar solo una parte.` : `No tiene deuda ${libro === 'CF' ? 'con factura' : 'sin factura'}. Igual se puede armar un link por el importe que escribas.`)
      + (libro === 'SF' ? (d.tc ? ` Tipo de cambio del ${formatDate(d.tc_fecha)}.` : ' No hay tipo de cambio cargado: escribilo a mano.') : '')
      + ` El link vence a los ${datos.dias_vigencia} días.`;
    pintarTotal();
  }
  function pintarTotal() { const t = totalArs(); $('lk-total').textContent = t > 0 ? fARS.format(t) : '—'; }

  function pintarAnteriores() {
    const l = datos.links || [];
    $('lk-anteriores-box').classList.toggle('hidden', !l.length);
    $('lk-anteriores').innerHTML = l.map((x) => `<tr>
      <td>${formatDate(String(x.creado_at).slice(0, 10))}</td><td>${esc(x.creado_por || '—')}</td>
      <td class="num">${fARS.format(x.importe_ars)}${x.libro === 'SF' ? `<div class="cob-desc">${usd(x.importe)} a ${fNum.format(x.tc)}</div>` : ''}</td>
      <td>${ESTADO[x.estado] || ''}${x.estado === 'pendiente' ? `<div class="cob-desc">vence el ${formatDate(x.vence)}</div>` : ''}</td>
      <td>${x.estado === 'pendiente' ? `<button type="button" class="btn btn-secondary btn-sm" data-lk-copiar="${x.id}">Copiar link</button>` : ''}</td>
    </tr>`).join('');
  }

  function mostrarListo(l) {
    ultimo = l;
    $('lk-listo').classList.toggle('hidden', !l);
    if (!l) return;
    $('lk-listo-monto').textContent = fARS.format(l.importe_ars);
    $('lk-listo-vence').textContent = formatDate(l.vence);
    $('lk-url').value = l.url;
    const tel = String(datos.whatsapp || '').replace(/\D/g, '');
    $('lk-whatsapp').href = `https://wa.me/${tel}?text=${encodeURIComponent(mensaje(l))}`;
    $('lk-copiado').textContent = '';
  }

  async function copiar(texto, aviso) {
    try { await navigator.clipboard.writeText(texto); } catch (e) { $('lk-url').select(); document.execCommand('copy'); }
    $('lk-copiado').textContent = aviso;
  }

  async function abrir() {
    if (!ficha) return;
    $('lk-cliente').textContent = ficha.nombre;
    $('lk-error').textContent = '';
    mostrarListo(null);
    try {
      datos = await api.cobranzas.linkPago(ficha.clienteId);
    } catch (e) { window.NovaUtils.showAlert($('alert-box'), e.message || 'No se pudo abrir'); return; }
    $('lk-sin-conectar').classList.toggle('hidden', datos.configurado);
    $('lk-form').classList.toggle('hidden', !datos.configurado);
    $('lk-generar').classList.toggle('hidden', !datos.configurado);
    libro = datos.CF.saldo > 0 || !(datos.SF.saldo > 0) ? 'CF' : 'SF';
    pintarLibro(); pintarAnteriores();
    $('modal-link').classList.remove('hidden');
  }
  const cerrar = () => $('modal-link').classList.add('hidden');

  window.addEventListener('cob:ficha', (e) => { ficha = e.detail; $('btn-link-mp').classList.remove('hidden'); });
  window.addEventListener('cob:saldos', () => { ficha = null; });
  $('btn-link-mp').addEventListener('click', abrir);
  $('lk-cerrar').addEventListener('click', cerrar);
  $('lk-cancelar').addEventListener('click', cerrar);
  $('lk-libro').addEventListener('click', (e) => { const b = e.target.closest('button[data-libro]'); if (b) { libro = b.dataset.libro; pintarLibro(); } });
  ['lk-importe', 'lk-tc'].forEach((id) => $(id).addEventListener('input', pintarTotal));
  $('lk-generar').addEventListener('click', async () => {
    const btn = $('lk-generar');
    $('lk-error').textContent = '';
    if (!(totalArs() > 0)) { $('lk-error').textContent = libro === 'SF' ? 'Escribí el importe en dólares y el tipo de cambio.' : 'Escribí el importe a cobrar.'; return; }
    btn.disabled = true; btn.textContent = 'Armando…';
    try {
      const l = await api.cobranzas.crearLinkPago(ficha.clienteId, { libro, importe: Number($('lk-importe').value), tc: libro === 'SF' ? Number($('lk-tc').value) : null });
      datos.links = [l].concat(datos.links || []);
      mostrarListo(l); pintarAnteriores();
    } catch (e) {
      $('lk-error').textContent = e.message || 'No se pudo armar el link';
    } finally { btn.disabled = false; btn.textContent = 'Armar link'; }
  });
  $('lk-copiar').addEventListener('click', () => copiar(ultimo.url, 'Link copiado.'));
  $('lk-copiar-msj').addEventListener('click', () => copiar(mensaje(ultimo), 'Mensaje copiado.'));
  $('lk-anteriores').addEventListener('click', (e) => {
    const b = e.target.closest('[data-lk-copiar]');
    if (!b) return;
    const l = (datos.links || []).find((x) => String(x.id) === b.dataset.lkCopiar);
    if (l) { copiar(l.url, ''); b.textContent = 'Copiado'; }
  });
})();
