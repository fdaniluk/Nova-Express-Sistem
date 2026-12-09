const pdfParse = require('pdf-parse');
const { calcularFuelNoCobrado, pctDeColumnas } = require('../utils/fuel-no-cobrado');

// ─── Parseo de importes ──────────────────────────────────────────────────────
//
// Las facturas de UPS Argentina vienen con formato local: la coma es el separador
// decimal y el punto el de miles ("1.292,50"). Pero el MISMO PDF mezcla formatos —
// el peso viene con punto decimal ("26.00Kg") — así que asumir un solo formato es
// frágil: si UPS unifica el locale en un rollout, un recargo de "120.10" entraba
// como 12.010 (100× de más) y nadie se enteraba.
//
// Regla usada, que cubre los dos formatos sin ambigüedad práctica:
//   · el ÚLTIMO separador (coma o punto) es el decimal SI lo siguen 1 o 2 dígitos;
//   · si lo siguen 3 dígitos, es separador de miles y el número es entero.
//
// Verificado contra los dos formatos:
//   "1,292,50" → 1292.50    "1.292,50" → 1292.50    "1,292.50" → 1292.50
//   "215,34"   → 215.34     "120.10"   → 120.10     "-2,50"    → -2.50
//   "1.292"    → 1292       "13,180,40" → 13180.40
//
// Devuelve `null` —no 0— cuando no puede parsear. El 0 silencioso era parte del
// problema: una guía sin importe legible entraba como si UPS no hubiera cobrado nada.
function parseImporte(str) {
  if (str == null) return null;
  let s = String(str).trim();
  if (s === '') return null;

  const neg = s.startsWith('-');
  if (neg) s = s.slice(1).trim();

  // Solo dígitos y separadores; cualquier otra cosa no es un importe.
  if (!/^[\d.,]+$/.test(s)) return null;

  const ultimoSep = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));

  let entero;
  let decimales = '';

  if (ultimoSep === -1) {
    entero = s;
  } else {
    const cola = s.slice(ultimoSep + 1);
    if (/^\d{1,2}$/.test(cola)) {
      // 1-2 dígitos después del último separador → es la parte decimal
      entero = s.slice(0, ultimoSep);
      decimales = cola;
    } else if (/^\d{3}$/.test(cola)) {
      // 3 dígitos → separador de miles, el número es entero
      entero = s;
    } else {
      return null; // 4+ dígitos después de un separador: no es un importe válido
    }
  }

  entero = entero.replace(/[.,]/g, '');
  if (entero === '') entero = '0';
  if (!/^\d+$/.test(entero)) return null;

  const num = parseFloat(decimales ? `${entero}.${decimales}` : entero);
  if (!Number.isFinite(num)) return null;
  return neg ? -num : num;
}

const r2 = (n) => Math.round(n * 100) / 100;

// ─── Extracción ──────────────────────────────────────────────────────────────

// Total declarado de la factura. Ancla: en las facturas argentinas el importe va
// obligatoriamente también en letras, así que el número que precede a la línea de
// letras ("TRES MIL CIENTO CINCUENTA y NUEVE con ... CENTAVOS.-") es el total real.
// Es un ancla mucho más estable que una posición fija o un rótulo, porque el orden
// del texto que extrae pdf-parse del pie de página no es confiable.
function leerTotalDeclarado(lines) {
  for (let i = 1; i < lines.length; i++) {
    if (/CENTAVOS/i.test(lines[i]) && /[A-ZÁÉÍÓÚÑ]/i.test(lines[i])) {
      const v = parseImporte(lines[i - 1]);
      if (v != null && v > 0) return v;
    }
  }
  return null;
}

