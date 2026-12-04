/* ═══════════════════════════════════════════════════════════════════════════════════
   EL CUADRO DE LA COTIZACIÓN COMO IMAGEN — compartido (10/09/2026)

   Hasta el 10/09 este dibujo vivía adentro de cotizador.html (copiarImagen). Se sacó a un
   archivo propio para que el MISMO cuadro se pueda volver a generar desde una cotización
   GUARDADA (perfil del cliente → "Ver cuadro" → reenviar), pedido de Felipe:
   *"poder acceder a ese cuadrado de cotización para reenviarlo en el caso de que no lo
   haya enviado antes"*.

   ⚠ LA IMAGEN NO ES UNA CAPTURA DEL HTML. Se dibuja de cero en un canvas, a propósito:
   así se controla exactamente qué entra y NADA de la pantalla de trabajo se puede colar
   —empezando por el profit del cliente—. Si algún día se cambia a capturar el DOM, vuelve
   la fuga. Las medidas y el orden de los trazos son los de siempre: el test
   test-pantalla-cotizacion-cliente.js espía cada fillText y controla que nada se encime
   ni se vaya del margen.

   EMPROLIJADA (25/11/2026, Felipe: "quedó medio IA, más que nada con más de 1 bulto"):
     · una sola tipografía (DM Sans): se fue la monoespaciada de los números y las medidas;
     · los bultos ya no van en una caja con fondo y borde: es una tabla limpia, con los
       bultos IGUALES y seguidos en un solo renglón ("Bultos 1 a 7 · c/u") y una fila Total;
     · con esa tabla, la línea de medidas de arriba deja de repetir los kilos.
   El resto (cabecera, desglose, leyenda, pie) queda donde estaba.

   REDISEÑO (02/12/2026): encabezado de color con el logo y el total arriba, colores del
   manual de marca, total en naranja y marca de agua más suave. UPS lleva el encabezado
   azul oscuro y DHL el claro, para distinguirlas de lejos. Mismos datos y textos.

   USO:
     const canvas = await CotizacionImagen.dibujar({
       nombre,                 // nombre del cliente para la cabecera ('' = sin renglón)
       servicio,               // 'DHL' | 'UPS Worldwide Expedited' | 'UPS Worldwide Saver'
       zona, pf, total,        // zona, kg facturables, total al cliente
       flete, surge, subtotal, fuel_pct, fuel_monto, extras,   // el desglose (= opciones[i])
       bultos: [{pr,l,a,al,pv,pf}],   // como entrada.bultos
       tipo: 'export'|'import',
       valor,                  // FOB declarado (0 = no se escribe)
       conLogo, conValidez,    // franja del pie
       conEstimado,            // recuadro "Precio estimado" (prendido salvo que venga false)
       fechaEmision, validaHasta,     // 'dd/mm/aaaa' (si conValidez)
     });
   Devuelve el canvas (a escala 2). CotizacionImagen.aBlob(canvas) → PNG.
   ═══════════════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const IMG_ESC = 2;                    // se dibuja al doble y se exporta grande: se ve nítido
  let _logoNova = null;                 // se carga una vez

  function cargarLogo() {
    if (_logoNova) return Promise.resolve(_logoNova);
    return new Promise((res) => {
      const im = new Image();
      im.onload = () => { _logoNova = im; res(im); };
      im.onerror = () => res(null);       // sin logo la imagen sale igual, sin marca
      im.src = '../assets/logos/nova.png';
    });
  }

  /* El logo en blanco, para el encabezado azul (UPS). Si no carga, se usa el de color. */
  let _logoBlanco = null;
  function cargarLogoBlanco() {
    if (_logoBlanco) return Promise.resolve(_logoBlanco);
    return new Promise((res) => {
      const im = new Image();
      im.onload = () => { _logoBlanco = im; res(im); };
      im.onerror = () => res(null);
      im.src = '../assets/logos/nova-sobre-azul.svg';
    });
  }

  /* Importes con formato argentino: punto de miles y coma decimal ("USD 3.801,16").
     Pedido de Felipe, 04/12/2026. A mano y no con toLocaleString: el resultado de
     toLocaleString depende de los datos de idioma que tenga instalados cada navegador. */
  function fmt(n) {
    const [ent, dec] = Math.abs(Number(n || 0)).toFixed(2).split('.');
    return 'USD ' + (Number(n) < 0 ? '-' : '') + ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + dec;
  }

  function nombreCorto(svc) {
    if (/Expedited/i.test(svc)) return 'UPS W.E';
    if (/Saver/i.test(svc)) return 'UPS W.S';
    if (/DHL/i.test(svc)) return 'DHL';
    return svc;
  }

  function fechaDDMMAAAA(d) {
    return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear();
  }
  function fechaHoy() { return fechaDDMMAAAA(new Date()); }
  function fechaMas(dias) { const d = new Date(); d.setDate(d.getDate() + Number(dias || 0)); return fechaDDMMAAAA(d); }
  // 'aaaa-mm-dd…' → 'dd/mm/aaaa'
  function fechaDeIso(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? `${m[3]}/${m[2]}/${m[1]}` : fechaHoy();
  }

  /* Las filas del desglose salen del MISMO objeto que pintó la tarjeta / que se guardó.
     No recalcula nada: si el número de la pantalla y el de la imagen difirieran, el papel
     mentiría. Sin el "(x kg × USD y)": es el precio por kilo del cliente y no va en lo que
     ve él. */
  function filasDe(op) {
    const f = [];
    const desc = Number(op.descuento_pct) || 0;
    f.push(['Flete internacional', fmt(desc > 0 && op.flete_lista != null ? op.flete_lista : op.flete), 'normal']);
    // Descuento especial (02/10/2026): el flete se muestra de lista y la rebaja en su línea.
    if (desc > 0) f.push([`Descuento especial (${desc}%)`, '− ' + fmt(op.descuento_monto || 0), 'normal']);
    if (op.surge > 0) f.push([/DHL/i.test(String(op.courier || op.servicio || '')) ? 'Extracargo por demanda DHL' : 'Surge fee UPS', fmt(op.surge), 'normal']);
    f.push([op.surge > 0 ? 'Subtotal (con surge)' : 'Subtotal', fmt(op.subtotal), 'subtotal']);
    f.push([`Fuel (${op.fuel_pct}%)`, '+ ' + fmt(op.fuel_monto), 'normal']);
    (op.extras || []).forEach(([n, v]) => f.push([n, fmt(v), 'normal']));
    f.push(['Total', fmt(op.total), 'total']);
    return f;
  }

  // Las fuentes del cuadro (DM Sans / DM Mono). En el cotizador ya están cargadas por el
  // CSS; en otras pantallas (perfil del cliente) hay que esperarlas antes de dibujar, si no
  // el primer cuadro sale con la fuente de respaldo.
  async function esperarFuentes() {
    if (!document.fonts || !document.fonts.load) return;
    try {
      await Promise.all([
        document.fonts.load('600 15px "DM Sans"'), document.fonts.load('400 13px "DM Sans"'),
        document.fonts.load('700 14px "DM Sans"'), document.fonts.load('italic 400 10.5px "DM Sans"'),
        document.fonts.load('500 13px "DM Sans"'),
      ]);
    } catch (_) { /* sin la fuente se dibuja igual */ }
  }

  async function dibujar(d) {
    const nombre = String(d.nombre || '').trim();
    const conLogo = d.conLogo !== false;
    const conVal = d.conValidez !== false;
    const conEst = d.conEstimado !== false;
    const logo = conLogo ? await cargarLogo() : null;
    const esDhl = /DHL/i.test(d.servicio || '');
    const bultos = Array.isArray(d.bultos) ? d.bultos : [];
    const tipo = d.tipo === 'import' || d.tipo === 'importacion' ? 'import' : 'export';
    const valor = Number(d.valor) || 0;
    const pf = Number(d.pf) || bultos.reduce((s, b) => s + (Number(b.pf) || 0), 0);
    const total = Number(d.total) || 0;
    const fechaEmision = d.fechaEmision || fechaHoy();
    const validaHasta = d.validaHasta || fechaMas(d.dias || 15);

    /* ── REDISEÑO (02/12/2026) ──────────────────────────────────────────────────────────
       Felipe: "la estética de las cotizaciones, están feas". De tres propuestas eligió la de
       ENCABEZADO DE COLOR con el logo y el total arriba, con el manual de marca v1.3:
         · solo colores de la marca (azul #2A3661, naranja #EA6749, hielo #EAF1F8);
         · el logo arriba, en el encabezado; el total en naranja;
         · la marca de agua queda, más suave;
         · el courier se distingue DE LEJOS por el encabezado: UPS azul oscuro, DHL claro
           (sirve a la oficina y al cliente, y no mete colores ajenos a la marca).
       Los DATOS y los textos son los mismos de antes; la fecha y la validez subieron del pie
       al encabezado. Todo el alto se calcula ANTES de dibujar, con las mismas constantes. */
    const AZUL = '#2A3661', NARANJA = '#EA6749', HIELO = '#EAF1F8', TINTA = '#1F2937', GRIS = '#5B6472', LINEA = '#BFC1C4';
    const W = 680, P = 32;
    const oscuro = !esDhl;                       // UPS: encabezado azul · DHL: encabezado claro
    const cab = oscuro
      ? { fondo: AZUL, titulo: '#FFFFFF', texto: HIELO, fuerte: '#FFFFFF' }
      : { fondo: HIELO, titulo: AZUL, texto: TINTA, fuerte: AZUL };
    const logoCab = conLogo ? (oscuro ? (await cargarLogoBlanco()) || logo : logo) : null;

    const CAB_TOP = 26, H_LOGO = 44, GAP_LOGO = 22;
    const H_NOMBRE = 30;       // de la baseline del nombre a la del courier
    const OFF_COURIER = 34;    // (sin nombre) del bloque del logo a la baseline del courier
    const H_META = 24;         // de la baseline del courier a la de la línea de medidas
    const CAB_BOT = 22;        // de la línea de medidas al borde de la franja
    const CAB_FILETE = oscuro ? 0 : 4;           // la franja clara cierra con un filete azul
    const CUERPO_TOP = 24, H_FILA = 30, SEP_TOT = 10, H_TOT = 46;
    const H_LBL = 18;          // etiqueta "DETALLE DEL PRECIO"
    const H_DISC = 18, H_EST2 = 16, DISC_GAP = 24, CUERPO_BOT = 22, H_PIE = conLogo ? 46 : 0;

    /* Bulto por bulto (15/10/2026) y tabla limpia (25/11/2026): con más de un bulto, un
       renglón por bulto arriba del desglose; los iguales y seguidos van en UN renglón
       ("Bultos 1 a 7 · c/u"). H_BTIT los encabezados, H_BULTO cada renglón, H_BTOT el Total. */
    const H_BULTO = 26, H_BTIT = 24, H_BTOT = 30, BULTOS_BOT = 22;
    const gruposBultos = (() => {
      const g = [];
      bultos.forEach((b, i) => {
        const num = Number(b.num) || i + 1;
        const u = g[g.length - 1];
        const igual = u && ['pr', 'l', 'a', 'al', 'pv', 'pf'].every((k) => Number(u.b[k]) === Number(b[k])) && u.hasta === num - 1;
        if (igual) u.hasta = num; else g.push({ b, desde: num, hasta: num });
      });
      return g;
    })();
    const H_PANEL = bultos.length > 1 ? H_BTIT + gruposBultos.length * H_BULTO + H_BTOT : 0;
    const H_BULTOS = H_PANEL ? H_PANEL + BULTOS_BOT : 0;
    const filas = filasDe(d);
    /* La línea de medidas se arma en TRAMOS: el peso facturable es el dato que decide el
       precio, así que va en negrita (pedido del padre de Felipe, 20/08). */
    const metaTramos = (() => {
      const dir = tipo === 'export' ? 'Exportación' : 'Importación';
      const zonaTxt = `Zona ${d.zona}`;
      if (bultos.length === 1) {
        const u = bultos[0];
        return [
          [`${zonaTxt} · ${u.pr} kg real · ${u.l}×${u.a}×${u.al} cm · ${Number(u.pv).toFixed(1)} kg vol · `, false],
          [`${Number(u.pf).toFixed(1)} kg facturable`, true],
          /* El FOB va también en la imagen (pedido de la oficina, 24/08). */
          [` · 1 bulto · ${dir}${valor > 0 ? ` · FOB ${fmt(valor)}` : ''}`, false],
        ];
      }
      /* Con varios bultos los kilos reales y volumétricos están en la tabla de abajo. */
      return [
        [`${zonaTxt} · ${dir} · ${bultos.length} bultos · `, false],
        [`${pf.toFixed(1)} kg facturable`, true],
        [valor > 0 ? ` · FOB ${fmt(valor)}` : '', false],
      ];
    })();

    const hayNombre = Boolean(nombre);
    /* Sin logo y sin validez arriba queda solo la etiqueta: el renglón se achica. */
    const yBloque = CAB_TOP + ((conLogo || conVal) ? H_LOGO : 6);   // fin del renglón del logo y la fecha
    const yNombre = yBloque + GAP_LOGO + 10;
    const yCourier = hayNombre ? yNombre + H_NOMBRE : yBloque + GAP_LOGO + OFF_COURIER;
    const yMeta = yCourier + H_META;
    const hCab = yMeta + CAB_BOT + CAB_FILETE;
    const nNormales = filas.filter(([, , t]) => t !== 'total').length;
    let hCuerpo = CUERPO_TOP + H_BULTOS + H_LBL + nNormales * H_FILA + SEP_TOT + H_TOT;
    hCuerpo += DISC_GAP + (conEst ? H_DISC + H_EST2 : 0) + CUERPO_BOT;
    const H = hCab + hCuerpo + H_PIE;

    const c = document.createElement('canvas');
    c.width = W * IMG_ESC; c.height = H * IMG_ESC;
    const x = c.getContext('2d');
    x.scale(IMG_ESC, IMG_ESC);
    x.textBaseline = 'alphabetic';
    const sp = (v) => { try { x.letterSpacing = v; } catch (_) { /* navegador viejo */ } };
    const F = (peso, tam) => `${peso} ${tam}px "DM Sans", sans-serif`;
    const cajaRedonda = (xx, yy, ww, hh, r) => {
      x.beginPath();
      if (x.roundRect) x.roundRect(xx, yy, ww, hh, r); else x.rect(xx, yy, ww, hh);
      x.fill();
    };

    x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H);

    /* ── ENCABEZADO ───────────────────────────────────────────────────────────────── */
    x.fillStyle = cab.fondo; x.fillRect(0, 0, W, hCab);
    if (CAB_FILETE) { x.fillStyle = AZUL; x.fillRect(0, hCab - CAB_FILETE, W, CAB_FILETE); }

    if (logoCab) {
      const w = H_LOGO * (logoCab.width / logoCab.height);
      x.drawImage(logoCab, P, CAB_TOP, w, H_LOGO);
    }
    /* Arriba a la derecha: qué es y de cuándo. La fecha vivía en el pie (20/08); subió acá. */
    x.textAlign = 'right';
    x.font = F(700, 9.5); x.fillStyle = cab.titulo; sp('1px');
    x.fillText('COTIZACIÓN', W - P, CAB_TOP + 12);
    sp('0px');
    if (conVal) {
      x.font = F(400, 11); x.fillStyle = cab.texto;
      x.fillText('Emitida el ' + fechaEmision, W - P, CAB_TOP + 27);
      x.fillText('Válida hasta el ' + validaHasta, W - P, CAB_TOP + 42);
    }
    x.textAlign = 'left';

    if (hayNombre) {
      x.font = F(700, 11); x.fillStyle = cab.texto; sp('0.8px');
      x.fillText(nombre, P, yNombre);
      sp('0px');
    }

    /* El total, a la derecha del renglón del courier, en naranja (manual de marca). */
    x.font = F(700, 30);
    const anchoTotal = x.measureText(fmt(total)).width;
    x.textAlign = 'right';
    x.fillStyle = NARANJA; x.fillText(fmt(total), W - P, yCourier);
    x.font = F(700, 9.5); x.fillStyle = cab.titulo; sp('1px');
    x.fillText('TOTAL', W - P, yCourier - 32);
    sp('0px'); x.textAlign = 'left';

    /* "DHL → China": el servicio y el PAÍS (pedido de Felipe, 29/09: al cliente la "zona 5"
       sola no le dice nada). Se achica lo justo para entrar antes del total; si ni así entra
       el país, queda el servicio solo. */
    const topeIzq = W - P - anchoTotal - 16;
    const servicioTxt = nombreCorto(d.servicio);
    const destino = String(d.pais || '').trim();
    let ruta = destino ? `${servicioTxt} → ${destino}` : servicioTxt;
    let tamRuta = 26;
    x.font = F(700, tamRuta);
    if (P + x.measureText(ruta).width > topeIzq) {
      tamRuta = Math.max(17, tamRuta * ((topeIzq - P) / x.measureText(ruta).width));
      x.font = F(700, tamRuta);
      if (P + x.measureText(ruta).width > topeIzq + 0.5) { ruta = servicioTxt; tamRuta = 22; x.font = F(700, tamRuta); }
    }
    x.fillStyle = cab.titulo; x.fillText(ruta, P, yCourier);
    const xFin = P + x.measureText(ruta).width;
    /* Cartel "Tarifa +50Kg", solo impo DHL de más de 50 kg, en el renglón del courier y
       SOLO si entra antes del total (25/08). */
    if (tipo === 'import' && esDhl && pf > 50) {
      const etq = 'Tarifa +50Kg';
      x.font = F(700, 10);
      const w = x.measureText(etq).width + 16, xb = xFin + 10, hb = 18, yb = yCourier - 9 - hb / 2;
      if (xb + w <= topeIzq) {
        x.strokeStyle = cab.titulo; x.lineWidth = 1.2;
        x.beginPath();
        if (x.roundRect) x.roundRect(xb + 0.5, yb + 0.5, w - 1, hb - 1, 9); else x.rect(xb + 0.5, yb + 0.5, w - 1, hb - 1);
        x.stroke();
        x.fillStyle = cab.titulo; x.fillText(etq, xb + 8, yCourier - 5);
      }
    }

    /* La línea de medidas SE ACHICA lo justo para entrar de margen a margen (25/08). */
    const TAM_META = 12;
    const anchoMeta = metaTramos.reduce((suma, [txt, fuerte]) => {
      x.font = F(fuerte ? 700 : 400, TAM_META);
      return suma + x.measureText(txt).width;
    }, 0);
    const tamMeta = anchoMeta > W - 2 * P ? Math.max(8.5, TAM_META * ((W - 2 * P) / anchoMeta)) : TAM_META;
    let xm = P;
    metaTramos.forEach(([txt, fuerte]) => {
      x.font = F(fuerte ? 700 : 400, tamMeta);
      x.fillStyle = fuerte ? cab.fuerte : cab.texto;
      x.fillText(txt, xm, yMeta);
      xm += x.measureText(txt).width;
    });

    /* ── MARCA DE AGUA ────────────────────────────────────────────────────────────────
       Queda (pedido de Felipe, 02/12), pero más suave para que no ensucie los números. */
    if (logo) {
      const cuerpoAlto = H - hCab - H_PIE;
      x.save(); x.beginPath(); x.rect(0, hCab, W, cuerpoAlto); x.clip();
      const w = W * 0.62, h = w * (logo.height / logo.width);
      x.globalAlpha = 0.035; x.drawImage(logo, (W - w) / 2, hCab + (cuerpoAlto - h) / 2, w, h);
      x.restore();
    }

    /* ── BULTOS (solo si hay más de uno) ──────────────────────────────────────────── */
    let y = hCab + CUERPO_TOP;
    if (H_BULTOS) {
      /* Columnas: el nombre a la izquierda; los números, alineados a la derecha cada uno
         en su columna. */
      const cx = { num: P, real: P + 220, med: P + 340, vol: P + 480, fact: W - P };
      const kg = (n) => Number(n).toFixed(1);
      let yy = y;
      x.font = F(700, 9.5); x.fillStyle = GRIS; sp('0.5px');
      x.textAlign = 'left'; x.fillText('BULTOS', cx.num, yy + 11);
      x.textAlign = 'right';
      x.fillText('PESO (KG)', cx.real, yy + 11);
      x.fillText('MEDIDAS (CM)', cx.med, yy + 11);
      x.fillText('VOLUMÉTRICO (KG)', cx.vol, yy + 11);
      x.fillText('FACTURABLE (KG)', cx.fact, yy + 11);
      x.textAlign = 'left'; sp('0px');
      yy += H_BTIT;
      x.fillStyle = AZUL; x.fillRect(P, yy - 5, W - P * 2, 1.5);
      gruposBultos.forEach((g, i) => {
        const b = g.b, base = yy + 17, varios = g.hasta > g.desde;
        const etq = !varios ? `Bulto ${g.desde}` : (g.hasta === g.desde + 1 ? `Bultos ${g.desde} y ${g.hasta}` : `Bultos ${g.desde} a ${g.hasta}`);
        x.font = F(400, 12.5); x.fillStyle = TINTA;
        x.fillText(etq, cx.num, base);
        if (varios) {
          const w = x.measureText(etq).width;
          x.font = F(400, 11.5); x.fillStyle = GRIS;
          x.fillText('· c/u', cx.num + w + 6, base);
        }
        x.font = F(500, 12.5); x.fillStyle = TINTA;
        x.textAlign = 'right';
        x.fillText(kg(b.pr), cx.real, base);
        x.fillText(`${b.l} × ${b.a} × ${b.al}`, cx.med, base);
        x.fillText(kg(b.pv), cx.vol, base);
        x.fillText(kg(b.pf), cx.fact, base);
        x.textAlign = 'left';
        yy += H_BULTO;
        if (i < gruposBultos.length - 1) { x.fillStyle = HIELO; x.fillRect(P, yy - 1, W - P * 2, 1); }
      });
      /* Fila Total: lo que antes se repetía en la línea de medidas de la cabecera. */
      x.fillStyle = AZUL; x.fillRect(P, yy, W - P * 2, 1.5);
      const baseT = yy + 20;
      const suma = (k) => bultos.reduce((a, b) => a + (Number(b[k]) || 0), 0);
      x.font = F(700, 12.5); x.fillStyle = AZUL;
      x.fillText(`Total · ${bultos.length} bultos`, cx.num, baseT);
      x.textAlign = 'right';
      x.fillText(kg(suma('pr')), cx.real, baseT);
      x.fillText(kg(suma('pv')), cx.vol, baseT);
      x.fillText(kg(pf), cx.fact, baseT);
      x.textAlign = 'left';
      y += H_PANEL + BULTOS_BOT;
    }

    /* ── DESGLOSE ─────────────────────────────────────────────────────────────────── */
    x.font = F(700, 9.5); x.fillStyle = AZUL; sp('1px');
    x.fillText('DETALLE DEL PRECIO', P, y + 9);
    sp('0px');
    y += H_LBL;
    x.fillStyle = AZUL; x.fillRect(P, y - 2, W - P * 2, 1.5);
    let iFila = 0;
    filas.forEach(([izq, der, tipoF]) => {
      if (tipoF === 'total') {
        /* El total: tarjeta en azul hielo, con el importe en naranja. */
        y += SEP_TOT;
        x.fillStyle = HIELO; cajaRedonda(P, y, W - P * 2, H_TOT, 10);
        const base = y + H_TOT / 2 + 6;
        x.font = F(700, 15); x.fillStyle = AZUL; x.fillText(izq, P + 16, base);
        x.font = F(700, 22); x.fillStyle = NARANJA;
        x.textAlign = 'right'; x.fillText(der, W - P - 16, base + 1); x.textAlign = 'left';
        y += H_TOT;
        return;
      }
      const sub = tipoF === 'subtotal';
      const base = y + H_FILA / 2 + 5;
      x.fillStyle = sub ? AZUL : TINTA; x.font = F(sub ? 700 : 400, 13.5);
      x.fillText(izq, P, base);
      x.font = F(sub ? 700 : 500, 13.5);
      x.textAlign = 'right'; x.fillText(der, W - P, base); x.textAlign = 'left';
      y += H_FILA;
      iFila += 1;
      if (iFila < nNormales) { x.fillStyle = HIELO; x.fillRect(P, y, W - P * 2, 1); }
    });

    y += DISC_GAP;
    x.fillStyle = GRIS; x.font = 'italic 400 11px "DM Sans", sans-serif';
    x.fillText('El costo dado no contempla impuestos de nacionalización en destino.', P, y);

    /* ── PRECIO ESTIMADO ──────────────────────────────────────────────────────────────
       Pedido de Felipe (16/09): que el cliente sepa que el valor sale de los pesos y
       medidas que informó y que PODRÍA ajustarse. Tono amable a propósito. Desde el
       rediseño va como texto en azul, sin el recuadro rosa (no era un color de la marca). */
    if (conEst) {
      const r1a = 'Precio estimado', r1b = ' según los pesos y medidas informados.';
      const r2 = 'Si al recibir el envío hay diferencias, la cotización podría ajustarse.';
      x.font = F(700, 11.5); x.fillStyle = AZUL;
      x.fillText(r1a, P, y + H_DISC);
      const aNeg = x.measureText(r1a).width;
      x.font = F(400, 11.5);
      x.fillText(r1b, P + aNeg, y + H_DISC);
      x.fillText(r2, P, y + H_DISC + H_EST2);
    }

    /* ── FRANJA DEL PIE ──────────────────────────────────────────────────────────────────────── */
    if (H_PIE) {
      const yp = H - H_PIE;
      x.fillStyle = LINEA; x.fillRect(P, yp, W - P * 2, 1);
      x.font = F(700, 11); x.fillStyle = AZUL;
      x.fillText('Nova Express · Courier internacional', P, yp + 25);
      x.font = F(400, 11); x.fillStyle = GRIS; x.textAlign = 'right';
      x.fillText('Buenos Aires · WhatsApp +54 9 11 6500-2047', W - P, yp + 25);
      x.textAlign = 'left';
    }

    /* Filete de 1 px alrededor: en un chat con fondo de color la pieza queda recortada. */
    x.strokeStyle = LINEA; x.lineWidth = 1; x.strokeRect(0.5, 0.5, W - 1, H - 1);
    return c;
  }

  function aBlob(canvas) {
    return new Promise((r) => canvas.toBlob(r, 'image/png'));
  }

  /* Copia el PNG al portapapeles; si no se puede (HTTP, navegador viejo), lo descarga.
     Devuelve 'copiada' | 'descargada'. */
  async function copiarODescargar(canvas, nombreArchivo) {
    const blob = await aBlob(canvas);
    try {
      if (!navigator.clipboard || !window.ClipboardItem) throw new Error('sin portapapeles');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'copiada';
    } catch (_) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = nombreArchivo || 'cotizacion.png';
      a.click(); URL.revokeObjectURL(a.href);
      return 'descargada';
    }
  }

  /* Arma los datos del cuadro a partir de una cotización GUARDADA (GET /api/cotizaciones/:id)
     y una de sus opciones. Es lo que usa el perfil del cliente para reenviar. */
  function datosDeGuardada(q, op) {
    let entrada = {};
    try { entrada = typeof q.entrada === 'string' ? JSON.parse(q.entrada || '{}') : (q.entrada || {}); } catch (_) { entrada = {}; }
    return {
      nombre: q.cliente_nombre_actual || q.cliente_nombre || '',
      servicio: op.servicio, zona: op.zona ?? q.zona, pais: q.pais || entrada.pais || '', pf: op.pf ?? q.peso_facturable, total: op.total,
      flete: op.flete, surge: op.surge, subtotal: op.subtotal, fuel_pct: op.fuel_pct, fuel_monto: op.fuel_monto,
      extras: op.extras || [],
      bultos: Array.isArray(entrada.bultos) ? entrada.bultos : [],
      tipo: q.tipo_envio === 'importacion' ? 'import' : 'export',
      valor: Number(q.valor_declarado) || 0,
      conLogo: true, conValidez: Boolean(q.vence_en), conEstimado: true,
      fechaEmision: fechaDeIso(q.creado_en), validaHasta: q.vence_en ? fechaDeIso(q.vence_en) : undefined,
    };
  }

  window.CotizacionImagen = { dibujar, aBlob, copiarODescargar, datosDeGuardada, filasDe, fmt, nombreCorto, esperarFuentes, cargarLogo };
}());
