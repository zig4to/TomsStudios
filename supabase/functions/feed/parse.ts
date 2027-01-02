// Branje virov (RSS, Atom, RDF, YouTube) v enotno obliko. Brez omrežja, da se da preizkusiti lokalno.
import { XMLParser } from "npm:fast-xml-parser@4.5.3";

export type Item = {
  guid: string; url: string; title: string; summary: string | null;
  image: string | null; video_id: string | null; published_at: string; short: boolean;
};

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  processEntities: false, // entitete dekodira clean()
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
});

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", ndash: "–", mdash: "—",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bdquo: "„", laquo: "«", raquo: "»", euro: "€",
  scaron: "š", Scaron: "Š", eacute: "é", bull: "•", middot: "·", deg: "°",
};
export function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== "#") return NAMED[e] ?? m;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
  });
}
// deno-lint-ignore no-explicit-any
const text = (v: any): string => {
  if (v == null) return "";
  if (Array.isArray(v)) return text(v[0]);
  return typeof v === "object" ? text(v["#text"]) : String(v);
};
export function clean(v: unknown, max: number): string {
  const s = decode(
    decode(text(v)).replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " "),
  ).replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}
// deno-lint-ignore no-explicit-any
const arr = (v: any): any[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

export function httpUrl(raw: string, base?: string): string | null {
  try {
    const u = new URL(decode(raw.trim()), base);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch { return null; }
}

// deno-lint-ignore no-explicit-any
function link(e: any, base: string): string | null {
  const links = arr(e.link);
  const alt = links.find((l) => typeof l === "object" && l["@href"] && (!l["@rel"] || l["@rel"] === "alternate"));
  const raw = alt ? alt["@href"] : text(links.find((l) => text(l)));
  return raw ? httpUrl(raw, base) : null;
}

// deno-lint-ignore no-explicit-any
function image(e: any, base: string): string | null {
  const groups = [e, ...arr(e["media:group"])];
  let best: string | null = null, bestW = -1;
  for (const g of groups) {
    for (const m of arr(g["media:content"])) {
      const url = m?.["@url"], type = m?.["@type"] || "";
      if (!url || !(m["@medium"] === "image" || type.startsWith("image/") || (!type && !m["@medium"]))) continue;
      const w = Number(m["@width"]) || 0;
      if (w > bestW && w <= 1400) { best = url; bestW = w; }
    }
  }
  if (!best) for (const g of groups) best ??= arr(g["media:thumbnail"])[0]?.["@url"] ?? null;
  if (!best) best = arr(e.enclosure).find((x) => (x?.["@type"] || "").startsWith("image/"))?.["@url"] ?? null;
  if (!best) {
    const html = decode([e["content:encoded"], e.description, e.content, e.summary].map(text).join(" "));
    best = html.match(/<img[^>]+?src=["']([^"']+)["']/i)?.[1] ?? null;
  }
  // stran teče prek https, zato http slik brskalnik ne bi pokazal
  return best ? httpUrl(best, base)?.replace(/^http:/, "https:") ?? null : null;
}

export const isFeed = (s: string) => /<(rss|feed|rdf:RDF)[\s>]/i.test(s.slice(0, 3000));

export function parseFeed(xml: string, base: string, max = 40): { title: string; items: Item[] } {
  const doc = parser.parse(xml);
  const root = doc.rss?.channel ?? doc.feed ?? doc["rdf:RDF"];
  if (!root) throw new Error("Vir ni veljaven RSS.");
  const head = Array.isArray(root) ? root[0] : root;
  const title = clean((head.channel ?? head).title, 120);
  const now = Date.now();
  const items: Item[] = [];
  for (const e of [...arr(head.item), ...arr(head.entry)]) {
    const url = link(e, base);
    const name = clean(e.title, 300);
    if (!url || !name) continue;
    const t = Date.parse(text(e.pubDate) || text(e.published) || text(e["dc:date"]) || text(e.updated));
    const group = arr(e["media:group"])[0];
    items.push({
      guid: (clean(e.guid, 500) || clean(e.id, 500) || url),
      url,
      title: name,
      summary: clean(e.description ?? e.summary ?? e["content:encoded"] ?? e.content ?? group?.["media:description"], 320) || null,
      image: image(e, base),
      video_id: /^[\w-]{11}$/.test(text(e["yt:videoId"])) ? text(e["yt:videoId"]) : null,
      published_at: new Date(Number.isFinite(t) ? Math.min(t, now) : now).toISOString(),
      short: /youtube\.com\/shorts\//.test(url),
    });
  }
  items.sort((a, b) => (a.published_at < b.published_at ? 1 : -1));
  return { title, items: items.slice(0, max) };
}

// RSS povezave, ki jih stran navede v <head>
export function findFeeds(html: string, base: string): string[] {
  const out: string[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/type=["']?application\/(rss|atom)\+xml/i.test(tag)) continue;
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1] ?? tag.match(/href=([^\s>]+)/i)?.[1];
    const url = href && httpUrl(href, base);
    if (url && !/comments?\b/i.test(url) && !out.includes(url)) out.push(url);
  }
  return out;
}
