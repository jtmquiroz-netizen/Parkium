/* ============================================================
   PARKIUM · sw.js — service worker
   Permite instalar la app y abrirla sin conexión. Los archivos se
   piden primero a la red (siempre la última versión) y la caché
   solo se usa si no hay internet.
   ============================================================ */
const VERSION = "parkium-v3.5";
const BASE = [
  "./", "index.html", "panel.html", "pantalla.html", "privacidad.html", "manifest.webmanifest", "parkium-api.js",
  "css/app.css", "js/i18n.js", "js/app.js",
  "js/config.js", "js/seed.js", "js/store.js", "js/store-supabase.js", "js/pagos.js", "js/plano-oscuro.js", "js/guia.js", "js/homografia.js", "js/cobertura.js",
  "icons/icon-192.png", "icons/icon-512.png", "icons/favicon-64.png",
  "vendor/leaflet/leaflet.js", "vendor/leaflet/leaflet.css", "vendor/supabase/supabase.min.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(BASE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  // Datos en vivo, pagos y rutas: siempre a la red
  if (/supabase\.co|transbank\.cl|project-osrm\.org/.test(url.hostname) || url.port === "54321") return;
  const propio = url.origin === location.origin;
  const cache = propio ? VERSION : VERSION + "-ext";
  // Archivos propios: "no-cache" obliga a preguntar al servidor si cambiaron
  // (si no, el navegador entrega su copia guardada y la versión nueva no llega).
  // Se pide por la URL: una navegación no acepta opciones sobre el Request original.
  e.respondWith((propio ? fetch(e.request.url, { cache: "no-cache" }) : fetch(e.request)).then((r) => {
    if (r.ok) { const copia = r.clone(); caches.open(cache).then((c) => c.put(e.request, copia)).catch(() => {}); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: propio })));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((cs) => {
    const c = cs[0];
    return c ? c.focus() : self.clients.openWindow("index.html?vista=reservas");
  }));
});
