// Edge Function `r2`: podpisani URL-ji za datoteke v Cloudflare R2 (Šeri, klepet).
// Brskalnik nalaga/prenaša neposredno v/iz R2; ta funkcija samo preveri pravice
// (enako kot politike na storage.objects v 007_seri.sql in 008_chat.sql) in podpiše.
//
// Skrivnosti (Supabase → Edge Functions → Secrets):
//   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
// (SUPABASE_URL in SUPABASE_SERVICE_ROLE_KEY nastavi Supabase sam.)
//
// Skupni prostor je omejen na QUOTA_BYTES: vsaka datoteka je zapisana v r2_objects
// (012_r2_quota.sql); nalaganje, ki bi mejo preseglo, je zavrnjeno.
//
// Ključ v R2: <area>/<path>, area = "seri" | "chat", path = <user_id>/<uuid>.
// Poizvedbe v bazo tečejo z uporabnikovo prijavo, zato veljajo politike RLS na tabelah.

import { createClient } from "npm:@supabase/supabase-js@2";
import { AwsClient } from "npm:aws4fetch@1.0.20";

const MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
const QUOTA_BYTES = 10 * 1000 * 1000 * 1000; // 10 GB (brezplačni obseg R2)
// koliko dni datoteka šteje v porabo: lifecycle v R2 + 1 dan rezerve
const KEEP_DAYS: Record<string, number> = { seri: 3, chat: 32 };
const CHAT_DAYS = 30;
const MAX_ITEMS = 200;
const AREAS = ["seri", "chat"];
const PATH_RE = /^[0-9a-f-]{36}\/[A-Za-z0-9-]{1,64}$/;

