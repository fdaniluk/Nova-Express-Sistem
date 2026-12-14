// Cotizador de puntos de venta (01/12/2026). Lo usa el empleado de un local: tiene que
// decirle dos cosas, "cobrale al cliente" y "tu ganancia", y explicarle en palabras por qué.
//   precio = flete y combustible + recargo por demanda + extracargos al costo
//   flete y combustible = tarifa del escalón × (1 − descuento), con el fuel de Nova adentro
//     (si la tabla ya lo trae, tal cual; si es solo flete, se le suma). El % no se muestra.
//   ganancia del punto = comisión sobre "flete y combustible" (no sobre lo demás; a confirmar)
// La tarifa y los porcentajes vienen del servidor (/api/pdv/config). El peso facturable y
// los extracargos salen del MISMO motor que el cotizador de la oficina (cotizador-core.js):
// redondeo a 0,5 kg por bulto, volumétrico ÷ 5000, manejo adicional, residencial, etc.
(function () {
  const $ = (id) => document.getElementById(id);
  const alertBox = $('alert-box');
  const usd = (n) => 'US$ ' + Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = (n, d = 2) => Number(n).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: d });
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ── Campos de número (10/12/2026) ─────────────────────────────────────────────────
  // Un interesado que probaba la demostración avisó que "no lo dejaba poner decimales". Los
  // campos eran <input type="number">, y ahí cada navegador hace lo que quiere con la coma:
  // con el navegador en inglés, "12,5" quedaba como 125 (¡diez veces más!) sin avisar, y en
  // el teclado del celular las medidas ni siquiera tenían tecla de coma. Ahora son campos de
  // texto que controla esta pantalla: aceptan coma o punto, los muestran siempre como coma
  // (así el vendedor ve cómo se va a leer) y no dejan entrar nada que no sea un número.
  //   data-dec = cuántos decimales admite el campo (0 = solo enteros).
  function limpiaNumero(texto, dec, pegado) {
    let t = String(texto == null ? '' : texto).replace(/[^\d.,]/g, '');
    let i = t.search(/[.,]/);
    if (i === -1) return t;
    // Al PEGAR un número con las dos marcas ("1.234,56" o "1,234.56") la última es la de los
    // decimales y las otras son de miles. Tipeando, vale la primera y las demás se ignoran.
    if (pegado && t.includes(',') && t.includes('.')) i = Math.max(t.lastIndexOf(','), t.lastIndexOf('.'));
    const ent = t.slice(0, i).replace(/[.,]/g, '');
    const frac = t.slice(i + 1).replace(/[.,]/g, '').slice(0, dec);
    return dec > 0 ? `${ent},${frac}` : ent;
  }
  function alTipearNumero(e) {
    const i = e.target;
    const dec = Number(i.dataset.dec) || 0;
    const pegado = e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop';
    const limpio = limpiaNumero(i.value, dec, pegado);
    if (limpio === i.value) return;
    // El cursor queda donde estaba (si se corrige algo en el medio no salta al final).
    const pos = limpiaNumero(i.value.slice(0, i.selectionStart == null ? i.value.length : i.selectionStart), dec, false).length;
    i.value = limpio;
    try { i.setSelectionRange(Math.min(pos, limpio.length), Math.min(pos, limpio.length)); } catch (ex) { /* sin selección: no pasa nada */ }
  }
  // Tiene que correr ANTES que los que calculan: se engancha en la fase de captura.
  document.addEventListener('input', (e) => { if (e.target && e.target.classList && e.target.classList.contains('pdv-nro')) alTipearNumero(e); }, true);
  // Lo que vale un campo de número (0 si está vacío).
  const aNum = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(',', '.')); return Number.isFinite(n) ? n : 0; };
  const campoNumero = (clase, dec) => `<input type="text" class="pdv-nro ${clase}" data-dec="${dec}" inputmode="${dec > 0 ? 'decimal' : 'numeric'}" autocomplete="off" maxlength="9">`;

  let cfg = null;
  let contenido = 'paquete';
  // Última cotización con precio: es lo que se lleva a "Cargar envío". null = no hay.
  let ultima = null;
  // Zona de entrega (normal / extendida / remota). No la elige el vendedor: sale del código
  // postal, con la misma tabla de áreas que usa el cotizador de la oficina. Sin CP, normal.
  let entrega = 'normal';
  // El seguro se tilda solo desde US$ 100 de valor, como en el cotizador de la oficina; si
  // el vendedor lo toca a mano, se respeta lo que eligió.
  let seguroTocado = false;
  const SEGURO_DESDE = 100;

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
    [/^Seguro/, 'Cubre el valor declarado si el envío se pierde o se daña.'],
  ];
  const motivoDe = (label) => { const m = MOTIVOS.find(([re]) => re.test(label)); return m ? m[1] : ''; };

  function filaBulto(n) {
    const div = document.createElement('div');
    div.className = 'pdv-bulto';
    div.innerHTML = `
      <div class="pdv-bulto-cab"><b class="pdv-bulto-titulo">Caja</b><span class="pdv-bulto-fact" hidden></span></div>
      <label>Peso (kg)${campoNumero('b-peso', 2)}</label>
      <label>Largo (cm)${campoNumero('b-largo', 1)}</label>
      <label>Ancho (cm)${campoNumero('b-ancho', 1)}</label>
      <label>Alto (cm)${campoNumero('b-alto', 1)}</label>
      <button type="button" class="pdv-quitar" aria-label="Quitar esta caja" title="Quitar esta caja"${n === 0 ? ' hidden' : ''}>✕</button>
      <p class="pdv-estado" hidden></p>`;
    div.querySelector('.pdv-quitar').addEventListener('click', () => { div.remove(); numerar(); calcular(); });
    div.querySelectorAll('input').forEach((i) => i.addEventListener('input', calcular));
    return div;
  }

  // "Caja 1", "Caja 2"… y la cruz de quitar solo cuando hay más de una.
  function numerar() {
    const filas = [...document.querySelectorAll('.pdv-bulto')];
    filas.forEach((f, i) => {
      f.querySelector('.pdv-bulto-titulo').textContent = contenido === 'documento' ? (filas.length > 1 ? `Sobre ${i + 1}` : 'Sobre') : (filas.length > 1 ? `Caja ${i + 1}` : 'Caja');
      f.querySelector('.pdv-quitar').hidden = filas.length === 1;
    });
  }

  // Los documentos van en sobre: solo cuenta el peso (las medidas se esconden y no se usan,
  // aunque hayan quedado escritas de una cotización anterior de paquete).
  function leerBultos() {
    const doc = contenido === 'documento';
    return [...document.querySelectorAll('.pdv-bulto')].map((d) => ({
      pr: aNum(d.querySelector('.b-peso').value),
      l: doc ? 0 : aNum(d.querySelector('.b-largo').value),
      a: doc ? 0 : aNum(d.querySelector('.b-ancho').value),
      al: doc ? 0 : aNum(d.querySelector('.b-alto').value),
    }));
  }

  const CERCA_DEL_TOPE_KG = 5;

  // Qué pasa con UNA caja, antes de mirar tarifa ni país. Tres niveles:
  //   'no'      → no se puede despachar (cartel rojo; no se cotiza)
  //   'recargo' → se puede, pero paga un recargo (cartel amarillo)
  //   null      → caja común
  // Las reglas de recargo son las del motor (calcUPSDimExtras): más de 25 kg, lado más largo
  // de más de 122 cm, segundo lado de más de 76 cm (manejo adicional) y largo + contorno de
  // más de 300 cm (paquete de mayor tamaño).
  function estadoDeCaja(b) {
    const t = cfg.topes_caja;
    const d = [b.l, b.a, b.al].sort((x, y) => y - x);
    const contorno = d[0] + 2 * d[1] + 2 * d[2];
    const no = [];
    if (b.pr > t.peso_kg) no.push(`pesa ${num(b.pr)} kg y el máximo por caja es ${num(t.peso_kg)} kg. Hay que repartir el contenido en cajas más livianas`);
    if (d[0] > t.lado_cm) no.push(`mide ${num(d[0])} cm de largo y el máximo es ${num(t.lado_cm)} cm`);
    if (d[0] > 0 && contorno > t.contorno_cm) no.push(`es demasiado grande: el largo más el contorno suman ${num(contorno)} cm y el máximo es ${num(t.contorno_cm)} cm`);
    if (no.length) return { nivel: 'no', motivos: no };
    const rec = [];
    if (d[0] > 0 && contorno > 300) rec.push('es un paquete de mayor tamaño (el largo más el contorno pasan los 300 cm)');
    else {
      if (b.pr > 25) rec.push('pesa más de 25 kg');
      if (d[0] > 122) rec.push('mide más de 122 cm de largo');
      if (d[1] > 76) rec.push('su segundo lado mide más de 76 cm');
    }
    // Cerca del tope de peso (04/12/2026, pedido de Felipe): a menos de 5 kg del máximo se
    // le recuerda al vendedor que una caja que lo pasa no vuela. Entre la balanza del local,
    // la cinta y el embalaje, una caja de 47 kg puede terminar pasándose.
    const cerca = b.pr > t.peso_kg - CERCA_DEL_TOPE_KG;
    if (rec.length || cerca) return { nivel: 'recargo', motivos: rec, cerca };
    return null;
  }

  // Pinta el cartel de cada caja y devuelve los bloqueos (texto listo para el cartel rojo).
  function revisarCajas(bultos) {
    const filas = [...document.querySelectorAll('.pdv-bulto')];
    const bloqueos = [];
    const cercas = [];
    const tope = num(cfg.topes_caja.peso_kg);
    bultos.forEach((b, i) => {
      const e = estadoDeCaja(b);
      const p = filas[i].querySelector('.pdv-estado');
      filas[i].classList.toggle('no', !!e && e.nivel === 'no');
      filas[i].classList.toggle('recargo', !!e && e.nivel === 'recargo');
      p.hidden = !e;
      if (!e) return;
      const cual = bultos.length > 1 ? `La caja ${i + 1}` : 'Esta caja';
      if (e.nivel === 'no') {
        p.textContent = `No se puede enviar: ${e.motivos.join('; ')}.`;
        e.motivos.forEach((m) => bloqueos.push(`${cual} ${m}.`));
      } else {
        const partes = [];
        if (e.motivos.length) partes.push(`Paga recargo: ${e.motivos.join(' y ')}.`);
        if (e.cerca) {
          partes.push(`Cerca del máximo de ${tope} kg.`);
          cercas.push(`${cual} pesa ${num(b.pr)} kg. Con más de ${tope} kg no puede volar.`);
        }
        p.textContent = partes.join(' ');
      }
    });
    // Cartel del panel del precio: solo si el envío se puede despachar (si hay una caja en
    // rojo, manda el cartel rojo).
    const cc = $('pdv-cerca');
    cc.hidden = !cercas.length || bloqueos.length > 0;
    $('pdv-cerca-lista').innerHTML = cercas.map((x) => `<li>${esc(x)}</li>`).join('');
    return bloqueos;
  }

  function mostrar({ total, ganancia, lineas, consultar, bloqueos, datos, falta }) {
    if (total == null) ultima = null;
    $('pdv-seguir').hidden = total == null;
    const bq = $('pdv-bloqueo');
    bq.hidden = !bloqueos || !bloqueos.length;
    $('pdv-bloqueo-lista').innerHTML = (bloqueos || []).map((t) => `<li>${esc(t)}</li>`).join('');
    const recargos = (lineas || []).filter((l) => l.recargo);
    $('pdv-recargos').hidden = !recargos.length;
    $('pdv-recargos-lista').innerHTML = recargos.map((l) => `<li><b>${esc(l.texto)}: ${usd(l.monto)}.</b> ${esc(l.motivo || '')}</li>`).join('');
    $('pdv-total').textContent = total == null ? '—' : usd(total);
    $('pdv-ganancia').textContent = ganancia == null ? '—' : usd(ganancia);
    $('pdv-precio').classList.toggle('vacio', total == null);
    $('pdv-precio-pie').textContent = total == null
      ? (bloqueos && bloqueos.length ? 'Este envío no se puede cotizar.' : (consultar ? 'Sin precio: consultá a la oficina.' : (falta || 'Completá los datos para ver el precio.')))
      : 'Precio final en dólares, con todo incluido.';
    $('pdv-datos').hidden = !datos;
    if (datos) { $('pdv-d-destino').textContent = datos.destino; $('pdv-d-peso').textContent = datos.peso; $('pdv-d-escalon').textContent = datos.escalon; }
    const c = $('pdv-consultar');
    c.hidden = !consultar;
    c.textContent = consultar || '';
    const p = $('pdv-porque');
    p.hidden = !lineas || !lineas.length;
    if (lineas && lineas.length) {
      // Desglose liviano (03/12/2026): concepto e importe. La explicación va solo en el
      // primer renglón (por qué ese peso y ese escalón); la de los recargos ya está en el
      // cartel amarillo de arriba y repetirla acá cargaba mucho la pantalla.
      $('pdv-lineas').innerHTML = lineas.map((l, i) => `
        <div class="pdv-linea${l.recargo ? ' es-recargo' : ''}"><span>${l.recargo ? '<span class="pdv-chip">Recargo</span> ' : ''}${esc(l.texto)}</span><span class="pdv-monto">${usd(l.monto)}</span></div>
        ${l.motivo && i === 0 ? `<p class="pdv-motivo">${esc(l.motivo)}</p>` : ''}`).join('');
      $('pdv-suma-total').textContent = usd(total);
    }
  }

  function calcular() {
    if (!cfg) return;
    if (!seguroTocado) $('pdv-asegurado').checked = aNum($('pdv-valor').value) >= SEGURO_DESDE;
    const pais = $('pdv-pais').value;
    const bultos = leerBultos();
    // Primero lo que NO se puede despachar: se avisa apenas se tipea, aunque falte el país o
    // la tarifa (01/12: una caja de 55 kg mostraba un aviso de tarifa en vez del de peso).
    const bloqueos = revisarCajas(bultos);
    if (bloqueos.length) { mostrar({ bloqueos }); return; }
    const completos = bultos.filter((b) => b.pr > 0 && (contenido === 'documento' || (b.l > 0 && b.a > 0 && b.al > 0)));
    if (!pais || !completos.length || completos.length !== bultos.length) { mostrar({}); return; }
    // El valor de lo que manda es OBLIGATORIO en un paquete (va a la aduana y de ahí sale el
    // seguro). Hasta que no esté cargado no se muestra precio: si aparecía antes, el vendedor
    // podía dar por buena una cotización incompleta (03/12/2026). Los documentos no llevan valor.
    $('pdv-valor').classList.toggle('pdv-falta', contenido !== 'documento' && !(aNum($('pdv-valor').value) > 0));
    if (contenido !== 'documento' && !(aNum($('pdv-valor').value) > 0)) {
      mostrar({ falta: 'Falta el valor de lo que manda (paso 4): es obligatorio para ver el precio.' });
      return;
    }

    // Mismo armado de bultos que el cotizador de la oficina: facturable por bulto, a 0,5 kg.
    const bultosProc = bultos.map((b, i) => {
      const pv = b.l * b.a * b.al / 5000;
      return { num: i + 1, pr: b.pr, pv, pf: Math.ceil(Math.max(b.pr, pv) * 2) / 2, l: b.l, a: b.a, al: b.al, dims: [b.l, b.a, b.al].sort((x, y) => y - x) };
    });
    document.querySelectorAll('.pdv-bulto').forEach((f, i) => {
      const chip = f.querySelector('.pdv-bulto-fact'); const b = bultosProc[i];
      chip.hidden = !b; if (b) chip.textContent = `Se cobra por ${num(b.pf)} kg${b.pv > b.pr ? ' (por tamaño)' : ''}`;
    });
    const pf = Math.round(bultosProc.reduce((s, b) => s + b.pf, 0) * 1000) / 1000;
    const valor = aNum($('pdv-valor').value);

    const r = cotizarServicio('UPS_EXP', {
      pais, tipo: 'export', pf, fob: valor, fuelPct: 0, profitPct: 0, bultosProc, contenido,
      residencial: false, entrega, asegurado: $('pdv-asegurado').checked,
    });
    if (!r) { mostrar({ consultar: `No hay tarifa cargada para ${pais}. Consultá a la oficina.` }); return; }
    if (r.contornoWarn || (r.avisosTope && r.avisosTope.length)) {
      mostrar({ consultar: 'Este paquete supera las medidas o el peso que se pueden despachar como paquete común. No cotices: consultá a la oficina.' });
      return;
    }

    // Paquete de Mayor Tamaño (contorno > 300 cm): UPS factura 40 kg como mínimo por bulto y
    // el motor ya lo suma en r.pf. El escalón se busca con ESE peso (14/12/2026): antes una
    // caja de 151×69×10 se cobraba por 21 kg y UPS la factura por 40.
    const pfCobro = Math.max(pf, Number(r.pf) || 0);
    let tabla = cfg.tarifa[contenido];
    let avisoDoc = '';
    if (contenido === 'documento' && pf > 0.5) { tabla = cfg.tarifa.paquete; avisoDoc = 'Los documentos van hasta 0,5 kg. Como pesa más, se cobra como paquete.'; }
    const zona = zonaDeVenta(pais);
    let escalon = cfg.escalones.find((e) => e >= pfCobro && tabla[e]);
    let base = escalon ? tabla[escalon][zona - 1] : null;
    // Más pesado que el último escalón: por kilo, como en los tarifarios de Nova (kilos
    // facturables redondeados para arriba × valor por kilo de la zona, con el último escalón
    // como mínimo). Hoy esos valores son un RELLENO DE PRUEBA (ver pdv.service.js).
    let porKilo = null;
    const pk = cfg.por_kilo;
    if (!escalon && pk && pfCobro > pk.desde_kg && tabla[pk.desde_kg]) {
      porKilo = { kilos: Math.ceil(pfCobro), valor: pk.valores[zona - 1] };
      base = Math.max(tabla[pk.desde_kg][zona - 1], Math.round(porKilo.kilos * porKilo.valor * 100) / 100);
      escalon = porKilo.kilos;
    }
    if (!escalon) { mostrar({ consultar: `Este envío factura ${num(pfCobro)} kg. Los puntos de venta cotizan hasta ${num(cfg.escalones[cfg.escalones.length - 1])} kg: para envíos más pesados, consultá a la oficina.` }); return; }
    // El fuel vive en segundo plano (03/12/2026): es el de Nova, de Configuración. A una tabla
    // solo por flete se le suma; a la de trabajo, que ya lo trae, no. Y va sobre el recargo
    // por demanda, igual que en el cotizador de la oficina.
    const fuel = (Number(cfg.fuel_pct) || 0) / 100;
    const surge = Number(r.surge) || 0;
    if (!(fuel > 0) && (!cfg.tarifa_incluye_fuel || surge > 0)) {
      mostrar({ consultar: 'Falta cargar el combustible de Nova en Configuración: sin ese dato no se puede cotizar. Avisale a la oficina.' });
      return;
    }
    const neto = base * (1 - cfg.descuento_pct / 100);
    const precio = Math.round((cfg.tarifa_incluye_fuel ? neto : neto * (1 + fuel)) * 100) / 100;
    const ganancia = Math.round(precio * cfg.comision_pct / 100 * 100) / 100;

    const pesoReal = bultos.reduce((s, b) => s + b.pr, 0);
    const porVolumen = bultosProc.some((b) => b.pv > b.pr);
    const partes = [];
    if (avisoDoc) partes.push(avisoDoc);
    if (porVolumen) partes.push(bultos.length === 1
      ? `La caja pesa ${num(pesoReal)} kg pero por su tamaño ocupa ${num(bultosProc[0].pv)} kg (${num(bultos[0].l)} × ${num(bultos[0].a)} × ${num(bultos[0].al)} cm). Se cobra el mayor de los dos.`
      : `Las cajas pesan ${num(pesoReal)} kg en total, pero por su tamaño facturan ${num(pf)} kg. En cada caja se cobra el mayor entre el peso y el volumen.`);
    else if (pf !== pesoReal) partes.push(`Pesa ${num(pesoReal)} kg y se factura ${num(pf)} kg (cada ${contenido === 'documento' ? 'sobre' : 'caja'} se redondea al medio kilo siguiente).`);
    if (porKilo) partes.push(`Más de ${num(pk.desde_kg)} kg se cobra por kilo: ${porKilo.kilos} kg.`);
    else if (pfCobro < escalon) partes.push(`Factura ${num(pfCobro)} kg y paga el escalón de ${num(escalon)} kg.`);
    if (pfCobro > pf) partes.push(`Por su tamaño (más de 300 cm de largo + contorno) UPS la factura como mínimo por ${num(pfCobro)} kg.`);

    const lineas = [{
      texto: `Flete y combustible · ${contenido === 'documento' && !avisoDoc ? 'documentos' : 'envío'} a ${pais}, ${porKilo ? `${porKilo.kilos} kg (por kilo)` : `hasta ${num(escalon)} kg`}`,
      monto: precio,
      motivo: partes.join(' '),
    }];
    let extras = 0;
    // Desglose como en las cotizaciones de la oficina (03/12/2026): cada concepto en su
    // renglón. El recargo por demanda es de todos los envíos a ese destino: no es un aviso
    // de "caja con recargo", así que no va en amarillo.
    if (surge > 0) {
      const montoSurge = Math.round(surge * (1 + fuel) * 100) / 100;
      extras += montoSurge;
      // "Surge fee" a secas, para que no llame la atención de más (pedido de Felipe, 03/12).
      lineas.push({ texto: 'Surge fee', monto: montoSurge });
    }
    for (const [label, monto] of (r.extras || [])) {
      if (!(monto > 0)) continue;
      extras += monto;
      // Todo lo que no es el envío en sí ni el seguro es un recargo que hay que avisar.
      lineas.push({ texto: label, monto, motivo: motivoDe(label), recargo: !/^Seguro|^Tarifa de procesamiento/.test(label) });
    }
    const total = Math.round((precio + extras) * 100) / 100;
    const datos = { destino: `${pais} · ${cfg.zonas[zona - 1]}`, peso: `${num(pf)} kg`, escalon: porKilo ? `Por kilo · ${porKilo.kilos} kg` : `Hasta ${num(escalon)} kg` };
    mostrar({ total, ganancia, lineas, datos });
    ultima = {
      pais, contenido, valor, cp: $('pdv-cp').value.trim(), asegurado: $('pdv-asegurado').checked, entrega,
      bultos: bultos.map((x) => ({ peso: x.pr, largo: x.l, ancho: x.a, alto: x.al })),
      total, ganancia, peso_facturable: pf, escalon, zona: cfg.zonas[zona - 1],
      lineas: lineas.map((l) => ({ texto: l.texto, monto: l.monto })),
    };
  }

  // Deja el cotizador en blanco para el próximo cliente (también el seguro: vuelve a tildarse
  // solo, aunque en la cotización anterior lo hayan sacado a mano).
  function limpiarCotizador() {
    $('pdv-pais').value = ''; $('pdv-cp').value = ''; $('pdv-valor').value = '';
    $('pdv-asegurado').checked = false; seguroTocado = false; entrega = 'normal';
    $('pdv-bultos').innerHTML = ''; $('pdv-bultos').appendChild(filaBulto(0));
    const paq = document.querySelector('.pdv-op[data-contenido="paquete"]');
    if (contenido !== 'paquete') paq.click(); else { numerar(); }
    $('pdv-pais').dispatchEvent(new Event('change'));
    ultima = null;
    calcular();
  }

  // ── Pestañas ──────────────────────────────────────────────────────────────────────
  const VISTAS = {
    cotizar: ['Cotizador de envíos', 'Completá los cuatro pasos. El precio aparece solo a la derecha.'],
    cargar: ['Datos para armar el envío', 'Pedile estos datos al cliente. La oficina arma la guía y la proforma.'],
    pedidos: ['Pedidos enviados a la oficina', 'Lo que ya se cargó, del más nuevo al más viejo.'],
  };
  function irA(vista) {
    Object.keys(VISTAS).forEach((v) => { $(`pdv-vista-${v}`).hidden = v !== vista; });
    document.querySelectorAll('.pdv-tab').forEach((t) => { const on = t.dataset.vista === vista; t.classList.toggle('activo', on); t.setAttribute('aria-selected', String(on)); });
    $('pdv-titulo').textContent = VISTAS[vista][0];
    $('pdv-subtitulo').textContent = VISTAS[vista][1];
    if (vista === 'cargar') prepararCarga();
    if (vista === 'pedidos') cargarPedidos();
    window.scrollTo({ top: 0 });
  }

  // ── Cargar envío ──────────────────────────────────────────────────────────────────
  let cotCargada = null; // la cotización sobre la que se están cargando los datos

  function filaItem() {
    const div = document.createElement('div');
    div.className = 'pdv-item';
    div.innerHTML = `
      <label class="i-desc">Qué es<input type="text" class="pdv-texto it-desc" maxlength="140" autocomplete="off" placeholder="Ej.: remera de algodón para adulto"></label>
      <label>Cantidad${campoNumero('it-cant', 0)}</label>
      <label>Valor de cada uno (US$)${campoNumero('it-valor', 2)}</label>
      <div class="pdv-item-total"><span>Total</span><b class="it-total">US$ 0,00</b></div>
      <button type="button" class="pdv-quitar" aria-label="Quitar este producto" title="Quitar este producto">✕</button>`;
    div.querySelector('.pdv-quitar').addEventListener('click', () => { if (document.querySelectorAll('.pdv-item').length > 1) div.remove(); sumarItems(); });
    div.querySelectorAll('input').forEach((i) => i.addEventListener('input', sumarItems));
    return div;
  }

  function leerItems() {
    return [...document.querySelectorAll('.pdv-item')].map((d) => ({
      descripcion: d.querySelector('.it-desc').value.trim(),
      cantidad: parseInt(d.querySelector('.it-cant').value, 10) || 0,
      valor_unitario: aNum(d.querySelector('.it-valor').value),
    }));
  }

  function sumarItems() {
    let suma = 0;
    document.querySelectorAll('.pdv-item').forEach((d) => {
      const t = (parseInt(d.querySelector('.it-cant').value, 10) || 0) * aNum(d.querySelector('.it-valor').value);
      suma += t;
      d.querySelector('.it-total').textContent = usd(t);
    });
    suma = Math.round(suma * 100) / 100;
    $('pdv-items-total').textContent = usd(suma);
    // El valor de los productos tiene que coincidir con el que se cotizó: de ahí salen el
    // seguro y lo que se declara en aduana.
    const aviso = $('pdv-items-aviso');
    const cot = cotCargada ? cotCargada.valor : 0;
    const difiere = cotCargada && suma > 0 && Math.abs(suma - cot) > 0.009;
    aviso.hidden = !difiere;
    if (difiere) aviso.textContent = `Los productos suman ${usd(suma)} y el envío se cotizó con un valor de ${usd(cot)}. Tienen que coincidir: corregí los productos o volvé a cotizar con el valor correcto.`;
    return suma;
  }

  function prepararCarga() {
    const hay = !!ultima || !!cotCargada;
    if (ultima) cotCargada = ultima;
    $('pdv-sin-cot').hidden = hay;
    $('pdv-form-envio').hidden = !hay;
    if (!hay) return;
    const c = cotCargada;
    const cajas = c.contenido === 'documento' ? `Documentos, ${num(c.bultos.reduce((s2, b) => s2 + b.peso, 0))} kg`
      : `${c.bultos.length === 1 ? '1 caja' : `${c.bultos.length} cajas`}, se cobra por ${num(c.peso_facturable)} kg`;
    $('pdv-resumen').innerHTML = `<div><span>Envío cotizado</span><b>${esc(c.pais)} · ${esc(cajas)}${c.valor ? ` · valor ${usd(c.valor)}` : ''}${c.asegurado ? ' · con seguro' : ''}</b></div><div class="pdv-resumen-precio">${usd(c.total)}</div>`;
    $('d-pais').value = c.pais;
    if (c.cp && !$('d-cp').value) $('d-cp').value = c.cp;
    const esDoc = c.contenido === 'documento';
    $('pdv-paso-items').hidden = esDoc;
    $('pdv-num-motivo').textContent = esDoc ? '3' : '4';
    if (!document.querySelector('.pdv-item')) $('pdv-items').appendChild(filaItem());
    sumarItems();
  }

  const val = (id) => $(id).value.trim();
  async function enviarPedido(e) {
    e.preventDefault();
    const err = $('pdv-envio-error');
    err.hidden = true;
    const btn = $('pdv-enviar');
    const esDoc = cotCargada.contenido === 'documento';
    if (!esDoc && !$('pdv-items-aviso').hidden) { err.textContent = $('pdv-items-aviso').textContent; err.hidden = false; err.scrollIntoView({ block: 'center' }); return; }
    btn.disabled = true; btn.textContent = 'Enviando…';
    try {
      const p = await NovaAPI.post('/pdv/pedidos', {
        cotizacion: cotCargada,
        remitente: { nombre: val('r-nombre'), documento: val('r-documento'), telefono: val('r-telefono'), email: val('r-email'), direccion: val('r-direccion'), localidad: val('r-localidad'), cp: val('r-cp') },
        destinatario: { nombre: val('d-nombre'), telefono: val('d-telefono'), email: val('d-email'), direccion: val('d-direccion'), ciudad: val('d-ciudad'), estado: val('d-estado'), cp: val('d-cp') },
        items: esDoc ? [] : leerItems(),
        nota: val('pdv-nota-oficina'),
      });
      // Listo: se limpia todo para el próximo cliente.
      $('pdv-form-envio').reset();
      $('pdv-items').innerHTML = '';
      cotCargada = null;
      limpiarCotizador();
      irA('pedidos');
      NovaUtils.showAlert(alertBox, `Pedido Nº ${p.id} enviado a la oficina.`, 'success');
    } catch (ex) {
      err.textContent = ex.message || 'No se pudo enviar el pedido.';
      err.hidden = false;
      err.scrollIntoView({ block: 'center' });
    }
    btn.disabled = false; btn.textContent = 'Enviar a la oficina';
  }

  // ── Pedidos ───────────────────────────────────────────────────────────────────────
  const ESTADOS = { enviado: 'Enviado a la oficina' };
  // ── Resumen de ganancias (03/12/2026) ───────────────────────────────────────────────
  // Lo que el vendedor fue ganando: hoy, los últimos 7 días y el mes, y abajo cada día con
  // su suma. Respeta "Ocultar mi ganancia".
  const diaDe = (d) => String(d || '').slice(0, 10);
  const hoyLocal = (menos = 0) => { const f = new Date(); f.setDate(f.getDate() - menos); return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`; };
  const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const tituloDia = (dia) => { const [a, m, d] = dia.split('-').map(Number); const f = new Date(a, m - 1, d); return `${dia === hoyLocal() ? 'Hoy · ' : ''}${DIAS[f.getDay()]} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${a}`; };
  const sumar = (lista) => ({ n: lista.length, vendido: Math.round(lista.reduce((s, p) => s + (Number(p.total) || 0), 0) * 100) / 100, ganancia: Math.round(lista.reduce((s, p) => s + (Number(p.ganancia) || 0), 0) * 100) / 100 });
  const envios = (n) => `${n} ${n === 1 ? 'envío' : 'envíos'}`;
  function pintarResumen(lista) {
    const hoy = hoyLocal(); const semana = hoyLocal(6); const mes = hoy.slice(0, 7);
    const cortes = [
      ['Hoy', lista.filter((p) => diaDe(p.creado_en) === hoy)],
      ['Últimos 7 días', lista.filter((p) => diaDe(p.creado_en) >= semana && diaDe(p.creado_en) <= hoy)],
      ['Este mes', lista.filter((p) => diaDe(p.creado_en).slice(0, 7) === mes)],
    ];
    $('pdv-totales').innerHTML = cortes.map(([titulo, l]) => { const s = sumar(l); return `
      <div class="pdv-tot">
        <div class="pdv-tot-tit">${titulo}</div>
        <div class="pdv-tot-gan pdv-gan">${usd(s.ganancia)}<span>tu ganancia</span></div>
        <div class="pdv-tot-pie">${envios(s.n)} · vendido ${usd(s.vendido)}</div>
      </div>`; }).join('');
  }
  const fecha = (d) => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}:\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}` : String(d || ''); };
  function detalleDe(p) {
    const r = p.remitente; const d = p.destinatario; const c = p.cotizacion;
    const linea = (a, b) => (b ? `<div><span>${a}</span>${esc(b)}</div>` : '');
    return `<div class="pdv-detalle">
      <div><h4>Quién lo manda</h4>${linea('Nombre', r.nombre)}${linea('DNI o CUIT', r.documento)}${linea('Teléfono', r.telefono)}${linea('Mail', r.email)}${linea('Dirección', `${r.direccion}, ${r.localidad} (${r.cp})`)}</div>
      <div><h4>Quién lo recibe</h4>${linea('Nombre', d.nombre)}${linea('Teléfono', d.telefono)}${linea('Mail', d.email)}${linea('Dirección', `${d.direccion}, ${d.ciudad}${d.estado ? ', ' + d.estado : ''} (${d.cp}), ${d.pais}`)}</div>
      <div><h4>El envío</h4>${linea('Tipo', c.contenido === 'documento' ? 'Documentos' : 'Paquete')}${linea('Cajas', (c.bultos || []).map((b) => `${num(b.peso)} kg${b.largo ? ` · ${num(b.largo)}×${num(b.ancho)}×${num(b.alto)} cm` : ''}`).join(' | '))}${linea('Se cobra por', `${num(c.peso_facturable)} kg`)}${linea('Motivo', p.motivo)}${linea('Nota', p.nota)}${linea('Cargó', p.usuario)}</div>
      <div><h4>Qué hay adentro</h4>${(p.items || []).length ? p.items.map((i) => `<div>${esc(i.cantidad)} × ${esc(i.descripcion)} — ${usd(i.valor_unitario)} c/u</div>`).join('') : '<div>Documentos</div>'}
        <h4 class="sep">Lo que se cobró</h4>${(c.lineas || []).map((l) => `<div><span>${esc(l.texto)}</span>${usd(l.monto)}</div>`).join('')}<div class="tot"><span>Total</span>${usd(p.total)}</div></div>
    </div>`;
  }
  async function cargarPedidos() {
    try {
      const lista = await NovaAPI.get('/pdv/pedidos');
      $('pdv-pedidos-vacio').hidden = lista.length > 0;
      $('pdv-pedidos-caja').hidden = lista.length === 0;
      $('pdv-pedidos-n').hidden = lista.length === 0;
      $('pdv-pedidos-n').textContent = lista.length;
      pintarResumen(lista);
      // Corte diario: cada día abre con su renglón de suma (envíos, vendido y ganancia).
      const dias = [...new Set(lista.map((p) => diaDe(p.creado_en)))];
      $('pdv-pedidos-lista').innerHTML = dias.map((dia) => {
        const delDia = lista.filter((p) => diaDe(p.creado_en) === dia); const s = sumar(delDia);
        return `
        <tr class="pdv-dia" data-dia="${esc(dia)}"><td colspan="9"><b>${esc(tituloDia(dia))}</b> · ${envios(s.n)} · vendido ${usd(s.vendido)}<span class="pdv-gan"> · tu ganancia <b>${usd(s.ganancia)}</b></span></td></tr>${delDia.map((p) => `
        <tr data-id="${p.id}">
          <td>${p.id}</td><td>${esc(fecha(p.creado_en).slice(11))}</td><td>${esc(p.remitente.nombre)}</td><td>${esc(p.destinatario.nombre)}</td><td>${esc(p.pais)}</td>
          <td class="num">${usd(p.total)}</td><td class="num pdv-gan">${usd(p.ganancia)}</td><td><span class="pdv-estado-pill">${esc(ESTADOS[p.estado] || p.estado)}</span></td>
          <td><button type="button" class="pdv-ver" aria-expanded="false">Ver datos</button></td>
        </tr>
        <tr class="pdv-fila-detalle" hidden><td colspan="9">${detalleDe(p)}</td></tr>`).join('')}`;
      }).join('');
      document.querySelectorAll('.pdv-ver').forEach((b) => b.addEventListener('click', () => {
        const det = b.closest('tr').nextElementSibling; const abrir = det.hidden;
        det.hidden = !abrir; b.setAttribute('aria-expanded', String(abrir)); b.textContent = abrir ? 'Cerrar' : 'Ver datos';
      }));
    } catch (e) { NovaUtils.showAlert(alertBox, e.message || 'No se pudieron cargar los pedidos.'); }
  }

  async function init() {
    document.querySelectorAll('.pdv-tab').forEach((t) => t.addEventListener('click', () => irA(t.dataset.vista)));
    document.querySelectorAll('[data-ir]').forEach((b) => b.addEventListener('click', () => irA(b.dataset.ir)));
    $('pdv-seguir').addEventListener('click', () => irA('cargar'));
    $('pdv-limpiar').addEventListener('click', limpiarCotizador);
    $('pdv-item-agregar').addEventListener('click', () => { $('pdv-items').appendChild(filaItem()); sumarItems(); });
    $('pdv-form-envio').addEventListener('submit', enviarPedido);
    const paises = [...new Set([...Object.keys(ZONAS_UPS)])].sort((a, b) => a.localeCompare(b, 'es'));
    $('pdv-pais').insertAdjacentHTML('beforeend', paises.map((p) => `<option>${esc(p)}</option>`).join(''));
    $('pdv-bultos').appendChild(filaBulto(0));
    $('pdv-agregar').addEventListener('click', () => { $('pdv-bultos').appendChild(filaBulto(1)); numerar(); calcular(); });
    numerar();
    document.querySelectorAll('.pdv-op').forEach((b) => b.addEventListener('click', () => {
      contenido = b.dataset.contenido;
      document.querySelectorAll('.pdv-op').forEach((x) => { const on = x === b; x.classList.toggle('activo', on); x.setAttribute('aria-pressed', String(on)); });
      document.querySelector('.pdv').classList.toggle('es-documento', contenido === 'documento');
      numerar();
      calcular();
    }));
    ['pdv-pais', 'pdv-valor'].forEach((id) => {
      $(id).addEventListener('input', calcular);
      $(id).addEventListener('change', calcular);
    });
    $('pdv-asegurado').addEventListener('change', () => { seguroTocado = true; calcular(); });

    // Código postal → zona de entrega. Espera a que termine de tipear.
    let t = null; let pedido = 0;
    const ayudaCp = $('pdv-cp-ayuda');
    const AYUDA_CP = ayudaCp.textContent;
    async function buscarZona() {
      const pais = $('pdv-pais').value; const cp = $('pdv-cp').value.trim();
      const n = ++pedido;
      if (!pais || !cp) { entrega = 'normal'; ayudaCp.textContent = AYUDA_CP; ayudaCp.classList.remove('aviso'); calcular(); return; }
      try {
        const r = await NovaAPI.get(`/ups-areas/buscar?pais=${encodeURIComponent(pais)}&cp=${encodeURIComponent(cp)}`);
        if (n !== pedido) return;
        entrega = r.zona === 'remota' || r.zona === 'extendida' ? r.zona : 'normal';
        ayudaCp.classList.toggle('aviso', entrega !== 'normal');
        ayudaCp.textContent = entrega === 'remota' ? 'Es una zona alejada: se suma el recargo de área remota.'
          : entrega === 'extendida' ? 'Queda fuera del área normal de reparto: se suma el recargo de área extendida.'
            : 'Sin recargo por zona.';
      } catch (e) {
        if (n !== pedido) return;
        entrega = 'normal'; ayudaCp.classList.remove('aviso');
        ayudaCp.textContent = 'No se pudo consultar ese código postal. Se cotiza sin recargo por zona.';
      }
      calcular();
    }
    const programar = () => { clearTimeout(t); t = setTimeout(buscarZona, 450); };
    $('pdv-cp').addEventListener('input', programar);
    $('pdv-pais').addEventListener('change', buscarZona);

    // La ganancia se ve de entrada. Si el vendedor le va a mostrar la pantalla al cliente,
    // la oculta con el botón; queda como la dejó la última vez en esa computadora.
    const CLAVE = 'pdv_ganancia_oculta';
    function verGanancia(ver) {
      $('pdv-ganancia-panel').hidden = !ver;
      document.body.classList.toggle('pdv-oculta-ganancia', !ver);   // también en "Pedidos"
      $('pdv-ver-ganancia').setAttribute('aria-expanded', String(ver));
      $('pdv-ver-ganancia').textContent = ver ? 'Ocultar mi ganancia' : 'Ver mi ganancia';
    }
    let oculta = false;
    try { oculta = localStorage.getItem(CLAVE) === '1'; } catch (e) { oculta = false; }
    verGanancia(!oculta);
    $('pdv-ver-ganancia').addEventListener('click', () => {
      const ver = $('pdv-ganancia-panel').hidden;
      verGanancia(ver);
      try { localStorage.setItem(CLAVE, ver ? '0' : '1'); } catch (e) { /* sin almacenamiento: no pasa nada */ }
    });
    try {
      cfg = await NovaAPI.get('/pdv/config');
      cargarPedidos();
      $('pdv-provisorio').hidden = !cfg.provisorio;
      calcular();
    } catch (e) {
      NovaUtils.showAlert(alertBox, e.message || 'No se pudo cargar la tarifa de puntos de venta.');
    }
  }

  init();
})();
