// GMIB Edge Function: news-collector v2
import { createClient } from "npm:@supabase/supabase-js@2.58.0";
import {
  categorize,
  cleanSummary,
  isRelevantTitle,
  normalizeUrl,
  validPublishedAt,
} from "../_shared/news-helpers.ts";
import { isKnownDeadFeedUrl, safeFetchFeed } from "../_shared/source-validation.ts";
import {
  operationalCooldownSeconds, operationalFingerprint,
} from "../_shared/operational-log.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, X-GMIB-Internal-Secret",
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
  owner_id: string | null;
  owner_chat_id: string | null;
  name: string;
  category: string;
  language: string | null;
  website: string | null;
  feed_url: string | null;
  active: boolean;
};

async function resolveDns(hostname: string): Promise<string[]> {
  const resolve = (Deno as any).resolveDns;
  if (typeof resolve !== "function") throw new Error("resolveDns not implemented");
  const [a, aaaa] = await Promise.all([
    resolve(hostname, "A").catch(() => []),
    resolve(hostname, "AAAA").catch(() => []),
  ]);
  return [...a, ...aaaa];
}

function safeSecretEqual(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = new TextEncoder().encode(provided);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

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

async function authorizeCollector(req: Request): Promise<boolean | null> {
  const internalSecret = req.headers.get("x-gmib-internal-secret");
  if (internalSecret !== null) {
    return safeSecretEqual(internalSecret, Deno.env.get("GMIB_INTERNAL_SECRET") ?? "")
      ? true
      : null;
  }
  return isMainAdminBearer(req);
}

async function hashUrl(url: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function recordHealth(
  sourceId: string,
  ok: boolean,
  latencyMs: number,
  error: string | null,
  feedFormat?: string,
) {
  const { error: insertError } = await db.from("source_health").insert({
    source_id: sourceId,
    ok,
    latency_ms: Math.max(0, Math.round(latencyMs)),
    error,
  });
  if (insertError) console.error("source_health insert failed", sourceId, insertError.message);
  const { error: statusError } = await db.from("news_sources").update({
    status: ok ? "green" : "red",
    ...(feedFormat ? { feed_format: feedFormat } : {}),
  }).eq("id", sourceId);
  if (statusError) console.error("source status update failed", sourceId, statusError.message);
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index]);
    }
  }));
  return results;
}

async function fetchFeed(source: Source) {
  const started = performance.now();
  const feedUrl = source.feed_url ?? source.website;
  if (!feedUrl || !source.active) {
    await recordHealth(source.id, false, 0, "Missing feed URL or source is inactive");
    return { source: source.name, fetched: 0, inserted: 0, error: "Missing feed URL or inactive" };
  }

  try {
    // Every collection revalidates the URL and every redirect. A source that
    // was public when created cannot later redirect the collector to a
    // private/metadata address without being rejected here.
    const inspected = await safeFetchFeed(feedUrl, {
      timeoutMs: 12000,
      maxBytes: 2_000_000,
      maxRedirects: 3,
      resolveDns,
    });
    const items = inspected.items.slice(0, 30);
    const isCustomSource = source.owner_id !== null || source.owner_chat_id !== null;
    let inserted = 0;
    let skipped = 0;
    for (const item of items) {
      const title = item.title;
      const url = normalizeUrl(item.url);
      if (!title || !url) { skipped++; continue; }

      const published = validPublishedAt(item.publishedAt);
      if (published) {
        const publishedMs = Date.parse(published);
        const nowMs = Date.now();
        if (publishedMs < nowMs - 7 * 24 * 60 * 60 * 1000 || publishedMs > nowMs + 24 * 60 * 60 * 1000) {
          skipped++;
          continue;
        }
      }
      // A source added by a chat admin is trusted for the market they chose.
      // This also keeps Persian custom feeds from being rejected by the
      // mostly-English relevance terms used for global defaults.
      if (!isCustomSource && !isRelevantTitle(title, source.category)) {
        skipped++;
        continue;
      }
      const cat = categorize(title, source.category);
      const urlHash = await hashUrl(url);

      // Dedup is per source, preserving ownership isolation when the same
      // article is available from both a private and a global feed.
      const { data, error } = await db.from("news_items").upsert({
        source_id: source.id,
        url,
        url_hash: urlHash,
        title: title.slice(0, 300),
        summary: cleanSummary(item.summary),
        market: isCustomSource ? source.category : cat.market,
        topic: cat.topic,
        language: source.language === "fa" ? "fa" : "en",
        importance: cat.importance,
        is_breaking: cat.isBreaking,
        published_at: published,
      }, { onConflict: "source_id,url_hash", ignoreDuplicates: true }).select("id");

      if (error) throw new Error(`Database insert failed: ${error.message}`);
      inserted += data?.length ?? 0;
    }

    const latencyMs = performance.now() - started;
    await recordHealth(source.id, true, latencyMs, null, inspected.format);
    return { source: source.name, fetched: items.length, inserted, skipped, error: null, latency_ms: Math.round(latencyMs) };
  } catch (error) {
    const latencyMs = performance.now() - started;
    const message = error instanceof Error ? error.message : String(error);
    await recordHealth(source.id, false, latencyMs, message.slice(0, 300));
    return { source: source.name, fetched: 0, inserted: 0, error: message.slice(0, 200), latency_ms: Math.round(latencyMs) };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }), {
      status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const authorized = await authorizeCollector(req);
  if (authorized === null) return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
  if (!authorized) return new Response(JSON.stringify({ error: "forbidden" }), {
    status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

  try {
    const { data: sources, error: sourceError } = await db
      .from("news_sources").select("id,owner_id,owner_chat_id,name,category,language,website,feed_url,active")
      .eq("active", true).eq("kind", "rss");
    if (sourceError) throw sourceError;

    // The legacy Reuters public feed is permanently unavailable. Skip it
    // without another health row or repeated operational warning; the
    // migration also deactivates the seeded row while preserving it.
    const collectableSources = ((sources ?? []) as Source[]).filter(
      (source) => !isKnownDeadFeedUrl(source.feed_url ?? source.website),
    );
    // Three feeds at a time bounds the burst as personal sources are added.
    // Each fetch also has its own timeout, redirect and response-size caps.
    const results = await mapWithConcurrency(collectableSources, 3, fetchFeed);

    const totalInserted = results.reduce((sum, result) => sum + result.inserted, 0);
    const failed = results.filter((result) => result.error).length;
    const meta = { sources: results, source_count: results.length, failed_count: failed, inserted_count: totalInserted };
    const level = failed ? "warn" : "info";
    const message = `Collected ${totalInserted} new news items from ${results.length} news sources (${failed} failed)`;
    let shouldLog = true;
    if (failed) {
      const failedNames = results.filter((r) => r.error).map((r) => r.source).sort().join(",");
      const { data: claim, error: claimError } = await db.rpc("claim_operational_log", {
        p_fingerprint: operationalFingerprint("news-collector", level, `sources failed: ${failedNames}`),
        p_scope: "news-collector", p_level: level, p_message: message,
        p_cooldown_seconds: operationalCooldownSeconds(level),
      });
      const row = Array.isArray(claim) ? claim[0] : claim;
      if (!claimError && row?.should_log === false) shouldLog = false;
      if (claimError) console.error("operational log claim failed", claimError.message);
    }
    if (shouldLog) {
      const { error: logError } = await db.from("system_logs").insert({
        scope: "news-collector", level, message, meta,
      });
      if (logError) console.error("collector log insert failed", logError.message);
    }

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
