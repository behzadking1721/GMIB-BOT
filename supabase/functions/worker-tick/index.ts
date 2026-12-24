// GMIB edge function: worker-tick v1
import { createClient } from "npm:@supabase/supabase-js@2.58.0";
import { buildReportButtons, formatReport, Market, ReportData } from "./report-format.ts";
import {
  classifyFreshness, formatCompactUsd, forexPairValue, normalizeAssetPreferences,
  parseEiaOilPayload, parseFrankfurterSeries, parseOilCsv, percentChange,
  rankAndDedupeNews, type MarketDatum,
} from "../_shared/market-data.ts";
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

// ---- Data fetchers (free public APIs, no key) ----

const responseCache = new Map<string, { expiresAt: number; value: any }>();

async function fetchJson(
  url: string,
  timeoutMs = 8000,
  options: { headers?: Record<string, string>; cacheMs?: number } = {},
): Promise<any | null> {
  const cacheKey = url + JSON.stringify(options.headers ?? {});
  const cached = responseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, { signal: ctrl.signal, headers: options.headers });
    clearTimeout(t);
    if (!res.ok) return null;
    const value = await res.json();
    if (options.cacheMs) {
      responseCache.set(cacheKey, { expiresAt: Date.now() + options.cacheMs, value });
    }
    return value;
  } catch {
    return null;
  }
}

async function fetchText(url: string, timeoutMs = 8000, cacheMs = 0): Promise<string | null> {
  const cached = responseCache.get("text:" + url);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    const value = await res.text();
    if (cacheMs) responseCache.set("text:" + url, { expiresAt: Date.now() + cacheMs, value });
    return value;
  } catch {
    return null;
  }
}

const STABLECOINS = new Set([
  "usdt", "usdc", "dai", "tusd", "usde", "fdusd", "usds", "busd", "usdd", "frax",
]);

interface CoinGeckoCoin {
  id: string; symbol: string; name: string;
  current_price: number; market_cap: number; market_cap_rank: number;
  price_change_percentage_24h: number | null; total_volume: number;
  last_updated?: string;
}

const CRYPTO_LABELS: Record<string, { fa: string; en: string }> = {
  BTC: { fa: "بیت‌کوین BTC", en: "Bitcoin BTC" },
  ETH: { fa: "اتریوم ETH", en: "Ethereum ETH" },
  SOL: { fa: "سولانا SOL", en: "Solana SOL" },
  XRP: { fa: "ریپل XRP", en: "XRP" },
  BNB: { fa: "BNB", en: "BNB" },
  DOGE: { fa: "دوج‌کوین DOGE", en: "Dogecoin DOGE" },
  ADA: { fa: "کاردانو ADA", en: "Cardano ADA" },
  LINK: { fa: "چین‌لینک LINK", en: "Chainlink LINK" },
  AVAX: { fa: "آوالانچ AVAX", en: "Avalanche AVAX" },
  DOT: { fa: "پولکادات DOT", en: "Polkadot DOT" },
};

function overallQuality(points: MarketDatum[]): ReportData["dataQuality"] {
  const available = points.filter((point) => point.value !== null);
  if (!available.length) return "unavailable";
  return available.every((point) => point.quality === "live") ? "live" : "delayed";
}

