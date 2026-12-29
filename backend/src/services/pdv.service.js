// Puntos de venta (01/12/2026). Locales que venden envíos de Nova Express con una tarifa
// propia, simple y por escalones.
//
// 29/12/2026 — SE ABRE A GENTE DE AFUERA. Hasta acá lo veían solo los administradores y la
// cuenta se hacía en el navegador, con el motor de la oficina (cotizador-core.js), que trae
// adentro las tablas de COSTO de UPS y DHL. Para darle usuario a un local eso no puede
// viajar a su computadora, así que ahora:
//   · el precio se calcula ACÁ, en el servidor (`cotizar`), y a la pantalla le llega solo el
//     resultado; la pantalla ya no carga el motor;
//   · el pedido se guarda con el precio y la ganancia que calcula el servidor, no con los
//     que manda la pantalla (un local no puede inventarse su ganancia);
//   · cada pedido queda atado a su local (`punto_id`) y un local ve solo los suyos.
// Quién es "usuario de punto de venta" y a qué puede entrar: middleware/auth.js.
//
// LA TARIFA. 29/12/2026: Felipe pasó la planilla "Tarifas Puntos Nova v1.0" (hoja Venta, lista
// DHL Express Easy): documentos 0,5 kg y paquetes de 0,5 a 25 kg, 4 zonas, 10 % de descuento
// y 20 % de comisión. Se comparó celda por celda (A7:F15) y es IGUAL a la tabla de abajo:
// hasta 25 kg ya no es un valor de trabajo. Lo que SIGUE provisorio (y por eso `provisorio`
// queda en true hasta que Felipe lo defina): los escalones de 30 y 32 kg y el valor por kilo
// (relleno del 03/12, la planilla llega a 25 kg), y si el precio trae el combustible adentro
// (la planilla compara la venta contra el costo CON 40 % de fuel, o sea que lo trata como
// precio final; así está cargado: `tarifa_incluye_fuel: true`).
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

const { getDb } = require('../db');

// ── El precio (29/12/2026: se calcula en el servidor) ───────────────────────────────────
const core = require('../../../shared/cotizador/cotizador-core');
const Configuracion = require('../models/configuracion.model');
const upsAreas = require('./ups-areas.service');

const PAISES = Object.keys(core.ZONAS_UPS).sort((a, b) => a.localeCompare(b, 'es'));
const SEGURO_DESDE = 100;
const num = (n, d = 2) => Number(n).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: d });

// Zona de venta del país (1 a 4). PROVISORIO hasta que se confirme la equivalencia:
// América del Norte = EE.UU., Canadá y México; América = el resto del continente; Europa; y
// todo lo demás, Resto del mundo. Las listas de países son las del recargo por demanda de DHL
// del motor, que el motor no exporta: por eso van copiadas acá.
const NORTE = new Set(['Estados Unidos', 'Canadá', 'México']);
const AMERICA = new Set(['Antigua', 'Anguila', 'Argentina', 'Aruba', 'Bahamas', 'Barbados', 'Bermuda', 'Bolivia', 'Brasil', 'Belice', 'Bonaire', 'Islas Caimán', 'Canadá', 'Chile', 'Colombia', 'Costa Rica', 'Curasao', 'Dominica', 'República Dominicana', 'Ecuador', 'El Salvador', 'Granada', 'Guatemala', 'Guadalupe', 'Guyana', 'Guayana Francesa', 'Haití', 'Honduras', 'Jamaica', 'Martinica', 'México', 'Montserrat', 'St. Kitts', 'Nicaragua', 'Panamá', 'Paraguay', 'Perú', 'Suriname', 'San Bartolomé', 'San Eustaquio', 'Santa Lucía', 'St. Maarten', 'San Vicente', 'Trinidad y Tobago', 'Islas Turcas y Caicos', 'Uruguay', 'Islas Vírgenes Británicas', 'Estados Unidos', 'Puerto Rico', 'Islas Vírgenes (EE.UU.)', 'Cuba', 'Venezuela',
  // 29/12/2026: los mismos países con el nombre que usa la lista de UPS (la que llena el
  // desplegable). Sin esto caían en "Resto del mundo", la zona más cara. Y se sacaron Guam,
  // Micronesia, Samoa Americana, Islas Marshall y Palau: están en Oceanía, van en Resto del mundo.
  'Antigua y Barbuda', 'San Vicente y Las Granadinas', 'St. Kitts y Nevis', 'Guyana Francesa']);
