/* App del celular (14/12/2026): instalar el sistema como app y recibir avisos de pickups.
 *
 * - Registra el service worker (/sw.js), que muestra los avisos.
 * - A quien le corresponden avisos (es chofer, o recibe los pickups nuevos) le muestra un
 *   cartel para activarlos en ese celular. En iPhone los avisos solo andan con la app
 *   instalada en la pantalla de inicio (iOS 16.4 o más): si abrió desde Safari, el cartel
 *   le explica cómo instalarla.
 * - Si ya los activó, renueva la suscripción en silencio una vez por día (por si el
 *   servidor la perdió o cambiaron las claves).
 * Ver backend/src/services/push.service.js.
 */
(function () {
  if (!('serviceWorker' in navigator)) return;
  // La página pública de cotización (clientes) no es parte de la app.
  if (location.pathname.indexOf('/cotizar') === 0) return;

  var registro = navigator.serviceWorker.register('/sw.js').catch(function () { return null; });

  // Tocar un aviso (16/12/2026): el service worker dice a dónde ir de dos maneras, porque
  // en iPhone no puede mover la ventana él mismo. (1) Un mensaje a la página abierta.
  // (2) El destino anotado, por si la app arrancó en otra pantalla: vale 30 segundos.
  function irA(url) {
    try {
      var d = new URL(url, location.origin);
      if (d.origin !== location.origin) return;
      if (d.pathname + d.search !== location.pathname + location.search) location.href = d.href;
    } catch (e) { /* destino roto: no se hace nada */ }
  }
  function tomarDestino() {
    if (!('caches' in window)) return;
    caches.open('nova-destino-v1').then(function (c) {
      return c.match('/__destino').then(function (r) {
        if (!r) return null;
        return r.json().then(function (j) { return c.delete('/__destino').then(function () { return j; }); });
      });
    }).then(function (j) {
      if (j && j.url && Date.now() - j.t < 30000) irA(j.url);
    }).catch(function () {});
  }
  navigator.serviceWorker.addEventListener('message', function (e) {
    if (e.data && e.data.tipo === 'nova-ir' && e.data.url) {
      if ('caches' in window) caches.open('nova-destino-v1').then(function (c) { return c.delete('/__destino'); }).catch(function () {});
      irA(e.data.url);
    }
  });
  tomarDestino();
  // Al volver a la app desde el aviso (estaba en segundo plano).
  document.addEventListener('visibilitychange', function () { if (!document.hidden) tomarDestino(); });

  var ua = navigator.userAgent || '';
  var esIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var instalada = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  var soportaPush = 'PushManager' in window && 'Notification' in window;

  function yo() {
    try { return JSON.parse(localStorage.getItem('nova_me') || 'null'); } catch (e) { return null; }
  }
  function leCorresponden(u) { return !!(u && (u.chofer || u.aviso_pickups_nuevos || u.resumen_diario)); }

  function claveABytes(b64) {
    var pad = '='.repeat((4 - (b64.length % 4)) % 4);
    var raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function api(metodo, ruta, cuerpo) {
    return fetch('/api' + ruta, {
      method: metodo, credentials: 'same-origin',
      headers: cuerpo ? { 'Content-Type': 'application/json' } : {},
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || ('Error ' + r.status));
        return j;
      });
    });
  }

  function nombreDispositivo() {
    if (esIOS) return 'iPhone';
    if (/Android/.test(ua)) return 'Android';
    return 'Computadora';
  }

  // Suscribe este navegador y le pasa los datos al servidor.
  function suscribir() {
    return Promise.all([registro, api('GET', '/push/clave')]).then(function (r) {
      var reg = r[0]; var clave = r[1].clave;
      if (!reg) throw new Error('No se pudo preparar la app en este navegador.');
      return navigator.serviceWorker.ready.then(function (reg2) {
        return reg2.pushManager.getSubscription().then(function (sub) {
          var claveVieja = localStorage.getItem('nova_push_clave');
          if (sub && claveVieja && claveVieja !== clave) {
            return sub.unsubscribe().then(function () { return null; });
          }
          return sub;
        }).then(function (sub) {
          return sub || reg2.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: claveABytes(clave) });
        }).then(function (sub) {
          localStorage.setItem('nova_push_clave', clave);
          return api('POST', '/push/suscripcion', { suscripcion: sub.toJSON(), dispositivo: nombreDispositivo() });
        });
      });
    }).then(function () {
      localStorage.setItem('nova_push_renovado', String(Date.now()));
    });
  }

  function activar(boton) {
    if (boton) { boton.disabled = true; boton.textContent = 'Activando…'; }
    // El pedido de permiso tiene que salir directo del toque (iPhone lo exige).
    Notification.requestPermission().then(function (permiso) {
      if (permiso !== 'granted') {
        mostrarCartel('bloqueado');
        return;
      }
      return suscribir().then(function () {
        cerrarCartel();
        return api('POST', '/push/probar');
      });
    }).catch(function (e) {
      if (boton) { boton.disabled = false; boton.textContent = 'Activar avisos'; }
      mostrarCartel('error', e && e.message);
    });
  }

  // ── Cartel ───────────────────────────────────────────────────────────────────────
  var cartel = null;
  function cerrarCartel() { if (cartel) { cartel.remove(); cartel = null; } }

  function mostrarCartel(tipo, detalle) {
    cerrarCartel();
    var textos = {
      activar: ['Avisos de pickups', 'Activalos para que te llegue un aviso al celular cuando haya un pickup para vos.', 'Activar avisos'],
      instalar: ['Instalá la app para recibir avisos', 'En el iPhone los avisos llegan solo con la app instalada. En Safari tocá Compartir (el cuadrado con la flecha) y después "Agregar a inicio". Abrí Nova desde ese ícono.', null],
      bloqueado: ['Los avisos están bloqueados', esIOS
        ? 'Para habilitarlos: Ajustes del iPhone › Notificaciones › Nova › Permitir notificaciones.'
        : 'Para habilitarlos: tocá el candado al lado de la dirección › Permisos › Notificaciones › Permitir.', null],
      error: ['No se pudieron activar los avisos', detalle || 'Probá de nuevo en un rato.', 'Probar de nuevo'],
    }[tipo];
    if (!textos) return;
    cartel = document.createElement('div');
    cartel.className = 'app-aviso-cartel';
    cartel.setAttribute('role', 'dialog');
    cartel.innerHTML =
      '<img src="/assets/logos/isotipo.svg" alt="" class="app-aviso-iso">' +
      '<div class="app-aviso-texto"><strong></strong><p></p></div>' +
      '<div class="app-aviso-botones">' +
      (textos[2] ? '<button type="button" class="app-aviso-si"></button>' : '') +
      '<button type="button" class="app-aviso-no">Ahora no</button></div>';
    cartel.querySelector('strong').textContent = textos[0];
    cartel.querySelector('p').textContent = textos[1];
    var si = cartel.querySelector('.app-aviso-si');
    if (si) { si.textContent = textos[2]; si.addEventListener('click', function () { activar(si); }); }
    cartel.querySelector('.app-aviso-no').addEventListener('click', function () {
      // "Ahora no" lo esconde 3 días en este celular.
      localStorage.setItem('nova_push_posponer', String(Date.now() + 3 * 86400000));
      cerrarCartel();
    });
    document.body.appendChild(cartel);
  }

  function revisar() {
    var u = yo();
    if (!leCorresponden(u)) return;
    if (location.pathname.indexOf('/login') !== -1) return;
    var permiso = soportaPush ? Notification.permission : 'default';
    if (permiso === 'granted') {
      var ultimo = Number(localStorage.getItem('nova_push_renovado') || 0);
      if (Date.now() - ultimo > 86400000) suscribir().catch(function () {});
      return;
    }
    if (Number(localStorage.getItem('nova_push_posponer') || 0) > Date.now()) return;
    if (esIOS && !instalada) { mostrarCartel('instalar'); return; }
    if (!soportaPush) return;
    if (permiso === 'denied') return; // ya dijo que no: no se insiste en cada pantalla
    mostrarCartel('activar');
  }

  // Se espera a que el auth-guard haya guardado el usuario (la primera vez tarda un poco).
  if (document.readyState === 'complete') setTimeout(revisar, 1200);
  else window.addEventListener('load', function () { setTimeout(revisar, 1200); });

  window.NovaApp = { activarAvisos: activar, suscribir: suscribir };
})();
