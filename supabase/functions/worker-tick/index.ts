// GMIB edge function: worker-tick v1
import { createClient } from "npm:@supabase/supabase-js@2.58.0";
import { formatReport, Market, ReportData } from "./report-format.ts";
import { getZonedParts, localDateTimeToUtc, nextLocalDay } from "./timezone.ts";
import { resolveAllowedSourceIds } from "../_shared/source-selection.ts";
import { canRequestManualReport, isMarket, normalizeEnabledMarkets } from "../_shared/chat-settings.ts";
import {
  FOREX_FACTORY_WEEKLY_JSON_URL, parseForexFactoryWeeklyJson, selectUpcomingEvents,
  type EconomicEvent,
} from "../_shared/economic-calendar.ts";
import {
  buildDefaultScheduleRows, buildOnboardingCallback, escapeTelegramHtml,
  inferOnboardingChoices, normalizeCommodityAssets, ONBOARDING_CHOICE_LABELS,
  ONBOARDING_TIMEOUT_MS, settingsFromChoices, shouldAutoEnableOnTimeout,
  type CommodityAsset,
} from "../_shared/onboarding.ts";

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

interface BearerUser { userId: string; isMainAdmin: boolean; }

async function getBearerUser(req: Request): Promise<BearerUser | null> {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token || !authClient) return null;
  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: profile, error: profileError } = await db
    .from("profiles").select("role").eq("id", data.user.id).maybeSingle();
  if (profileError) return null;
  return { userId: data.user.id, isMainAdmin: profile?.role === "main_admin" };
}

