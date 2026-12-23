// GMIB Edge Function: news-collector v2
import { createClient } from "npm:@supabase/supabase-js@2.58.0";
import {
  categorize,
  cleanSummary,
  extractLink,
  extractTag,
  isRelevantTitle,
  normalizeUrl,
  splitFeedItems,
  validPublishedAt,
} from "../_shared/news-helpers.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SECRET_KEYS_RAW = Deno.env.get("SUPABASE_SECRET_KEYS") ?? "";
let SECRET_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
if (SECRET_KEYS_RAW) {
  try { SECRET_KEY = JSON.parse(SECRET_KEYS_RAW)["default"] ?? SECRET_KEY; } catch { /* legacy fallback */ }
}
if (!SECRET_KEY) throw new Error("Supabase server secret key is not configured");
const db = createClient(SUPABASE_URL, SECRET_KEY);

const PUBLISHABLE_KEYS_RAW = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "";
let AUTH_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
if (PUBLISHABLE_KEYS_RAW) {
  try { AUTH_KEY = JSON.parse(PUBLISHABLE_KEYS_RAW)["default"] ?? AUTH_KEY; } catch { /* legacy fallback */ }
}
const authClient = AUTH_KEY
  ? createClient(SUPABASE_URL, AUTH_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

type Source = {
  id: string;
  name: string;
  category: string;
  website: string | null;
  active: boolean;
};

async function isMainAdminBearer(req: Request): Promise<boolean | null> {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token || !authClient) return null;
  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: profile, error: profileError } = await db
    .from("profiles").select("role").eq("id", data.user.id).maybeSingle();
  if (profileError) return false;
  return profile?.role === "main_admin";
}

async function hashUrl(url: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function recordHealth(sourceId: string, ok: boolean, latencyMs: number, error: string | null) {
  const { error: insertError } = await db.from("source_health").insert({
    source_id: sourceId,
    ok,
    latency_ms: Math.max(0, Math.round(latencyMs)),
    error,
  });
  if (insertError) console.error("source_health insert failed", sourceId, insertError.message);
}

async function fetchFeed(source: Source) {
  const started = performance.now();
  if (!source.website || !source.active) {
    await recordHealth(source.id, false, 0, "Missing feed URL or source is inactive");
    return { source: source.name, fetched: 0, inserted: 0, error: "Missing feed URL or inactive" };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(source.website, {
      signal: controller.signal,
      headers: {
        "User-Agent": "GMIB/2.0 (+https://t.me/GMIB_GlobalBot; news feed reader)",
        "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
      },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const xml = await response.text();
    if (!/<(?:rss|feed|rdf:RDF)\b/i.test(xml) && !/<(?:item|entry)\b/i.test(xml)) {
      throw new Error("Response does not look like an RSS/Atom feed");
    }

    const items = splitFeedItems(xml).slice(0, 30);
    let inserted = 0;
    let skipped = 0;
    for (const item of items) {
      const title = extractTag(item, "title");
      const rawLink = extractLink(item);
      const url = rawLink ? normalizeUrl(rawLink) : null;
      if (!title || !url) { skipped++; continue; }

      const published = validPublishedAt(
        extractTag(item, "pubDate") ??
        extractTag(item, "published") ??
        extractTag(item, "updated") ??
        extractTag(item, "dc:date")
      );

      // Keep old stories out of the active news pool; undated items remain stored
      // but are excluded from Telegram reports until a reliable date is available.
      if (published) {
        const publishedMs = Date.parse(published);
        const nowMs = Date.now();
        if (publishedMs < nowMs - 7 * 24 * 60 * 60 * 1000 || publishedMs > nowMs + 24 * 60 * 60 * 1000) {
          skipped++;
          continue;
        }
      }
      if (!isRelevantTitle(title, source.category)) {
        skipped++;
        continue;
      }
      const summaryRaw =
        extractTag(item, "description") ??
        extractTag(item, "summary") ??
        extractTag(item, "content:encoded") ??
        extractTag(item, "content");
      const cat = categorize(title, source.category);
      const urlHash = await hashUrl(url);

      // INSERT + ignoreDuplicates + select returns rows actually inserted, not conflicts.
      const { data, error } = await db.from("news_items").upsert({
        source_id: source.id,
        url,
        url_hash: urlHash,
        title: title.slice(0, 300),
        summary: cleanSummary(summaryRaw),
        market: cat.market,
        topic: cat.topic,
        importance: cat.importance,
        is_breaking: cat.isBreaking,
        published_at: published,
      }, { onConflict: "url_hash", ignoreDuplicates: true }).select("id");

      if (error) throw new Error(`Database insert failed: ${error.message}`);
      inserted += data?.length ?? 0;
    }

    const latencyMs = performance.now() - started;
    await recordHealth(source.id, true, latencyMs, null);
    return { source: source.name, fetched: items.length, inserted, skipped, error: null, latency_ms: Math.round(latencyMs) };
  } catch (error) {
    const latencyMs = performance.now() - started;
    const message = error instanceof Error ? error.message : String(error);
    await recordHealth(source.id, false, latencyMs, message.slice(0, 300));
    return { source: source.name, fetched: 0, inserted: 0, error: message.slice(0, 200), latency_ms: Math.round(latencyMs) };
  } finally {
    clearTimeout(timeout);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }), {
      status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const authorized = await isMainAdminBearer(req);
  if (authorized === null) return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
  if (!authorized) return new Response(JSON.stringify({ error: "forbidden" }), {
    status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

  try {
    const { data: sources, error: sourceError } = await db
      .from("news_sources").select("id,name,category,website,active")
      .eq("active", true).eq("kind", "rss");
    if (sourceError) throw sourceError;

    const results = [];
    const BATCH_SIZE = 5;
    const sourceList = (sources ?? []) as Source[];
    for (let i = 0; i < sourceList.length; i += BATCH_SIZE) {
      const batch = sourceList.slice(i, i + BATCH_SIZE);
      // Bounded parallelism: 5 feeds at a time keeps total wall-clock well
      // inside the edge function limit while staying polite to feed hosts.
      const batchResults = await Promise.all(batch.map((source) => fetchFeed(source)));
      results.push(...batchResults);
    }

    const totalInserted = results.reduce((sum, result) => sum + result.inserted, 0);
    const failed = results.filter((result) => result.error).length;
    const meta = { sources: results, source_count: results.length, failed_count: failed, inserted_count: totalInserted };
    const { error: logError } = await db.from("system_logs").insert({
      scope: "news-collector",
      level: failed ? "warn" : "info",
      message: `Collected ${totalInserted} new news items from ${results.length} RSS sources (${failed} failed)`,
      meta,
    });
    if (logError) console.error("collector log insert failed", logError.message);

    return new Response(JSON.stringify({
      ok: true,
      collected: totalInserted,
      sources_checked: results.length,
      sources_failed: failed,
      results,
    }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.from("system_logs").insert({
      scope: "news-collector", level: "error", message: message.slice(0, 500),
    });
    return new Response(JSON.stringify({ error: "internal", message: "News collection failed" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
