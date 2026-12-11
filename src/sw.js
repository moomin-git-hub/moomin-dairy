// sw.js — Moomin Diary service worker. Versiya o'zgarsa eski kesh o'chadi.
const V = "md-__VERSION__", SHELL = V + "-shell", FONTS = "md-fonts", API = "md-api", MEDIA = "md-media";
const CORE = ["/", "/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/icon-512.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.endsWith("-shell") && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("message", e => { if (e.data === "skip") self.skipWaiting(); });
const API_CACHE = /^\/api\/(day\/|calendar|stats|gallery|me$|memories\/|entries\?)/;
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET") return;
  if (u.origin === "https://fonts.googleapis.com" || u.origin === "https://fonts.gstatic.com") {
    e.respondWith(caches.open(FONTS).then(async c => { const hit = await c.match(r); if (hit) return hit; const res = await fetch(r); if (res.ok || res.type === "opaque") c.put(r, res.clone()); return res; }));
    return;
  }
  if (u.origin !== location.origin) return;
  if (u.pathname.startsWith("/m/")) {                 // media o'zgarmaydi — keshdan
    if (r.headers.get("range")) return;
    e.respondWith(caches.open(MEDIA).then(async c => { const hit = await c.match(r); if (hit) return hit; const res = await fetch(r); if (res.status === 200 && /\/t$/.test(u.pathname)) c.put(r, res.clone()); return res; }));
    return;
  }
  if (API_CACHE.test(u.pathname + u.search)) {        // tarmoq birinchi, oflayn bo'lsa — oxirgi javob
    e.respondWith(fetch(r).then(res => { if (res.ok) { const cl = res.clone(); caches.open(API).then(c => c.put(r, cl)); } return res; }).catch(() => caches.open(API).then(c => c.match(r)).then(h => h || new Response(JSON.stringify({ error: "Oflayn" }), { status: 503, headers: { "Content-Type": "application/json" } }))));
    return;
  }
  if (u.pathname.startsWith("/api/") || u.pathname.startsWith("/mcp") || u.pathname.startsWith("/tg/")) return;
  if (r.mode === "navigate") { e.respondWith(fetch(r).then(res => { const cl = res.clone(); caches.open(SHELL).then(c => c.put("/", cl)); return res; }).catch(() => caches.match("/"))); return; }
  e.respondWith(caches.match(r).then(h => h || fetch(r)));
});