const env = (k: string) => Deno.env.get(k) ?? "";
const BUCKET = env("R2_BUCKET");
const BASE = `https://${env("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com/${BUCKET}/`;
const aws = new AwsClient({
  accessKeyId: env("R2_ACCESS_KEY_ID"),
  secretAccessKey: env("R2_SECRET_ACCESS_KEY"),
  service: "s3",
  region: "auto",
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const gb = (b: number) => (b / 1e9).toLocaleString("sl-SI", { maximumFractionDigits: 1 }) + " GB";

// Rezervira prostor; vrne null (v redu) ali sporočilo za uporabnika.
async function reserve(key: string, uid: string, size: number, area: string): Promise<string | null> {
  const { data, error } = await admin.rpc("r2_reserve", {
    p_key: key, p_user: uid, p_size: size, p_days: KEEP_DAYS[area], p_quota: QUOTA_BYTES,
  });
  if (error) { console.error(error); return "Preverjanje prostora ni uspelo."; }
  if (data?.ok) return null;
  const free = Math.max(0, QUOTA_BYTES - Number(data?.used || 0));
  return `Prostor za datoteke je poln (prosto še ${gb(free)} od ${gb(QUOTA_BYTES)}). ` +
    "Izbriši stare datoteke ali poskusi kasneje.";
}

async function release(keys: string[]) {
  if (!keys.length) return;
  const { error } = await admin.rpc("r2_release", { p_keys: keys });
  if (error) console.error(error);
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

const objUrl = (area: string, path: string) => BASE + area + "/" + path;

async function presign(method: string, url: string, expires: number, params: Record<string, string> = {}) {
  const u = new URL(url);
  u.searchParams.set("X-Amz-Expires", String(expires));
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const signed = await aws.sign(u.toString(), { method, aws: { signQuery: true } });
  return signed.url;
}

// Izvirno ime ob prenosu (šumniki prek filename*). Brez presledkov: v podpisanem
// URL-ju bi postali "+", kar lahko podre preverjanje podpisa.
function disposition(name: string) {
  const ascii = name.replace(/[^\x21-\x7e]|["\\;]/g, "_");
  const utf = encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment;filename="${ascii}";filename*=UTF-8''${utf}`;
}

// Deljena povezava: { token } → pošiljatelj, potek in podpisani URL-ji (predogled + prenos).
// Žeton je 32 hex znakov (naključen), brez prijave; za neveljaven ali potekel → 404.
const TOKEN_RE = /^[0-9a-f]{32}$/;
async function shareGet(token: unknown) {
  const gone = () => json({ error: "Povezava ne obstaja ali je potekla." }, 404);
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return gone();
  const { data: share } = await admin.from("seri_shares")
    .select("id, sender_id, expires_at").eq("token", token)
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (!share) return gone();
  const { data: files } = await admin.from("seri_share_files")
    .select("path, name, size, mime").eq("share_id", share.id).order("created_at");
  if (!files || !files.length) return gone();

  let sender = "Nekdo";
  const { data: u } = await admin.auth.admin.getUserById(share.sender_id);
  if (u?.user) {
    const m = u.user.user_metadata || {};
    const full = [m.first_name, m.last_name].filter(Boolean).join(" ").trim();
    sender = full || (u.user.email || "").split("@")[0] || sender;
  }

  // URL-ji veljajo do poteka povezave, a največ 1 h (stran jih po potrebi osveži)
  const left = Math.floor((Date.parse(share.expires_at) - Date.now()) / 1000);
  const expires = Math.max(60, Math.min(3600, left));
  const list = await Promise.all(files.map(async (f: { path: string; name: string; size: number; mime: string | null }) => ({
    name: f.name,
    size: f.size,
    mime: f.mime,
    url: await presign("GET", objUrl("seri", f.path), expires),
    dl: await presign("GET", objUrl("seri", f.path), expires, { "response-content-disposition": disposition(f.name) }),
  })));
  return json({ sender, expires_at: share.expires_at, files: list });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Napačna metoda." }, 405);

  const missing = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "SUPABASE_SERVICE_ROLE_KEY"]
    .filter((k) => !env(k));
  if (missing.length) {
    console.error("Manjkajo skrivnosti:", missing.join(", "));
    return json({ error: "Strežnik ni pravilno nastavljen (manjka: " + missing.join(", ") + ")." }, 500);
  }

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Napačna zahteva." }, 400); }

  // Javna stran deli.html (brez prijave): seznam datotek deljene povezave.
  if (body?.action === "share_get") {
    try { return await shareGet(body.token); } catch (e) {
      console.error(e);
      return json({ error: "Napaka strežnika." }, 500);
    }
  }

  const auth = req.headers.get("Authorization") ?? "";
  const apikey = req.headers.get("apikey") || env("SUPABASE_ANON_KEY");
  const sb = createClient(env("SUPABASE_URL"), apikey, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: who, error: authErr } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (authErr || !who?.user) return json({ error: "Nisi prijavljen." }, 401);
  const uid = who.user.id;

  const area = body?.area;
  if (!AREAS.includes(area)) return json({ error: "Napačno območje." }, 400);

  const valid = (p: unknown): p is string => typeof p === "string" && PATH_RE.test(p);
  const own = (p: unknown): p is string => valid(p) && p.startsWith(uid + "/");
  const isBlocked = async () => {
    const { data, error } = await sb.rpc("hub_is_blocked");
    return error ? true : data === true;
  };

  try {
    switch (body.action) {
      // Podpisan PUT za nalaganje v svojo mapo.
      case "upload": {
        const size = Number(body.size);
        if (!own(body.path)) return json({ error: "Napačna pot." }, 403);
        if (!Number.isFinite(size) || size < 0) return json({ error: "Napačna velikost." }, 400);
        if (size > MAX_BYTES) return json({ error: "Datoteka je prevelika (največ 2 GB)." }, 413);
        if (await isBlocked()) return json({ error: "Dostop ni dovoljen." }, 403);
        const full = await reserve(area + "/" + body.path, uid, size, area);
        if (full) return json({ error: full }, 507);
        return json({ url: await presign("PUT", objUrl(area, body.path), 3 * 3600) });
      }

      // Podpisani GET-i: items = [{ path, name? }] → urls (null, kjer ni pravice).
      case "get": {
        const items: { path: unknown; name?: unknown }[] = Array.isArray(body.items) ? body.items.slice(0, MAX_ITEMS) : [];
        const expires = Math.min(3600, Math.max(60, Number(body.expires) || 600));
        const allowed = new Set<string>();
        const others = items.map((i) => i.path).filter((p) => valid(p) && !own(p)) as string[];

        if (area === "seri") {
          items.forEach((i) => { if (own(i.path)) allowed.add(i.path); });
          if (others.length) {
            const { data } = await sb.from("seri_transfers").select("path")
              .in("path", others).eq("recipient_id", uid).eq("r2", true)
              .gt("expires_at", new Date().toISOString());
            (data ?? []).forEach((r: { path: string }) => allowed.add(r.path));
          }
        } else if (!(await isBlocked())) {
          items.forEach((i) => { if (own(i.path)) allowed.add(i.path); });
          if (others.length) {
            const since = new Date(Date.now() - CHAT_DAYS * 86400000).toISOString();
            const { data } = await sb.from("chat_messages").select("file_path")
              .in("file_path", others).eq("r2", true).gt("created_at", since);
            (data ?? []).forEach((r: { file_path: string }) => allowed.add(r.file_path));
          }
        }

        const urls = await Promise.all(items.map((i) => {
          if (!valid(i.path) || !allowed.has(i.path)) return null;
          const params: Record<string, string> = {};
          if (typeof i.name === "string" && i.name) params["response-content-disposition"] = disposition(i.name.slice(0, 255));
          return presign("GET", objUrl(area, i.path), expires, params);
        }));
        return json({ urls });
      }

      // Brisanje: svoje datoteke; pri Šeriju tudi prejete (prejemnik pobriše svojo kopijo).
      case "remove": {
        const paths: unknown[] = Array.isArray(body.paths) ? body.paths.slice(0, MAX_ITEMS) : [];
        const allowed = new Set<string>(paths.filter(own) as string[]);
        const others = paths.filter((p) => valid(p) && !own(p)) as string[];
        if (area === "seri" && others.length) {
          const { data } = await sb.from("seri_transfers").select("path").in("path", others).eq("recipient_id", uid);
          (data ?? []).forEach((r: { path: string }) => allowed.add(r.path));
        }
        await Promise.all([...allowed].map((p) => aws.fetch(objUrl(area, p), { method: "DELETE" })));
        await release([...allowed].map((p) => area + "/" + p));
        return json({ removed: allowed.size });
      }

      // Kopija na strežniku (Šeri: ena kopija na prejemnika), samo znotraj svoje mape.
      case "copy": {
        if (!own(body.from) || !own(body.to)) return json({ error: "Napačna pot." }, 403);
        // kopija zasede enako prostora kot izvirnik
        const head = await aws.fetch(objUrl(area, body.from), { method: "HEAD" });
        if (!head.ok) return json({ error: "Kopiranje ni uspelo." }, 502);
        const size = Number(head.headers.get("content-length") || 0);
        const toKey = area + "/" + body.to;
        const full = await reserve(toKey, uid, size, area);
        if (full) return json({ error: full }, 507);
        const res = await aws.fetch(objUrl(area, body.to), {
          method: "PUT",
          headers: { "x-amz-copy-source": `/${BUCKET}/${area}/${body.from}` },
        });
        if (!res.ok) { await release([toKey]); return json({ error: "Kopiranje ni uspelo." }, 502); }
        return json({ ok: true });
      }
    }
    return json({ error: "Neznano dejanje." }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: "Napaka strežnika." }, 500);
  }
});
