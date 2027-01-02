/* Šeri — skupni pripomočki za stran Šeri (seri.js) in prejem na plošči (inbox.js). */
(function () {
  "use strict";

  var MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB (Edge Function r2 + check v 011_r2_files.sql)
  var MAX_LABEL = "2 GB";
  var BUCKET = "seri";

  // Barva ikone po vrsti datoteke: [začetna, končna] barva preliva.
  var KINDS = [
    { test: /^image\//, exts: /^(jpe?g|png|gif|webp|heic|heif|avif|svg|bmp|tiff?|raw|dng|cr2|nef)$/, colors: ["#f472b6", "#a855f7"] },
    { test: /^video\//, exts: /^(mp4|mov|m4v|avi|mkv|webm|3gp)$/, colors: ["#fb7185", "#f97316"] },
    { test: /^audio\//, exts: /^(mp3|m4a|wav|flac|aac|ogg|opus)$/, colors: ["#facc15", "#f97316"] },
    { test: /pdf$/, exts: /^pdf$/, colors: ["#f87171", "#dc2626"] },
    { test: /zip|rar|7z|tar|gzip/, exts: /^(zip|rar|7z|tar|gz|tgz)$/, colors: ["#a3a3a3", "#525252"] },
    { test: /sheet|excel|csv/, exts: /^(xlsx?|csv|ods|numbers)$/, colors: ["#4ade80", "#15803d"] },
    { test: /word|document|text/, exts: /^(docx?|odt|rtf|txt|md|pages)$/, colors: ["#60a5fa", "#1d4ed8"] },
    { test: /presentation|powerpoint/, exts: /^(pptx?|odp|key)$/, colors: ["#fb923c", "#c2410c"] }
  ];
  var DEFAULT_COLORS = ["#22d3ee", "#6366f1"];

  function ext(name) {
    var m = /\.([^.\/\\]{1,10})$/.exec(name || "");
    return m ? m[1].toLowerCase() : "";
  }

  function kindColors(name, mime) {
    var e = ext(name);
    mime = (mime || "").toLowerCase();
    for (var i = 0; i < KINDS.length; i++) {
      if ((mime && KINDS[i].test.test(mime)) || (e && KINDS[i].exts.test(e))) return KINDS[i].colors;
    }
    return DEFAULT_COLORS;
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + " B";
    var units = ["kB", "MB", "GB"];
    var v = bytes / 1024;
    var i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return v.toLocaleString("sl-SI", { maximumFractionDigits: v < 10 ? 1 : 0 }) + " " + units[i];
  }

  // Barvni par za avatar uporabnika (stabilen po id-ju).
  var PERSON_COLORS = [
    ["#a855f7", "#6366f1"], ["#ec4899", "#f43f5e"], ["#22d3ee", "#0ea5e9"], ["#f59e0b", "#ef4444"],
    ["#4ade80", "#0d9488"], ["#818cf8", "#c026d3"], ["#fb923c", "#db2777"], ["#2dd4bf", "#4f46e5"]
  ];
  function personColors(id) {
    var h = 0;
    for (var i = 0; i < (id || "").length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
    return PERSON_COLORS[h % PERSON_COLORS.length];
  }

  function initials(name) {
    var parts = (name || "?").trim().split(/\s+/);
    var s = parts[0].charAt(0) + (parts.length > 1 ? parts[parts.length - 1].charAt(0) : "");
    return s.toUpperCase();
  }

  // Leno čiščenje (hramba 24 ur): potekli prenosi, kjer sem pošiljatelj ali
  // prejemnik (najprej datoteke, ker prejemnikovo pravico do brisanja datoteke
  // daje obstoječa vrstica), nato osirotele datoteke v moji mapi, starejše od 24 h.
  // Datoteke v R2 (r2 = true) pobriše R2 samo (lifecycle), tu samo stare iz Storage.
  function cleanup(sb, uid) {
    var nowIso = new Date().toISOString();
    return sb.from("seri_transfers").select("id, path, r2").lt("expires_at", nowIso)
      .then(function (res) {
        var old = (res && res.data) || [];
        if (!old.length) return;
        var legacy = old.filter(function (o) { return !o.r2; }).map(function (o) { return o.path; });
        return (legacy.length ? sb.storage.from(BUCKET).remove(legacy) : Promise.resolve())
          .then(function () {
            return sb.from("seri_transfers").delete().in("id", old.map(function (o) { return o.id; }));
          });
      })
      .then(function () {
        return sb.storage.from(BUCKET).list(uid, { limit: 200 });
      })
      .then(function (res) {
        var cutoff = Date.now() - 24 * 3600 * 1000;
        var stale = ((res && res.data) || [])
          .filter(function (f) { return f.created_at && Date.parse(f.created_at) < cutoff; })
          .map(function (f) { return uid + "/" + f.name; });
        if (stale.length) return sb.storage.from(BUCKET).remove(stale);
      })
      .catch(function () { /* čiščenje ni kritično */ });
  }

  /* ---------- Animacija prenosa: ikona razpade v delce / se sestavi iz njih ----------
     Pošiljatelj: mode "out" — celice po vrsticah od zgoraj odletijo v cilj (avatar).
     Prejemnik:   mode "in"  — celice v istem vrstnem redu priletijo iz vira in sestavijo ikono.
     Oba tečeta enako dolgo, zato je loader na obeh napravah usklajen. */
  var DOC_PATH = "M14 4h66l36 36v96a10 10 0 0 1-10 10H14A10 10 0 0 1 4 136V14A10 10 0 0 1 14 4Z";
  var FOLD_PATH = "M80 4v26a10 10 0 0 0 10 10h26Z";
  var IW = 120, IH = 150, CELL = 5, RES = 3, TRAIL = 0.16;
  var DURATION = 2600;

  function makeIcon(name, mime) {
    var colors = kindColors(name, mime);
    var off = document.createElement("canvas");
    off.width = IW * RES; off.height = IH * RES;
    var o = off.getContext("2d");
    o.scale(RES, RES);
    var g = o.createLinearGradient(0, 0, IW, IH);
    g.addColorStop(0, colors[0]); g.addColorStop(1, colors[1]);
    o.fillStyle = g; o.fill(new Path2D(DOC_PATH));
    o.fillStyle = "rgba(255,255,255,.45)"; o.fill(new Path2D(FOLD_PATH));
    var label = (ext(name) || "file").toUpperCase().slice(0, 5);
    o.fillStyle = "#fff";
    o.font = "800 " + (label.length > 3 ? 18 : 22) + "px Outfit, system-ui, sans-serif";
    o.textAlign = "center";
    o.fillText(label, IW / 2, 112);

    var data = o.getImageData(0, 0, off.width, off.height).data;
    var cells = [];
    for (var y = 0; y < IH; y += CELL) {
      for (var x = 0; x < IW; x += CELL) {
        var px = ((y + CELL / 2) * RES | 0) * off.width + ((x + CELL / 2) * RES | 0);
        if (data[px * 4 + 3] < 20) continue;
        cells.push({ x: x, y: y, t: (y / IH) * 0.8 + Math.random() * 0.2, dx: Math.random() - .5, spin: Math.random() * 2 - 1 });
      }
    }
    return { canvas: off, cells: cells };
  }

  function ease(k) { return k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; }

  // opts: { icon, mode, rect: () => DOMRect|null (kje je ikona), point: () => {x,y} (cilj/vir)
  //         ali points: () => [{x,y}, …] (več ciljev),
  //         onProgress(0..1), onDone(), duration }
  function transfer(opts) {
    var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    var dur = reduce ? 600 : (opts.duration || DURATION);
    var cv = document.createElement("canvas");
    cv.className = "seri-fx";
    cv.setAttribute("aria-hidden", "true");
    cv.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:1200";
    document.body.appendChild(cv);
    var ctx = cv.getContext("2d");
    var cw = 0, ch = 0, dpr = 1, t0 = performance.now(), stopped = false, finished = false;
    var icon = opts.icon, cells = icon.canvas ? icon.cells : [];

    function size() {
      dpr = window.devicePixelRatio || 1;
      if (cw !== innerWidth || ch !== innerHeight) {
        cw = innerWidth; ch = innerHeight;
        cv.width = cw * dpr; cv.height = ch * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function cell(c, ox, oy, s, dx, dy, alpha, rot, scale) {
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      var cx = ox + (c.x + CELL / 2) * s + dx, cy = oy + (c.y + CELL / 2) * s + dy;
      var w = CELL * s * scale;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.translate(cx, cy);
      if (rot) ctx.rotate(rot);
      ctx.drawImage(icon.canvas, c.x * RES, c.y * RES, CELL * RES, CELL * RES, -w / 2, -w / 2, w + .6, w + .6);
    }

    function frame(now) {
      if (stopped) return;
      var r = opts.rect();
      if (!r) { finished = true; stop(); if (opts.onDone) opts.onDone(); return; }
      size();
      ctx.clearRect(0, 0, cw, ch);
      var p = Math.min(1 + TRAIL, ((now - t0) / dur) * (1 + TRAIL));
      // ikona 120×150 umeščena (contain) v pravokotnik
      var s = Math.min(r.width / IW, r.height / IH);
      var ox = r.left + (r.width - IW * s) / 2, oy = r.top + (r.height - IH * s) / 2;
      // en cilj (point) ali več (points: delci se enakomerno razdelijo)
      var pts = opts.points ? opts.points() : [opts.point()];
      var out = opts.mode === "out";

      for (var i = 0; i < cells.length; i++) {
        var c = cells[i];
        var pt = pts[i % pts.length];
        var a = reduce ? (p >= 1 ? 1 : -1) : (p - c.t) / TRAIL; // <0 čaka, 0..1 leti, >1 končano
        var hx = ox + (c.x + CELL / 2) * s, hy = oy + (c.y + CELL / 2) * s;
        if (out) {
          if (a < 0) cell(c, ox, oy, s, 0, 0, 1, 0, 1);
          else if (a < 1) {
            var e = ease(a), arc = Math.sin(a * Math.PI);
            cell(c, ox, oy, s, (pt.x - hx) * e + c.dx * 40 * arc, (pt.y - hy) * e - 24 * arc,
              1 - a * .85, c.spin * a * 3, 1 - a * .6);
          }
        } else {
          if (a >= 1) cell(c, ox, oy, s, 0, 0, 1, 0, 1);
          else if (a > 0) {
            var e2 = ease(a), arc2 = Math.sin(a * Math.PI);
            cell(c, ox, oy, s, (pt.x - hx) * (1 - e2) + c.dx * 30 * arc2, (pt.y - hy) * (1 - e2),
              .25 + a * .75, c.spin * (1 - a) * 3, 1.6 - a * .6);
          }
        }
      }
      // svetla črta na robu razpadanja/sestavljanja
      if (!reduce && p > 0 && p < 1 + TRAIL * .5) {
        var ey = oy + (Math.min(1, p) * .8 + .1) * IH * s, ew = IW * s;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "lighter";
        var gr = ctx.createLinearGradient(ox - 10, 0, ox + ew + 10, 0);
        gr.addColorStop(0, "rgba(255,255,255,0)");
        gr.addColorStop(.5, "rgba(255,255,255,.9)");
        gr.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = gr;
        ctx.shadowColor = "#22d3ee";
        ctx.shadowBlur = 14;
        ctx.fillRect(ox - 10, ey - 1.5, ew + 20, 3);
        ctx.shadowBlur = 0;
        ctx.globalCompositeOperation = "source-over";
      }

      if (opts.onProgress) opts.onProgress(ease(Math.min(1, p / (1 + TRAIL))));
      if (p >= 1 + TRAIL) { finished = true; stop(); if (opts.onDone) opts.onDone(); return; }
      requestAnimationFrame(frame);
    }

    function stop() {
      stopped = true;
      if (cv.parentNode) cv.parentNode.removeChild(cv);
    }

    requestAnimationFrame(frame);
    return { cancel: function () { if (!finished) stop(); } };
  }

  /* ---------- Datoteke v Cloudflare R2 (Edge Function `R2`) ----------
     Nove datoteke so v R2 (vrstica ima r2 = true), stare še v Supabase Storage. */
  function r2(sb, payload) {
    // ime funkcije v Supabase je "R2" (z veliko črko)
    return sb.functions.invoke("R2", { body: payload }).then(function (res) {
      if (res.error) {
        var ctx = res.error.context;
        if (ctx && typeof ctx.json === "function") {
          return ctx.json().then(function (j) { throw new Error((j && j.error) || "Strežnik ni dosegljiv."); },
            function () { throw new Error("Strežnik ni dosegljiv."); });
        }
        throw new Error("Strežnik ni dosegljiv.");
      }
      return res.data || {};
    });
  }

  // Podpisani URL-ji za seznam datotek [{ path, r2, name }] → Promise<[url|null]>.
  // download: true → brskalnik datoteko prenese z izvirnim imenom (name).
  function fileUrls(sb, bucket, list, expires, download) {
    var out = list.map(function () { return null; });
    var fresh = [], legacy = [];
    list.forEach(function (f, i) { (f.r2 ? fresh : legacy).push(i); });
    var jobs = [];
    if (fresh.length) {
      jobs.push(r2(sb, {
        action: "get", area: bucket, expires: expires,
        items: fresh.map(function (i) { return { path: list[i].path, name: download ? list[i].name : null }; })
      }).then(function (d) {
        (d.urls || []).forEach(function (u, k) { out[fresh[k]] = u || null; });
      }));
    }
    if (legacy.length) {
      var st = sb.storage.from(bucket);
      if (download) {
        legacy.forEach(function (i) {
          jobs.push(st.createSignedUrl(list[i].path, expires, { download: list[i].name }).then(function (res) {
            if (res.data) out[i] = res.data.signedUrl;
          }));
        });
      } else {
        jobs.push(st.createSignedUrls(legacy.map(function (i) { return list[i].path; }), expires).then(function (res) {
          (res.data || []).forEach(function (r, k) { out[legacy[k]] = (r && r.signedUrl) || null; });
        }));
      }
    }
    return Promise.all(jobs.map(function (j) { return j.catch(function () {}); })).then(function () { return out; });
  }

  function fileUrl(sb, bucket, f, expires, download) {
    return fileUrls(sb, bucket, [f], expires, download).then(function (a) { return a[0]; });
  }

  // Brisanje [{ path, r2 }] (R2 prek funkcije, stare iz Supabase Storage).
  function removeFiles(sb, bucket, list) {
    var fresh = list.filter(function (f) { return f.r2; }).map(function (f) { return f.path; });
    var legacy = list.filter(function (f) { return !f.r2; }).map(function (f) { return f.path; });
    var jobs = [];
    if (fresh.length) jobs.push(r2(sb, { action: "remove", area: bucket, paths: fresh }));
    if (legacy.length) jobs.push(sb.storage.from(bucket).remove(legacy));
    return Promise.all(jobs);
  }

  // Kopija na strežniku (samo R2, samo znotraj svoje mape).
  function copyFile(sb, bucket, from, to) {
    return r2(sb, { action: "copy", area: bucket, from: from, to: to });
  }

  /* ---------- Med nalaganjem: zaslon ostane prižgan + opozorilo ----------
     Telefon sicer ob zaklepu zamrzne stran in nalaganje se prekine. */
  var busyCount = 0, wakeLock = null, wakePending = false, warnEl = null, warnTimer = null;

  function lockScreen() {
    if (wakeLock || wakePending || !busyCount || document.hidden) return;
    if (!navigator.wakeLock || !navigator.wakeLock.request) return;
    wakePending = true;
    navigator.wakeLock.request("screen").then(function (l) {
      wakePending = false;
      if (!busyCount) { l.release().catch(function () {}); return; }
      wakeLock = l;
      l.addEventListener("release", function () { if (wakeLock === l) wakeLock = null; });
    }, function () { wakePending = false; });
  }

  function showWarn() {
    if (!warnEl) {
      warnEl = document.createElement("div");
      warnEl.className = "upload-warn";
      warnEl.setAttribute("role", "status");
      warnEl.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M5 21h14"/></svg>' +
        "<span>Nalagam … ne zapiraj aplikacije in ne zaklepaj telefona.</span>";
    }
    if (!warnEl.parentNode) document.body.appendChild(warnEl);
    requestAnimationFrame(function () { if (busyCount && warnEl) warnEl.classList.add("is-visible"); });
  }

  function hideWarn() {
    if (!warnEl) return;
    warnEl.classList.remove("is-visible");
    var el = warnEl;
    setTimeout(function () { if (!busyCount && el.parentNode) el.parentNode.removeChild(el); }, 250);
  }

  function busy(on) {
    busyCount = Math.max(0, busyCount + (on ? 1 : -1));
    if (busyCount) {
      lockScreen();
      // opozorilo šele, če nalaganje traja (majhne datoteke so takoj gotove)
      if (!warnTimer) warnTimer = setTimeout(function () { warnTimer = null; if (busyCount) showWarn(); }, 1500);
    } else {
      if (warnTimer) { clearTimeout(warnTimer); warnTimer = null; }
      if (wakeLock) { wakeLock.release().catch(function () {}); wakeLock = null; }
      hideWarn();
    }
  }

  // wake lock se ob skritju strani sprosti → ob vrnitvi ga znova zahtevaj
  document.addEventListener("visibilitychange", function () { if (!document.hidden) lockScreen(); });
  // brskalnik vpraša, ali res zapustiš stran
  window.addEventListener("beforeunload", function (e) {
    if (busyCount) { e.preventDefault(); e.returnValue = ""; }
  });

  /* ---------- Nalaganje z napredkom (XHR; izvirna datoteka, brez stiskanja) ----------
     Neposredno v R2 prek podpisanega URL-ja. Vrne { promise, abort }.
     promise se zavrne z Error("abort") ob preklicu. */
  function upload(sb, bucket, path, file, onProgress) {
    var xhr = null, aborted = false, reserved = false;
    busy(true);
    var promise = r2(sb, { action: "upload", area: bucket, path: path, size: file.size }).then(function (d) {
      if (!d.url) throw new Error("Nalaganje ni uspelo.");
      reserved = true; // funkcija je rezervirala prostor (omejitev skupnega prostora)
      if (aborted) throw new Error("abort");
      return new Promise(function (resolve, reject) {
        xhr = new XMLHttpRequest();
        xhr.open("PUT", d.url);
        xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
        xhr.upload.onprogress = function (e) {
          if (e.lengthComputable && onProgress) onProgress(Math.min(99, (e.loaded / e.total) * 100));
        };
        xhr.onload = function () {
          if (xhr.status >= 200 && xhr.status < 300) { if (onProgress) onProgress(100); resolve(); }
          else reject(new Error("Nalaganje ni uspelo (" + xhr.status + ")."));
        };
        xhr.onerror = function () { reject(new Error("Nalaganje ni uspelo. Preveri povezavo.")); };
        xhr.onabort = function () { reject(new Error("abort")); };
        xhr.send(file);
      });
    });
    promise.then(function () { busy(false); }, function () {
      busy(false);
      // neuspelo/preklicano nalaganje: sprosti rezerviran prostor (in morebiten delni zapis)
      if (reserved) r2(sb, { action: "remove", area: bucket, paths: [path] }).catch(function () {});
    });
    return {
      promise: promise,
      abort: function () { aborted = true; if (xhr) { try { xhr.abort(); } catch (e) {} } }
    };
  }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
  }

  var IMG_EXT = /^(jpe?g|png|gif|webp|avif|svg|bmp|heic|heif)$/;
  function isImage(name, mime) {
    return /^image\//.test(mime || "") || IMG_EXT.test(ext(name));
  }

  var VID_EXT = /^(mp4|mov|m4v|webm|mkv|3gp|ogv)$/;
  function isVideo(name, mime) {
    return /^video\//.test(mime || "") || VID_EXT.test(ext(name));
  }

  /* ---------- Predogled slike čez cel zaslon (CSS .seri-lightbox v styles.css) ----------
     opts: { url, name, mime, onDownload(btn) } → vrne funkcijo za zapiranje. */
  var LB_DL =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>';
  var LB_X =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  var openLb = null;

  function lightbox(opts) {
    if (openLb) openLb();
    var lb = document.createElement("div");
    lb.className = "seri-lightbox" + (isVideo(opts.name, opts.mime) ? " is-video" : "");
    lb.setAttribute("role", "dialog");
    lb.setAttribute("aria-modal", "true");
    lb.setAttribute("aria-label", "Predogled: " + opts.name);

    var fig = document.createElement("figure");
    fig.className = "seri-lightbox-fig";
    var spinner = document.createElement("span");
    spinner.className = "seri-lightbox-spin";
    var cap = document.createElement("figcaption");
    // video: predvaja takoj (brskalnik sproti nalaga kose), ni ga treba prej prenesti
    var video = isVideo(opts.name, opts.mime);
    var img = document.createElement(video ? "video" : "img");
    function loaded() { spinner.remove(); fig.classList.add("is-loaded"); }
    function failed() {
      if (openLb !== close) return; // zaprto (odstranjen src) — ne prikazuj napake
      spinner.remove();
      img.remove();
      var p = document.createElement("p");
      p.className = "seri-lightbox-err";
      p.textContent = video
        ? "Tega videa brskalnik ne zna predvajati. Prenesi ga."
        : "Te vrste slike brskalnik ne zna prikazati. Prenesi jo.";
      fig.insertBefore(p, cap);
    }
    if (video) {
      img.controls = true;
      img.autoplay = true;
      img.playsInline = true;
      img.setAttribute("playsinline", "");
      img.preload = "metadata";
      img.addEventListener("loadedmetadata", loaded);
      img.addEventListener("canplay", loaded);
      img.addEventListener("error", failed);
    } else {
      img.alt = opts.name;
      img.decoding = "async";
      img.onload = loaded;
      img.onerror = failed;
    }
    img.src = opts.url;

    var nm = document.createElement("span");
    nm.textContent = opts.name;
    cap.appendChild(nm);
    if (opts.onDownload) {
      var colors = kindColors(opts.name, opts.mime);
      var get = document.createElement("button");
      get.type = "button";
      get.className = "seri-in-dl";
      get.style.setProperty("--doc-a", colors[0]);
      get.style.setProperty("--doc-b", colors[1]);
      get.innerHTML = LB_DL + "<span>Prenesi</span>";
      get.addEventListener("click", function (e) { e.stopPropagation(); opts.onDownload(get); });
      cap.appendChild(get);
    }

    var x = document.createElement("button");
    x.type = "button";
    x.className = "seri-lightbox-x";
    x.setAttribute("aria-label", "Zapri predogled");
    x.innerHTML = LB_X;

    fig.appendChild(spinner);
    fig.appendChild(img);
    fig.appendChild(cap);
    lb.appendChild(fig);
    lb.appendChild(x);
    document.body.appendChild(lb);

    function onKey(e) { if (e.key === "Escape") close(); }
    function close() {
      if (openLb !== close) return;
      openLb = null;
      document.removeEventListener("keydown", onKey);
      lb.classList.remove("is-open");
      if (video) { try { img.pause(); img.removeAttribute("src"); img.load(); } catch (e) {} }
      setTimeout(function () { lb.remove(); }, 220);
    }
    x.addEventListener("click", close);
    lb.addEventListener("click", function (e) { if (e.target === lb || e.target === fig) close(); });
    img.addEventListener("click", function (e) { e.stopPropagation(); });
    document.addEventListener("keydown", onKey);
    openLb = close;
    requestAnimationFrame(function () { lb.classList.add("is-open"); x.focus(); });
    return close;
  }

  // Prenos z izvirnim imenom prek podpisanega URL-ja. f = { path, r2, name }
  function downloadSigned(sb, bucket, f) {
    return fileUrl(sb, bucket, f, 600, true).then(function (url) {
      if (!url) throw new Error("Datoteke ni bilo mogoče prenesti.");
      var a = document.createElement("a");
      a.href = url;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
    });
  }

  // Sličica videa: brskalnik velik okvir (npr. 4K) pomanjša v ~50 px brez glajenja
  // in sličica je zrnata/popačena. Okvir zato kakovostno pomanjšamo na platno
  // (createImageBitmap, resizeQuality "high") in z njim zamenjamo <video>.
  // Če to ne uspe, ostane <video> (deluje, le manj gladko).
  function videoThumb(v) {
    function draw() {
      if (!v.parentNode || !v.videoWidth || !window.createImageBitmap) return;
      var box = v.parentNode;
      // dovolj ostro tudi za galerijo/mrežo (do 640 px po daljši strani)
      var k = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
      var w = Math.max(1, Math.round(v.videoWidth * k));
      var h = Math.max(1, Math.round(v.videoHeight * k));
      if (isFinite(v.duration) && v.duration > 0) {
        var sec = Math.round(v.duration);
        box.setAttribute("data-dur", (sec >= 3600 ? Math.floor(sec / 3600) + ":" : "") +
          ("0" + Math.floor(sec % 3600 / 60)).slice(-2) + ":" + ("0" + sec % 60).slice(-2));
      }
      createImageBitmap(v, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" }).then(function (bmp) {
        if (!v.parentNode) return;
        var c = document.createElement("canvas");
        c.width = bmp.width;
        c.height = bmp.height;
        c.getContext("2d").drawImage(bmp, 0, 0);
        if (bmp.close) bmp.close();
        v.parentNode.replaceChild(c, v);
        v.removeAttribute("src");
        v.load();
      }).catch(function () {});
    }
    v.addEventListener("loadeddata", function () {
      if (v.currentTime < 0.05) {
        v.addEventListener("seeked", draw, { once: true });
        try { v.currentTime = 0.1; } catch (e) { draw(); }
      } else draw();
    }, { once: true });
  }

  /* ---------- Prenesi vse: ZIP / v mapo / izbira ---------- */

  var ZIP_MAX = 1e9; // nad 1 GB ZIP v brskalniku (telefon) ni zanesljiv

  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  // unikatna imena: drugi »slika.jpg« postane »slika (2).jpg«
  function uniqueNames(files) {
    var seen = {};
    return files.map(function (f) {
      var name = String(f.name || "datoteka").replace(/[\\/:*?"<>|]+/g, "_");
      var base = name, ext = "", dot = name.lastIndexOf(".");
      if (dot > 0) { base = name.slice(0, dot); ext = name.slice(dot); }
      var n = 1, out = name;
      while (seen[out.toLowerCase()]) out = base + " (" + (++n) + ")" + ext;
      seen[out.toLowerCase()] = true;
      return out;
    });
  }

  function folderName() {
    var d = new Date();
    function p(x) { return (x < 10 ? "0" : "") + x; }
    return "Seri-" + d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }

  function fetchBytes(url) {
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error("Prenos ni uspel.");
      return res.arrayBuffer();
    });
  }

  // ZIP brez stiskanja (slike/videi so že stisnjeni); vse v podmapi Seri-LLLL-MM-DD/.
  // files: [{ name, url }]; onProgress(i, n). Vrne Promise<Blob>.
  function zipFiles(files, onProgress) {
    var names = uniqueNames(files);
    var dir = folderName() + "/";
    var enc = new TextEncoder();
    var parts = [], central = [], offset = 0, i = 0;
    var d = new Date();
    var dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();

    function header(sig, size) {
      var b = new DataView(new ArrayBuffer(size));
      b.setUint32(0, sig, true);
      return b;
    }

    function next() {
      if (i >= files.length) return Promise.resolve(finish());
      var idx = i++;
      if (onProgress) onProgress(idx + 1, files.length);
      return fetchBytes(files[idx].url).then(function (buf) {
        var data = new Uint8Array(buf);
        var nm = enc.encode(dir + names[idx]);
        var crc = crc32(data);
        var lh = header(0x04034b50, 30);
        lh.setUint16(4, 20, true);        // potrebna različica
        lh.setUint16(6, 0x0800, true);    // UTF-8 imena
        lh.setUint16(8, 0, true);         // store
        lh.setUint16(10, dosTime, true);
        lh.setUint16(12, dosDate, true);
        lh.setUint32(14, crc, true);
        lh.setUint32(18, data.length, true);
        lh.setUint32(22, data.length, true);
        lh.setUint16(26, nm.length, true);
        lh.setUint16(28, 0, true);
        parts.push(lh.buffer, nm, data);
        var ch = header(0x02014b50, 46);
        ch.setUint16(4, 20, true);
        ch.setUint16(6, 20, true);
        ch.setUint16(8, 0x0800, true);
        ch.setUint16(10, 0, true);
        ch.setUint16(12, dosTime, true);
        ch.setUint16(14, dosDate, true);
        ch.setUint32(16, crc, true);
        ch.setUint32(20, data.length, true);
        ch.setUint32(24, data.length, true);
        ch.setUint16(28, nm.length, true);
        ch.setUint32(42, offset, true);
        central.push(ch.buffer, nm);
        offset += 30 + nm.length + data.length;
        return next();
      });
    }

    function finish() {
      var cdSize = central.reduce(function (a, p) { return a + p.byteLength; }, 0);
      var end = header(0x06054b50, 22);
      end.setUint16(8, files.length, true);
      end.setUint16(10, files.length, true);
      end.setUint32(12, cdSize, true);
      end.setUint32(16, offset, true);
      return new Blob(parts.concat(central, [end.buffer]), { type: "application/zip" });
    }

    return next();
  }

  function saveBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  function zipName() { return folderName() + ".zip"; }

  // Chrome/Edge na računalniku: uporabnik izbere mapo, datoteke se zapišejo pretočno.
  // Vrne Promise<boolean> (false = izbira mape preklicana).
  function saveToFolder(files, onProgress) {
    return window.showDirectoryPicker({ mode: "readwrite", id: "seri" }).then(function (root) {
      var names = uniqueNames(files);
      return root.getDirectoryHandle(folderName(), { create: true }).then(function (dir) {
        var i = 0;
        function next() {
          if (i >= files.length) return true;
          var idx = i++;
          if (onProgress) onProgress(idx + 1, files.length);
          return fetch(files[idx].url).then(function (res) {
            if (!res.ok || !res.body) throw new Error("Prenos ni uspel.");
            return dir.getFileHandle(names[idx], { create: true }).then(function (fh) {
              return fh.createWritable();
            }).then(function (w) { return res.body.pipeTo(w); });
          }).then(next);
        }
        return next();
      });
    }, function (e) {
      if (e && e.name === "AbortError") return false;
      throw e;
    });
  }

  // Okno z izbiro načina; opts: { count, total, onZip, onEach, onFolder }
  function downloadChoice(opts) {
    var old = document.querySelector(".seri-choice");
    if (old) old.remove();
    var wrap = document.createElement("div");
    wrap.className = "seri-choice";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", "Kako prenesem datoteke?");
    var box = document.createElement("div");
    box.className = "seri-choice-box";
    var h = document.createElement("h2");
    var m = opts.count % 100;
    h.textContent = "Prenesi " + opts.count + " " + (m === 1 ? "datoteko" : m === 2 ? "datoteki" : (m === 3 || m === 4) ? "datoteke" : "datotek");
    var sub = document.createElement("p");
    sub.textContent = "Skupaj " + formatSize(opts.total);
    box.appendChild(h);
    box.appendChild(sub);

    function shut() { document.removeEventListener("keydown", onKey); wrap.remove(); }
    function onKey(e) { if (e.key === "Escape") shut(); }
    var SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
    var ICONS = {
      each: SVG + '<path d="M15 2H8a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z"/><path d="M15 2v5h5"/><path d="M2 8v12a2 2 0 0 0 2 2h10"/></svg>',
      zip: SVG + '<path d="M10 12v-1"/><path d="M10 18v-2"/><path d="M10 7V6"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M15.5 22H18a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v16a2 2 0 0 0 .274 1.01"/><circle cx="10" cy="20" r="2"/></svg>',
      folder: SVG + '<path d="M12 10v6"/><path d="m15 13-3 3-3-3"/><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>'
    };
    function option(icon, title, note, fn, disabled, main) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "seri-choice-opt" + (main ? " is-main" : "");
      b.disabled = !!disabled;
      var ic = document.createElement("span");
      ic.className = "seri-choice-ic";
      ic.innerHTML = ICONS[icon];
      var tx = document.createElement("span");
      tx.className = "seri-choice-tx";
      var t = document.createElement("strong");
      t.textContent = title;
      var n = document.createElement("span");
      n.textContent = note;
      tx.appendChild(t);
      tx.appendChild(n);
      b.appendChild(ic);
      b.appendChild(tx);
      b.addEventListener("click", function () { shut(); fn(); });
      box.appendChild(b);
      return b;
    }
    var big = opts.total > ZIP_MAX;
    // privzeto: vsako posebej; ZIP kot druga možnost
    var first = option("each", "Vsako posebej", "Vsaka datoteka se prenese ločeno.", opts.onEach, false, true);
    option("zip", "Kot ZIP (ena datoteka)",
      big ? "Preveliko za ZIP (nad 1 GB) — izberi drugo možnost." : "Po razširitvi dobiš mapo z vsemi datotekami.",
      opts.onZip, big);
    if (window.showDirectoryPicker && opts.onFolder) {
      option("folder", "V mapo …", "Izberi mapo na računalniku — datoteke se shranijo vanjo.", opts.onFolder);
    }
    var close = document.createElement("button");
    close.type = "button";
    close.className = "seri-choice-close";
    close.textContent = "Prekliči";
    close.addEventListener("click", shut);
    box.appendChild(close);
    wrap.addEventListener("click", function (e) { if (e.target === wrap) shut(); });
    document.addEventListener("keydown", onKey);
    wrap.appendChild(box);
    document.body.appendChild(wrap);
    first.focus();
  }

  // Potrditveno okno (namesto window.confirm); opts: { title, text, okText, onOk }
  function confirmDialog(opts) {
    var old = document.querySelector(".seri-choice");
    if (old) old.remove();
    var wrap = document.createElement("div");
    wrap.className = "seri-choice";
    wrap.setAttribute("role", "alertdialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", opts.title);
    var box = document.createElement("div");
    box.className = "seri-choice-box";
    var h = document.createElement("h2");
    h.textContent = opts.title;
    var p = document.createElement("p");
    p.textContent = opts.text || "";
    function shut() { document.removeEventListener("keydown", onKey); wrap.remove(); }
    function onKey(e) { if (e.key === "Escape") shut(); }
    var ok = document.createElement("button");
    ok.type = "button";
    ok.className = "seri-choice-danger";
    ok.textContent = opts.okText || "Izbriši";
    ok.addEventListener("click", function () { shut(); opts.onOk(); });
    var no = document.createElement("button");
    no.type = "button";
    no.className = "seri-choice-close";
    no.textContent = "Prekliči";
    no.addEventListener("click", shut);
    wrap.addEventListener("click", function (e) { if (e.target === wrap) shut(); });
    document.addEventListener("keydown", onKey);
    box.appendChild(h);
    box.appendChild(p);
    box.appendChild(ok);
    box.appendChild(no);
    wrap.appendChild(box);
    document.body.appendChild(wrap);
    no.focus(); // varno: Enter ne izbriše po nesreči
  }

  // Plošče na domači strani (klepet, Šeri, števec) se ob osvežitvi izrišejo takoj
  // v zadnji višini in se šele nato napolnijo, da stran ne poskoči.
  function keepHeight(box, key) {
    key = "hub-height-" + key;
    window.addEventListener("pagehide", function () {
      if (box.hidden || !box.offsetHeight || box.classList.contains("is-expanded")) return;
      try { localStorage.setItem(key, String(box.offsetHeight)); } catch (e) {}
    });
    return {
      hold: function () {
        var h = 0;
        try { h = parseInt(localStorage.getItem(key), 10) || 0; } catch (e) {}
        box.style.minHeight = h ? h + "px" : "";
      },
      release: function () { box.style.minHeight = ""; }
    };
  }

  window.SERI = {
    keepHeight: keepHeight,
    confirmDialog: confirmDialog,
    videoThumb: videoThumb,
    zipFiles: zipFiles,
    zipName: zipName,
    saveBlob: saveBlob,
    saveToFolder: saveToFolder,
    downloadChoice: downloadChoice,
    upload: upload,
    uuid: uuid,
    isImage: isImage,
    isVideo: isVideo,
    lightbox: lightbox,
    downloadSigned: downloadSigned,
    fileUrls: fileUrls,
    fileUrl: fileUrl,
    removeFiles: removeFiles,
    copyFile: copyFile,
    makeIcon: makeIcon,
    transfer: transfer,
    TRANSFER_MS: DURATION,
    MAX_BYTES: MAX_BYTES,
    MAX_LABEL: MAX_LABEL,
    BUCKET: BUCKET,
    ext: ext,
    kindColors: kindColors,
    formatSize: formatSize,
    personColors: personColors,
    initials: initials,
    cleanup: cleanup
  };
})();
