// Descomposición canónica de la VENTA de un envío (read-only).
//
// Toma el total_cobrado ya guardado (que incluye el profit cargado por el dueño) y lo parte
// en flete / fuel / seguro / adicional respetando la invariante:
//     flete + fuel + seguro + adicional === total_cobrado
//
// Es la MISMA lógica que usa la liquidación (liquidacion.model.js → calcularItem) para el
// desglose de cara al cliente. NO recotiza, NO aplica profit, NO usa el motor cotizarEnvio ni
// descomponerPrecioBase. Usa el fuel_pct congelado que se le pase (el del envío, no el de hoy).
//
// Criterio: seguro y adicional (cargos itemizados reales) se muestran tal cual; flete+fuel
// balancean el resto del total para que la suma cierre exacto en total_cobrado.
//
// Esta función NO incluye el "adicional manual" de una liquidación puntual (ese es un extra
// que se agrega aparte, encima de lo cobrado); acá solo se descompone lo que ya está cargado.

const { redondear2 } = require('../services/calculos.service');

// El surge de UPS es el ÚNICO cargo del courier al que se le aplica combustible: UPS lo
// factura así y el motor hace lo mismo (fuel = (flete + surge) × pct). Pero el desglose al
// costo congela el surge PELADO en `adicionales`, y el fuel del surge queda dentro de la
// columna `fuel`. Si acá se descompone la venta restando el surge pelado, ese fuel no tiene
// dónde ir y cae adentro del flete. Para un cliente por kilo, el flete deja de ser kg × precio.
//
// Lo encontró la oficina el 02/09/2026 comparando la liquidación de cueros contra su Excel:
// 3 a 11 USD de más en el flete de cada envío, siempre exactamente surge × fuel / (1 + fuel).
// El TOTAL estaba bien; el reparto no. Desde entonces el surge va a Adicional CON su fuel y
// el flete queda clavado en kg × precio (o flete de tabla × (1 + profit)).
//
// Lee el desglose por tipo que dejó el alta (envios.extras_json). Los envíos anteriores a
// esa columna no tienen cómo separar el surge y quedan como estaban: el total cierra igual.
function surgeDe(extras) {
  let lista = extras;
  if (typeof lista === 'string') {
    try { lista = JSON.parse(lista); } catch { lista = []; }
  }
  if (!Array.isArray(lista)) return 0;
  return lista
    .filter((e) => e && e.tipo === 'surge')
    .reduce((s, e) => s + (Number(e.monto) || 0), 0);
}

// GoGreen de VENTA (15/12/2026). DHL dejó de cobrarle el GoGreen a Nova, así que salió del
// costo (`adicionales` / extras_json), pero al cliente se le sigue cobrando hasta 50 kg. Ese
// monto queda congelado en envios.gogreen_venta y acá se suma al Adicional de la venta, con
// su renglón "GoGreen", para que el flete siga siendo kg × precio (o flete × (1 + profit)).
// NULL o 0 = envío anterior al cambio (el GoGreen ya viene dentro de `adicionales`) o sin GoGreen.
function gogreenVentaDe(datos) {
  const n = Number(datos && datos.gogreen_venta);
  return n > 0 ? redondear2(n) : 0;
}

// datos: { total_cobrado, seguro, adicionales, derechos, otros, fuel_pct, extras, gogreen_venta }
// fuel_pct: porcentaje congelado del envío (ej. 27.5). Si es null/undefined se trata como 0
//           (el que quiera el comportamiento histórico de fallback a config debe resolverlo antes).
// extras:   el desglose por tipo del envío (array o el JSON crudo de envios.extras_json).
//           Opcional: sin él no se puede separar el surge y el reparto es el histórico.
// Desglose de venta ajustado A MANO (02/11/2026, pedido de Felipe): en algunos envíos la
// oficina necesita corregir cómo se reparte la venta (flete / fuel / seguro / adicional) sin
// tocar el total, o moviendo el total. Salidas lo guarda en envios.venta_json y acá manda
// SOLO si cierra con total_cobrado (±1 centavo): si el total cambió por otro lado, el
// ajuste viejo ya no sirve y se vuelve al reparto automático.
function ventaManualDe(datos) {
  let v = datos.venta_json;
  if (!v) return null;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return null; } }
  if (!v || typeof v !== 'object') return null;
  const n = (x) => redondear2(Number(x) || 0);
  const out = { flete: n(v.flete), fuel: n(v.fuel), seguro: n(v.seguro), adicional: n(v.adicional) };
  const total = redondear2(datos.total_cobrado || 0);
  const suma = redondear2(out.flete + out.fuel + out.seguro + out.adicional);
  if (Math.abs(suma - total) > 0.011) return null;
  return { ...out, total };
}

