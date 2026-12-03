// Puntos de venta (01/12/2026). Locales que venden envíos de Nova Express con una tarifa
// propia, simple y por escalones. Esta primera etapa es solo el COTIZADOR, visible para
// administradores, para verlo andar y corregirlo antes de abrirlo a los locales.
//
// La tarifa todavía se está definiendo (la corrige Marcelo): lo de acá abajo son los
// VALORES DE TRABAJO del Excel "Tarifas Puntos de Ventas Nova Express". Cuando se cierren,
// pasan a una pantalla de configuración; por ahora viven en este archivo, en un solo lugar.
//
//   flete y combustible = tarifa base × (1 − descuento) [× (1 + fuel de Nova) si la tabla es solo flete]
//   ganancia del punto  = flete y combustible × comisión
//   recargo por demanda (surge) = al costo, con el fuel de Nova encima, como en el cotizador
//   extracargos (manejo, área remota, seguro…) = al costo, calculados por el mismo motor del
//   cotizador de la oficina, y sin ganancia para el punto (a confirmar con Marcelo).
//
// EL FUEL (03/12/2026, Felipe): "vive en segundo plano". La tarifa definitiva va a venir SOLO
// POR FLETE y el sistema le suma el fuel de Nova que ya está cargado en Configuración, igual
// que un cotizador común; al vendedor se le muestra junto ("Flete y combustible"), nunca el %.
// La tabla de trabajo de abajo todavía trae un 40 % de fuel adentro: por eso
// `tarifa_incluye_fuel` está en true y a esa tabla NO se le vuelve a sumar. El día que se
// carguen las tarifas solo por flete, se pasa a false y listo.
const CONFIG = {
  provisorio: true,
  tarifa_incluye_fuel: true,
  descuento_pct: 10,
  comision_pct: 20,
  // Zonas de venta. La equivalencia país → zona es provisoria (ver puntos-venta.js).
  zonas: ['América', 'América del Norte', 'Europa', 'Resto del mundo'],
  escalones: [0.5, 1, 2, 5, 10, 15, 20, 25, 30, 32],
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
      // ⚠ RELLENO DE PRUEBA (03/12/2026, pedido de Felipe): la tabla llegaba a 25 kg y no dejaba
      // cotizar nada más pesado. Hasta que Marcelo cierre la tarifa, se sigue la progresión de
      // la tabla (lo que sube por kilo entre 15 y 25 kg, en cada zona) hasta 32 kg.
      // NO son valores acordados con nadie: se reemplazan con la tarifa definitiva.
      30: [419.50, 439.40, 539.90, 715.60],
      32: [440.00, 461.00, 555.20, 738.80],
    },
  },
  // ⚠ RELLENO DE PRUEBA, igual que los escalones de 30 y 32: de 32 kg para arriba se "plancha"
  // como en los tarifarios de Nova, a un valor por kilo fijo por zona (el de 32 kg ÷ 32), sobre
  // los kilos facturables redondeados para arriba y con el precio de 32 kg como mínimo.
  por_kilo: { desde_kg: 32, valores: [13.75, 14.41, 17.35, 23.09], relleno: true },
};

function config() {
  return JSON.parse(JSON.stringify(CONFIG));
}

// ── Pedidos: los datos que carga el local para que la oficina arme la guía ──────────────
const { getDb } = require('../db');

function error400(msg) { const e = new Error(msg); e.status = 400; return e; }
const txt = (v, max = 160) => String(v == null ? '' : v).trim().slice(0, max);
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const MOTIVOS = ['Regalo', 'Venta', 'Muestra sin valor comercial', 'Efectos personales', 'Documentos'];
const CAMPOS_REMITENTE = [['nombre', 'el nombre de quien lo manda'], ['documento', 'el DNI o CUIT de quien lo manda'], ['telefono', 'el teléfono de quien lo manda'], ['direccion', 'la dirección de quien lo manda'], ['localidad', 'la localidad de quien lo manda'], ['cp', 'el código postal de quien lo manda']];
const CAMPOS_DESTINATARIO = [['nombre', 'el nombre de quien lo recibe'], ['telefono', 'el teléfono de quien lo recibe'], ['direccion', 'la dirección de quien lo recibe'], ['ciudad', 'la ciudad de quien lo recibe'], ['cp', 'el código postal de quien lo recibe']];

function persona(datos, obligatorios, opcionales) {
  const out = {};
  for (const [k, que] of obligatorios) {
    out[k] = txt(datos && datos[k]);
    if (!out[k]) throw error400(`Falta ${que}`);
  }
  for (const k of opcionales) out[k] = txt(datos && datos[k]);
  if (out.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(out.email)) throw error400('El mail no parece válido');
  return out;
}