async function isChatAdmin(userId: string, chatDbId: string): Promise<boolean> {
  const { data, error } = await db.from("chat_admins")
    .select("chat_id").eq("chat_id", chatDbId).eq("user_id", userId).maybeSingle();
  return !error && !!data;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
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

async function cryptoReport(lang: "fa" | "en", includeBreakingNews = true, allowedSourceIds: string[] = []): Promise<ReportData> {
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

  const news = await getNews("crypto", 4, includeBreakingNews, allowedSourceIds);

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

async function forexReport(lang: "fa" | "en", includeBreakingNews = true, allowedSourceIds: string[] = []): Promise<ReportData> {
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

  const news = await getNews("forex", 4, includeBreakingNews, allowedSourceIds);
  return { metrics, news, summary: "", dataQuality: quality, lastUpdated: nowStr(lang) };
}

const COMMODITIES: Array<{ label: { fa: string; en: string }; sym: string; asset?: CommodityAsset }> = [
  { label: { fa: "طلا", en: "Gold" }, sym: "XAUUSD", asset: "gold" },
  { label: { fa: "نقره", en: "Silver" }, sym: "XAGUSD" },
  { label: { fa: "نفت WTI", en: "Crude WTI" }, sym: "WTIUSD", asset: "oil" },
  { label: { fa: "نفت برنت", en: "Brent" }, sym: "BRENTUSD", asset: "oil" },
  { label: { fa: "گاز طبیعی", en: "Natural gas" }, sym: "NGUSD" },
  { label: { fa: "مس", en: "Copper" }, sym: "COPPER" },
];

async function commoditiesReport(
  lang: "fa" | "en",
  includeBreakingNews = true,
  allowedSourceIds: string[] = [],
  assetPreferences: unknown = {},
): Promise<ReportData> {
  const metrics: ReportData["metrics"] = [];
  let anyOk = false;
  const assets = normalizeCommodityAssets(assetPreferences);
  // Empty preferences are the legacy combined commodities report. Once an
  // admin chooses gold and/or oil in onboarding, only those assets appear.
  const visible = assets.length
    ? COMMODITIES.filter((c) => c.asset && assets.includes(c.asset))
    : COMMODITIES;
  for (const c of visible) {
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
  const news = await getNews("commodities", 3, includeBreakingNews, allowedSourceIds);
  return { metrics, news, summary: "", dataQuality: anyOk ? "delayed" : "unavailable", lastUpdated: nowStr(lang) };
}

async function iranianReport(lang: "fa" | "en", includeBreakingNews = true, allowedSourceIds: string[] = []): Promise<ReportData> {
  const metrics: ReportData["metrics"] = [];
  // USD/IRR via free open exchange rates aggregator (no key)
  const r = await fetchJson("https://open.er-api.com/v6/latest/USD");
  if (r?.rates?.IRR) {
    metrics.push({ label: lang === "fa" ? "دلار آمریکا (ریال)" : "USD/IRR", value: `${r.rates.IRR.toLocaleString()} IRR`, quality: "delayed" });
  } else {
    metrics.push({ label: lang === "fa" ? "دلار آمریکا (ریال)" : "USD/IRR", value: lang === "fa" ? "در دسترس نیست" : "unavailable", quality: "unavailable" });
  }
  const news = await getNews("iranian", 3, includeBreakingNews, allowedSourceIds);
  return { metrics, news, summary: "", dataQuality: r?.rates?.IRR ? "delayed" : "unavailable", lastUpdated: nowStr(lang) };
}

async function stocksReport(lang: "fa" | "en", includeBreakingNews = true, allowedSourceIds: string[] = []): Promise<ReportData> {
  const news = await getNews("stocks", 4, includeBreakingNews, allowedSourceIds);
  return {
    metrics: [],
    news,
    summary: "",
    dataQuality: "unavailable",
    lastUpdated: nowStr(lang),
  };
}

async function economyReport(lang: "fa" | "en", includeBreakingNews = true, allowedSourceIds: string[] = []): Promise<ReportData> {
  const news = await getNews("economy", 4, includeBreakingNews, allowedSourceIds);
  return {
    metrics: [],
    news,
    summary: "",
    dataQuality: "unavailable",
    lastUpdated: nowStr(lang),
  };
}

// ---- News from DB ----

async function getNews(market: string, limit: number, includeBreakingNews = true, allowedSourceIds: string[] = []) {
  if (allowedSourceIds.length === 0) return [];
  // Telegram reports show only dated items from the last 72 hours.
  // This prevents old or undated feed entries from appearing as fresh news.
  const freshnessCutoff = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db
    .from("news_items")
    .select("title, url, published_at, importance, is_breaking, source_id")
    .in("source_id", allowedSourceIds)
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
  const sourceIds = [...new Set(visibleNews.map((n: any) => n.source_id).filter(Boolean))];
  const names = new Map<string, string>();
  if (sourceIds.length) {
    const { data: sourceRows } = await db.from("news_sources").select("id, name").in("id", sourceIds);
    for (const row of sourceRows ?? []) names.set(row.id, row.name);
  }
  return visibleNews.map((n: any) => ({
    title: n.title,
    url: n.url,
    source_name: names.get(n.source_id),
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

async function sendTelegramWithKeyboard(
  chatId: number,
  text: string,
  inlineKeyboard: unknown[][],
): Promise<number | null> {
  if (!TELEGRAM_TOKEN) return null;
  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: inlineKeyboard },
    }),
  });
  const j = await res.json().catch(() => null);
  return j?.result?.message_id ?? null;
}

/**
 * Economic calendar (Forex Factory weekly export format).
 * Disabled by default: Forex Factory has no developer API and its Notices
 * prohibit redistributing calendar content without written consent. The
 * operator enables it only with GMIB_FF_CALENDAR_ENABLED=true after
 * obtaining consent/a lawful basis. Results are cached in
 * economic_calendar_cache for 6 hours to respect the unofficial export's
 * rate limits; failures simply omit the calendar section.
 */
async function loadEconomicEvents(): Promise<EconomicEvent[]> {
  if (Deno.env.get("GMIB_FF_CALENDAR_ENABLED") !== "true") return [];
  const cacheKey = "forex-factory-weekly";
  const { data: cached } = await db.from("economic_calendar_cache")
    .select("payload, fetched_at").eq("cache_key", cacheKey).maybeSingle();
  const fresh = cached && Date.now() - new Date(cached.fetched_at).getTime() < 6 * 60 * 60 * 1000;
  if (fresh) return selectUpcomingEvents(parseForexFactoryWeeklyJson(cached.payload), new Date());
  try {
    const res = await fetch(FOREX_FACTORY_WEEKLY_JSON_URL, {
      headers: { "User-Agent": "GMIB/1.0 (economic calendar; operator-consented)" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error("calendar export HTTP " + res.status);
    const payload = await res.json();
    const events = parseForexFactoryWeeklyJson(payload);
    await db.from("economic_calendar_cache").upsert({
      cache_key: cacheKey, payload, fetched_at: new Date().toISOString(),
    });
    return selectUpcomingEvents(events, new Date());
  } catch (e) {
    await logWorker("warn", "economic calendar unavailable: " + String((e as any)?.message ?? e));
    if (cached) return selectUpcomingEvents(parseForexFactoryWeeklyJson(cached.payload), new Date());
    return [];
  }
}

const REPORTERS: Record<Market, (lang: "fa" | "en", includeBreakingNews?: boolean, allowedSourceIds?: string[], assetPreferences?: unknown) => Promise<ReportData>> = {
  crypto: cryptoReport,
  forex: forexReport,
  commodities: commoditiesReport,
  iranian: iranianReport,
  stocks: stocksReport,
  economy: economyReport,
};

// ---- Scheduled delivery helpers ----
type ProcessChatResult = { sentCount: number; failedCount: number; messageIds: number[]; errors: string[]; };

async function logWorker(level: "info" | "warn" | "error", message: string) {
  const { error } = await db.from("system_logs").insert({ scope: "worker-tick", level, message: message.slice(0, 4000) });
  if (error) console.error("worker log insert failed", error.message);
}

async function processChat(
  chatId: string, telegramChatId: number, lang: "fa" | "en", types: Market[],
  triggerKind: "scheduled" | "manual" = "scheduled",
): Promise<ProcessChatResult> {
  const result: ProcessChatResult = { sentCount: 0, failedCount: 0, messageIds: [], errors: [] };
  const { data: chatPrefs, error: prefsError } = await db.from("chats")
    .select("breaking_news_enabled, timezone, asset_preferences").eq("id", chatId).maybeSingle();
  if (prefsError) {
    result.failedCount += types.length;
    result.errors.push("Could not load chat preferences: " + prefsError.message);
    return result;
  }
  const includeBreakingNews = chatPrefs?.breaking_news_enabled !== false;

  // Resolve this chat's news sources once per delivery. No selection rows
  // means active global defaults (existing chats keep current behavior);
  // any rows mean explicit selection only, including breaking-news items.
  const [{ data: sourceRows, error: sourcesError }, { data: selectionRows, error: selectionsError }] = await Promise.all([
    db.from("news_sources").select("id, owner_id, active, kind").eq("kind", "rss"),
    db.from("chat_sources").select("source_id, enabled").eq("chat_id", chatId),
  ]);
  if (sourcesError || selectionsError) {
    result.failedCount += types.length;
    result.errors.push("Could not load chat news sources: " + (sourcesError?.message ?? selectionsError?.message));
    return result;
  }
  const allowedSourceIds = resolveAllowedSourceIds(sourceRows ?? [], selectionRows ?? []);

  for (let reportIndex = 0; reportIndex < types.length; reportIndex++) {
    const type = types[reportIndex];
    if (reportIndex > 0) await new Promise((resolve) => setTimeout(resolve, 1500));
    try {
      const data = await REPORTERS[type](lang, includeBreakingNews, allowedSourceIds, chatPrefs?.asset_preferences);
      data.timeZone = chatPrefs?.timezone || "Asia/Tehran";
      if (type === "forex" || type === "economy") {
        const events = await loadEconomicEvents();
        if (events.length) data.economicEvents = events;
      }
      const message = formatReport(type, data, lang);
      const messageId = await sendTelegram(telegramChatId, message);
      if (!messageId) throw new Error("Telegram did not confirm delivery (message_id missing)");
      result.sentCount++;
      result.messageIds.push(messageId);

      // Delivery is the success boundary: a history insert failure must not resend a delivered message.
      const { error: reportError } = await db.from("reports").insert({
        chat_id: chatId, report_type: type, language: lang, content: data as any,
        data_quality: data.dataQuality, telegram_message_id: messageId,
        trigger_kind: triggerKind,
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


/**
 * Incomplete group setup timeout. This runs inside the existing scheduled
 * tick lease, at most 20 chats per tick. Only pending groups older than
 * 24 hours with a confident title inference are auto-enabled, and only
 * after an admin-visible notification has been sent (or was sent by a
 * previous attempt, proven by the dedupe event). Channels are excluded:
 * setup must never be posted to a channel, so they wait for private setup.
 * Ambiguous titles are marked checked once and stay pending silently.
 */
async function sweepPendingOnboarding(now = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - ONBOARDING_TIMEOUT_MS).toISOString();
  const { data: pending, error } = await db.from("chats")
    .select("*")
    .eq("onboarding_status", "pending")
    .eq("is_active", true)
    .in("type", ["group", "supergroup"])
    .lte("onboarding_started_at", cutoff)
    .order("onboarding_started_at", { ascending: true })
    .limit(20);
  if (error) {
    await logWorker("warn", "onboarding sweep query failed: " + error.message);
    return;
  }

  for (const chat of pending ?? []) {
    const inference = inferOnboardingChoices(chat.title ?? "");
    const startedAtMs = chat.onboarding_started_at
      ? new Date(chat.onboarding_started_at).getTime()
      : null;
    if (!shouldAutoEnableOnTimeout({
      status: chat.onboarding_status,
      chatType: chat.type,
      startedAtMs,
      nowMs: now.getTime(),
      inference,
    })) {
      if (!chat.onboarding_timeout_checked_at) {
        await db.from("chats")
          .update({ onboarding_timeout_checked_at: now.toISOString() })
          .eq("id", chat.id)
          .eq("onboarding_status", "pending");
      }
      continue;
    }

    const lang = chat.language === "en" ? "en" : "fa";
    const dedupeKey = `inference-notification:${chat.id}`;
    const { error: eventError } = await db.from("chat_onboarding_events").insert({
      chat_id: chat.id,
      event_type: "inference-notification",
      dedupe_key: dedupeKey,
      meta: { choices: inference.choices },
    });
    if (!eventError) {
      const names = inference.choices
        .map((choice) => `${ONBOARDING_CHOICE_LABELS[choice].square} ${ONBOARDING_CHOICE_LABELS[choice][lang]}`)
        .join(lang === "fa" ? "، " : ", ");
      const text = lang === "en"
        ? `<b>🧭 GMIB setup</b>\n\nNo market was chosen for <b>${escapeTelegramHtml(chat.title)}</b>, so based on its name I enabled <b>${names}</b> with reports at <b>08:00 and 20:00</b> (${escapeTelegramHtml(chat.timezone ?? "Asia/Tehran")}). Admins can confirm, change, or turn this off below.`
        : `<b>🧭 راه‌اندازی GMIB</b>\n\nبرای <b>${escapeTelegramHtml(chat.title)}</b> بازاری انتخاب نشده بود؛ بر اساس نام گروه، <b>${names}</b> را با گزارش ساعت <b>۰۸:۰۰ و ۲۰:۰۰</b> (${escapeTelegramHtml(chat.timezone ?? "Asia/Tehran")}) فعال کردم. مدیرها می‌توانند تأیید، تغییر یا خاموشش کنند.`;
      const messageId = await sendTelegramWithKeyboard(chat.chat_id, text, [
        [
          { text: lang === "en" ? "✅ Confirm" : "✅ تأیید", callback_data: buildOnboardingCallback("confirm", chat.chat_id) },
          { text: lang === "en" ? "✏️ Change" : "✏️ تغییر", callback_data: buildOnboardingCallback("change", chat.chat_id) },
          { text: lang === "en" ? "⏸️ Turn off" : "⏸️ خاموش", callback_data: buildOnboardingCallback("disable", chat.chat_id) },
        ],
      ]);
      if (!messageId) {
        await db.from("chat_onboarding_events").delete().eq("dedupe_key", dedupeKey);
        await logWorker("warn", "onboarding inference notification failed for chat " + chat.id);
        continue;
      }
    }

    const settings = settingsFromChoices(inference.choices);
    const preserved = normalizeEnabledMarkets(chat.enabled_markets).filter(
      (market) => !["crypto", "forex", "commodities"].includes(market),
    );
    const enabledMarkets = normalizeEnabledMarkets([...settings.enabledMarkets, ...preserved]);
    const { data: claimed, error: claimError } = await db.from("chats")
      .update({
        enabled_markets: enabledMarkets,
        asset_preferences: settings.assetPreferences,
        inferred_choices: inference.choices,
        onboarding_status: "inferred",
        onboarding_notified_at: now.toISOString(),
        onboarding_timeout_checked_at: now.toISOString(),
      })
      .eq("id", chat.id)
      .eq("onboarding_status", "pending")
      .select("id")
      .maybeSingle();
    if (claimError) {
      await logWorker("error", "onboarding inference claim failed for chat " + chat.id + ": " + claimError.message);
      continue;
    }
    if (!claimed) continue;

    const { error: scheduleError } = await db.from("schedules").upsert(
      buildDefaultScheduleRows(chat.id, enabledMarkets),
      { onConflict: "chat_id,report_type,time_of_day", ignoreDuplicates: false },
    );
    if (scheduleError) {
      await logWorker("error", "onboarding default schedules failed for chat " + chat.id + ": " + scheduleError.message);
    }
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  const expectedInternal = Deno.env.get("GMIB_INTERNAL_SECRET") ?? "";
  const suppliedInternal = req.headers.get("x-gmib-internal-secret") ?? "";
  const internalAuthorized = safeSecretEqual(suppliedInternal, expectedInternal);

  try {
    let body: any = {};
    try { body = await req.json(); } catch { /* empty body means scheduled tick */ }
    const manualChatDbId: string | null =
      typeof body?.chat_db_id === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.chat_db_id)
        ? body.chat_db_id
        : null;

    // Scheduled ticks are internal-only. A dashboard bearer token may only
    // request a manual report for a chat its user administers (or any chat
    // for the main admin); it can never trigger the scheduler.
    let bearer: BearerUser | null = null;
    if (!internalAuthorized) {
      bearer = await getBearerUser(req);
      if (!bearer) return jsonResponse({ error: "unauthorized" }, 401);
      if (!manualChatDbId) return jsonResponse({ error: "forbidden" }, 403);
    }

    if (manualChatDbId) {
      const { data: chat, error } = await db.from("chats").select("*").eq("id", manualChatDbId).maybeSingle();
      if (error) throw error;
      if (bearer) {
        const member = bearer.isMainAdmin ? false : await isChatAdmin(bearer.userId, manualChatDbId);
        if (!canRequestManualReport({ isMainAdmin: bearer.isMainAdmin, isChatAdmin: member })) {
          // Same response whether or not the chat exists: no enumeration.
          return jsonResponse({ error: "forbidden" }, 403);
        }
      }
      if (!chat) return jsonResponse({ error: "chat_not_found" }, 404);
      if (chat.is_active === false) {
        return jsonResponse({ error: "chat_inactive", message: "This chat is inactive. Activate it in chat settings before sending a test report." }, 409);
      }

      const enabledMarkets = normalizeEnabledMarkets(chat.enabled_markets);
      const requestedType: unknown = body?.report_type;
      let types: Market[];
      if (bearer) {
        // Dashboard test reports are always exactly one enabled market.
        if (!isMarket(requestedType)) {
          return jsonResponse({ error: "invalid_report_type", message: "Choose one enabled market for the test report." }, 400);
        }
        if (!enabledMarkets.includes(requestedType)) {
          return jsonResponse({ error: "market_not_enabled", message: "That market is not enabled for this chat." }, 400);
        }
        types = [requestedType];
      } else if (requestedType !== undefined && requestedType !== null) {
        if (!isMarket(requestedType) || !enabledMarkets.includes(requestedType)) {
          return jsonResponse({ error: "invalid_report_type" }, 400);
        }
        types = [requestedType];
      } else {
        // Telegram /report (internal secret): every enabled market.
        types = enabledMarkets;
      }
      if (types.length === 0) {
        return jsonResponse({ error: "no_enabled_markets", message: "No markets are enabled for this chat." }, 400);
      }

      // Server-side rate limit, claimed atomically before sending so a
      // failed or concurrent request still counts against the limit.
      const { data: claim, error: claimError } = await db.rpc("claim_manual_report", {
        p_chat_id: chat.id,
        p_user_id: bearer?.userId ?? null,
        p_report_type: types.length === 1 ? types[0] : "all",
      });
      if (claimError) {
        await logWorker("error", "manual report claim failed for chat " + chat.id + ": " + claimError.message);
        return jsonResponse({ error: "manual_unavailable", message: "Manual reports are temporarily unavailable." }, 503);
      }
      if (!claim?.allowed) {
        return jsonResponse({
          error: "rate_limited",
          reason: claim?.reason ?? "too-soon",
          retry_after_seconds: claim?.retry_after_seconds ?? 300,
          message: "Please wait before sending another test report to this chat.",
        }, 429);
      }

      const result = await processChat(chat.id, chat.chat_id, chat.language === "en" ? "en" : "fa", types, "manual");
      const { error: finishError } = await db.from("manual_report_requests").update({
        status: result.sentCount > 0 ? "succeeded" : "failed",
        telegram_message_id: result.messageIds[0] ?? null,
        error: result.errors.length ? result.errors.join(" | ").slice(0, 2000) : null,
        finished_at: new Date().toISOString(),
      }).eq("id", claim.request_id);
      if (finishError) {
        await logWorker("warn", "manual report delivered/failed but request finish update failed: " + finishError.message);
      }
      return jsonResponse({
        ok: result.failedCount === 0,
        sent: result.sentCount,
        failed: result.failedCount,
        errors: result.errors,
        manual: true,
        report_types: types,
      }, result.sentCount > 0 ? 200 : 502);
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
      await sweepPendingOnboarding();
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
        if (chat.is_active === false) continue;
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
