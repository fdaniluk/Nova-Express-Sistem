// Fuel que UPS NO facturó (09/12/2026, pedido de Felipe: "estaría bueno que este número lo
// muestre a la hora de la carga de facturas").
//
// En la factura de flete de UPS casi todas las guías traen cuatro columnas (tarifario,
// descuento, sobrecargo de combustible y su descuento). Algunas vienen con DOS: solo el
// flete, sin fuel. Medido el 09/12 sobre 28 facturas (mayo a noviembre): 44 de 386 guías,
// y cada mes más (25 de 84 en noviembre). No se sabe por qué UPS las factura así ni si lo
// va a cobrar después; mientras tanto es plata que entra al profit y conviene verla.
//
// Cuánto fuel es: el % que UPS usó ESA semana × (flete facturado + recargos facturados que
// llevan fuel). El % sale de las otras guías de la misma factura que sí traen fuel:
//   % = descuento del fuel ÷ descuento del flete (cae siempre en la grilla de 0,25).
// UPS usa un solo % por semana, así que se toma el de las guías del mismo día; si ese día
// no hay ninguna, el del día más cercano (hasta 10 días).
//
// Sobre qué recargos cobra fuel UPS (342 guías, las 342 cierran al centavo): surge,
// manejo adicional, mayor tamaño, residencial, área extendida/remota y recargo por
// demanda. NO sobre valor declarado, IPF, DDP, corrección de dirección ni derechos.
// Detalle en el doc del proyecto FUEL-SOBRE-RECARGOS-09-12.md.
//
// Solo lectura: marca las guías y devuelve el resumen. No toca costos.

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const RECARGO_CON_FUEL = /SURGE|INCREMENTO DE VOLUMEN|ADDITIONAL HANDLING|LARGE PACKAGE|RESIDENTIAL|EXTENDED AREA|REMOTE AREA|DEMANDA/i;
const DIAS_MAX = 10;

// % de fuel de una guía con cuatro columnas. Se ajusta a la grilla de 0,25 cuando está a
// menos de 0,04 (es redondeo de centavos); si no, se deja con dos decimales.
function pctDeColumnas(descuentoFlete, descuentoFuel) {
  const df = Number(descuentoFlete), du = Number(descuentoFuel);
  if (!df || !Number.isFinite(df) || !Number.isFinite(du)) return null;
  const p = (du / df) * 100;
  if (!(p > 0 && p < 100)) return null;
  const grilla = Math.round(p * 4) / 4;
  return Math.abs(p - grilla) < 0.04 ? grilla : r2(p);
}

// Suma de los recargos de la guía que llevan fuel. Se netean primero por nombre, porque
// UPS repite renglones en +x / −x (el "paper invoice" viene +4 y −4).
function recargosConFuel(cargos) {
  const neto = {};
  for (const c of (cargos || [])) {
    const k = String(c.nombre || '').replace(/\s+/g, ' ').trim();
    neto[k] = r2((neto[k] || 0) + (Number(c.monto) || 0));
  }
  return r2(Object.entries(neto).filter(([k]) => RECARGO_CON_FUEL.test(k)).reduce((s, [, m]) => s + m, 0));
}

function diaDe(fecha) {                       // 'DD/MM/AAAA' → número de día
  const m = String(fecha || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])) / 864e5 : null;
}

// Marca en cada guía sin fuel `fuel_pct_semana` y `fuel_no_cobrado`, y devuelve el resumen.
// Espera guías con { sin_fuel, fuel_pct, fecha_guia, neto, cargos } (las arma el lector de UPS).
function calcularFuelNoCobrado(guias) {
  const porDia = new Map();                   // día → { % → cantidad }
  for (const g of (guias || [])) {
    const d = diaDe(g.fecha_guia);
    if (g.fuel_pct == null || d == null) continue;
    if (!porDia.has(d)) porDia.set(d, {});
    porDia.get(d)[g.fuel_pct] = (porDia.get(d)[g.fuel_pct] || 0) + 1;
  }
  const moda = (o) => Number(Object.entries(o).sort((a, b) => b[1] - a[1])[0][0]);
  const pctDelDia = (d) => {
    if (d == null || !porDia.size) return null;
    if (porDia.has(d)) return moda(porDia.get(d));
    let mejor = null;
    for (const k of porDia.keys()) { const dist = Math.abs(k - d); if (!mejor || dist < mejor.dist) mejor = { dist, k }; }
    return mejor.dist <= DIAS_MAX ? moda(porDia.get(mejor.k)) : null;
  };

  const lista = [];
  let total = 0, sinPct = 0;
  for (const g of (guias || [])) {
    if (!g.sin_fuel || g.neto == null) continue;
    const pct = pctDelDia(diaDe(g.fecha_guia));
    const base = r2(Number(g.neto) + recargosConFuel(g.cargos));
    g.fuel_pct_semana = pct;
    g.fuel_no_cobrado = pct == null ? null : r2(base * pct / 100);
    if (g.fuel_no_cobrado == null) sinPct++; else total += g.fuel_no_cobrado;
    lista.push({
      numero_guia: g.numero_guia, pais: g.pais ?? null, peso: g.peso ?? null, fecha_guia: g.fecha_guia ?? null,
      base, pct, fuel_no_cobrado: g.fuel_no_cobrado,
    });
  }
  return { guias: lista.length, fuel_no_cobrado: r2(total), sin_pct: sinPct, lista };
}

module.exports = { calcularFuelNoCobrado, pctDeColumnas, recargosConFuel, RECARGO_CON_FUEL };
