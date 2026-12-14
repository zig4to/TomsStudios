/* Obvestila prek huba (Nastavitve → Obvestila o dogodkih).
   Naročnina pripada service workerju huba (sw.js), vrstica pa je v tabeli
   hub_push_subscriptions (supabase/016_push.sql). Pošilja jih funkcija
   notify-event iz masCajt: kdor ima nameščen samo hub, tako vseeno izve za nov
   dogodek. Kdor ima obvestila vklopljena tu, jih iz koledarja ne dobi še
   enkrat (funkcija njegove koledarjeve naprave preskoči). */
(function () {
  "use strict";

  // Isti ključ kot VAPID_PUBLIC_KEY v masCajt/skupni-koledar.jsx: funkcija
  // podpisuje z enim zasebnim ključem za obe aplikaciji. Javni ključ sme biti
  // v kodi, zasebni živi samo v skrivnostih funkcije.
  var VAPID_PUBLIC_KEY =
    "BJjQr1jPrpxSm_BZRDEIqSnBCm7SiqMdLDnvpTt5HgzHsqjaeXat2m80aGMVBnZNHQLDWfJGTKsb8PkzMcYvvQA";
  // Zastavica »uporabnik je obvestila vklopil«. Brez nje ne bi ločili
  // »izklopil sam« od »naročnino je pobrisal gumb Osveži vse«.
  var FLAG = "ptomsetu-push";
  var APP_ID = "mascajt";

  var btn = document.getElementById("pushToggle");
  var label = document.getElementById("pushLabel");
  var msg = document.getElementById("pushMsg");
  var testBtn = document.getElementById("pushTestBtn");
  if (!btn || !label) return;

  var state = "off";
  var busy = false;
  var hasAccess = true;
  var signedIn = false;

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }

  function supported() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window &&
      location.protocol !== "file:";
  }
  function isIos() { return /iPad|iPhone|iPod/.test(navigator.userAgent); }
  function isStandalone() {
    return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  }

  function urlBase64ToUint8Array(base64) {
    var padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
    var raw = atob(padded);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  var LABELS = {
    on: "Obvestila o dogodkih: vklopljena",
    off: "Obvestila o dogodkih: izklopljena",
    blocked: "Obvestila so blokirana v brskalniku",
    "needs-install": "Obvestila: najprej namesti aplikacijo",
    unsupported: "Obvestila tu niso podprta",
  };

  function paint() {
    btn.hidden = !signedIn || !hasAccess;
    label.textContent = busy ? "Obvestila: počakaj …" : LABELS[state];
    btn.setAttribute("aria-pressed", String(state === "on"));
    btn.disabled = busy || state === "unsupported";
    if (testBtn) {
      testBtn.hidden = btn.hidden || state !== "on";
      testBtn.disabled = busy;
    }
  }

  // Testno obvestilo samo na naprave prijavljenega uporabnika: funkcija
  // prejemnika vzame iz žetona prijave, ne iz zahteve, zato nikogar drugega
  // ne more doseči. Za preizkus, ne da bi ustvarili pravi dogodek (ta bi
  // obvestil vse).
  function sendTest() {
    busy = true; paint(); say("");
    window.sb.functions.invoke("notify-event", { body: { type: "TEST" } }).then(function (res) {
      var d = res.data || {};
      if (res.error) say("Pošiljanje ni uspelo: " + (res.error.message || res.error));
      else if (d.note) say("Pošiljanje ni uspelo: " + d.note);
      else if (!d.devices) say("Ta račun nima shranjene nobene naprave. Izklopi in znova vklopi obvestila.");
      else if (d.sent) say("Poslano na " + d.sent + (d.sent === 1 ? " napravo" : d.sent === 2 ? " napravi" : d.sent < 5 ? " naprave" : " naprav") + ". Obvestilo bi moralo priti v nekaj sekundah.");
      else say("Nobena naprava ni sprejela obvestila. Izklopi in znova vklopi obvestila.");
    }).catch(function (e) {
      say("Pošiljanje ni uspelo: " + (e && e.message ? e.message : e));
    }).then(function () {
      busy = false;
      paint();
    });
  }
  if (testBtn) testBtn.addEventListener("click", function () { if (!busy) sendTest(); });

  function say(text) {
    if (!msg) return;
    msg.textContent = text || "";
    msg.hidden = !text;
  }

  function userName(user) {
    var meta = (user && user.user_metadata) || {};
    var full = (String(meta.first_name || meta.given_name || "").trim() + " " +
      String(meta.last_name || meta.family_name || "").trim()).trim();
    return full || String(meta.full_name || meta.name || meta.display_name || "").trim() || null;
  }

  function registration() {
    // app.js SW registrira šele ob "load"; register() je idempotenten, ready pa
    // počaka, da je worker aktiven, sicer pushManager še ne dela.
    return navigator.serviceWorker.register("./sw.js").then(function () {
      return navigator.serviceWorker.ready;
    });
  }

  function save(sub) {
    var user = window.PTOMSETU_USER;
    var j = sub.toJSON();
    return window.sb.from("hub_push_subscriptions").upsert({
      endpoint: j.endpoint,
      user_id: user.id,
      name: userName(user),
      p256dh: j.keys.p256dh,
      auth: j.keys.auth,
      updated_at: new Date().toISOString(),
    }).then(function (res) { if (res.error) throw res.error; });
  }

  // Naročnina je vezana na ključ, s katerim je nastala; push, podpisan z
  // drugim ključem, storitev zavrne. Brskalniki brez options: predpostavi ok.
  function keyMatches(sub) {
    var key = sub && sub.options && sub.options.applicationServerKey;
    if (!key) return true;
    var have = new Uint8Array(key), want = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
    if (have.length !== want.length) return false;
    for (var i = 0; i < have.length; i++) if (have[i] !== want[i]) return false;
    return true;
  }

  // Obstoječa naročnina, a samo če je na trenutnem ključu; staro prekliče,
  // ker subscribe() z drugim ključem sicer vrže napako.
  function currentSub(reg) {
    return reg.pushManager.getSubscription().then(function (sub) {
      if (!sub || keyMatches(sub)) return sub;
      return sub.unsubscribe().catch(function () {}).then(function () { return null; });
    });
  }

  function subscribe(reg) {
    return reg.pushManager.subscribe({
      userVisibleOnly: true, // brez tega brskalnik naročnine ne da
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    });
  }

  // Zapiše naročnino; če zapis ne uspe, ker je ta endpoint shranjen pod
  // drugim računom (prej je bil na tej napravi prijavljen nekdo drug, RLS mu
  // vrstice ne pusti prevzeti), vzame novo naročnino z novim endpointom.
  function saveOrRenew(reg, sub) {
    return save(sub).catch(function () {
      return sub.unsubscribe().catch(function () {}).then(function () {
        return subscribe(reg);
      }).then(function (fresh) {
        return save(fresh).catch(function (e) {
          // Brskalnik bi sicer trdil "vklopljeno", ne da bi nas kdo lahko dosegel.
          return fresh.unsubscribe().catch(function () {}).then(function () { throw e; });
        });
      });
    });
  }

  // Stanje vedno sveže iz brskalnika: dovoljenje se lahko spremeni v
  // nastavitvah brskalnika, ne da bi stran to izvedela.
  function refresh() {
    if (!supported()) {
      state = isIos() && !isStandalone() ? "needs-install" : "unsupported";
      paint();
      return Promise.resolve();
    }
    if (Notification.permission === "denied") {
      state = "blocked";
      paint();
      return Promise.resolve();
    }
    return navigator.serviceWorker.getRegistration("./").then(function (reg) {
      return reg ? reg.pushManager.getSubscription() : null;
    }).then(function (sub) {
      state = sub ? "on" : "off";
      paint();
      return sub;
    }).catch(function () { state = "off"; paint(); });
  }

  // Ob vsakem odprtju: naročnino osveži v bazi (endpoint se lahko zamenja), in
  // jo obnovi brez vprašanja, če jo je pobrisal "Osveži vse" (odregistrira vse
  // SW na izvoru, s tem pa tudi vse naročnine). Dovoljenje ostane "granted",
  // zato poziva ni.
  // Prijava in prebrane pravice sprožita resync skoraj hkrati; drugi klic
  // počaka na prvega, namesto da bi vzporedno vzel še eno naročnino.
  var resyncing = null;
  function resync() {
    if (resyncing || busy) return;
    if (!signedIn || !hasAccess || !supported() || lsGet(FLAG) !== "1") return;
    if (Notification.permission !== "granted") return;
    resyncing = registration().then(function (reg) {
      return currentSub(reg).then(function (sub) {
        return sub ? saveOrRenew(reg, sub) : subscribe(reg).then(function (s) { return saveOrRenew(reg, s); });
      });
    }).then(refresh).catch(function (e) {
      console.warn("Obnova obvestil ni uspela:", e);
    }).then(function () { resyncing = null; });
  }

  function enable() {
    busy = true; paint(); say("");
    var reg;
    registration().then(function (r) {
      reg = r;
      return Notification.requestPermission();
    }).then(function (perm) {
      if (perm !== "granted") {
        if (perm === "denied") say("Obvestila so blokirana. Dovoli jih v nastavitvah brskalnika za to stran.");
        return;
      }
      return currentSub(reg)
        .then(function (sub) { return sub || subscribe(reg); })
        .then(function (sub) { return saveOrRenew(reg, sub); })
        .then(function () { lsSet(FLAG, "1"); });
    }).catch(function (e) {
      console.error("Vklop obvestil ni uspel:", e);
      say("Vklop ni uspel: " + (e && e.message ? e.message : e));
    }).then(function () {
      busy = false;
      return refresh();
    });
  }

  function disable() {
    busy = true; paint(); say("");
    lsSet(FLAG, null);
    navigator.serviceWorker.getRegistration("./").then(function (reg) {
      return reg ? reg.pushManager.getSubscription() : null;
    }).then(function (sub) {
      if (!sub) return;
      var endpoint = sub.endpoint;
      return sub.unsubscribe().then(function () {
        return window.sb.from("hub_push_subscriptions").delete().eq("endpoint", endpoint);
      });
    }).catch(function (e) {
      console.error("Izklop obvestil ni uspel:", e);
      say("Izklop ni uspel: " + (e && e.message ? e.message : e));
    }).then(function () {
      busy = false;
      return refresh();
    });
  }

  btn.addEventListener("click", function () {
    if (busy) return;
    if (state === "on") disable();
    else if (state === "off") enable();
    else if (state === "blocked") say("Obvestila so blokirana. Dovoli jih v nastavitvah brskalnika za to stran.");
    else if (state === "needs-install") say("Na iPhonu: v Safariju Deli → Dodaj na začetni zaslon, nato odpri Bitneverse z začetnega zaslona.");
  });

  function applyAccess(a) {
    // a === null: pravic ni bilo mogoče prebrati → vse dovoljeno (kot dashboard.js).
    hasAccess = !a || (!a.blocked && (a.is_admin || (a.apps || []).indexOf(APP_ID) !== -1));
    paint();
  }

  document.addEventListener("ptomsetu:access", function (e) {
    applyAccess(e.detail);
    resync();
  });
  document.addEventListener("ptomsetu:signed-in", function () {
    signedIn = true;
    if (window.PTOMSETU_ACCESS !== undefined) applyAccess(window.PTOMSETU_ACCESS);
    refresh().then(resync);
  });
  document.addEventListener("ptomsetu:signed-out", function () {
    signedIn = false;
    paint();
  });

  if (window.PTOMSETU_USER) {
    signedIn = true;
    refresh().then(resync);
  }
  paint();
})();
