// Service worker do SaaS Financeiro: só cuida das notificações push (não guarda páginas em cache).
// v2: ícone monocromático na barra de notificações
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Necessário para o Chrome oferecer "Instalar app": páginas vêm sempre da rede (sem cache).
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="background:#0B0B0F;color:#fff;font-family:sans-serif;padding:24px">Sem internet. Tente de novo em instantes.</body>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  )));
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data && event.data.text() }; }
  const title = data.title || 'Financeiro';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      icon: '/app-icon/192',
      badge: '/app-icon/badge',
      tag: data.tag || 'financeiro',
      renotify: true,
      data: { url: data.url || '/dashboard' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/dashboard';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) { c.navigate(url); return c.focus(); }
      }
      return self.clients.openWindow(url);
    })
  );
});