// Subtotal del pie de la factura (la fila de números que va debajo de
// "Conceptos Gravados / Sub.Total / IVA Insc.% / Perc. IIBB").
//
// Para qué sirve: es el número contra el que tiene que cuadrar la suma de las guías.
// Si cuadra, la diferencia contra el TOTAL son exclusivamente las percepciones y se
// pueden repartir. Si NO cuadra, hay una guía que el parser no leyó y esa diferencia
// no es percepción: repartirla ensuciaría el costo de todos los envíos.
//
// En la factura de ejemplo la fila es:
//   3,068,33   3,068,33   0,00   0,00   45,61   45,61
// y el total es 3.159,55 → 3.068,33 + 45,61 + 45,61. Son DOS percepciones, no una.
function leerSubtotalFactura(lines) {
  for (let i = 0; i < lines.length; i++) {
    if (!/Perc\.?\s*IIBB/i.test(lines[i])) continue;
    // La fila numérica viene a las pocas líneas del rótulo (en el medio puede haber un
    // código de autorización). Se busca la primera con 4 números o más.
    for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
      // La fila numérica no tiene letras. Sin este filtro, el código de autorización
      // que va en el medio ("DNB1/02R421/16") pasa por una fila de cuatro números.
      if (/[A-Za-z]/.test(lines[j])) continue;
      const nums = (lines[j].match(/-?[\d.,]+/g) || [])
        .map((t) => parseImporte(t))
        .filter((v) => v != null);
      if (nums.length >= 4) return nums[0];
    }
  }
  return null;
}

// Reparte un importe entre las guías, proporcional a lo que costó cada una, cuidando
// que la suma de las partes dé EXACTO el importe repartido (método del resto mayor).
// Sin esto, redondear cada parte por separado deja diferencias de centavos y la
// factura no vuelve a cuadrar nunca.
function repartirProporcional(importe, guias) {
  const base = guias.reduce((s, g) => s + (g.costo_total || 0), 0);
  if (!(base > 0) || !(Math.abs(importe) > 0)) return guias.map(() => 0);
  const exactos = guias.map((g) => (importe * (g.costo_total || 0)) / base);
  const pisos = exactos.map((v) => Math.floor(v * 100) / 100);
  let resto = Math.round((importe - pisos.reduce((s, v) => s + v, 0)) * 100);
  // los centavos que sobran van a las guías con mayor resto decimal
  const orden = exactos
    .map((v, i) => ({ i, resto: v * 100 - Math.floor(v * 100) }))
    .sort((a, b) => b.resto - a.resto);
  const out = pisos.slice();
  for (let k = 0; k < orden.length && resto > 0; k++, resto--) {
    out[orden[k].i] = r2(out[orden[k].i] + 0.01);
  }
  return out.map(r2);
}

async function extraerFacturaUPS(buffer) {
  // Copia limpia en un Uint8Array, NO el Buffer de Node. El pdf.js viejo que trae
  // pdf-parse lee `data.buffer` con el offset equivocado cuando le llega un Buffer que
  // vive en el pool compartido de Node (los de menos de 4 KB): revienta con un
  // "bad XRef entry" que no tiene nada que ver con el archivo. Con las facturas de UPS
  // (30-40 KB) nunca pasó porque quedan fuera del pool; se encontró el 03/09/2026 armando
  // PDFs chicos para las tandas. La copia cuesta nada y saca la bomba de tiempo.
  const data = await pdfParse(Uint8Array.from(buffer));
  return extraerFacturaUPSDesdeTexto(data.text);
}

