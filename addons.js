/* Nastavitve → Dodatki: stikala za funkcije na domači strani. Vklaplja jih admin,
   veljajo za vse (tabela hub_settings, supabase/020_hub_settings.sql).
   Funkcija se prijavi z HUB_ADDONS.register(ključ, idStikala, { on(session), off() });
   on in off se lahko pokličeta večkrat zapored. */
(function () {
  "use strict";

  var btn = document.getElementById("addonsBtn");
  var panel = document.getElementById("addonsPanel");
  var addons = {};
  var session = null;
  var channel = null;

  function shownKey(key) { return "hub-addon-" + key; }

  function set(a, v) {
    a.enabled = v;
    if (a.toggle) a.toggle.setAttribute("aria-checked", String(v));
    // zadnje znano stanje, da se plošča ob osvežitvi izriše takoj
    try { localStorage.setItem(shownKey(a.key), v ? "1" : "0"); } catch (e) {}
    if (v) a.on(session); else a.off();
  }

  function begin(a) {
    var shown = false;
    try { shown = localStorage.getItem(shownKey(a.key)) === "1"; } catch (e) {}
    if (shown) a.on(session);
  }

  function read() {
    if (!session) return;
    var s = session;
    window.sb.from("hub_settings").select("key, enabled").then(function (r) {
      if (session !== s || r.error) return; // napaka: obdrži zadnje znano stanje
      r.data.forEach(function (row) {
        var a = addons[row.key];
        if (a && !a.saving) set(a, row.enabled);
      });
    }, function () {});
  }

  function click(a) {
    if (a.saving || a.enabled === null || !session) return;
    var s = session;
    var before = a.enabled;
    a.saving = true;
    set(a, !before);
    window.sb.from("hub_settings").update({ enabled: !before, updated_at: new Date().toISOString() })
      .eq("key", a.key).select("key")
      .then(function (r) { return !r.error && r.data.length === 1; }, function () { return false; })
      .then(function (ok) {
        a.saving = false;
        if (ok || session !== s) return;
        set(a, before);
        toast("Nastavitve ni bilo mogoče shraniti.");
      });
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
    setTimeout(function () { t.classList.remove("is-visible"); }, 2600);
  }

  function each(fn) { Object.keys(addons).forEach(function (k) { fn(addons[k]); }); }

  // Samo za admina; prava zaščita je pravilo RLS na hub_settings.
  function showPanel(a) {
    if (!btn || !panel) return;
    btn.hidden = !(a && a.is_admin && !a.blocked);
    if (btn.hidden) {
      panel.hidden = true;
      btn.setAttribute("aria-expanded", "false");
    }
  }

  function signIn(s) {
    if (!s || !s.user || !window.sb) return;
    if (session && session.user.id === s.user.id) return;
    signOut();
    session = s;
    showPanel(window.PTOMSETU_ACCESS);
    each(begin);
    read();
    channel = window.sb.channel("hub-settings-" + s.user.id)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "hub_settings" }, function (pl) {
        var a = pl.new && addons[pl.new.key];
        if (a && !a.saving) set(a, pl.new.enabled);
      })
      .subscribe();
  }

  function signOut() {
    if (channel && window.sb) window.sb.removeChannel(channel);
    channel = null;
    session = null;
    showPanel(null);
    each(function (a) { a.enabled = null; a.off(); });
  }

  window.HUB_ADDONS = {
    register: function (key, toggleId, handlers) {
      var a = { key: key, toggle: document.getElementById(toggleId), on: handlers.on, off: handlers.off, enabled: null, saving: false };
      addons[key] = a;
      if (a.toggle) a.toggle.addEventListener("click", function () { click(a); });
      if (session) { begin(a); read(); }
    }
  };

  if (btn && panel) btn.addEventListener("click", function () {
    panel.hidden = !panel.hidden;
    btn.setAttribute("aria-expanded", String(!panel.hidden));
  });
  window.addEventListener("pageshow", function (e) { if (e.persisted) read(); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden) read(); });
  document.addEventListener("ptomsetu:signed-in", function (e) { signIn(e.detail && e.detail.session); });
  document.addEventListener("ptomsetu:signed-out", signOut);
  document.addEventListener("ptomsetu:access", function (e) { if (session) showPanel(e.detail); });
  if (window.PTOMSETU_SESSION) signIn(window.PTOMSETU_SESSION);
})();
