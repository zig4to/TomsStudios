/* Povezava za prejem (posli.html?t=<žeton>): javna stran brez prijave.
   Gost izbere datoteke → takoj se nalagajo v R2 (podpisani PUT prek Edge Function R2,
   dejanje req_upload) → „Pošlji“ (req_send) jih pošlje lastniku povezave in izbranim
   dodatnim prejemnikom (seznam določi lastnik). Prejemniki jih vidijo v Šeriju na plošči. */
(function () {
  "use strict";

  var S = window.SERI;
  var $ = function (id) { return document.getElementById(id); };
  var stateEl = $("posliState"), headEl = $("posliHead"), appEl = $("posliApp");
  var listEl = $("posliList"), sendBtn = $("posliSend"), input = $("posliInput"), dropEl = $("posliDrop");
  var nameEl = $("posliName"), doneEl = $("posliDone");
  var token = (new URLSearchParams(location.search).get("t") || "").trim().toLowerCase();

  var info = null;        // { expires_at, people: [{ id, name, owner }] }
  var picked = {};        // id → true (izbrani prejemniki)
  var items = [];         // { file, path, pct, done, failed, xhr, el }
  var sending = false;
  var MAX_FILES = 50;     // v enem pošiljanju (REQ_MAX_SEND v Edge Function)
  var PARALLEL = 3;
  var NAME_KEY = "seri-guest-name";

  var X_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  var CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
  var SEND_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7Z"/></svg>';

  function api(payload) {
    payload.token = token;
    return fetch(window.SUPABASE_URL + "/functions/v1/R2", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: window.SUPABASE_ANON_KEY },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) { var e = new Error(j.error || "Strežnik ni dosegljiv."); e.status = res.status; throw e; }
        return j;
      });
    }, function () { throw new Error("Ni povezave s strežnikom."); });
  }

  function fail(title, text) {
    headEl.hidden = true;
    appEl.hidden = true;
    doneEl.hidden = true;
    stateEl.hidden = false;
    stateEl.innerHTML = "";
    var b = document.createElement("strong");
    b.textContent = title;
    stateEl.appendChild(b);
    stateEl.appendChild(document.createTextNode(text || ""));
  }

  function toast(msg) {
    var t = document.querySelector(".toast");
    if (!t) {
      t = document.createElement("div");
      t.className = "toast";
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add("is-visible");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove("is-visible"); }, 3500);
  }

  function pluralAcc(n) {
    var m = n % 100;
    return m === 1 ? "datoteko" : m === 2 ? "datoteki" : (m === 3 || m === 4) ? "datoteke" : "datotek";
  }

  function first(name) { return (name || "Nekdo").split(/\s+/)[0]; }

  function owner() {
    for (var i = 0; i < info.people.length; i++) if (info.people[i].owner) return info.people[i];
    return info.people[0];
  }

  function timeLeft() {
    var ms = Date.parse(info.expires_at) - Date.now();
    if (ms <= 0) return "povezava je potekla";
    var d = Math.floor(ms / 86400000), h = Math.floor(ms / 3600000);
    return "povezava velja še " + (d >= 1 ? d + (d === 1 ? " dan" : d === 2 ? " dneva" : " dni") : h >= 1 ? h + " h" : Math.max(1, Math.ceil(ms / 60000)) + " min");
  }

  /* ---------- Prejemniki ---------- */

  var findEl = $("posliFind");
  findEl.addEventListener("input", filterPeople);
  function norm(s) { return (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }
  // izbrani so vedno vidni, ostali samo ob zadetku iskanja (ko je ljudi veliko)
  function filterPeople() {
    var q = norm(findEl.value.trim());
    var many = info.people.length > 8;
    var btns = $("posliPeople").children;
    for (var i = 0; i < btns.length; i++) {
      var p = info.people[i];
      var hit = q && q.split(/\s+/).every(function (w) { return norm(p.name).indexOf(w) !== -1; });
      btns[i].hidden = many && !picked[p.id] && !hit;
    }
  }

  function renderPeople() {
    var wrap = $("posliPeople");
    wrap.innerHTML = "";
    findEl.hidden = info.people.length <= 8;
    // samo lastnik → izbire ni (naslov že pove, komu)
    $("posliPeopleWrap").hidden = info.people.length < 2;
    info.people.forEach(function (p) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "posli-person";
      var c = S.personColors(p.id);
      b.style.setProperty("--pa", c[0]);
      b.style.setProperty("--pb", c[1]);
      b.setAttribute("aria-pressed", picked[p.id] ? "true" : "false");
      var av = document.createElement("span");
      av.className = "posli-av";
      av.textContent = S.initials(p.name);
      var tick = document.createElement("span");
      tick.className = "posli-tick";
      tick.innerHTML = CHECK;
      av.appendChild(tick);
      var nm = document.createElement("span");
      nm.textContent = p.name;
      b.appendChild(av);
      b.appendChild(nm);
      if (p.owner) {
        b.disabled = true; // lastnik povezave prejme vedno
        b.title = p.name + " prejme vedno";
      } else {
        b.title = "Pošlji tudi osebi " + p.name;
        b.addEventListener("click", function () {
          if (sending) return;
          picked[p.id] = !picked[p.id];
          b.setAttribute("aria-pressed", picked[p.id] ? "true" : "false");
          syncSend();
        });
      }
      wrap.appendChild(b);
    });
    filterPeople();
  }

  function chosen() {
    return info.people.filter(function (p) { return p.owner || picked[p.id]; });
  }

  /* ---------- Datoteke ---------- */

  dropEl.addEventListener("click", function () { if (!sending) input.click(); });
  input.addEventListener("change", function () {
    if (input.files && input.files.length) add(Array.prototype.slice.call(input.files));
    input.value = "";
  });

  var depth = 0;
  window.addEventListener("dragenter", function (e) {
    if (!e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") === -1) return;
    e.preventDefault();
    depth++;
    dropEl.classList.add("is-over");
  });
  window.addEventListener("dragover", function (e) { e.preventDefault(); });
  window.addEventListener("dragleave", function () {
    depth = Math.max(0, depth - 1);
    if (!depth) dropEl.classList.remove("is-over");
  });
  window.addEventListener("drop", function (e) {
    e.preventDefault();
    depth = 0;
    dropEl.classList.remove("is-over");
    var fl = e.dataTransfer && e.dataTransfer.files;
    if (fl && fl.length && !appEl.hidden && !sending) add(Array.prototype.slice.call(fl));
  });

  function add(files) {
    var big = files.filter(function (f) { return f.size > S.MAX_BYTES; });
    var ok = files.filter(function (f) { return f.size <= S.MAX_BYTES; });
    if (big.length) {
      toast(big.length === 1
        ? big[0].name + " je prevelika (" + S.formatSize(big[0].size) + "). Največ " + S.MAX_LABEL + "."
        : big.length + " datotek je prevelikih (največ " + S.MAX_LABEL + " na datoteko).");
    }
    var room = MAX_FILES - items.length;
    if (ok.length > room) {
      toast("Naenkrat največ " + MAX_FILES + " datotek.");
      ok = ok.slice(0, Math.max(0, room));
    }
    ok.forEach(function (file) {
      var it = { file: file, path: null, pct: 0, done: false, failed: false, queued: true };
      it.el = card(it);
      listEl.appendChild(it.el);
      items.push(it);
    });
    pump();
    syncSend();
  }

  // največ PARALLEL nalaganj hkrati
  function pump() {
    var running = items.filter(function (it) { return it.running; }).length;
    items.forEach(function (it) {
      if (running >= PARALLEL || !it.queued) return;
      it.queued = false;
      it.running = true;
      running++;
      upload(it);
    });
  }

  function upload(it) {
    api({ action: "req_upload", size: it.file.size }).then(function (d) {
      if (it.removed) { api({ action: "req_remove", paths: [d.path] }).catch(function () {}); throw new Error("abort"); }
      it.path = d.path;
      return new Promise(function (resolve, reject) {
        var xhr = new XMLHttpRequest();
        it.xhr = xhr;
        xhr.open("PUT", d.url);
        xhr.setRequestHeader("Content-Type", it.file.type || "application/octet-stream");
        xhr.upload.onprogress = function (e) {
          if (e.lengthComputable) progress(it, Math.min(99, e.loaded / e.total * 100));
        };
        xhr.onload = function () {
          if (xhr.status >= 200 && xhr.status < 300) resolve();
          else reject(new Error("Nalaganje ni uspelo (" + xhr.status + ")."));
        };
        xhr.onerror = function () { reject(new Error("Nalaganje ni uspelo. Preveri povezavo.")); };
        xhr.onabort = function () { reject(new Error("abort")); };
        xhr.send(it.file);
      });
    }).then(function () {
      it.running = false;
      it.done = true;
      it.xhr = null;
      progress(it, 100);
      markDone(it);
      pump();
      syncSend();
    }, function (err) {
      it.running = false;
      it.xhr = null;
      pump();
      if (it.removed || (err && err.message === "abort")) return;
      if (it.path) api({ action: "req_remove", paths: [it.path] }).catch(function () {});
      toast(it.file.name + ": " + ((err && err.message) || "nalaganje ni uspelo."));
      removeItem(it);
    });
  }

  function progress(it, pct) {
    it.pct = pct;
    var bar = it.el.querySelector(".seri-in-bar");
    if (!bar) return;
    bar.firstChild.style.width = pct + "%";
    bar.lastChild.textContent = Math.round(pct) + " %";
  }

  function markDone(it) {
    var bar = it.el.querySelector(".seri-in-bar");
    if (bar) bar.remove();
    var meta = document.createElement("span");
    meta.className = "seri-in-meta";
    meta.textContent = S.formatSize(it.file.size) + " · naloženo";
    it.el.querySelector(".seri-in-body").appendChild(meta);
  }

  function removeItem(it) {
    if (sending) return;
    it.removed = true;
    if (it.xhr) { try { it.xhr.abort(); } catch (e) {} }
    if (it.path) api({ action: "req_remove", paths: [it.path] }).catch(function () {});
    items = items.filter(function (x) { return x !== it; });
    if (it.el.parentNode) it.el.remove();
    pump();
    syncSend();
  }

  function card(it) {
    var f = it.file;
    var el = document.createElement("article");
    el.className = "seri-in";
    var c = S.kindColors(f.name, f.type);
    el.style.setProperty("--doc-a", c[0]);
    el.style.setProperty("--doc-b", c[1]);

    var icon = document.createElement("span");
    icon.className = "seri-in-icon";
    icon.textContent = (S.ext(f.name) || "file").slice(0, 4).toUpperCase();
    // sličica slike (lokalno, brez nalaganja)
    if (S.isImage(f.name, f.type) && f.size < 30e6 && window.URL && URL.createObjectURL) {
      var img = document.createElement("img");
      img.alt = "";
      img.decoding = "async";
      var u = URL.createObjectURL(f);
      img.onload = function () { URL.revokeObjectURL(u); };
      img.onerror = function () { URL.revokeObjectURL(u); icon.classList.remove("has-thumb"); img.remove(); };
      img.src = u;
      icon.classList.add("has-thumb");
      icon.appendChild(img);
    }

    var body = document.createElement("div");
    body.className = "seri-in-body";
    var name = document.createElement("span");
    name.className = "seri-in-name";
    name.textContent = f.name || "datoteka";
    name.title = f.name || "";
    var bar = document.createElement("div");
    bar.className = "seri-in-bar";
    bar.innerHTML = "<span></span><em>0 %</em>";
    body.appendChild(name);
    body.appendChild(bar);

    var x = document.createElement("button");
    x.type = "button";
    x.className = "seri-in-x";
    x.setAttribute("aria-label", "Odstrani " + (f.name || "datoteko"));
    x.innerHTML = X_ICON;
    x.addEventListener("click", function () { removeItem(it); });

    el.appendChild(icon);
    el.appendChild(body);
    el.appendChild(x);
    return el;
  }

  /* ---------- Pošiljanje ---------- */

  function syncSend() {
    var n = items.length;
    sendBtn.hidden = !n;
    if (!n) return;
    var waiting = items.filter(function (it) { return !it.done; }).length;
    var to = chosen();
    var who = to.length === 1 ? first(to[0].name) : to.length + (to.length === 2 ? " osebama" : " osebam");
    sendBtn.disabled = sending || waiting > 0;
    sendBtn.innerHTML = SEND_ICON;
    var label = document.createElement("span");
    label.textContent = sending ? "Pošiljam …"
      : waiting ? "Nalagam … (" + (n - waiting) + "/" + n + ")"
      : "Pošlji " + (n === 1 ? "" : n + " " + pluralAcc(n) + " ") + "→ " + who;
    sendBtn.appendChild(label);
  }

  sendBtn.addEventListener("click", function () {
    if (sending || !items.length || items.some(function (it) { return !it.done; })) return;
    sending = true;
    syncSend();
    var guest = nameEl.value.replace(/\s+/g, " ").trim();
    try { localStorage.setItem(NAME_KEY, guest); } catch (e) {}
    var to = chosen();
    api({
      action: "req_send",
      guest_name: guest || null,
      to: to.map(function (p) { return p.id; }),
      items: items.map(function (it) { return { path: it.path, name: it.file.name || "datoteka", mime: it.file.type || null }; })
    }).then(function (d) {
      var n = d.sent || items.length;
      items = [];
      listEl.innerHTML = "";
      sending = false;
      syncSend();
      appEl.hidden = true;
      doneEl.hidden = false;
      $("posliDoneTitle").textContent = "Poslano " + n + " " + pluralAcc(n);
      var obj = n === 1 ? "jo" : "jih";
      $("posliDoneText").textContent = to.length === 1
        ? first(to[0].name) + " " + obj + " že vidi v Šeriju."
        : "Prejemniki (" + to.map(function (p) { return first(p.name); }).join(", ") + ") " + obj + " že vidijo v Šeriju.";
    }, function (err) {
      sending = false;
      syncSend();
      if (err.status === 404) { fail("Povezava je potekla", "Prosi pošiljatelja za novo povezavo."); return; }
      toast(err.message || "Pošiljanje ni uspelo.");
    });
  });

  $("posliAgain").addEventListener("click", function () {
    doneEl.hidden = true;
    appEl.hidden = false;
  });

  // med nalaganjem brskalnik vpraša, ali res zapustiš stran
  window.addEventListener("beforeunload", function (e) {
    if (items.some(function (it) { return !it.done; }) || (items.length && !sending)) { e.preventDefault(); e.returnValue = ""; }
  });
  // naložene, a neposlane datoteke ob odhodu pobriši (sicer jih pobriše R2 po 2 dneh)
  window.addEventListener("pagehide", function (e) {
    if (e.persisted) return; // stran ostane v predpomnilniku (nazaj) → datoteke še rabimo
    var paths = items.filter(function (it) { return it.done && it.path; }).map(function (it) { return it.path; });
    if (!paths.length || sending) return;
    try {
      fetch(window.SUPABASE_URL + "/functions/v1/R2", {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json", apikey: window.SUPABASE_ANON_KEY },
        body: JSON.stringify({ action: "req_remove", token: token, paths: paths })
      });
    } catch (e) {}
  });

  /* ---------- Zagon ---------- */

  if (!S || !window.SUPABASE_URL) { fail("Stran ni pravilno naložena.", ""); return; }
  if (!/^[0-9a-f]{32}$/.test(token)) { fail("Povezava ni popolna", "Preveri, ali si kopiral celotno povezavo."); return; }

  try { nameEl.value = localStorage.getItem(NAME_KEY) || ""; } catch (e) {}

  api({ action: "req_get" }).then(function (d) {
    info = d;
    if (!info.people || !info.people.length) throw Object.assign(new Error(""), { status: 404 });
    info.people.forEach(function (p) { if (p.owner || p.pre !== false) picked[p.id] = true; });
    var o = owner();
    $("posliTitle").textContent = "Pošlji datoteke osebi " + first(o.name);
    $("posliSub").textContent = "Brez računa · " + timeLeft();
    document.title = "Pošlji datoteke · " + first(o.name);
    renderPeople();
    headEl.hidden = false;
    stateEl.hidden = true;
    appEl.hidden = false;
  }).catch(function (e) {
    if (e.status === 404) fail("Povezava ne obstaja ali je potekla", "Prosi pošiljatelja za novo povezavo.");
    else fail("Povezave ni bilo mogoče odpreti", e.message);
  });
})();
