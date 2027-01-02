// Edge Function `feed`: bere vire (YouTube, spletne strani z RSS) in jih shrani v feed_items.
//   { action: "refresh" }            osveži uporabnikove vire, starejše od STALE_MIN
//   { action: "add", input: "…", kind? }  najde vir za povezavo, ga doda in nanj naroči uporabnika;
//                                    kind ("shorts" | "video") pri YouTube kanalu izbere samo eno
// Kliče jo lahko samo prijavljen, neblokiran uporabnik (preverjanje spodaj). Tabele: 021_feed.sql.

import { createClient } from "npm:@supabase/supabase-js@2";
import { findFeeds, httpUrl, isFeed, type Item, parseFeed } from "./parse.ts";

const STALE_MIN = 20;
const KEEP = 60;            // vnosov na vir
const MAX_SUBS = 80;        // naročnin na uporabnika
const MAX_BYTES = 5_000_000;
const UA = "Mozilla/5.0 (compatible; FeedReader/1.0)";

const env = (k: string) => Deno.env.get(k) ?? "";
const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

class UserError extends Error {}

/* ---------- Varno branje tujih strani ---------- */

// Povezavo vpiše uporabnik, zato funkcija ne sme doseči notranjih naslovov.
const PRIVATE = /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./;
async function assertPublic(u: URL) {
  const bad = () => new UserError("Te povezave ni mogoče uporabiti.");
  const h = u.hostname.toLowerCase();
  if (!/^https?:$/.test(u.protocol) || u.port || u.username || u.password) throw bad();
  if (!h.includes(".") || h.includes(":") || /^[\d.]+$/.test(h) || /\.(local|internal|localhost|home|lan)\.?$/.test(h)) throw bad();
  for (const type of ["A", "AAAA"] as const) {
    let ips: string[] = [];
    try { ips = await Deno.resolveDns(h, type); } catch { continue; }
    if (ips.some((ip) => PRIVATE.test(ip) || /^(::|f[cd]|fe[89ab])/i.test(ip))) throw bad();
  }
}

