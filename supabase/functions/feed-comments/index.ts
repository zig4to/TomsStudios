// Edge Function `feed-comments`: komentarji YouTube videa iz feeda (feed.html), samo branje.
// { video, page? } → { comments: [{ author, avatar, text, likes, replies, at }], next } ali { error }
// YouTube Data API commentThreads.list (1 enota na klic), skrivnost YOUTUBE_API_KEY.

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
const TTL = 10 * 60_000;
const cache = new Map<string, { at: number; body: unknown }>();

async function read(video: string, page: string) {
  const key = video + " " + page;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.body;
  if (!YT_KEY) return { error: "Komentarji še niso nastavljeni." };
  const q = new URLSearchParams({ part: "snippet", videoId: video, order: "relevance", maxResults: "20", textFormat: "plainText" });
  if (page) q.set("pageToken", page);
  const res = await fetch("https://www.googleapis.com/youtube/v3/commentThreads?" + q, {
    headers: { "X-Goog-Api-Key": YT_KEY },
    signal: AbortSignal.timeout(8000),
  });
  const d = await res.json();
  if (!res.ok) {
    const reason = d?.error?.errors?.[0]?.reason ?? d?.error?.status ?? String(res.status);
    if (reason === "commentsDisabled") return { error: "Komentarji so izklopljeni." };
    console.error("youtube comments", res.status, reason);
    if (reason === "videoNotFound") return { error: "Videa ni več na YouTubu." };
    if (/quota|rateLimit/i.test(reason)) return { error: "Dnevna količina branja komentarjev je porabljena. Poskusi jutri." };
    return { error: "YouTube je branje komentarjev zavrnil (" + reason + ")." };
  }
  // deno-lint-ignore no-explicit-any
  const comments = (d.items ?? []).map((t: any) => {
    const c = t.snippet?.topLevelComment?.snippet ?? {};
    return {
      author: String(c.authorDisplayName ?? "").slice(0, 100),
      avatar: /^https:\/\//.test(c.authorProfileImageUrl ?? "") ? c.authorProfileImageUrl : null,
      text: String(c.textDisplay ?? "").slice(0, 5000),
      likes: Number(c.likeCount) || 0,
      replies: Number(t.snippet?.totalReplyCount) || 0,
      at: c.publishedAt,
    };
  });
  const body = { comments, next: d.nextPageToken ?? null };
  if (cache.size > 300) cache.clear();
  cache.set(key, { at: Date.now(), body });
  return body;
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
  const video = String(body?.video ?? ""), page = String(body?.page ?? "");
  if (!/^[\w-]{11}$/.test(video) || !/^[\w=%-]{0,1000}$/.test(page)) return json({ error: "Napačna zahteva." }, 400);
  // samo videi iz feeda ali iz naključnih vsebin (feed-explore), da ključ ne postane splošen bralnik YouTuba
  const [inFeed, random] = await Promise.all([
    admin.from("feed_items").select("id").eq("video_id", video).limit(1),
    admin.from("feed_youtube_cache").select("query").like("query", "NEW:%").contains("results", JSON.stringify([{ video_id: video }])).limit(1),
  ]);
  if (!inFeed.data?.length && !random.data?.length) return json({ error: "Tega videa ni več v feedu." });
  try { return json(await read(video, page)); } catch (e) {
    console.error("youtube comments", (e as Error)?.message);
    return json({ error: "Komentarjev trenutno ni mogoče naložiti." });
  }
});