const EUROPA = new Set(['Albania', 'Andorra', 'Austria', 'Bélgica', 'Bosnia-Herzegovina', 'Bulgaria', 'Islas Canarias', 'Croacia', 'Chipre', 'República Checa', 'Dinamarca', 'Estonia', 'Finlandia', 'Francia', 'Alemania', 'Gibraltar', 'Grecia', 'Hungría', 'Islandia', 'Israel', 'Italia', 'Jersey', 'Kosovo', 'Letonia', 'Liechtenstein', 'Lituania', 'Luxemburgo', 'Malta', 'Mónaco', 'Países Bajos', 'Macedonia del Norte', 'Noruega', 'Polonia', 'Portugal', 'Irlanda', 'Moldova', 'Montenegro', 'Rumania', 'San Marino', 'Serbia', 'Eslovaquia', 'Eslovenia', 'España', 'Suecia', 'Suiza', 'Turquía', 'Reino Unido', 'Ciudad del Vaticano', 'Macedonia', 'Islas Feroe']);
function zonaDeVenta(pais) {
  if (NORTE.has(pais)) return 2;
  if (AMERICA.has(pais)) return 1;
  if (EUROPA.has(pais)) return 3;
  return 4;
}

// Por qué se suma cada extracargo, en palabras del mostrador.
const MOTIVOS_EXTRA = [
  [/^Entrega residencial/, 'Se suma porque va a una casa particular y no a una empresa.'],
  [/^Tarifa de procesamiento/, 'Cargo fijo de aduana que llevan todos los envíos a ese país.'],
  [/^Manejo adicional/, 'La caja es muy larga o muy pesada y necesita un manejo especial.'],
  [/^Recargo por demanda/, 'Recargo que se suma a las cajas con manejo especial.'],
  [/^Paquete mayor tamaño/, 'La caja supera el tamaño normal de un paquete.'],
  [/^Área remota/, 'La dirección queda en una zona alejada de las ciudades.'],
  [/^Área extendida/, 'La dirección queda fuera del área normal de reparto.'],
  [/^Seguro/, 'Cubre el valor declarado si el envío se pierde o se daña.'],
];
const motivoDe = (label) => { const m = MOTIVOS_EXTRA.find(([re]) => re.test(label)); return m ? m[1] : ''; };

// Zona de entrega (normal / extendida / remota) según el código postal: misma tabla de áreas
// que el cotizador de la oficina. Sin CP, o si la consulta falla, normal.
async function zonaDeEntrega(pais, cp) {
  if (!pais || !cp) return 'normal';
  try {
    const r = await upsAreas.buscarArea({ pais, cp, ciudad: '' });
    return r.zona === 'remota' || r.zona === 'extendida' ? r.zona : 'normal';
  } catch { return 'normal'; }
}