async function get(raw: string): Promise<{ url: string; body: string }> {
  let url = new URL(raw);
  const signal = AbortSignal.timeout(12_000);
  for (let hop = 0; hop < 6; hop++) {
    await assertPublic(url);
    const res = await fetch(url, {
      redirect: "manual",
      signal,
      headers: { "User-Agent": UA, "Accept": "application/rss+xml, application/atom+xml, text/xml, text/html, */*", "Cookie": url.hostname.endsWith("youtube.com") ? "SOCS=CAI" : "" },
    });
    const to = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && to) {
      await res.body?.cancel();
      url = new URL(to, url);
      continue;
    }
    if (!res.ok) { await res.body?.cancel(); throw new Error("HTTP " + res.status); }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const c of res.body!) {
      size += c.length;
      if (size > MAX_BYTES) throw new Error("Vir je prevelik.");
      chunks.push(c);
    }
    const buf = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) { buf.set(c, at); at += c.length; }
    const start = new TextDecoder("latin1").decode(buf.slice(0, 1500));
    const charset = res.headers.get("content-type")?.match(/charset=["']?([\w-]+)/i)?.[1] ??
      start.match(/encoding=["']([\w-]+)/i)?.[1] ?? start.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? "utf-8";
    let dec: TextDecoder;
    try { dec = new TextDecoder(charset); } catch { dec = new TextDecoder(); }
    return { url: url.toString(), body: dec.decode(buf) };
  }
  throw new Error("Preveč preusmeritev.");
}

/* ---------- Viri ---------- */

type Source = { id: string; kind: "article" | "video" | "shorts"; feed_url: string; channel_id: string | null };
const YT = "https://www.youtube.com/feeds/videos.xml?";
// YouTube ima za vsak kanal ločena seznama: UUSH… = Shorts, UULF… = običajni videi
const ytUrl = (channel: string, kind: string) => YT + "playlist_id=" + (kind === "shorts" ? "UUSH" : "UULF") + channel.slice(2);

async function read(s: Pick<Source, "kind" | "feed_url" | "channel_id">): Promise<{ title: string; items: Item[] }> {
  if (!s.channel_id) {
    const r = await get(s.feed_url);
    return parseFeed(r.body, r.url);
  }
  try {
    const r = await get(s.feed_url);
    const f = parseFeed(r.body, r.url);
    if (f.items.length) return f;
  } catch (_) { /* seznam ni uradno dokumentiran → spodaj celoten kanal */ }
  const r = await get(YT + "channel_id=" + s.channel_id);
  const f = parseFeed(r.body, r.url);
  return { title: f.title, items: f.items.filter((i) => i.short === (s.kind === "shorts")) };
}

async function store(id: string, items: Item[]) {
  if (items.length) {
    const seen = new Set<string>();
    const rows = items.filter((i) => !seen.has(i.guid) && seen.add(i.guid))
      .map(({ short: _s, ...i }) => ({ ...i, source_id: id }));
    const { error } = await admin.from("feed_items").upsert(rows, { onConflict: "source_id,guid", ignoreDuplicates: true });
    if (error) throw error;
  }
  const { data: old } = await admin.from("feed_items").select("id").eq("source_id", id)
    .order("published_at", { ascending: false }).range(KEEP, KEEP + 200);
  if (old?.length) await admin.from("feed_items").delete().in("id", old.map((o) => o.id));
}

async function refresh(uid: string) {
  const { data: subs, error } = await admin.from("feed_subs").select("source_id").eq("user_id", uid);
  if (error) throw error;
  const ids = (subs ?? []).map((s) => s.source_id);
  if (!ids.length) return { checked: 0, failed: 0 };
  // fetched_at hkrati rezervira vir, da ga dve zahtevi ne bereta naenkrat
  const { data: due, error: e2 } = await admin.from("feed_sources")
    .update({ fetched_at: new Date().toISOString() }).in("id", ids)
    .or("fetched_at.is.null,fetched_at.lt." + new Date(Date.now() - STALE_MIN * 60_000).toISOString())
    .select("id, kind, feed_url, channel_id");
  if (e2) throw e2;
  const queue = [...(due ?? [])] as Source[];
  const checked = queue.length;
  let failed = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let s = queue.pop(); s; s = queue.pop()) {
      let err: string | null = null;
      try { await store(s.id, (await read(s)).items); } catch (e) {
        err = String((e as Error)?.message ?? e).slice(0, 200);
        failed++;
      }
      await admin.from("feed_sources").update({ error: err }).eq("id", s.id);
    }
  }));
  return { checked, failed };
}

async function channelId(u: URL): Promise<string> {
  const direct = u.pathname.match(/^\/channel\/(UC[\w-]{22})/)?.[1];
  if (direct) return direct;
  let page = u;
  const isVideo = u.hostname === "youtu.be" || /^\/(watch|shorts\/|live\/)/.test(u.pathname);
  if (isVideo) {
    const o = JSON.parse((await get("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(u.toString()))).body);
    page = new URL(o.author_url);
  } else if (!/^\/(@|c\/|user\/)/.test(u.pathname)) throw new UserError("Prilepi povezavo do YouTube kanala ali videa.");
  const { body } = await get("https://www.youtube.com" + page.pathname);
  const id = body.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})/)?.[1] ??
    body.match(/"externalId":"(UC[\w-]{22})"/)?.[1];
  if (!id) throw new UserError("Tega YouTube kanala ne najdem.");
  return id;
}

// Profilna slika kanala; če je ni mogoče prebrati, se vir doda brez nje.
async function avatar(channel: string): Promise<string | null> {
  try {
    const { body } = await get("https://www.youtube.com/channel/" + channel);
    const src = body.match(/<meta property="og:image" content="(https:\/\/yt3\.(?:googleusercontent|ggpht)\.com\/[^"]+)"/)?.[1];
    return src?.replace(/=s\d+-/, "=s88-") ?? null;
  } catch { return null; }
}
const favicon = (url: string) =>
  "https://www.google.com/s2/favicons?sz=64&domain=" + new URL(url).hostname.replace(/^(www|feeds|rss)\./, "");