// Fuel que lleva el surge en la VENTA. Lo normal: el mismo fuel de la venta. La excepción
// (04/12/2026, pedido de Felipe): el cliente "sin fuel" (fuel propio 0 %). Su renglón de fuel
// va en cero, pero el surge se le cobra con el fuel de la compra adentro, sin aclararlo.
// Ese fuel llega en datos.fuel_surge_pct (lo pasa quien llama, solo si fuel_pct_venta = 0).
function fuelSurgeDe(datos, fuelDecimal) {
  if (fuelDecimal > 0) return fuelDecimal;
  const p = Number(datos.fuel_surge_pct);
  return p > 0 ? p / 100 : 0;
}

function descomponerVenta(datos = {}) {
  const manual = ventaManualDe(datos);
  if (manual) return manual;
  const fuelPct =
    datos.fuel_pct !== null && datos.fuel_pct !== undefined ? datos.fuel_pct : 0;
  const fuelDecimal = fuelPct / 100;

  // Valores que se muestran tal cual (forman parte de total_cobrado):
  const totalCobrado = redondear2(datos.total_cobrado || 0);
  const seguro = redondear2(datos.seguro || 0);
  // El fuel del surge se muestra junto al surge, en Adicional (ver arriba).
  const fuelSurge = redondear2(surgeDe(datos.extras) * fuelSurgeDe(datos, fuelDecimal));
  // Venta SIN fuel (cliente con el combustible adentro del precio, 04/12/2026): `adicionales`
  // es el RESTO del costo (total − flete − seguro − fuel) y arrastra el centavo de redondeo
  // del fuel de la compra. Con fuel en la venta ese centavo se pierde entre flete y fuel; sin
  // fuel caía entero en el flete y un cliente de USD 8 × 20 kg veía 159,99. Acá se usa la
  // suma de los recargos uno por uno (surge 10,00 + procesamiento 2,50), que es lo exacto.
  // Solo si difiere en centavos: una diferencia mayor es otra cosa y se deja como está.
  let adicionalesBase = datos.adicionales || 0;
  if (!(fuelDecimal > 0)) {
    const lista = parseExtras(datos.extras).filter((x) => x && Number(x.monto) > 0);
    if (lista.length) {
      const suma = redondear2(lista.reduce((s, x) => s + redondear2(Number(x.monto)), 0));
      if (Math.abs(suma - adicionalesBase) <= 0.021) adicionalesBase = suma;
    }
  }
  // Adicionales itemizados guardados (surge en extras_json, derechos, otros) + el fuel del surge.
  const adicional = redondear2(
    adicionalesBase + (datos.derechos || 0) + (datos.otros || 0) + fuelSurge + gogreenVentaDe(datos)
  );

  // flete+fuel balancean el resto del total cobrado, respetando la proporción de fuel.
  const base = redondear2(totalCobrado - seguro - adicional);
  const flete = redondear2(base / (1 + fuelDecimal));
  const fuel = redondear2(base - flete);

  // Invariante: flete + fuel + seguro + adicional === totalCobrado.
  return { flete, fuel, seguro, adicional, total: totalCobrado };
}

// Rótulos de cara al cliente para los tipos del desglose del alta (envios.extras_json).
// El GoGreen y el surge son los que la oficina pregunta seguido: los dos van en Adicional,
// nunca en el flete (Felipe, 07/09/2026). El surge se muestra CON su fuel, porque así lo
// factura UPS y así lo reparte descomponerVenta.
const LABEL_ADICIONAL = {
  surge: 'Surge fee (con fuel)',
  gogreen: 'GoGreen',
  manejo: 'Manejo adicional',
  contorno: 'Mayor tamaño',
  demanda_irregular: 'Recargo por demanda (bultos irregulares)',
  remota: 'Área remota',
  // Los tipos que produce labelATipo (calculos.service): antes no tenían rótulo acá y el
  // Excel al cliente mostraba el label crudo del motor (29/09/2026).
  area_remota: 'Área remota',
  area_extendida: 'Área extendida',
  oversize: 'Exceso de medida',
  residencial: 'Entrega residencial',
  ddp: 'DDP',
  ipf: 'Procesamiento internacional',
  proteccion_doc: 'Protección de documentos',
  sobrepeso: 'Sobrepeso',
  exceso: 'Exceso de medida',
  no_convencional: 'Pieza no convencional',
};

