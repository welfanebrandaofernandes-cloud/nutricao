// Só notificações da corrida. Não guarda páginas em cache, para o app sempre abrir na versão nova.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window' });
    const naTela = abertas.some(c => c.visibilityState === 'visible'); // com o app aberto a voz já avisa
    await self.registration.showNotification(d.t || 'Corrida', { body: d.c || '', tag: 'corrida', renotify: !naTela, silent: naTela, icon: 'icone-192.png', lang: 'pt-BR' });
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => l[0] ? l[0].focus() : self.clients.openWindow('./')));
});
