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
  for (const k of await caches.keys()) if (k !== OFFLINE) await caches.delete(k);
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

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  let url = data.url || '/app.html';
  if (data.marcarVisto) url += (url.includes('?') ? '&' : '?') + 'visto=1';
  const destino = new URL(url, self.location.origin).href;
  event.waitUntil((async () => {
    const abiertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of abiertas) {
      if (c.url.startsWith(self.location.origin) && 'navigate' in c) {
        try {
          await c.focus();
          return await c.navigate(destino);
        } catch (e) { /* una pestaña que no controla el SW no se puede mover: se abre otra */ }
      }
    }
    return self.clients.openWindow(destino);
  })());
});
