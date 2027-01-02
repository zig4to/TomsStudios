// Edge Function `feed-suggest`: priporočeni YouTube kanali in strani s članki glede na uporabnikove naročnine (feed.html → Viri).
// {} → { results: [{ title, url, image, why }], popular: [{ title, url, image }],
//        sites: { near: [{ title, url, image, why }], top: [{ title, url, image }] } }  (url = RSS)
// Za vsak naročen kanal poišče sorodne: kanale, ki jih priporoča sam, in kanale s podobnimi videi.
// Iskanje videov porablja dnevno količino (~100/dan za vse), zato se sorodni kanali 30 dni berejo iz
// feed_youtube_cache (query = "similar2:<kanal>"), na klic pa se na novo obdelajo največ NEW_PER_CALL.

import { createClient } from "npm:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
  auth: { persistSession: false, autoRefreshToken: false },
});
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const YT_KEY = Deno.env.get("YOUTUBE_API_KEY")?.trim() ?? "";
const NEW_PER_CALL = 3;
const NEW_PER_DAY = 40;      // za vse uporabnike; ostalo ostane iskanju kanalov
const MIN_SUBSCRIBERS = 20_000;
const SHOW = 60;             // stran jih pokaže po 8
const DAY = 24 * 3600 * 1000;

type Row = { id: string; title: string; image: string | null; featured: boolean };
type Own = { id: string; title: string };

// deno-lint-ignore no-explicit-any
async function yt(path: string, params: Record<string, string>): Promise<any> {
  const res = await fetch("https://www.googleapis.com/youtube/v3/" + path + "?" + new URLSearchParams(params), {
    headers: { "X-Goog-Api-Key": YT_KEY },
    signal: AbortSignal.timeout(8000),
  });
  const d = await res.json();
  if (!res.ok) throw new Error(path + " " + res.status + " " + (d?.error?.errors?.[0]?.reason ?? ""));
  return d;
}

// Ključne besede kanala brez njegovega imena; če jih ni dovolj, naslov njegovega zadnjega videa.
function topic(keywords: string, title: string, latest: string): string {
  const name = title.toLowerCase().replace(/\s+/g, "");
  const words = (keywords.match(/"[^"]+"|\S+/g) ?? []).map((w) => w.replace(/"/g, "").trim())
    .filter((w) => w.length > 2 && !name.includes(w.toLowerCase().replace(/\s+/g, "")) && !w.toLowerCase().replace(/\s+/g, "").includes(name));
  return words.length >= 2 ? words.slice(0, 3).join(" ") : latest.replace(/#\S+/g, "").trim().slice(0, 90);
}

async function similar(own: Own): Promise<Row[]> {
  const [about, sections, latest] = await Promise.all([
    yt("channels", { part: "brandingSettings", id: own.id }),
    yt("channelSections", { part: "contentDetails", channelId: own.id }).catch(() => ({ items: [] })),
    admin.from("feed_items").select("title, feed_sources!inner(channel_id)").eq("feed_sources.channel_id", own.id)
      .order("published_at", { ascending: false }).limit(1),
  ]);
  // deno-lint-ignore no-explicit-any
  const featured = new Set<string>((sections.items ?? []).flatMap((s: any) => s.contentDetails?.channels ?? []));
  const q = topic(about.items?.[0]?.brandingSettings?.channel?.keywords ?? "", own.title, latest.data?.[0]?.title ?? "");
  const found: string[] = [];
  if (q) {
    // 4–20 min: brez tega prevladajo naključni kanali s Shortsi
    const d = await yt("search", { part: "snippet", type: "video", videoDuration: "medium", maxResults: "40", q });
    // deno-lint-ignore no-explicit-any
    for (const i of (d.items ?? []) as any[]) if (i.snippet?.channelId) found.push(i.snippet.channelId);
  }
  const ids = [...new Set([...featured, ...found])].filter((id) => id !== own.id).slice(0, 50);
  if (!ids.length) return [];
  const info = await yt("channels", { part: "snippet,statistics", id: ids.join(","), maxResults: "50" });
  // deno-lint-ignore no-explicit-any
  const byId = new Map<string, any>((info.items ?? []).map((c: any) => [c.id, c]));
  return ids.map((id) => byId.get(id)).filter((c) => c && Number(c.statistics?.subscriberCount) >= MIN_SUBSCRIBERS).map((c) => ({
    id: c.id,
    title: String(c.snippet?.title ?? "").slice(0, 120),
    image: /^https:\/\//.test(c.snippet?.thumbnails?.default?.url ?? "") ? c.snippet.thumbnails.default.url : null,
    featured: featured.has(c.id),
  })).filter((r) => r.title).slice(0, 20);
}

