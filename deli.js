/* Deljena povezava (deli.html?t=<žeton>): javna stran brez prijave.
   Seznam datotek in podpisane URL-je da Edge Function R2 (dejanje share_get).
   Videz kartic je enak kot pri prejetih datotekah v Šeriju (inbox.js, .seri-in*). */
(function () {
  "use strict";

  var S = window.SERI;
  var $ = function (id) { return document.getElementById(id); };
  var stateEl = $("deliState"), listEl = $("deliList"), headEl = $("deliHead");
  var token = (new URLSearchParams(location.search).get("t") || "").trim().toLowerCase();
  var data = null, loadedAt = 0, dlAllBusy = false;
  var FRESH_MS = 50 * 60 * 1000; // podpisani URL-ji veljajo do 1 h → po 50 min jih osveži

  var DL_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>';

  function fail(title, text) {
    headEl.hidden = true;
    listEl.hidden = true;
    stateEl.hidden = false;
    stateEl.innerHTML = "";
    var b = document.createElement("strong");
    b.textContent = title;
    stateEl.appendChild(b);
    stateEl.appendChild(document.createTextNode(text || ""));
  }

  function fetchShare() {
    return fetch(window.SUPABASE_URL + "/functions/v1/R2", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: window.SUPABASE_ANON_KEY },
      body: JSON.stringify({ action: "share_get", token: token })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) { var e = new Error(j.error || "Povezave ni bilo mogoče odpreti."); e.status = res.status; throw e; }
        data = j;
        loadedAt = Date.now();
        return j;
      });
    });
  }

  // sveži podatki (URL-ji) pred predogledom/prenosom, če je stran odprta dolgo
  function fresh() {
    return Date.now() - loadedAt < FRESH_MS ? Promise.resolve(data) : fetchShare();
  }

  function plural(n) {
    var m = n % 100;
    return m === 1 ? "datoteko" : m === 2 ? "datoteki" : (m === 3 || m === 4) ? "datoteke" : "datotek";
  }

  function pluralNom(n) {
    var m = n % 100;
    return m === 1 ? "datoteka" : m === 2 ? "datoteki" : (m === 3 || m === 4) ? "datoteke" : "datotek";
  }

  function timeLeft() {
    var ms = Date.parse(data.expires_at) - Date.now();
    if (ms <= 0) return "Povezava je potekla";
    var h = Math.floor(ms / 3600000);
    return "Na voljo še " + (h >= 1 ? h + " h" : Math.max(1, Math.ceil(ms / 60000)) + " min");
  }

  function go(url) {
    var a = document.createElement("a");
    a.href = url;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function download(i, btn) {
    if (btn) btn.disabled = true;
    fresh().then(function (d) { go(d.files[i].dl); }, function (e) { fail("Povezava ni več veljavna", e.message); })
      .then(function () { if (btn) btn.disabled = false; });
  }

  // ena za drugo z razmikom (brskalnik sicer sproži samo prvi prenos)
  function downloadAll(btn) {
    if (dlAllBusy) return;
    dlAllBusy = true;
    btn.disabled = true;
    fresh().then(function (d) {
      var i = 0;
      (function next() {
        if (i >= d.files.length) {
          dlAllBusy = false;
          btn.disabled = false;
          btn.lastChild.textContent = "Prenesi vse";
          return;
        }
        btn.lastChild.textContent = "Prenašam " + (i + 1) + "/" + d.files.length + " …";
        go(d.files[i++].dl);
        setTimeout(next, 700);
      })();
    }, function (e) { dlAllBusy = false; fail("Povezava ni več veljavna", e.message); });
  }

  function chooseAll(btn, total) {
    if (dlAllBusy) return;
    S.downloadChoice({
      count: data.files.length,
      total: total,
      onEach: function () { downloadAll(btn); },
      onZip: function () { bundle(btn, "zip"); },
      onFolder: function () { bundle(btn, "folder"); }
    });
  }

  function bundle(btn, mode) {
    dlAllBusy = true;
    btn.disabled = true;
    btn.lastChild.textContent = "Pripravljam …";
    var verb = mode === "zip" ? "Pakiram " : "Shranjujem ";
    function progress(i, n) { btn.lastChild.textContent = verb + i + "/" + n + " …"; }
    function end() { dlAllBusy = false; btn.disabled = false; btn.lastChild.textContent = "Prenesi vse"; }
    fresh().then(function (d) {
      var files = d.files.map(function (f) { return { name: f.name, url: f.url }; });
      if (mode === "zip") return S.zipFiles(files, progress).then(function (blob) { S.saveBlob(blob, S.zipName()); });
      return S.saveToFolder(files, progress);
    }).then(end, function () {
      end();
      btn.lastChild.textContent = "Ni uspelo — poskusi znova";
      setTimeout(function () { if (!dlAllBusy) btn.lastChild.textContent = "Prenesi vse"; }, 3000);
    });
  }

  function preview(i, btn) {
    btn.disabled = true;
    fresh().then(function (d) {
      btn.disabled = false;
      var f = d.files[i];
      S.lightbox({ url: f.url, name: f.name, mime: f.mime, onDownload: function (b) { download(i, b); } });
    }, function (e) { fail("Povezava ni več veljavna", e.message); });
  }

  // predogled v ikoni: barvni rob ostane, znotraj sličica slike ali prvi okvir videa
  function thumb(icon, f) {
    var vid = S.isVideo(f.name, f.mime);
    if (!vid && !S.isImage(f.name, f.mime)) return;
    var m = document.createElement(vid ? "video" : "img");
    function bad() { icon.classList.remove("has-thumb"); if (m.parentNode) m.remove(); }
    if (vid) {
      m.muted = true;
      m.playsInline = true;
      m.setAttribute("playsinline", "");
      m.preload = "metadata";
      m.addEventListener("error", bad);
      S.videoThumb(m);
      m.src = f.url + "#t=0.1";
    } else {
      m.alt = "";
      m.decoding = "async";
      m.onerror = bad;
      m.src = f.url;
    }
    icon.classList.add("has-thumb");
    icon.appendChild(m);
  }

  function card(f, i) {
    var el = document.createElement("article");
    el.className = "seri-in";
    var c = S.kindColors(f.name, f.mime);
    el.style.setProperty("--doc-a", c[0]);
    el.style.setProperty("--doc-b", c[1]);

    // slika/video: klik na ikono (sličico) odpre predogled
    var canPreview = S.isImage(f.name, f.mime) || S.isVideo(f.name, f.mime);
    var icon = document.createElement(canPreview ? "button" : "span");
    icon.className = "seri-in-icon" + (canPreview ? " is-preview" : "");
    icon.textContent = (S.ext(f.name) || "file").slice(0, 4).toUpperCase();
    if (canPreview) {
      icon.type = "button";
      icon.setAttribute("aria-label", (S.isVideo(f.name, f.mime) ? "Predvajaj video " : "Predogled slike ") + f.name);
      icon.title = "Predogled";
      icon.addEventListener("click", function () { preview(i, icon); });
    }
    thumb(icon, f);

    var body = document.createElement("div");
    body.className = "seri-in-body";
    var name = document.createElement("span");
    name.className = "seri-in-name";
    name.textContent = f.name;
    name.title = f.name;
    var meta = document.createElement("span");
    meta.className = "seri-in-meta";
    meta.textContent = S.formatSize(Number(f.size) || 0);
    body.appendChild(name);
    body.appendChild(meta);

    el.appendChild(icon);
    el.appendChild(body);
    var dl = document.createElement("button");
    dl.type = "button";
    dl.className = "seri-in-dl";
    dl.innerHTML = DL_ICON + "<span>Prenesi</span>";
    dl.addEventListener("click", function () { download(i, dl); });
    el.appendChild(dl);
    return el;
  }

  function render() {
    var files = data.files;
    var n = files.length;
    var first = (data.sender || "Nekdo").split(/\s+/)[0];
    $("deliTitle").textContent = first + " ti pošilja " + (n === 1 ? "datoteko" : n + " " + plural(n));
    var total = files.reduce(function (a, f) { return a + (Number(f.size) || 0); }, 0);
    $("deliSub").textContent = S.formatSize(total) + " · " + timeLeft();
    document.title = (n === 1 ? files[0].name : n + " " + pluralNom(n)) + " · Bitneverse";
    headEl.hidden = false;
    stateEl.hidden = true;
    listEl.hidden = false;
    listEl.innerHTML = "";
    if (n >= 2) {
      var bar = document.createElement("div");
      bar.className = "seri-in-all";
      var txt = document.createElement("span");
      txt.className = "seri-in-all-txt";
      txt.textContent = n + " " + pluralNom(n);
      var b = document.createElement("button");
      b.type = "button";
      b.className = "seri-in-dl seri-in-all-btn";
      b.innerHTML = DL_ICON + "<span>Prenesi vse</span>";
      b.addEventListener("click", function () { chooseAll(b, total); });
      bar.appendChild(txt);
      bar.appendChild(b);
      listEl.appendChild(bar);
    }
    files.forEach(function (f, i) { listEl.appendChild(card(f, i)); });
  }

  if (!S || !window.SUPABASE_URL) { fail("Stran ni pravilno naložena.", ""); return; }
  if (!/^[0-9a-f]{32}$/.test(token)) { fail("Povezava ni popolna", "Preveri, ali si kopiral celotno povezavo."); return; }

  fetchShare().then(render, function (e) {
    if (e.status === 404) fail("Povezava ne obstaja ali je potekla", "Datoteke so na voljo 24 ur od pošiljanja.");
    else fail("Povezave ni bilo mogoče odpreti", e.message);
  });
  // napis „še X h“ sproti
  setInterval(function () { if (data && !headEl.hidden) $("deliSub").textContent = $("deliSub").textContent.replace(/[^·]*$/, " " + timeLeft()); }, 60000);
})();
