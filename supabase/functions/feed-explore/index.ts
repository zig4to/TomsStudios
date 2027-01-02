// Edge Function `feed-explore`: zadnji videi in Shorts kanalov, ki jih uporabnik (še) ne spremlja (feed.html → Vse → »Pokaži tudi naključno«).
// { channels: ["UC…", …] } → { items: [{ source_id, kind, source, url, title, video_id, published_at }] }, oblika kot feed_list()
// Bere javne sezname RSS, zato ne porablja količine YouTube Data API. Samo kanali, ki jih je predlagal
// feed-suggest ali so med viri. Predpomnilnik: feed_youtube_cache, query = "NEW:<kanal>" (bere ga tudi feed-comments).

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

const MAX_CHANNELS = 8;
const PER_KIND = 3;
const HOUR = 3600 * 1000;
const FRESH = 12 * HOUR;
const OLDEST = 365 * 24 * HOUR;

type Item = { source_id: string; kind: string; source: string; url: string; title: string; video_id: string; published_at: string };

const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&").trim();
const tag = (xml: string, name: string) => decode(xml.match(new RegExp("<" + name + ">([^<]*)</" + name + ">"))?.[1] ?? "");

export function parse(xml: string, channel: string, kind: string): Item[] {
  const out: Item[] = [];
  for (const e of xml.split("<entry>").slice(1)) {
    const id = tag(e, "yt:videoId"), title = tag(e, "title"), t = Date.parse(tag(e, "published"));
    if (!/^[\w-]{11}$/.test(id) || !title || !(Date.now() - t < OLDEST)) continue;
    out.push({
      source_id: channel, kind, source: tag(e, "name").slice(0, 120), title: title.slice(0, 300), video_id: id,
      url: "https://www.youtube.com/" + (kind === "shorts" ? "shorts/" : "watch?v=") + id,
      published_at: new Date(t).toISOString(),
    });
    if (out.length === PER_KIND) break;
  }
  return out;
}

// UUSH… = Shorts, UULF… = običajni videi; 404 = kanal te vrste nima
async function read(channel: string): Promise<Item[]> {
  const parts = await Promise.all((["shorts", "video"] as const).map(async (kind) => {
    const list = (kind === "shorts" ? "UUSH" : "UULF") + channel.slice(2);
    const res = await fetch("https://www.youtube.com/feeds/videos.xml?playlist_id=" + list, { signal: AbortSignal.timeout(6000) });
    const body = await res.text();
    if (res.status === 404) return [];
    if (!res.ok) throw new Error("HTTP " + res.status);
    return parse(body, channel, kind);
  }));
  return parts.flat();
}

async function allowed(ids: string[]): Promise<Set<string>> {
  const [cached, own] = await Promise.all([
    admin.from("feed_youtube_cache").select("results").or("query.like.similar2:%,query.eq.POPULAR"),
    admin.from("feed_sources").select("channel_id").in("channel_id", ids),
  ]);
  const ok = new Set<string>((own.data ?? []).map((s) => s.channel_id));
  for (const r of cached.data ?? []) for (const c of r.results as { id: string }[]) ok.add(c.id);
  return ok;
}

async function explore(ids: string[]): Promise<Item[]> {
  const { data, error } = await admin.from("feed_youtube_cache").select("query, results")
    .in("query", ids.map((id) => "NEW:" + id)).gt("created_at", new Date(Date.now() - FRESH).toISOString());
  if (error) throw error;
  const have = new Map<string, Item[]>((data ?? []).map((r) => [r.query.slice(4), r.results as Item[]]));
  const missing = ids.filter((id) => !have.has(id));
  if (missing.length) {
    const ok = await allowed(missing);
    await Promise.all(missing.filter((id) => ok.has(id)).map(async (id) => {
      try { have.set(id, await read(id)); } catch (e) { console.warn("explore", id, (e as Error)?.message); return; }
      const { error } = await admin.from("feed_youtube_cache")
        .upsert({ query: "NEW:" + id, results: have.get(id), user_id: null, created_at: new Date().toISOString() });
      if (error) console.error(error);
    }));
  }
  return [...have.values()].flat();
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
  const ids = [...new Set<string>(Array.isArray(body?.channels) ? body.channels : [])]
    .filter((c) => typeof c === "string" && /^UC[\w-]{22}$/.test(c)).slice(0, MAX_CHANNELS);
  if (!ids.length) return json({ items: [] });
  try { return json({ items: await explore(ids) }); } catch (e) {
    console.error(e);
    return json({ error: "Naključnih vsebin trenutno ni." }, 500);
  }
});