async function cryptoReport(
  lang: "fa" | "en",
  includeBreakingNews = true,
  allowedSourceIds: string[] = [],
  assetPreferences: unknown = {},
): Promise<ReportData> {
  const demoKey = Deno.env.get("COINGECKO_DEMO_API_KEY") ?? "";
  const headers = demoKey ? { "x-cg-demo-api-key": demoKey } : undefined;
  // One cached markets call serves selected assets and factual breadth.
  // Keyless CoinGecko is shared-IP and not production-grade; a free Demo
  // key can be configured without code changes. Attribution is always shown.
  const coinsPayload = await fetchJson(
    "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&price_change_percentage=24h",
    8000,
    { headers, cacheMs: 60_000 },
  );
  const coins: CoinGeckoCoin[] = Array.isArray(coinsPayload) ? coinsPayload : [];
  const bySymbol = new Map(coins.map((coin) => [coin.symbol?.toUpperCase(), coin]));
  const selected = normalizeAssetPreferences(assetPreferences, "crypto");
  const now = new Date();
  const dataPoints: MarketDatum[] = selected.map((symbol) => {
    const coin = bySymbol.get(symbol);
    const asOf = coin?.last_updated ?? null;
    const quality = coin ? classifyFreshness(asOf, now, 10 * 60_000, 6 * 60 * 60_000) : "unavailable";
    return {
      symbol,
      label: CRYPTO_LABELS[symbol] ?? { fa: symbol, en: symbol },
      value: coin && quality !== "unavailable" ? coin.current_price : null,
      changePct: coin?.price_change_percentage_24h ?? null,
      unit: "USD",
      decimals: coin && coin.current_price < 1 ? 4 : 2,
      source: "CoinGecko",
      sourceUrl: "https://www.coingecko.com/en/api",
      asOf,
      quality,
      note: { fa: "تغییر ۲۴ ساعته", en: "24h change" },
    };
  });

  const eligible = coins.filter((coin) =>
    !STABLECOINS.has(coin.symbol?.toLowerCase() ?? "") &&
    Number.isFinite(coin.price_change_percentage_24h)
  );
  const advancing = eligible.filter((coin) => (coin.price_change_percentage_24h ?? 0) > 0).length;
  const top100Cap = eligible.reduce((sum, coin) => sum + (coin.market_cap || 0), 0);
  const metrics: ReportData["metrics"] = eligible.length ? [{
    label: lang === "fa" ? "ارزش ۱۰۰ ارز برتر" : "Top-100 market cap",
    value: formatCompactUsd(top100Cap),
    quality: overallQuality(dataPoints),
    source: "CoinGecko",
    asOf: coins[0]?.last_updated ?? null,
  }] : [];
  const mood = eligible.length ? {
    fa: `در ۲۴ ساعت گذشته ${advancing} ارز از ${eligible.length} ارز برترِ غیراستیبل‌کوین مثبت بوده‌اند؛ یعنی بازار از نظر پهنا ${advancing > eligible.length / 2 ? "بیشتر سبز" : advancing < eligible.length / 2 ? "بیشتر قرمز" : "تقریباً متعادل"} است.`,
    en: `${advancing} of the top ${eligible.length} non-stablecoins rose over 24h, so market breadth is ${advancing > eligible.length / 2 ? "mostly green" : advancing < eligible.length / 2 ? "mostly red" : "roughly balanced"}.`,
  } : undefined;

  return {
    metrics,
    dataPoints,
    mood,
    news: await getNews("crypto", 12, includeBreakingNews, allowedSourceIds),
    summary: "",
    dataQuality: overallQuality(dataPoints),
    lastUpdated: now.toISOString(),
    attributions: ["Data provided by CoinGecko"],
  };
}

async function metalDatum(): Promise<MarketDatum> {
  const payload = await fetchJson("https://api.gold-api.com/price/XAU", 8000, { cacheMs: 30_000 });
  const asOf = typeof payload?.updatedAt === "string" ? payload.updatedAt : null;
  const quality = classifyFreshness(asOf, new Date(), 5 * 60_000, 24 * 60 * 60_000);
  return {
    symbol: "XAUUSD",
    label: { fa: "طلای جهانی XAU/USD", en: "Gold XAU/USD" },
    value: typeof payload?.price === "number" && quality !== "unavailable" ? payload.price : null,
    changePct: null,
    unit: "USD/oz",
    decimals: 2,
    source: "Gold-API.com",
    sourceUrl: "https://gold-api.com",
    asOf,
    quality,
  };
}

const FOREX_LABELS: Record<string, { fa: string; en: string; decimals: number }> = {
  EURUSD: { fa: "یورو / دلار EUR/USD", en: "EUR/USD", decimals: 4 },
  GBPUSD: { fa: "پوند / دلار GBP/USD", en: "GBP/USD", decimals: 4 },
  USDJPY: { fa: "دلار / ین USD/JPY", en: "USD/JPY", decimals: 2 },
  DXY: { fa: "شاخص دلار DXY (محاسباتی)", en: "Dollar index DXY (calculated)", decimals: 2 },
  USDCHF: { fa: "دلار / فرانک USD/CHF", en: "USD/CHF", decimals: 4 },
  AUDUSD: { fa: "دلار استرالیا / دلار AUD/USD", en: "AUD/USD", decimals: 4 },
  USDCAD: { fa: "دلار / دلار کانادا USD/CAD", en: "USD/CAD", decimals: 4 },
  NZDUSD: { fa: "دلار نیوزیلند / دلار NZD/USD", en: "NZD/USD", decimals: 4 },
};

