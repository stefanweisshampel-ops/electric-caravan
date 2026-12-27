// Minimaler Service Worker: Er speichert nichts zwischen und lässt alle Anfragen normal durch.
// Nur wenn beim Öffnen einer Seite gar kein Netz da ist, zeigt er einen kurzen Offline-Hinweis, in der App mit dem letzten Plan.
const OFFLINE = '<!DOCTYPE html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Gespann-Lader – offline</title><body style="font-family:system-ui,sans-serif;background:#0f5f6e;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center;padding:24px">' +
  '<div><h1 style="font-size:22px">Gerade keine Verbindung</h1><p>Gespann-Lader braucht Internet für Karte und Bewertungen.<br>Sobald du wieder Netz hast, einfach neu laden.</p>' +
  '<p><button onclick="location.reload()" style="font-size:16px;padding:10px 18px;border:0;border-radius:12px">Neu laden</button></p><div id="plan" style="text-align:left;margin-top:28px"></div></div>' +
  // Gibt es auf dem Gerät einen geplanten Weg (nur App, pro.js), zeigt die Seite die Stopps daraus. Nur Text, nichts wird geladen.
  '<script>try{var p=JSON.parse(localStorage.getItem("gl-pro-offline"));if(p&&p.stopps){var d=document.getElementById("plan"),z=function(t,g,s){var e=document.createElement(t);e.textContent=g;e.style.cssText=s||"";d.appendChild(e);return e};' +
  'z("h2",p.titel,"font-size:18px;margin:0 0 4px");z("div","Letzter Plan, Stand "+p.stand,"font-size:14px;opacity:.85");if(p.luecke)z("div","Achtung: Der Plan hat eine Lücke.","font-weight:700;margin-top:8px");' +
  'p.stopps.forEach(function(s,i){z("div",(i+1)+". "+s.name+(s.ort?", "+s.ort:""),"font-weight:700;margin-top:16px");z("div",s.text,"font-size:14px;margin:2px 0 6px");' +
  'if(/^(geo:|https:)/.test(s.nav)){var a=z("a","Navigieren","color:#fff");a.href=s.nav}});z("div","Quellen: "+(p.quellen||[]).join(" · "),"font-size:12px;opacity:.85;margin-top:22px")}}catch(e){}</script></body></html>';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
