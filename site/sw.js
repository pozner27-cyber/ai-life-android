// AI LIFE service worker (Firebase Hosting, ai-life-5a32b.web.app). Network-first for the page so updates
// show up on the next open; cached copy when offline. Version: 3b81bfea73
const C = "ailife-3b81bfea73";
const ASSETS = ["./", "./index.html", "./manifest.webmanifest", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/maskable-512.png", "./images/robot.webp", "./images/robot-face.webp", "./fonts/rubik-hebrew-wght-normal.woff2", "./fonts/rubik-latin-wght-normal.woff2"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(C).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith("ailife-") && x !== C).map((x) => caches.delete(x)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const r = e.request;
  const u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin) return;
  if (u.pathname.endsWith(".apk")) return;
  const isPage = r.mode === "navigate" || u.pathname.endsWith("/index.html") || u.pathname === "/";
  if (isPage) {
    e.respondWith(fetch(r, { cache: "no-cache" }).then((res) => { const cp = res.clone(); caches.open(C).then((c) => c.put("./index.html", cp)); return res; }).catch(() => caches.match("./index.html")));
    return;
  }
  e.respondWith(caches.match(r, { ignoreSearch: true }).then((hit) => hit || fetch(r).then((res) => { if (res.ok) { const cp = res.clone(); caches.open(C).then((c) => c.put(r, cp)); } return res; })));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const w = list.find((c) => c.url.startsWith(self.location.origin));
    return w ? w.focus() : self.clients.openWindow("./");
  }));
});
