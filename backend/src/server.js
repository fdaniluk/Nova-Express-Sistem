const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const path = require('path');
const config = require('./config');
const routes = require('./routes');
const { initDb, getDb } = require('./db');
const { migrarColumnas: migrarColumnasliquidacion } = require('./models/liquidacion.model');
const { hacerBackup } = require('./services/backup.service');
const { borrarSesionesExpiradas } = require('./models/auth.model');
const { requireAuth, soloOficina } = require('./middleware/auth');
const { corsWeb } = require('./middleware/origen-web');

const app = express();

app.set('trust proxy', 1);

// Portero del arranque (14/12/2026): hasta que la base termine de prepararse, todo contesta
// 503, incluido /api/health, para que nadie tome por listo un servidor a medio arrancar.
// Ver "Arranque" más abajo.
let listo = false;
app.use((req, res, next) => {
  if (listo) return next();
  res.set('Retry-After', '5');
  return res.status(503).json({ error: 'El sistema está arrancando. Probá de nuevo en unos segundos.' });
});

// El cotizador de la web pública tiene su propio CORS: solo le contesta al dominio de la
// web (ver middleware/origen-web). Va ANTES del general y el general lo saltea, porque el
// general responde "*" y eso le abriría el cotizador a cualquier página.
const RUTA_WEB = '/api/publico/web';
app.use(RUTA_WEB, corsWeb);
const corsGeneral = cors({ origin: config.corsOrigin });
app.use((req, res, next) => {
  const ruta = req.path.toLowerCase();
  return (ruta === RUTA_WEB || ruta.startsWith(`${RUTA_WEB}/`)) ? next() : corsGeneral(req, res, next);
});
// rawBody: el webhook de WhatsApp firma el cuerpo crudo (HMAC), hace falta tenerlo tal cual.
app.use(express.json({ limit: '2mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
app.use(cookieParser());

app.use('/api', routes);

const frontendPath = path.join(__dirname, '../../frontend');
// La URL linda del link de cotizacion: /cotizar/CODIGO sirve la pagina publica y la
// pagina saca el codigo de la URL. Va ANTES del static para que no busque un archivo.
app.get('/cotizar/:codigo', (req, res) => {
  res.sendFile(path.join(frontendPath, 'pages', 'cotizar-cliente.html'));
});
app.use(express.static(frontendPath));
// /shared lleva el motor de precios con las tablas de COSTO de DHL y UPS adentro: solo con
// sesión (29/09/2026). La página pública de cotización no lo carga (cotiza en el servidor).
// Tampoco se le entrega a un usuario de un punto de venta (29/12/2026): es gente de afuera.
app.use('/shared', requireAuth, soloOficina, express.static(path.join(__dirname, '../../shared')));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({
    error: err.message || 'Error interno del servidor',
  });
});

// ── Arranque (14/12/2026) ───────────────────────────────────────────────────────────
// PRIMERO se toma el puerto y DESPUÉS se prepara la base. Antes era al revés: migraciones,
// backup completo de la base (VACUUM INTO, ~80 MB) y recién al final app.listen. Si el
// puerto estaba ocupado (otro node vivo en el 3000), listen fallaba, el proceso se caía, pm2
// lo levantaba de nuevo y cada vuelta repetía todo el trabajo pesado: el error.log de
// producción juntó 449.491 "EADDRINUSE" y 107.291 backups fallidos, con la CPU al 100 %.
// Ahora, con el puerto ocupado, el proceso se va en milisegundos y sin tocar la base.
// Mientras la base se prepara, todo contesta 503 (el portero va arriba de todo, en
// `listo`). El aviso "Nova Express API en …" sale cuando ya está TODO listo: los
// tests esperan esa línea.

const server = app.listen(config.port);
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[arranque] El puerto ${config.port} ya está en uso: hay otro proceso del sistema corriendo `
      + '(¿un `npm start` o un `node src/server.js` a mano además de pm2?). Este proceso se cierra sin tocar la base. '
      + `Para ver quién lo usa: ss -ltnp | grep :${config.port}`);
  } else {
    console.error('[arranque] No se pudo abrir el puerto:', err);
  }
  process.exit(1);
});

server.on('listening', () => initDb()
  .then(async () => {
    await migrarColumnasliquidacion();
    console.log('[liquidacion.model] Migración de columnas OK');
    // Backup al arrancar solo si el último tiene más de 20 h: un día con varios deploys ya
    // no llena la carpeta de copias casi iguales (ver backup.service.js).
    await hacerBackup({ siNoHayDesde: 20 * 60 * 60 * 1000 });
    setInterval(hacerBackup, 24 * 60 * 60 * 1000);

    // Purga de sesiones vencidas. La función existía desde siempre y no la llamaba
    // nadie: en producción había 25 sesiones vencidas de 43 acumuladas. No afecta la
    // seguridad (el middleware ya valida la expiración en cada request), es higiene.
    // Falla en silencio a propósito: que no se pueda limpiar no debe tirar el arranque.
    const purgarSesiones = async () => {
      try {
        const n = await borrarSesionesExpiradas();
        if (n > 0) console.log(`[sesiones] purgadas ${n} sesiones vencidas`);
      } catch (err) {
        console.error('[sesiones] no se pudieron purgar las vencidas:', err.message);
      }
    };
    await purgarSesiones();
    setInterval(purgarSesiones, 24 * 60 * 60 * 1000);

    // Semáforo automático de Salidas (31/08): cada 4 horas le pregunta a UPS por los
    // envíos en curso y pinta rojo/amarillo/verde solo. Sin credenciales UPS queda
    // apagado (los tests y cualquier entorno sin .env de UPS caen acá y no tocan la
    // red). La primera pasada espera un minuto para no pisar el arranque.
    // DHL (08/10/2026): con DHL_API_KEY/SECRET en el .env, la misma pasada rastrea los DHL.
    const hayDHL = require('./services/dhl.service').hayCredenciales();
    if ((process.env.UPS_CLIENT_ID || '').trim() || hayDHL) {
      const { refrescarSemaforo } = require('./services/tracking-auto.service');
      const correrSemaforo = async () => {
        try {
          const r = await refrescarSemaforo(getDb());
          console.log(`[tracking-auto] consultados ${r.consultados} · pintados ${r.pintados} · errores ${r.errores} · omitidos ${r.omitidos}`);
        } catch (err) {
          console.error('[tracking-auto] la pasada falló entera:', err.message);
        }
      };
      setTimeout(correrSemaforo, 60 * 1000);
      setInterval(correrSemaforo, 4 * 60 * 60 * 1000);
    } else {
      console.log('[tracking-auto] sin credenciales UPS ni DHL: el semáforo automático queda apagado');
    }
    // Mercado Pago (24/09/2026): cada 10 minutos trae los cobros de los últimos 3 días y
    // guarda los nuevos en pagos_entrantes (no duplica: cada cobro tiene su id de MP).
    // Solo lectura. Sin MP_ACCESS_TOKEN en el .env queda apagado.
    if ((process.env.MP_ACCESS_TOKEN || '').trim()) {
      const mp = require('./services/mercadopago.service');
      const correrMp = async () => {
        try {
          const r = await mp.sincronizar({ dias: 3 });
          if (r.nuevos) console.log(`[mercadopago] ${r.nuevos} cobros nuevos (${r.vistos} vistos)`);
        } catch (err) {
          console.error('[mercadopago] la consulta falló:', err.message);
          await mp.registrarError(err.message).catch(() => {});
        }
      };
      setTimeout(correrMp, 30 * 1000);
      setInterval(correrMp, 10 * 60 * 1000);
    } else {
      console.log('[mercadopago] sin MP_ACCESS_TOKEN: la lectura de cobros queda apagada');
    }
    // Panel de Salud automático (04/11/2026): una corrida por día (la primera a los 3
    // minutos de arrancar), guardada en salud_corridas. El menú muestra los rojos de la
    // última. En los tests no corre (NODE_ENV=production con DB de test lo correría: se
    // apaga con SALUD_AUTO=0).
    if (process.env.SALUD_AUTO !== '0') {
      const salud = require('./services/salud.service');
      const correrSalud = async () => {
        try {
          const r = await salud.correrYGuardar();
          console.log(`[salud] corrida diaria: ${r.rojo} rojo · ${r.ambar} ámbar · ${r.error} error${r.rojos.length ? ' → ' + r.rojos.map((x) => x.titulo).join(' | ') : ''}`);
        } catch (err) {
          console.error('[salud] la corrida diaria falló:', err.message);
        }
      };
      setTimeout(correrSalud, 3 * 60 * 1000);
      setInterval(correrSalud, 24 * 60 * 60 * 1000);
    }
    // Resumen del día al celular (19:00, lunes a viernes). En los tests no corre.
    if (process.env.RESUMEN_AUTO !== '0' && process.env.SALUD_AUTO !== '0') {
      require('./services/resumen-diario.service').programar();
    }
    listo = true;
    console.log(`Nova Express API en http://localhost:${config.port}`);
    console.log(`Base de datos: ${config.dbPath}`);
  })
  .catch((err) => {
    console.error('Error al iniciar la base de datos:', err);
    process.exit(1);
  }));