// Lo que entra: { pais, cp, contenido, valor, asegurado, bultos: [{ peso, largo, ancho, alto }] }.
// Lo que sale, siempre con `estado`:
//   'falta'     → faltan datos (la pantalla ya dice cuáles)
//   'bloqueo'   → hay una caja que un punto de venta no puede despachar
//   'consultar' → no se cotiza solo: `mensaje` dice por qué
//   'precio'    → total, ganancia, lineas, datos y `cotizacion` (lo que se guarda en el pedido)
// Es la misma cuenta que hacía la pantalla hasta el 29/12/2026, renglón por renglón.
async function cotizar(body = {}) {
  const pais = txt(body.pais, 80);
  const contenido = body.contenido === 'documento' ? 'documento' : 'paquete';
  const doc = contenido === 'documento';
  const cp = txt(body.cp, 12);
  const valor = doc ? 0 : Math.max(0, r2(body.valor));
  const asegurado = !!body.asegurado;
  const bultos = (Array.isArray(body.bultos) ? body.bultos : []).slice(0, 30).map((b) => ({
    pr: Math.max(0, Number(b && b.peso) || 0),
    l: doc ? 0 : Math.max(0, Number(b && b.largo) || 0),
    a: doc ? 0 : Math.max(0, Number(b && b.ancho) || 0),
    al: doc ? 0 : Math.max(0, Number(b && b.alto) || 0),
  }));
  const t = CONFIG.topes_caja;
  for (const b of bultos) {
    const d = [b.l, b.a, b.al].sort((x, y) => y - x);
    if (b.pr > t.peso_kg || d[0] > t.lado_cm || (d[0] > 0 && d[0] + 2 * d[1] + 2 * d[2] > t.contorno_cm)) return { estado: 'bloqueo' };
  }
  const completos = bultos.filter((b) => b.pr > 0 && (doc || (b.l > 0 && b.a > 0 && b.al > 0)));
  if (!pais || !PAISES.includes(pais) || !completos.length || completos.length !== bultos.length) return { estado: 'falta' };
  if (!doc && !(valor > 0)) return { estado: 'falta' };

  // Mismo armado de bultos que el cotizador de la oficina: facturable por bulto, a 0,5 kg.
  const bultosProc = bultos.map((b, i) => {
    const pv = b.l * b.a * b.al / 5000;
    return { num: i + 1, pr: b.pr, pv, pf: Math.ceil(Math.max(b.pr, pv) * 2) / 2, l: b.l, a: b.a, al: b.al, dims: [b.l, b.a, b.al].sort((x, y) => y - x) };
  });
  const pf = Math.round(bultosProc.reduce((s, b) => s + b.pf, 0) * 1000) / 1000;
  const entrega = await zonaDeEntrega(pais, cp);

  const r = core.cotizarServicio('UPS_EXP', {
    pais, tipo: 'export', pf, fob: valor, fuelPct: 0, profitPct: 0, bultosProc, contenido,
    residencial: false, entrega, asegurado,
  });
  if (!r) return { estado: 'consultar', mensaje: `No hay tarifa cargada para ${pais}. Consultá a la oficina.` };
  if (r.contornoWarn || (r.avisosTope && r.avisosTope.length)) {
    return { estado: 'consultar', mensaje: 'Este paquete supera las medidas o el peso que se pueden despachar como paquete común. No cotices: consultá a la oficina.' };
  }

  // Paquete de Mayor Tamaño (contorno > 300 cm): UPS factura 40 kg como mínimo por bulto y
  // el motor ya lo suma en r.pf. El escalón se busca con ESE peso (14/12/2026): antes una
  // caja de 151×69×10 se cobraba por 21 kg y UPS la factura por 40.
  const pfCobro = Math.max(pf, Number(r.pf) || 0);
  let tabla = CONFIG.tarifa[contenido];
  let avisoDoc = '';
  if (doc && pf > 0.5) { tabla = CONFIG.tarifa.paquete; avisoDoc = 'Los documentos van hasta 0,5 kg. Como pesa más, se cobra como paquete.'; }
  const zona = zonaDeVenta(pais);
  let escalon = CONFIG.escalones.find((e) => e >= pfCobro && tabla[e]);
  let base = escalon ? tabla[escalon][zona - 1] : null;
  // Más pesado que el último escalón: por kilo, como en los tarifarios de Nova (kilos
  // facturables redondeados para arriba × valor por kilo de la zona, con el último escalón
  // como mínimo). Hoy esos valores son un RELLENO DE PRUEBA (ver CONFIG).
  let porKilo = null;
  const pk = CONFIG.por_kilo;
  if (!escalon && pk && pfCobro > pk.desde_kg && tabla[pk.desde_kg]) {
    porKilo = { kilos: Math.ceil(pfCobro), valor: pk.valores[zona - 1] };
    base = Math.max(tabla[pk.desde_kg][zona - 1], Math.round(porKilo.kilos * porKilo.valor * 100) / 100);
    escalon = porKilo.kilos;
  }
  if (!escalon) return { estado: 'consultar', mensaje: `Este envío factura ${num(pfCobro)} kg. Los puntos de venta cotizan hasta ${num(CONFIG.escalones[CONFIG.escalones.length - 1])} kg: para envíos más pesados, consultá a la oficina.` };
  // El fuel vive en segundo plano (03/12/2026): es el de Nova, de Configuración. A una tabla
  // solo por flete se le suma; a la de trabajo, que ya lo trae, no. Y va sobre el recargo
  // por demanda, igual que en el cotizador de la oficina.
  const fuelNova = await Configuracion.obtenerFuelNova();
  const fuel = (Number(fuelNova && fuelNova.fuel_pct) || 0) / 100;
  const surge = Number(r.surge) || 0;
  if (!(fuel > 0) && (!CONFIG.tarifa_incluye_fuel || surge > 0)) {
    return { estado: 'consultar', mensaje: 'Falta cargar el combustible de Nova en Configuración: sin ese dato no se puede cotizar. Avisale a la oficina.' };
  }
  const neto = base * (1 - CONFIG.descuento_pct / 100);
  const precio = Math.round((CONFIG.tarifa_incluye_fuel ? neto : neto * (1 + fuel)) * 100) / 100;
  const ganancia = Math.round(precio * CONFIG.comision_pct / 100 * 100) / 100;

  const pesoReal = bultos.reduce((s, b) => s + b.pr, 0);
  const porVolumen = bultosProc.some((b) => b.pv > b.pr);
  const partes = [];
  if (avisoDoc) partes.push(avisoDoc);
  if (porVolumen) partes.push(bultos.length === 1
    ? `La caja pesa ${num(pesoReal)} kg pero por su tamaño ocupa ${num(bultosProc[0].pv)} kg (${num(bultos[0].l)} × ${num(bultos[0].a)} × ${num(bultos[0].al)} cm). Se cobra el mayor de los dos.`
    : `Las cajas pesan ${num(pesoReal)} kg en total, pero por su tamaño facturan ${num(pf)} kg. En cada caja se cobra el mayor entre el peso y el volumen.`);
  else if (pf !== pesoReal) partes.push(`Pesa ${num(pesoReal)} kg y se factura ${num(pf)} kg (cada ${doc ? 'sobre' : 'caja'} se redondea al medio kilo siguiente).`);
  if (porKilo) partes.push(`Más de ${num(pk.desde_kg)} kg se cobra por kilo: ${porKilo.kilos} kg.`);
  else if (pfCobro < escalon) partes.push(`Factura ${num(pfCobro)} kg y paga el escalón de ${num(escalon)} kg.`);
  if (pfCobro > pf) partes.push(`Por su tamaño (más de 300 cm de largo + contorno) UPS la factura como mínimo por ${num(pfCobro)} kg.`);

  const lineas = [{
    texto: `Flete y combustible · ${doc && !avisoDoc ? 'documentos' : 'envío'} a ${pais}, ${porKilo ? `${porKilo.kilos} kg (por kilo)` : `hasta ${num(escalon)} kg`}`,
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
  const nombreZona = CONFIG.zonas[zona - 1];
  return {
    estado: 'precio', total, ganancia, lineas, entrega, peso_facturable: pf,
    datos: { destino: `${pais} · ${nombreZona}`, peso: `${num(pf)} kg`, escalon: porKilo ? `Por kilo · ${porKilo.kilos} kg` : `Hasta ${num(escalon)} kg` },
    cotizacion: {
      pais, contenido, valor, cp, asegurado, entrega,
      bultos: bultos.map((x) => ({ peso: x.pr, largo: x.l, ancho: x.a, alto: x.al })),
      total, ganancia, peso_facturable: pf, escalon, zona: nombreZona,
      lineas: lineas.map((l) => ({ texto: l.texto, monto: l.monto })),
    },
  };
}

// Lo que la pantalla necesita para dibujarse. Al local NO le viaja la tabla de tarifa ni los
// porcentajes: solo los topes de caja (para los carteles al tipear) y la lista de países.
function configPantalla() {
  return { provisorio: CONFIG.provisorio, topes_caja: { ...CONFIG.topes_caja }, paises: PAISES, seguro_desde: SEGURO_DESDE };
}

// ── Los locales (29/12/2026) ───────────────────────────────────────────────────────────
// Un punto de venta es un local (la librería, la óptica). Sus usuarios llevan `punto_id`:
// con eso el sistema sabe que son de afuera (no entran a nada más que a esta pantalla) y de
// qué local son sus pedidos. Se crean desde Usuarios, escribiendo el nombre del local.
async function listarPuntos() {
  return getDb().prepare('SELECT id, nombre, activo FROM pdv_puntos ORDER BY nombre COLLATE NOCASE').all();
}
async function puntoPorNombre(nombre, { crear = false } = {}) {
  const n = txt(nombre, 80);
  if (!n) return null;
  const db = getDb();
  const hay = await db.prepare('SELECT id, nombre FROM pdv_puntos WHERE nombre = ? COLLATE NOCASE').get(n);
  if (hay || !crear) return hay || null;
  const r = await db.prepare('INSERT INTO pdv_puntos (nombre) VALUES (?)').run(n);
  return { id: r.lastInsertRowid, nombre: n };
}

// ── Pedidos: los datos que carga el local para que la oficina arme la guía ──────────────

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
    id: f.id, estado: f.estado, usuario: f.usuario, punto_id: f.punto_id || null, punto: f.punto || null, pais: f.pais, total: f.total, ganancia: f.ganancia, creado_en: f.creado_en,
    cotizacion: j(f.cotizacion, {}), remitente: j(f.remitente, {}), destinatario: j(f.destinatario, {}), items: j(f.items, []),
    motivo: f.motivo, nota: f.nota,
  };
}

