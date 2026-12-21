#!/usr/bin/env node
/**
 * test-cotizador-web.js — el cotizador de la web pública, contra la API (11/12/2026).
 *
 * POST /api/publico/web/cotizar es la segunda puerta sin contraseña del sistema, y la más
 * expuesta: del otro lado está cualquier visitante de la web. Este test cuida, en orden:
 *
 *  1. QUE SIN GANANCIA DEFINIDA NO COTICE. La ganancia sale de Configuración y no tiene
 *     valor por defecto: vacío = "no disponible" (decisión de Felipe).
 *  2. QUE SOLO LE CONTESTE A LA WEB. Sin la cabecera Origin del dominio, 403; y a ese
 *     dominio se le contesta con SU nombre, no con "*".
 *  3. QUE NO FUGUE NADA. La respuesta tiene exactamente las claves esperadas y se escanea
 *     entera contra una lista de palabras prohibidas (courier, flete, fuel, zona, margen…).
 *  4. QUE EL PRECIO SEA EL DE LA OFICINA, REDONDEADO PARA ARRIBA. Se cotiza lo mismo por
 *     la API interna, con la misma ganancia y el Fuel Nova, y "Económico" tiene que ser el
 *     techo del más barato y "Rápido" el techo del express más barato.
 *  5. Los máximos ("consultanos por WhatsApp"), los topes (por visitante y por día), el
 *     registro de cada consulta y la prueba desde Configuración.
 *
 * Cada "visitante" se simula con la cabecera X-Forwarded-For: el servidor confía en un
 * proxy por delante (trust proxy 1), igual que en producción.
 *
 *   cd backend && node scripts/test-cotizador-web.js
 */

const path = require('path');
const { spawn } = require('child_process');
const { prepararDb, abrirSesion, esperarServidor } = require('./_base-test');

const PORT = process.env.PORT_TEST || 3977;
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DB_PATH_TEST || '/tmp/test_cotizador_web.db';
const TOKEN = 'token-test-cotizador-web';

const TOPE_HORA = 5;
const TOPE_DIA = 40;
const WEB = 'https://novaexpress.com.ar';
const PREVIA = 'https://vista-previa.ejemplo.app';

let ok = 0, fail = 0;
function check(nombre, cond, detalle = '') {
  if (cond) { ok++; console.log(`  ✓ ${nombre}`); }
  else { fail++; console.log(`  ✗ ${nombre}${detalle ? '  → ' + detalle : ''}`); }
}

const H = () => ({ 'Content-Type': 'application/json', Cookie: `nova_session=${TOKEN}` });
// Un visitante de la web: su dominio y "su" IP.
const V = (ip, origen = WEB) => ({ 'Content-Type': 'application/json', Origin: origen, 'X-Forwarded-For': ip });