async function suggest(uid: string) {
  const { data: subs, error } = await admin.from("feed_subs").select("feed_sources!inner(channel_id, title)").eq("user_id", uid);
  if (error) throw error;
  const own = new Map<string, Own>();
  // deno-lint-ignore no-explicit-any
  for (const s of (subs ?? []) as any[]) {
    const f = s.feed_sources;
    if (f?.channel_id) own.set(f.channel_id, { id: f.channel_id, title: f.title });
  }
  if (!own.size) return [];

  const key = (id: string) => "similar2:" + id;
  const { data: rows, error: e2 } = await admin.from("feed_youtube_cache").select("query, results")
    .in("query", [...own.keys()].map(key)).gt("created_at", new Date(Date.now() - 30 * DAY).toISOString());
  if (e2) throw e2;
  const known = new Map<string, Row[]>((rows ?? []).map((r) => [r.query.slice(9), r.results as Row[]]));

  const missing = [...own.values()].filter((o) => !known.has(o.id)).sort(() => Math.random() - .5);
  if (YT_KEY && missing.length) {
    const { count } = await admin.from("feed_youtube_cache").select("query", { count: "exact", head: true })
      .like("query", "similar2:%").gt("created_at", new Date(Date.now() - DAY).toISOString());
    const room = Math.max(0, Math.min(NEW_PER_CALL, NEW_PER_DAY - (count ?? 0)));
    await Promise.all(missing.slice(0, room).map(async (o) => {
      try {
        const results = await similar(o);
        known.set(o.id, results);
        const { error } = await admin.from("feed_youtube_cache")
          .upsert({ query: key(o.id), results, user_id: null, created_at: new Date().toISOString() });
        if (error) console.error(error);
      } catch (e) { console.error("similar", o.id, (e as Error)?.message); }
    }));
  }

  // več naročenih kanalov kaže na istega → višje; malo naključja, da predlogi niso vedno isti
  const score = new Map<string, { row: Row; why: string; n: number }>();
  for (const [id, list] of known) {
    list.forEach((row, i) => {
      if (own.has(row.id)) return;
      const n = (row.featured ? 2 : 1) + (1 - i / 20) + Math.random();
      const s = score.get(row.id);
      if (s) s.n += n; else score.set(row.id, { row, why: own.get(id)!.title, n });
    });
  }
  // izmenično po naročenih kanalih, da en sam ne zasede vseh mest
  const lanes = new Map<string, { row: Row; why: string; n: number }[]>();
  for (const s of [...score.values()].sort((a, b) => b.n - a.n)) lanes.set(s.why, [...(lanes.get(s.why) ?? []), s]);
  const out = [];
  while (out.length < SHOW && [...lanes.values()].some((l) => l.length)) {
    for (const l of lanes.values()) { const s = l.shift(); if (s) out.push(s); }
  }
  return out.slice(0, SHOW).map(({ row, why }) => ({
    title: row.title, url: "https://www.youtube.com/channel/" + row.id, image: row.image, why,
  }));
}

/* ---------- Naključni priljubljeni kanali: lestvice najbolj gledanih videov po zvrsteh ---------- */

const POPULAR = "POPULAR"; // ključ v feed_youtube_cache; z veliko, da se ne ujame z iskanjem uporabnikov
const POPULAR_DAYS = 3;
const POPULAR_SUBSCRIBERS = 1_000_000;
const CHARTS = ["", "10", "17", "20", "22", "23", "24", "26", "28"]; // zvrsti YouTube (glasba, šport, igre, humor …)