function parseExtras(extras) {
  let lista = extras;
  if (typeof lista === 'string') {
    try { lista = JSON.parse(lista); } catch { lista = []; }
  }
  return Array.isArray(lista) ? lista : [];
}

// El detalle de la columna Adicional de la venta: qué cargos la componen, uno por línea,
// con la misma plata que descomponerVenta() pone en `adicional` (la suma cierra exacto; si
// el redondeo desvía centavos, la diferencia va en una línea "Otros cargos"). Read-only.
// datos: los mismos de descomponerVenta. Devuelve [{ tipo, label, monto }] en el orden del alta.
function detallarAdicional(datos = {}) {
  const fuelPct = datos.fuel_pct !== null && datos.fuel_pct !== undefined ? datos.fuel_pct : 0;
  const fuelDecimal = fuelPct / 100;
  const lineas = [];
  for (const x of parseExtras(datos.extras)) {
    if (!x || !(Number(x.monto) > 0)) continue;
    const tipo = String(x.tipo || 'otro');
    // Venta sin fuel (cliente con fuel propio 0 %): el rótulo no dice "(con fuel)", aunque
    // el surge lleve adentro el fuel de la compra (ver fuelSurgeDe).
    const label = (tipo === 'surge' && !(fuelDecimal > 0)) ? 'Surge fee' : (LABEL_ADICIONAL[tipo] || x.label || 'Recargo');
    // El surge va con su fuel, calculado IGUAL que en descomponerVenta (surge redondeado +
    // fuel del surge redondeado), para que la suma cierre al centavo.
    const monto = tipo === 'surge'
      ? redondear2(redondear2(Number(x.monto)) + redondear2(Number(x.monto) * fuelSurgeDe(datos, fuelDecimal)))
      : redondear2(Number(x.monto));
    lineas.push({ tipo, label, monto });
  }
  // Envíos sin desglose por tipo (anteriores a extras_json): el bloque entero de adicionales
  // congelado en el alta va en una sola línea, que es toda la verdad que hay.
  if (!lineas.length && Number(datos.adicionales) > 0) {
    lineas.push({ tipo: 'adicionales', label: 'Recargos del courier', monto: redondear2(datos.adicionales) });
  }
  // GoGreen que se cobra al cliente y no está en el costo (ver gogreenVentaDe).
  const ggVenta = gogreenVentaDe(datos);
  if (ggVenta > 0) lineas.push({ tipo: 'gogreen', label: LABEL_ADICIONAL.gogreen, monto: ggVenta });
  if (Number(datos.derechos) > 0) lineas.push({ tipo: 'derechos', label: 'Derechos / impuestos', monto: redondear2(datos.derechos) });
  if (Number(datos.otros) > 0) lineas.push({ tipo: 'otros', label: 'Otros', monto: redondear2(datos.otros) });

  const objetivo = descomponerVenta(datos).adicional;
  const suma = redondear2(lineas.reduce((s, l) => s + l.monto, 0));
  const dif = redondear2(objetivo - suma);
  // Venta ajustada a mano: lo que la oficina movió en Adicional va en su propia línea, con
  // signo, para que el cliente vea de dónde sale el número (y la suma cierre igual).
  if (ventaManualDe(datos) && Math.abs(dif) >= 0.01) {
    lineas.push({ tipo: 'ajuste', label: 'Ajuste', monto: dif });
  } else if (Math.abs(dif) >= 0.01) {
    // Centavos de redondeo (el residual `adicionales` del alta vs. la suma de sus extras): se
    // absorben en la línea más grande, no merecen una línea propia. Una diferencia mayor sí.
    if (Math.abs(dif) < 0.05 && lineas.length) {
      const mayor = lineas.reduce((a, b) => (b.monto > a.monto ? b : a));
      mayor.monto = redondear2(mayor.monto + dif);
    } else {
      lineas.push({ tipo: 'ajuste', label: 'Otros cargos', monto: dif });
    }
  }
  return lineas;
}

module.exports = {
  ventaManualDe, descomponerVenta, surgeDe, detallarAdicional, gogreenVentaDe, LABEL_ADICIONAL };
