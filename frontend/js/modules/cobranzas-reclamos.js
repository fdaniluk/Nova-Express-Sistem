// Cobranzas — reclamos en la ficha del cliente (16/12/2026).
// Se anota cada reclamo (cuándo, por dónde, qué contestó, para cuándo prometió pagar) y queda
// la lista a la vista. No toca saldos. Se engancha a cobranzas.js por el evento 'cob:ficha'.
(function () {
  const api = window.NovaAPI;
  const { formatDate, hoyLocal } = window.NovaUtils;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MEDIO = { whatsapp: 'WhatsApp', telefono: 'Teléfono', mail: 'Mail', en_persona: 'En persona', otro: 'Otro' };
  let clienteId = null;
  let hayDeuda = false;

  async function cargar() {
    const tb = $('rc-lista');
    try {
      const { reclamos } = await api.cobranzas.reclamos(clienteId);
      const n = $('rc-n');
      n.textContent = reclamos.length; n.classList.toggle('hidden', !reclamos.length);
      if (!reclamos.length) { tb.innerHTML = '<tr><td colspan="6" class="empty">Todavía no se anotó ningún reclamo a este cliente</td></tr>'; return; }
      const hoy = hoyLocal();
      tb.innerHTML = reclamos.map((r, i) => {
        // Solo la promesa del último reclamo sigue "viva": si ya pasó y todavía debe, se marca.
        const vencida = i === 0 && hayDeuda && r.promesa_pago_fecha && r.promesa_pago_fecha < hoy;
        return `<tr>
          <td>${formatDate(r.fecha)}</td>
          <td>${esc(MEDIO[r.medio] || r.medio || '—')}</td>
          <td>${esc(r.texto || '—')}</td>
          <td>${esc(r.respuesta_cliente || '—')}</td>
          <td>${r.promesa_pago_fecha ? `<span class="${vencida ? 'rc-promesa-vencida' : ''}">${formatDate(r.promesa_pago_fecha)}${vencida ? ' · no cumplió' : ''}</span>` : '—'}</td>
          <td>${esc(r.usuario || '—')}</td>
        </tr>`;
      }).join('');
    } catch (e) {
      tb.innerHTML = '<tr><td colspan="6" class="empty">No se pudieron cargar los reclamos</td></tr>';
    }
  }

  function mostrarForm(ver) {
    $('rc-form').classList.toggle('hidden', !ver);
    $('rc-nuevo').classList.toggle('hidden', ver);
    $('rc-error').textContent = '';
    if (ver) {
      $('rc-form').reset();
      $('rc-fecha').value = hoyLocal(); $('rc-fecha').max = hoyLocal();
      $('rc-texto').focus();
    }
  }

  window.addEventListener('cob:ficha', (e) => {
    clienteId = e.detail.clienteId;
    const pend = e.detail.pend || {};
    hayDeuda = (Number(pend.saldo_cf) || 0) > 0.005 || (Number(pend.saldo_sf) || 0) > 0.005;
    mostrarForm(false);
    cargar();
  });
  $('rc-nuevo').addEventListener('click', () => mostrarForm(true));
  $('rc-cancelar').addEventListener('click', () => mostrarForm(false));
  $('rc-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = $('rc-guardar');
    btn.disabled = true; $('rc-error').textContent = '';
    try {
      await api.cobranzas.crearReclamo(clienteId, {
        fecha: $('rc-fecha').value, medio: $('rc-medio').value, texto: $('rc-texto').value,
        respuesta_cliente: $('rc-respuesta').value, promesa_pago_fecha: $('rc-promesa').value || null,
      });
      mostrarForm(false);
      await cargar();
    } catch (e) {
      $('rc-error').textContent = e.message || 'No se pudo guardar el reclamo';
    } finally { btn.disabled = false; }
  });
})();