async function addSource(uid: string, row: Record<string, unknown>, items: Item[]) {
  const find = () => admin.from("feed_sources").select("id, image").eq("feed_url", row.feed_url).maybeSingle();
  let { data } = await find();
  if (!data) {
    await admin.from("feed_sources").insert({ ...row, added_by: uid, fetched_at: new Date().toISOString() });
    ({ data } = await find());
  }
  if (!data) throw new Error("Vira ni mogoče shraniti.");
  if (!data.image && row.image) await admin.from("feed_sources").update({ image: row.image }).eq("id", data.id);
  await store(data.id, items);
  const { error } = await admin.from("feed_subs").upsert({ user_id: uid, source_id: data.id }, { ignoreDuplicates: true });
  if (error) throw error;
}

async function add(uid: string, input: unknown, only: unknown) {
  let raw = typeof input === "string" ? input.trim().slice(0, 500) : "";
  if (!raw) throw new UserError("Prilepi povezavo.");
  const { count } = await admin.from("feed_subs").select("source_id", { count: "exact", head: true }).eq("user_id", uid);
  if ((count ?? 0) >= MAX_SUBS) throw new UserError("Dosegel si največ " + MAX_SUBS + " virov. Najprej kakšnega odstrani.");

  if (/^@[\w.-]+$/.test(raw)) raw = "https://www.youtube.com/" + raw;
  if (/^\/?r\/\w+/i.test(raw)) raw = "https://www.reddit.com/" + raw.replace(/^\//, "");
  if (!/^https?:\/\//i.test(raw)) raw = "https://" + raw;
  const valid = httpUrl(raw);
  if (!valid) throw new UserError("To ni veljavna povezava.");
  const u = new URL(valid);
  await assertPublic(u);

  if (/(^|\.)reddit\.com$/.test(u.hostname)) {
    throw new UserError("Reddit branja brez odobrenega dostopa ne dovoli, zato ga ni mogoče dodati.");
  }
  if (/(^|\.)youtube\.com$/.test(u.hostname) || u.hostname === "youtu.be") {
    const channel = await channelId(u);
    const [about, image] = await Promise.all([get(YT + "channel_id=" + channel), avatar(channel)]);
    const { title } = parseFeed(about.body, YT);
    let n = 0;
    for (const kind of ["shorts", "video"] as const) {
      if ((only === "shorts" || only === "video") && only !== kind) continue;
      const row = { kind, channel_id: channel, feed_url: ytUrl(channel, kind), title, image, category: "Dodano" };
      const { items } = await read(row);
      if (!items.length) continue;
      await addSource(uid, row, items);
      n++;
    }
    if (!n) throw new UserError(only === "shorts" ? "Ta kanal nima Shortsov." : "Ta kanal nima javnih videov.");
    return { title };
  }

  let page: { url: string; body: string };
  try { page = await get(valid); } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError("Strani ni mogoče prebrati (" + (e as Error).message + ").");
  }
  const tries = isFeed(page.body) ? [page.url]
    : [...findFeeds(page.body, page.url).slice(0, 3), ...["/feed/", "/rss", "/rss.xml"].map((p) => new URL(p, page.url).toString())];
  for (const t of tries) {
    try {
      const r = t === page.url ? page : await get(t);
      if (!isFeed(r.body)) continue;
      const f = parseFeed(r.body, r.url);
      if (!f.items.length) continue;
      const title = f.title || new URL(r.url).hostname.replace(/^www\./, "");
      await addSource(uid, { kind: "article", feed_url: r.url, title, image: favicon(page.url), category: "Dodano" }, f.items);
      return { title };
    } catch (e) { console.warn("feed add", t, (e as Error)?.message); }
  }
  throw new UserError("Na tej strani ne najdem vira novic (RSS).");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Napačna metoda." }, 405);
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who, error } = await admin.auth.getUser(token);
  if (error || !who?.user) return json({ error: "Nisi prijavljen." }, 401);
  const uid = who.user.id;
  const { data: blocked, error: be } = await admin.from("blocked_users").select("user_id").eq("user_id", uid).maybeSingle();
  if (be || blocked) return json({ error: "Ni dovoljeno." }, 403);
  // deno-lint-ignore no-explicit-any
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Napačna zahteva." }, 400); }
  try {
    if (body?.action === "refresh") return json(await refresh(uid));
    if (body?.action === "add") return json(await add(uid, body.input, body.kind));
    return json({ error: "Neznano dejanje." }, 400);
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message, user: true });
    console.error(e);
    return json({ error: "Napaka strežnika." }, 500);
  }
});
