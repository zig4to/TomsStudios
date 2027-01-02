// Edge Function `feed-search`: predlogi virov ob tipkanju (feed.html → Viri).
// { query } → { results: [{ title, url, site, image, youtube, readers }] }
// Išče v javnem imeniku Feedly in med YouTube kanali po točnem imenu (@ime); kliče ga strežnik, ker brskalnik ne sme (CORS).
// { query, youtube: true } → iskanje kanalov prek YouTube Data API (skrivnost YOUTUBE_API_KEY, 022_feed_youtube_cache.sql).
// Izbrani vir doda in preveri funkcija `feed` (action: "add").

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

const UA = "Mozilla/5.0 (compatible; FeedReader/1.0)";
const DAY = 24 * 3600 * 1000;
const YEAR = 365 * DAY;
const YT_KEY = Deno.env.get("YOUTUBE_API_KEY")?.trim() ?? "";
const YT_PER_USER = 25; // iskanj na uporabnika na dan
console.log("YOUTUBE_API_KEY: " + (YT_KEY ? "nastavljen" : "manjka"));

const unescape = (s: string) =>
  s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

const https = (s: unknown) => (typeof s === "string" && /^https:\/\//.test(s) ? s : null);

// deno-lint-ignore no-explicit-any
function tidy(rows: any[]) {
  const seen = new Set<string>();
  const out = [];
  for (const r of rows) {
    let u: URL;
    try { u = new URL(String(r.feedId ?? r.id ?? "").replace(/^feed\//, "")); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    // ugasnjeni viri: stari YouTube naslovi, Reddit (brez prijave ne deluje), leto dni brez objave
    if (/(^|\.)(gdata\.youtube|reddit)\.com$/.test(u.hostname)) continue;
    if (r.lastUpdated && Date.now() - r.lastUpdated > YEAR) continue;
    const yt = /(^|\.)youtube\.com$/.test(u.hostname);
    const channel = u.searchParams.get("channel_id");
    if (yt && !/^UC[\w-]{22}$/.test(channel ?? "")) continue;
    const url = yt ? "https://www.youtube.com/channel/" + channel : u.toString();
    const key = url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
    const title = String(r.title ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!title || seen.has(key)) continue;
    seen.add(key);
    let site = u.hostname;
    try { site = new URL(r.website).hostname; } catch { /* ostane gostitelj vira */ }
    const image = https(r.iconUrl) ?? https(r.visualUrl) ??
      (yt ? null : "https://www.google.com/s2/favicons?sz=64&domain=" + site.replace(/^www\./, ""));
    out.push({ title, url, image, site: yt ? "YouTube" : site.replace(/^www\./, ""), youtube: yt, readers: Number(r.subscribers) || 0 });
  }
  return out.slice(0, 12);
}

// Feedly ne pozna vseh kanalov, zato preverimo še, ali obstaja youtube.com/@<vpisano>.
async function byHandle(query: string) {
  const handle = query.replace(/^@/, "").replace(/\s+/g, "");
  if (!/^[\p{L}\p{N}._-]{3,30}$/u.test(handle)) return [];
  const res = await fetch("https://www.youtube.com/@" + encodeURIComponent(handle), {
    headers: { "User-Agent": UA, "Cookie": "SOCS=CAI" },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok || !res.body) { await res.body?.cancel(); return []; }
  // stran ima več MB, potrebujemo pa samo glavo
  const dec = new TextDecoder();
  let html = "", id: string | undefined, title: string | undefined;
  for await (const chunk of res.body) {
    html += dec.decode(chunk, { stream: true });
    id = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/)?.[1];
    title = html.match(/<meta property="og:title" content="([^"]+)"/)?.[1];
    if ((id && title && /property="og:image" content="[^"]+"/.test(html)) || html.length > 3_000_000) break;
  }
  if (!id || !title) return [];
  const image = https(html.match(/<meta property="og:image" content="([^"]+)"/)?.[1])?.replace(/=s\d+-/, "=s88-") ?? null;
  return [{ image, title: unescape(title).slice(0, 120), url: "https://www.youtube.com/channel/" + id, site: "YouTube · @" + handle, youtube: true, readers: 0 }];
}

async function byFeedly(query: string) {
  const res = await fetch("https://cloud.feedly.com/v3/search/feeds?count=30&query=" + encodeURIComponent(query), {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return tidy((await res.json()).results ?? []);
}

async function byYoutube(raw: string, uid: string) {
  const query = raw.toLowerCase().replace(/\s+/g, " ");
  const { data: hit } = await admin.from("feed_youtube_cache").select("results").eq("query", query)
    .gt("created_at", new Date(Date.now() - 30 * DAY).toISOString()).maybeSingle();
  // starejši zapisi so brez slik → poišči znova
  // deno-lint-ignore no-explicit-any
  if (hit && hit.results.every((r: any) => "image" in r)) return { results: hit.results };
  if (!YT_KEY) return { error: "Iskanje na YouTubu še ni nastavljeno." };
  const { count } = await admin.from("feed_youtube_cache").select("query", { count: "exact", head: true })
    .eq("user_id", uid).gt("created_at", new Date(Date.now() - DAY).toISOString());
  if ((count ?? 0) >= YT_PER_USER) return { error: "Za danes si porabil vsa iskanja na YouTubu. Poskusi jutri ali prilepi povezavo." };

  const res = await fetch("https://www.googleapis.com/youtube/v3/search?" + new URLSearchParams({
    part: "snippet", type: "channel", maxResults: "10", q: raw,
  }), { headers: { "X-Goog-Api-Key": YT_KEY }, signal: AbortSignal.timeout(8000) });
  const d = await res.json();
  if (!res.ok) {
    const reason = d?.error?.errors?.[0]?.reason ?? d?.error?.status;
    console.error("youtube api", res.status, reason);
    return { error: /quota|rateLimit/i.test(reason ?? "")
      ? "Dnevna količina iskanj na YouTubu je porabljena. Poskusi jutri ali prilepi povezavo."
      : "YouTube je iskanje zavrnil (" + (reason ?? res.status) + ")." };
  }
  // deno-lint-ignore no-explicit-any
  const results = (d.items ?? []).filter((i: any) => /^UC[\w-]{22}$/.test(i?.id?.channelId ?? "")).map((i: any) => {
    const about = unescape(i.snippet?.description ?? "").replace(/\s+/g, " ").trim().slice(0, 70);
    return {
      title: unescape(i.snippet?.title ?? "").slice(0, 120), url: "https://www.youtube.com/channel/" + i.id.channelId,
      image: https(i.snippet?.thumbnails?.default?.url),
      site: "YouTube" + (about ? " · " + about : ""), youtube: true, readers: 0,
    };
  });
  const { error } = await admin.from("feed_youtube_cache")
    .upsert({ query, results, user_id: uid, created_at: new Date().toISOString() });
  if (error) console.error(error);
  return { results };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Napačna metoda." }, 405);
  const { data: who, error } = await admin.auth.getUser((req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, ""));
  if (error || !who?.user) return json({ error: "Nisi prijavljen." }, 401);
  const { data: blocked, error: be } = await admin.from("blocked_users").select("user_id").eq("user_id", who.user.id).maybeSingle();
  if (be || blocked) return json({ error: "Ni dovoljeno." }, 403);
  // deno-lint-ignore no-explicit-any
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Napačna zahteva." }, 400); }
  const query = typeof body?.query === "string" ? body.query.trim().slice(0, 80) : "";
  if (query.length < 2) return json({ results: [] });
  if (body.youtube === true) {
    try { return json(await byYoutube(query, who.user.id)); } catch (e) {
      console.error("youtube api", (e as Error)?.message);
      return json({ error: "Iskanje na YouTubu trenutno ne deluje." });
    }
  }
  const [yt, dir] = await Promise.allSettled([byHandle(query), byFeedly(query)]);
  if (yt.status === "rejected") console.error("youtube", yt.reason);
  if (dir.status === "rejected") console.error("feedly", dir.reason);
  const channel = yt.status === "fulfilled" ? yt.value : [];
  const rest = dir.status === "fulfilled" ? dir.value : [];
  if (dir.status === "rejected" && !channel.length) return json({ error: "Iskanje trenutno ne deluje." });
  return json({ results: [...channel, ...rest.filter((r) => r.url !== channel[0]?.url)] });
});
