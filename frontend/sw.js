/* Service worker de la app del celular (14/12/2026).
 *
 * Solo hace dos cosas: mostrar los avisos que manda el servidor (Web Push) y abrir la
 * pantalla correcta cuando se toca uno. NO guarda páginas en caché a propósito: el sistema
 * siempre tiene que mostrar los datos y el código del último deploy, y una caché vieja
 * sería peor que no tener conexión. Ver backend/src/services/push.service.js.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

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
