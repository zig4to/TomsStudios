/* Beer Counter na plošči (nad klepetom). Uporabnik se pridruži z »Začni piti«,
   nato lahko vsak vsakemu doda ali odvzame pivo, žganico ali vino (vsaka pijača
   = 1 točka). Števec se ne ponastavi: stanje je vsota dogodkov v beer_events.
   SQL: supabase/017_beer_counter.sql */
(function () {
  "use strict";

  var S = window.SERI;
  var box = document.getElementById("beerCounter");
  if (!S || !box) return;

  var COLLAPSE_KEY = "beer-counter-collapsed";
  var LOG_SHOW = 5;
  var DRINKS = [
    { k: "beer", label: "pivo", cls: "" },
    { k: "shot", label: "žganica", cls: "shot" },
    { k: "wine", label: "vino", cls: "wine" }
  ];

  function ic(paths, w) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (w || 2) +
      '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + "</svg>";
  }
  var ICON = {
    beer: ic('<path d="M17 11h1a3 3 0 0 1 0 6h-1"/><path d="M9 12v6"/><path d="M13 12v6"/><path d="M14 7.5c-1 0-1.44.5-3 .5s-2-.5-3-.5-1.72.5-2.5.5a2.5 2.5 0 0 1 0-5c.78 0 1.57.5 2.5.5S9.44 2 11 2s2 1.5 3 1.5 1.72-.5 2.5-.5a2.5 2.5 0 0 1 0 5c-.78 0-1.5-.5-2.5-.5Z"/><path d="M5 8v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8"/>'),
    shot: ic('<path d="M5 3h14l-1.7 16.2a2 2 0 0 1-2 1.8H8.7a2 2 0 0 1-2-1.8Z"/><path d="M6.2 11h11.6"/>'),
    wine: ic('<path d="M8 22h8"/><path d="M7 10h10"/><path d="M12 15v7"/><path d="M12 15a5 5 0 0 0 5-5c0-2-.5-4-2-8H9c-1.5 4-2 6-2 8a5 5 0 0 0 5 5Z"/>'),
    plus: ic('<path d="M12 5v14M5 12h14"/>', 2.6),
    minus: ic('<path d="M5 12h14"/>', 2.6),
    chev: ic('<path d="m6 9 6 6 6-6"/>', 2.2),
    crown: ic('<path d="M11.56 3.27a.5.5 0 0 1 .88 0l2.95 5.6a1 1 0 0 0 1.52.29l4.27-3.66a.5.5 0 0 1 .82.5l-2.83 10.25a1 1 0 0 1-.96.75H5.8a1 1 0 0 1-.96-.75L2.01 6a.5.5 0 0 1 .82-.5L7.1 9.16a1 1 0 0 0 1.52-.29z"/><path d="M5 21h14"/>')
  };

  var uid = null;
  var names = {};
  var people = {};       // user_id → { id, joined_at, c: { beer, shot, wine } }
  var log = [];          // { id, actor_id, target_id, drink, delta, created_at } ali { join: true, … }
  var known = {};        // id dogodkov, ki so že upoštevani (lastni optimistični)
  var channel = null;
  var ready = false;
  var freshId = null;    // vrstica / dogodek za animacijo
  var bump = null;       // "user:drink" za animacijo števila

  function sb() { return window.sb; }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function firstName(id) {
    if (id === uid) return "Ti";
    return (names[id] || "Nekdo").split(/\s+/)[0];
  }
  function sum(p) { return p.c.beer + p.c.shot + p.c.wine; }
  function ago(iso) {
    var s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (s < 60) return "zdaj";
    if (s < 3600) return Math.floor(s / 60) + " min";
    if (s < 86400) return Math.floor(s / 3600) + " h";
    var d = new Date(iso);
    return d.getDate() + ". " + (d.getMonth() + 1) + ".";
  }
  function avatar(id, cls) {
    var c = S.personColors(id);
    return '<span class="' + cls + '" style="background:linear-gradient(140deg,' + c[0] + "," + c[1] + ')">' +
      esc(S.initials(names[id] || "?")) + "</span>";
  }
  function collapsed() {
    try { return localStorage.getItem(COLLAPSE_KEY) === "1"; } catch (e) { return false; }
  }
  function setCollapsed(v) {
    try { localStorage.setItem(COLLAPSE_KEY, v ? "1" : "0"); } catch (e) {}
  }
  function toast(text) {
    var t = document.querySelector(".toast");
    if (!t) {
      t = document.createElement("div");
      t.className = "toast";
      document.body.appendChild(t);
    }
    t.textContent = text;
    t.classList.add("is-visible");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove("is-visible"); }, 2600);
  }

  /* ---------- Izris ---------- */

  function build() {
    box.innerHTML =
      '<div class="bc-head">' +
        '<span class="bc-title"><span class="bc-mark">' + ICON.beer + "</span><strong>Beer Counter</strong></span>" +
        '<button class="bc-toggle" type="button">' + ICON.chev + "</button>" +
      "</div>" +
      '<div class="bc-body"></div>';
    box.querySelector(".bc-toggle").addEventListener("click", function () {
      var c = !box.classList.contains("is-collapsed");
      box.classList.toggle("is-collapsed", c);
      setCollapsed(c);
      syncToggle();
    });
    box.querySelector(".bc-body").addEventListener("click", onClick);
    box.classList.toggle("is-collapsed", collapsed());
    syncToggle();
  }

  function syncToggle() {
    var c = box.classList.contains("is-collapsed");
    var t = box.querySelector(".bc-toggle");
    t.setAttribute("aria-expanded", String(!c));
    t.setAttribute("aria-label", c ? "Razširi Beer Counter" : "Strni Beer Counter");
  }

  function render() {
    var body = box.querySelector(".bc-body");
    if (!body) return;
    if (!people[uid]) {
      body.innerHTML =
        '<div class="bc-start">' +
          '<div class="bc-start-icons"><i class="beer">' + ICON.beer + '</i><i class="shot">' + ICON.shot +
          '</i><i class="wine">' + ICON.wine + "</i></div>" +
          '<button class="bc-start-btn" type="button" data-act="join">' + ICON.beer + " Začni piti</button>" +
        "</div>";
      return;
    }

    var list = Object.keys(people).map(function (k) { return people[k]; });
    list.sort(function (a, b) { return sum(b) - sum(a) || (a.joined_at < b.joined_at ? -1 : 1); });

    var tot = { beer: 0, shot: 0, wine: 0 };
    list.forEach(function (p) { DRINKS.forEach(function (d) { tot[d.k] += p.c[d.k]; }); });

    var html =
      '<div class="bc-now">' +
        '<div class="bc-now-head"><span>Aktualno stanje:</span><span>skupaj <b>' +
          (tot.beer + tot.shot + tot.wine) + "</b> pijač</span></div>" +
        '<div class="bc-now-tiles">' + DRINKS.map(function (d) {
          return '<div class="bc-tile ' + d.cls + '">' + ICON[d.k] + "<b>" + tot[d.k] + "</b><span>" + d.label + "</span></div>";
        }).join("") + "</div>" +
      "</div>";

    // lestvica: na odru 2 · 1 · 3
    html += '<div class="bc-podium" aria-label="Lestvica: prvi trije">' + [1, 0, 2].map(function (i) {
      var p = list[i];
      if (!p || !sum(p)) return '<div class="bc-pod p' + (i + 1) + ' is-empty"></div>';
      return '<div class="bc-pod p' + (i + 1) + '">' +
        (i === 0 ? '<span class="bc-pod-crown">' + ICON.crown + "</span>" : "") +
        avatar(p.id, "bc-av") +
        '<span class="bc-pod-name">' + esc(firstName(p.id)) + "</span>" +
        '<span class="bc-pod-pts"><b>' + sum(p) + "</b> t.</span>" +
        '<div class="bc-step">' + (i + 1) + "</div>" +
      "</div>";
    }).join("") + "</div>";

    html += '<ul class="bc-list">' + list.map(function (p) {
      var me = p.id === uid;
      return '<li class="bc-row' + (me ? " is-me" : "") + (p.id === freshId ? " is-new" : "") + '">' +
        avatar(p.id, "bc-av") +
        '<span class="bc-name">' + esc(firstName(p.id)) + "</span>" +
        '<span class="bc-pts">' + sum(p) + " t.</span>" +
        '<div class="bc-drinks">' + DRINKS.map(function (d) {
          var v = p.c[d.k];
          var nm = firstName(p.id);
          return '<div class="bc-cnt ' + d.cls + '" title="' + d.label + '">' +
            '<button type="button" data-act="add" data-id="' + p.id + '" data-k="' + d.k + '" data-d="-1" aria-label="' +
              esc(nm) + ": " + d.label + ' −1"' + (v > 0 ? "" : " disabled") + ">" + ICON.minus + "</button>" +
            '<span class="bc-val">' + ICON[d.k] + '<b class="' + (bump === p.id + ":" + d.k ? "is-bump" : "") + '">' + v + "</b></span>" +
            '<button type="button" data-act="add" data-id="' + p.id + '" data-k="' + d.k + '" data-d="1" aria-label="' +
              esc(nm) + ": " + d.label + ' +1">' + ICON.plus + "</button>" +
          "</div>";
        }).join("") + "</div>" +
      "</li>";
    }).join("") + "</ul>";

    if (log.length) {
      html += '<div class="bc-log-head">Zadnje spremembe</div><ul class="bc-log">' +
        log.slice(0, LOG_SHOW).map(function (l) {
          var who = "<b>" + esc(firstName(l.actor_id)) + "</b> ";
          var what;
          if (l.join) what = l.actor_id === uid ? "si začel piti" : "je začel piti";
          else {
            var d = DRINKS.filter(function (x) { return x.k === l.drink; })[0];
            what = (l.delta > 0 ? "+1 " : "−1 ") + (d ? d.label : "") +
              (l.target_id === l.actor_id ? "" : " za <b>" + esc(firstName(l.target_id)) + "</b>");
          }
          return "<li" + (l.id === freshId ? ' class="is-new"' : "") + "><span>" + who + what + "</span><span>" + ago(l.created_at) + "</span></li>";
        }).join("") + "</ul>";
    }

    body.innerHTML = html;
    freshId = null;
    bump = null;
  }

  /* ---------- Dejanja ---------- */

  function onClick(e) {
    var b = e.target.closest("button[data-act]");
    if (!b || b.disabled) return;
    if (b.dataset.act === "join") join(b);
    else change(b.dataset.id, b.dataset.k, +b.dataset.d);
  }

  function join(btn) {
    btn.disabled = true;
    var me = uid;
    sb().from("beer_drinkers").insert({ user_id: me }).select("user_id, joined_at").single()
      .then(function (res) {
        if (uid !== me) return;
        if (res.error && res.error.code !== "23505") { btn.disabled = false; toast("Ni uspelo: " + res.error.message); return; }
        if (res.data) addPerson(res.data);
        else reload();
      });
  }

  function change(id, k, d) {
    var p = people[id];
    if (!p || (d < 0 && p.c[k] <= 0)) return;
    var ev = { id: crypto.randomUUID(), target_id: id, actor_id: uid, drink: k, delta: d, created_at: new Date().toISOString() };
    known[ev.id] = true;
    apply(ev);
    sb().from("beer_events").insert({ id: ev.id, target_id: id, drink: k, delta: d })
      .then(function (res) {
        if (!res.error) return;
        toast("Ni shranjeno. Poskusi znova.");
        reload(); // uskladi z bazo
      });
  }

  function apply(ev) {
    var p = people[ev.target_id];
    if (p) p.c[ev.drink] = Math.max(0, p.c[ev.drink] + ev.delta);
    log.unshift(ev);
    log = log.slice(0, 20);
    freshId = ev.id;
    bump = ev.target_id + ":" + ev.drink;
    render();
  }

  function addPerson(row) {
    if (people[row.user_id]) return;
    people[row.user_id] = { id: row.user_id, joined_at: row.joined_at, c: { beer: 0, shot: 0, wine: 0 } };
    var j = { id: "join-" + row.user_id, join: true, actor_id: row.user_id, created_at: row.joined_at };
    log.unshift(j);
    freshId = row.user_id;
    var go = function () { render(); };
    if (!names[row.user_id]) loadNames().then(go, go); else go();
  }

  /* ---------- Podatki ---------- */

  function loadNames() {
    return sb().rpc("seri_users").then(function (res) {
      (res.data || []).forEach(function (u) { names[u.id] = u.name; });
    });
  }

  function load() {
    return Promise.all([
      sb().rpc("beer_totals"),
      sb().from("beer_events").select("id, target_id, actor_id, drink, delta, created_at")
        .order("created_at", { ascending: false }).limit(LOG_SHOW)
    ]).then(function (r) {
      if (r[0].error) throw r[0].error;
      if (r[1].error) throw r[1].error;
      people = {};
      var joins = [];
      (r[0].data || []).forEach(function (row) {
        people[row.user_id] = { id: row.user_id, joined_at: row.joined_at, c: { beer: row.beer, shot: row.shot, wine: row.wine } };
        joins.push({ id: "join-" + row.user_id, join: true, actor_id: row.user_id, created_at: row.joined_at });
      });
      log = (r[1].data || []).concat(joins)
        .sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; })
        .slice(0, 20);
    });
  }

  function reload() {
    if (!ready) return;
    load().then(render, function () {});
  }

  function subscribe() {
    channel = sb().channel("beer-counter-" + uid)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "beer_events" }, function (pl) {
        var ev = pl.new;
        if (!ev || known[ev.id]) return;
        known[ev.id] = true;
        if (!people[ev.target_id]) { reload(); return; }
        var go = function () { apply(ev); };
        if (!names[ev.actor_id]) loadNames().then(go, go); else go();
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "beer_drinkers" }, function (pl) {
        if (pl.new) addPerson(pl.new);
      })
      .subscribe();
  }

  /* ---------- Življenjski cikel ---------- */

  function start(session) {
    if (!session || !session.user || !window.sb) return;
    if (uid === session.user.id) return;
    stop();
    uid = session.user.id;
    var me = uid;
    loadNames()
      .then(load)
      .then(function () {
        if (uid !== me) return;
        ready = true;
        build();
        box.hidden = false;
        render();
        subscribe();
      })
      .catch(function () { /* tabela še ne obstaja → plošča ostane skrita */ });
  }

  function stop() {
    if (channel && window.sb) window.sb.removeChannel(channel);
    channel = null;
    uid = null;
    people = {};
    log = [];
    known = {};
    ready = false;
    box.hidden = true;
    box.innerHTML = "";
  }

  window.addEventListener("pageshow", function (e) { if (e.persisted) reload(); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden) reload(); });
  setInterval(function () { if (ready && !document.hidden) render(); }, 60000); // „5 min“ → „6 min“

  document.addEventListener("ptomsetu:signed-in", function (e) { start(e.detail && e.detail.session); });
  document.addEventListener("ptomsetu:signed-out", stop);
  if (window.PTOMSETU_SESSION) start(window.PTOMSETU_SESSION);
})();