// El lector, separado de la lectura del PDF. Recibe el texto tal como lo devuelve pdf-parse
// (una línea por renglón). Existe para poder probar el lector con texto armado a mano, sin
// tener que fabricar un PDF: las tandas usan esta función con las líneas de las facturas
// reales y, si los PDFs están en facturas-ejemplo/, también el camino completo.
function extraerFacturaUPSDesdeTexto(texto) {
  const lines = String(texto || '').split('\n').map((l) => l.trim()).filter((l) => l.length > 0);

  // Todo lo que el parser no pudo resolver se acumula acá y viaja al que llama.
  // Antes esto no existía: los problemas se degradaban a 0 o se descartaban en
  // silencio y el endpoint respondía "todo OK".
  const advertencias = [];

  let numero_factura = null;
  let fecha_factura = null;

  for (const line of lines) {
    if (!numero_factura) {
      const m = line.match(/N°\s+(\d{4}-\d{8})/);
      if (m) numero_factura = m[1];
    }
    if (!fecha_factura) {
      const m = line.match(/^(\d{2}\/\d{2}\/\d{4})$/);
      if (m) fecha_factura = m[1];
    }
    if (numero_factura && fecha_factura) break;
  }

  if (!numero_factura) {
    advertencias.push({
      tipo: 'sin_numero_factura',
      detalle: 'No se pudo leer el número de factura del PDF.',
    });
  }
  if (!fecha_factura) {
    advertencias.push({
      tipo: 'sin_fecha_factura',
      detalle: 'No se pudo leer la fecha de la factura del PDF.',
    });
  }

  // ─── Facturas de IMPUESTOS DDP (03/09/2026) ─────────────────────────────────
  //
  // Cuando un envío sale DDP, UPS le factura a Nova los impuestos de destino en una
  // factura APARTE, uno o dos meses después de la entrega, con un solo concepto:
  //   GASTOS DE IMPORTACION EN DESTINO
  //   146,95     GUIA 1Z327W096797194442
  // Sin peso, sin país, sin desglose, no gravada y sin percepciones (seis facturas reales
  // del 24/08/2026, todas del punto de venta 0001, una guía por factura). Se reconoce por
  // el concepto y se devuelve con LA MISMA forma que una factura de flete —una guía con
  // su costo_total y un único cargo— para que el resto del circuito (chequear, cargar,
  // reconciliar contra el total del pie) sea el mismo. `tipo` dice cuál es cuál.
  if (lines.some((l) => /GASTOS DE IMPORTACION EN DESTINO/i.test(l))) {
    return extraerImpuestosDestino(lines, { numero_factura, fecha_factura, advertencias });
  }

  // Máquina de estados: tracking → línea de 4 columnas → neto → cargos.
  const guias = [];
  let current = null;
  let state = 'idle';

  const cerrarActual = () => {
    if (current) guias.push(current);
    current = null;
  };

  for (const line of lines) {
    const trackingMatch = line.match(/^(1Z\w+)\s+([\d.,]+)Kg\s+\w+\s+[\d/]+\s+([A-Z]{2})\s/);
    if (trackingMatch) {
      cerrarActual();
      current = {
        tracking: trackingMatch[1],
        peso: parseImporte(trackingMatch[2]),
        pais: trackingMatch[3],
        // Fecha de la guía (09/12): la semana define el % de fuel que usó UPS.
        fecha_guia: (line.match(/Kg\s+\w+\s+(\d{2}\/\d{2}\/\d{4})\s/) || [])[1] || null,
        neto: null,
        cargos: [],
      };
      state = 'columnas';
      continue;
    }

    if (!current) continue;

    if (state === 'columnas') {
      // La línea de componentes trae los importes brutos y sus descuentos. Casi
      // siempre son CUATRO (dos pares tarifa/descuento), pero cuando la guía tiene
      // una sola tarifa son DOS ("642,90  -572,18") — visto en las facturas reales
      // 75133 y 75129 (28/08/2026): exigir cuatro dejaba esas guías sin neto y, de
      // rebote, TODA la factura sin percepciones repartidas (el reparto exige que
      // la suma cuadre). Se acepta cualquier línea compuesta SOLO de importes (dos
      // o más); el neto sigue viniendo solo, en la línea siguiente.
      const col = line.match(/^-?[\d.,]+(\s+-?[\d.,]+)+$/);
      if (col) {
        // Columnas (05/10): flete bruto, descuento, fuel bruto, descuento del fuel. Con
        // cuatro, flete neto = c1+c2 y fuel = c3+c4 (se usan para el cruce de fuel
        // cargado vs facturado). Con dos, es todo flete y no hay fuel discriminado.
        const nums = line.trim().split(/\s+/).map(parseImporte);
        if (nums.length >= 4 && nums.every((n) => n != null)) {
          current.flete_neto = r2(nums[0] + nums[1]);
          current.fuel = r2(nums[2] + nums[3]);
          // % de fuel de la guía (09/12): descuento del fuel ÷ descuento del flete.
          current.fuel_pct = pctDeColumnas(nums[1], nums[3]);
        } else if (nums.length === 2 && nums.every((n) => n != null)) {
          // Dos columnas = UPS facturó el flete SIN fuel (09/12). Se marca para poder
          // decir cuánto fuel no cobró; el costo de la guía no cambia.
          current.sin_fuel = true;
        }
        state = 'neto';
      }
      continue;
    }

    if (state === 'neto') {
      const netoMatch = line.match(/^(-?[\d.,]+)$/);
      if (netoMatch) {
        current.neto = parseImporte(netoMatch[1]);
        state = 'cargos';
      }
      continue;
    }

    if (state === 'cargos') {
      const cargoMatch = line.match(/^(.+?)\s{2,}(-?[\d.,]+)$/);
      if (cargoMatch && /[A-Za-záéíóúñÁÉÍÓÚÑ]/.test(cargoMatch[1])) {
        const monto = parseImporte(cargoMatch[2]);
        if (monto == null) {
          advertencias.push({
            tipo: 'cargo_ilegible',
            guia: current.tracking,
            detalle: `No se pudo interpretar el importe del cargo "${cargoMatch[1].trim()}": "${cargoMatch[2]}".`,
          });
        } else {
          current.cargos.push({ nombre: cargoMatch[1].trim(), monto });
        }
      }
    }
  }

  cerrarActual();

  // ─── Guías repetidas ───────────────────────────────────────────────────────
  //
  // Antes se descartaba toda repetición asumiendo que era un artefacto de paginado
  // del PDF. Pero UPS re-factura guías de verdad (correcciones de peso, reintentos,
  // cargos tardíos), y esas repeticiones desaparecían sin dejar rastro.
  //
  // Discriminador: si las apariciones tienen EXACTAMENTE los mismos importes, es
  // paginado y se deduplica en silencio. Si difieren, es una re-facturación real y
  // se avisa, con los montos de cada una, para que lo decida una persona. NO se suman
  // solas: sumar plata sin que nadie mire es justo lo que hay que evitar.
  const porTracking = new Map();
  for (const g of guias) {
    if (!porTracking.has(g.tracking)) porTracking.set(g.tracking, []);
    porTracking.get(g.tracking).push(g);
  }

  const unicas = [];
  for (const [tracking, ocurrencias] of porTracking) {
    unicas.push(ocurrencias[0]);
    if (ocurrencias.length === 1) continue;

    const firma = (g) =>
      JSON.stringify([g.neto, g.cargos.map((c) => [c.nombre, c.monto]).sort()]);
    const todasIguales = ocurrencias.every((g) => firma(g) === firma(ocurrencias[0]));

    if (!todasIguales) {
      advertencias.push({
        tipo: 'guia_refacturada',
        guia: tracking,
        detalle:
          `La guía aparece ${ocurrencias.length} veces con importes DISTINTOS. `
          + 'Se tomó la primera; las otras NO se sumaron. Revisar si UPS la re-facturó.',
        montos: ocurrencias.map((g) =>
          r2((g.neto ?? 0) + g.cargos.reduce((s, c) => s + c.monto, 0))
        ),
      });
    }
  }

  // ─── Armado del resultado ──────────────────────────────────────────────────

  const resultado = unicas.map((g) => {
    const total_recargos = r2(g.cargos.reduce((s, c) => s + c.monto, 0));

    // neto null = la máquina de estados no encontró el importe. NO se degrada a 0:
    // se propaga como null y se avisa, para que el que carga decida qué hacer.
    let costo_total = null;
    if (g.neto == null) {
      advertencias.push({
        tipo: 'sin_neto',
        guia: g.tracking,
        detalle:
          'No se pudo leer el importe neto de la guía (probablemente cambió el formato '
          + 'del PDF). La guía NO tiene costo calculable.',
      });
    } else {
      costo_total = r2(g.neto + total_recargos);
    }

    return {
      numero_guia: g.tracking,
      pais: g.pais,
      peso: g.peso,
      neto: g.neto,
      flete_neto: g.flete_neto ?? null,
      fuel: g.fuel ?? null,
      fecha_guia: g.fecha_guia ?? null,
      fuel_pct: g.fuel_pct ?? null,
      sin_fuel: !!g.sin_fuel,
      total_recargos,
      costo_total,
      // Desglose de recargos por tipo (Additional Handling, Large Package, etc.).
      // Se persiste en factura_guias.cargos_json para el cruce "recargos facturados
      // vs cobrados". Cada item: { nombre, monto }.
      cargos: g.cargos,
    };
  });

  // ─── Reconciliación contra el total del PDF ────────────────────────────────
  //
  // Chequeo que en producción no existía (sí estaba, con el número hardcodeado, en
  // scripts/diagnostico_factura.js). Sobre la factura de ejemplo la suma de guías da
  // 3.068,33 y el total declarado 3.159,55: la diferencia son las percepciones de
  // Ingresos Brutos del pie, que UPS efectivamente cobra.
  //
  // Acá NO se decide si esa diferencia forma parte del costo del envío — es una
  // decisión de negocio de Felipe. Lo que se hace es DECIRLO, en vez de guardar el
  // subtotal como si fuera el total y dejar el margen inflado ~3% en toda guía UPS.
  const total_declarado = leerTotalDeclarado(lines);
  const conCosto = resultado.filter((g) => g.costo_total != null);
  const suma_guias = r2(conCosto.reduce((s, g) => s + g.costo_total, 0));

  const subtotal_factura = leerSubtotalFactura(lines);

  let diferencia = null;
  let cuadra = null;
  // Percepción de Ingresos Brutos. Hasta el 05/10/2026 se repartía entre las guías
  // proporcional al costo (decisión del 29/07). Felipe lo revirtió el 05/10: confundía a
  // administración ("el costo del envío no es lo que dice la factura por guía"). Ahora
  // NO se reparte: queda registrada en la cabecera de la factura (facturas_cargadas.
  // percepciones) como costo de la empresa, fuera de los envíos. Si la suma de las guías
  // cuadra con el subtotal del pie, la factura se da por cuadrada y la diferencia es la
  // percepción.
  let percepciones = null;
  const percepciones_repartidas = false;

  if (total_declarado != null) {
    diferencia = r2(total_declarado - suma_guias);
    cuadra = Math.abs(diferencia) < 0.05;

    const subtotalCuadra = subtotal_factura != null
      && Math.abs(subtotal_factura - suma_guias) < 0.05;

    if (!cuadra && subtotalCuadra) {
      percepciones = r2(total_declarado - subtotal_factura);
      cuadra = true;
      advertencias.push({
        tipo: 'percepcion_aparte',
        detalle:
          `La factura incluye USD ${percepciones.toFixed(2)} de percepción de Ingresos Brutos. `
          + 'No se reparte entre los envíos: queda registrada en la factura como costo de la empresa.',
      });
    } else if (!cuadra) {
      advertencias.push({
        tipo: 'total_no_cuadra',
        detalle:
          `La suma de las guías (USD ${suma_guias.toFixed(2)}) no coincide con el total `
          + `declarado en la factura (USD ${total_declarado.toFixed(2)}). `
          + `Diferencia: USD ${diferencia.toFixed(2)}. `
          + (subtotal_factura == null
            ? 'No se pudo leer el subtotal del pie, así que NO se repartió percepción: '
              + 'la diferencia puede ser una guía que no se leyó.'
            : `El subtotal del pie dice USD ${subtotal_factura.toFixed(2)}, que tampoco `
              + 'coincide con las guías. NO se repartió percepción: revisá la factura.'),
      });
    }
  } else {
    advertencias.push({
      tipo: 'sin_total_declarado',
      detalle:
        'No se pudo leer el total de la factura del PDF, así que no se pudo verificar '
        + 'que la suma de las guías cuadre.',
    });
  }

  if (resultado.length === 0) {
    advertencias.push({
      tipo: 'sin_guias',
      detalle:
        'No se detectó ninguna guía en el PDF. Puede que UPS haya cambiado el formato '
        + 'o que el archivo no sea una factura.',
    });
  }

  // Fuel que UPS no facturó (09/12): marca cada guía sin fuel con lo que le hubiera
  // correspondido y arma el resumen. Solo informa: no toca el costo de ninguna guía.
  const sin_fuel = calcularFuelNoCobrado(resultado);

  return {
    tipo: 'flete',
    numero_factura,
    fecha_factura,
    guias: resultado,
    sin_fuel,
    total_declarado,
    subtotal_factura,
    suma_guias,
    diferencia,
    cuadra,
    percepciones,
    percepciones_repartidas,
    // suma final, ya con la percepción adentro de cada guía
    suma_guias_final: r2(conCosto.reduce((s, g) => s + g.costo_total, 0)),
    advertencias,
  };
}

