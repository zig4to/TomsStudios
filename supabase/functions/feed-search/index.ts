// Edge Function `feed-search`: predlogi virov ob tipkanju (feed.html → Viri).
// { query } → { results: [{ title, url, site, youtube, readers }] }
// Išče v javnem imeniku Feedly in med YouTube kanali po točnem imenu (@ime); kliče ga strežnik, ker brskalnik ne sme (CORS).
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
const YEAR = 365 * 24 * 3600 * 1000;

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
    out.push({ title, url, site: yt ? "YouTube" : site.replace(/^www\./, ""), youtube: yt, readers: Number(r.subscribers) || 0 });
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
    if ((id && title) || html.length > 3_000_000) break;
  }
  if (!id || !title) return [];
  title = title.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return [{ title: title.slice(0, 120), url: "https://www.youtube.com/channel/" + id, site: "YouTube · @" + handle, youtube: true, readers: 0 }];
}

async function byFeedly(query: string) {
  const res = await fetch("https://cloud.feedly.com/v3/search/feeds?count=30&query=" + encodeURIComponent(query), {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return tidy((await res.json()).results ?? []);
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
  const [yt, dir] = await Promise.allSettled([byHandle(query), byFeedly(query)]);
  if (yt.status === "rejected") console.error("youtube", yt.reason);
  if (dir.status === "rejected") console.error("feedly", dir.reason);
  const channel = yt.status === "fulfilled" ? yt.value : [];
  const rest = dir.status === "fulfilled" ? dir.value : [];
  if (dir.status === "rejected" && !channel.length) return json({ error: "Iskanje trenutno ne deluje." });
  return json({ results: [...channel, ...rest.filter((r) => r.url !== channel[0]?.url)] });
});
