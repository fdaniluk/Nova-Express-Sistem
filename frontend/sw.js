/* Service worker de la app del celular (14/12/2026).
 *
 * Solo hace dos cosas: mostrar los avisos que manda el servidor (Web Push) y abrir la
 * pantalla correcta cuando se toca uno. NO guarda páginas en caché a propósito: el sistema
 * siempre tiene que mostrar los datos y el código del último deploy, y una caché vieja
 * sería peor que no tener conexión. Lo único guardado es la página "sin conexión". Ver backend/src/services/push.service.js.
 */
// Solo se guarda la página "sin conexión" (y su isotipo), para mostrarla si se abre la app
// sin señal. Todo lo demás va siempre a la red.
const OFFLINE = 'nova-offline-v1';
const ARCHIVOS_OFFLINE = ['/offline.html', '/assets/logos/isotipo.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(OFFLINE).then((c) => c.addAll(ARCHIVOS_OFFLINE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== OFFLINE && k !== 'nova-destino-v1') await caches.delete(k);
  await self.clients.claim();
})()));

// Abrir una pantalla: siempre de la red. Si no hay conexión, la página "sin conexión".
// (Chrome en Android, además, pide un manejador de fetch para ofrecer "Instalar".)
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.mode !== 'navigate') return;
  event.respondWith(fetch(req).catch(async () => {
    const c = await caches.open(OFFLINE);
    return (await c.match('/offline.html')) || Response.error();
  }));
});

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { cuerpo: event.data && event.data.text() }; }
  const titulo = d.titulo || 'Nova Express';
  event.waitUntil(self.registration.showNotification(titulo, {
    body: d.cuerpo || '',
    icon: '/assets/app/icono-192.png',
    badge: '/assets/app/badge-96.png',
    tag: d.tag || undefined,
    renotify: !!d.tag,
    data: { url: d.url || '/app.html', marcarVisto: !!d.marcarVisto },
  }));
});

// Tocar un aviso. En Android alcanza con abrir o mover la ventana. En iPhone no: con la app
// ya abierta, openWindow no hace nada y las ventanas no se dejan mover desde acá (16/12/2026:
// Marcelo tocaba el resumen del día y no lo llevaba a ningún lado). Por eso, además:
//   · a las ventanas abiertas se les manda un mensaje y la página se mueve sola;
//   · se deja anotado el destino, por si la app abre en el inicio: la primera pantalla
//     que carga lo lee y va (ver js/app-celular.js).
const DESTINO = 'nova-destino-v1';
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  let url = data.url || '/app.html';
  if (data.marcarVisto) url += (url.includes('?') ? '&' : '?') + 'visto=1';
  const destino = new URL(url, self.location.origin).href;
  event.waitUntil((async () => {
    try {
      const c = await caches.open(DESTINO);
      await c.put('/__destino', new Response(JSON.stringify({ url: destino, t: Date.now() }), { headers: { 'Content-Type': 'application/json' } }));
    } catch (e) { /* sin caché: quedan los otros caminos */ }
    const abiertas = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .filter((c) => c.url.startsWith(self.location.origin));
    if (abiertas.length) {
      const c = abiertas.find((x) => x.focused) || abiertas[0];
      c.postMessage({ tipo: 'nova-ir', url: destino });
      try { await c.focus(); } catch (e) { /* iPhone a veces no deja enfocar */ }
      try { if ('navigate' in c) await c.navigate(destino); } catch (e) { /* la página se mueve con el mensaje */ }
      return;
    }
    await self.clients.openWindow(destino);
  })());
});