// El precio y la ganancia del pedido los pone el SERVIDOR (29/12/2026): se vuelve a cotizar
// con lo que se cargó (país, cajas, valor, seguro) y se guarda ese resultado. Lo que la
// pantalla diga que costaba no se usa: quien carga es de afuera y la ganancia es plata.
async function crearPedido(body, usuario) {
  const p = normalizarPedido(body);
  const c = p.cotizacion;
  const cot = await cotizar({ pais: c.pais, cp: c.cp, contenido: c.contenido, valor: c.valor, asegurado: c.asegurado, bultos: c.bultos });
  if (cot.estado !== 'precio') throw error400(cot.mensaje || 'Este envío no se puede cotizar así: volvé a cotizarlo antes de cargar los datos');
  p.cotizacion = cot.cotizacion;
  const db = getDb();
  const r = await db.prepare(`INSERT INTO pdv_pedidos (estado, usuario_id, usuario, punto_id, pais, total, ganancia, cotizacion, remitente, destinatario, items, motivo, nota)
    VALUES ('enviado', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    usuario ? usuario.id : null, usuario ? usuario.usuario : null, (usuario && usuario.punto_id) || null, p.cotizacion.pais, p.cotizacion.total, p.cotizacion.ganancia,
    JSON.stringify(p.cotizacion), JSON.stringify(p.remitente), JSON.stringify(p.destinatario), JSON.stringify(p.items), p.motivo, p.nota || null);
  return obtenerPedido(r.lastInsertRowid, usuario);
}

// Un usuario de un local ve SOLO los pedidos de su local; la oficina (administradores) ve
// todos, con el nombre del local al lado.
const SELECT_PEDIDO = 'SELECT p.*, pt.nombre AS punto FROM pdv_pedidos p LEFT JOIN pdv_puntos pt ON pt.id = p.punto_id';
async function obtenerPedido(id, usuario) {
  const f = await getDb().prepare(`${SELECT_PEDIDO} WHERE p.id = ?`).get(id);
  if (f && usuario && usuario.punto_id && f.punto_id !== usuario.punto_id) return null;
  return aPedido(f);
}

async function listarPedidos(usuario) {
  const db = getDb();
  const filas = usuario && usuario.punto_id
    ? await db.prepare(`${SELECT_PEDIDO} WHERE p.punto_id = ? ORDER BY p.id DESC LIMIT 300`).all(usuario.punto_id)
    : await db.prepare(`${SELECT_PEDIDO} ORDER BY p.id DESC LIMIT 300`).all();
  return filas.map(aPedido);
}

module.exports = { config, configPantalla, cotizar, zonaDeEntrega, crearPedido, obtenerPedido, listarPedidos, normalizarPedido, listarPuntos, puntoPorNombre, MOTIVOS };
