// Estado de cuenta para mandarle al cliente (16/12/2026). Ver pages/estado-cuenta.html.
(function () {
  const api = window.NovaAPI;
  const caja = document.getElementById('estado');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fARS = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 });
  const fUSD = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (n, moneda) => (moneda === 'ARS' ? fARS.format(Number(n) || 0) : 'US$ ' + fUSD.format(Number(n) || 0));
  const fecha = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  const hoy = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const TIPO = { FA: 'Factura', LQ: 'Liquidación', ND: 'Nota de débito', NC: 'Nota de crédito', AC: 'Pago a cuenta' };
  function comprobante(c) {
    if (c.tipo === 'LQ' && c.liquidacion_id) return `Liquidación ${c.liquidacion_id}`;
    const num = [c.punto_venta ? String(Number(c.punto_venta)).padStart(4, '0') : null, c.numero ? String(Number(c.numero)).padStart(8, '0') : null].filter(Boolean).join('-');
    return `${TIPO[c.tipo] || c.tipo}${c.letra ? ' ' + c.letra : ''}${num ? ' ' + num : ''}`;
  }

  function libro(titulo, nota, items, saldo, moneda, conPlazo) {
    if (!items.length) return '';
    let acum = 0;
    const filas = items.map((x) => {
      const cred = x.tipo === 'NC' || x.tipo === 'AC';
      acum += cred ? -x.saldo : x.saldo;
      return `<tr>
        <td>${fecha(x.fecha)}</td>
        <td>${esc(comprobante(x))}</td>
        <td class="num">${cred ? '-' : ''}${money(x.importe, moneda)}</td>
        <td class="num">${cred ? '-' : ''}${money(x.saldo, moneda)}</td>
        <td class="num">${money(acum, moneda)}</td>
        ${conPlazo ? `<td>${cred ? '' : fecha(x.vencimiento)}</td><td class="num">${!cred && x.mora_dias > 0 ? x.mora_dias : ''}</td>` : ''}
      </tr>`;
    }).join('');
    return `<h2>${titulo}</h2><p class="nota">${nota}</p>
      <table><thead><tr><th>Fecha</th><th>Comprobante</th><th class="num">Importe</th><th class="num">Saldo</th><th class="num">Acumulado</th>${conPlazo ? '<th>Vencimiento</th><th class="num">Días de mora</th>' : ''}</tr></thead>
      <tbody>${filas}</tbody></table>
      <div class="total"><span>${saldo < -0.005 ? 'Saldo a favor' : 'Total adeudado'}</span><b>${money(Math.abs(saldo), moneda)}</b></div>`;
  }

  async function armar() {
    const id = Number(new URLSearchParams(location.search).get('cliente'));
    if (!id) { caja.className = 'error'; caja.textContent = 'Falta indicar el cliente.'; return; }
    try {
      const [cli, pend, razones] = await Promise.all([
        api.clientes.obtener(id), api.cobranzas.pendientes(id),
        api.get(`/clientes/${id}/razones-sociales`).catch(() => null),
      ]);
      const c = cli.cliente || cli;
      const lista = Array.isArray(razones) ? razones : (razones && (razones.razones_sociales || razones.razones)) || [];
      const principal = lista.find((r) => r.principal) || lista[0] || null;
      const nombre = c.nombre || c.nombre_nova || `Cliente ${id}`;
      const conPlazo = Number(c.plazo_pago_dias) > 0;
      const cuerpo = libro('Facturas', 'Importes en pesos.', pend.CF, pend.saldo_cf, 'ARS', conPlazo)
        + libro('Liquidaciones', 'Importes en dólares.', pend.SF, pend.saldo_sf, 'USD', conPlazo);
      document.title = `Estado de cuenta ${nombre} ${fecha(hoy()).replace(/\//g, '-')}`;
      caja.className = 'hoja';
      caja.innerHTML = `
        <div class="cab">
          <img src="/assets/logos/nova.svg" alt="Nova Express">
          <div class="der">
            <div class="etq">Estado de cuenta</div>
            <h1>${esc(nombre)}</h1>
            ${principal && principal.cuit ? `<div class="sub">${principal.razon_social && principal.razon_social !== nombre ? esc(principal.razon_social) + ' · ' : ''}CUIT ${esc(principal.cuit)}</div>` : ''}
            <div class="sub">Al ${fecha(hoy())}</div>
          </div>
        </div>
        <div class="filete"></div>
        ${cuerpo || '<p>No hay comprobantes pendientes de pago a la fecha.</p>'}
        <div class="pie"><span>Nova Express · Courier internacional · Buenos Aires, Argentina</span><span>Comprobantes pendientes de pago al ${fecha(hoy())}</span></div>`;
    } catch (e) {
      caja.className = 'error'; caja.textContent = e.message || 'No se pudo armar el estado de cuenta.';
    }
  }

  document.getElementById('ec-imprimir').addEventListener('click', () => window.print());
  document.getElementById('ec-cerrar').addEventListener('click', () => window.close());
  armar();
})();
