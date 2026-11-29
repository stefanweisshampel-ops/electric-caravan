// Minimaler Service Worker: Er speichert nichts zwischen und lässt alle Anfragen normal durch.
// Nur wenn beim Öffnen einer Seite gar kein Netz da ist, zeigt er einen kurzen Offline-Hinweis.
const OFFLINE = '<!DOCTYPE html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Gespann-Lader – offline</title><body style="font-family:system-ui,sans-serif;background:#0f5f6e;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center;padding:24px">' +
  '<div><h1 style="font-size:22px">Gerade keine Verbindung</h1><p>Gespann-Lader braucht Internet für Karte und Bewertungen.<br>Sobald du wieder Netz hast, einfach neu laden.</p>' +
  '<p><button onclick="location.reload()" style="font-size:16px;padding:10px 18px;border:0;border-radius:12px">Neu laden</button></p></div></body></html>';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
