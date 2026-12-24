// Снимаем перехват навигации в Service Worker: на iOS в режиме «На экран Домой»
// спящий Service Worker при холодном старте или медленном ответе github.io вызывает белый экран.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.map(k => caches.delete(k))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.claim())
  );
});
