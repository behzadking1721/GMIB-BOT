// GMIB Edge Function: source-validate
// Authenticated users test a feed or create a personal source. The owner is
// always taken from the verified JWT; client-supplied owner_id is ignored.
// Main admin may explicitly request scope=global for a default GMIB source.
import { createClient } from "npm:@supabase/supabase-js@2.58.0";
import {
  safeFetchFeed,
  SourceValidationError,
  validateSourceInput,
} from "../_shared/source-validation.ts";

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

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function resolveDns(hostname: string): Promise<string[]> {
  const resolve = (Deno as any).resolveDns;
  if (typeof resolve !== "function") throw new Error("resolveDns not implemented");
  const [a, aaaa] = await Promise.all([
    resolve(hostname, "A").catch(() => []),
    resolve(hostname, "AAAA").catch(() => []),
  ]);
  return [...a, ...aaaa];
}

async function requireUser(req: Request) {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token || !authClient) return null;
  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: profile, error: profileError } = await db
    .from("profiles").select("id, role").eq("id", data.user.id).maybeSingle();
  if (profileError || !profile) return null;
  return profile as { id: string; role: string };
}

async function enforceRateLimit(userId: string): Promise<void> {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count, error } = await db
    .from("source_validation_attempts")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("created_at", since);
  if (error) throw error;
  if ((count ?? 0) >= 20) {
    throw new SourceValidationError("rate_limited", "Too many feed tests. Try again later.", 429);
  }
  const { error: insertError } = await db
    .from("source_validation_attempts").insert({ user_id: userId });
  if (insertError) throw insertError;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const user = await requireUser(req);
  if (!user) return json({ error: "unauthorized", message: "Sign in to add a source." }, 401);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_json", message: "Request body must be JSON." }, 400);
  }

  try {
    const action = body?.action === "create" ? "create" : "validate";
    const scope = body?.scope === "global" ? "global" : "own";
    if (scope === "global" && user.role !== "main_admin") {
      return json({ error: "forbidden", message: "Only the main admin can add default sources." }, 403);
    }
    const input = validateSourceInput(body);
    await enforceRateLimit(user.id);

    const inspected = await safeFetchFeed(input.feedUrl, {
      timeoutMs: 10_000,
      maxBytes: 2_000_000,
      maxRedirects: 3,
      resolveDns,
    });

    if (action === "validate") {
      return json({
        ok: true,
        final_url: inspected.finalUrl,
        item_count: inspected.itemCount,
        sample_titles: inspected.sampleTitles,
        format: inspected.format,
        feed_title: inspected.feedTitle,
        latest_title: inspected.latestItem?.title ?? null,
      });
    }

    const ownerId = scope === "global" ? null : user.id;
    const { data: source, error } = await db.from("news_sources").insert({
      owner_id: ownerId,
      name: input.name,
      category: input.category,
      language: input.language,
      kind: "rss",
      feed_format: inspected.format,
      website: inspected.finalUrl,
      feed_url: inspected.finalUrl,
      status: "green",
      reliability: 3,
      active: true,
    }).select("id,name,category,language,kind,feed_format,website,feed_url,status,reliability,active,owner_id,owner_chat_id,created_at").single();
    if (error) {
      const duplicate = /duplicate|unique/i.test(error.message);
      return json({
        error: duplicate ? "duplicate_source" : "create_failed",
        message: duplicate
          ? "You already have a source with this name or feed URL."
          : "Source could not be created.",
      }, duplicate ? 409 : 500);
    }

    await db.from("source_health").insert({
      source_id: source.id,
      ok: true,
      latency_ms: null,
      error: null,
    });

    return json({
      ok: true,
      source,
      final_url: inspected.finalUrl,
      item_count: inspected.itemCount,
      sample_titles: inspected.sampleTitles,
      format: inspected.format,
      feed_title: inspected.feedTitle,
      latest_title: inspected.latestItem?.title ?? null,
    }, 201);
  } catch (error) {
    if (error instanceof SourceValidationError) {
      return json({ error: error.code, message: error.message }, error.status);
    }
    console.error("source-validate failed", error instanceof Error ? error.message : String(error));
    return json({ error: "internal", message: "Source validation failed." }, 500);
  }
});
