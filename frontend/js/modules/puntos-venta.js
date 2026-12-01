// Cotizador de puntos de venta (01/12/2026). Lo usa el empleado de un local: tiene que
// decirle dos cosas, "cobrale al cliente" y "tu ganancia", y explicarle en palabras por qué.
//   precio = tarifa del escalón × (1 − descuento) + extracargos al costo
//   ganancia del punto = comisión sobre la tarifa (no sobre los extracargos; a confirmar)
// La tarifa y los porcentajes vienen del servidor (/api/pdv/config). El peso facturable y
// los extracargos salen del MISMO motor que el cotizador de la oficina (cotizador-core.js):
// redondeo a 0,5 kg por bulto, volumétrico ÷ 5000, manejo adicional, residencial, etc.
(function () {
  const $ = (id) => document.getElementById(id);
  const alertBox = $('alert-box');
  const usd = (n) => 'US$ ' + Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = (n, d = 1) => Number(n).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: d });
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let cfg = null;
  let contenido = 'paquete';

  // Zona de venta del país (1 a 4). PROVISORIO hasta que se confirme la equivalencia:
  // América del Norte = EE.UU., Canadá y México; América = el resto del continente;
  // Europa; y todo lo demás, Resto del mundo. Las listas de países son las del motor.
  const NORTE = new Set(['Estados Unidos', 'Canadá', 'México']);
  const AMERICA_EXTRA = new Set(['Cuba', 'Venezuela']);
  function zonaDeVenta(pais) {
    if (NORTE.has(pais)) return 2;
    if (DHL_D_AMERICAS.has(pais) || AMERICA_EXTRA.has(pais)) return 1;
    if (DHL_D_EUROPA.has(pais)) return 3;
    return 4;
  }

  // Por qué se suma cada extracargo, en palabras del mostrador.
  const MOTIVOS = [
    [/^Entrega residencial/, 'Se suma porque va a una casa particular y no a una empresa.'],
    [/^Tarifa de procesamiento/, 'Cargo fijo de aduana que llevan todos los envíos a ese país.'],
    [/^Manejo adicional/, 'La caja es muy larga o muy pesada y necesita un manejo especial.'],
    [/^Recargo por demanda/, 'Recargo que se suma a las cajas con manejo especial.'],
    [/^Paquete mayor tamaño/, 'La caja supera el tamaño normal de un paquete.'],
    [/^Área remota/, 'La dirección queda en una zona alejada de las ciudades.'],
    [/^Área extendida/, 'La dirección queda fuera del área normal de reparto.'],
    [/^Seguro/, 'El cliente pidió asegurar el envío por el valor declarado.'],
  ];
  const motivoDe = (label) => { const m = MOTIVOS.find(([re]) => re.test(label)); return m ? m[1] : ''; };

  function filaBulto(n) {
    const div = document.createElement('div');
    div.className = 'pdv-bulto';
    div.innerHTML = `
      <label>Peso (kg)<input type="number" class="b-peso" min="0" step="0.1" inputmode="decimal"></label>
      <label>Largo (cm)<input type="number" class="b-largo" min="0" step="1" inputmode="numeric"></label>
      <label>Ancho (cm)<input type="number" class="b-ancho" min="0" step="1" inputmode="numeric"></label>
      <label>Alto (cm)<input type="number" class="b-alto" min="0" step="1" inputmode="numeric"></label>
      <button type="button" class="pdv-quitar" aria-label="Quitar esta caja" title="Quitar esta caja"${n === 0 ? ' hidden' : ''}>✕</button>`;
    div.querySelector('.pdv-quitar').addEventListener('click', () => { div.remove(); calcular(); });
    div.querySelectorAll('input').forEach((i) => i.addEventListener('input', calcular));
    return div;
  }

  // Los documentos van en sobre: solo cuenta el peso (las medidas se esconden y no se usan,
  // aunque hayan quedado escritas de una cotización anterior de paquete).
  function leerBultos() {
    const doc = contenido === 'documento';
    return [...document.querySelectorAll('.pdv-bulto')].map((d) => ({
      pr: parseFloat(d.querySelector('.b-peso').value) || 0,
      l: doc ? 0 : parseFloat(d.querySelector('.b-largo').value) || 0,
      a: doc ? 0 : parseFloat(d.querySelector('.b-ancho').value) || 0,
      al: doc ? 0 : parseFloat(d.querySelector('.b-alto').value) || 0,
    }));
  }

  function mostrar({ total, ganancia, lineas, consultar }) {
    $('pdv-total').textContent = total == null ? '—' : usd(total);
    $('pdv-ganancia').textContent = ganancia == null ? '—' : usd(ganancia);
    $('pdv-precio').classList.toggle('vacio', total == null);
    const c = $('pdv-consultar');
    c.hidden = !consultar;
    c.textContent = consultar || '';
    const p = $('pdv-porque');
    p.hidden = !lineas || !lineas.length;
    if (lineas && lineas.length) {
      $('pdv-lineas').innerHTML = lineas.map((l) => `
        <div class="pdv-linea"><span>${esc(l.texto)}</span><span class="pdv-monto">${usd(l.monto)}</span></div>
        ${l.motivo ? `<p class="pdv-motivo">${esc(l.motivo)}</p>` : ''}`).join('');
      $('pdv-suma-total').textContent = usd(total);
    }
  }

  function calcular() {
    if (!cfg) return;
    const pais = $('pdv-pais').value;
    const bultos = leerBultos();
    const completos = bultos.filter((b) => b.pr > 0 && (contenido === 'documento' || (b.l > 0 && b.a > 0 && b.al > 0)));
    if (!pais || !completos.length || completos.length !== bultos.length) { mostrar({}); return; }

    // Mismo armado de bultos que el cotizador de la oficina: facturable por bulto, a 0,5 kg.
    const bultosProc = bultos.map((b, i) => {
      const pv = b.l * b.a * b.al / 5000;
      return { num: i + 1, pr: b.pr, pv, pf: Math.ceil(Math.max(b.pr, pv) * 2) / 2, l: b.l, a: b.a, al: b.al, dims: [b.l, b.a, b.al].sort((x, y) => y - x) };
    });
    const pf = Math.round(bultosProc.reduce((s, b) => s + b.pf, 0) * 1000) / 1000;
    const valor = parseFloat($('pdv-valor').value) || 0;

    const r = cotizarServicio('UPS_EXP', {
      pais, tipo: 'export', pf, fob: valor, fuelPct: 0, profitPct: 0, bultosProc, contenido,
      residencial: $('pdv-residencial').checked, entrega: $('pdv-entrega').value, asegurado: $('pdv-asegurado').checked,
    });
    if (!r) { mostrar({ consultar: `No hay tarifa cargada para ${pais}. Consultá a la oficina.` }); return; }
    if (r.contornoWarn || (r.avisosTope && r.avisosTope.length)) {
      mostrar({ consultar: 'Este paquete supera las medidas o el peso que se pueden despachar como paquete común. No cotices: consultá a la oficina.' });
      return;
    }

    let tabla = cfg.tarifa[contenido];
    let avisoDoc = '';
    if (contenido === 'documento' && pf > 0.5) { tabla = cfg.tarifa.paquete; avisoDoc = 'Los documentos van hasta 0,5 kg. Como pesa más, se cobra como paquete.'; }
    const escalon = cfg.escalones.find((e) => e >= pf && tabla[e]);
    if (!escalon) { mostrar({ consultar: `El envío factura ${num(pf)} kg y la tarifa llega hasta ${num(cfg.escalones[cfg.escalones.length - 1])} kg. Consultá a la oficina.` }); return; }

    const zona = zonaDeVenta(pais);
    const base = tabla[escalon][zona - 1];
    const precio = Math.round(base * (1 - cfg.descuento_pct / 100) * 100) / 100;
    const ganancia = Math.round(precio * cfg.comision_pct / 100 * 100) / 100;

    const pesoReal = bultos.reduce((s, b) => s + b.pr, 0);
    const porVolumen = bultosProc.some((b) => b.pv > b.pr);
    const partes = [];
    if (avisoDoc) partes.push(avisoDoc);
    if (porVolumen) partes.push(bultos.length === 1
      ? `La caja pesa ${num(pesoReal)} kg pero por su tamaño ocupa ${num(bultosProc[0].pv)} kg (${bultos[0].l} × ${bultos[0].a} × ${bultos[0].al}). Se cobra el mayor de los dos.`
      : `Las cajas pesan ${num(pesoReal)} kg en total, pero por su tamaño facturan ${num(pf)} kg. En cada caja se cobra el mayor entre el peso y el volumen.`);
    else if (pf !== pesoReal) partes.push(`Pesa ${num(pesoReal)} kg y se factura ${num(pf)} kg (cada caja se redondea al medio kilo siguiente).`);
    if (pf < escalon) partes.push(`Factura ${num(pf)} kg y paga el escalón de ${num(escalon)} kg.`);

    const lineas = [{
      texto: `${contenido === 'documento' && !avisoDoc ? 'Documentos' : 'Envío'} a ${pais}, hasta ${num(escalon)} kg`,
      monto: precio,
      motivo: partes.join(' '),
    }];
    let extras = 0;
    for (const [label, monto] of (r.extras || [])) {
      if (!(monto > 0)) continue;
      extras += monto;
      lineas.push({ texto: label, monto, motivo: motivoDe(label) });
    }
    const total = Math.round((precio + extras) * 100) / 100;
    mostrar({ total, ganancia, lineas });
  }

  async function init() {
    const paises = [...new Set([...Object.keys(ZONAS_UPS)])].sort((a, b) => a.localeCompare(b, 'es'));
    $('pdv-pais').insertAdjacentHTML('beforeend', paises.map((p) => `<option>${esc(p)}</option>`).join(''));
    $('pdv-bultos').appendChild(filaBulto(0));
    $('pdv-agregar').addEventListener('click', () => { $('pdv-bultos').appendChild(filaBulto(1)); calcular(); });
    document.querySelectorAll('.pdv-op').forEach((b) => b.addEventListener('click', () => {
      contenido = b.dataset.contenido;
      document.querySelectorAll('.pdv-op').forEach((x) => { const on = x === b; x.classList.toggle('activo', on); x.setAttribute('aria-pressed', String(on)); });
      document.querySelector('.pdv').classList.toggle('es-documento', contenido === 'documento');
      calcular();
    }));
    ['pdv-pais', 'pdv-valor', 'pdv-residencial', 'pdv-asegurado', 'pdv-entrega'].forEach((id) => {
      $(id).addEventListener('input', calcular);
      $(id).addEventListener('change', calcular);
    });
    try {
      cfg = await NovaAPI.get('/pdv/config');
      $('pdv-provisorio').hidden = !cfg.provisorio;
      calcular();
    } catch (e) {
      NovaUtils.showAlert(alertBox, e.message || 'No se pudo cargar la tarifa de puntos de venta.');
    }
  }

  init();
})();
