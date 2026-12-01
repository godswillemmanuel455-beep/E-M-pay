/* FDL Banking Push & OS Notification Extension loaded by unified /sw.js */

self.addEventListener('message', (event) => {
  const payload = event.data || {};
  if (payload.type === 'SHOW_NOTIFICATION' && payload.title) {
    event.waitUntil(
      self.registration.showNotification(payload.title, {
        body: payload.body || '',
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: payload.tag || `fdl_${Date.now()}`,
        renotify: true,
        vibrate: [180, 90, 180],
        data: { url: payload.url || '/' },
      })
    );
  }
});

self.addEventListener('push', (event) => {
  let data = { title: 'FDL Banking', body: 'New account activity' };
  try {
    if (event.data) {
      data = event.data.json();
    }
  } catch {
    if (event.data) {
      data = { title: 'FDL Banking', body: event.data.text() };
    }
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'FDL Banking', {
      body: data.body || '',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: data.tag || `fdl_${Date.now()}`,
      renotify: true,
      vibrate: [180, 90, 180],
      data: { url: data.url || '/' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
