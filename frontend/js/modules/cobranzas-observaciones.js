// Cobranzas — observaciones de gestión en la ficha del cliente (16/12/2026).
// Notas libres de administración: se anotan, quedan con fecha y quién, y cuando ya se
// atendieron se marcan como hechas. No se borran y no tocan saldos.
(function () {
  const api = window.NovaAPI;
  const { formatDate } = window.NovaUtils;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cuando = (ts) => (ts ? `${formatDate(String(ts).slice(0, 10))} ${String(ts).slice(11, 16)}` : '');
  let clienteId = null;

  async function cargar() {
    const ul = $('ob-lista');
    try {
      const { observaciones } = await api.cobranzas.observaciones(clienteId);
      const abiertas = observaciones.filter((o) => !o.resuelta_at).length;
      const n = $('ob-n');
      n.textContent = abiertas; n.classList.toggle('hidden', !abiertas);
      if (!observaciones.length) { ul.innerHTML = '<li class="empty">Todavía no hay observaciones de este cliente</li>'; return; }
      ul.innerHTML = observaciones.map((o) => `<li class="${o.resuelta_at ? 'hecha' : ''}" data-id="${o.id}">
        <div class="ob-cuerpo">
          <div class="ob-txt">${esc(o.texto)}</div>
          <div class="ob-meta">${esc(cuando(o.creado_at))}${o.usuario ? ' · ' + esc(o.usuario) : ''}${o.resuelta_at ? ` · hecha el ${esc(cuando(o.resuelta_at))}${o.resuelta_por ? ' por ' + esc(o.resuelta_por) : ''}` : ''}</div>
        </div>
        <label class="ob-check"><input type="checkbox" data-hecha="${o.id}" ${o.resuelta_at ? 'checked' : ''}> Hecha</label>
      </li>`).join('');
    } catch (e) {
      ul.innerHTML = '<li class="empty">No se pudieron cargar las observaciones</li>';
    }
  }

  window.addEventListener('cob:ficha', (e) => {
    clienteId = e.detail.clienteId;
    $('ob-form').reset(); $('ob-error').textContent = '';
    cargar();
  });
  $('ob-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = $('ob-guardar');
    $('ob-error').textContent = '';
    if (!$('ob-texto').value.trim()) { $('ob-error').textContent = 'Escribí la observación antes de anotarla.'; return; }
    btn.disabled = true;
    try {
      await api.cobranzas.crearObservacion(clienteId, $('ob-texto').value);
      $('ob-form').reset();
      await cargar();
    } catch (e) {
      $('ob-error').textContent = e.message || 'No se pudo guardar la observación';
    } finally { btn.disabled = false; }
  });
  $('ob-lista').addEventListener('change', async (ev) => {
    const id = ev.target.dataset.hecha;
    if (!id) return;
    try { await api.cobranzas.marcarObservacion(Number(id), ev.target.checked); } catch (e) { $('ob-error').textContent = e.message || 'No se pudo guardar'; }
    cargar();
  });
})();