// Valida y ordena lo que manda la pantalla. Todo lo que falte se dice en palabras: el que
// carga no conoce el rubro y tiene que saber qué pedirle al cliente.
function normalizarPedido(body = {}) {
  const cot = body.cotizacion || {};
  const pais = txt(cot.pais, 80);
  if (!pais) throw error400('Falta el país de destino: cotizá el envío antes de cargar los datos');
  const total = r2(cot.total);
  if (!(total > 0)) throw error400('Falta el precio: cotizá el envío antes de cargar los datos');
  const bultos = (Array.isArray(cot.bultos) ? cot.bultos : []).slice(0, 30).map((b) => ({ peso: r2(b.peso), largo: r2(b.largo), ancho: r2(b.ancho), alto: r2(b.alto) })).filter((b) => b.peso > 0);
  if (!bultos.length) throw error400('Falta el peso del envío: cotizalo antes de cargar los datos');
  const contenido = cot.contenido === 'documento' ? 'documento' : 'paquete';
  const cotizacion = {
    pais, contenido, bultos, total, ganancia: r2(cot.ganancia),
    valor: r2(cot.valor), cp: txt(cot.cp, 12), asegurado: !!cot.asegurado, entrega: ['extendida', 'remota'].includes(cot.entrega) ? cot.entrega : 'normal',
    peso_facturable: r2(cot.peso_facturable), escalon: r2(cot.escalon), zona: txt(cot.zona, 40),
    lineas: (Array.isArray(cot.lineas) ? cot.lineas : []).slice(0, 20).map((l) => ({ texto: txt(l.texto, 120), monto: r2(l.monto) })),
  };
  const remitente = persona(body.remitente, CAMPOS_REMITENTE, ['email']);
  const destinatario = persona(body.destinatario, CAMPOS_DESTINATARIO, ['email', 'estado']);
  destinatario.pais = pais;

  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 40)
    .map((i) => ({ descripcion: txt(i.descripcion, 140), cantidad: Math.round(Number(i.cantidad) || 0), valor_unitario: r2(i.valor_unitario) }))
    .filter((i) => i.descripcion || i.cantidad || i.valor_unitario);
  if (contenido === 'paquete') {
    if (!items.length) throw error400('Falta decir qué hay adentro: cargá al menos un producto');
    items.forEach((i, n) => {
      if (!i.descripcion) throw error400(`Al producto ${n + 1} le falta decir qué es`);
      if (!(i.cantidad > 0)) throw error400(`Al producto ${n + 1} le falta la cantidad`);
      if (!(i.valor_unitario > 0)) throw error400(`Al producto ${n + 1} le falta el valor de cada uno`);
    });
  }
  // El motivo del envío ya no se le pide al vendedor (03/12/2026): lo define la oficina al
  // armar la proforma. Si viene, se guarda; si no, queda vacío.
  const motivo = MOTIVOS.includes(body.motivo) ? body.motivo : (contenido === 'documento' ? 'Documentos' : null);
  return { cotizacion, remitente, destinatario, items, motivo, nota: txt(body.nota, 500) };
}

function aPedido(f) {
  if (!f) return null;
  const j = (t, d) => { try { return JSON.parse(t); } catch { return d; } };
  return {
    id: f.id, estado: f.estado, usuario: f.usuario, pais: f.pais, total: f.total, ganancia: f.ganancia, creado_en: f.creado_en,
    cotizacion: j(f.cotizacion, {}), remitente: j(f.remitente, {}), destinatario: j(f.destinatario, {}), items: j(f.items, []),
    motivo: f.motivo, nota: f.nota,
  };
}

async function crearPedido(body, usuario) {
  const p = normalizarPedido(body);
  const db = getDb();
  const r = await db.prepare(`INSERT INTO pdv_pedidos (estado, usuario_id, usuario, pais, total, ganancia, cotizacion, remitente, destinatario, items, motivo, nota)
    VALUES ('enviado', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    usuario ? usuario.id : null, usuario ? usuario.usuario : null, p.cotizacion.pais, p.cotizacion.total, p.cotizacion.ganancia,
    JSON.stringify(p.cotizacion), JSON.stringify(p.remitente), JSON.stringify(p.destinatario), JSON.stringify(p.items), p.motivo, p.nota || null);
  return obtenerPedido(r.lastInsertRowid);
}

async function obtenerPedido(id) {
  return aPedido(await getDb().prepare('SELECT * FROM pdv_pedidos WHERE id = ?').get(id));
}

async function listarPedidos() {
  const filas = await getDb().prepare('SELECT * FROM pdv_pedidos ORDER BY id DESC LIMIT 300').all();
  return filas.map(aPedido);
}

module.exports = { config, crearPedido, obtenerPedido, listarPedidos, normalizarPedido, MOTIVOS };