async function forexReport(
  lang: "fa" | "en",
  includeBreakingNews = true,
  allowedSourceIds: string[] = [],
  assetPreferences: unknown = {},
): Promise<ReportData> {
  const end = new Date();
  const start = new Date(end.getTime() - 10 * 24 * 60 * 60_000);
  const isoDate = (date: Date) => date.toISOString().slice(0, 10);
  // ECB reference rates through Frankfurter. One range call gives the
  // latest fixing and the previous fixing for a factual daily change.
  const payload = await fetchJson(
    `https://api.frankfurter.dev/v1/${isoDate(start)}..${isoDate(end)}?base=EUR&symbols=USD,GBP,JPY,CAD,SEK,CHF,AUD,NZD`,
    8000,
    { cacheMs: 60 * 60_000 },
  );
  const series = parseFrankfurterSeries(payload);
  const latestDate = series.dates.at(-1) ?? null;
  const previousDate = series.dates.at(-2) ?? null;
  const latestRates = latestDate ? series.ratesByDate[latestDate] : {};
  const previousRates = previousDate ? series.ratesByDate[previousDate] : {};
  const selected = normalizeAssetPreferences(assetPreferences, "forex");
  const dataPoints: MarketDatum[] = selected.map((asset) => {
    const value = forexPairValue(asset, latestRates);
    const previous = forexPairValue(asset, previousRates);
    return {
      symbol: asset,
      label: FOREX_LABELS[asset] ?? { fa: asset, en: asset },
      value,
      changePct: value !== null && previous !== null ? percentChange(value, previous) : null,
      decimals: FOREX_LABELS[asset]?.decimals ?? 4,
      source: asset === "DXY" ? "ECB via Frankfurter; GMIB calculation" : "ECB via Frankfurter",
      sourceUrl: "https://frankfurter.dev",
      asOf: latestDate ? `${latestDate}T15:00:00Z` : null,
      quality: value === null ? "unavailable" : "delayed",
      dateOnly: true,
      note: {
        fa: asset === "DXY" ? "فرمول DXY روی نرخ مرجع ECB؛ شاخص رسمی ICE نیست" : "نرخ مرجع روزانه، نه قیمت لحظه‌ای",
        en: asset === "DXY" ? "DXY formula on ECB reference rates; not official ICE" : "daily reference rate, not a live quote",
      },
    };
  });
  return {
    metrics: [],
    dataPoints,
    news: await getNews("forex", 12, includeBreakingNews, allowedSourceIds),
    summary: "",
    dataQuality: overallQuality(dataPoints),
    lastUpdated: new Date().toISOString(),
    attributions: ["Source: ECB statistics via Frankfurter"],
  };
}

async function oilDatum(asset: "brent" | "wti"): Promise<MarketDatum> {
  const label = asset === "brent"
    ? { fa: "نفت برنت", en: "Brent crude" }
    : { fa: "نفت WTI", en: "WTI crude" };
  const seriesId = asset === "brent" ? "RBRTE" : "RWTC";
  const eiaKey = Deno.env.get("EIA_API_KEY") ?? "";
  let observations: Array<{ date: string; value: number }> = [];
  let source = "U.S. EIA";
  if (eiaKey) {
    const url = "https://api.eia.gov/v2/petroleum/pri/spt/data/" +
      `?api_key=${encodeURIComponent(eiaKey)}&frequency=daily&data[0]=value` +
      `&facets[series][]=${seriesId}&sort[0][column]=period&sort[0][direction]=desc&length=10`;
    observations = parseEiaOilPayload(
      await fetchJson(url, 8000, { cacheMs: 6 * 60 * 60_000 }),
      seriesId,
    );
  }
  if (!observations.length) {
    // Public-domain EIA series republished as CSV. This is a delayed
    // fallback, never presented as a live futures quote.
    const csv = await fetchText(
      `https://raw.githubusercontent.com/datasets/oil-prices/main/data/${asset}-daily.csv`,
      8000,
      6 * 60 * 60_000,
    );
    observations = csv ? parseOilCsv(csv) : [];
    source = "U.S. EIA via datasets/oil-prices";
  }
  const latest = observations.at(-1);
  const previous = observations.at(-2);
  const asOf = latest ? `${latest.date}T00:00:00Z` : null;
  const quality = latest
    ? classifyFreshness(asOf, new Date(), 0, 7 * 24 * 60 * 60_000)
    : "unavailable";
  return {
    symbol: asset.toUpperCase(),
    label,
    value: latest && quality !== "unavailable" ? latest.value : null,
    changePct: latest && previous ? percentChange(latest.value, previous.value) : null,
    unit: "USD/bbl",
    decimals: 2,
    source,
    sourceUrl: "https://www.eia.gov/petroleum/supply/weekly/",
    asOf,
    quality: quality === "live" ? "delayed" : quality,
    dateOnly: true,
    note: { fa: "قیمت اسپات روزانه، نه فیوچرز لحظه‌ای", en: "daily spot price, not live futures" },
  };
}