async function main() {
  prepararDb(DB);

  const srv = spawn('node', [path.join(__dirname, '..', 'src', 'server.js')], {
    env: {
      ...process.env, DB_PATH: DB, PORT: String(PORT), NODE_ENV: 'production',
      WEB_COTIZADOR_TOPE_HORA: String(TOPE_HORA),
      WEB_COTIZADOR_TOPE_DIA: String(TOPE_DIA),
      WEB_COTIZADOR_ORIGENES: `${PREVIA}/`,
      WEB_COTIZADOR_MAX_BULTOS: '', WEB_COTIZADOR_MAX_KG_BULTO: '', WEB_COTIZADOR_MAX_KG_TOTAL: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logOut = '', logErr = '';
  srv.stdout.on('data', (d) => { logOut += d; });
  srv.stderr.on('data', (d) => { logErr += d; process.stderr.write('[server] ' + d); });
  // Ver test-links-cotizacion.js: por qué el servidor se mata una sola vez y se espera.
  let srvMuerto = false;
  const matarSrv = () => { if (srvMuerto) return; srvMuerto = true; try { srv.kill(); } catch {} };
  process.on('exit', matarSrv);
  const esperarSrvMuerto = () => new Promise((res) => {
    if (srv.exitCode !== null || srv.signalCode !== null) return res();
    srv.once('exit', res);
    setTimeout(res, 2000);
  });
  const cerrar = async (code) => {
    matarSrv();
    await esperarSrvMuerto();
    process.exitCode = code;
    setTimeout(() => process.exit(code), 3000).unref();
  };

  await esperarServidor(srv, BASE, () => logErr, () => logOut);

  const sqlite3 = require('sqlite3');
  const db = new sqlite3.Database(DB);
  const q = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, r) => (e ? rej(e) : res(r))));
  await abrirSesion(DB, TOKEN);
  // La sesión del test tiene que poder tocar Configuración.
  await q("UPDATE usuarios SET rol = 'admin' WHERE id = (SELECT usuario_id FROM sesiones ORDER BY rowid DESC LIMIT 1)");
  const filas = async () => (await q('SELECT COUNT(*) AS n FROM web_cotizaciones'))[0].n;

  const COTIZAR = `${BASE}/api/publico/web/cotizar`;
  const INFO = `${BASE}/api/publico/web/cotizador`;
  const CFG = `${BASE}/api/configuracion/cotizador-web`;
  const cotizar = (ip, body, origen = WEB) => fetch(COTIZAR, { method: 'POST', headers: V(ip, origen), body: JSON.stringify(body) });
  const ganancia = (valor, conSesion = true) => fetch(CFG, {
    method: 'PUT', headers: conSesion ? H() : { 'Content-Type': 'application/json' }, body: JSON.stringify({ ganancia_pct: valor }),
  });
  const fuelNova = (pct) => fetch(`${BASE}/api/configuracion/fuel/NOVA`, { method: 'PUT', headers: H(), body: JSON.stringify({ fuel_pct: pct }) });

  const CAJAS = [{ peso: 4, largo: 40, ancho: 35, alto: 50 }, { peso: 4, largo: 40, ancho: 35, alto: 50 }];
  const BRASIL = { tipo: 'export', pais: 'Brasil', valor_declarado: 500, bultos: CAJAS };

  /* Lo que cobraría LA OFICINA por cada servicio, con la misma ganancia y el Fuel Nova.
     De ahí sale lo que la web tiene que responder. */
  const NOMBRES = { DHL: 'DHL Express Worldwide', UPS_EXP: 'UPS Worldwide Expedited', UPS_SAV: 'UPS Worldwide Saver' };
  async function esperadoDeLaOficina(pedido, pct, pesoFacturable) {
    const totales = {};
    for (const servicio of ['DHL', 'UPS_EXP', 'UPS_SAV']) {
      const r = await fetch(`${BASE}/api/liquidaciones/cotizar`, {
        method: 'POST', headers: H(),
        body: JSON.stringify({
          profitPct: pct, profitManual: true, fuenteFuel: 'nova', servicio,
          tipo: pedido.tipo, pais: pedido.pais, pesoFacturable, fob: pedido.valor_declarado,
          bultos: pedido.bultos.map((b) => ({
            peso_real: Number(String(b.peso).replace(',', '.')), largo: Number(b.largo), ancho: Number(b.ancho), alto: Number(b.alto),
          })),
          contenido: 'paquete',
        }),
      });
      if (r.ok) totales[servicio] = (await r.json()).precioFinal;
    }
    const todos = Object.entries(totales).map(([s, t]) => ({ s, t, p: Math.ceil(Math.round(t * 100) / 100) }));
    const eco = todos.slice().sort((a, b) => a.p - b.p || a.t - b.t)[0];
    const rap = todos.filter((x) => x.s !== 'UPS_EXP').sort((a, b) => a.p - b.p || a.t - b.t)[0] || null;
    return { totales, eco, rap, unaSola: !rap || rap.p === eco.p };
  }

  console.log('\n1. Sin ganancia definida no cotiza\n');

  // Punto de partida fijo, tenga lo que tenga la base copiada: sin ganancia y sin fuel.
  let r = await ganancia(null);
  let j = await r.json();
  check('la ganancia arranca vacía y el cotizador apagado', r.ok && j.ganancia_pct === null && j.encendido === false, JSON.stringify(j).slice(0, 100));

  r = await fetch(INFO, { headers: V('10.0.0.1') });
  j = await r.json();
  check('la web pregunta y se entera de que no está disponible', r.ok && j.disponible === false, JSON.stringify(j).slice(0, 80));
  check('igual recibe la lista de países y los máximos',
    Array.isArray(j.paises) && j.paises.length > 100 && j.maximos && j.maximos.bultos === 10 && j.maximos.kg_por_bulto === 50 && j.maximos.kg_totales === 100,
    JSON.stringify(j.maximos));

  r = await cotizar('10.0.0.1', BRASIL);
  j = await r.json();
  check('🔴 cotizar sin ganancia definida da 503 "no disponible"', r.status === 503 && j.ok === false && j.motivo === 'no_disponible', `${r.status} ${JSON.stringify(j).slice(0, 100)}`);
  check('y el mensaje manda a WhatsApp', /WhatsApp/.test(j.mensaje || '') && j.whatsapp === '+54 9 11 6500-2047' && /^https:\/\/wa\.me\/\d+$/.test(j.whatsapp_link || ''), JSON.stringify(j));
  check('no quedó registrada', (await filas()) === 0, String(await filas()));

  r = await ganancia(70, false);
  check('cambiar la ganancia SIN sesión da 401', r.status === 401, String(r.status));
  for (const malo of [0, -5, 'abc', 600]) {
    r = await ganancia(malo);
    check(`una ganancia "${malo}" se rechaza (400)`, r.status === 400, String(r.status));
  }
  r = await fetch(CFG, { headers: H() });
  j = await r.json();
  check('y después de los rechazos sigue vacía', j.ganancia_pct === null, String(j.ganancia_pct));

  r = await ganancia('70');
  j = await r.json();
  check('se carga 70 % y queda encendido', r.ok && j.ganancia_pct === 70 && j.encendido === true, JSON.stringify(j).slice(0, 80));

  await fuelNova(0);
  r = await cotizar('10.0.0.1', BRASIL);
  j = await r.json();
  check('🔴 con ganancia pero SIN Fuel Nova cargado tampoco cotiza (503)', r.status === 503 && j.motivo === 'no_disponible', `${r.status} ${JSON.stringify(j).slice(0, 80)}`);
  r = await fuelNova(36.75);
  check('se carga el Fuel Nova', r.ok, String(r.status));

  console.log('\n2. Solo le contesta a la web de Nova Express\n');

  r = await fetch(COTIZAR, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(BRASIL) });
  j = await r.json();
  check('🔴 sin dominio de origen da 403', r.status === 403 && j.motivo === 'origen_no_permitido', `${r.status} ${JSON.stringify(j).slice(0, 80)}`);
  r = await cotizar('10.0.0.2', BRASIL, 'https://otra-web.com');
  check('🔴 desde otro dominio da 403', r.status === 403, String(r.status));
  check('y no recibe permiso de CORS', r.headers.get('access-control-allow-origin') === null, String(r.headers.get('access-control-allow-origin')));
  r = await cotizar('10.0.0.2', BRASIL, 'http://otra-web.com');
  check('ni otro dominio sin https', r.status === 403, String(r.status));
  r = await cotizar('10.0.0.2', BRASIL, 'https://novaexpress.com.ar.otra-web.com');
  check('ni un dominio que EMPIEZA igual', r.status === 403, String(r.status));
  r = await fetch(INFO, { headers: { Origin: 'https://otra-web.com' } });
  check('la consulta de países también pide el dominio', r.status === 403, String(r.status));
  check('ninguno de los rechazos quedó registrado', (await filas()) === 0, String(await filas()));

  r = await cotizar('10.0.0.2', BRASIL);
  const publica = await r.json();
  check('desde novaexpress.com.ar cotiza', r.ok && publica.ok === true, `${r.status} ${JSON.stringify(publica).slice(0, 120)}`);
  check('🔴 el permiso de CORS nombra a ESE dominio, no "*"', r.headers.get('access-control-allow-origin') === WEB, String(r.headers.get('access-control-allow-origin')));
  r = await cotizar('10.0.0.2', BRASIL, 'https://www.novaexpress.com.ar');
  check('con www también', r.ok && r.headers.get('access-control-allow-origin') === 'https://www.novaexpress.com.ar', String(r.status));
  // La web no redirige de http a https: quien entra sin https también tiene que poder cotizar.
  r = await fetch(INFO, { headers: { Origin: 'http://novaexpress.com.ar' } });
  check('🔴 la web abierta SIN https también recibe la lista de países', r.ok && r.headers.get('access-control-allow-origin') === 'http://novaexpress.com.ar', String(r.status));
  r = await fetch(INFO, { headers: { Origin: 'http://www.novaexpress.com.ar' } });
  check('y con www sin https', r.ok && r.headers.get('access-control-allow-origin') === 'http://www.novaexpress.com.ar', String(r.status));
  r = await cotizar('10.0.0.2', BRASIL, PREVIA);
  check('y un dominio de prueba agregado por entorno', r.ok && r.headers.get('access-control-allow-origin') === PREVIA, String(r.status));

  r = await fetch(COTIZAR, { method: 'OPTIONS', headers: { Origin: WEB, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
  check('la consulta previa del navegador (OPTIONS) se contesta con el permiso',
    r.status === 204 && r.headers.get('access-control-allow-origin') === WEB && /POST/.test(r.headers.get('access-control-allow-methods') || '') && /content-type/i.test(r.headers.get('access-control-allow-headers') || ''),
    `${r.status} ${r.headers.get('access-control-allow-origin')}`);
  r = await fetch(COTIZAR, { method: 'OPTIONS', headers: { Origin: 'https://otra-web.com', 'Access-Control-Request-Method': 'POST' } });
  check('a otro dominio la consulta previa le llega SIN permiso', r.headers.get('access-control-allow-origin') === null, String(r.headers.get('access-control-allow-origin')));
  r = await fetch(`${BASE}/api/health`, { headers: { Origin: 'https://otra-web.com' } });
  check('el resto de la API conserva su CORS de siempre', r.ok && r.headers.get('access-control-allow-origin') === '*', String(r.headers.get('access-control-allow-origin')));

  console.log('\n3. La respuesta: solo el precio final, y nada fuga\n');

  check('claves de la respuesta: ok, moneda, peso_facturable, incluye_seguro, opciones',
    JSON.stringify(Object.keys(publica).sort()) === JSON.stringify(['incluye_seguro', 'moneda', 'ok', 'opciones', 'peso_facturable']),
    Object.keys(publica).join(','));
  check('cada opción trae solo id, nombre y precio',
    publica.opciones.every((o) => JSON.stringify(Object.keys(o).sort()) === JSON.stringify(['id', 'nombre', 'precio'])),
    JSON.stringify(publica.opciones));
  check('los precios son dólares ENTEROS', publica.moneda === 'USD' && publica.opciones.every((o) => Number.isInteger(o.precio) && o.precio > 0), JSON.stringify(publica.opciones));
  check('el peso facturable usa el redondeo por bulto de la oficina (14 + 14 = 28)', publica.peso_facturable === 28, String(publica.peso_facturable));

  const crudo = JSON.stringify(publica).toLowerCase();
  const PROHIBIDAS = ['profit', 'costo', 'fletebase', 'preciokg', 'precio_kg', 'modoventa', 'modo_venta', 'utilidad',
    'margen', 'ganancia', 'kg_venta', 'pfventa', 'dhl', 'ups', 'expedited', 'saver', 'worldwide', 'gogreen',
    'flete', 'fuel', 'surge', 'zona', 'extras', 'recargo', 'servicio', 'total'];
  const fugadas = PROHIBIDAS.filter((p) => crudo.includes(p));
  check('🔴 la respuesta no fuga NADA (courier, flete, fuel, zona, recargos, ganancia)', fugadas.length === 0, `fugó: ${fugadas.join(', ')}`);

  console.log('\n4. El precio es el de la oficina, redondeado para arriba\n');

  let esp = await esperadoDeLaOficina(BRASIL, 70, 28);
  check('la oficina cotiza los tres servicios para Brasil', Object.keys(esp.totales).length === 3, JSON.stringify(esp.totales));
  check('y el caso tiene DOS precios distintos (económico ≠ rápido)', !esp.unaSola, JSON.stringify(esp.totales));
  const eco = publica.opciones.find((o) => o.id === 'economico');
  const rap = publica.opciones.find((o) => o.id === 'rapido');
  check('la web devuelve "Económico" y "Rápido", en ese orden',
    publica.opciones.length === 2 && publica.opciones[0].nombre === 'Económico' && publica.opciones[1].nombre === 'Rápido',
    JSON.stringify(publica.opciones));
  check(`🔴 Económico = el más barato de la oficina, para arriba (${esp.eco.t} → ${esp.eco.p})`, eco && eco.precio === esp.eco.p, `web ${eco && eco.precio}`);
  check(`🔴 Rápido = el express más barato de la oficina, para arriba (${esp.rap.t} → ${esp.rap.p})`, rap && rap.precio === esp.rap.p, `web ${rap && rap.precio}`);
  check('el redondeo nunca baja ni sube más de un dólar',
    eco.precio >= esp.eco.t && eco.precio - esp.eco.t < 1 && rap.precio >= esp.rap.t && rap.precio - esp.rap.t < 1,
    `${eco.precio}/${esp.eco.t} ${rap.precio}/${esp.rap.t}`);
  check('el económico de este caso es el servicio diferido (por eso hay dos)', esp.eco.s === 'UPS_EXP', esp.eco.s);

  // Otros casos contra la oficina: importación, coma decimal, un país sin diferido.
  const CASOS = [
    ['importación desde Estados Unidos, 12,5 kg con coma', { tipo: 'import', pais: 'Estados Unidos', valor_declarado: 0, bultos: [{ peso: '12,5', largo: '30', ancho: 30, alto: 30 }] }, 12.5],
    ['exportación a España, 3 cajas', { tipo: 'export', pais: 'España', valor_declarado: 250, bultos: [{ peso: 8, largo: 40, ancho: 30, alto: 30 }, { peso: 8, largo: 40, ancho: 30, alto: 30 }, { peso: 2.3, largo: 20, ancho: 20, alto: 20 }] }, 18.5],
    ['el país escrito sin acento y en minúsculas ("espana")', { tipo: 'export', pais: 'espana', valor_declarado: 0, bultos: [{ peso: 1, largo: 30, ancho: 30, alto: 30 }] }, 5.5],
    ['importación desde Uruguay (sin servicio diferido)', { tipo: 'import', pais: 'Uruguay', valor_declarado: 0, bultos: [{ peso: 3, largo: 30, ancho: 30, alto: 30 }] }, 5.5],
  ];
  let ipCaso = 0;
  for (const [nombre, pedido, pf] of CASOS) {
    r = await cotizar(`10.0.1.${++ipCaso}`, pedido);
    j = await r.json();
    const paisOficina = pedido.pais === 'espana' ? 'España' : pedido.pais;
    const e = await esperadoDeLaOficina({ ...pedido, pais: paisOficina }, 70, pf);
    const precios = (j.opciones || []).map((o) => o.precio);
    const esperados = e.unaSola ? [e.eco.p] : [e.eco.p, e.rap.p];
    check(`${nombre}: ${JSON.stringify(esperados)} USD, igual que la oficina`,
      r.ok && j.peso_facturable === pf && JSON.stringify(precios) === JSON.stringify(esperados),
      `web ${JSON.stringify(j).slice(0, 160)} · oficina ${JSON.stringify(e.totales)}`);
    if (e.unaSola) {
      check(`  y devuelve UNA sola opción`, j.opciones.length === 1 && ['unica', 'economico'].includes(j.opciones[0].id), JSON.stringify(j.opciones));
    }
  }

  // "Si coinciden, una sola": con Uruguay import el más barato ya es un express.
  r = await cotizar('10.0.1.9', CASOS[3][1]);
  j = await r.json();
  check('cuando el más barato ya es el rápido, la opción única se llama "Económico y rápido"',
    j.opciones.length === 1 && j.opciones[0].id === 'unica' && j.opciones[0].nombre === 'Económico y rápido', JSON.stringify(j.opciones));

  // La ganancia de Configuración es la que manda.
  await ganancia(50);
  r = await cotizar('10.0.1.10', BRASIL);
  j = await r.json();
  esp = await esperadoDeLaOficina(BRASIL, 50, 28);
  check('🔴 al cambiar la ganancia a 50 % el precio baja, y sigue siendo el de la oficina',
    r.ok && j.opciones[0].precio === esp.eco.p && j.opciones[0].precio < eco.precio, `${JSON.stringify(j.opciones)} vs ${esp.eco.p}`);
  await ganancia(70);

  console.log('\n4 bis. La ganancia por tramos de peso (hasta 20, de 20 a 50, más de 50 kg)\n');

  const tramos = (g1, g2, g3) => fetch(CFG, {
    method: 'PUT', headers: H(), body: JSON.stringify({ ganancia_pct: g1, ganancia_20_50_pct: g2, ganancia_mas_50_pct: g3 }),
  });
  // Un solo bulto chato (el volumétrico no pisa al peso real): el facturable es el peso.
  const DE = (kg) => ({ tipo: 'export', pais: 'Brasil', valor_declarado: 500, bultos: [{ peso: kg, largo: 30, ancho: 30, alto: 20 }] });
  // Más de 50 kg en total sin pasar el máximo de 50 kg por bulto: dos bultos.
  const DOS = (kg) => ({ tipo: 'export', pais: 'Brasil', valor_declarado: 500, bultos: [DE(kg).bultos[0], DE(kg).bultos[0]] });

  for (const [malo, campo] of [['abc', 'ganancia_20_50_pct'], ['-5', 'ganancia_mas_50_pct'], ['900', 'ganancia_20_50_pct']]) {
    r = await fetch(CFG, { method: 'PUT', headers: H(), body: JSON.stringify({ ganancia_pct: 70, [campo]: malo }) });
    check(`un tramo "${malo}" se rechaza (400)`, r.status === 400, String(r.status));
  }
  j = await (await fetch(CFG, { headers: H() })).json();
  check('y los tramos siguen vacíos', j.ganancia_pct === 70 && j.ganancia_20_50_pct === null && j.ganancia_mas_50_pct === null, JSON.stringify(j).slice(0, 120));

  r = await tramos('90', '85', '80');
  j = await r.json();
  check('se cargan 90 / 85 / 80 y la configuración los devuelve',
    r.ok && j.encendido === true && j.ganancia_pct === 90 && j.ganancia_20_50_pct === 85 && j.ganancia_mas_50_pct === 80 && String(j.cortes_kg) === '20,50',
    JSON.stringify(j).slice(0, 160));

  let ipTramo = 20;
  for (const [nombre, pedido, pf, pct] of [
    ['5 kg', DE(5), 5, 90],
    ['20 kg justos (todavía el primer tramo)', DE(20), 20, 90],
    ['20,5 kg', DE(20.5), 20.5, 85],
    ['50 kg justos (todavía el segundo tramo)', DE(50), 50, 85],
    ['50,5 kg en dos bultos', DOS(25.25), 51, 80],
    ['90 kg en dos bultos', DOS(45), 90, 80],
  ]) {
    r = await cotizar(`10.0.1.${ipTramo++}`, pedido);
    j = await r.json();
    esp = await esperadoDeLaOficina(pedido, pct, pf);
    check(`🔴 ${nombre}: la web cobra lo que la oficina con ${pct} %`,
      r.ok && j.ok === true && j.peso_facturable === pf && j.opciones[0].precio === esp.eco.p, `${JSON.stringify(j).slice(0, 140)} vs ${esp.eco.p}`);
    const otro = await esperadoDeLaOficina(pedido, pct === 90 ? 85 : 90, pf);
    check(`   y no lo que daría con otro tramo (${otro.eco.p})`, otro.eco.p !== esp.eco.p, `${otro.eco.p} = ${esp.eco.p}`);
  }
  const guardadas = await q('SELECT peso_facturable, ganancia_pct FROM web_cotizaciones WHERE peso_facturable IN (20, 20.5, 51) ORDER BY id DESC LIMIT 3');
  check('el registro guarda la ganancia del tramo que se usó',
    guardadas.length === 3 && guardadas.every((f) => f.ganancia_pct === (f.peso_facturable <= 20 ? 90 : f.peso_facturable <= 50 ? 85 : 80)), JSON.stringify(guardadas));

  // La prueba de Configuración usa los mismos tramos, y deja probar otros sin guardar.
  r = await fetch(`${CFG}/probar`, { method: 'POST', headers: H(), body: JSON.stringify(DE(30)) });
  j = await r.json();
  check('la prueba de 30 kg usa el 85 % guardado', r.ok && j.ganancia_pct === 85 && j.ganancia_guardada === 85, `${j.ganancia_pct} ${j.ganancia_guardada}`);
  r = await fetch(`${CFG}/probar`, { method: 'POST', headers: H(), body: JSON.stringify({ ...DE(30), ganancia_20_50_pct: '60' }) });
  j = await r.json();
  check('y se puede probar 60 % en ese tramo sin guardarlo', r.ok && j.ganancia_pct === 60 && j.ganancia_guardada === 85, `${j.ganancia_pct} ${j.ganancia_guardada}`);

  // Un tramo vacío usa la de hasta 20 kg.
  r = await tramos('90', '', '80');
  j = await r.json();
  check('vaciar el tramo de 20 a 50 lo deja en null', r.ok && j.ganancia_20_50_pct === null && j.ganancia_mas_50_pct === 80, JSON.stringify(j).slice(0, 140));
  r = await cotizar(`10.0.1.${ipTramo++}`, DE(30));
  j = await r.json();
  esp = await esperadoDeLaOficina(DE(30), 90, 30);
  check('🔴 con ese tramo vacío, 30 kg se cobra con la de hasta 20 kg (90 %)', r.ok && j.opciones[0].precio === esp.eco.p, `${JSON.stringify(j.opciones)} vs ${esp.eco.p}`);

  // Cambiar solo la primera (como hacía la pantalla vieja) no toca los otros tramos.
  await ganancia(70);
  j = await (await fetch(CFG, { headers: H() })).json();
  check('guardar solo la de hasta 20 kg no borra las otras', j.ganancia_pct === 70 && j.ganancia_mas_50_pct === 80, JSON.stringify(j).slice(0, 140));
  // Vuelta al punto de partida del resto del test: una sola ganancia de 70 %.
  await tramos('70', '', '');
  j = await (await fetch(CFG, { headers: H() })).json();
  check('y queda otra vez con una sola ganancia de 70 %', j.ganancia_pct === 70 && j.ganancia_20_50_pct === null && j.ganancia_mas_50_pct === null, JSON.stringify(j).slice(0, 140));

  console.log('\n5. El seguro va incluido desde USD 100, como en la oficina\n');

  const conValor = async (ip, valor) => (await cotizar(ip, { ...BRASIL, valor_declarado: valor })).json();
  const v0 = await conValor('10.0.2.1', 0);
  const v99 = await conValor('10.0.2.1', 99.99);
  const v100 = await conValor('10.0.2.1', 100);
  check('valor 0: sin seguro', v0.ok && v0.incluye_seguro === false, JSON.stringify(v0).slice(0, 100));
  check('valor 99,99: sin seguro y mismo precio que con valor 0', v99.incluye_seguro === false && v99.opciones[0].precio === v0.opciones[0].precio, JSON.stringify(v99.opciones));
  check('valor 100: con seguro, y el precio sube', v100.incluye_seguro === true && v100.opciones[0].precio > v0.opciones[0].precio, `${JSON.stringify(v100.opciones)} vs ${JSON.stringify(v0.opciones)}`);
  check('valor 500 (el primer caso): con seguro', publica.incluye_seguro === true, String(publica.incluye_seguro));

  console.log('\n6. Datos incompletos: 400, con el campo, y sin registrar\n');

  const antesDeLos400 = await filas();
  const ROTOS = [
    ['sin tipo', { ...BRASIL, tipo: undefined }, 'tipo'],
    ['tipo inventado', { ...BRASIL, tipo: 'los dos' }, 'tipo'],
    ['sin país', { ...BRASIL, pais: '' }, 'pais'],
    ['país que no existe', { ...BRASIL, pais: 'Narnia' }, 'pais'],
    ['sin valor declarado', { ...BRASIL, valor_declarado: undefined }, 'valor_declarado'],
    ['valor negativo', { ...BRASIL, valor_declarado: -10 }, 'valor_declarado'],
    ['valor con letras', { ...BRASIL, valor_declarado: '100 dolares' }, 'valor_declarado'],
    ['sin bultos', { ...BRASIL, bultos: [] }, 'bultos'],
    ['un bulto sin alto', { ...BRASIL, bultos: [{ peso: 5, largo: 10, ancho: 10 }] }, 'bultos'],
    ['un bulto con peso 0', { ...BRASIL, bultos: [{ peso: 0, largo: 10, ancho: 10, alto: 10 }] }, 'bultos'],
    ['un peso con dos comas', { ...BRASIL, bultos: [{ peso: '1,2,5', largo: 10, ancho: 10, alto: 10 }] }, 'bultos'],
  ];
  for (const [nombre, pedido, campo] of ROTOS) {
    r = await cotizar('10.0.3.1', pedido);
    j = await r.json();
    check(`${nombre} → 400 en "${campo}"`, r.status === 400 && j.ok === false && j.motivo === 'datos_invalidos' && j.campo === campo && Boolean(j.mensaje), `${r.status} ${JSON.stringify(j).slice(0, 110)}`);
  }
  r = await fetch(COTIZAR, { method: 'POST', headers: V('10.0.3.1'), body: '{"tipo":' });
  check('un cuerpo que no es JSON no rompe el servidor', r.status === 400, String(r.status));
  check('ninguno de los incompletos quedó registrado', (await filas()) === antesDeLos400, `${await filas()} vs ${antesDeLos400}`);

  console.log('\n7. Por encima de los máximos: "consultanos por WhatsApp"\n');

  const cajita = { peso: 1, largo: 10, ancho: 10, alto: 10 };
  const GRANDES = [
    ['11 bultos (máximo 10)', { tipo: 'export', pais: 'España', valor_declarado: 0, bultos: Array(11).fill(cajita) }, 'bultos'],
    ['un bulto de 60 kg (máximo 50)', { tipo: 'export', pais: 'España', valor_declarado: 0, bultos: [{ peso: 60, largo: 40, ancho: 40, alto: 40 }] }, 'peso_bulto'],
    ['un bulto liviano pero de 52 kg de volumen', { tipo: 'export', pais: 'España', valor_declarado: 0, bultos: [{ peso: 5, largo: 80, ancho: 65, alto: 50 }] }, 'peso_bulto'],
    ['tres bultos de 40 kg: 120 kg en total (máximo 100)', { tipo: 'export', pais: 'España', valor_declarado: 0, bultos: Array(3).fill({ peso: 40, largo: 40, ancho: 40, alto: 40 }) }, 'peso_total'],
    ['una pieza de 2,80 m de largo', { tipo: 'export', pais: 'España', valor_declarado: 0, bultos: [{ peso: 10, largo: 280, ancho: 20, alto: 20 }] }, 'sin_tarifa'],
  ];
  let ipGrande = 0;
  for (const [nombre, pedido, motivo] of GRANDES) {
    r = await cotizar(`10.0.4.${++ipGrande}`, pedido);
    j = await r.json();
    check(`${nombre} → no da precio y manda a WhatsApp`,
      r.status === 200 && j.ok === false && j.motivo === 'consultar' && /WhatsApp/.test(j.mensaje) && !('opciones' in j) && Boolean(j.whatsapp_link),
      `${r.status} ${JSON.stringify(j).slice(0, 120)}`);
    const [fila] = await q('SELECT resultado, motivo, precio_economico FROM web_cotizaciones ORDER BY id DESC LIMIT 1');
    check(`  y queda registrada como "consultar" (${motivo})`, fila.resultado === 'consultar' && fila.motivo === motivo && fila.precio_economico === null, JSON.stringify(fila));
  }
  r = await cotizar('10.0.4.9', { tipo: 'export', pais: 'España', valor_declarado: 0, bultos: Array(10).fill(cajita) });
  j = await r.json();
  check('10 bultos (justo el máximo) sí cotiza', r.ok && j.ok === true, JSON.stringify(j).slice(0, 100));
  r = await cotizar('10.0.4.9', { tipo: 'export', pais: 'España', valor_declarado: 0, bultos: [{ peso: 50, largo: 40, ancho: 40, alto: 40 }] });
  j = await r.json();
  check('un bulto de 50 kg justos sí cotiza', r.ok && j.ok === true && j.peso_facturable === 50, JSON.stringify(j).slice(0, 100));

  console.log('\n8. Cada consulta queda guardada\n');

  const [primera] = await q("SELECT * FROM web_cotizaciones WHERE resultado = 'ok' ORDER BY id LIMIT 1");
  check('la primera cotización guardó país, tipo, bultos, pesos y valor',
    primera && primera.pais === 'Brasil' && primera.tipo === 'export' && primera.bultos === 2 && primera.peso_real === 8 && primera.peso_facturable === 28 && primera.valor === 500,
    JSON.stringify(primera).slice(0, 200));
  check('guardó los dos precios y con qué servicio salió cada uno (dato interno)',
    primera.precio_economico === eco.precio && primera.precio_rapido === rap.precio && primera.servicio_economico === 'UPS_EXP' && ['DHL', 'UPS_SAV'].includes(primera.servicio_rapido),
    JSON.stringify({ e: primera.precio_economico, r: primera.precio_rapido, se: primera.servicio_economico, sr: primera.servicio_rapido }));
  check('guardó la ganancia y el fuel con que se calculó', primera.ganancia_pct === 70 && primera.fuel_pct === 36.75, `${primera.ganancia_pct} ${primera.fuel_pct}`);
  check('guardó el visitante, el dominio y el detalle de los bultos',
    primera.ip === '10.0.0.2' && primera.origen === WEB && JSON.parse(primera.detalle_json).length === 2, `${primera.ip} ${primera.origen}`);

  console.log('\n9. Topes: por visitante y por día\n');

  // Un visitante nuevo: le entran TOPE_HORA y la siguiente rebota.
  for (let i = 1; i <= TOPE_HORA; i++) {
    r = await cotizar('10.0.5.1', BRASIL);
    if (!r.ok) break;
  }
  check(`un visitante hace sus ${TOPE_HORA} cotizaciones de la hora`, r.ok, String(r.status));
  const antesDelTope = await filas();
  r = await cotizar('10.0.5.1', BRASIL);
  j = await r.json();
  check('🔴 la siguiente da 429 "máximo por hora"', r.status === 429 && j.ok === false && j.motivo === 'limite_visitante' && /WhatsApp/.test(j.mensaje), `${r.status} ${JSON.stringify(j).slice(0, 100)}`);
  check('avisa cuándo reintentar (Retry-After)', r.headers.get('retry-after') === '3600', String(r.headers.get('retry-after')));
  check('la rebotada no quedó registrada', (await filas()) === antesDelTope, `${await filas()} vs ${antesDelTope}`);
  r = await cotizar('10.0.5.2', BRASIL);
  check('otro visitante sigue cotizando normalmente', r.ok, String(r.status));
  // Una consulta de hace más de una hora ya no cuenta para el visitante.
  await q("UPDATE web_cotizaciones SET creado_en = datetime('now','localtime','-61 minutes') WHERE id = (SELECT MIN(id) FROM web_cotizaciones WHERE ip = '10.0.5.1')");
  r = await cotizar('10.0.5.1', BRASIL);
  check('pasada la hora, al primer visitante se le libera un lugar', r.ok, String(r.status));

  // Una ráfaga simultánea de un visitante nuevo no pasa el tope.
  const rafaga = await Promise.all(Array.from({ length: TOPE_HORA + 4 }, () => cotizar('10.0.5.3', BRASIL)));
  const pasaron = rafaga.filter((x) => x.status === 200).length;
  check(`🔴 de ${TOPE_HORA + 4} pedidos simultáneos del mismo visitante pasan justo ${TOPE_HORA}`, pasaron === TOPE_HORA, String(pasaron));

  // El tope general: visitantes distintos hasta llenar el día.
  let n = await filas();
  let ipDia = 0;
  let ultimoEstado = 200;
  while (n < TOPE_DIA && ipDia < 200) {
    const x = await cotizar(`10.9.${Math.floor(ipDia / 200)}.${(ipDia % 200) + 1}`, BRASIL);
    ultimoEstado = x.status;
    ipDia += 1;
    n = await filas();
  }
  check(`entre todos los visitantes se llega al máximo del día (${TOPE_DIA})`, n === TOPE_DIA && ultimoEstado === 200, `${n} filas, último ${ultimoEstado}`);
  r = await cotizar('10.9.9.9', BRASIL);
  j = await r.json();
  check('🔴 la siguiente, de un visitante nuevo, da 429 "máximo por hoy"', r.status === 429 && j.motivo === 'limite_diario' && /WhatsApp/.test(j.mensaje), `${r.status} ${JSON.stringify(j).slice(0, 100)}`);
  check('y no pasa del máximo', (await filas()) === TOPE_DIA, String(await filas()));
  // Las de ayer no cuentan para hoy.
  await q("UPDATE web_cotizaciones SET creado_en = datetime('now','localtime','-1 day') WHERE id IN (SELECT id FROM web_cotizaciones ORDER BY id LIMIT 3)");
  r = await cotizar('10.9.9.9', BRASIL);
  check('las consultas de ayer no cuentan para el máximo de hoy', r.ok, String(r.status));

  console.log('\n10. La prueba desde Configuración\n');

  const PROBAR = `${CFG}/probar`;
  r = await fetch(PROBAR, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(BRASIL) });
  check('probar SIN sesión da 401', r.status === 401, String(r.status));
  const antesDeProbar = await filas();
  // Se llena el día otra vez para ver que la prueba no depende de los topes.
  while ((await q("SELECT COUNT(*) AS n FROM web_cotizaciones WHERE creado_en >= datetime('now','localtime','start of day')"))[0].n < TOPE_DIA) {
    await cotizar(`10.8.0.${++ipDia}`, BRASIL);
  }
  const llenas = await filas();
  r = await fetch(PROBAR, { method: 'POST', headers: H(), body: JSON.stringify(BRASIL) });
  j = await r.json();
  check('con sesión calcula aunque el día esté lleno', r.ok && j.respuesta && j.respuesta.ok === true, `${r.status} ${JSON.stringify(j).slice(0, 120)}`);
  check('🔴 la prueba da EXACTAMENTE lo que recibió la web', JSON.stringify(j.respuesta) === JSON.stringify(publica), `${JSON.stringify(j.respuesta)} vs ${JSON.stringify(publica)}`);
  check('y por dentro dice qué servicio es cada opción',
    j.interno && j.interno.economico.servicio === NOMBRES.UPS_EXP && Object.values(NOMBRES).includes(j.interno.rapido.servicio) && j.interno.fuel_pct === 36.75,
    JSON.stringify(j.interno));
  check('usa la ganancia guardada', j.ganancia_pct === 70 && j.ganancia_guardada === 70, `${j.ganancia_pct} ${j.ganancia_guardada}`);
  r = await fetch(PROBAR, { method: 'POST', headers: H(), body: JSON.stringify({ ...BRASIL, ganancia_pct: '50' }) });
  j = await r.json();
  check('se puede probar otra ganancia sin guardarla (50 % da menos)',
    r.ok && j.ganancia_pct === 50 && j.ganancia_guardada === 70 && j.respuesta.opciones[0].precio < eco.precio, JSON.stringify(j).slice(0, 160));
  r = await fetch(CFG, { headers: H() });
  j = await r.json();
  check('probar no cambió la ganancia guardada', j.ganancia_pct === 70, String(j.ganancia_pct));
  check('ni dejó filas en el registro', (await filas()) === llenas, `${await filas()} vs ${llenas} (antes ${antesDeProbar})`);
  check('Configuración muestra las consultas de hoy, los topes y los dominios',
    j.consultas_hoy === TOPE_DIA && j.tope_diario === TOPE_DIA && j.tope_por_hora === TOPE_HORA && j.dominios.includes(WEB) && j.dominios.includes(PREVIA),
    JSON.stringify({ c: j.consultas_hoy, d: j.tope_diario, h: j.tope_por_hora, dom: j.dominios }));
  r = await fetch(PROBAR, { method: 'POST', headers: H(), body: JSON.stringify({ ...BRASIL, pais: 'Narnia' }) });
  check('la prueba valida igual que la web (país inventado → 400)', r.status === 400, String(r.status));

  console.log('\n11. Apagarlo y que el link de cotización siga igual\n');

  r = await ganancia('');
  j = await r.json();
  check('con la ganancia vacía queda apagado', r.ok && j.encendido === false && j.ganancia_pct === null, JSON.stringify(j).slice(0, 80));
  await q("UPDATE web_cotizaciones SET creado_en = datetime('now','localtime','-2 day')");
  r = await cotizar('10.7.0.1', BRASIL);
  check('🔴 apagado, la web recibe 503 "no disponible"', r.status === 503, String(r.status));
  r = await fetch(PROBAR, { method: 'POST', headers: H(), body: JSON.stringify(BRASIL) });
  check('y la prueba pide una ganancia', r.status === 400, String(r.status));

  // La otra puerta pública (el link de cotización) no se tocó: sigue sin pedir dominio.
  r = await fetch(`${BASE}/api/cotizador-links`, { method: 'POST', headers: H(), body: JSON.stringify({ nombre: 'Prueba', couriers: 'ambos', profit_pct: 70, dias: 5 }) });
  const link = await r.json();
  r = await fetch(`${BASE}/api/publico/cotizador/${link.codigo}/cotizar`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pais: 'Brasil', tipo: 'export', valor: 500, bultos: CAJAS.map((c) => ({ pr: c.peso, l: c.largo, a: c.ancho, al: c.alto })) }),
  });
  j = await r.json();
  check('el link de cotización sigue funcionando sin dominio', r.ok && Array.isArray(j.opciones) && j.opciones.length === 3, `${r.status} ${JSON.stringify(j).slice(0, 100)}`);

  await new Promise((res) => db.close(() => res()));

  console.log('\n' + '─'.repeat(60));
  console.log(`${ok} pasaron · ${fail} fallaron`);
  await cerrar(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('✗ Error inesperado:', e); process.exit(1); });
