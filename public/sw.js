// We Bill Service Worker v2 (PNG icons for iOS Safari / Android Chrome Web Push)
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'We Bill',
    body: 'คุณมีการแจ้งเตือนใหม่เกี่ยวกับบิล',
    url: '/history',
    tag: 'webill-general',
  };

  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = { ...payload, ...parsed };
      }
    }
  } catch {
    try {
      if (event.data) {
        payload.body = event.data.text();
      }
    } catch {
      // keep default body
    }
  }

  const title = payload.title || 'We Bill';
  const options = {
    body: payload.body || 'คุณมีการแจ้งเตือนใหม่เกี่ยวกับบิล',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: payload.tag || 'webill-general',
    data: { url: payload.url || '/history' },
    renotify: true,
  };

  event.waitUntil(
    self.registration.showNotification(title, options).catch(() =>
      self.registration.showNotification(title, {
        body: options.body,
        data: options.data,
      })
    )
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = (event.notification.data && event.notification.data.url) || '/history';
  const targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (clients) => {
        for (const client of clients) {
          if (client.url && client.url.startsWith(self.location.origin) && 'focus' in client) {
            if ('navigate' in client) {
              await client.navigate(targetUrl).catch(() => undefined);
            }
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
