// GMIB edge function: worker-tick v1
import { createClient } from "npm:@supabase/supabase-js@2.58.0";
import { formatReport, Market, ReportData } from "./report-format.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SECRET_KEYS_RAW = Deno.env.get("SUPABASE_SECRET_KEYS") ?? "";
let SECRET_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
if (SECRET_KEYS_RAW) {
  try { SECRET_KEY = JSON.parse(SECRET_KEYS_RAW)["default"] ?? SECRET_KEY; } catch { /* use legacy key fallback */ }
}
if (!SECRET_KEY) throw new Error("Supabase server secret key is not configured");
const TELEGRAM_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";

const db = createClient(SUPABASE_URL, SECRET_KEY);

function safeSecretEqual(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = new TextEncoder().encode(provided);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
const PUBLISHABLE_KEYS_RAW = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "";
let AUTH_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
if (PUBLISHABLE_KEYS_RAW) {
  try { AUTH_KEY = JSON.parse(PUBLISHABLE_KEYS_RAW)["default"] ?? AUTH_KEY; } catch { /* use legacy key fallback */ }
}
const authClient = AUTH_KEY
  ? createClient(SUPABASE_URL, AUTH_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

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

function nowStr(lang: string): string {
  return new Date().toISOString().slice(0, 16).replace("T", " ") + (lang === "fa" ? " UTC" : " UTC");
}

// ---- Data fetchers (free public APIs, no key) ----

async function fetchJson(url: string, timeoutMs = 8000): Promise<any | null> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchText(url: string, timeoutMs = 8000): Promise<string | null> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

const STABLECOINS = new Set([
  "usdt", "usdc", "dai", "tusd", "usde", "fdusd", "usds", "busd", "usdd", "frax",
]);
const MIN_LIQ_RANK = 70;

interface CoinGeckoCoin {
  id: string; symbol: string; name: string;
  current_price: number; market_cap: number; market_cap_rank: number;
  price_change_percentage_24h: number | null; total_volume: number;
}

async function cryptoReport(lang: "fa" | "en", includeBreakingNews = true): Promise<ReportData> {
  const g = await fetchJson(
    "https://api.coingecko.com/api/v3/global"
  );
  const coins = await fetchJson(
    "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&price_change_percentage=24h"
  );

  const metrics: ReportData["metrics"] = [];
  let quality: ReportData["dataQuality"] = "live";

  if (g?.data) {
    const d = g.data;
    metrics.push({ label: lang === "fa" ? "ارزش کل بازار" : "Total market cap", value: `$${Math.round(d.total_market_cap.usd / 1e9).toLocaleString()}B`, quality: "live" });
    metrics.push({ label: lang === "fa" ? "غلبه BTC" : "BTC dominance", value: `${d.market_cap_percentage.btc?.toFixed(1)}%`, quality: "live" });
    metrics.push({ label: lang === "fa" ? "غلبه ETH" : "ETH dominance", value: `${d.market_cap_percentage.eth?.toFixed(1)}%`, quality: "live" });
    metrics.push({ label: "24h volume", value: `$${Math.round(d.total_volume.usd / 1e9).toLocaleString()}B`, quality: "live" });
    metrics.push({
      label: lang === "fa" ? "تغییر ۲۴ ساعته بازار" : "24h market change",
      value: "",
      change: `${d.market_cap_change_percentage_24h_usd >= 0 ? "+" : ""}${d.market_cap_change_percentage_24h_usd?.toFixed(2)}%`,
      quality: "live",
    });
  } else {
    quality = "unavailable";
  }

  const arr: CoinGeckoCoin[] = Array.isArray(coins) ? coins : [];
  if (arr.length > 0) {
    const top10 = arr.slice(0, 10);
    metrics.push({
      label: lang === "fa" ? "۱۰ ارز برتر" : "Top 10",
      value: top10.map((c, i) => `${i + 1}. ${c.symbol.toUpperCase()} ${c.current_price?.toLocaleString?.() ?? "?"} ${c.price_change_percentage_24h == null ? "" : `${c.price_change_percentage_24h >= 0 ? "+" : ""}${c.price_change_percentage_24h.toFixed(2)}%`}`).join(" | "),
      quality: "live",
    });

    const eligible = arr.filter(
      (c) => !STABLECOINS.has(c.symbol?.toLowerCase?.() ?? "") && (c.market_cap_rank ?? 999) <= MIN_LIQ_RANK
    );
    const sorted = [...eligible].sort(
      (a, b) => (b.price_change_percentage_24h ?? 0) - (a.price_change_percentage_24h ?? 0)
    );
    const gainers = sorted.slice(0, 3);
    const losers = sorted.slice(-3).reverse();
    metrics.push({
      label: lang === "fa" ? "بیشترین رشد" : "Top gainers",
      value: gainers.map((c) => `${c.symbol.toUpperCase()} +${c.price_change_percentage_24h?.toFixed(1)}%`).join(" | "),
      quality: "live",
    });
    metrics.push({
      label: lang === "fa" ? "بیشترین افت" : "Top losers",
      value: losers.map((c) => `${c.symbol.toUpperCase()} ${c.price_change_percentage_24h?.toFixed(1)}%`).join(" | "),
      quality: "live",
    });
  } else if (quality === "live") {
    quality = "delayed";
  }

  const news = await getNews("crypto", 4, includeBreakingNews);

  return {
    metrics,
    news,
    summary: "",
    dataQuality: quality,
    lastUpdated: nowStr(lang),
  };
}

// Free metal price (gold/silver), no key required
async function metalPrice(sym: string): Promise<number | null> {
  const r = await fetchJson(`https://api.gold-api.com/price/${sym}`);
  return r?.price ?? null;
}

async function forexReport(lang: "fa" | "en", includeBreakingNews = true): Promise<ReportData> {
  const metrics: ReportData["metrics"] = [];
  let quality: ReportData["dataQuality"] = "delayed";

  const PAIRS: Array<{ label: { fa: string; en: string }; from: string; to: string; flag: string }> = [
    { label: { fa: "یورو / دلار", en: "EUR/USD" }, from: "EUR", to: "USD", flag: "🇪🇺" },
    { label: { fa: "پوند / دلار", en: "GBP/USD" }, from: "GBP", to: "USD", flag: "🇬🇧" },
    { label: { fa: "دلار / یِن", en: "USD/JPY" }, from: "USD", to: "JPY", flag: "🇯🇵" },
  ];

  for (const p of PAIRS) {
    const r = await fetchJson(`https://api.frankfurter.app/latest?from=${p.from}&to=${p.to}`);
    if (r?.rates) {
      const k = Object.keys(r.rates)[0];
      metrics.push({
        label: `${p.flag} ${lang === "fa" ? p.label.fa : p.label.en}`,
        value: String(r.rates[k]),
        quality: "delayed",
      });
    } else {
      metrics.push({
        label: `${p.flag} ${lang === "fa" ? p.label.fa : p.label.en}`,
        value: lang === "fa" ? "در دسترس نیست" : "unavailable",
        quality: "unavailable",
      });
    }
  }

  const gold = await metalPrice("XAU");
  if (gold) {
    metrics.push({ label: `🥇 ${lang === "fa" ? "طلا (انسی)" : "Gold (XAU/USD)"}`, value: `${gold.toLocaleString()}`, quality: "delayed" });
  } else {
    metrics.push({ label: `🥇 ${lang === "fa" ? "طلا (انسی)" : "Gold (XAU/USD)"}`, value: lang === "fa" ? "در دسترس نیست" : "unavailable", quality: "unavailable" });
  }

  const news = await getNews("forex", 4, includeBreakingNews);
  return { metrics, news, summary: "", dataQuality: quality, lastUpdated: nowStr(lang) };
}

const COMMODITIES: Array<{ label: { fa: string; en: string }; sym: string }> = [
  { label: { fa: "طلا", en: "Gold" }, sym: "XAUUSD" },
  { label: { fa: "نقره", en: "Silver" }, sym: "XAGUSD" },
  { label: { fa: "نفت WTI", en: "Crude WTI" }, sym: "WTIUSD" },
  { label: { fa: "نفت برنت", en: "Brent" }, sym: "BRENTUSD" },
  { label: { fa: "گاز طبیعی", en: "Natural gas" }, sym: "NGUSD" },
  { label: { fa: "مس", en: "Copper" }, sym: "COPPER" },
];

async function commoditiesReport(lang: "fa" | "en", includeBreakingNews = true): Promise<ReportData> {
  const metrics: ReportData["metrics"] = [];
  let anyOk = false;
  for (const c of COMMODITIES) {
    if (c.sym === "XAUUSD" || c.sym === "XAGUSD") {
      const price = await metalPrice(c.sym === "XAUUSD" ? "XAU" : "XAG");
      if (price) {
        anyOk = true;
        metrics.push({
          label: lang === "fa" ? c.label.fa : c.label.en,
          value: `${price.toLocaleString(undefined, { maximumFractionDigits: 2 })}`,
          quality: "delayed",
        });
        continue;
      }
    }
    metrics.push({
      label: lang === "fa" ? c.label.fa : c.label.en,
      value: lang === "fa" ? "در دسترس نیست" : "unavailable",
      quality: "unavailable",
    });
  }
  const news = await getNews("commodities", 3, includeBreakingNews);
  return { metrics, news, summary: "", dataQuality: anyOk ? "delayed" : "unavailable", lastUpdated: nowStr(lang) };
}

async function iranianReport(lang: "fa" | "en", includeBreakingNews = true): Promise<ReportData> {
  const metrics: ReportData["metrics"] = [];
  // USD/IRR via free open exchange rates aggregator (no key)
  const r = await fetchJson("https://open.er-api.com/v6/latest/USD");
  if (r?.rates?.IRR) {
    metrics.push({ label: lang === "fa" ? "دلار آمریکا (ریال)" : "USD/IRR", value: `${r.rates.IRR.toLocaleString()} IRR`, quality: "delayed" });
  } else {
    metrics.push({ label: lang === "fa" ? "دلار آمریکا (ریال)" : "USD/IRR", value: lang === "fa" ? "در دسترس نیست" : "unavailable", quality: "unavailable" });
  }
  const news = await getNews("iranian", 3, includeBreakingNews);
  return { metrics, news, summary: "", dataQuality: "delayed", lastUpdated: nowStr(lang) };
}

async function stocksReport(lang: "fa" | "en", includeBreakingNews = true): Promise<ReportData> {
  const news = await getNews("stocks", 4, includeBreakingNews);
  return {
    metrics: [],
    news,
    summary: "",
    dataQuality: "unavailable",
    lastUpdated: nowStr(lang),
  };
}

async function economyReport(lang: "fa" | "en", includeBreakingNews = true): Promise<ReportData> {
  const news = await getNews("economy", 4, includeBreakingNews);
  return {
    metrics: [],
    news,
    summary: "",
    dataQuality: "delayed",
    lastUpdated: nowStr(lang),
  };
}

// ---- News from DB ----

async function getNews(market: string, limit: number, includeBreakingNews = true) {
  // Telegram reports show only dated items from the last 72 hours.
  // This prevents old or undated feed entries from appearing as fresh news.
  const freshnessCutoff = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db
    .from("news_items")
    .select("title, url, published_at, importance, is_breaking")
    .eq("market", market)
    .not("published_at", "is", null)
    .gte("published_at", freshnessCutoff)
    .order("published_at", { ascending: false })
    .limit(limit);
  if (error) {
    console.error("news query failed", market, error.message);
    return [];
  }
  const visibleNews = includeBreakingNews ? (data ?? []) : (data ?? []).filter((n: any) => n.is_breaking !== true);
  return visibleNews.map((n: any) => ({
    title: n.title,
    url: n.url,
    published_at: n.published_at,
    importance: n.importance,
  }));
}

// ---- Telegram ----

async function sendTelegram(chatId: number, text: string): Promise<number | null> {
  if (!TELEGRAM_TOKEN) return null;
  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  const j = await res.json().catch(() => null);
  return j?.result?.message_id ?? null;
}

const REPORTERS: Record<Market, (lang: "fa" | "en", includeBreakingNews?: boolean) => Promise<ReportData>> = {
  crypto: cryptoReport,
  forex: forexReport,
  commodities: commoditiesReport,
  iranian: iranianReport,
  stocks: stocksReport,
  economy: economyReport,
};

// ---- Scheduled delivery helpers ----
type ProcessChatResult = { sentCount: number; failedCount: number; messageIds: number[]; errors: string[]; };

function getZonedParts(date: Date, timeZone: string) {
  const values: Record<string, number> = {};
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  for (const part of parts) if (part.type !== "literal") values[part.type] = Number(part.value);
  return { year: values.year, month: values.month, day: values.day, hour: values.hour, minute: values.minute };
}

function localDateTimeToUtc(
  local: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string,
): Date | null {
  const target = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  let guess = target;
  for (let i = 0; i < 6; i++) {
    const observed = getZonedParts(new Date(guess), timeZone);
    const observedAsUtc = Date.UTC(observed.year, observed.month - 1, observed.day, observed.hour, observed.minute);
    const delta = observedAsUtc - target;
    if (delta === 0) break;
    guess -= delta;
  }
  const check = getZonedParts(new Date(guess), timeZone);
  if (check.year !== local.year || check.month !== local.month || check.day !== local.day ||
      check.hour !== local.hour || check.minute !== local.minute) return null;
  return new Date(guess);
}

function nextLocalDay(local: { year: number; month: number; day: number; hour: number; minute: number }) {
  const next = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate(), hour: local.hour, minute: local.minute };
}

async function logWorker(level: "info" | "warn" | "error", message: string) {
  const { error } = await db.from("system_logs").insert({ scope: "worker-tick", level, message: message.slice(0, 4000) });
  if (error) console.error("worker log insert failed", error.message);
}

async function processChat(
  chatId: string, telegramChatId: number, lang: "fa" | "en", types: Market[],
): Promise<ProcessChatResult> {
  const result: ProcessChatResult = { sentCount: 0, failedCount: 0, messageIds: [], errors: [] };
  const { data: chatPrefs, error: prefsError } = await db.from("chats")
    .select("breaking_news_enabled").eq("id", chatId).maybeSingle();
  if (prefsError) {
    result.failedCount += types.length;
    result.errors.push("Could not load chat preferences: " + prefsError.message);
    return result;
  }
  const includeBreakingNews = chatPrefs?.breaking_news_enabled !== false;

  for (let reportIndex = 0; reportIndex < types.length; reportIndex++) {
    const type = types[reportIndex];
    if (reportIndex > 0) await new Promise((resolve) => setTimeout(resolve, 1500));
    try {
      const data = await REPORTERS[type](lang, includeBreakingNews);
      const message = formatReport(type, data, lang);
      const messageId = await sendTelegram(telegramChatId, message);
      if (!messageId) throw new Error("Telegram did not confirm delivery (message_id missing)");
      result.sentCount++;
      result.messageIds.push(messageId);

      // Delivery is the success boundary: a history insert failure must not resend a delivered message.
      const { error: reportError } = await db.from("reports").insert({
        chat_id: chatId, report_type: type, language: lang, content: data as any,
        data_quality: data.dataQuality, telegram_message_id: messageId,
      });
      if (reportError) await logWorker("warn",
        "Telegram delivery succeeded but report history insert failed (" + type + ", chat " + chatId + "): " + reportError.message);
    } catch (e) {
      const errorText = String((e as any)?.message ?? e);
      result.failedCount++;
      result.errors.push(type + ": " + errorText);
      await logWorker("error", "report " + type + " for chat " + chatId + ": " + errorText);
    }
  }
  return result;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  const expectedInternal = Deno.env.get("GMIB_INTERNAL_SECRET") ?? "";
  const suppliedInternal = req.headers.get("x-gmib-internal-secret") ?? "";
  const internalAuthorized = safeSecretEqual(suppliedInternal, expectedInternal);
  if (!internalAuthorized) {
    const admin = await isMainAdminBearer(req);
    if (admin === null) return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    if (!admin) return new Response(JSON.stringify({ error: "forbidden" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  try {
    let body: any = {};
    try { body = await req.json(); } catch { /* empty body means scheduled tick */ }
    const manualChatDbId: string | null = body?.chat_db_id ?? null;

    if (manualChatDbId) {
      const { data: chat, error } = await db.from("chats").select("*").eq("id", manualChatDbId).maybeSingle();
      if (error) throw error;
      if (!chat) return new Response(JSON.stringify({ error: "chat_not_found" }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      const types = ((chat.enabled_markets as string[]) ?? []).filter((v): v is Market => Object.prototype.hasOwnProperty.call(REPORTERS, v));
      const result = await processChat(chat.id, chat.chat_id, chat.language === "en" ? "en" : "fa", types);
      return new Response(JSON.stringify({ ok: result.failedCount === 0, sent: result.sentCount, failed: result.failedCount, errors: result.errors }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const tickOwnerToken = crypto.randomUUID();
    const { data: tickClaimed, error: tickClaimError } = await db.rpc("claim_gmib_worker_tick", {
      p_owner_token: tickOwnerToken,
      p_lease_seconds: 300,
    });
    if (tickClaimError) throw tickClaimError;
    if (!tickClaimed) {
      return new Response(JSON.stringify({ ok: true, skipped: "tick_in_progress" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    try {
      const dueSchedules: any[] = [];
      const schedulePageSize = 200;
      for (let offset = 0; ; offset += schedulePageSize) {
        const { data: page, error: schedulesError } = await db.from("schedules")
          .select("*, chats(*)")
          .eq("enabled", true)
          .order("id", { ascending: true })
          .range(offset, offset + schedulePageSize - 1);
        if (schedulesError) throw schedulesError;
        dueSchedules.push(...(page ?? []));
        if (!page || page.length < schedulePageSize) break;
      }

      const now = new Date();
      let claimed = 0, sent = 0, failed = 0;
      const maxLatenessMs = 15 * 60 * 1000;
      const lastScheduledDeliveryByChat = new Map<string, number>();

      for (const schedule of dueSchedules ?? []) {
        const chat = schedule.chats;
        if (!chat) { await logWorker("error", "schedule " + schedule.id + " has no associated chat"); continue; }
        const reportType = schedule.report_type as Market;
        if (!Object.prototype.hasOwnProperty.call(REPORTERS, reportType) || !((chat.enabled_markets as string[] ?? []).includes(reportType))) continue;

        const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(schedule.time_of_day ?? "");
        if (!timeMatch) { await logWorker("warn", "schedule " + schedule.id + " has invalid time_of_day"); continue; }

        const timeZone = chat.timezone || "Asia/Tehran";
        let localNow: ReturnType<typeof getZonedParts>;
        try { localNow = getZonedParts(now, timeZone); }
        catch { await logWorker("error", "schedule " + schedule.id + " has invalid timezone: " + timeZone); continue; }

        const localSlot = {
          year: localNow.year, month: localNow.month, day: localNow.day,
          hour: Number(timeMatch[1]), minute: Number(timeMatch[2]),
        };
        const scheduledFor = localDateTimeToUtc(localSlot, timeZone);
        if (!scheduledFor) { await logWorker("warn", "schedule " + schedule.id + " skipped: local time does not exist in " + timeZone); continue; }
        const latenessMs = now.getTime() - scheduledFor.getTime();
        if (latenessMs < 0 || latenessMs > maxLatenessMs) continue;

        const { data: claimId, error: claimError } = await db.rpc("claim_gmib_schedule_run", {
          p_schedule_id: schedule.id, p_scheduled_for: scheduledFor.toISOString(), p_lease_seconds: 180,
        });
        if (claimError) { failed++; await logWorker("error", "schedule claim failed (" + schedule.id + "): " + claimError.message); continue; }
        if (!claimId) continue;
        claimed++;

        const previousDeliveryAt = lastScheduledDeliveryByChat.get(chat.id) ?? 0;
        const remainingDelayMs = 1500 - (Date.now() - previousDeliveryAt);
        if (remainingDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, remainingDelayMs));

        const result = await processChat(chat.id, chat.chat_id, chat.language === "en" ? "en" : "fa", [reportType]);
        sent += result.sentCount;
        failed += result.failedCount;
        if (result.sentCount > 0) lastScheduledDeliveryByChat.set(chat.id, Date.now());

        if (result.sentCount > 0) {
          const { error: finishError } = await db.from("gmib_schedule_runs").update({
            status: "succeeded", finished_at: new Date().toISOString(),
            telegram_message_id: result.messageIds[0] ?? null,
            last_error: result.errors.length ? result.errors.join(" | ").slice(0, 2000) : null,
            updated_at: new Date().toISOString(),
          }).eq("id", claimId);
          if (finishError) {
            await logWorker("error", "delivered schedule " + schedule.id + ", but ledger success update failed: " + finishError.message);
          } else {
            const nextUtc = localDateTimeToUtc(nextLocalDay(localSlot), timeZone);
            const { error: scheduleUpdateError } = await db.from("schedules").update({
              last_run_at: new Date().toISOString(), next_run_at: nextUtc?.toISOString() ?? null,
            }).eq("id", schedule.id);
            if (scheduleUpdateError) await logWorker("warn", "schedule " + schedule.id + " delivered but schedule timestamps could not be updated: " + scheduleUpdateError.message);
          }
        } else {
          const failureText = result.errors.join(" | ") || "No Telegram message was delivered";
          const { error: finishError } = await db.from("gmib_schedule_runs").update({
            status: "failed", finished_at: new Date().toISOString(),
            last_error: failureText.slice(0, 2000), updated_at: new Date().toISOString(),
          }).eq("id", claimId);
          if (finishError) await logWorker("error", "schedule " + schedule.id + " failed and ledger update failed: " + finishError.message);
        }
      }

      return new Response(JSON.stringify({ ok: failed === 0, claimed, sent, failed }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    } finally {
      const { error: releaseError } = await db.rpc("release_gmib_worker_tick", {
        p_owner_token: tickOwnerToken,
      });
      if (releaseError) {
        await logWorker("error", "scheduled tick lock release failed: " + releaseError.message);
      }
    }
  } catch (err) {
    await logWorker("error", String((err as any)?.message ?? err));
    return new Response(JSON.stringify({ error: "internal" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