async function commoditiesReport(
  lang: "fa" | "en",
  includeBreakingNews = true,
  allowedSourceIds: string[] = [],
  assetPreferences: unknown = {},
): Promise<ReportData> {
  const assets = normalizeCommodityAssets(assetPreferences);
  const visible = assets.length ? assets : ["gold", "oil"] as CommodityAsset[];
  const dataPoints: MarketDatum[] = [];
  if (visible.includes("gold")) dataPoints.push(await metalDatum());
  if (visible.includes("oil")) {
    dataPoints.push(await oilDatum("brent"), await oilDatum("wti"));
  }
  return {
    metrics: [],
    dataPoints,
    news: await getNews("commodities", 12, includeBreakingNews, allowedSourceIds),
    summary: "",
    dataQuality: overallQuality(dataPoints),
    lastUpdated: new Date().toISOString(),
    attributions: visible.includes("oil")
      ? ["Source: U.S. Energy Information Administration"]
      : ["Gold price: Gold-API.com"],
  };
}

async function iranianReport(lang: "fa" | "en", includeBreakingNews = true, allowedSourceIds: string[] = []): Promise<ReportData> {
  const r = await fetchJson("https://open.er-api.com/v6/latest/USD", 8000, { cacheMs: 60 * 60_000 });
  const asOf = typeof r?.time_last_update_utc === "string"
    ? new Date(r.time_last_update_utc).toISOString()
    : null;
  const quality = classifyFreshness(asOf, new Date(), 0, 48 * 60 * 60_000);
  const dataPoints: MarketDatum[] = [{
    symbol: "USDIRR",
    label: { fa: "دلار آمریکا / ریال (مرجع)", en: "USD/IRR reference" },
    value: typeof r?.rates?.IRR === "number" && quality !== "unavailable" ? r.rates.IRR : null,
    changePct: null,
    unit: "IRR",
    decimals: 0,
    source: "open.er-api.com",
    asOf,
    quality: quality === "live" ? "delayed" : quality,
    note: { fa: "نرخ مرجع؛ قیمت بازار آزاد ایران نیست", en: "reference rate; not Iran free-market price" },
  }];
  return {
    metrics: [],
    dataPoints,
    news: await getNews("iranian", 12, includeBreakingNews, allowedSourceIds),
    summary: "",
    dataQuality: overallQuality(dataPoints),
    lastUpdated: new Date().toISOString(),
  };
}

async function stocksReport(lang: "fa" | "en", includeBreakingNews = true, allowedSourceIds: string[] = []): Promise<ReportData> {
  return {
    metrics: [],
    dataPoints: [],
    news: await getNews("stocks", 12, includeBreakingNews, allowedSourceIds),
    summary: "",
    dataQuality: "unavailable",
    lastUpdated: new Date().toISOString(),
  };
}

async function economyReport(lang: "fa" | "en", includeBreakingNews = true, allowedSourceIds: string[] = []): Promise<ReportData> {
  return {
    metrics: [],
    dataPoints: [],
    news: await getNews("economy", 12, includeBreakingNews, allowedSourceIds),
    summary: "",
    dataQuality: "unavailable",
    lastUpdated: new Date().toISOString(),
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
    .select("title, url, summary, published_at, importance, is_breaking, source_id")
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
  const mapped = visibleNews.map((n: any) => ({
    title: n.title,
    url: n.url,
    summary: n.summary,
    source_name: names.get(n.source_id),
    published_at: n.published_at,
    importance: n.importance,
    is_breaking: n.is_breaking,
  }));
  return rankAndDedupeNews(mapped, new Date(), 5);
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
      const dashboardUrl = Deno.env.get("GMIB_DASHBOARD_URL") ||
        "https://gmib-bot.behzad-mi63.workers.dev/dashboard/chats";
      const buttons = buildReportButtons({
        lang,
        dashboardUrl,
        botUsername: Deno.env.get("TELEGRAM_BOT_USERNAME") || undefined,
        sourceUrl: data.dataPoints?.find((point) => point.sourceUrl)?.sourceUrl,
      });
      const messageId = buttons.length
        ? await sendTelegramWithKeyboard(telegramChatId, message, buttons)
        : await sendTelegram(telegramChatId, message);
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
