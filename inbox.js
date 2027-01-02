/* Šeri — prejete datoteke na vrhu plošče (pod glavo).
   Ob prijavi naloži nepotekle prenose zame in se naroči na Realtime INSERT,
   da se nova datoteka pokaže takoj. Prenesi = podpisan URL z izvirnim imenom. */
(function () {
  "use strict";

  var S = window.SERI;
  var box = document.getElementById("seriInbox");
  var badge = document.getElementById("seriBadge");
  if (!S || !box) return;

  var uid = null;
  var items = [];
  var loaded = false;    // seznam je prebran (prej samo okvir, brez »Ni prejetih datotek«)
  var height = S.keepHeight(box, "seri");
  var names = {};
  var thumbs = {};     // path → podpisan URL za predogled v ikoni (slike, videi)
  var thumbing = false;
  var channel = null;
  var tick = null;

  function sb() { return window.sb; }

  var DL_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>';
  var TRASH_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6M14 11v6"/></svg>';
  var X_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  function hoursLeft(t) {
    var ms = Date.parse(t.expires_at) - Date.now();
    if (ms <= 0) return "poteklo";
    var h = Math.floor(ms / 3600000);
    if (h >= 1) return "še " + h + " h";
    return "še " + Math.max(1, Math.ceil(ms / 60000)) + " min";
  }

  function senderLabel(t) {
    if (t._local) return "Nalagam s te naprave";
    // gost prek povezave za prejem (posli.html); sender_id je lastnik povezave
    if (t.guest) {
      var g = (t.guest_name || "").trim();
      return (g || "Nekdo") + (t._arrive ? " ti pošilja prek povezave" : " prek povezave");
    }
    if (t.sender_id === uid) return t._arrive ? "Prihaja s tvoje druge naprave" : "Od tebe";
    var n = (names[t.sender_id] || "Nekdo").split(/\s+/)[0];
    return n + (t._arrive ? " ti pošilja" : " ti je poslal");
  }

  // »nova« = še ne prenesena in prispela v zadnjih 5 minutah (po koncu prenosa obvestilo izgine)
  var FRESH_MS = 5 * 60 * 1000;
  function isFresh(t) {
    if (t.downloaded_at) return false;
    if (t._arrive) return true;
    var at = t._landedAt || Date.parse(t.created_at);
    return Date.now() - at < FRESH_MS;
  }
  // ob izteku 5 min posodobi le števec (brez ponovnega risanja kartic)
  var freshTimer = null;
  function scheduleFresh() {
    clearTimeout(freshTimer);
    var next = Infinity;
    items.forEach(function (t) {
      if (t.downloaded_at || t._arrive) return;
      var left = (t._landedAt || Date.parse(t.created_at)) + FRESH_MS - Date.now();
      if (left > 0 && left < next) next = left;
    });
    if (next === Infinity) return;
    freshTimer = setTimeout(function () { updateFreshCount(); scheduleFresh(); }, next + 200);
  }
  function updateFreshCount() {
    updateBadge();
    var title = box.querySelector(".seri-box-head .chat-mini-title");
    if (!title) return;
    var n = items.filter(isFresh).length;
    var cnt = title.querySelector(".chat-mini-count");
    if (!n) { if (cnt) cnt.remove(); return; }
    if (!cnt) { cnt = document.createElement("span"); cnt.className = "chat-mini-count"; title.appendChild(cnt); }
    cnt.textContent = n + (n === 1 ? " nova" : " novih");
  }

  function updateBadge() {
    if (!badge) return;
    var n = items.filter(isFresh).length;
    badge.textContent = n > 9 ? "9+" : String(n);
    badge.hidden = n === 0;
  }

  // Šeri je zložljiv okvir (na računalniku pod klepetom), viden tudi prazen.
  var wideMq = window.matchMedia ? window.matchMedia("(min-width: 1000px)") : null;
  function wide() { return !!(wideMq && wideMq.matches); }
  if (wideMq && wideMq.addEventListener) wideMq.addEventListener("change", function () { render(); });

  // ikona Šerija: list z vrsticami, spodnji desni vogal razpade v delce
  var SERI_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 13V7.5A5.5 5.5 0 0 0 13.5 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h6"/><path d="M8.5 8h4M8.5 11.5h6M8.5 15h3"/><path d="M19.6 16.2h.01M22.6 17.8h.01M17.4 19.4h.01M20.8 20.6h.01M15.8 22.6h.01M18.8 22.9h.01M22.9 22.9h.01"/></svg>';

  // okvir je zložljiv; privzeto zaprt (zapomni si izbiro)
  var COLLAPSE_KEY = "seri-box-collapsed";
  function collapsed() {
    try { return localStorage.getItem(COLLAPSE_KEY) !== "0"; } catch (e) { return true; }
  }
  var CHEV_ICON =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';

  function head() {
    var h = document.createElement("div");
    h.className = "chat-mini-head seri-box-head";
    var title = document.createElement("a");
    title.className = "chat-mini-title";
    title.href = "seri.html";
    title.innerHTML = '<span class="chat-mini-mark seri-box-mark">' + SERI_ICON + "</span><strong>Šeri</strong>";
    var fresh = items.filter(isFresh).length;
    if (fresh) {
      var cnt = document.createElement("span");
      cnt.className = "chat-mini-count";
      cnt.textContent = fresh + (fresh === 1 ? " nova" : " novih");
      title.appendChild(cnt);
    }
    var send = document.createElement("a");
    send.className = "seri-box-send";
    send.href = "seri.html";
    send.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>Pošlji datoteko</span>';
    var tog = document.createElement("button");
    tog.type = "button";
    tog.className = "chat-mini-toggle seri-box-toggle";
    tog.innerHTML = CHEV_ICON;
    var c = collapsed();
    tog.setAttribute("aria-expanded", String(!c));
    tog.setAttribute("aria-label", c ? "Razširi Šeri" : "Strni Šeri");
    tog.addEventListener("click", function () {
      try { localStorage.setItem(COLLAPSE_KEY, collapsed() ? "0" : "1"); } catch (e) {}
      render();
    });
    var tools = document.createElement("div");
    tools.className = "chat-mini-tools";
    tools.appendChild(send);
    tools.appendChild(tog);
    h.appendChild(title);
    h.appendChild(tools);
    // klik na prazen del glave = odpri/zapri
    h.addEventListener("click", function (e) { if (e.target === h) tog.click(); });
    return h;
  }

  function render() {
    var now = Date.now();
    items = items.filter(function (t) { return Date.parse(t.expires_at) > now; });
    box.innerHTML = "";
    // okvir (glava, zložljiv) na računalniku in telefonu
    var boxed = !!uid;
    box.classList.toggle("is-box", boxed);
    box.classList.toggle("is-collapsed", boxed && collapsed());
    box.hidden = items.length === 0 && !boxed;
    if (boxed) {
      box.appendChild(head());
      if (!items.length && loaded) {
        var empty = document.createElement("p");
        empty.className = "seri-box-empty";
        empty.textContent = "Ni prejetih datotek. Datoteke, ki ti jih pošljejo, so tu 24 ur.";
        box.appendChild(empty);
      }
    }
    // „Prenesi vse“: ko sta prispeli vsaj dve datoteki (nobena več ne prihaja)
    var arrived = items.filter(function (t) { return !t._arrive; });
    if (items.length) box.appendChild(allBar(arrived, arrived.length >= 2 && arrived.length === items.length));
    var list = document.createElement("div");
    list.className = "seri-in-list is-" + view;
    if (view === "masonry") {
      // galerija po vrsticah: 1. levo, 2. desno, 3. levo … → najnovejše zgoraj v vseh stolpcih,
      // starejše se odrivajo navzdol (CSS stolpci bi najprej napolnili cel levi stolpec)
      var n = masonryCols(), cols = [];
      for (var ci = 0; ci < n; ci++) {
        var col = document.createElement("div");
        col.className = "seri-in-col";
        cols.push(col);
        list.appendChild(col);
      }
      items.forEach(function (t, i) { cols[i % n].appendChild(card(t)); });
    } else {
      items.forEach(function (t) { list.appendChild(card(t)); });
    }
    if (items.length) box.appendChild(list);
    updateBadge();
    scheduleFresh();
    signThumbs();
  }

  /* ---------- Predogled v ikoni (slike in videi): barvni rob ostane, znotraj sličica ---------- */
  function hasThumb(t) { return !t._local && !t._noThumb && (S.isImage(t.name, t.mime) || S.isVideo(t.name, t.mime)); }

  function applyThumb(icon, t) {
    var url = thumbs[t.path];
    if (!url || !hasThumb(t) || icon.querySelector("img, video, canvas")) return;
    var vid = S.isVideo(t.name, t.mime);
    var m = document.createElement(vid ? "video" : "img");
    function fail() { t._noThumb = true; icon.classList.remove("has-thumb"); if (m.parentNode) m.remove(); }
    if (vid) {
      m.muted = true;
      m.playsInline = true;
      m.setAttribute("playsinline", "");
      m.preload = "metadata";
      m.addEventListener("error", fail);
      S.videoThumb(m);
      m.src = url + "#t=0.1"; // prvi okvir
    } else {
      m.alt = "";
      m.decoding = "async";
      m.onerror = fail;
      m.src = url;
    }
    icon.classList.add("has-thumb");
    icon.appendChild(m);
  }

  // podpisani URL-ji za sličice, v enem klicu; nato jih vstavi v že narisane ikone
  function signThumbs() {
    if (thumbing || !uid) return;
    var need = items.filter(function (t) { return hasThumb(t) && !thumbs[t.path]; });
    if (!need.length) return;
    thumbing = true;
    S.fileUrls(sb(), S.BUCKET, need, 3600, false).then(function (list) {
      thumbing = false;
      list.forEach(function (u, i) {
        var t = need[i];
        if (!u) { t._noThumb = true; return; }
        thumbs[t.path] = u;
        var el = box.querySelector('.seri-in[data-id="' + t.id + '"] .seri-in-icon');
        if (el) applyThumb(el, t);
      });
    }, function () { thumbing = false; });
  }

  function card(t) {
    var el = document.createElement("article");
    el.className = "seri-in" + (t.downloaded_at ? " is-done" : "") + (t._new ? " is-new" : "") +
      (t._arrive ? " is-arriving" : "") + (t._landed ? " is-landed" : "");
    el.setAttribute("data-id", t.id);
    t._new = false;
    t._landed = false;
    var c = S.kindColors(t.name, t.mime);
    el.style.setProperty("--doc-a", c[0]);
    el.style.setProperty("--doc-b", c[1]);

    // slika/video: klik na ikono (sličico) odpre predogled
    var canPreview = isImage(t) || isVideo(t);
    var icon = document.createElement(canPreview ? "button" : "span");
    icon.className = "seri-in-icon" + (canPreview ? " is-preview" : "");
    icon.textContent = (S.ext(t.name) || "file").slice(0, 4).toUpperCase();
    icon.setAttribute("data-ext", icon.textContent);
    if (canPreview) {
      icon.type = "button";
      icon.setAttribute("aria-label", (isVideo(t) ? "Predvajaj video " : "Predogled slike ") + t.name);
      icon.title = "Predogled";
      icon.addEventListener("click", function () { preview(t, icon); });
    }
    applyThumb(icon, t);

    var body = document.createElement("div");
    body.className = "seri-in-body";
    var from = document.createElement("span");
    from.className = "seri-in-from";
    from.textContent = senderLabel(t);
    var name = document.createElement("span");
    name.className = "seri-in-name";
    name.textContent = t.name;
    name.title = t.name;
    var meta = document.createElement("span");
    meta.className = "seri-in-meta";
    meta.textContent = S.formatSize(Number(t.size) || 0) + " · " + hoursLeft(t);
    body.appendChild(from);
    body.appendChild(name);
    body.appendChild(meta);
    if (t._arrive) {
      var bar = document.createElement("div");
      bar.className = "seri-in-bar";
      bar.innerHTML = "<span></span><em></em>";
      bar.firstChild.style.width = (t._pct || 0) + "%";
      bar.lastChild.textContent = Math.round(t._pct || 0) + " %";
      body.appendChild(bar);
    }

    var dl = document.createElement("button");
    dl.type = "button";
    dl.className = "seri-in-dl";
    dl.innerHTML = DL_ICON + "<span>" + (t.downloaded_at ? "Znova" : "Prenesi") + "</span>";
    dl.addEventListener("click", function () { download(t, dl); });
    if (t._local) dl.disabled = true;

    var rm = document.createElement("button");
    rm.type = "button";
    rm.className = "seri-in-x";
    rm.setAttribute("aria-label", "Odstrani");
    rm.innerHTML = X_ICON;
    rm.addEventListener("click", function () {
      if (t._local) { t._cancel(); return; }
      remove(t, el);
    });

    el.appendChild(icon);
    el.appendChild(body);
    el.appendChild(dl);
    el.appendChild(rm);
    return el;
  }

  function download(t, btn) {
    btn.disabled = true;
    S.fileUrl(sb(), S.BUCKET, t, 600, true)
      .then(function (url) {
        btn.disabled = false;
        if (!url) { alertFail(); return; }
        var a = document.createElement("a");
        a.href = url;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
        if (!t.downloaded_at) {
          t.downloaded_at = new Date().toISOString();
          render();
          sb().from("seri_transfers").update({ downloaded_at: t.downloaded_at }).eq("id", t.id).then(function () {});
        }
      });
  }

  /* ---------- Pogled: seznam / galerija / mreža (zapomni na napravi) ---------- */
  var VIEWS = [
    { id: "list", name: "Seznam", icon: '<path d="M3 5h.01M3 12h.01M3 19h.01M8 5h13M8 12h13M8 19h13"/>' },
    { id: "masonry", name: "Galerija", icon: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>' },
    { id: "grid", name: "Mreža", icon: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>' }
  ];
  var view = "list";
  try { view = localStorage.getItem("seri-view") || "list"; } catch (e) {}
  if (!VIEWS.some(function (v) { return v.id === view; })) view = "list";
  function viewSvg(v) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + v.icon + "</svg>"; }

  // število stolpcev galerije po širini okvirja (vsaj 2, ~180 px na stolpec)
  function masonryCols() {
    var w = box.clientWidth || innerWidth;
    return Math.max(2, Math.min(4, Math.floor(w / 180)));
  }
  var lastCols = 0;
  window.addEventListener("resize", function () {
    if (view !== "masonry" || !items.length) return;
    var n = masonryCols();
    if (n !== lastCols) { lastCols = n; render(); }
  });

  function viewMenu(btn) {
    var old = document.querySelector(".seri-view-menu");
    if (old) { old.remove(); return; }
    var m = document.createElement("div");
    m.className = "seri-view-menu";
    m.setAttribute("role", "menu");
    VIEWS.forEach(function (v) {
      var o = document.createElement("button");
      o.type = "button";
      o.setAttribute("role", "menuitemradio");
      o.setAttribute("aria-checked", v.id === view ? "true" : "false");
      o.className = "seri-view-opt" + (v.id === view ? " is-on" : "");
      o.innerHTML = viewSvg(v) + "<span>" + v.name + "</span>";
      o.addEventListener("click", function () {
        shut();
        if (v.id === view) return;
        view = v.id;
        try { localStorage.setItem("seri-view", view); } catch (e) {}
        render();
      });
      m.appendChild(o);
    });
    function shut() { m.remove(); document.removeEventListener("click", out, true); document.removeEventListener("keydown", key); }
    function out(e) { if (!m.contains(e.target) && e.target !== btn && !btn.contains(e.target)) shut(); }
    function key(e) { if (e.key === "Escape") shut(); }
    document.body.appendChild(m);
    var r = btn.getBoundingClientRect();
    m.style.top = (r.bottom + window.scrollY + 6) + "px";
    m.style.left = Math.max(8, Math.min(r.left + window.scrollX, window.scrollX + innerWidth - m.offsetWidth - 8)) + "px";
    setTimeout(function () { document.addEventListener("click", out, true); }, 0);
    document.addEventListener("keydown", key);
    var on = m.querySelector(".is-on");
    if (on) on.focus();
  }

  /* ---------- Prenesi vse ---------- */
  var dlAllBusy = false;

  // izbira: ZIP / vsako posebej / v mapo (računalnik)
  function chooseAll(list, btn) {
    if (dlAllBusy) return;
    S.downloadChoice({
      count: list.length,
      total: list.reduce(function (a, t) { return a + (Number(t.size) || 0); }, 0),
      onEach: function () { downloadAll(list, btn); },
      onZip: function () { bundle(list, btn, "zip"); },
      onFolder: function () { bundle(list, btn, "folder"); }
    });
  }

  // ZIP ali mapa: URL-ji brez prenosne glave, nato zapakiraj/shrani
  function bundle(list, btn, mode) {
    dlAllBusy = true;
    btn.disabled = true;
    S.fileUrls(sb(), S.BUCKET, list, 3600, false).then(function (urls) {
      if (urls.some(function (u) { return !u; })) throw new Error("url");
      var files = list.map(function (t, i) { return { name: t.name, url: urls[i] }; });
      if (mode === "zip") {
        return S.zipFiles(files).then(function (blob) { S.saveBlob(blob, S.zipName()); return true; });
      }
      return S.saveToFolder(files);
    }).then(function (ok) {
      dlAllBusy = false;
      if (ok) {
        var now = new Date().toISOString();
        var ids = list.filter(function (t) { return !t.downloaded_at; }).map(function (t) { t.downloaded_at = now; return t.id; });
        if (ids.length) sb().from("seri_transfers").update({ downloaded_at: now }).in("id", ids).then(function () {});
      }
      render();
    }, function () {
      dlAllBusy = false;
      render();
      alertFail();
    });
  }

  function allBar(list, canAll) {
    var bar = document.createElement("div");
    bar.className = "seri-in-all";
    var fresh = list.filter(isFresh).length;
    var total = list.reduce(function (a, t) { return a + (Number(t.size) || 0); }, 0);
    var txt = document.createElement("span");
    txt.className = "seri-in-all-txt";
    var cnt = list.length, cm = cnt % 100;
    txt.textContent = cnt + " " + (cm === 1 ? "datoteka" : cm === 2 ? "datoteki" : (cm === 3 || cm === 4) ? "datoteke" : "datotek") + " · " + S.formatSize(total) + (fresh && fresh < list.length ? " · " + fresh + " novih" : "");
    var vb = document.createElement("button");
    vb.type = "button";
    vb.className = "seri-in-all-rm seri-in-view";
    vb.setAttribute("aria-label", "Pogled datotek");
    vb.setAttribute("aria-haspopup", "menu");
    vb.title = "Pogled";
    vb.innerHTML = viewSvg(VIEWS.filter(function (v) { return v.id === view; })[0]);
    vb.addEventListener("click", function () { viewMenu(vb); });
    var b = document.createElement("button");
    b.type = "button";
    b.className = "seri-in-dl seri-in-all-btn";
    b.disabled = dlAllBusy;
    b.innerHTML = DL_ICON + "<span>" + "Prenesi vse" + "</span>";
    b.addEventListener("click", function () { chooseAll(list.slice(), b); });
    // koš: izbriše vse (po potrditvi)
    var rm = document.createElement("button");
    rm.type = "button";
    rm.className = "seri-in-all-rm";
    rm.setAttribute("aria-label", "Izbriši vse");
    rm.title = "Izbriši vse";
    rm.disabled = dlAllBusy;
    rm.innerHTML = TRASH_ICON;
    rm.addEventListener("click", function () {
      var n = list.length, m = n % 100;
      S.confirmDialog({
        title: "Izbrišem vse?",
        text: n + " " + (m === 1 ? "datoteka bo izbrisana" : m === 2 ? "datoteki bosta izbrisani" : (m === 3 || m === 4) ? "datoteke bodo izbrisane" : "datotek bo izbrisanih") + ". Tega ni mogoče razveljaviti.",
        okText: "Izbriši vse",
        onOk: function () { removeAll(list.slice()); }
      });
    });
    var acts = document.createElement("div");
    acts.className = "seri-in-all-acts";
    acts.appendChild(vb);
    if (canAll) {
      acts.appendChild(rm);
      acts.appendChild(b);
    }
    bar.appendChild(txt);
    bar.appendChild(acts);
    return bar;
  }

  // Ena za drugo z razmikom — brskalnik sicer naenkrat sproži samo prvi prenos
  // (Chrome lahko enkrat vpraša, ali dovoliš več prenosov s te strani).
  function downloadAll(list, btn) {
    if (dlAllBusy) return;
    dlAllBusy = true;
    btn.disabled = true;
    var i = 0, failed = 0;
    (function next() {
      if (i >= list.length) {
        dlAllBusy = false;
        render();
        if (failed) alertFail();
        return;
      }
      var t = list[i++];
      S.fileUrl(sb(), S.BUCKET, t, 600, true).then(function (url) {
        if (!url) { failed++; setTimeout(next, 50); return; }
        var a = document.createElement("a");
        a.href = url;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
        if (!t.downloaded_at) {
          t.downloaded_at = new Date().toISOString();
          sb().from("seri_transfers").update({ downloaded_at: t.downloaded_at }).eq("id", t.id).then(function () {});
        }
        setTimeout(next, 700);
      }, function () { failed++; setTimeout(next, 50); });
    })();
  }

  /* ---------- Predogled slike (SERI.lightbox) ---------- */
  function isImage(t) { return S.isImage(t.name, t.mime); }
  function isVideo(t) { return S.isVideo(t.name, t.mime); }

  function preview(t, btn) {
    btn.disabled = true;
    // brez {download}: brskalnik sliko prikaže; predogled ne šteje kot prenos
    // video: daljša veljavnost, da ogled (in previjanje) ne obstane sredi videa
    S.fileUrl(sb(), S.BUCKET, t, isVideo(t) ? 3600 : 600, false).then(function (url) {
      btn.disabled = false;
      if (!url) { alertFail(); return; }
      S.lightbox({
        url: url,
        name: t.name,
        mime: t.mime,
        onDownload: function (b) { download(t, b); }
      });
    });
  }

  function alertFail() {
    var t = document.querySelector(".toast");
    if (!t) {
      t = document.createElement("div");
      t.className = "toast";
      document.body.appendChild(t);
    }
    t.textContent = "Datoteke ni bilo mogoče prenesti (morda je potekla).";
    t.classList.add("is-visible");
    setTimeout(function () { t.classList.remove("is-visible"); }, 3200);
  }

  // vse naenkrat: kartice odidejo, nato datoteke in vrstice (kot remove)
  function removeAll(list) {
    var ids = list.map(function (t) { return t.id; });
    box.querySelectorAll(".seri-in").forEach(function (el) { el.classList.add("is-leaving"); });
    setTimeout(function () {
      items = items.filter(function (x) { return ids.indexOf(x.id) === -1; });
      render();
    }, 260);
    S.removeFiles(sb(), S.BUCKET, list)
      .then(function () { return sb().from("seri_transfers").delete().in("id", ids); })
      .catch(function () {});
  }

  function remove(t, el) {
    el.classList.add("is-leaving");
    setTimeout(function () {
      items = items.filter(function (x) { return x.id !== t.id; });
      render();
    }, 260);
    // najprej datoteka (pravico daje vrstica), nato vrstica
    S.removeFiles(sb(), S.BUCKET, [t])
      .then(function () { return sb().from("seri_transfers").delete().eq("id", t.id); })
      .catch(function () {});
  }

  // Ikona se sestavi iz delcev (zrcalno pošiljateljevemu razpadu). Če je plošča
  // v ozadju, počakaj, da jo odpreš — sicer bi animacija „pretekla“ neopažena.
  function arrive(t) {
    if (document.hidden) {
      var wait = function () {
        if (document.hidden) return;
        document.removeEventListener("visibilitychange", wait);
        arrive(t);
      };
      document.addEventListener("visibilitychange", wait);
      return;
    }
    var sel = function (q) { return box.querySelector('.seri-in[data-id="' + t.id + '"] ' + q); };
    S.transfer({
      icon: S.makeIcon(t.name, t.mime),
      mode: "in",
      rect: function () { var el = sel(".seri-in-icon"); return el ? el.getBoundingClientRect() : null; },
      point: function () { return { x: innerWidth / 2, y: -40 }; },
      onProgress: function (k) {
        t._pct = k * 100;
        var bar = sel(".seri-in-bar");
        if (bar) {
          bar.firstChild.style.width = t._pct + "%";
          bar.lastChild.textContent = Math.round(t._pct) + " %";
        }
      },
      onDone: function () {
        if (!t._arrive) return;
        t._arrive = false;
        t._landed = true;
        t._landedAt = Date.now();
        render();
      }
    });
  }

  /* ---------- Spust datotek v okvir (računalnik): naloži jih sebi ---------- */
  var dropDepth = 0;
  function hasFiles(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") !== -1; }
  function dropOn(on) { box.classList.toggle("is-drop", on); }
  box.addEventListener("dragenter", function (e) {
    if (!hasFiles(e) || !uid) return;
    e.preventDefault();
    dropDepth++;
    dropOn(true);
  });
  box.addEventListener("dragover", function (e) {
    if (!hasFiles(e) || !uid) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });
  box.addEventListener("dragleave", function () {
    dropDepth = Math.max(0, dropDepth - 1);
    if (!dropDepth) dropOn(false);
  });
  box.addEventListener("drop", function (e) {
    if (!hasFiles(e) || !uid) return;
    e.preventDefault();
    dropDepth = 0;
    dropOn(false);
    var files = Array.prototype.slice.call(e.dataTransfer.files || []);
    if (!files.length) return;
    if (collapsed()) { try { localStorage.setItem(COLLAPSE_KEY, "0"); } catch (x) {} }
    var big = files.filter(function (f) { return f.size > S.MAX_BYTES; });
    files = files.filter(function (f) { return f.size <= S.MAX_BYTES && f.size > 0; });
    if (big.length) toast(big.length === 1 ? big[0].name + " je prevelika (največ " + S.MAX_LABEL + ")." : big.length + " datotek je prevelikih (največ " + S.MAX_LABEL + ").");
    files.forEach(selfUpload);
    render();
  });
  // če spust konča drugje (Esc, izven okna)
  window.addEventListener("dragend", function () { dropDepth = 0; dropOn(false); });
  window.addEventListener("drop", function () { dropDepth = 0; dropOn(false); });

  function selfUpload(file) {
    var path = uid + "/" + S.uuid();
    var now = Date.now();
    var t = {
      id: "local-" + S.uuid(), sender_id: uid, recipient_id: uid, path: path,
      name: file.name || "datoteka", size: file.size, mime: file.type || null, r2: true,
      created_at: new Date(now).toISOString(), expires_at: new Date(now + 24 * 3600 * 1000).toISOString(),
      downloaded_at: null, _local: true, _arrive: true, _pct: 0, _new: true
    };
    var up = S.upload(sb(), S.BUCKET, path, file, function (p) {
      t._pct = p;
      var bar = box.querySelector('.seri-in[data-id="' + t.id + '"] .seri-in-bar');
      if (bar) {
        bar.firstChild.style.width = p + "%";
        bar.lastChild.textContent = Math.round(p) + " %";
      }
    });
    var cancelled = false;
    t._cancel = function () { cancelled = true; up.abort(); drop(); };
    function drop() { items = items.filter(function (x) { return x !== t; }); render(); }
    items.unshift(t);
    up.promise.then(function () {
      if (cancelled) throw new Error("abort");
      return sb().from("seri_transfers")
        .insert({ recipient_id: uid, path: path, name: t.name, size: t.size, mime: t.mime, r2: true })
        .select("id, sender_id, recipient_id, path, name, size, mime, r2, created_at, downloaded_at, expires_at")
        .single();
    }).then(function (res) {
      if (res.error || !res.data) {
        S.removeFiles(sb(), S.BUCKET, [{ path: path, r2: true }]).catch(function () {});
        throw new Error("row");
      }
      var row = res.data;
      row._landed = true;
      row._landedAt = Date.now();
      // realtime je morda vrstico že dodal → zamenjaj začasno kartico ali jo odstrani
      var dup = items.some(function (x) { return x.id === row.id; });
      items = dup ? items.filter(function (x) { return x !== t; }) : items.map(function (x) { return x === t ? row : x; });
      render();
    }).catch(function (err) {
      if (cancelled || (err && err.message === "abort")) return;
      drop();
      toast(t.name + ": nalaganje ni uspelo.");
    });
  }

  function toast(msg) {
    var el = document.querySelector(".toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("is-visible");
    setTimeout(function () { el.classList.remove("is-visible"); }, 3500);
  }

  function loadNames() {
    return sb().rpc("seri_users").then(function (res) {
      (res.data || []).forEach(function (u) { names[u.id] = u.name; });
    });
  }

  function load() {
    return sb().from("seri_transfers")
      .select("*") // * → deluje tudi pred 014 (stolpca guest, guest_name)
      .eq("recipient_id", uid)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .then(function (res) {
        height.release();
        if (res.error) return; // tabela še ne obstaja → tiho
        loaded = true;
        items = res.data || [];
        render();
      });
  }

  function subscribe() {
    channel = sb().channel("seri-inbox-" + uid)
      .on("postgres_changes",
        { event: "INSERT", schema: "public", table: "seri_transfers", filter: "recipient_id=eq." + uid },
        function (payload) {
          var t = payload.new;
          if (!t || items.some(function (x) { return x.id === t.id || (x._local && x.path === t.path); })) return;
          t._new = true;
          t._arrive = true;
          t._pct = 0;
          var show = function () { items.unshift(t); render(); arrive(t); };
          if (t.sender_id !== uid && !names[t.sender_id]) loadNames().then(show, show);
          else show();
        })
      .on("postgres_changes",
        { event: "DELETE", schema: "public", table: "seri_transfers" },
        function (payload) {
          var id = payload.old && payload.old.id;
          if (!id) return;
          var before = items.length;
          items = items.filter(function (x) { return x.id !== id; });
          if (items.length !== before) render();
        })
      .subscribe();
  }

  function stop() {
    if (channel && sb()) sb().removeChannel(channel);
    channel = null;
    clearInterval(tick);
    tick = null;
    uid = null;
    items = [];
    loaded = false;
    height.release();
    render();
  }

  function startFor(session) {
    if (!session || !session.user || !window.sb) return;
    if (uid === session.user.id) return;
    if (uid) stop();
    uid = session.user.id;
    height.hold();
    render(); // okvir takoj, datoteke, ko prispejo
    loadNames().then(load, load).then(function () {
      if (uid) subscribe();
    });
    S.cleanup(sb(), uid);
    // osveži „še N h“ in odstrani potekle
    tick = setInterval(function () { if (items.length) render(); }, 60000);
  }

  document.addEventListener("ptomsetu:signed-in", function (e) { startFor(e.detail && e.detail.session); });
  document.addEventListener("ptomsetu:signed-out", stop);
  if (window.PTOMSETU_SESSION) startFor(window.PTOMSETU_SESSION);
})();
