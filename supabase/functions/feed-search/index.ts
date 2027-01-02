// Edge Function `feed-search`: predlogi virov ob tipkanju (feed.html → Viri).
// { query } → { results: [{ title, url, site, youtube, readers }] }
// Išče v javnem imeniku Feedly; kliče ga strežnik, ker brskalnik ne sme (CORS).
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
  try {
    const res = await fetch("https://cloud.feedly.com/v3/search/feeds?count=30&query=" + encodeURIComponent(query), {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; FeedReader/1.0)" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return json({ results: tidy((await res.json()).results ?? []) });
  } catch (e) {
    console.error(e);
    return json({ error: "Iskanje trenutno ne deluje." });
  }
});
