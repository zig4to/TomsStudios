/* Service worker — omogoča namestitev in delovanje brez povezave.
   Ob spremembi datotek povečaj VERZIJO, da se predpomnilnik osveži. */

const VERZIJA = "v170";
const CACHE = "ptomsetu-" + VERZIJA;

const LUPINA = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./auth.js",
  "./dashboard.js",
  "./admin.html",
  "./admin.js",
  "./seri.html",
  "./seri.js",
  "./seri.css",
  "./seri-common.js",
  "./deli.html",
  "./deli.js",
  "./posli.html",
  "./posli.js",
  "./inbox.js",
  "./chat.html",
  "./chat.js",
  "./chat.css",
  "./chat-mini.js",
  "./addons.js",
  "./beer-counter.js",
  "./feed-card.js",
  "./feed.html",
  "./feed.js",
  "./feed.css",
  "./hub-back.js",
  "./push.js",
  "./games.js",
  "./games.css",
  "./igra.html",
  "./igra.js",
  "./prdoplav.html",
  "./prdoplav.js",
  "./prdoplav-net.js",
  "./prdoplav3d.js",
  "./prdoplav-kontroler.html",
  "./prdoplav-kontroler.js",
  "./apps-registry.js",
  "./supabase-config.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/favicon-32.png",
  "./icons/apple-touch-icon-180.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      // posamezne napake (npr. manjkajoča ikona) ne smejo podreti namestitve
      // cache: "reload" → mimo HTTP predpomnilnika (GitHub Pages: max-age 10 min),
      // sicer bi nova verzija lahko dobila star styles.css ob nove skripte
      .then((c) => Promise.allSettled(LUPINA.map((u) => c.add(new Request(u, { cache: "reload" })))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((k) => Promise.all(k.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // pisave in tuje povezave prepusti brskalniku

  // Navigacija: najprej mreža, ob izpadu predpomnjena stran.
  // admin.html, seri.html in chat.html so ločene strani — shrani se pod svojim imenom, sicer bi brez
  // povezave namesto plošče odprla drugo stran.
  if (req.mode === "navigate") {
    const stran = url.pathname.endsWith("/admin.html") ? "./admin.html"
      : url.pathname.endsWith("/seri.html") ? "./seri.html"
      : url.pathname.endsWith("/chat.html") ? "./chat.html"
      : url.pathname.endsWith("/deli.html") ? "./deli.html"
      : url.pathname.endsWith("/feed.html") ? "./feed.html"
      : url.pathname.endsWith("/igra.html") ? "./igra.html"
      : url.pathname.endsWith("/prdoplav.html") ? "./prdoplav.html"
      : url.pathname.endsWith("/prdoplav-kontroler.html") ? "./prdoplav-kontroler.html"
      : "./index.html";
    e.respondWith(
      fetch(req)
        .then((res) => {
          const kopija = res.clone();
          caches.open(CACHE).then((c) => c.put(stran, kopija));
          return res;
        })
        .catch(() => caches.match(stran).then((r) => r || caches.match("./")))
    );
    return;
  }

  // Ostalo: najprej mreža (no-cache = preverjanje z ETag, 304 je poceni), ob izpadu
  // predpomnilnik. Prej je bilo „iz predpomnilnika takoj“ — po objavi se je nova
  // stran zmešala s starim styles.css (nove skripte, stari stili).
  e.respondWith(
    fetch(req, { cache: "no-cache" })
      .then((res) => {
        if (res && res.ok) {
          const kopija = res.clone();
          caches.open(CACHE).then((c) => c.put(req, kopija));
        }
        return res;
      })
      .catch(() => caches.match(req).then((r) => r || Response.error()))
  );
});

/* ---------- Push obvestila (push.js, supabase/016_push.sql) ----------
   Pošilja jih funkcija notify-event iz masCajt. URL in ikona prideta v
   payloadu kot absolutna naslova aplikacije, ki je obvestilo poslala, zato
   klik odpre koledar na pravem dnevu, ne huba. */

self.addEventListener("push", (e) => {
  // Brskalnik zahteva vidno obvestilo za vsak push; brez njega lahko
  // dovoljenje odvzame. Zato tudi neberljiv payload nekaj pokaže.
  let p = {};
  try {
    p = e.data ? e.data.json() : {};
  } catch (err) {
    p = { body: e.data ? e.data.text() : "" };
  }
  e.waitUntil(
    self.registration.showNotification(p.title || "Bitneverse", {
      body: p.body || "",
      image: p.image || undefined, // slika dogodka (Android, računalnik)
      icon: p.icon || "./icons/icon-192.png",
      badge: "./icons/icon-192.png",
      tag: p.tag || "bitneverse",
      data: { url: p.url || "./" },
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || "./", self.location.href).href;
  const base = target.split("#")[0];
  // Odprt zavihek te aplikacije raje fokusiraj in premakni na pravi dan, kot
  // da odpreš še eno kopijo.
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(base) && "focus" in c) {
          return (c.url === target || !("navigate" in c) ? Promise.resolve(c) : c.navigate(target).catch(() => c))
            .then((cc) => (cc || c).focus());
        }
      }
      return self.clients.openWindow ? self.clients.openWindow(target) : null;
    })
  );
});
