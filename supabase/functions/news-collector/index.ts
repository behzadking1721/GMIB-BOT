// GMIB edge function: news-collector v1
import { createClient } from "npm:@supabase/supabase-js@2.58.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SUPABASE_URL, SERVICE_ROLE);

async function hashUrl(url: string): Promise<string> {
  const data = new TextEncoder().encode(url);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function decodeEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function tagText(block: string, tag: string): string | null {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? decodeEntities(m[1]).trim() : null;
}

function splitItems(xml: string): string[] {
  const items: string[] = [];
  const re = /<(item|entry)[\s\S]*?<\/(item|entry)>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) items.push(m[0]);
  return items;
}

function categorize(title: string): { market: string; topic: string; importance: number } {
  const t = title.toLowerCase();
  const BREAKING_WORDS = ["breaking", "hack", "exploit", "crash", "surge", "plunge", "rate decision", "fed ", "ecb ", "bank of england", "war", "sanction"];
  let market = "economy";
  if (/(bitcoin|ethereum|crypto|altcoin|binance|coinbase|stablecoin|tether|usdt|etf)/.test(t)) market = "crypto";
  else if (/(forex|dollar|dxy|currency|eur\/usd|gbp\/usd|usd\/jpy|central bank)/.test(t)) market = "forex";
  else if (/(gold|oil|silver|copper|commodit|crude|brent|natural gas)/.test(t)) market = "commodities";
  else if (/(iran|rial|toman|tehran|tse|bourse)/.test(t)) market = "iranian";
  else if (/(stock|index|nasdaq|sp 500|dow|s&p|earnings|ipo|shares)/.test(t)) market = "stocks";

  let topic = "general";
  if (/(hack|exploit|breach|security)/.test(t)) topic = "security";
  else if (/(etf|institutional|fund)/.test(t)) topic = "institutional";
  else if (/(regulat|sec|cftc|law|ban)/.test(t)) topic = "regulation";
  else if (/(exchange)/.test(t)) topic = "exchange";

  const importance = BREAKING_WORDS.some((w) => t.includes(w)) ? 5 : 3;
  const isBreaking = importance >= 5;

  return { market, topic, importance, isBreaking };
}

async function fetchFeed(source: any): Promise<number> {
  if (!source.website || !source.active) return 0;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10000);
    const res = await fetch(source.website, { signal: ctrl.signal, headers: { "User-Agent": "GMIB/1.0 (news collector)" } });
    clearTimeout(t);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const items = splitItems(xml).slice(0, 20);

    let inserted = 0;
    for (const item of items) {
      const title = tagText(item, "title");
      const link = tagText(item, "link") ?? item.match(/<link[^>]*href="([^"]+)"/i)?.[1] ?? null;
      const pub = tagText(item, "pubDate") ?? tagText(item, "published") ?? tagText(item, "updated");
      if (!title || !link) continue;
      const url = link.startsWith("http") ? link : `https://${link}`;
      const urlHash = await hashUrl(url);
      const cat = categorize(title);
      let publishedAt: string | null = null;
      if (pub) {
        const d = new Date(pub);
        publishedAt = Number.isNaN(d.getTime()) ? null : d.toISOString();
      }
      const { error } = await db.from("news_items").upsert(
        {
          source_id: source.id,
          url,
          url_hash: urlHash,
          title: title.slice(0, 300),
          market: cat.market,
          topic: cat.topic,
          importance: cat.importance,
          is_breaking: cat.isBreaking,
          published_at: publishedAt ?? new Date().toISOString(),
        },
        { onConflict: "url_hash", ignoreDuplicates: true }
      );
      if (!error) inserted++;
    }
    await db.from("source_health").insert({
      source_id: source.id,
      ok: true,
      latency_ms: 0,
      error: null,
    });
    return inserted;
  } catch (e) {
    await db.from("source_health").insert({
      source_id: source.id,
      ok: false,
      latency_ms: null,
      error: String((e as any)?.message ?? e).slice(0, 300),
    });
    return 0;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  try {
    const { data: sources } = await db.from("news_sources").select("*").eq("active", true).eq("kind", "rss");
    let total = 0;
    for (const s of sources ?? []) {
      total += await fetchFeed(s);
    }
    await db.from("system_logs").insert({
      scope: "news-collector",
      level: "info",
      message: `Collected ${total} new items from ${sources?.length ?? 0} sources`,
    });
    return new Response(JSON.stringify({ ok: true, collected: total }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    await db.from("system_logs").insert({
      scope: "news-collector",
      level: "error",
      message: String((err as any)?.message ?? err),
    });
    return new Response(JSON.stringify({ error: "internal" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
