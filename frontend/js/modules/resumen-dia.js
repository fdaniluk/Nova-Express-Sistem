// Resumen del día (16/12/2026, pedido de Felipe para Marcelo): la pantalla que abre el
// aviso de las 19:00. Un día por vez, con flechas para ir al anterior y al siguiente.
// Los datos salen de /api/resumen-dia (los mismos números del Dashboard).
(function () {
  const alertBox = document.getElementById('alert-box');
  const cont = document.getElementById('rd');
  const $ = (id) => document.getElementById(id);
  const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const ESTADOS = {
    sin_confirmar: 'Sin confirmar', confirmado: 'Confirmado', en_camioneta: 'En camioneta',
    en_deposito: 'En depósito', entregado: 'Entregado',
  };
  let fecha = null;
  let hoy = null;

  const aFecha = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d); };
  const aYmd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const mover = (ymd, n) => { const d = aFecha(ymd); d.setDate(d.getDate() + n); return aYmd(d); };
  const num = (n, dec = 1) => (Number(n) || 0).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: dec });
  const usd = (n, dec = 2) => (n == null ? '—' : `USD ${(Number(n) || 0).toLocaleString('es-AR', { minimumFractionDigits: dec, maximumFractionDigits: dec })}`);
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function tituloFecha(ymd) {
    const d = aFecha(ymd);
    const base = `${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]}`;
    return ymd === hoy ? `Hoy · ${base}` : base;
  }

  function pintar(r) {
    hoy = r.hoy; fecha = r.fecha;
    $('rd-fecha-txt').textContent = tituloFecha(fecha);
    $('rd-fecha').value = fecha; $('rd-fecha').max = hoy;
    $('rd-sig').disabled = fecha >= hoy;

    const p = r.pickups;
    $('rd-pk-total').textContent = p.total;
    $('rd-pk-lev').textContent = p.levantados;
    $('rd-pk-dep').textContent = p.en_deposito;
    $('rd-pk-pend').textContent = p.pendientes;
    $('rd-pk-pend-caja').classList.toggle('rd-tarjeta-alerta', p.pendientes > 0);

    const d = r.dia; const m = r.mes;
    $('rd-envios').textContent = d.envios;
    $('rd-kg').textContent = num(d.kg);
    const sp = $('rd-sin-precio');
    sp.hidden = !d.sin_precio;
    if (d.sin_precio) sp.textContent = `${d.sin_precio} ${d.sin_precio === 1 ? 'envío no tiene' : 'envíos no tienen'} precio cargado todavía: no ${d.sin_precio === 1 ? 'entra' : 'entran'} en la cuenta por kilo.`;
    $('rd-compra-kg').textContent = usd(d.compra_kg);
    $('rd-venta-kg').textContent = usd(d.venta_kg);
    $('rd-dejo-kg').textContent = usd(d.dejo_kg);

    $('rd-mes-th').textContent = `${MESES[aFecha(fecha).getMonth()].replace(/^./, (c) => c.toUpperCase())} al ${aFecha(fecha).getDate()}`;
    document.querySelector('.rd-tabla thead th:nth-child(2)').textContent = fecha === hoy ? 'Hoy' : 'Ese día';
    const fila = (id, a, b) => { $(`rd-t-${id}-d`).textContent = a; $(`rd-t-${id}-m`).textContent = b; };
    fila('env', d.envios, m.envios);
    fila('kg', num(d.kg), num(m.kg));
    fila('ck', usd(d.compra_kg), usd(m.compra_kg));
    fila('vk', usd(d.venta_kg), usd(m.venta_kg));
    fila('dk', usd(d.dejo_kg), usd(m.dejo_kg));
    fila('v', usd(d.venta, 0), usd(m.venta, 0));
    fila('d', usd(d.dejo, 0), usd(m.dejo, 0));

    $('rd-clientes-bloque').hidden = !r.clientes.length;
    $('rd-clientes').innerHTML = r.clientes.map((c) =>
      `<tr><td>${esc(c.nombre)}</td><td>${c.envios}</td><td>${num(c.kg)}</td><td>${usd(c.venta, 0)}</td></tr>`).join('');

    $('rd-lista-bloque').hidden = !p.lista.length;
    $('rd-lista').innerHTML = p.lista.map((x) => `
      <li class="rd-item rd-est-${x.estado}">
        <div class="rd-item-txt">
          <strong>${esc(x.cliente)}</strong>
          <span>${esc([x.direccion, x.horario, x.chofer].filter(Boolean).join(' · '))}</span>
        </div>
        <span class="rd-chip">${ESTADOS[x.estado] || x.estado}</span>
      </li>`).join('');

    cont.hidden = false;
  }

  async function cargar(ymd) {
    try {
      const r = await NovaAPI.get('/resumen-dia' + (ymd ? `?fecha=${ymd}` : ''));
      pintar(r);
      history.replaceState(null, '', `${location.pathname}?fecha=${r.fecha}`);
    } catch (e) {
      NovaUtils.showAlert(alertBox, e.message);
    }
  }

  $('rd-ant').addEventListener('click', () => cargar(mover(fecha, -1)));
  $('rd-sig').addEventListener('click', () => { if (fecha < hoy) cargar(mover(fecha, 1)); });
  $('rd-fecha').addEventListener('change', (e) => { if (e.target.value) cargar(e.target.value); });
  $('rd-fecha-btn').addEventListener('click', () => {
    const i = $('rd-fecha');
    if (i.showPicker) { try { i.showPicker(); return; } catch (e) { /* sigue */ } }
    i.focus(); i.click();
  });

  const inicial = new URLSearchParams(location.search).get('fecha');
  cargar(/^\d{4}-\d{2}-\d{2}$/.test(inicial || '') ? inicial : null);
})();
