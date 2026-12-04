// Migration worker for the old root-scoped editor service worker.
//
// Before the editor moved to /editor/, a Workbox worker at /sw.js controlled the
// whole origin. Its precache would otherwise keep serving the editor shell at /
// long after this deploy. This file replaces it, clears the old app-shell caches,
// and unregisters itself. The editor's new worker lives at /editor/sw.js and only
// controls /editor/.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Drop the old app shell and worker caches. Keep the expensive on-device
      // model caches: they are not origin-scoped app code and re-downloading
      // Whisper after a routing change would be a bad trade.
      const keep = new Set(['ezdit-models-v1', 'transformers-cache']);
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => !keep.has(key)).map((key) => caches.delete(key)));
      await self.registration.unregister();
      await self.clients.claim();
      const clients = await self.clients.matchAll({ type: 'window' });
      for (const client of clients) {
        client.navigate(client.url).catch(() => {});
      }
    })(),
  );
});
