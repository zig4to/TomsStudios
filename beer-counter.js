/* Pub Crawl Counter na plošči (nad klepetom). Uporabnik se pridruži z »Začni piti«,
   nato lahko vsak sebi (in svojim zunanjim) doda ali odvzame pivo, žganico ali vino (vsaka pijača
   = 1 točka). Kdor pije, lahko doda tudi zunanjega (gost brez računa, samo ime).
   Števec se ne ponastavi: stanje je vsota dogodkov v beer_events.
   Ali je plošča na domači strani, za vse določi admin (Nastavitve → Dodatki).
   SQL: supabase/017_beer_counter.sql, 018_beer_guests.sql, 020_hub_settings.sql */
(function () {
  "use strict";

  var S = window.SERI;
  var box = document.getElementById("beerCounter");
  if (!S || !box) return;

  var COLLAPSE_KEY = "beer-counter-collapsed";
  var LOG_KEY = "beer-counter-log-open";     // »Zadnje spremembe«: privzeto strnjeno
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
    crown: ic('<path d="M11.56 3.27a.5.5 0 0 1 .88 0l2.95 5.6a1 1 0 0 0 1.52.29l4.27-3.66a.5.5 0 0 1 .82.5l-2.83 10.25a1 1 0 0 1-.96.75H5.8a1 1 0 0 1-.96-.75L2.01 6a.5.5 0 0 1 .82-.5L7.1 9.16a1 1 0 0 0 1.52-.29z"/><path d="M5 21h14"/>'),
    userPlus: ic('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6"/><path d="M22 11h-6"/>'),
    x: ic('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', 2.2),
    share: ic('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.59 13.51 6.83 3.98"/><path d="m15.41 6.51-6.82 3.98"/>')
  };

  // Povezava za kolege: ?pivo odpre hub (na Androidu nameščeno aplikacijo),
  // razpre ploščo in se pomakne nanjo. Zastavico shranimo v sessionStorage,
  // da preživi prijavo, parameter pa takoj odstranimo iz naslova.
  var SHARE_URL = "https://zig4to.github.io/TomsStudios/?pivo";
  var FOCUS_KEY = "beer-counter-focus";
  try {
    var qp = new URLSearchParams(location.search);
    if (qp.has("pivo")) {
      sessionStorage.setItem(FOCUS_KEY, "1");
      qp.delete("pivo");
      var rest = qp.toString();
      history.replaceState(null, "", location.pathname + (rest ? "?" + rest : "") + location.hash);
    }
  } catch (e) {}

  function focusFromLink() {
    var want = false;
    try { want = sessionStorage.getItem(FOCUS_KEY) === "1"; sessionStorage.removeItem(FOCUS_KEY); } catch (e) {}
    if (!want) return;
    if (box.classList.contains("is-collapsed")) {
      box.classList.remove("is-collapsed");
      setCollapsed(false);
      syncToggle();
    }
    requestAnimationFrame(function () {
      box.scrollIntoView({ behavior: "smooth", block: "start" });
      box.classList.add("is-flash");
      setTimeout(function () { box.classList.remove("is-flash"); }, 1800);
    });
  }

  function shareLink() {
    var text = "Pridruži se Pub Crawl Counterju v Bitneverse";
    if (navigator.share) {
      navigator.share({ title: "Pub Crawl Counter", text: text, url: SHARE_URL }).catch(function () {});
      return;
    }
    var done = function () { toast("Povezava kopirana. Pošlji jo kolegom."); };
    if (navigator.clipboard) navigator.clipboard.writeText(SHARE_URL).then(done, function () { window.prompt("Kopiraj povezavo:", SHARE_URL); });
    else window.prompt("Kopiraj povezavo:", SHARE_URL);
  }

  var height = S.keepHeight(box, "beer");
  var uid = null;
  var run = 0;           // zaporedna številka zagona: hiter izklop/vklop ne sme izrisati dvakrat
  var names = {};        // user_id → ime (člani huba)
  var people = {};       // drinker id → { id, user_id, name, added_by, joined_at, c: { beer, shot, wine } }
  var log = [];          // dogodki { id, actor_id, target_id, drink, delta, created_at } ali { join: true, drinker, actor_id, … }
  var known = {};        // id dogodkov, ki so že upoštevani (lastni optimistični)
  var channel = null;
  var ready = false;
  var adding = false;    // odprt obrazec za zunanjega
  var admin = false;     // admin lahko odstrani katerega koli zunanjega
  var freshId = null;    // vrstica / dogodek za animacijo
  var bump = null;       // "drinker:drink" za animacijo števila

  function sb() { return window.sb; }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function userName(id) {
    if (id === uid) return "Ti";
    return (names[id] || "Nekdo").split(/\s+/)[0];
  }
  // ime in priimek (seznam, lestvica, »za …« v zadnjih spremembah); avtor sprememb ostane »Ti« / ime
  function pName(p) { return p.user_id ? (names[p.user_id] || "Nekdo") : p.name; }
  function drinkerName(id) { return people[id] ? pName(people[id]) : "Nekdo"; }
  function isGuest(p) { return !p.user_id; }
  function joined() {
    for (var k in people) if (people[k].user_id === uid) return true;
    return false;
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
  function avatar(p, cls) {
    var c = S.personColors(p.id);
    var full = p.user_id ? names[p.user_id] : p.name;
    return '<span class="' + cls + (isGuest(p) ? " is-guest" : "") +
      '" style="background:linear-gradient(140deg,' + c[0] + "," + c[1] + ')">' +
      esc(S.initials(full || "?")) + "</span>";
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
        '<span class="bc-title"><span class="bc-mark">' + ICON.beer + "</span><strong>Pub Crawl Counter</strong></span>" +
        '<span class="bc-tools">' +
          '<button class="bc-share" type="button" aria-label="Deli povezavo do Pub Crawl Counterja" title="Deli povezavo">' + ICON.share + "</button>" +
          '<button class="bc-toggle" type="button">' + ICON.chev + "</button>" +
        "</span>" +
      "</div>" +
      '<div class="bc-body"></div>';
    box.querySelector(".bc-share").addEventListener("click", shareLink);
    box.querySelector(".bc-toggle").addEventListener("click", function () {
      var c = !box.classList.contains("is-collapsed");
      box.classList.toggle("is-collapsed", c);
      setCollapsed(c);
      syncToggle();
    });
    var body = box.querySelector(".bc-body");
    body.addEventListener("click", onClick);
    body.addEventListener("submit", onSubmit);
    box.classList.toggle("is-collapsed", collapsed());
    syncToggle();
  }

  function syncToggle() {
    var c = box.classList.contains("is-collapsed");
    var t = box.querySelector(".bc-toggle");
    t.setAttribute("aria-expanded", String(!c));
    t.setAttribute("aria-label", c ? "Razširi Pub Crawl Counter" : "Strni Pub Crawl Counter");
  }

  function render() {
    var body = box.querySelector(".bc-body");
    if (!body) return;
    if (!joined()) {
      body.innerHTML =
        '<div class="bc-start">' +
          '<div class="bc-start-icons"><i class="beer">' + ICON.beer + '</i><i class="shot">' + ICON.shot +
          '</i><i class="wine">' + ICON.wine + "</i></div>" +
          '<button class="bc-start-btn" type="button" data-act="join">' + ICON.beer + " Začni piti</button>" +
        "</div>";
      return;
    }

    // obrazec za zunanjega ohrani vneseno besedilo čez osvežitve
    var oldInp = body.querySelector(".bc-guest-input");
    var draft = oldInp ? oldInp.value : "";
    var hadFocus = oldInp && document.activeElement === oldInp;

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
        avatar(p, "bc-av") +
        '<span class="bc-pod-name">' + esc(pName(p)) + "</span>" +
        '<span class="bc-pod-pts"><b>' + sum(p) + "</b> t.</span>" +
        '<div class="bc-step">' + (i + 1) + "</div>" +
      "</div>";
    }).join("") + "</div>";

    html += '<ul class="bc-list">' + list.map(function (p) {
      var me = p.user_id === uid;
      var nm = pName(p);
      var mine = canEdit(p);
      return '<li class="bc-row' + (me ? " is-me" : "") + (p.id === freshId ? " is-new" : "") + '">' +
        avatar(p, "bc-av") +
        '<span class="bc-name"><span class="bc-name-txt">' + esc(nm) + "</span>" + (isGuest(p) ? '<em class="bc-guest-tag">zunanji</em>' : "") +
          (canRemove(p) ? '<button class="bc-remove" type="button" data-act="guest-remove" data-id="' + p.id +
            '" aria-label="Odstrani ' + esc(nm) + '" title="Odstrani">' + ICON.x + "</button>" : "") + "</span>" +
        '<span class="bc-pts">' + sum(p) + " t.</span>" +
        '<div class="bc-drinks">' + DRINKS.map(function (d) {
          var v = p.c[d.k];
          return '<div class="bc-cnt ' + d.cls + (mine ? "" : " is-ro") + '" title="' + d.label + '">' +
            (mine ? '<button type="button" data-act="add" data-id="' + p.id + '" data-k="' + d.k + '" data-d="-1" aria-label="' +
              esc(nm) + ": " + d.label + ' −1"' + (v > 0 ? "" : " disabled") + ">" + ICON.minus + "</button>" : "") +
            '<span class="bc-val">' + ICON[d.k] + '<b class="' + (bump === p.id + ":" + d.k ? "is-bump" : "") + '">' + v + "</b></span>" +
            (mine ? '<button type="button" data-act="add" data-id="' + p.id + '" data-k="' + d.k + '" data-d="1" aria-label="' +
              esc(nm) + ": " + d.label + ' +1">' + ICON.plus + "</button>" : "") +
          "</div>";
        }).join("") + "</div>" +
      "</li>";
    }).join("") + "</ul>";

    // dodaj zunanjega (osebo brez računa v Bitneverse)
    html += adding
      ? '<form class="bc-guest-form" autocomplete="off">' +
          '<input class="bc-guest-input" type="text" maxlength="40" placeholder="Ime zunanjega" aria-label="Ime zunanjega" enterkeyhint="done" />' +
          '<button class="bc-guest-save" type="submit">Dodaj</button>' +
          '<button class="bc-guest-cancel" type="button" data-act="guest-cancel" aria-label="Prekliči">' + ICON.x + "</button>" +
        "</form>"
      : '<button class="bc-guest-btn" type="button" data-act="guest-open">' + ICON.userPlus + " Dodaj zunanjega</button>";

    if (log.length) {
      var logOpen = false;
      try { logOpen = localStorage.getItem(LOG_KEY) === "1"; } catch (e) {}
      html += '<button class="bc-log-head' + (logOpen ? " is-open" : "") + '" type="button" data-act="log-toggle" aria-expanded="' + logOpen + '">' +
        "<span>Zadnje spremembe</span>" + ICON.chev + "</button>" +
        '<ul class="bc-log"' + (logOpen ? "" : " hidden") + ">" +
        log.slice(0, LOG_SHOW).map(function (l) {
          var who = "<b>" + esc(l.actor_id ? userName(l.actor_id) : "Nekdo") + "</b> ";
          var what;
          var p = l.join ? people[l.drinker] : null;
          if (l.join && p && isGuest(p)) what = (l.actor_id === uid ? "si dodal " : "je dodal ") + "<b>" + esc(p.name) + "</b>";
          else if (l.join) what = l.actor_id === uid ? "si začel piti" : "je začel piti";
          else {
            var d = DRINKS.filter(function (x) { return x.k === l.drink; })[0];
            var target = people[l.target_id];
            var self = target && target.user_id === l.actor_id;
            what = (l.delta > 0 ? "+1 " : "−1 ") + (d ? d.label : "") +
              (self ? "" : " za <b>" + esc(drinkerName(l.target_id)) + "</b>");
          }
          return "<li" + (l.id === freshId ? ' class="is-new"' : "") + "><span>" + who + what + "</span><span>" + ago(l.created_at) + "</span></li>";
        }).join("") + "</ul>";
    }

    body.innerHTML = html;
    freshId = null;
    bump = null;

    var inp = body.querySelector(".bc-guest-input");
    if (inp) {
      inp.value = draft;
      if (hadFocus || adding === "focus") { inp.focus(); adding = true; }
    }
  }

  /* ---------- Dejanja ---------- */

  function onClick(e) {
    var b = e.target.closest("button[data-act]");
    if (!b || b.disabled) return;
    var act = b.dataset.act;
    if (act === "join") join(b);
    else if (act === "add") change(b.dataset.id, b.dataset.k, +b.dataset.d);
    else if (act === "guest-open") { adding = "focus"; render(); }
    else if (act === "guest-cancel") { adding = false; render(); }
    else if (act === "guest-remove") removeGuest(b);
    else if (act === "log-toggle") {
      var open = b.getAttribute("aria-expanded") !== "true";
      try { localStorage.setItem(LOG_KEY, open ? "1" : "0"); } catch (e) {}
      b.setAttribute("aria-expanded", String(open));
      b.classList.toggle("is-open", open);
      b.nextElementSibling.hidden = !open;
    }
  }

  // pijače lahko vnaša samo zase (in za zunanje, ki jih je sam dodal)
  function canEdit(p) { return p.user_id === uid || (isGuest(p) && p.added_by === uid); }
  function canRemove(p) { return isGuest(p) && (p.added_by === uid || admin); }

  function removeGuest(btn) {
    var p = people[btn.dataset.id];
    if (!p || !canRemove(p)) return;
    var n = sum(p);
    if (!confirm("Odstranim " + p.name + " iz Pub Crawl Counterja?" +
      (n ? " Izbrišejo se tudi " + n + " t. njegovih pijač." : ""))) return;
    btn.disabled = true;
    sb().from("beer_drinkers").delete().eq("id", p.id).select("id")
      .then(function (res) {
        if (res.error || !res.data || !res.data.length) {
          btn.disabled = false;
          toast("Ni uspelo odstraniti.");
          return;
        }
        dropPerson(p.id);
      });
  }

  function dropPerson(id) {
    if (!people[id]) return;
    delete people[id];
    log = log.filter(function (l) { return l.drinker !== id && l.target_id !== id; });
    render();
  }

  function onSubmit(e) {
    e.preventDefault();
    var form = e.target.closest(".bc-guest-form");
    if (!form) return;
    var inp = form.querySelector(".bc-guest-input");
    var name = inp.value.trim().replace(/\s+/g, " ");
    if (!name) { inp.focus(); return; }
    var lower = name.toLowerCase();
    for (var k in people) {
      if (isGuest(people[k]) && people[k].name.toLowerCase() === lower) { toast(name + " je že na seznamu."); return; }
    }
    var btn = form.querySelector(".bc-guest-save");
    btn.disabled = true;
    var me = uid;
    sb().from("beer_drinkers").insert({ name: name, added_by: me })
      .select("id, user_id, name, added_by, joined_at").single()
      .then(function (res) {
        if (uid !== me) return;
        btn.disabled = false;
        if (res.error) {
          toast(res.error.code === "23505" ? name + " je že na seznamu." : "Ni uspelo: " + res.error.message);
          return;
        }
        inp.value = "";
        adding = false;
        addPerson(res.data);
      });
  }

  function join(btn) {
    btn.disabled = true;
    var me = uid;
    sb().from("beer_drinkers").insert({ user_id: me, added_by: me })
      .select("id, user_id, name, added_by, joined_at").single()
      .then(function (res) {
        if (uid !== me) return;
        if (res.error && res.error.code !== "23505") { btn.disabled = false; toast("Ni uspelo: " + res.error.message); return; }
        if (res.data) addPerson(res.data);
        else reload();
      });
  }

  function change(id, k, d) {
    var p = people[id];
    if (!p || !canEdit(p) || (d < 0 && p.c[k] <= 0)) return;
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

  function person(row, c) {
    return {
      id: row.id, user_id: row.user_id, name: row.name, added_by: row.added_by, joined_at: row.joined_at,
      c: c || { beer: 0, shot: 0, wine: 0 }
    };
  }
  function joinEntry(row) {
    return { id: "join-" + row.id, join: true, drinker: row.id, actor_id: row.added_by || row.user_id, created_at: row.joined_at };
  }

  function addPerson(row) {
    if (people[row.id]) return;
    people[row.id] = person(row);
    log.unshift(joinEntry(row));
    freshId = row.id;
    var need = [row.user_id, row.added_by].some(function (id) { return id && !names[id]; });
    var go = function () { render(); };
    if (need) loadNames().then(go, go); else go();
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
        people[row.id] = person(row, { beer: row.beer, shot: row.shot, wine: row.wine });
        joins.push(joinEntry(row));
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
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "beer_drinkers" }, function (pl) {
        if (pl.old && pl.old.id) dropPerson(pl.old.id);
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
    var myRun = run;
    // okvir takoj, vsebina, ko prispe
    build();
    height.hold();
    box.hidden = false;
    loadNames()
      .then(load)
      .then(function () {
        if (run !== myRun) return;
        ready = true;
        height.release();
        render();
        focusFromLink();
        sb().rpc("is_admin").then(function (r) { if (run === myRun && r.data === true) { admin = true; render(); } }, function () {});
        subscribe();
      })
      .catch(function () {
        // tabela še ne obstaja → plošča je skrita
        if (run !== myRun || ready) return;
        height.release();
        box.hidden = true;
        box.innerHTML = "";
      });
  }

  function stop() {
    run++;
    if (channel && window.sb) window.sb.removeChannel(channel);
    channel = null;
    uid = null;
    people = {};
    log = [];
    known = {};
    adding = false;
    admin = false;
    ready = false;
    height.release();
    box.hidden = true;
    box.innerHTML = "";
  }

  /* ---------- Nastavitve → Dodatki: prikaz na domači strani ---------- */

  var SETTING = "beer_counter";
  var SHOWN_KEY = "beer-counter-shown"; // zadnje znano stanje, da se ob osvežitvi izriše takoj
  var addonsBtn = document.getElementById("addonsBtn");
  var addonsPanel = document.getElementById("addonsPanel");
  var beerToggle = document.getElementById("beerToggle");
  var session = null;
  var settingChannel = null;
  var enabled = null;    // null: nastavitev še ni prebrana
  var saving = false;

  function setEnabled(v) {
    enabled = v;
    if (beerToggle) beerToggle.setAttribute("aria-checked", String(v));
    try { localStorage.setItem(SHOWN_KEY, v ? "1" : "0"); } catch (e) {}
    if (v) start(session); else stop();
  }

  function readSetting() {
    if (!session || saving) return;
    var s = session;
    sb().from("hub_settings").select("enabled").eq("key", SETTING).maybeSingle().then(function (r) {
      if (session !== s || saving) return;
      // napaka: obdrži zadnje znano stanje
      if (!r.error) setEnabled(!r.data || r.data.enabled);
    }, function () {});
  }

  function signIn(s) {
    if (!s || !s.user || !window.sb) return;
    if (session && session.user.id === s.user.id) return;
    signOut();
    session = s;
    showAddons(window.PTOMSETU_ACCESS);
    var shown = false;
    try { shown = localStorage.getItem(SHOWN_KEY) === "1"; } catch (e) {}
    if (shown) start(session);
    readSetting();
    settingChannel = sb().channel("hub-settings-" + s.user.id)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "hub_settings", filter: "key=eq." + SETTING }, function (pl) {
        if (pl.new && !saving) setEnabled(pl.new.enabled);
      })
      .subscribe();
  }

  function signOut() {
    if (settingChannel && window.sb) window.sb.removeChannel(settingChannel);
    settingChannel = null;
    session = null;
    enabled = null;
    showAddons(null);
    stop();
  }

  // Samo za admina; prava zaščita je pravilo RLS na hub_settings.
  function showAddons(a) {
    if (!addonsBtn || !addonsPanel) return;
    addonsBtn.hidden = !(a && a.is_admin && !a.blocked);
    if (addonsBtn.hidden) {
      addonsPanel.hidden = true;
      addonsBtn.setAttribute("aria-expanded", "false");
    }
  }

  if (addonsBtn && addonsPanel && beerToggle) {
    addonsBtn.addEventListener("click", function () {
      addonsPanel.hidden = !addonsPanel.hidden;
      addonsBtn.setAttribute("aria-expanded", String(!addonsPanel.hidden));
    });
    beerToggle.addEventListener("click", function () {
      if (saving || enabled === null || !session) return;
      var s = session;
      var before = enabled;
      saving = true;
      setEnabled(!before);
      sb().from("hub_settings").update({ enabled: !before, updated_at: new Date().toISOString() })
        .eq("key", SETTING).select("key")
        .then(function (r) { return !r.error && r.data.length === 1; }, function () { return false; })
        .then(function (ok) {
          saving = false;
          if (ok || session !== s) return;
          setEnabled(before);
          toast("Nastavitve ni bilo mogoče shraniti.");
        });
    });
  }

  function refresh() { reload(); readSetting(); }
  window.addEventListener("pageshow", function (e) { if (e.persisted) refresh(); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden) refresh(); });
  setInterval(function () { if (ready && !document.hidden) render(); }, 60000); // „5 min“ → „6 min“

  document.addEventListener("ptomsetu:signed-in", function (e) { signIn(e.detail && e.detail.session); });
  document.addEventListener("ptomsetu:signed-out", signOut);
  document.addEventListener("ptomsetu:access", function (e) { showAddons(e.detail); });
  if (window.PTOMSETU_SESSION) signIn(window.PTOMSETU_SESSION);
  showAddons(window.PTOMSETU_SESSION ? window.PTOMSETU_ACCESS : null);
})();
