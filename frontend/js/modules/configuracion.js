(function () {
  const alertBox = document.getElementById('alert-box');

  function diasDesde(fechaStr) {
    if (!fechaStr) return null;
    const diff = Date.now() - new Date(fechaStr).getTime();
    return Math.floor(diff / 86400000);
  }

  async function loadFuel() {
    const configs = await NovaAPI.configuracion.fuel();
    const container = document.getElementById('fuel-cards');
    let avisos = 0;
    container.innerHTML = configs.map((c) => {
      const dias = diasDesde(c.fecha_actualizacion);
      const alertClass = dias >= 14 ? 'fuel-card--danger' : dias >= 7 ? 'fuel-card--warn' : '';
      const alertMsg = dias >= 14
        ? `Hace ${dias} días — actualizar urgente`
        : dias >= 7
        ? `Hace ${dias} días — verificar`
        : dias !== null ? `Hace ${dias} día${dias === 1 ? '' : 's'}` : '';
      // El Fuel Nova es el nuestro y el que se aplica por defecto al cargar un envio, asi
      // que se distingue de los otros dos: los del courier son lo que NOS cobran a nosotros.
      const esNova = c.courier === 'NOVA';
      const titulo = esNova ? 'Fuel Nova' : `Fuel ${c.courier}`;
      const bajada = esNova
        ? 'El que le cobramos al cliente. Es el que viene elegido por defecto al cargar un envio.'
        : `Lo que nos cobra ${c.courier}.`;
      // Sin cargar nunca, el fuel de Nova queda en 0 y eso NO puede pasar desapercibido:
      // un envio cotizado sin combustible se ve razonable y sale mal cobrado.
      const sinCargar = esNova && !Number(c.fuel_pct);
      const clase = sinCargar ? 'fuel-card--danger' : alertClass;
      if (clase === 'fuel-card--danger') avisos++;
      return `
      <div class="fuel-card fuel-card--${c.courier.toLowerCase()} ${clase}${esNova ? ' fuel-card--nova' : ''}" data-courier="${c.courier}">
        <h4>${titulo}${esNova ? ' <span class="cfg-chip">se cobra al cliente</span>' : ''}</h4>
        <div class="current">${c.fuel_pct} %</div>
        <p class="fuel-age">${sinCargar ? 'SIN CARGAR — los envios nuevos se estan cotizando sin combustible' : alertMsg}</p>
        <p class="hint">${bajada} Actualizado: ${c.fecha_actualizacion ? NovaUtils.formatDate(c.fecha_actualizacion.slice(0, 10)) : 'nunca'}.</p>
        <div class="fuel-fila">
          <!-- Texto, no number (05/10/2026): con step="0.1" el navegador rechazaba 31,75 y con
               la coma devolvía vacío. Se acepta cualquier número, con coma o con punto. -->
          <input type="text" inputmode="decimal" class="fuel-input" value="${c.fuel_pct}" placeholder="ej. 31,75" aria-label="Nuevo % fuel">
          <span class="cfg-unidad">%</span>
          <button type="button" class="btn btn-coral btn-sm btn-save-fuel">Guardar</button>
        </div>
      </div>`;
    }).join('');
    // Contador en la pestaña y en la cabecera: cuántos fuel hay que mirar.
    const badge = document.getElementById('cfg-fuel-badge');
    if (badge) { badge.textContent = avisos; badge.classList.toggle('hidden', avisos === 0); }
    const pill = document.getElementById('cfg-avisos');
    if (pill) { pill.textContent = avisos ? `${avisos} fuel para actualizar` : ''; pill.classList.toggle('hidden', avisos === 0); }

    container.querySelectorAll('.btn-save-fuel').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const card = btn.closest('.fuel-card');
        const courier = card.dataset.courier;
        const crudo = String(card.querySelector('.fuel-input').value).trim().replace(',', '.');
        const fuel_pct = Math.round(parseFloat(crudo) * 100) / 100;
        if (crudo === '' || !Number.isFinite(fuel_pct)) {
          NovaUtils.showAlert(alertBox, 'Escribí un número para el fuel (por ejemplo 31,75).', 'error');
          return;
        }
        try {
          await NovaAPI.configuracion.actualizarFuel(courier, fuel_pct);
          NovaUtils.showAlert(alertBox,
            `${courier === 'NOVA' ? 'Fuel Nova' : 'Fuel ' + courier} actualizado a ${fuel_pct}%`,
            'success');
          loadFuel();
        } catch (err) {
          NovaUtils.showAlert(alertBox, err.message, 'error');
        }
      });
    });

    const hist = await NovaAPI.configuracion.historialFuel();
    const tbody = document.getElementById('fuel-hist-body');
    const nFuel = document.getElementById('fuel-hist-n');
    if (nFuel) nFuel.textContent = hist.length ? `(${hist.length})` : '';
    tbody.innerHTML = hist.length
      ? hist.map((h) => `<tr>
          <td>${h.fecha_cambio}</td>
          <td>${courierChip(h.courier)}</td>
          <td class="num">${h.fuel_pct_anterior} %</td>
          <td class="num">${h.fuel_pct_nuevo} %</td>
        </tr>`).join('')
      : '<tr><td colspan="4" class="empty">Sin cambios registrados</td></tr>';
  }

  async function loadUmbral() {
    const umbrales = await NovaAPI.configuracion.umbral();
    const container = document.getElementById('umbral-cards');
    container.innerHTML = umbrales.map((c) => `
      <div class="fuel-card fuel-card--${String(c.courier).toLowerCase()}" data-courier="${c.courier}">
        <h4>${courierChip(c.courier)}</h4>
        <div class="current">${c.ganancia_minima_pct} %</div>
        <div class="fuel-fila">
          <input type="number" class="umbral-input" step="1" min="0" value="${c.ganancia_minima_pct}" aria-label="Ganancia mínima ${c.courier}">
          <span class="cfg-unidad">%</span>
          <button type="button" class="btn btn-coral btn-sm btn-save-umbral">Guardar</button>
        </div>
      </div>`).join('');

    container.querySelectorAll('.btn-save-umbral').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const card = btn.closest('.fuel-card');
        const courier = card.dataset.courier;
        const ganancia_minima_pct = parseFloat(card.querySelector('.umbral-input').value);
        try {
          await NovaAPI.configuracion.actualizarUmbral(courier, ganancia_minima_pct);
          NovaUtils.showAlert(alertBox, `Umbral de ganancia ${courier} actualizado a ${ganancia_minima_pct}%`, 'success');
          loadUmbral();
        } catch (err) {
          NovaUtils.showAlert(alertBox, err.message, 'error');
        }
      });
    });

    const umbralHist = await NovaAPI.configuracion.historialUmbral();
    const umbralTbody = document.getElementById('umbral-hist-body');
    const nUmb = document.getElementById('umbral-hist-n');
    if (nUmb) nUmb.textContent = umbralHist.length ? `(${umbralHist.length})` : '';
    umbralTbody.innerHTML = umbralHist.length
      ? umbralHist.map((h) => `<tr>
          <td>${h.fecha_cambio}</td>
          <td>${courierChip(h.courier)}</td>
          <td class="num">${h.ganancia_pct_anterior} %</td>
          <td class="num">${h.ganancia_pct_nuevo} %</td>
        </tr>`).join('')
      : '<tr><td colspan="4" class="empty">Sin cambios registrados</td></tr>';
  }

  async function loadTolerancias() {
    const tolerancias = await NovaAPI.configuracion.tolerancias();
    const container = document.getElementById('tolerancia-cards');
    container.innerHTML = tolerancias.map((c) => `
      <div class="fuel-card fuel-card--${String(c.courier).toLowerCase()}" data-courier="${c.courier}">
        <h4>${courierChip(c.courier)}</h4>
        <div class="tol-inputs">
          <label class="tol-fila"><span>Costo: desde</span><input type="number" class="tol-costo" step="0.1" min="0" max="100" value="${c.tolerancia_costo_pct}"><span class="cfg-unidad">%</span></label>
          <label class="tol-fila"><span>o desde</span><input type="number" class="tol-costo-usd" step="1" min="0" value="${c.tolerancia_costo_usd}"><span class="cfg-unidad">USD</span></label>
          <label class="tol-fila"><span>Peso: desde</span><input type="number" class="tol-peso" step="0.1" min="0" max="100" value="${c.tolerancia_peso_pct}"><span class="cfg-unidad">%</span></label>
          <label class="tol-fila"><span>o desde</span><input type="number" class="tol-peso-kg" step="0.1" min="0" value="${c.tolerancia_peso_kg}"><span class="cfg-unidad">kg</span></label>
        </div>
        <button type="button" class="btn btn-coral btn-sm btn-save-tol" style="margin-top:.6rem">Guardar</button>
      </div>`).join('');

    container.querySelectorAll('.btn-save-tol').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const card = btn.closest('.fuel-card');
        const courier = card.dataset.courier;
        const peso = parseFloat(card.querySelector('.tol-peso').value);
        const costo = parseFloat(card.querySelector('.tol-costo').value);
        const costoUsd = parseFloat(card.querySelector('.tol-costo-usd').value);
        const pesoKg = parseFloat(card.querySelector('.tol-peso-kg').value);
        try {
          await NovaAPI.configuracion.actualizarTolerancias(courier, peso, costo, costoUsd, pesoKg);
          NovaUtils.showAlert(alertBox, `Tolerancias ${courier} actualizadas (costo ${costo}% o ${costoUsd} USD · peso ${peso}% o ${pesoKg} kg)`, 'success');
          loadTolerancias();
        } catch (err) {
          NovaUtils.showAlert(alertBox, err.message, 'error');
        }
      });
    });
  }

  // Fecha de corte del control (07/09): desde cuándo el panel de salud y las bandejas de
  // Facturas destacan cosas. Un solo click guarda (regla siete: sin dos pasos).
  async function loadCorte() {
    const r = await NovaAPI.configuracion.corte();
    const actual = document.getElementById('corte-actual');
    const input = document.getElementById('corte-input');
    if (!actual || !input) return;
    actual.textContent = NovaUtils.formatDate(r.fecha_corte_control);
    input.value = r.fecha_corte_control;
    const btn = document.getElementById('btn-corte-guardar');
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', async () => {
      const v = input.value;
      if (!v) { NovaUtils.showAlert(alertBox, 'Elegí una fecha', 'error'); return; }
      btn.disabled = true;
      try {
        const res = await NovaAPI.configuracion.actualizarCorte(v);
        actual.textContent = NovaUtils.formatDate(res.fecha_corte_control);
        input.value = res.fecha_corte_control;
        NovaUtils.showAlert(alertBox, `Desde ahora el control arranca el ${NovaUtils.formatDate(res.fecha_corte_control)}.`, 'success');
      } catch (err) {
        input.value = r.fecha_corte_control;   // si falla, el control vuelve a lo guardado
        NovaUtils.showAlert(alertBox, err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // Próximo Nº de proforma (10/09): el que el sistema pone al emitir una guía sin número.
  async function loadProforma() {
    const actual = document.getElementById('proforma-actual');
    const input = document.getElementById('proforma-input');
    if (!actual || !input) return;
    const r = await NovaAPI.configuracion.proforma();
    actual.textContent = String(r.proforma_proximo);
    input.value = r.proforma_proximo;
    const btn = document.getElementById('btn-proforma-guardar');
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', async () => {
      const n = Number(input.value);
      if (!Number.isInteger(n) || n <= 0) { NovaUtils.showAlert(alertBox, 'Poné un número entero mayor que cero', 'error'); return; }
      btn.disabled = true;
      try {
        const res = await NovaAPI.configuracion.actualizarProforma(n);
        actual.textContent = String(res.proforma_proximo);
        input.value = res.proforma_proximo;
        NovaUtils.showAlert(alertBox, `La próxima proforma sin número va a ser la ${res.proforma_proximo}.`, 'success');
      } catch (err) {
        input.value = r.proforma_proximo;
        NovaUtils.showAlert(alertBox, err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // Margen objetivo del dashboard (10/09): la línea punteada de "Margen por mes".
  async function loadMargen() {
    const actual = document.getElementById('margen-actual');
    const input = document.getElementById('margen-input');
    if (!actual || !input) return;
    const r = await NovaAPI.configuracion.margenObjetivo();
    const pintar = (v) => { actual.textContent = v == null ? 'sin línea' : `${v}%`; input.value = v == null ? '' : v; };
    pintar(r.margen_objetivo_pct);
    const btn = document.getElementById('btn-margen-guardar');
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', async () => {
      const raw = input.value.trim();
      btn.disabled = true;
      try {
        const res = await NovaAPI.configuracion.actualizarMargenObjetivo(raw === '' ? null : Number(raw));
        pintar(res.margen_objetivo_pct);
        NovaUtils.showAlert(alertBox, res.margen_objetivo_pct == null ? 'El dashboard queda sin línea de objetivo.' : `El dashboard va a marcar el objetivo de ${res.margen_objetivo_pct}%.`, 'success');
      } catch (err) {
        pintar(r.margen_objetivo_pct);
        NovaUtils.showAlert(alertBox, err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  // Cotizador de la web pública (11/12/2026): la ganancia con la que cotiza la web y una
  // prueba que calcula lo mismo que vería un visitante.
  async function loadCotizadorWeb() {
    const actual = document.getElementById('web-actual');
    const detalle = document.getElementById('web-detalle');
    const input = document.getElementById('web-ganancia-input');
    const input2050 = document.getElementById('web-ganancia-20-50-input');
    const inputMas50 = document.getElementById('web-ganancia-mas-50-input');
    if (!actual || !input) return;
    const esc = NovaUtils.escapeHtml || ((s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch])));
    const coma = (n) => String(n).replace('.', ',');
    const usd = (n) => Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    // La ganancia va por tramos de peso facturable (21/12/2026). Si los tres tramos dan lo
    // mismo se dice como una sola ganancia.
    const resumen = (e) => {
      const g1 = e.ganancia_pct;
      const g2 = e.ganancia_20_50_pct == null ? g1 : e.ganancia_20_50_pct;
      const g3 = e.ganancia_mas_50_pct == null ? g1 : e.ganancia_mas_50_pct;
      if (g1 === g2 && g1 === g3) return `${coma(g1)} % de ganancia`;
      return `${coma(g1)} % hasta 20 kg, ${coma(g2)} % de 20 a 50 kg y ${coma(g3)} % en más de 50 kg`;
    };
    const escritas = () => {
      const v = (el) => (el && el.value.trim() !== '' ? el.value.trim() : null);
      return { ganancia_pct: v(input), ganancia_20_50_pct: v(input2050), ganancia_mas_50_pct: v(inputMas50) };
    };
    let estado = await NovaAPI.configuracion.cotizadorWeb();
    const pintar = (e) => {
      estado = e;
      actual.textContent = e.encendido ? `encendido, con ${resumen(e)}` : 'apagado (sin ganancia definida)';
      input.value = e.ganancia_pct == null ? '' : coma(e.ganancia_pct);
      if (input2050) input2050.value = e.ganancia_20_50_pct == null ? '' : coma(e.ganancia_20_50_pct);
      if (inputMas50) inputMas50.value = e.ganancia_mas_50_pct == null ? '' : coma(e.ganancia_mas_50_pct);
      detalle.textContent = `Consultas de hoy: ${e.consultas_hoy} de ${e.tope_diario}. Cada visitante puede hacer ${e.tope_por_hora} por hora. `
        + `Cotiza solo hasta ${e.maximos.bultos} bultos, ${e.maximos.kg_por_bulto} kg por bulto y ${e.maximos.kg_totales} kg en total; más que eso responde "consultanos por WhatsApp".`;
    };
    pintar(estado);
    const lista = document.getElementById('web-p-paises');
    if (lista && !lista.children.length) lista.innerHTML = (estado.paises || []).map((p) => `<option value="${esc(p)}"></option>`).join('');

    const btn = document.getElementById('btn-web-guardar');
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await NovaAPI.configuracion.actualizarCotizadorWeb(escritas());
        pintar(res);
        NovaUtils.showAlert(alertBox, res.encendido
          ? `El cotizador de la web queda encendido con ${resumen(res)}.`
          : 'El cotizador de la web queda apagado.', 'success');
      } catch (err) {
        pintar(estado);
        NovaUtils.showAlert(alertBox, err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });

    const btnProbar = document.getElementById('btn-web-probar');
    const salida = document.getElementById('web-p-resultado');
    const val = (id) => document.getElementById(id).value.trim();
    btnProbar.addEventListener('click', async () => {
      btnProbar.disabled = true;
      try {
        const r = await NovaAPI.configuracion.probarCotizadorWeb({
          ...escritas(),
          tipo: val('web-p-tipo'),
          pais: val('web-p-pais'),
          valor_declarado: val('web-p-valor') === '' ? '0' : val('web-p-valor'),
          bultos: [{ peso: val('web-p-peso'), largo: val('web-p-largo'), ancho: val('web-p-ancho'), alto: val('web-p-alto') }],
        });
        const resp = r.respuesta;
        const sinGuardar = r.ganancia_guardada == null || Number(r.ganancia_guardada) !== Number(r.ganancia_pct);
        const cabecera = `Con ${coma(r.ganancia_pct)} % de ganancia${sinGuardar ? ' (sin guardar)' : ''}${r.interno.fuel_pct == null ? '' : ` y Fuel Nova ${coma(r.interno.fuel_pct)} %`}`;
        let html;
        if (resp.ok) {
          const precios = resp.opciones.map((o) => `<span class="cfg-web-precio"><small>${esc(o.nombre)}</small><b>USD ${o.precio}</b></span>`).join('');
          const dentro = [
            r.interno.economico ? `${resp.opciones.length === 1 ? 'Sale' : 'Económico'} por ${esc(r.interno.economico.servicio)} (USD ${usd(r.interno.economico.total)} antes de redondear)` : null,
            resp.opciones.length === 2 && r.interno.rapido ? `Rápido por ${esc(r.interno.rapido.servicio)} (USD ${usd(r.interno.rapido.total)})` : null,
          ].filter(Boolean).join(' · ');
          html = `<p class="cfg-web-cab">${esc(cabecera)}</p><div class="cfg-web-precios">${precios}</div>`
            + `<p>Peso facturable: ${coma(resp.peso_facturable)} kg · ${resp.incluye_seguro ? 'Incluye seguro' : 'Sin seguro (valor menor a USD 100)'}</p>`
            + `<p class="cfg-web-dentro">Por dentro, no viaja a la web: ${dentro}.</p>`;
        } else {
          html = `<p class="cfg-web-cab">${esc(cabecera)}</p><p><b>No da precio.</b> La web mostraría: "${esc(resp.mensaje)}"</p>`;
        }
        salida.innerHTML = html;
        salida.hidden = false;
      } catch (err) {
        salida.innerHTML = `<p class="cfg-web-error">${esc(err.message)}</p>`;
        salida.hidden = false;
      } finally {
        btnProbar.disabled = false;
      }
    });
  }

  function courierChip(c) {
    const k = String(c || '').toUpperCase();
    if (k === 'NOVA') return '<span class="cfg-chip">Nova</span>';
    return `<span class="cfg-chip-courier cfg-chip-${k.toLowerCase()}">${k}</span>`;
  }

  // Pestañas (08/10): Fuel · Controles · Sistema. Se recuerda la última en el hash.
  function bindTabs() {
    const tabs = document.querySelectorAll('.tabs .tab[data-tab]');
    const activar = (nombre) => {
      tabs.forEach((t) => t.classList.toggle('active', t.dataset.tab === nombre));
      document.querySelectorAll('.cfg-tab').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${nombre}`));
    };
    tabs.forEach((t) => t.addEventListener('click', () => { activar(t.dataset.tab); history.replaceState(null, '', `#${t.dataset.tab}`); }));
    const h = (location.hash || '').replace('#', '');
    if (h && document.getElementById(`tab-${h}`)) activar(h);
  }

  async function init() {
    bindTabs();
    try {
      await loadFuel();
      await loadCorte();
      await loadProforma();
      await loadMargen();
      await loadCotizadorWeb();
      await loadUmbral();
      await loadTolerancias();
    } catch (err) {
      NovaUtils.showAlert(alertBox, err.message, 'error');
    }
  }

  init();
})();
