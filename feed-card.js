/* Kartica Feed na domači strani: zadnje iz uporabnikovih virov. Cel feed je feed.html. */
(function () {
  "use strict";

  var box = document.getElementById("feedCard");
  if (!box || !window.HUB_ADDONS || !window.SERI) return;

  var SHOW = 8; // pod aplikacijami (telefon) jih slog pokaže 4
  var REFRESH_KEY = "feed-refreshed";
  var height = window.SERI.keepHeight(box, "feed");
  var KIND = { shorts: "Shorts", video: "Video", article: "Članek" };
  var uid = null;

  /* Računalnik: na vrhu desnega stolpca, visoka kot klepet. Telefon: pod aplikacijami. */
  var side = document.querySelector(".hub-side"), apps = box.parentNode;
  var chat = document.getElementById("chatMini");
  var wide = window.matchMedia("(min-width: 1000px)");

  var CLOSED_KEY = "feed-card-closed";
  var closed = false;
  try { closed = localStorage.getItem(CLOSED_KEY) === "1"; } catch (e) {}

  function setClosed(v) {
    closed = v;
    box.classList.toggle("is-closed", v);
    var b = box.querySelector(".fc-toggle");
    if (b) {
      b.setAttribute("aria-expanded", String(!v));
      b.title = v ? "Razširi" : "Skrči";
      b.setAttribute("aria-label", b.title + " Feed");
    }
    fit();
  }

  function fit() {
    var big = chat && chat.classList.contains("is-expanded");
    if (big) return; // razširjen klepet je čez cel zaslon
    var h = !closed && wide.matches && chat && !chat.hidden ? chat.offsetHeight : 0;
    box.style.height = h ? Math.max(h, 280) + "px" : "";
  }
  function place() {
    if (wide.matches) side.insertBefore(box, side.firstChild); else apps.appendChild(box);
    fit();
  }
  place();
  wide.addEventListener("change", place);
  if (chat && window.ResizeObserver) new ResizeObserver(fit).observe(chat);

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function build() {
    box.innerHTML =
      '<div class="fc-head"><a class="fc-link" href="feed.html"><span class="fc-mark"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/></svg></span>' +
      '<strong>Feed</strong><span class="fc-more">Odpri</span></a>' +
      '<button class="fc-toggle" type="button" aria-controls="fcList"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></div>' +
      '<div class="fc-list" id="fcList"></div>';
    setClosed(closed);
    box.querySelector(".fc-toggle").addEventListener("click", function () {
      height.release();
      setClosed(!closed);
      try { localStorage.setItem(CLOSED_KEY, closed ? "1" : "0"); } catch (e) {}
    });
  }

  function render(items) {
    var list = box.querySelector(".fc-list");
    if (!list) return;
    list.innerHTML = "";
    if (!items.length) {
      var a = el("a", "fc-empty", "Izberi vire: YouTube kanale in novice, ki te zanimajo.");
      a.href = "feed.html#viri";
      list.appendChild(a);
      return;
    }
    items.forEach(function (it) {
      var row = el("a", "fc-item");
      if (it.kind === "article") {
        row.href = /^https?:\/\//.test(it.url) ? it.url : "feed.html";
        row.target = "_blank";
        row.rel = "noopener noreferrer";
      } else row.href = "feed.html#" + it.kind;
      var pic = el("span", "fc-pic");
      if (it.image) {
        var img = el("img");
        img.alt = "";
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        img.onerror = function () { img.remove(); };
        img.src = it.image;
        pic.appendChild(img);
      }
      var body = el("span", "fc-body");
      body.appendChild(el("b", "", it.title));
      body.appendChild(el("small", "", it.source + " · " + KIND[it.kind]));
      row.appendChild(pic);
      row.appendChild(body);
      list.appendChild(row);
    });
  }

  function load(me) {
    return window.sb.rpc("feed_list", { p_limit: 30 }).then(function (r) {
      if (uid !== me) return;
      if (r.error) throw r.error;
      // najprej po en vnos na vir, da je kartica pestra
      var used = {};
      var pick = r.data.filter(function (it) { return !used[it.source_id] && (used[it.source_id] = true); });
      pick = pick.concat(r.data.filter(function (it) { return pick.indexOf(it) < 0; }));
      height.release();
      render(pick.slice(0, SHOW));
    });
  }

  function on(session) {
    if (!session || uid === session.user.id) return;
    off();
    var me = uid = session.user.id;
    build();
    height.hold();
    box.hidden = false;
    load(me).then(function () {
      // vire osveži največ enkrat na uro
      var last = 0;
      try { last = Number(localStorage.getItem(REFRESH_KEY)) || 0; } catch (e) {}
      if (uid !== me || Date.now() - last < 3600e3) return;
      try { localStorage.setItem(REFRESH_KEY, String(Date.now())); } catch (e) {}
      return window.sb.functions.invoke("feed", { body: { action: "refresh" } }).then(function (r) {
        if (!r.error && r.data && r.data.checked) return load(me);
      });
    }).catch(function () {
      if (uid !== me) return;
      if (!box.querySelector(".fc-item, .fc-empty")) off();
    });
  }

  function off() {
    uid = null;
    height.release();
    box.hidden = true;
    box.innerHTML = "";
  }

  window.HUB_ADDONS.register("feed", "feedToggle", { on: on, off: off });
})();