async function readPopular(): Promise<Row[]> {
  const ids = new Set<string>();
  await Promise.all(["US", "GB"].flatMap((regionCode) => CHARTS.map(async (cat) => {
    try {
      const d = await yt("videos", { part: "snippet", chart: "mostPopular", regionCode, maxResults: "50", ...(cat ? { videoCategoryId: cat } : {}) });
      // deno-lint-ignore no-explicit-any
      for (const v of (d.items ?? []) as any[]) if (v.snippet?.channelId) ids.add(v.snippet.channelId);
    } catch (e) { console.warn("popular", regionCode, cat, (e as Error)?.message); } // vse zvrsti nimajo lestvice
  })));
  const all = [...ids], out: Row[] = [];
  for (let i = 0; i < all.length; i += 50) {
    const d = await yt("channels", { part: "snippet,statistics,status", id: all.slice(i, i + 50).join(","), maxResults: "50" });
    // deno-lint-ignore no-explicit-any
    for (const c of (d.items ?? []) as any[]) {
      if (Number(c.statistics?.subscriberCount) < POPULAR_SUBSCRIBERS || c.status?.madeForKids || !c.snippet?.title) continue;
      const image = c.snippet.thumbnails?.default?.url;
      out.push({ id: c.id, title: String(c.snippet.title).slice(0, 120), image: /^https:\/\//.test(image ?? "") ? image : null, featured: false });
    }
  }
  return out;
}

async function popular() {
  const { data: hit } = await admin.from("feed_youtube_cache").select("results, created_at").eq("query", POPULAR).maybeSingle();
  let rows = (hit?.results ?? []) as Row[];
  if (YT_KEY && (!hit || Date.now() - Date.parse(hit.created_at) > POPULAR_DAYS * DAY)) {
    try {
      const fresh = await readPopular();
      if (fresh.length) {
        rows = fresh;
        const { error } = await admin.from("feed_youtube_cache")
          .upsert({ query: POPULAR, results: fresh, user_id: null, created_at: new Date().toISOString() });
        if (error) console.error(error);
      }
    } catch (e) { console.error("popular", (e as Error)?.message); } // ostane stari seznam
  }
  return rows.map((row) => ({ row, n: Math.random() })).sort((a, b) => a.n - b.n).slice(0, SHOW)
    .map(({ row }) => ({ title: row.title, url: "https://www.youtube.com/channel/" + row.id, image: row.image }));
}

/* ---------- Strani s članki: javni imenik Feedly po temah ---------- */

const SITES_DAYS = 7;
const SITES_NEW = 6;         // novih iskanj na klic; Feedly pri več hkratnih vrne 429
// zvrst v feed_sources → teme v imeniku (# = oznaka, brez = slovensko iskanje)
const TOPICS: Record<string, string[]> = {
  "Tehnologija in igre": ["#tech", "#gaming", "tehnologija"],
  "Znanost": ["#science", "#space", "#physics", "znanost"],
  "Gore in narava": ["#outdoors", "#climbing", "#nature", "#travel"],
  "Šport": ["#sports", "#football", "šport"],
  "Glasba in kultura": ["#music", "#culture", "#film", "#books"],
  "Hrana": ["#food", "#cooking", "recepti"],
  "Zabava in humor": ["#entertainment", "#comics", "zabava"],
  "Gospodarstvo": ["#business", "#finance", "#economics", "gospodarstvo"],
  "Svet": ["#news", "#world", "#politics", "svet"],
  "Slovenija": ["slovenija", "novice"],
};
const WIDE = ["#news", "#tech", "#science", "#design", "#photography", "#travel", "#history", "#business", "#food", "#culture"];

type Site = { title: string; url: string; image: string | null; base: string };

// ime strani brez poddomene in končnice: feeds.bbci.co.uk → bbc
function base(raw: string): string {
  try {
    const p = new URL(raw).hostname.split(".").slice(0, -1);
    if (p.length > 1 && /^(com?|org|net)$/.test(p[p.length - 1])) p.pop();
    return p[p.length - 1].replace(/^bbci$/, "bbc");
  } catch { return ""; }
}
// deno-lint-ignore no-explicit-any
async function feedly(query: string): Promise<any[]> {
  const res = await fetch("https://cloud.feedly.com/v3/search/feeds?count=30&query=" + encodeURIComponent(query) + (query[0] === "#" ? "" : "&locale=sl"), {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; FeedReader/1.0)" }, signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return (await res.json()).results ?? [];
}
async function byTopic(query: string): Promise<Site[]> {
  const local = query[0] !== "#", out: Site[] = [];
  for (const r of await feedly(query)) {
    const url = String(r.feedId ?? "").replace(/^feed\//, ""), home = r.website || url;
    if (!/^https?:\/\//.test(url) || /(youtube|reddit|feedburner)\.com|news\.google/.test(new URL(home).hostname)) continue;
    if (r.language !== (local ? "sl" : "en") || Number(r.subscribers) < (local ? 10 : 2000)) continue;
    if (!r.lastUpdated || Date.now() - r.lastUpdated > 45 * DAY) continue; // ugasnjene strani
    const title = String(r.title ?? "").replace(/\s+/g, " ").trim().slice(0, 120), b = base(home);
    if (!title || !b || out.some((o) => o.base === b)) continue;
    out.push({ title, url, base: b, image: "https://www.google.com/s2/favicons?sz=64&domain=" + new URL(home).hostname.replace(/^www\./, "") });
  }
  return out;
}
// oznake strani, ki jo je uporabnik dodal sam in nima naše zvrsti
async function ownTopics(url: string): Promise<string[]> {
  const b = base(url), r = (await feedly(new URL(url).hostname.replace(/^(www|feeds|rss)\./, ""))).find((x) => base(x.website || "") === b && x.topics?.length);
  return (r?.topics ?? []).slice(0, 2).map((x: string) => "#" + x);
}
// vrstice feed_youtube_cache »SITES:<iskanje>«
async function cached<T>(keys: string[], read: (q: string) => Promise<T>): Promise<Map<string, T>> {
  const { data } = await admin.from("feed_youtube_cache").select("query, results, created_at").in("query", keys.map((k) => "SITES:" + k));
  const out = new Map<string, T>((data ?? []).map((r) => [r.query.slice(6), r.results as T]));
  const fresh = new Set((data ?? []).filter((r) => Date.now() - Date.parse(r.created_at) < SITES_DAYS * DAY).map((r) => r.query.slice(6)));
  await Promise.all(keys.filter((k) => !fresh.has(k)).slice(0, SITES_NEW).map(async (k) => {
    try {
      out.set(k, await read(k));
      await admin.from("feed_youtube_cache").upsert({ query: "SITES:" + k, results: out.get(k), user_id: null, created_at: new Date().toISOString() });
    } catch (e) { console.warn("feedly", k, (e as Error)?.message); } // ostane stari seznam
  }));
  return out;
}
const some = <T>(l: T[]) => l.map((x) => ({ x, n: Math.random() })).sort((a, b) => a.n - b.n).map((y) => y.x);

async function sites(uid: string) {
  const [mine, all] = await Promise.all([
    admin.from("feed_subs").select("feed_sources!inner(kind, title, category, feed_url, featured)").eq("user_id", uid),
    admin.from("feed_sources").select("feed_url").eq("kind", "article").eq("featured", true),
  ]);
  if (mine.error) throw mine.error;
  // deno-lint-ignore no-explicit-any
  const subs = (mine.data ?? []).map((s: any) => s.feed_sources), own = subs.filter((s) => s.kind === "article");
  const known = new Set([...(all.data ?? []), ...own].map((s) => base(s.feed_url))); // izbor predlaga stran sama

  const why = new Map<string, string>(); // tema → naročen vir; strani s članki imajo prednost pred kanali
  for (const s of [...own, ...subs]) for (const q of some(TOPICS[s.category] ?? [])) if (!why.has(q)) why.set(q, s.title);
  const added = some(own.filter((s) => !TOPICS[s.category])).slice(0, 5);
  const tags = await cached(added.map((s) => s.feed_url), ownTopics);
  for (const s of added) for (const q of tags.get(s.feed_url) ?? []) if (!why.has(q)) why.set(q, s.title);

  const near = some([...why.keys()]).sort((a, b) => Number(b[0] !== "#") - Number(a[0] !== "#")).slice(0, 12);
  const wide = some(WIDE.filter((q) => !why.has(q))).slice(0, 4);
  const found = await cached([...near, ...wide], byTopic);
  const used = new Set(known);
  const take = (qs: string[], max: number) => { // izmenično po temah, znotraj teme bolj brane prej
    const lanes = qs.map((q) => ({ q, l: [...(found.get(q) ?? [])] })), out: (Omit<Site, "base"> & { why?: string })[] = [];
    while (out.length < max && lanes.some((x) => x.l.length)) {
      for (const { q, l } of lanes) {
        const s = l.shift();
        if (!s || used.has(s.base)) continue;
        used.add(s.base);
        out.push({ title: s.title, url: s.url, image: s.image, why: why.get(q) });
      }
    }
    return out.slice(0, max);
  };
  return { near: take(near, 40), top: take(wide, 20) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Napačna metoda." }, 405);
  const { data: who, error } = await admin.auth.getUser((req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, ""));
  if (error || !who?.user) return json({ error: "Nisi prijavljen." }, 401);
  const { data: blocked, error: be } = await admin.from("blocked_users").select("user_id").eq("user_id", who.user.id).maybeSingle();
  if (be || blocked) return json({ error: "Ni dovoljeno." }, 403);
  try {
    const [results, top, articles] = await Promise.all([
      suggest(who.user.id), popular(),
      sites(who.user.id).catch((e) => { console.error("sites", (e as Error)?.message); return { near: [], top: [] }; }),
    ]);
    return json({ results, popular: top, sites: articles });
  } catch (e) {
    console.error(e);
    return json({ error: "Priporočil trenutno ni." }, 500);
  }
});