const CONCEPTO_IMPUESTOS = 'Gastos de importación en destino';

function extraerImpuestosDestino(lines, { numero_factura, fecha_factura, advertencias }) {
  const guias = [];
  const IMPORTE = /(-?[\d.]*\d,\d{2})/;
  const importeDe = (texto) => { const m = String(texto || '').match(IMPORTE); return m ? parseImporte(m[1]) : null; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // "146,95     GUIA 1Z327W096797194442" — pdf-parse pone el importe adelante. Por si
    // alguna vez viene al revés, se buscan la guía y el importe por separado en la línea.
    const g = line.match(/GUIA\s+(1Z\w{16})/i);
    if (!g) continue;
    let monto = importeDe(line.replace(g[0], ' '));
    let cargos = monto != null ? [{ nombre: CONCEPTO_IMPUESTOS, monto }] : [];
    // Facturas desde noviembre/2026 (0001-00932772 y 00932774, 05/11): la guía viene SOLA
    // en su renglón y los importes en los siguientes, uno por concepto (puede haber varios:
    // 2,50 + 17,50 + 1,60), cada uno pegado a "GASTOS DE IMPORTACION EN DESTINO":
    //   GUIA 1Z327W096798453302
    //            2,50     GASTOS DE IMPORTACION EN DESTINO
    //           17,50     GASTOS DE IMPORTACION EN DESTINO
    // Si en el renglón de la guía no hay importe, se toman los renglones siguientes con el
    // concepto y un importe (hasta la próxima guía o el primer renglón que no es eso) y se
    // suman. Como último recurso, el primer importe de los dos renglones vecinos.
    if (monto == null) {
      const lineas = [];
      for (let k = i + 1; k < lines.length && !/GUIA\s+1Z/i.test(lines[k]); k++) {
        if (/GASTOS DE IMPORTACION EN DESTINO/i.test(lines[k]) && importeDe(lines[k]) != null) lineas.push(importeDe(lines[k]));
        else if (lineas.length || lines[k].trim()) break;
      }
      if (lineas.length) {
        monto = r2(lineas.reduce((t, x) => t + x, 0));
        cargos = lineas.map((x) => ({ nombre: CONCEPTO_IMPUESTOS, monto: x }));
      } else {
        const vecino = [i + 1, i - 1].find((k) => k >= 0 && k < lines.length && !/GUIA\s+1Z/i.test(lines[k]) && !/^\s*\d{30,}/.test(lines[k]) && importeDe(lines[k]) != null);
        if (vecino != null) { monto = importeDe(lines[vecino]); cargos = [{ nombre: CONCEPTO_IMPUESTOS, monto }]; }
      }
    }
    if (monto == null) {
      advertencias.push({
        tipo: 'guia_sin_importe',
        detalle: `La guía ${g[1]} aparece en la factura de impuestos pero no se pudo leer su importe.`,
      });
    }
    guias.push({
      tracking: g[1],
      numero_guia: g[1],
      peso: null,
      pais: null,
      neto: null,
      total_recargos: 0,
      percepcion: null,
      costo_total: monto,
      cargos,
    });
  }

  const total_declarado = leerTotalDeclarado(lines);
  const conCosto = guias.filter((g) => g.costo_total != null);
  const suma_guias = r2(conCosto.reduce((s, g) => s + g.costo_total, 0));
  let diferencia = null;
  let cuadra = null;
  if (total_declarado != null) {
    diferencia = r2(total_declarado - suma_guias);
    cuadra = Math.abs(diferencia) < 0.05;
    if (!cuadra) {
      advertencias.push({
        tipo: 'total_no_cuadra',
        detalle: `La suma de las guías (USD ${suma_guias.toFixed(2)}) no coincide con el total de la `
          + `factura de impuestos (USD ${total_declarado.toFixed(2)}). Diferencia: USD ${diferencia.toFixed(2)}. Revisá la factura.`,
      });
    }
  } else {
    advertencias.push({
      tipo: 'sin_total_declarado',
      detalle: 'No se pudo leer el total de la factura del PDF, así que no se pudo verificar que la suma de las guías cuadre.',
    });
  }
  if (guias.length === 0) {
    advertencias.push({
      tipo: 'sin_guias',
      detalle: 'La factura dice "Gastos de importación en destino" pero no se encontró ninguna guía.',
    });
  }

  return {
    tipo: 'impuestos',
    numero_factura,
    fecha_factura,
    guias,
    total_declarado,
    subtotal_factura: suma_guias,
    suma_guias,
    diferencia,
    cuadra,
    percepciones: null,
    percepciones_repartidas: false,
    suma_guias_final: suma_guias,
    advertencias,
  };
}

module.exports = { extraerFacturaUPS, extraerFacturaUPSDesdeTexto, parseImporte, CONCEPTO_IMPUESTOS };
