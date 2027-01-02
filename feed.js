/* Feed (feed.html): Shorts, videi in članki iz virov, ki si jih izbere uporabnik.
   Podatki: feed_list(), feed_sources, feed_subs (supabase/021_feed.sql);
   vire bere Edge Function `feed`. */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var main = $("fdMain"), note = $("fdNote"), rail = $("fdRail");
  if (!window.SUPABASE_URL || !window.supabase) { note.textContent = "Ni povezave. Poskusi znova, ko boš na spletu."; return; }
  var sb = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);

  var VIEWS = ["vse", "shorts", "video", "article", "viri"];
  var PAGE = 30;
  var EMPTY = { vse: "Tvoj feed je še prazen.", shorts: "Nimaš še kanalov s Shortsi.", video: "Nimaš še kanalov z videi.", article: "Nimaš še virov člankov." };
  var uid = null;
  var view = null;
  var token = 0;           // zavrže odgovore prejšnjega pogleda
  var sources = [];
  var subs = {};           // source_id → true
  var filter = null;       // izbrani vir v seznamu
  var category = null;     // izbrana zvrst med viri
  var stale = false;       // dodani viri, ki še niso prebrani

  function ic(p) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + "</svg>"; }
  var SPEAKER = '<path d="M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5z"/>';
  var ICON = {
    on: ic(SPEAKER + '<path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.4 18.4a9 9 0 0 0 0-12.8"/>'),
    off: ic(SPEAKER + '<path d="m22 9-6 6"/><path d="m16 9 6 6"/>'),
    chat: ic('<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>'),
    comments: ic('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M13 8H7"/><path d="M17 12H7"/>'),
    close: ic('<path d="M18 6 6 18M6 6l12 12"/>'),
    like: ic('<path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>'),
    open: ic('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>')
  };
  $("fdShare").innerHTML = ICON.chat;
  $("fdOpen").innerHTML = ICON.open;
  $("fdComments").innerHTML = ICON.comments;
  $("fdComClose").innerHTML = ICON.close;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function safe(url) { return /^https?:\/\//i.test(url || "") ? url : null; }
  function picture(src) {
    var img = el("img");
    img.alt = "";
    img.loading = "lazy";
    img.referrerPolicy = "no-referrer";
    img.onerror = function () { img.remove(); };
    img.src = src;
    return img;
  }
  function ago(iso) {
    var s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (s < 3600) return Math.max(1, Math.floor(s / 60)) + " min";
    if (s < 86400) return Math.floor(s / 3600) + " h";
    var d = new Date(iso);
    return d.getDate() + ". " + (d.getMonth() + 1) + ". " + (d.getFullYear() === new Date().getFullYear() ? "" : d.getFullYear());
  }
  function toast(text) {
    var t = document.querySelector(".toast");
    if (!t) { t = el("div", "toast"); document.body.appendChild(t); }
    t.textContent = text;
    t.classList.add("is-visible");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove("is-visible"); }, 2600);
  }
  function say(text, toSources) {
    note.textContent = text || "";
    note.hidden = !text;
    if (!toSources) return;
    note.appendChild(el("br"));
    var a = el("a", "", "Izberi vire");
    a.href = "#viri";
    a.addEventListener("click", function () { if (view !== "vse") setPart(view === "article" ? "article" : "tube"); });
    note.appendChild(a);
  }

  function share(it) {
    if (!it || !confirm("Pošljem vsem v klepet?\n\n" + it.title)) return;
    sb.from("chat_messages").insert({ body: it.title + "\n" + it.url }).then(function (r) {
      toast(r.error ? "Pošiljanje ni uspelo." : "Poslano v klepet.");
    }, function () { toast("Pošiljanje ni uspelo."); });
  }

  function invoke(body) {
    return sb.functions.invoke("feed", { body: body }).then(function (r) {
      if (r.error) throw r.error;
      return r.data || {};
    });
  }
  function list(kind, source, before, limit) {
    return sb.rpc("feed_list", { p_kind: kind, p_source: source, p_before: before, p_limit: limit }).then(function (r) {
      if (r.error) throw r.error;
      return r.data || [];
    });
  }
  function hasSubs(kind) { return sources.some(function (s) { return (kind === "vse" || s.kind === kind) && subs[s.id]; }); }

  /* ---------- Komentarji (Edge Function feed-comments) ---------- */

  var com = null;          // odprta plošča: { video, next, back }

  function showComments(it, button) {
    if (!it || com) return;
    com = { video: it.video_id, next: null, back: button };
    $("fdComOpen").href = "https://www.youtube.com/watch?v=" + it.video_id;
    $("fdComList").innerHTML = "";
    $("fdCom").hidden = false;
    history.pushState({ comments: true }, ""); // gumb nazaj na telefonu zapre ploščo
    $("fdComClose").focus();
    loadComments();
  }
  function hideComments() {
    if (!com) return;
    var b = com.back;
    com = null;
    $("fdCom").hidden = true;
    if (b && b.isConnected) b.focus({ preventScroll: true });
  }
  function loadComments() {
    var c = com, more = $("fdComMore"), msg = $("fdComNote");
    more.hidden = true;
    msg.textContent = "Nalagam …";
    sb.functions.invoke("feed-comments", { body: { video: c.video, page: c.next || "" } }).then(function (r) {
      if (r.error) throw r.error;
      if (com !== c) return;
      if (r.data.error) { msg.textContent = r.data.error; return; }
      r.data.comments.forEach(function (k) { $("fdComList").appendChild(comment(k)); });
      c.next = r.data.next;
      more.hidden = !c.next;
      msg.textContent = $("fdComList").children.length ? "" : "Komentarjev še ni.";
    }).catch(function () {
      if (com !== c) return;
      msg.textContent = "Komentarjev ni mogoče naložiti.";
      more.hidden = false;
    });
  }
  function comment(k) {
    var li = el("li"), name = k.author.replace(/^@/, "");
    var face = el("i", "fd-face", name.charAt(0).toUpperCase());
    face.setAttribute("aria-hidden", "true");
    if (k.avatar) face.appendChild(picture(k.avatar));
    li.appendChild(face);
    var d = el("div");
    d.appendChild(el("small", "", k.author + " · " + ago(k.at)));
    d.appendChild(el("p", "", k.text));
    if (k.likes || k.replies) {
      var foot = el("small", "fd-com-foot");
      if (k.likes) {
        var l = el("span");
        l.innerHTML = ICON.like;
        l.title = "Všečki";
        l.appendChild(document.createTextNode(k.likes.toLocaleString("sl")));
        foot.appendChild(l);
      }
      if (k.replies) foot.appendChild(el("span", "", "Odgovori: " + k.replies.toLocaleString("sl")));
      d.appendChild(foot);
    }
    li.appendChild(d);
    return li;
  }
  $("fdComMore").addEventListener("click", loadComments);
  $("fdComClose").addEventListener("click", function () { history.back(); });
  $("fdCom").addEventListener("click", function (e) { if (e.target === this) history.back(); });
  window.addEventListener("popstate", hideComments);
  document.addEventListener("keydown", function (e) { if (com && e.key === "Escape") history.back(); });

  /* ---------- Shorts ---------- */

  var SEEN_KEY = "feed-seen";
  var seen = [];
  try { seen = JSON.parse(localStorage.getItem(SEEN_KEY)) || []; } catch (e) {}
  var shorts = [];
  var startShort = null;
  var at = -1;
  var player = null, playerReady = false;
  var sound = false;
  var settle = null;

  // vsakič drugače, a novejši ostanejo bolj pri vrhu (l je urejen od najnovejšega)
  function shuffle(l) {
    return l.map(function (it, i) { return { it: it, key: i + Math.random() * l.length * .8 }; })
      .sort(function (a, b) { return a.key - b.key; })
      .map(function (x) { return x.it; });
  }

  /* Vrstni red videov, Shortsov in priporočil ob vsakem obisku: uteženo naključje (višje v l = več
     možnosti, a brez stalnega mesta), že prikazani padajo, viri oziroma razlogi se izmenjujejo. */
  var FORGET = 14 * 864e5; // po tem času brez prikaza se šteje kot nov

  // kolikokrat je naprava kaj že pokazala: ključ → [kolikokrat, kdaj nazadnje]
  function memory(storageKey) {
    var m = {};
    try { m = JSON.parse(localStorage.getItem(storageKey)) || {}; } catch (e) {}
    function valid(k) { return m[k] && Date.now() - m[k][1] < FORGET; }
    return {
      times: function (k) { return valid(k) ? m[k][0] : 0; },
      count: function (keys) {
        keys.forEach(function (k) { m[k] = [(valid(k) ? m[k][0] : 0) + 1, Date.now()]; });
        Object.keys(m).forEach(function (k) { if (!valid(k)) delete m[k]; });
        try { localStorage.setItem(storageKey, JSON.stringify(m)); } catch (e) {}
      }
    };
  }
  // drop: koliko možnosti izgubi zadnji v l (0–1)
  function draw(l, keyOf, mem, drop) {
    return l.map(function (p, i) {
      var weight = Math.pow(1 - drop * i / l.length, 2) * Math.pow(.5, Math.min(mem.times(keyOf(p)), 6));
      return { p: p, key: Math.pow(Math.random(), 1 / weight) };
    }).sort(function (a, b) { return b.key - a.key; }).map(function (x) { return x.p; });
  }
  // priporočila: razlogi se strogo izmenjujejo
  function rank(l, keyOf, groupOf, mem, drop) {
    var groups = {}, order = [], out = [];
    draw(l, keyOf, mem, drop).forEach(function (p) {
      var g = groupOf(p);
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push(p);
    });
    while (out.length < l.length) order.forEach(function (g) { if (groups[g].length) out.push(groups[g].shift()); });
    return out;
  }
  /* Objave: isti vir ne pride znova v naslednjih dveh, če je drug med prvimi 8 na vrsti. Strogo izmenjevanje
     bi vir z eno samo staro objavo vedno postavilo na vrh. */
  function rankPosts(l, keyOf) {
    var rest = draw(l, keyOf, clips, .9), out = [];
    function next(gap) {
      var last = out.slice(-gap).map(function (p) { return p.source_id; });
      for (var i = 0; i < Math.min(8, rest.length); i++) if (last.indexOf(rest[i].source_id) < 0) return i;
      return -1;
    }
    while (rest.length) {
      var i = out.length ? next(2) : 0;
      if (i < 0) i = next(1);
      out.push(rest.splice(Math.max(i, 0), 1)[0]);
    }
    return out;
  }

  var clips = memory("feed-clips-shown"); // objave: prikazana je, ko jo uporabnik vidi (watchCard, Shorts: ko se predvaja)
  function rankClips(l) { return rankPosts(l, function (i) { return i.video_id; }); }
  function rankArticles(l) { return rankPosts(l, function (i) { return i.id; }); }
  // Shorts: v zavihku Shorts še neogledani najprej
  function mix(items) {
    var was = {};
    seen.forEach(function (v) { was[v] = true; });
    return rankClips(items.filter(function (i) { return !was[i.video_id]; }))
      .concat(rankClips(items.filter(function (i) { return was[i.video_id]; })));
  }

  /* Dva predvajalnika: sprednji igra, zadnji ima naslednji Short že naložen in ustavljen na
     začetku. Ob potegu se zamenjata, zato video steče brez čakanja. player/playerReady = sprednji. */
  var slots = [];
  var front = null;

  function back() { return slots[0] === front ? slots[1] : slots[0]; }
  function makePlayer() {
    if (slots.length || !window.YT || !window.YT.Player) return;
    slots = [0, 1].map(function () {
      var s = { box: el("div"), ready: false, id: null };
      var target = el("div");
      s.box.appendChild(target);
      $("fdPlayer").appendChild(s.box);
      s.p = new window.YT.Player(target, {
        host: "https://www.youtube-nocookie.com",
        playerVars: { autoplay: 1, mute: 1, controls: 0, playsinline: 1, rel: 0, fs: 0, disablekb: 1, iv_load_policy: 3, origin: location.origin },
        events: {
          onReady: function () {
            s.ready = true;
            if (s !== front) { if (playerReady && player.getPlayerState() === 1) preload(); return; }
            playerReady = true;
            if (view === "shorts" && at >= 0) play();
          },
          onStateChange: function (e) { changed(s, e.data); },
          onError: function () { if (s === front) failed(); else s.id = null; }
        }
      });
      return s;
    });
    bringUp(slots[0]);
  }
  function bringUp(s) {
    front = s;
    player = s.p;
    playerReady = s.ready;
    slots.forEach(function (x) { x.box.classList.toggle("is-front", x === s); });
  }
  function changed(s, state) {
    if (s !== front) { // prednalaganje: ko steče, je naložen → ustavi na začetku
      if (state === 1) { s.p.pauseVideo(); s.p.seekTo(0, true); }
      return;
    }
    if (state === 1) {
      if (view !== "shorts") { player.pauseVideo(); return; }
      live(true);
      preload(); // šele zdaj, da naslednji ne upočasni trenutnega
    }
    if (state === 0) { player.seekTo(0); player.playVideo(); } // ponavljaj
  }
  function preload() {
    var s = back(), next = shorts[at + 1];
    if (!s.ready || !next || s.id === next.video_id || saver) return;
    s.id = next.video_id;
    s.p.mute();
    s.p.loadVideoById(next.video_id);
  }
  function loadApi() {
    if (window.YT && window.YT.Player) { makePlayer(); return; }
    if (loadApi.done) return;
    loadApi.done = true;
    window.onYouTubeIframeAPIReady = makePlayer;
    var s = el("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = function () { loadApi.done = false; toast("YouTube predvajalnika ni mogoče naložiti."); };
    document.head.appendChild(s);
  }

  function live(on) {
    Array.prototype.forEach.call(rail.children, function (s, i) { s.classList.toggle("is-live", on && i === at); });
  }
  function failed() {
    var s = rail.children[at];
    if (!s) return;
    live(false);
    if (!s.querySelector("p")) s.appendChild(el("p", "", "Tega videa ni mogoče predvajati tukaj. Odpri ga v YouTube ali podrsaj naprej."));
  }
  function play() {
    var it = shorts[at];
    if (!it || !playerReady) return;
    var s = back(), loaded = s.ready && s.id === it.video_id;
    if (loaded) { player.pauseVideo(); bringUp(s); }
    if (sound) player.unMute(); else player.mute();
    if (loaded) player.playVideo();
    else { front.id = it.video_id; player.loadVideoById(it.video_id); }
    clips.count([it.video_id]);
    seen = seen.filter(function (v) { return v !== it.video_id; }).concat(it.video_id).slice(-600);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch (e) {}
  }
  function pause() { if (playerReady) player.pauseVideo(); }

  function show(i) {
    if (i === at || !shorts[i]) return;
    at = i;
    var it = shorts[i];
    live(false);
    $("fdTitle").textContent = it.title;
    $("fdSource").textContent = it.source + " · " + ago(it.published_at);
    $("fdOpen").href = safe(it.url) || "https://www.youtube.com/";
    play();
  }
  function setSound(v) {
    sound = v;
    var b = $("fdSound");
    b.innerHTML = v ? ICON.on : ICON.off;
    b.setAttribute("aria-pressed", String(v));
    b.title = v ? "Izklopi zvok" : "Vklopi zvok";
    b.setAttribute("aria-label", b.title);
    if (playerReady) { if (v) player.unMute(); else player.mute(); }
    if (playing) { tellClip(v ? "unMute" : "mute"); soundButton(); }
  }
  setSound(false);

  function go(i) {
    i = Math.max(0, Math.min(shorts.length - 1, i));
    rail.scrollTo({ top: i * rail.clientHeight, behavior: "smooth" });
  }
  rail.addEventListener("scroll", function () {
    live(false);
    clearTimeout(settle);
    settle = setTimeout(function () {
      if (view !== "shorts" || !rail.clientHeight) return;
      var i = Math.round(rail.scrollTop / rail.clientHeight);
      if (i !== at) show(i);
      else if (playerReady && player.getPlayerState() === 1) live(true);
    }, 110);
  });
  rail.addEventListener("click", function () {
    if (!playerReady) return;
    if (player.getPlayerState() !== 1) player.playVideo();
    else if (!sound) setSound(true); // prvi tap vklopi zvok, naslednji ustavi
    else player.pauseVideo();
  });
  window.addEventListener("resize", function () {
    if (view === "shorts" && at >= 0) rail.scrollTop = at * rail.clientHeight;
  });
  document.addEventListener("keydown", function (e) {
    if (com || view !== "shorts" || !shorts.length || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest && e.target.closest("button, a") && (e.key === " " || e.key === "Enter")) return;
    if (e.key === "ArrowDown" || e.key === "PageDown") go(at + 1);
    else if (e.key === "ArrowUp" || e.key === "PageUp") go(at - 1);
    else if (e.key === "m") setSound(!sound);
    else if (e.key === " " && playerReady) { if (player.getPlayerState() === 1) player.pauseVideo(); else player.playVideo(); }
    else return;
    e.preventDefault();
  });
  document.addEventListener("visibilitychange", function () { if (document.hidden) pause(); });
  $("fdSound").addEventListener("click", function () { setSound(!sound); });
  $("fdShare").addEventListener("click", function () { share(shorts[at]); });
  $("fdComments").addEventListener("click", function () { showComments(shorts[at], this); });

  function renderShorts(items) {
    shorts = mix(items.filter(function (i) { return /^[\w-]{11}$/.test(i.video_id || ""); }));
    if (startShort) { // izbran v zavihku Vse → najprej ta
      var first = startShort;
      startShort = null;
      shorts = [first].concat(shorts.filter(function (i) { return i.video_id !== first.video_id; }));
    }
    rail.innerHTML = "";
    at = -1;
    shorts.forEach(function (it) {
      var s = el("div", "fd-slide");
      s.appendChild(picture("https://i.ytimg.com/vi/" + it.video_id + "/hqdefault.jpg"));
      rail.appendChild(s);
    });
    $("fdShorts").hidden = !shorts.length;
    main.classList.toggle("is-shorts", !!shorts.length);
    if (!shorts.length) { say("Shortsov še ni. Poskusi znova čez nekaj minut."); return; }
    say("");
    rail.scrollTop = 0;
    loadApi();
    makePlayer();
    show(0);
  }

  /* ---------- Videi in članki ---------- */

  var items = [];

  /* Samodejno predvajanje: igra en sam video, tisti, ki je na zaslonu (brez zvoka, dokler ga
     uporabnik ne vklopi; brskalniki drugega ne dovolijo). Pogled Naslovi in varčevanje s podatki: samo na klik. */
  var playing = null;      // { card, frame, hand }
  var pickTimer = null;
  var saver = !!(navigator.connection && navigator.connection.saveData);

  var YT_ORIGIN = "https://www.youtube-nocookie.com";
  function post(msg) { playing.frame.contentWindow.postMessage(JSON.stringify(msg), YT_ORIGIN); }
  function tellClip(cmd, args) { post({ event: "command", func: cmd, args: args || [] }); }

  /* Predvajalnik je viden samo, kadar video teče, sicer je čezenj sličica (brez YouTubovih
     gumbov). Shorts ponavljamo sami, ker parameter playlist doda gumba naprej in nazaj. */
  function follow(p) {
    p.frame.addEventListener("load", function () {
      var tries = 0;
      (function hello() {
        if (playing !== p || p.heard) return;
        // predvajalnik se ne oglaša → raje pokaži video kot sličico
        if (tries++ > 12) { p.frame.classList.add("is-live"); return; }
        post({ event: "listening", id: 1, channel: "widget" });
        tellClip("addEventListener", ["onStateChange"]);
        setTimeout(hello, 300);
      })();
    });
  }
  window.addEventListener("message", function (e) {
    if (!playing || e.origin !== YT_ORIGIN || e.source !== playing.frame.contentWindow) return;
    var d;
    try { d = JSON.parse(e.data); } catch (err) { return; }
    var state = d.event === "onStateChange" ? d.info : d.info && d.info.playerState;
    if (typeof state !== "number") return;
    playing.heard = true;
    playing.state = state;
    if (state === 1) playing.frame.classList.add("is-live");
    else if (state !== 3) playing.frame.classList.remove("is-live");
    if (state === 0 && playing.card._clip.short) { tellClip("seekTo", [0, true]); tellClip("playVideo"); }
  });
  function soundButton() {
    var b = playing.card.querySelector(".fd-sound");
    b.innerHTML = sound ? ICON.on : ICON.off;
    b.title = sound ? "Izklopi zvok" : "Vklopi zvok";
    b.setAttribute("aria-label", b.title);
  }
  // uporabnik ga je zagnal ali upravljal sam
  function byHand() { return !!playing && playing.hand; }
  function stop() {
    if (!playing) return;
    playing.card.classList.remove("is-playing");
    playing.frame.remove();
    playing = null;
  }
  function start(c, hand) {
    stop();
    var clip = c._clip, f = el("iframe");
    f.src = "https://www.youtube-nocookie.com/embed/" + clip.id + "?autoplay=1&playsinline=1&rel=0&enablejsapi=1&mute=" + (sound ? 0 : 1) +
      "&origin=" + encodeURIComponent(location.origin) + "&controls=0&disablekb=1&fs=0&iv_load_policy=3";
    f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    f.allowFullscreen = true;
    f.title = clip.title;
    f.referrerPolicy = "strict-origin-when-cross-origin";
    playing = { card: c, frame: f, hand: hand };
    follow(playing);
    clip.pic.appendChild(f);
    c.classList.add("is-playing");
    soundButton();
  }
  // vidni delež sličice (0–1)
  function onScreen(c, box) {
    var r = c._clip.pic.getBoundingClientRect();
    if (!r.height) return 0;
    return Math.max(0, Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top)) / Math.min(r.height, box.height);
  }
  function pick() {
    if (document.hidden || (view !== "vse" && view !== "video")) return;
    var box = main.getBoundingClientRect();
    if (playing) {
      if (onScreen(playing.card, box) >= (byHand() ? .25 : .6)) return;
      stop();
    }
    if (saver || (view === "vse" && layout === "titles")) return;
    var best = null, bestOff = Infinity, mid = box.top + box.height / 2;
    Array.prototype.forEach.call(document.querySelectorAll("#fdList .is-clip"), function (c) {
      if (onScreen(c, box) < .6) return;
      var r = c._clip.pic.getBoundingClientRect(), off = Math.abs(r.top + r.height / 2 - mid);
      if (off < bestOff) { best = c; bestOff = off; }
    });
    if (best) start(best, false);
  }
  function pickSoon() { clearTimeout(pickTimer); pickTimer = setTimeout(pick, 200); }
  main.addEventListener("scroll", pickSoon, { passive: true });
  window.addEventListener("resize", pickSoon);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) pickSoon();
    else if (byHand()) tellClip("pauseVideo");
    else stop();
  });

  // objavo štej kot prikazano enkrat na izris, ko je večji del na zaslonu
  var eyes = window.IntersectionObserver && new IntersectionObserver(function (l) {
    var now = l.filter(function (e) { return e.isIntersecting; }).map(function (e) { return e.target; });
    now.forEach(function (c) { eyes.unobserve(c); });
    if (now.length) clips.count(now.map(function (c) { return c._key; }));
  }, { threshold: .6 });
  function watchCard(c, it) {
    c._key = it.kind === "article" ? it.id : it.video_id;
    if (eyes && c._key) eyes.observe(c);
  }

  function card(it) {
    var c = el("article", "fd-card");
    var url = safe(it.url);
    var video = it.kind === "video" && /^[\w-]{11}$/.test(it.video_id || "");
    var short = it.kind === "shorts" && /^[\w-]{11}$/.test(it.video_id || "");
    var m = el(video ? "button" : "a", "fd-card-main");
    if (video) m.type = "button";
    else if (short) {
      m.href = "#shorts";
      m.addEventListener("click", function () { startShort = it; });
    }
    else if (url) { m.href = url; m.target = "_blank"; m.rel = "noopener noreferrer"; }
    if (it.image || video || short) {
      m.classList.add("has-pic");
      var pic = el("span", "fd-pic");
      pic.appendChild(picture(video || short ? "https://i.ytimg.com/vi/" + it.video_id + "/hqdefault.jpg" : it.image));
      if (view === "vse" && it.kind !== "article") pic.appendChild(el("span", "fd-kind", short ? "Shorts" : "Video"));
      m.appendChild(pic);
      if (video || short) {
        c.classList.add("is-clip");
        if (short) c.classList.add("is-short");
        c._clip = { id: it.video_id, title: it.title, short: short, pic: pic };
      }
      if (video) m.addEventListener("click", function () {
        if (playing && playing.card === c) { // kot pri Shorts: prvi klik vklopi zvok, naslednji ustavi
          playing.hand = true;
          if (playing.heard && playing.state !== 1) tellClip("playVideo");
          else if (!sound) setSound(true);
          else tellClip("pauseVideo");
          return;
        }
        setSound(true); // klik pomeni, da ga želi slišati
        start(c, true);
      });
    }
    m.appendChild(el("b", "", it.title));
    if (!video && !short && it.summary) m.appendChild(el("span", "fd-sum", it.summary));
    c.appendChild(m);
    if (it.why) c.appendChild(whyRow(it));
    var meta = el("div", "fd-meta");
    var src = sources.filter(function (s) { return s.id === it.source_id; })[0];
    meta.appendChild(faceOf(it.source, it.face || (src && src.image)));
    var from = el("span"), when = el("small");
    from.appendChild(el("b", "", it.source));
    if (video || short) when.appendChild(el("span", "fd-kind-text", (short ? "Shorts" : "Video") + " · "));
    when.appendChild(document.createTextNode(ago(it.published_at)));
    from.appendChild(when);
    meta.appendChild(from);
    if (video || short) {
      var snd = el("button", "fd-ic fd-sound");
      snd.type = "button";
      snd.addEventListener("click", function () { setSound(!sound); });
      meta.appendChild(snd);
      var out = el("a", "fd-ic fd-out");
      out.href = url || "https://www.youtube.com/watch?v=" + it.video_id;
      out.target = "_blank";
      out.rel = "noopener noreferrer";
      out.innerHTML = ICON.open;
      out.title = "Odpri v YouTube";
      out.setAttribute("aria-label", "Odpri v YouTube: " + it.title);
      meta.appendChild(out);
      var talk = el("button", "fd-ic");
      talk.type = "button";
      talk.innerHTML = ICON.comments;
      talk.title = "Komentarji";
      talk.setAttribute("aria-label", "Komentarji: " + it.title);
      talk.addEventListener("click", function () { showComments(it, talk); });
      meta.appendChild(talk);
    }
    var b = el("button", "fd-ic");
    b.type = "button";
    b.innerHTML = ICON.chat;
    b.title = "Pošlji v klepet";
    b.setAttribute("aria-label", "Pošlji v klepet: " + it.title);
    b.addEventListener("click", function () { share(it); });
    meta.appendChild(b);
    c.appendChild(meta);
    return c;
  }

  /* Pogledi zavihka Vse: isti vnosi, drugačen slog (feed.css, .fd-list.is-*) */
  var LAYOUTS = [
    ["list", "Seznam", '<path d="M3 5h.01"/><path d="M3 12h.01"/><path d="M3 19h.01"/><path d="M8 5h13"/><path d="M8 12h13"/><path d="M8 19h13"/>'],
    ["big", "Veliko", '<rect x="3" y="4" width="18" height="16" rx="2"/>'],
    ["grid", "Kartice", '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>'],
    ["titles", "Naslovi", '<path d="M3 6h18"/><path d="M3 12h18"/><path d="M3 18h18"/>']
  ];
  var layout = "list";
  try {
    var saved = localStorage.getItem("feed-layout");
    if (LAYOUTS.some(function (l) { return l[0] === saved; })) layout = saved;
  } catch (e) {}
  LAYOUTS.forEach(function (l) {
    var b = el("button");
    b.innerHTML = ic(l[2]);
    b.title = l[1];
    b.setAttribute("aria-label", l[1]);
    b.type = "button";
    b.dataset.layout = l[0];
    b.addEventListener("click", function () {
      layout = l[0];
      try { localStorage.setItem("feed-layout", layout); } catch (e) {}
      stop();
      applyLayout(true);
      pickSoon();
    });
    $("fdLayout").appendChild(b);
  });
  function applyLayout(mixed) {
    $("fdLayout").hidden = $("fdRandom").hidden = !mixed;
    $("fdList").className = "fd-list" + (mixed ? " is-" + layout : "");
    Array.prototype.forEach.call($("fdLayout").children, function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.layout === layout));
    });
  }

  function renderFilter(kind) {
    var box = $("fdFilter");
    box.innerHTML = "";
    var mine = sources.filter(function (s) { return s.kind === kind && subs[s.id]; });
    box.hidden = mine.length < 2;
    [{ id: null, title: "Vse" }].concat(mine).forEach(function (s) {
      var b = el("button", "", s.title);
      b.type = "button";
      b.setAttribute("aria-pressed", String(filter === s.id));
      b.addEventListener("click", function () { filter = s.id; renderFilter(kind); loadList(kind); });
      box.appendChild(b);
    });
  }
  // Videi vseh kanalov: vsakič drugačno zaporedje; en sam kanal in članki: od najnovejšega
  function mixedKind(kind) { return kind === "video" && !filter; }
  function pageSize(kind) { return mixedKind(kind) ? PAGE * 2 : PAGE; } // več videov, da je kaj mešati
  function arrange(kind, l) { return mixedKind(kind) ? rankClips(l) : l; }

  function renderList(add, all) {
    var box = $("fdList");
    if (!add) { stop(); if (eyes) eyes.disconnect(); box.innerHTML = ""; }
    if (!add) listed = 0;
    (add || all || items).forEach(function (it) {
      var c = card(it);
      box.appendChild(c);
      watchCard(c, it);
      if (++listed % TIP_EVERY === 0 && tipsOn()) box.appendChild(tip());
    });
    pickSoon();
  }
  // ogrodje kartic, dokler ni podatkov (Shorts imajo svoj zaslon)
  function skeleton(v) {
    if (v === "shorts" || v === "viri" || !hasSubs(v)) return;
    $("fdFilter").hidden = $("fdMore").hidden = true;
    applyLayout(v === "vse");
    var box = $("fdList");
    box.innerHTML = "";
    for (var n = 0; n < 6; n++) {
      var s = el("div", "fd-skel");
      s.setAttribute("aria-hidden", "true");
      for (var k = 0; k < 3; k++) s.appendChild(el("i"));
      box.appendChild(s);
    }
    $("fdListView").hidden = false;
    say("");
  }
  function loadList(kind) {
    var t = ++token;
    applyLayout(false);
    return list(kind, filter, null, pageSize(kind)).then(function (r) {
      if (t !== token) return;
      items = r;
      $("fdListView").hidden = false;
      $("fdMore").hidden = r.length < pageSize(kind);
      renderList(null, arrange(kind, r));
      say(r.length ? "" : "Tu še ni ničesar. Poskusi znova čez nekaj minut.");
    });
  }

  /* Vse: novice izhajajo pogosteje kot videi, zato vsako vrsto beremo posebej in jih izmenjujemo.
     Vsaka vrsta ima zalogo, ki se ob vsakem odprtju premeša na novo. */
  var PART = { article: 42, shorts: 32, video: 32 };
  // Vrsta naslednje objave je naključna, pogostejša je tista z več naročenimi viri; nikoli tri enake zapored.
  function drawKind(before) {
    var n = before.length, sum = 0;
    var kinds = Object.keys(PART).filter(function (k) { return pool[k].length; });
    var free = kinds.filter(function (k) { return n < 2 || before[n - 1] !== k || before[n - 2] !== k; });
    var w = (free.length ? free : kinds).map(function (k) {
      var from = sources.filter(function (s) { return s.kind === k && subs[s.id]; }).length;
      return { k: k, to: sum += Math.max(1, Math.min(4, from)) };
    });
    var r = Math.random() * sum;
    return w.filter(function (x) { return r < x.to; })[0].k;
  }
  var cursor = {};         // vrsta → datum zadnjega prebranega, null = začetek, false = konec
  var pool = {};           // vrsta → prebrani, še neprikazani vnosi

  function nextMixed() {
    var t = token, tr = trail;
    var kinds = Object.keys(PART).filter(function (k) { return cursor[k] !== false && pool[k].length < PAGE / 2; });
    var reads = kinds.map(function (k) { return list(k, null, cursor[k] || null, PART[k]); });
    return Promise.all(reads.concat(tr ? wander(tr) : [])).then(function (r) {
      if (t !== token) return [];
      kinds.forEach(function (k, i) {
        cursor[k] = r[i].length < PART[k] ? false : r[i][r[i].length - 1].published_at;
        pool[k] = pool[k].concat(k === "article" ? rankArticles(r[i]) : k === "shorts" ? mix(r[i]) : rankClips(r[i]));
      });
      var out = [], drawn = [], extra = tr ? tr.items : [];
      var left = pool.article.length + pool.shorts.length + pool.video.length;
      var size = Math.min(PAGE, left + extra.length);
      while (out.length < size) {
        if (extra.length && (out.length % 3 === 2 || !left)) { out.push(extra.shift()); continue; } // vsaka tretja je naključna
        var k = drawKind(drawn);
        drawn.push(k);
        out.push(pool[k].shift());
        left--;
      }
      return out;
    });
  }
  function hasMore() { return !!trail && (!trail.done || trail.items.length > 0) || Object.keys(PART).some(function (k) { return cursor[k] !== false || pool[k].length; }); }

  /* »Pokaži tudi naključno«: med svoje objave vmeša videe in Shorts kanalov, ki jih uporabnik ne
     spremlja (Edge Function feed-explore): najprej sorodnih naročenim, nato še priljubljenih in iz izbora. */
  var BATCH = 8;           // kanalov na klic
  var random = false;
  try { random = localStorage.getItem("feed-random") === "1"; } catch (e) {}
  var trail = null;        // { queue: predlogi, items: prebrano, done, busy, wait }
  var patience = 3500;     // toliko ms seznam čaka na naključne; zamudniki pridejo na naslednjo stran

  function wander(tr) {
    if (tr.done || tr.items.length >= PAGE / 3) return Promise.resolve();
    if (!tr.busy) tr.busy = walk(tr).catch(function () {
      tr.done = true;
      if (tr === trail) toast("Naključnih vsebin trenutno ni.");
    }).then(function () { tr.busy = null; });
    return Promise.race([tr.busy, new Promise(function (ok) { setTimeout(ok, tr.wait); })]);
  }
  function walk(tr) {
    return (tr.queue ? Promise.resolve(tr.queue) : route()).then(function (q) {
      tr.queue = q;
      var why = {}, batch = q.splice(0, BATCH).filter(function (p) { return !followed(p); });
      if (!batch.length) {
        if (q.length) return walk(tr);
        tr.done = true;
        return;
      }
      var face = {};
      batch.forEach(function (p) { why[p.channel] = p.note; face[p.channel] = p.image; });
      return sb.functions.invoke("feed-explore", { body: { channels: Object.keys(why) } }).then(function (r) {
        if (r.error) throw r.error;
        var l = r.data.items.sort(function (a, b) { return a.published_at < b.published_at ? 1 : -1; });
        l.forEach(function (it) { it.why = why[it.source_id]; it.face = face[it.source_id]; });
        tr.items = tr.items.concat(rankClips(l));
        tr.done = !q.length;
        if (!l.length && q.length) return walk(tr);
      });
    });
  }
  // vrstni red kanalov: najprej en klic samo sorodnih, potem mešano
  function route() {
    return farPicks().then(function (far) {
      var near = weave({ near: far.near, top: [] }, []), have = {};
      var first = near.slice(0, BATCH);
      first.forEach(function (p) { have[p.channel] = true; });
      return first.concat(weave({ near: near.slice(BATCH), top: far.top }, catalogPicks())
        .filter(function (p) { return p.channel && !have[p.channel]; }));
    });
  }
  // predlogi se čez dan malo spremenijo, zato si jih naprava zapomni (prvi prikaz je hitrejši)
  function farPicks() {
    var KEY = "feed-far", old = null;
    try { old = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
    if (old && old.uid === uid && Date.now() - old.at < 6 * 36e5) return Promise.resolve(old.far);
    return fetchPicks().then(function (far) {
      if (far.near.length) try { localStorage.setItem(KEY, JSON.stringify({ uid: uid, at: Date.now(), far: far })); } catch (e) {}
      return far;
    });
  }
  // zakaj je naključna objava tu, in gumb za sledenje kanalu
  function whyRow(it) {
    var row = el("div", "fd-why");
    row.appendChild(el("span", "", it.why));
    var b = el("button", "fd-chip", "Sledi");
    b.type = "button";
    function done() { b.textContent = "Sledim"; b.setAttribute("aria-pressed", "true"); b.disabled = true; }
    b.setAttribute("aria-label", "Sledi kanalu " + it.source + " (" + KIND[it.kind] + ")");
    b.addEventListener("click", function () {
      if (adding) return;
      b.textContent = "Dodajam …";
      add("https://www.youtube.com/channel/" + it.source_id, it.kind).then(function (ok) {
        if (ok) done(); else { b.textContent = "Sledi"; toast("Dodajanje ni uspelo."); }
      });
    });
    row.appendChild(b);
    return row;
  }
  $("fdRandom").setAttribute("aria-pressed", String(random));
  $("fdRandom").addEventListener("click", function () {
    var b = this;
    random = !random;
    try { localStorage.setItem("feed-random", random ? "1" : "0"); } catch (e) {}
    b.setAttribute("aria-pressed", String(random));
    b.disabled = true;
    if (random) { patience = 12000; $("fdRandomText").textContent = "Nalagam …"; } // ob vklopu počakaj, da se učinek vidi
    loadMixed().catch(function () { toast("Feeda ni mogoče naložiti."); }).then(function () {
      b.disabled = false;
      $("fdRandomText").textContent = "Pokaži tudi naključno";
    });
  });

  function loadMixed() {
    var t = ++token;
    cursor = { article: null, shorts: null, video: null };
    pool = { article: [], shorts: [], video: [] };
    trail = random ? { queue: null, items: [], done: false, busy: null, wait: patience } : null;
    patience = 3500;
    $("fdFilter").hidden = true;
    applyLayout(true);
    return nextMixed().then(function (r) {
      if (t !== token) return;
      items = r;
      $("fdListView").hidden = false;
      $("fdMore").hidden = !hasMore();
      renderList();
      say(items.length ? "" : "Tu še ni ničesar. Poskusi znova čez nekaj minut.");
    });
  }
  function moreMixed(b) {
    var t = token;
    b.disabled = true;
    nextMixed().then(function (r) {
      if (t !== token) return;
      b.hidden = !hasMore();
      renderList(r);
    }).catch(function () { toast("Starejših ni mogoče naložiti."); }).then(function () { b.disabled = false; });
  }

  $("fdMore").addEventListener("click", function () {
    if (view === "vse") { moreMixed(this); return; }
    var t = token, b = this, last = items[items.length - 1];
    if (!last) return;
    b.disabled = true;
    list(view, filter, last.published_at, pageSize(view)).then(function (r) {
      if (t !== token) return;
      items = items.concat(r); // po datumu, ker je zadnji vnos meja za starejše
      b.hidden = r.length < pageSize(view);
      renderList(arrange(view, r));
    }).catch(function () { toast("Starejših ni mogoče naložiti."); }).then(function () { b.disabled = false; });
  });

  /* ---------- Viri ---------- */

  var KIND = { shorts: "Shorts", video: "Videi" };

  function loadSources() {
    return Promise.all([
      sb.from("feed_sources").select("id, kind, title, category, channel_id, featured, feed_url, image").order("title"),
      sb.from("feed_subs").select("source_id, created_at")
    ]).then(function (r) {
      if (r[0].error) throw r[0].error;
      if (r[1].error) throw r[1].error;
      sources = r[0].data;
      subs = {};
      r[1].data.forEach(function (s) { subs[s.source_id] = true; });
      noteStart(r[1].data);
    });
  }

  function toggleSub(s, btn) {
    var want = !subs[s.id];
    btn.disabled = true;
    var q = want ? sb.from("feed_subs").insert({ source_id: s.id })
      : sb.from("feed_subs").delete().eq("source_id", s.id).eq("user_id", uid);
    q.then(function (r) { return !r.error; }, function () { return false; }).then(function (ok) {
      btn.disabled = false;
      if (!ok) { toast("Spremembe ni bilo mogoče shraniti."); return; }
      if (want) { subs[s.id] = true; stale = true; } else delete subs[s.id];
      chip(s, btn);
    });
  }
  function chip(s, btn) {
    var on = !!subs[s.id];
    btn.textContent = KIND[s.kind] || (on ? "Naročeno" : "Naroči");
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", s.title + ": " + (KIND[s.kind] || "članki"));
  }

  // okrogla slika vira; črka, če slike ni
  function faceOf(title, image) {
    var face = el("i", "fd-face", title.trim().charAt(0).toUpperCase());
    face.setAttribute("aria-hidden", "true");
    if (safe(image)) face.appendChild(picture(image));
    return face;
  }
  function rowBase(title, sub, image) {
    var li = el("li");
    li.appendChild(faceOf(title, image));
    var name = el("span", "", title);
    name.appendChild(el("small", "", sub));
    li.appendChild(name);
    li.appendChild(el("div"));
    return li;
  }
  // vrstica vira; YouTube kanal ima v njej dva gumba (Shorts, Videi)
  function sourceRow(l) {
    l.sort(function (a, b) { return a.kind < b.kind ? -1 : 1; });
    var host = "YouTube";
    if (!l[0].channel_id) { try { host = new URL(l[0].feed_url).hostname.replace(/^(www|img|feeds|static)\./, ""); } catch (e) { host = ""; } }
    var li = rowBase(l[0].title, host, l[0].image);
    if (l[0].channel_id) channelChips(li, l[0].title, l[0].channel_id, l);
    else li.lastChild.appendChild(subChip(l[0]));
    return li;
  }
  function subChip(s) {
    var b = el("button", "fd-chip");
    b.type = "button";
    chip(s, b);
    b.addEventListener("click", function () { toggleSub(s, b); });
    return b;
  }
  // Shorts in Videi vedno ločeno; vir, ki ga še nimamo, se ob kliku najprej doda
  function channelChips(li, title, channel, known) {
    ["shorts", "video"].forEach(function (kind) {
      var s = known.filter(function (x) { return x.kind === kind; })[0];
      if (s) { li.lastChild.appendChild(subChip(s)); return; }
      li.lastChild.appendChild(addChip(KIND[kind], title, "https://www.youtube.com/channel/" + channel, kind));
    });
  }
  function addChip(text, title, url, kind) {
    var b = el("button", "fd-chip", text);
    b.type = "button";
    b.setAttribute("aria-pressed", "false");
    b.setAttribute("aria-label", title + ": " + text);
    b.addEventListener("click", function () {
      if (adding) return;
      b.textContent = "Dodajam …";
      add(url, kind).then(function (ok) { if (!ok) b.textContent = text; });
    });
    return b;
  }

  /* YouTube kanali in strani s članki se naročajo ločeno; izbira velja za izbor in Priporočeno */
  var part = "tube";
  try { if (localStorage.getItem("feed-part") === "article") part = "article"; } catch (e) {}
  function inPart(channel) { return (part === "tube") === !!channel; }
  function setPart(p) {
    if (p !== part) { part = p; category = null; shownPicks = SUGGEST; }
    try { localStorage.setItem("feed-part", p); } catch (e) {}
  }
  Array.prototype.forEach.call($("fdPart").children, function (b) {
    b.addEventListener("click", function () {
      setPart(b.dataset.part);
      renderSources();
      renderSuggest();
    });
  });

  function renderSources() {
    Array.prototype.forEach.call($("fdPart").children, function (b) { b.setAttribute("aria-pressed", String(b.dataset.part === part)); });
    var groups = {}, names = [];
    sources.forEach(function (s) {
      if (!inPart(s.channel_id)) return;
      var c = s.featured ? s.category : "Moji dodani viri";
      if (!groups[c]) { groups[c] = {}; names.push(c); }
      var k = s.channel_id || s.id;
      (groups[c][k] = groups[c][k] || []).push(s);
    });
    names.sort(function (a, b) {
      return (b === "Moji dodani viri") - (a === "Moji dodani viri") || a.localeCompare(b, "sl");
    });
    if (names.indexOf(category) < 0) category = null;

    var cats = $("fdCats");
    cats.innerHTML = "";
    [null].concat(names).forEach(function (n) {
      var b = el("button", "", n || "Vse");
      b.type = "button";
      b.setAttribute("aria-pressed", String(category === n));
      b.addEventListener("click", function () { category = n; renderSources(); });
      cats.appendChild(b);
    });

    var box = $("fdCatalog");
    box.innerHTML = "";
    names.forEach(function (n) {
      if (category && category !== n) return;
      box.appendChild(el("h2", "fd-cat", n));
      var ul = el("ul", "fd-rows");
      Object.keys(groups[n]).forEach(function (k) {
        ul.appendChild(sourceRow(groups[n][k]));
      });
      box.appendChild(ul);
    });
  }

  /* ---------- Priporočeno ----------
     YouTube kanali, sorodni naročenim, in naključni priljubljeni (Edge Function feed-suggest) ter viri
     iz izbora v istih zvrsteh.
     Seznam se sestavi ob odprtju zavihka in se med klikanjem ne premeša. */
  var SUGGEST = 8;         // na začetku in ob vsakem »Pokaži več«
  var picks = [];          // vsi predlogi: { title, note, image, channel } ali { title, note, source }
  var shownPicks = SUGGEST;
  var morePicks = false;   // strežnik ima morda še kaj (na klic obdela le nekaj kanalov)
  var loadingPicks = false;

  // predlog je kanal (channel), vir iz izbora (source) ali stran iz imenika (url = RSS)
  function pickKey(p) { return p.channel || (p.source ? p.source.id : bare(p.url)); }
  var shownMem = memory("feed-suggest-shown");
  var counted = {};        // že šteti v tem obisku
  function rankPicks(l) { return rank(l, pickKey, function (p) { return p.note; }, shownMem, .3); }
  function countShown(l) {
    var fresh = l.map(pickKey).filter(function (k) { return !counted[k]; });
    fresh.forEach(function (k) { counted[k] = true; });
    if (fresh.length) shownMem.count(fresh);
  }
  // v vsaki četverici: dva sorodna kanala, en priljubljen, en vir iz izbora, v naključnem vrstnem redu;
  // brez podvojenih in že naročenih
  function weave(far, local) {
    var out = [], used = {}, near = rankPicks(far.near), top = rankPicks(far.top);
    sources.forEach(function (s) { if (s.channel_id && subs[s.id]) used[s.channel_id] = true; });
    local = rankPicks(local);
    function fresh(l, n) { // naslednjih n še neuporabljenih
      var r = [];
      while (l.length && r.length < n) {
        var p = l.shift(), k = pickKey(p);
        if (!used[k]) { used[k] = true; r.push(p); }
      }
      return r;
    }
    while (near.length || top.length || local.length) {
      out = out.concat(fresh(near, 2).concat(fresh(top, 1), fresh(local, 1))
        .map(function (p) { return { p: p, key: Math.random() }; })
        .sort(function (a, b) { return a.key - b.key; })
        .map(function (x) { return x.p; }));
    }
    return out;
  }
  // kanali in strani vsak s svojim razmerjem, nato izmenično (Viri pokaže samo en del)
  function weaveAll(far, local) {
    var a = weave(far, local.filter(function (p) { return p.channel; }));
    var b = weave(far.sites || { near: [], top: [] }, local.filter(function (p) { return !p.channel; })), out = [];
    while (a.length || b.length) out = out.concat(a.splice(0, 1), b.splice(0, 1));
    return out;
  }
  function fetchPicks() {
    return sb.functions.invoke("feed-suggest", { body: {} }).then(function (r) {
      if (r.error) throw r.error;
      function pickOf(x) {
        return { title: x.title, note: x.why ? "Podobno kot " + x.why : "Priljubljeno na YouTubu", image: x.image, channel: x.url.split("/channel/")[1] };
      }
      function siteOf(x) {
        return { title: x.title, note: x.why ? "Podobno kot " + x.why : "Priljubljena stran", image: x.image, url: x.url };
      }
      var s = r.data.sites || { near: [], top: [] };
      return {
        near: (r.data.results || []).map(pickOf), top: (r.data.popular || []).map(pickOf),
        sites: { near: s.near.map(siteOf), top: s.top.map(siteOf) }
      };
    });
  }
  function catalogPicks() {
    var mine = {}, have = {}, out = [], used = {};
    sources.forEach(function (s) {
      if (!subs[s.id]) return;
      have[s.channel_id || s.id] = true;
      if (s.featured && !mine[s.category]) mine[s.category] = s.title;
    });
    shuffle(sources).forEach(function (s) {
      var k = s.channel_id || s.id;
      if (!s.featured || !mine[s.category] || have[k] || used[k]) return;
      used[k] = true;
      out.push({ title: s.title, note: "Podobno kot " + mine[s.category], image: s.image, channel: s.channel_id, source: s.channel_id ? null : s });
    });
    return out;
  }
  function suggest() {
    var t = token, local = catalogPicks();
    picks = []; // do odgovora strežnika »Nalagam …«, da se vrstni red ne zamenja pred očmi
    counted = {};
    shownPicks = SUGGEST;
    morePicks = loadingPicks = true;
    renderSuggest();
    fetchPicks().then(function (far) {
      if (t !== token) return;
      picks = weaveAll(far, local);
    }).catch(function () {
      if (t !== token) return;
      morePicks = false;
      picks = weaveAll({ near: [], top: [] }, local);
    }).then(function () {
      if (t !== token) return;
      loadingPicks = false;
      renderSuggest();
    });
  }
  function showMorePicks() {
    shownPicks += SUGGEST;
    if (part === "article" || picks.filter(pickInPart).length >= shownPicks || !morePicks) { renderSuggest(); return; }
    var t = token;
    loadingPicks = true;
    renderSuggest();
    fetchPicks().then(function (far) {
      if (t !== token) return;
      var have = {}, before = picks.length;
      picks.forEach(function (p) { have[pickKey(p)] = true; });
      picks = picks.concat(weave(far, []).filter(function (p) { return !have[p.channel]; }));
      if (picks.length === before) { morePicks = false; toast("Novih priporočil trenutno ni."); }
    }).catch(function () { if (t === token) toast("Priporočil ni mogoče naložiti."); }).then(function () {
      if (t !== token) return;
      loadingPicks = false;
      renderSuggest();
    });
  }
  function pickRow(p) {
    var li = rowBase(p.title, p.note, p.image);
    if (p.channel) channelChips(li, p.title, p.channel, sources.filter(function (s) { return s.channel_id === p.channel; }));
    else {
      var s = p.source || siteSource(p);
      li.lastChild.appendChild(s ? subChip(s) : addChip("Naroči", p.title, p.url));
    }
    return li;
  }
  // stran iz imenika, ki je medtem že med viri (naslov RSS se po dodajanju lahko malo spremeni)
  function siteSource(p) {
    return sources.filter(function (s) { return !s.channel_id && (bare(s.feed_url) === bare(p.url) || s.id === p.added); })[0];
  }
  function pickInPart(p) { return inPart(p.channel); }
  function renderSuggest() {
    var box = $("fdSuggest"), mine = picks.filter(pickInPart);
    box.innerHTML = "";
    box.hidden = !mine.length && !loadingPicks;
    if (box.hidden) return;
    box.appendChild(el("h2", "fd-cat", "Priporočeno"));
    var ul = el("ul", "fd-rows");
    var now = mine.slice(0, shownPicks);
    countShown(now);
    now.forEach(function (p) { ul.appendChild(pickRow(p)); });
    box.appendChild(ul);
    if (mine.length <= shownPicks && (!morePicks || (part === "article" && !loadingPicks))) return;
    var b = el("button", "fd-btn fd-more", loadingPicks ? "Nalagam …" : "Pokaži več");
    b.type = "button";
    b.disabled = loadingPicks;
    b.addEventListener("click", showMorePicks);
    box.appendChild(b);
  }

  /* ---------- Priporočilo med objavami ----------
     Prvih TIP_DAYS dni od prve naročnine je v Vse, Videi in Članki po vsakih TIP_EVERY objavah
     kartica z enim priporočenim virom (isti predlogi in pravila kot zgoraj). */
  var TIP_DAYS = 10, TIP_EVERY = 20;
  var START_KEY = "feed-start";
  var startedAt = Date.now();
  var listed = 0;          // objav v odprtem seznamu
  var tipPool = null;      // obljuba s seznamom predlogov
  var tipUsed = {};

  // prva naročnina; naprava si jo zapomni, če jo uporabnik pozneje odstrani
  function noteStart(rows) {
    var saved = 0;
    try { saved = Number(localStorage.getItem(START_KEY)) || 0; } catch (e) {}
    startedAt = rows.reduce(function (m, r) { return Math.min(m, Date.parse(r.created_at) || m); }, saved || Date.now());
    if (rows.length && startedAt !== saved) try { localStorage.setItem(START_KEY, String(startedAt)); } catch (e) {}
  }
  function tipsOn() { return Date.now() - startedAt < TIP_DAYS * 864e5; }
  function followed(p) {
    return sources.some(function (s) { return subs[s.id] && (p.channel ? s.channel_id === p.channel : s === (p.source || siteSource(p)) || (!!p.source && s.id === p.source.id)); });
  }
  function nextTip() {
    if (!tipPool) {
      var local = catalogPicks();
      tipPool = fetchPicks().catch(function () { return { near: [], top: [] }; }).then(function (far) { return weaveAll(far, local); });
    }
    return tipPool.then(function (l) {
      var p = l.filter(function (x) { return !tipUsed[pickKey(x)] && !followed(x); })[0];
      if (p) tipUsed[pickKey(p)] = true;
      return p;
    });
  }
  function tip() {
    var box = el("aside", "fd-tip");
    box.hidden = true;
    nextTip().then(function (p) {
      if (!p) { box.remove(); return; }
      box._pick = p;
      fillTip(box);
      box.hidden = false;
      // kot prikazano šteje šele, ko jo uporabnik res vidi
      if (!window.IntersectionObserver) return;
      var eye = new IntersectionObserver(function (e) {
        if (!e[0].isIntersecting) return;
        eye.disconnect();
        shownMem.count([pickKey(p)]);
      }, { threshold: .6 });
      eye.observe(box);
    });
    return box;
  }
  function fillTip(box) {
    var p = box._pick;
    box.innerHTML = "";
    var head = el("div", "fd-tip-head");
    head.appendChild(el("b", "", "Priporočeno za sledenje"));
    var x = el("button", "fd-ic");
    x.type = "button";
    x.innerHTML = ICON.close;
    x.title = "Skrij";
    x.setAttribute("aria-label", "Skrij priporočilo " + p.title);
    x.addEventListener("click", function () { box.remove(); });
    head.appendChild(x);
    box.appendChild(head);
    var ul = el("ul", "fd-rows");
    ul.appendChild(pickRow(p));
    box.appendChild(ul);
  }
  function tipNow() {
    return Array.prototype.map.call(document.querySelectorAll("#fdList .fd-tip"), function (b) { return b._pick; }).filter(Boolean);
  }
  function refreshTips() {
    Array.prototype.forEach.call(document.querySelectorAll("#fdList .fd-tip"), function (b) { if (b._pick) fillTip(b); });
  }

  /* ---------- Iskanje in dodajanje virov ---------- */

  var input = $("fdInput"), msg = $("fdAddMsg"), results = $("fdResults");
  var HINT = msg.textContent;
  var found = { q: "", rows: null, error: null }; // zadetki iz imenika za iskani niz
  var cache = {};
  var tube = {};         // iskani niz → { rows, error, busy } (gumb »Išči na YouTubu«)
  var timer = null, tubeTimer = null;
  var tubeOff = false;   // YouTube je iskanje zavrnil (npr. porabljena količina) → samo še na gumb
  var adding = false;

  function plain(s) { return String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }
  function isLink(v) { return /^https?:\/\//i.test(v) || (!/\s/.test(v) && /^[^/]+\.[a-z]{2,}(\/|$)/i.test(v)); }
  function bare(url) { return url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""); }
  function tell(text, error) { msg.textContent = text; msg.classList.toggle("is-error", !!error); }

  function renderResults() {
    var v = input.value.trim();
    var on = v.length > 0 && !isLink(v);
    $("fdAddBtn").hidden = !isLink(v);
    results.hidden = !on;
    $("fdCats").hidden = $("fdCatalog").hidden = $("fdPart").hidden = on;
    $("fdSources").classList.toggle("is-searching", on); // telefon: med iskanjem brez priporočil
    results.innerHTML = "";
    if (!on) return;

    // viri, ki jih že poznamo: takoj, po delu imena ali zvrsti
    var q = plain(v), groups = {}, order = [], have = {};
    sources.forEach(function (s) {
      var k = s.channel_id || s.id;
      have[bare(s.channel_id ? "https://www.youtube.com/channel/" + s.channel_id : s.feed_url)] = true;
      if (plain(s.title + " " + s.category).indexOf(q) < 0) return;
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(s);
    });
    // najprej imena, ki se začnejo z iskanim nizom
    order.sort(function (a, b) { return (plain(groups[b][0].title).indexOf(q) === 0) - (plain(groups[a][0].title).indexOf(q) === 0); });
    [["YouTube kanali v izboru", true], ["Strani s članki v izboru", false]].forEach(function (x) {
      section(x[0], order.filter(function (k) { return !!groups[k][0].channel_id === x[1]; }).map(function (k) { return sourceRow(groups[k]); }));
    });

    if (v.length < 2) return;
    // YouTube je nad ostalimi zadetki, da ga ni treba iskati na dnu
    var t = tube[v], shown = {};
    if (t && t.rows) {
      var hits = t.rows.filter(function (r) { shown[r.url] = true; return !have[bare(r.url)]; });
      section("YouTube", hits.map(foundRow));
      if (!hits.length) results.appendChild(el("p", "fd-add-msg", "Na YouTubu ni drugih kanalov s tem imenom."));
    } else {
      if (t && t.error) results.appendChild(el("p", "fd-add-msg is-error", t.error));
      var b = el("button", "fd-btn fd-tube", t && t.busy ? "Iščem na YouTubu …" : "Išči »" + v + "« na YouTubu");
      b.type = "button";
      b.disabled = !!(t && t.busy);
      b.addEventListener("click", function () { searchTube(v); });
      results.appendChild(b);
    }

    if (found.q !== v) { results.appendChild(el("p", "fd-add-msg", "Iščem še drugje …")); return; }
    if (found.error) { results.appendChild(el("p", "fd-add-msg", found.error)); return; }
    section("Drugi viri", found.rows.filter(function (r) { return !have[bare(r.url)] && !shown[r.url]; }).map(foundRow));
  }
  // Dnevnih iskanj je malo (~100 za vse, 25 na uporabnika), zato ne ob vsaki črki.
  function searchTube(v) {
    if (tube[v] && (tube[v].busy || tube[v].rows)) return;
    tube[v] = { busy: true };
    renderResults();
    sb.functions.invoke("feed-search", { body: { query: v, youtube: true } }).then(function (r) {
      if (r.error) throw r.error;
      tubeOff = !!r.data.error;
      tube[v] = r.data.error ? { error: r.data.error } : { rows: r.data.results };
    }).catch(function () { tube[v] = { error: "Iskanje na YouTubu trenutno ne deluje." }; }).then(function () {
      if (input.value.trim() === v) renderResults();
    });
  }
  function section(title, rows) {
    if (!rows.length) return;
    results.appendChild(el("h2", "fd-cat", title));
    var ul = el("ul", "fd-rows");
    rows.forEach(function (r) { ul.appendChild(r); });
    results.appendChild(ul);
  }
  function foundRow(r) {
    var li = rowBase(r.title, r.site, r.image);
    if (r.youtube) channelChips(li, r.title, r.url.split("/channel/")[1], []);
    else li.lastChild.appendChild(addChip("Dodaj", r.title, r.url));
    return li;
  }

  function search(v) {
    (cache[v] ? Promise.resolve(cache[v]) : sb.functions.invoke("feed-search", { body: { query: v } }).then(function (r) {
      if (r.error) throw r.error;
      if (r.data.error) return { error: r.data.error };
      return (cache[v] = { rows: r.data.results });
    })).catch(function () { return { error: "Iskanje trenutno ne deluje." }; }).then(function (r) {
      if (input.value.trim() !== v) return; // medtem je vpisano že kaj drugega
      found = { q: v, rows: r.rows || [], error: r.error || null };
      renderResults();
    });
  }

  input.addEventListener("input", function () {
    var v = input.value.trim();
    clearTimeout(timer);
    clearTimeout(tubeTimer);
    tell(HINT);
    renderResults();
    if (v.length >= 2 && !isLink(v)) timer = setTimeout(function () { search(v); }, 300);
    // daljši premor: išči šele, ko je ime najbrž dopisano
    if (v.length >= 3 && !isLink(v) && !tubeOff) tubeTimer = setTimeout(function () { searchTube(v); }, 1000);
  });

  function add(value, kind) {
    adding = true;
    $("fdAddBtn").disabled = true;
    tell("Dodajam vir …");
    return invoke({ action: "add", input: value, kind: kind }).then(function (r) {
      if (r.error) { tell(r.error, true); toast(r.error); return false; }
      var had = {};
      sources.forEach(function (s) { if (subs[s.id]) had[s.id] = true; });
      return loadSources().then(function () {
        var fresh = sources.filter(function (s) { return subs[s.id] && !had[s.id] && !s.channel_id; })[0];
        if (fresh) picks.concat(tipNow()).forEach(function (p) { if (p.url === value) p.added = fresh.id; });
        if (isLink(input.value.trim())) input.value = "";
        tell("Dodano: " + r.title + (kind ? " (" + KIND[kind] + ")" : ""));
        if (view === "viri") setPart(kind || /^@|youtu\.?be/i.test(value) ? "tube" : "article"); // pokaži, kamor je bil dodan
        renderSources();
        renderSuggest();
        renderResults();
        refreshTips();
        return true;
      });
    }).catch(function () {
      tell("Dodajanje ni uspelo. Poskusi znova.", true);
      return false;
    }).then(function (ok) {
      adding = false;
      $("fdAddBtn").disabled = false;
      return ok;
    });
  }
  $("fdAdd").addEventListener("submit", function (e) {
    e.preventDefault();
    var v = input.value.trim();
    if (!v || adding) return;
    if (isLink(v)) add(v); else if (v.length >= 2) searchTube(v);
  });

  /* ---------- Pogledi ---------- */

  function open(v) {
    var t = ++token;
    view = v;
    filter = null;
    try { if (v !== "viri") localStorage.setItem("feed-view", v); } catch (e) {}
    Array.prototype.forEach.call(document.querySelectorAll(".fd-tabs a"), function (a) {
      if (a.dataset.view === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    pause();
    stop();
    $("fdList").innerHTML = "";
    $("fdShorts").hidden = $("fdListView").hidden = $("fdSources").hidden = true;
    main.classList.remove("is-shorts");
    main.scrollTop = 0;
    if (v === "viri") {
      say("");
      $("fdSources").hidden = false;
      renderSources();
      suggest();
      return;
    }
    if (!hasSubs(v) && !(v === "shorts" && startShort)) { say(EMPTY[v], true); return; }
    say("Nalagam …");
    skeleton(v);
    // na novo naročene vire je treba najprej prebrati
    var first = stale ? invoke({ action: "refresh" }).then(function () { stale = false; }, function () {}) : Promise.resolve();
    first.then(function () {
      if (t !== token) return;
      if (v === "shorts") return list("shorts", null, null, 200).then(function (r) { if (t === token) renderShorts(r); });
      if (v === "vse") return loadMixed();
      renderFilter(v);
      return loadList(v);
    }).catch(function () { if (view !== v) return; $("fdListView").hidden = true; say("Feeda ni mogoče naložiti. Preveri povezavo in osveži stran."); });
  }

  function fromHash() {
    var h = location.hash.slice(1);
    if (VIEWS.indexOf(h) >= 0) return h;
    var last = null;
    try { last = localStorage.getItem("feed-view"); } catch (e) {}
    if (last && hasSubs(last)) return last;
    return VIEWS.filter(hasSubs)[0] || "viri";
  }
  window.addEventListener("hashchange", function () { if (uid) open(fromHash()); });
  // klik na že odprt zavihek ga naloži na novo
  Array.prototype.forEach.call(document.querySelectorAll(".fd-tabs a"), function (a) {
    a.addEventListener("click", function () { if (uid && a.hash === location.hash) open(a.dataset.view); });
  });

  // Najprej preberi vire, starejše od 20 min, a na to čakaj največ 2,5 s. Če pridejo pozneje in je
  // seznam še na vrhu, se naloži znova.
  function sync(go) {
    var shown = false;
    function once() { if (!shown) { shown = true; go(); } }
    setTimeout(once, 2500);
    (Object.keys(subs).length && !stale ? invoke({ action: "refresh" }) : Promise.resolve({})).then(function (r) {
      if (!shown) { once(); return; }
      if (!r.checked || com) return;
      if ((view === "vse" || view === "video" || view === "article") && main.scrollTop < 40 && !byHand()) return view === "vse" ? loadMixed() : loadList(view);
      if (view === "shorts" && !shorts.length) open("shorts");
    }).catch(once);
  }
  /* ---------- Telefon: poteg navzdol osveži zavihek, poteg vstran ga zamenja ---------- */

  // stara vsebina ostane, dokler ni nove
  function reload() {
    var v = view;
    if (v === "viri") {
      return loadSources().then(function () {
        if (view !== v) return;
        renderSources();
        renderResults();
        suggest();
      });
    }
    if (!hasSubs(v)) { open(v); return Promise.resolve(); }
    return Promise.race([
      invoke({ action: "refresh" }).then(function () { stale = false; }, function () {}),
      new Promise(function (ok) { setTimeout(ok, 4000); })
    ]).then(function () {
      if (view !== v) return;
      if (v === "vse") return loadMixed();
      if (v !== "shorts") return loadList(v);
      var t = token;
      return list("shorts", null, null, 200).then(function (r) { if (t === token) renderShorts(r); });
    });
  }

  var PULL = 64;           // toliko potega sproži osvežitev
  var SWIPE = 60;          // toliko potega vstran zamenja zavihek
  var EDGE = 24;           // rob zaslona pripada sistemskemu potegu nazaj
  var pull = null;         // { x, y, by, on: "pull" | "swipe", top, side }
  var pulling = false;     // osvežitev teče
  var knob = $("fdPull");

  function moveKnob(by) {
    knob.style.transform = "translate(-50%, " + (by - 46) + "px) rotate(" + by * 3 + "deg)";
    knob.style.opacity = Math.min(1, by / 40);
    knob.classList.toggle("is-ready", by >= PULL);
  }
  function endPull() {
    var p = pull;
    pull = null;
    knob.classList.remove("is-drag");
    if (!p || !p.on) return;
    if (p.on === "swipe") { endSwipe(p.by); return; }
    if (p.by < PULL) { moveKnob(0); return; }
    pulling = true;
    moveKnob(PULL);
    knob.classList.add("is-busy");
    reload().catch(function () { toast("Osvežitev ni uspela. Preveri povezavo."); }).then(function () {
      pulling = false;
      knob.classList.remove("is-busy");
      moveKnob(0);
    });
  }
  // +1 = naslednji zavihek (poteg v levo), -1 = prejšnji
  function neighbor(by) { return VIEWS[VIEWS.indexOf(view) + (by < 0 ? 1 : -1)]; }
  function endSwipe(by) {
    main.classList.remove("is-drag");
    main.style.transform = "";
    var to = neighbor(by);
    if (Math.abs(by) < SWIPE || !to) return;
    main.classList.remove("from-left", "from-right");
    void main.offsetWidth; // ponovni zagon animacije
    main.classList.add(by < 0 ? "from-right" : "from-left");
    location.replace("#" + to); // brez zapisa v zgodovini, da gumb nazaj ne hodi po zavihkih
  }
  main.addEventListener("animationend", function (e) { if (e.target === main) main.classList.remove("from-left", "from-right"); });

  // vrstica z gumbi, ki se sama drsi vstran
  function scrollsSideways(n) {
    var f = n.closest && n.closest(".fd-filter");
    return !!f && f.scrollWidth > f.clientWidth + 1;
  }
  main.addEventListener("touchstart", function (e) {
    var box = view === "shorts" && shorts.length ? rail : main, t = e.touches[0];
    pull = null;
    if (!uid || !view || com || e.touches.length !== 1) return;
    pull = {
      x: t.clientX, y: t.clientY, by: 0, on: null,
      top: !pulling && box.scrollTop <= 0,
      side: t.clientX > EDGE && t.clientX < window.innerWidth - EDGE && !scrollsSideways(e.target) && e.target.tagName !== "INPUT"
    };
  }, { passive: true });
  main.addEventListener("touchmove", function (e) {
    if (!pull) return;
    var dy = e.touches[0].clientY - pull.y, dx = e.touches[0].clientX - pull.x;
    if (!pull.on) {
      // drsenje, ki že teče, ali dva prsta → ni najin poteg
      if (e.touches.length !== 1 || !e.cancelable) { pull = null; return; }
      if (pull.side && Math.abs(dx) > Math.abs(dy) * 1.3) {
        pull.on = "swipe";
        main.classList.add("is-drag");
      } else if (pull.top && dy > Math.abs(dx)) {
        pull.on = "pull";
        knob.style.top = main.getBoundingClientRect().top + "px";
        knob.classList.add("is-drag");
      } else { pull = null; return; }
    }
    if (e.cancelable) e.preventDefault();
    if (pull.on === "swipe") {
      pull.by = dx;
      main.style.transform = "translateX(" + dx * (neighbor(dx) ? .4 : .1) + "px)";
      return;
    }
    pull.by = Math.max(0, Math.min(100, dy * .5));
    moveKnob(pull.by);
  }, { passive: false });
  main.addEventListener("touchend", endPull);
  main.addEventListener("touchcancel", function () { if (pull) pull.by = 0; endPull(); });

  // vrnitev na stran po daljšem času (krajše ne, da po branju članka ostaneš, kjer si bil)
  var AWAY = 10 * 60000, left = 0;
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) { left = Date.now(); return; }
    var was = view;
    if (!uid || !left || Date.now() - left < AWAY || !was || was === "viri" || com) return;
    sync(function () { if (view === was && !com) open(was); });
  });

  sb.auth.getSession().then(function (res) {
    var s = res && res.data && res.data.session;
    if (!s) { location.replace("./"); return; }
    uid = s.user.id;
    return loadSources().then(function () {
      if (fromHash() === "viri") open("viri"); else skeleton(fromHash());
      sync(function () { if (!view) open(fromHash()); });
    });
  }).catch(function () { $("fdListView").hidden = true; say("Feeda ni mogoče naložiti. Preveri povezavo in osveži stran."); });
  sb.auth.onAuthStateChange(function (event) { if (event === "SIGNED_OUT") location.replace("./"); });
})();
