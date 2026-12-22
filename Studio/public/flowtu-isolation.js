// Fallback for static hosts without configurable response headers.
// The normal deployment also sets COOP/COEP using _headers.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  // Do not intercept the parent site, platform APIs or streaming uploads.
  if (event.request.mode !== 'navigate' || !event.request.url.startsWith(self.registration.scope)) return;
  if (event.request.cache === 'only-if-cached' && event.request.mode !== 'same-origin') return;
  event.respondWith(fetch(event.request).then(response => {
    if (response.status === 0) return response;
    const headers = new Headers(response.headers);
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    return new Response(response.body, {status:response.status,statusText:response.statusText,headers});
  }));
});
