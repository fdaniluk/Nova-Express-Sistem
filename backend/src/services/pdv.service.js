// Puntos de venta (01/12/2026). Locales que venden envíos de Nova Express con una tarifa
// propia, simple y por escalones. Esta primera etapa es solo el COTIZADOR, visible para
// administradores, para verlo andar y corregirlo antes de abrirlo a los locales.
//
// La tarifa todavía se está definiendo (la corrige Marcelo): lo de acá abajo son los
// VALORES DE TRABAJO del Excel "Tarifas Puntos de Ventas Nova Express". Cuando se cierren,
// pasan a una pantalla de configuración; por ahora viven en este archivo, en un solo lugar.
//
//   precio al cliente = tarifa base × (1 − descuento)
//   ganancia del punto = precio al cliente × comisión
//   extracargos (manejo, residencial, área remota, seguro…) = al costo, calculados por el
//   mismo motor del cotizador de la oficina, y sin ganancia para el punto (a confirmar con
//   Marcelo).
const CONFIG = {
  provisorio: true,
  descuento_pct: 10,
  comision_pct: 20,
  // Zonas de venta. La equivalencia país → zona es provisoria (ver puntos-venta.js).
  zonas: ['América', 'América del Norte', 'Europa', 'Resto del mundo'],
  escalones: [0.5, 1, 2, 5, 10, 15, 20, 25],
  // Lo que un punto de venta NO puede despachar (cartel rojo en el cotizador). El peso por
  // caja es el tope que pidió Felipe para los locales (01/12/2026): 50 kg. Las medidas son
  // las del motor (cotizador-core TOPES_PIEZA): lado más largo y largo + contorno.
  topes_caja: { peso_kg: 50, lado_cm: 274, contorno_cm: 400 },
  // Tarifa base en USD, sin extracargos: [zona 1, zona 2, zona 3, zona 4].
  tarifa: {
    documento: {
      0.5: [81.60, 85.50, 137.50, 174.40],
    },
    paquete: {
      0.5: [83.90, 87.90, 137.50, 174.40],
      1: [113.00, 118.40, 183.00, 225.80],
      2: [147.70, 154.70, 233.90, 282.80],
      5: [185.70, 194.50, 297.80, 390.10],
      10: [202.50, 212.10, 390.90, 487.40],
      15: [265.10, 277.70, 424.50, 541.10],
      20: [305.40, 319.90, 458.10, 595.90],
      25: [368.00, 385.50, 501.40, 657.40],
    },
  },
};

function config() {
  return JSON.parse(JSON.stringify(CONFIG));
}

module.exports = { config };
