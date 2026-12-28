// GMIB edge function: worker-tick v1
import { createClient } from "npm:@supabase/supabase-js@2.58.0";
import { buildReportButtons, formatReport, hasUsableReportData, Market, ReportData } from "./report-format.ts";
import {
  classifyFreshness, formatCompactUsd, forexPairValue, normalizeAssetPreferences,
  parseEiaOilPayload, parseFrankfurterSeries, parseOilCsv, percentChange,
  rankAndDedupeNews, type MarketDatum,
} from "../_shared/market-data.ts";
import { getZonedParts, localDateTimeToUtc, nextLocalDay } from "./timezone.ts";
import { resolveAllowedSourceIds } from "../_shared/source-selection.ts";
import { canRequestManualReport, isMarket, isValidTimeZone, normalizeEnabledMarkets } from "../_shared/chat-settings.ts";
import {
  isPrivateMarket, parsePrivateAsset, reportMarketForPrivate,
  type PrivateMarket, type PrivateView,
} from "../_shared/private-chat.ts";
import {
  calendarAlertPhase, calendarEventKey, calendarEventMarket, calendarProviderStatus,
  calendarRelevantToChat, FOREX_FACTORY_WEEKLY_JSON_URL, isVeryImportantEvent,
  parseForexFactoryWeeklyJson, parseLicensedCalendarPayload, selectUpcomingEvents,
  type EconomicEvent,
} from "../_shared/economic-calendar.ts";
import {
  assessBreakingNews, buildAlertButtons, commodityAssets, decideAlertDelivery,
  evaluateSharpMove,
  formatBreakingAlert, formatCalendarAlert, formatSharpMoveAlert,
  normalizeAlertSettings, newsRelevantToChat, sharpMoveRelevant,
  type AlertKind, type DeliveryHistoryEntry, type PriceObservation,
} from "../_shared/alerts.ts";
import { fetchOfficialCalendar, type OfficialCalendarResult } from "../_shared/official-calendar.ts";
import {
  calendarPinUpdateDue, formatCalendarPin, selectCalendarPinEvent,
} from "../_shared/calendar-pin.ts";
import {
  buildDefaultScheduleRows, buildOnboardingCallback, escapeTelegramHtml,
  inferOnboardingChoices, normalizeCommodityAssets, ONBOARDING_CHOICE_LABELS,
  ONBOARDING_TIMEOUT_MS, settingsFromChoices, shouldAutoEnableOnTimeout,
  timezoneLabel, type CommodityAsset,
} from "../_shared/onboarding.ts";
import { marketHolidayStatus } from "../_shared/market-holiday.ts";
import {
  DONATION_SETTING_KEYS, donationRefundDoneText, donationSupportAvailable,
  isAlreadyRefundedTelegramError, isDonationPaymentId, normalizeDonationConfig,
} from "../_shared/donations.ts";
import { isolateAuto, normalizeTelegramMessage } from "../_shared/telegram-text.ts";
import {
  operationalCooldownSeconds, operationalFingerprint,
} from "../_shared/operational-log.ts";
import {
  AiProviderRegistry, AiService, AI_SETTING_KEYS,
  createCloudflareAiProvider, formatAiTelegramMessage,
  detectQuestionMarket, normalizeAiConfig, rankDocumentsForQuestion,
  type AiCacheEntry, type AiConfig, type AiScope, type AiSourceDocument,
  type AiTaskInput,
} from "../_shared/ai/index.ts";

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
    label: lang === "fa" ? "ارزش بازار ارزهای برترِ غیراستیبل‌کوین" : "Top non-stablecoin market cap",
    value: formatCompactUsd(top100Cap),
    quality: overallQuality(dataPoints),
    source: "CoinGecko",
    asOf: coins[0]?.last_updated ?? null,
  }] : [];
  const mood = eligible.length ? {
    fa: `بازار امروز بیشتر ${advancing > eligible.length / 2 ? "سبزه" : advancing < eligible.length / 2 ? "قرمزه" : "متعادله"}؛ از ${String(eligible.length).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)])} ارز برترِ بدون استیبل‌کوین، ${String(advancing).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)])} ارز در ۲۴ ساعت گذشته مثبت بودن.`,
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
  // Cross-market "today's prices" for the forex template: only valid,
  // fresh values from existing providers; coin has no reliable free
  // source here, so it is omitted rather than invented.
  const [gold, brent, cryptoPayload, irrPayload] = await Promise.all([
    metalDatum().catch(() => null),
    oilDatum("brent").catch(() => null),
    fetchJson(
      "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1&price_change_percentage=24h",
      8000,
      { headers: Deno.env.get("COINGECKO_DEMO_API_KEY") ? { "x-cg-demo-api-key": Deno.env.get("COINGECKO_DEMO_API_KEY")! } : undefined, cacheMs: 60_000 },
    ),
    fetchJson("https://open.er-api.com/v6/latest/USD", 8000, { cacheMs: 60 * 60_000 }),
  ]);
  const coins: CoinGeckoCoin[] = Array.isArray(cryptoPayload) ? cryptoPayload : [];
  const cross: MarketDatum[] = [];
  for (const symbol of ["BTC", "ETH"]) {
    const coin = coins.find((c) => c.symbol?.toUpperCase() === symbol);
    const quality = coin ? classifyFreshness(coin.last_updated ?? null, new Date(), 10 * 60_000, 6 * 60 * 60_000) : "unavailable";
    if (coin && quality !== "unavailable" && Number.isFinite(coin.current_price)) {
      cross.push({
        symbol, label: CRYPTO_LABELS[symbol], value: coin.current_price,
        changePct: coin.price_change_percentage_24h ?? null, unit: "USD", decimals: 2,
        source: "CoinGecko", sourceUrl: "https://www.coingecko.com/en/api",
        asOf: coin.last_updated ?? null, quality,
      });
    }
  }
  if (gold && gold.value !== null && gold.quality !== "unavailable") cross.push(gold);
  if (brent && brent.value !== null && brent.quality !== "unavailable") cross.push(brent);
  const irrAsOf = typeof irrPayload?.time_last_update_utc === "string"
    ? new Date(irrPayload.time_last_update_utc).toISOString() : null;
  const irrQuality = classifyFreshness(irrAsOf, new Date(), 0, 48 * 60 * 60_000);
  if (typeof irrPayload?.rates?.IRR === "number" && irrQuality !== "unavailable") {
    cross.push({
      symbol: "USDIRR", label: { fa: "دلار آمریکا / ریال", en: "USD/IRR" },
      value: irrPayload.rates.IRR, changePct: null, unit: "IRR", decimals: 0,
      source: "ExchangeRate-API", sourceUrl: "https://www.exchangerate-api.com",
      asOf: irrAsOf, quality: irrQuality,
    });
  }
  return {
    metrics: [],
    dataPoints: [...dataPoints, ...cross],
    news: await getNews("forex", 12, includeBreakingNews, allowedSourceIds),
    summary: "",
    dataQuality: overallQuality(dataPoints),
    lastUpdated: new Date().toISOString(),
    attributions: [lang === "fa" ? "منبع: آمار بانک مرکزی اروپا از طریق Frankfurter" : "Source: ECB statistics via Frankfurter"],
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
    note: { fa: "قیمت روزانهٔ بازار نقدی است، نه قیمت لحظه‌ای قرارداد آتی", en: "daily spot price, not live futures" },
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
      ? [lang === "fa" ? "منبع نفت: ادارهٔ اطلاعات انرژی آمریکا (EIA)" : "Source: U.S. Energy Information Administration"]
      : [lang === "fa" ? "منبع قیمت طلا: Gold-API.com" : "Gold price: Gold-API.com"],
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

async function getNews(market: string, limit: number, includeBreakingNews = true, allowedSourceIds: string[] = [], resultLimit = 5) {
  if (allowedSourceIds.length === 0) return [];
  // Telegram reports show only dated items from the last 72 hours.
  // This prevents old or undated feed entries from appearing as fresh news.
  const freshnessCutoff = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db
    .from("news_items")
    .select("id, title, url, summary, published_at, importance, is_breaking, source_id")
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
    id: n.id,
    title: n.title,
    url: n.url,
    summary: n.summary,
    source_name: names.get(n.source_id),
    published_at: n.published_at,
    importance: n.importance,
    is_breaking: n.is_breaking,
    market,
  }));
  return rankAndDedupeNews(mapped, new Date(), resultLimit);
}


// ---- Slice 9 modular AI composition root ----
// Bot logic talks to AiService only. Registering a future BYOK/paid
// provider happens here; prompts/cache/quota/fallback remain shared.
const aiRegistry = new AiProviderRegistry().register(
  createCloudflareAiProvider({
    accountId: Deno.env.get("CLOUDFLARE_ACCOUNT_ID") ?? "",
    apiToken: Deno.env.get("CLOUDFLARE_WORKERS_AI_TOKEN") ?? "",
  }),
);

const aiService = new AiService({
  registry: aiRegistry,
  cache: {
    async get(cacheKey) {
      const { data, error } = await db.from("ai_cache")
        .select("*").eq("cache_key", cacheKey).maybeSingle();
      if (error || !data) return null;
      return {
        cacheKey: data.cache_key,
        task: data.task,
        language: data.language,
        inputHash: data.input_hash,
        promptVersion: data.prompt_version,
        provider: data.provider,
        model: data.model,
        output: data.output,
        expiresAt: data.expires_at,
      } as AiCacheEntry;
    },
    async set(entry) {
      const { error } = await db.from("ai_cache").upsert({
        cache_key: entry.cacheKey,
        task: entry.task,
        language: entry.language,
        input_hash: entry.inputHash,
        prompt_version: entry.promptVersion,
        provider: entry.provider,
        model: entry.model,
        output: entry.output,
        expires_at: entry.expiresAt,
        updated_at: new Date().toISOString(),
      }, { onConflict: "cache_key" });
      if (error) throw error;
    },
  },
  quota: {
    async claim(args) {
      const { data, error } = await db.rpc("claim_ai_usage", {
        p_day_utc: args.dayUtc,
        p_provider: args.provider,
        p_model: args.model,
        p_task: args.task,
        p_scope_kind: args.scope.kind,
        p_telegram_user_id: args.scope.telegramUserId ?? null,
        p_chat_id: args.scope.chatDbId ?? null,
        p_dashboard_user_id: args.scope.dashboardUserId ?? null,
        p_estimated_units: args.estimatedUnits,
        p_daily_unit_budget: args.dailyUnitBudget,
        p_per_user_daily_limit: args.perUserDailyLimit,
      });
      if (error) throw error;
      return {
        allowed: data?.allowed === true,
        claimId: data?.claim_id,
        reason: data?.reason,
        usedUnits: Number(data?.used_units ?? 0),
        remainingUnits: Number(data?.remaining_units ?? 0),
        userUsed: Number(data?.user_used ?? 0),
      };
    },
    async finish(args) {
      const { error } = await db.rpc("finish_ai_usage", {
        p_claim_id: args.claimId,
        p_status: args.status,
        p_input_tokens: args.usage.inputTokens,
        p_output_tokens: args.usage.outputTokens,
        p_estimated_units: args.usage.estimatedUnits,
        p_unit: args.usage.unit,
        p_error_code: args.errorCode ?? null,
      });
      if (error) throw error;
    },
    async userUsage(args) {
      if (!args.scope.telegramUserId) return 0;
      const { count, error } = await db.from("ai_usage_events")
        .select("id", { count: "exact", head: true })
        .eq("day_utc", args.dayUtc)
        .eq("telegram_user_id", args.scope.telegramUserId)
        .eq("status", "succeeded");
      if (error) throw error;
      return count ?? 0;
    },
    async recordCacheHit(args) {
      await db.from("ai_usage_events").insert({
        provider: args.provider,
        model: args.model,
        task: args.task,
        scope_kind: args.scope.kind,
        telegram_user_id: args.scope.telegramUserId ?? null,
        chat_id: args.scope.chatDbId ?? null,
        dashboard_user_id: args.scope.dashboardUserId ?? null,
        status: "cache_hit",
        estimated_units: 0,
        finished_at: new Date().toISOString(),
      });
    },
  },
});

let aiConfigCache: { expiresAt: number; value: AiConfig } | null = null;

async function loadAiConfig(): Promise<AiConfig> {
  if (aiConfigCache && aiConfigCache.expiresAt > Date.now()) {
    return aiConfigCache.value;
  }
  const { data, error } = await db.from("app_settings")
    .select("key,value").in("key", [...AI_SETTING_KEYS]);
  const value = normalizeAiConfig(error ? [] : data ?? [], {
    GMIB_AI_ENABLED: Deno.env.get("GMIB_AI_ENABLED"),
    GMIB_AI_PROVIDER: Deno.env.get("GMIB_AI_PROVIDER"),
    GMIB_AI_MODEL: Deno.env.get("GMIB_AI_MODEL"),
    GMIB_AI_DAILY_UNIT_BUDGET: Deno.env.get("GMIB_AI_DAILY_UNIT_BUDGET"),
    GMIB_AI_PER_USER_DAILY_LIMIT: Deno.env.get("GMIB_AI_PER_USER_DAILY_LIMIT"),
  });
  aiConfigCache = { expiresAt: Date.now() + 30_000, value };
  return value;
}

function aiDocument(item: any): AiSourceDocument {
  return {
    id: String(item.id),
    title: String(item.title ?? ""),
    summary: item.summary ?? null,
    sourceName: item.source_name ?? null,
    url: item.url ?? null,
    publishedAt: item.published_at ?? null,
    market: item.market ?? null,
    importance: item.importance ?? null,
    isBreaking: item.is_breaking ?? null,
  };
}

/**
 * Enrich up to eight Persian headlines in every market (five are shown, so
 * a failed/gibberish translation can be replaced). Shared cache means the same
 * story is generated once for every chat/language; fallback output is
 * deliberately not injected into reports, preserving slice-5 readability.
 */
async function enrichReportNewsWithAi(args: {
  data: ReportData;
  market: Market;
  lang: "fa" | "en";
  scope: AiScope;
}): Promise<void> {
  const config = await loadAiConfig();
  if (!config.enabled || !config.tasks.news_summary) return;
  const candidates = (args.data.news ?? [])
    .filter((item: any) => item.id)
    .slice(0, args.lang === "fa" ? 8 : 2);
  await Promise.all(candidates.map(async (item: any) => {
    const input: AiTaskInput = {
      task: "news_summary",
      language: args.lang,
      market: args.market,
      documents: [aiDocument({ ...item, market: args.market })],
    };
    const result = await aiService.generate({
      config,
      input,
      scope: args.scope,
    }).catch(() => null);
    if (result && result.origin !== "fallback") {
      item.ai_headline = result.output.headline;
      item.ai_summary = result.output.text;
      item.ai_origin = result.origin;
    }
  }));
}

async function loadDefaultAiDocuments(args: {
  market?: string;
  limit?: number;
  chatDbId?: string;
}): Promise<AiSourceDocument[]> {
  // Private chat: global defaults only. Group chat: exactly that chat's
  // explicit selection, or defaults when it has no selection rows. This
  // keeps one group's personal sources out of every other group.
  const [{ data: sourceRows, error: sourcesError }, selection] =
    await Promise.all([
      db.from("news_sources").select("id, owner_id, active, kind")
        .eq("kind", "rss"),
      args.chatDbId
        ? db.from("chat_sources").select("source_id, enabled")
            .eq("chat_id", args.chatDbId)
        : Promise.resolve({ data: [], error: null }),
    ]);
  if (sourcesError) throw sourcesError;
  if (selection.error) throw selection.error;
  const sourceIds = resolveAllowedSourceIds(
    sourceRows ?? [], selection.data ?? []);
  if (!sourceIds.length) return [];
  const cutoff = new Date(Date.now() - 72 * 60 * 60_000).toISOString();
  let query = db.from("news_items")
    .select("id,title,url,summary,published_at,importance,is_breaking,source_id,market")
    .in("source_id", sourceIds)
    .not("published_at", "is", null)
    .gte("published_at", cutoff)
    .order("published_at", { ascending: false })
    .limit(args.limit ?? 60);
  if (args.market) query = query.eq("market", args.market);
  const { data, error } = await query;
  if (error) throw error;
  const names = new Map<string, string>();
  const { data: sources } = await db.from("news_sources")
    .select("id,name").in("id", sourceIds);
  for (const row of sources ?? []) names.set(row.id, row.name);
  return (data ?? []).map((item: any) => aiDocument({
    ...item,
    source_name: names.get(item.source_id),
  }));
}

/**
 * Internal-only AI request from telegram-webhook. Ordinary users see
 * global default sources only; personal sources never enter private AI.
 */
async function handleAiRequest(body: any): Promise<Response> {
  const request = body?.ai_request;
  if (!request || typeof request !== "object") {
    return jsonResponse({ error: "invalid_ai_request" }, 400);
  }
  const task = request.task;
  const lang = request.language === "en" ? "en"
    : request.language === "fa" ? "fa" : null;
  const telegramUserId = Number(request.telegram_user_id);
  if (!["why_important", "grounded_qa"].includes(task) || !lang ||
      !Number.isSafeInteger(telegramUserId) || telegramUserId <= 0) {
    return jsonResponse({ error: "invalid_ai_request" }, 400);
  }
  const requestedMarket = typeof request.market === "string" &&
      ["crypto", "forex", "commodities", "economy", "stocks", "iranian"].includes(request.market)
    ? request.market
    : undefined;
  const chatDbId = typeof request.chat_db_id === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        .test(request.chat_db_id)
    ? request.chat_db_id
    : undefined;
  if (request.chat_db_id !== undefined && request.chat_db_id !== null &&
      !chatDbId) {
    return jsonResponse({ error: "invalid_chat_id" }, 400);
  }
  let chatRow: any = null;
  if (chatDbId) {
    const { data, error } = await db.from("chats")
      .select("id, language, enabled_markets, is_active, onboarding_status")
      .eq("id", chatDbId).maybeSingle();
    if (error || !data || data.is_active === false ||
        data.onboarding_status === "disabled") {
      return jsonResponse({ error: "chat_not_available" }, 404);
    }
    chatRow = data;
  }
  let documents: AiSourceDocument[] = [];
  let question: string | undefined;
  let market = requestedMarket;
  if (task === "why_important") {
    const newsId = typeof request.news_id === "string" ? request.news_id : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(newsId)) {
      return jsonResponse({ error: "invalid_news_id" }, 400);
    }
    const { data: item, error: itemError } = await db.from("news_items")
      .select("id,title,url,summary,published_at,importance,is_breaking,source_id,market")
      .eq("id", newsId).maybeSingle();
    if (itemError || !item) {
      return jsonResponse({ error: "news_not_found" }, 404);
    }
    const { data: source } = await db.from("news_sources")
      .select("id,name").eq("id", item.source_id)
      .eq("kind", "rss").eq("active", true).is("owner_id", null)
      .maybeSingle();
    if (!source) return jsonResponse({ error: "news_not_found" }, 404);
    market = item.market;
    documents = [aiDocument({ ...item, source_name: source.name })];
  } else {
    question = String(request.question ?? "").trim().slice(0, 500);
    if (question.length < 3) {
      return jsonResponse({ error: "invalid_question" }, 400);
    }
    const enabled = normalizeEnabledMarkets(chatRow?.enabled_markets);
    // An explicit asset in the question (e.g. طلا) wins over the private
    // favorite / group default; otherwise use the group's first market.
    market = detectQuestionMarket(question) ?? requestedMarket ??
      enabled[0] ?? undefined;
    const pool = await loadDefaultAiDocuments({
      market, limit: 80, chatDbId,
    });
    documents = rankDocumentsForQuestion(question, pool, 6);
  }
  const input: AiTaskInput = {
    task,
    language: lang,
    market,
    question,
    documents,
  };
  const config = await loadAiConfig();
  const generated = await aiService.generate({
    config,
    input,
    scope: { kind: "telegram_user", telegramUserId, chatDbId },
  });
  // Authoritative display count: successful generations today only.
  // Cache and fallback therefore show the current count unchanged.
  const { count } = await db.from("ai_usage_events")
    .select("id", { count: "exact", head: true })
    .eq("day_utc", new Date().toISOString().slice(0, 10))
    .eq("telegram_user_id", telegramUserId)
    .eq("status", "succeeded");
  const result = task === "grounded_qa"
    ? { ...generated, quota: {
        used: count ?? generated.quota?.used ?? 0,
        total: config.perUserDailyLimit,
      } }
    : generated;
  const privateMarket = market === "commodities"
    ? (/oil|brent|wti|crude|opec|نفت|برنت/i.test(question ?? "") ? "oil" : "gold")
    : market;
  return jsonResponse({
    ok: true,
    task,
    market_private: privateMarket ?? null,
    origin: result.origin,
    fallback_reason: result.fallbackReason ?? null,
    quota: result.quota ?? null,
    text: formatAiTelegramMessage({ input, result }),
    source_ids: result.output.sourceIds,
  });
}

// ---- Telegram ----

async function sendTelegram(chatId: number, text: string): Promise<number | null> {
  if (!TELEGRAM_TOKEN) return null;
  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: normalizeTelegramMessage(text), parse_mode: "HTML", disable_web_page_preview: true }),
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
      text: normalizeTelegramMessage(text),
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: inlineKeyboard },
    }),
  });
  const j = await res.json().catch(() => null);
  return j?.result?.message_id ?? null;
}

/**
 * Economic calendar provider gate (slice 6). Lawful by default: no
 * provider fetches anything until the operator selects one and, for
 * Forex Factory, asserts written consent/a lawful basis. A licensed API
 * (GMIB_CALENDAR_PROVIDER=licensed-api + GMIB_CALENDAR_API_URL/KEY) is
 * the supported route for actual-vs-forecast result alerts; the FF
 * weekly export has no actuals. Status is mirrored to
 * calendar_provider_status so the dashboard can explain inactivity.
 */
function calendarEnv(): Record<string, string | undefined> {
  return {
    GMIB_CALENDAR_PROVIDER: Deno.env.get("GMIB_CALENDAR_PROVIDER"),
    GMIB_CALENDAR_API_KEY: Deno.env.get("GMIB_CALENDAR_API_KEY"),
    GMIB_CALENDAR_CONSENT_CONFIRMED: Deno.env.get("GMIB_CALENDAR_CONSENT_CONFIRMED"),
    GMIB_FF_CALENDAR_ENABLED: Deno.env.get("GMIB_FF_CALENDAR_ENABLED"),
    BLS_API_KEY: Deno.env.get("BLS_API_KEY"),
    BEA_API_KEY: Deno.env.get("BEA_API_KEY"),
    EIA_API_KEY: Deno.env.get("EIA_API_KEY"),
    CENSUS_API_KEY: Deno.env.get("CENSUS_API_KEY"),
  };
}

async function mirrorCalendarStatus(
  success: boolean,
  official?: OfficialCalendarResult,
): Promise<void> {
  const status = calendarProviderStatus(calendarEnv());
  const base = {
    id: true,
    provider: status.provider,
    active: status.active,
    supports_actual: status.supportsActual,
    reason: status.reason,
    last_checked_at: new Date().toISOString(),
    ...(success ? { last_success_at: new Date().toISOString() } : {}),
    updated_at: new Date().toISOString(),
  };
  const full = official ? {
    ...base,
    next_events: official.events
      .filter((e) => new Date(e.startsAt).getTime() >= Date.now() - 3600_000)
      .slice(0, 12)
      .map((e) => ({
        id: e.id ?? null, title: e.title, title_fa: e.titleFa ?? null,
        currency: e.currency, impact: e.impact, starts_at: e.startsAt,
        source: e.sourceName, source_id: e.sourceId ?? null, url: e.url ?? null,
        previous: e.previous ?? null, actual: e.actual ?? null,
        result_status: e.resultStatus ?? null,
      })),
    source_status: official.sources,
    notices: official.notices,
  } : base;
  const { error } = await db.from("calendar_provider_status").upsert(full);
  if (error && official) {
    // Pre-migration safety: keep basic status working until 20261224180000.
    await db.from("calendar_provider_status").upsert(base);
  }
}

async function loadCalendarEvents(): Promise<EconomicEvent[]> {
  const status = calendarProviderStatus(calendarEnv());
  if (!status.active) {
    await mirrorCalendarStatus(false);
    return [];
  }
  const cacheKey = status.provider === "official" ? "official-calendar"
    : status.provider === "licensed-api" ? "licensed-calendar" : "forex-factory-weekly";
  const { data: cached } = await db.from("economic_calendar_cache")
    .select("payload, fetched_at").eq("cache_key", cacheKey).maybeSingle();
  const parse = status.provider === "official"
    ? (payload: unknown) => ((payload as OfficialCalendarResult)?.events ?? [])
    : status.provider === "licensed-api"
      ? parseLicensedCalendarPayload : parseForexFactoryWeeklyJson;
  const fresh = cached &&
    Date.now() - new Date(cached.fetched_at).getTime() < status.cacheTtlMinutes * 60_000;
  if (fresh) {
    if (status.provider === "official") {
      await mirrorCalendarStatus(true, cached.payload as OfficialCalendarResult);
    }
    return parse(cached.payload);
  }
  try {
    let payload: unknown;
    if (status.provider === "official") {
      payload = await fetchOfficialCalendar(calendarEnv(), new Date());
      const official = payload as OfficialCalendarResult;
      if (!official.events.length && cached) {
        await mirrorCalendarStatus(false, official);
        return parse(cached.payload);
      }
    } else if (status.provider === "licensed-api") {
      const url = Deno.env.get("GMIB_CALENDAR_API_URL") ?? "";
      const key = Deno.env.get("GMIB_CALENDAR_API_KEY") ?? "";
      if (!url.startsWith("https://") || !key) throw new Error("licensed calendar URL/key missing");
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${key}`, "User-Agent": "GMIB/1.0 (licensed calendar)" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error("licensed calendar HTTP " + res.status);
      payload = await res.json();
    } else {
      const res = await fetch(FOREX_FACTORY_WEEKLY_JSON_URL, {
        headers: { "User-Agent": "GMIB/1.0 (economic calendar; operator-consented)" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error("calendar export HTTP " + res.status);
      payload = await res.json();
    }
    const events = parse(payload);
    await db.from("economic_calendar_cache").upsert({
      cache_key: cacheKey, payload, fetched_at: new Date().toISOString(),
    });
    await mirrorCalendarStatus(true,
      status.provider === "official" ? payload as OfficialCalendarResult : undefined);
    return events;
  } catch (e) {
    await logWorker("warn", "economic calendar unavailable: " + String((e as any)?.message ?? e));
    await mirrorCalendarStatus(false);
    // Stale cache may still warn about a future event, but result alerts
    // require an actual value in the payload, so nothing is fabricated.
    return cached ? parse(cached.payload) : [];
  }
}

async function loadEconomicEvents(market?: string): Promise<EconomicEvent[]> {
  const events = await loadCalendarEvents();
  return market === "forex"
    ? selectUpcomingEvents(events, new Date(), 6, ["high", "medium"])
    : selectUpcomingEvents(events, new Date());
}

// ---- Slice 6 alerts: breaking news, calendar, sharp moves ----

async function telegramApi(method: string, payload: Record<string, unknown>): Promise<any> {
  if (!TELEGRAM_TOKEN) return null;
  if (typeof payload.text === "string") {
    payload = { ...payload, text: normalizeTelegramMessage(payload.text) };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
}

let botUsernameCache: { expiresAt: number; value: string | null } | null = null;

async function getBotUsername(): Promise<string | null> {
  const configured = Deno.env.get("TELEGRAM_BOT_USERNAME")?.replace(/^@/, "").trim();
  if (configured && /^[A-Za-z0-9_]{5,32}$/.test(configured)) return configured;
  if (botUsernameCache && botUsernameCache.expiresAt > Date.now()) {
    return botUsernameCache.value;
  }
  const result = await telegramApi("getMe", {});
  const username = typeof result?.result?.username === "string" &&
      /^[A-Za-z0-9_]{5,32}$/.test(result.result.username)
    ? result.result.username
    : null;
  botUsernameCache = {
    expiresAt: Date.now() + (username ? 3600_000 : 60_000),
    value: username,
  };
  return username;
}

async function privateDeepLink(payload: string): Promise<string | null> {
  const username = await getBotUsername();
  return username ? `https://t.me/${username}?start=${encodeURIComponent(payload)}` : null;
}

let supportAvailableCache: { expiresAt: number; value: boolean } | null = null;

async function isSupportAvailable(): Promise<boolean> {
  if (supportAvailableCache && supportAvailableCache.expiresAt > Date.now()) {
    return supportAvailableCache.value;
  }
  const { data } = await db.from("app_settings")
    .select("key,value").in("key", [...DONATION_SETTING_KEYS]);
  const value = donationSupportAvailable(normalizeDonationConfig(data ?? [], {
    GMIB_DONATION_STARS_ENABLED: Deno.env.get("GMIB_DONATION_STARS_ENABLED"),
    GMIB_DONATION_SUGGESTED_STARS: Deno.env.get("GMIB_DONATION_SUGGESTED_STARS"),
    GMIB_DONATION_EXTERNAL_URL: Deno.env.get("GMIB_DONATION_EXTERNAL_URL"),
  }));
  supportAvailableCache = { expiresAt: Date.now() + 60_000, value };
  return value;
}

function alertLocalMinutes(now: Date, timeZone: string): number {
  try {
    const parts = getZonedParts(now, timeZone);
    return parts.hour * 60 + parts.minute;
  } catch {
    return now.getUTCHours() * 60 + now.getUTCMinutes();
  }
}
function alertTimeText(iso: string, lang: "fa" | "en", timeZone: string): string {
  try {
    return new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", {
      timeZone, weekday: "short", day: "numeric", month: "short",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/**
 * Claim one alert in the delivery ledger. The unique (chat_id,
 * dedupe_key) index is the dedupe boundary: a conflict means this chat
 * already got (or deliberately skipped) this exact alert.
 */
async function claimAlertDelivery(args: {
  chatDbId: string; kind: AlertKind; dedupeKey: string; market: string;
  payload: Record<string, unknown>; newsItemId?: string | null;
  skippedReason?: string;
}): Promise<string | null> {
  const { data, error } = await db.from("news_deliveries").insert({
    chat_id: args.chatDbId,
    news_item_id: args.newsItemId ?? null,
    alert_kind: args.kind,
    dedupe_key: args.dedupeKey,
    market: args.market,
    status: args.skippedReason ? "skipped" : "claimed",
    claimed_at: new Date().toISOString(),
    finished_at: args.skippedReason ? new Date().toISOString() : null,
    last_error: args.skippedReason ?? null,
    payload: args.payload,
  }).select("id").maybeSingle();
  if (error) {
    if (!/duplicate|unique/i.test(error.message)) {
      await logWorker("warn", "alert claim failed: " + error.message);
    }
    return null;
  }
  return data?.id ?? null;
}

async function deliverAlert(args: {
  chat: any; kind: AlertKind; dedupeKey: string; market: string;
  text: string; payload: Record<string, unknown>; critical: boolean;
  pinImportant: boolean; newsItemId?: string | null;
  keyboard?: unknown[][];
}): Promise<boolean> {
  const deliveryId = await claimAlertDelivery({
    chatDbId: args.chat.id, kind: args.kind, dedupeKey: args.dedupeKey,
    market: args.market, payload: args.payload, newsItemId: args.newsItemId,
  });
  if (!deliveryId) return false;
  const messageId = args.keyboard?.length
    ? await sendTelegramWithKeyboard(args.chat.chat_id, args.text, args.keyboard)
    : await sendTelegram(args.chat.chat_id, args.text);
  if (!messageId) {
    await db.from("news_deliveries").update({
      status: "failed", finished_at: new Date().toISOString(),
      last_error: "Telegram did not confirm delivery", updated_at: new Date().toISOString(),
    }).eq("id", deliveryId);
    await logWorker("error", `alert ${args.kind} delivery failed for chat ${args.chat.id}`);
    return false;
  }
  const patch: Record<string, unknown> = {
    status: "sent", telegram_message_id: messageId,
    finished_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  };
  // Pinning is opt-in (default off) and only for critical alerts. A pin
  // permission failure never turns a delivered alert into a failure.
  if (args.pinImportant && args.critical) {
    const pinned = await telegramApi("pinChatMessage", {
      chat_id: args.chat.chat_id, message_id: messageId, disable_notification: true,
    });
    if (pinned?.ok) {
      patch.pin_status = "pinned";
      patch.pinned_at = new Date().toISOString();
      patch.unpin_after = new Date(Date.now() + 6 * 3600_000).toISOString();
    } else {
      patch.pin_status = "pin_failed";
      patch.last_error = "Pin failed: " + String(pinned?.description ?? "bot lacks pin permission").slice(0, 500);
      await logWorker("warn", `alert pin failed for chat ${args.chat.id}: ${patch.last_error}`);
    }
  }
  await db.from("news_deliveries").update(patch).eq("id", deliveryId);
  return true;
}

async function unpinDueAlerts(now: Date): Promise<void> {
  const { data: due } = await db.from("news_deliveries")
    .select("id, telegram_message_id, chats(chat_id)")
    .eq("pin_status", "pinned")
    .lte("unpin_after", now.toISOString())
    .limit(50);
  for (const row of due ?? []) {
    const telegramChatId = (row as any).chats?.chat_id;
    if (!telegramChatId || !row.telegram_message_id) continue;
    const result = await telegramApi("unpinChatMessage", {
      chat_id: telegramChatId, message_id: row.telegram_message_id,
    });
    await db.from("news_deliveries").update({
      pin_status: result?.ok ? "unpinned" : "unpin_failed",
      unpinned_at: result?.ok ? now.toISOString() : null,
      last_error: result?.ok ? null : "Unpin failed: " + String(result?.description ?? "unknown").slice(0, 500),
      updated_at: now.toISOString(),
    }).eq("id", row.id);
  }
}

/**
 * Timestamped price sampling for sharp-move detection. BTC (CoinGecko)
 * and gold (Gold-API) have fresh timestamped current prices, sampled
 * every 5 minutes into alert_price_observations. Oil's free source is
 * daily/delayed, so it is deliberately NOT sampled as intraday: Brent/
 * WTI alerts activate only via a licensed intraday endpoint
 * (GMIB_SHARP_PRICE_URL returning [{asset,price,observed_at,source}]).
 */
async function sampleSharpPrices(now: Date): Promise<PriceObservation[]> {
  if (now.getUTCMinutes() % 5 === 0) {
    const samples: PriceObservation[] = [];
    const demoKey = Deno.env.get("COINGECKO_DEMO_API_KEY") ?? "";
    const coins = await fetchJson(
      "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=bitcoin",
      8000,
      { headers: demoKey ? { "x-cg-demo-api-key": demoKey } : undefined, cacheMs: 60_000 },
    );
    const btc = Array.isArray(coins) ? coins[0] : null;
    if (btc && Number.isFinite(btc.current_price) && btc.last_updated) {
      samples.push({
        asset: "BTC", price: btc.current_price, observedAt: btc.last_updated,
        source: "CoinGecko", sourceUrl: "https://www.coingecko.com/en/api",
      });
    }
    const gold = await metalDatum();
    if (gold.value !== null && gold.asOf && gold.quality === "live") {
      samples.push({
        asset: "GOLD", price: gold.value, observedAt: gold.asOf,
        source: "Gold-API.com", sourceUrl: "https://gold-api.com",
      });
    }
    const licensedUrl = Deno.env.get("GMIB_SHARP_PRICE_URL") ?? "";
    const licensedKey = Deno.env.get("GMIB_SHARP_PRICE_API_KEY") ?? "";
    if (licensedUrl.startsWith("https://") && licensedKey) {
      try {
        const res = await fetch(licensedUrl, {
          headers: { Authorization: `Bearer ${licensedKey}` },
          signal: AbortSignal.timeout(8000),
        });
        const payload = res.ok ? await res.json().catch(() => null) : null;
        const rows = Array.isArray(payload) ? payload : payload?.observations;
        for (const row of Array.isArray(rows) ? rows : []) {
          if (["BTC", "GOLD", "BRENT", "WTI"].includes(row?.asset) &&
            Number.isFinite(row?.price) && row.price > 0 && row?.observed_at) {
            samples.push({
              asset: row.asset, price: row.price, observedAt: row.observed_at,
              source: String(row.source ?? "Licensed intraday feed"),
              sourceUrl: typeof row.source_url === "string" ? row.source_url : undefined,
            });
          }
        }
      } catch (e) {
        await logWorker("warn", "licensed sharp-price feed unavailable: " + String((e as any)?.message ?? e));
      }
    }
    for (const sample of samples) {
      await db.from("alert_price_observations").upsert({
        asset: sample.asset, price: sample.price, source: sample.source,
        source_url: sample.sourceUrl ?? null, observed_at: sample.observedAt,
      }, { onConflict: "asset,source,observed_at", ignoreDuplicates: true });
    }
  }
  const since = new Date(now.getTime() - 100 * 60_000).toISOString();
  const { data } = await db.from("alert_price_observations")
    .select("asset,price,source,source_url,observed_at")
    .gte("observed_at", since)
    .order("observed_at", { ascending: true })
    .limit(500);
  return (data ?? []).map((row: any) => ({
    asset: row.asset, price: Number(row.price), observedAt: row.observed_at,
    source: row.source, sourceUrl: row.source_url ?? undefined,
  }));
}

async function processCalendarPins(
  chats: any[],
  events: EconomicEvent[],
  now: Date,
): Promise<void> {
  const { data: rows, error } = await db.from("calendar_pin_messages")
    .select("*")
    .in("status", ["pending", "pinned", "pin_failed", "unpin_failed"])
    .limit(200);
  if (error) {
    // Pre-migration safety: reports/alerts keep working until migration lands.
    await logWorker("warn", "calendar pin state unavailable: " + error.message);
    return;
  }
  const byChatEvent = new Map((rows ?? []).map((row: any) => [`${row.chat_id}:${row.event_key}`, row]));
  const chatById = new Map(chats.map((chat) => [chat.id, chat]));
  const unpinRow = async (row: any, chat: any, reason: string) => {
    if (!row.telegram_message_id) {
      await db.from("calendar_pin_messages").update({
        status: "unpinned", unpinned_at: now.toISOString(), last_error: reason,
        updated_at: now.toISOString(),
      }).eq("id", row.id);
      return;
    }
    const result = await telegramApi("unpinChatMessage", {
      chat_id: chat.chat_id, message_id: row.telegram_message_id,
    });
    await db.from("calendar_pin_messages").update({
      status: result?.ok ? "unpinned" : "unpin_failed",
      unpinned_at: result?.ok ? now.toISOString() : null,
      last_attempt_at: now.toISOString(),
      last_error: result?.ok ? reason : "Unpin failed: " + String(result?.description ?? "unknown").slice(0, 500),
      updated_at: now.toISOString(),
    }).eq("id", row.id);
  };

  for (const chat of chats) {
    const lang = chat.language === "en" ? "en" : "fa";
    const timeZone = chat.timezone || "Asia/Tehran";
    const settings = normalizeAlertSettings(chat.alert_settings, chat.breaking_news_enabled !== false);
    const enabledMarkets = normalizeEnabledMarkets(chat.enabled_markets);
    const optedIn = settings.pinRedCalendarEvents && settings.calendarEnabled &&
      enabledMarkets.includes("forex");
    const selection = optedIn
      ? selectCalendarPinEvent(events, enabledMarkets, commodityAssets(chat.asset_preferences), now)
      : null;

    // Opt-out / market off / event finished: remove any stale pin.
    for (const row of rows ?? []) {
      if (row.chat_id !== chat.id) continue;
      if (!selection || row.event_key !== calendarEventKey(selection.event)) {
        await unpinRow(row, chat, optedIn ? "event-finished-or-replaced" : "admin-opted-out");
        byChatEvent.delete(`${row.chat_id}:${row.event_key}`);
      }
    }
    if (!selection) continue;

    const event = selection.event;
    const eventKey = calendarEventKey(event);
    const existing = byChatEvent.get(`${chat.id}:${eventKey}`);
    const timeText = `${alertTimeText(event.startsAt, lang, timeZone)} (${lang === "fa" ? "به وقت" : ""} ${timezoneLabel(timeZone, lang)})`.replace("( ", "(");
    const text = formatCalendarPin({
      lang, event, others: selection.others, timeText, now,
      otherTimeText: (other) => alertTimeText(other.startsAt, lang, timeZone),
    });
    const keyboard = buildAlertButtons({
      kind: "calendar", lang, privateUrl: await privateDeepLink("calendar"),
      chatType: chat.type, botUsername: await getBotUsername(),
      supportAvailable: await isSupportAvailable(),
    });
    const unpinAfter = new Date(new Date(event.startsAt).getTime() + 30 * 60_000).toISOString();
    const payload = { event, others: selection.others };

    if (!existing?.telegram_message_id) {
      const messageId = keyboard.length
        ? await sendTelegramWithKeyboard(chat.chat_id, text, keyboard)
        : await sendTelegram(chat.chat_id, text);
      if (!messageId) {
        await logWorker("warn", `calendar pin message failed for chat ${chat.id}`);
        continue;
      }
      const pinned = await telegramApi("pinChatMessage", {
        chat_id: chat.chat_id, message_id: messageId, disable_notification: true,
      });
      const { error: upsertError } = await db.from("calendar_pin_messages").upsert({
        chat_id: chat.id, event_key: eventKey, telegram_message_id: messageId,
        event_payload: payload,
        status: pinned?.ok ? "pinned" : "pin_failed",
        pinned_at: pinned?.ok ? now.toISOString() : null,
        last_edited_at: now.toISOString(), last_attempt_at: now.toISOString(),
        unpin_after: unpinAfter,
        last_error: pinned?.ok ? null : "Pin failed: " + String(pinned?.description ?? "bot lacks pin permission").slice(0, 500),
        updated_at: now.toISOString(),
      }, { onConflict: "chat_id,event_key" });
      if (upsertError) await logWorker("warn", "calendar pin state save failed: " + upsertError.message);
      if (!pinned?.ok) await logWorker("warn", `calendar red-event pin failed for chat ${chat.id}; bot may lack pin permission`);
      continue;
    }

    // Retry a failed pin at most every 10 minutes; edit countdown on cadence.
    if (existing.status === "pin_failed") {
      const lastAttempt = existing.last_attempt_at ? new Date(existing.last_attempt_at).getTime() : 0;
      if (now.getTime() - lastAttempt >= 10 * 60_000) {
        const pinned = await telegramApi("pinChatMessage", {
          chat_id: chat.chat_id, message_id: existing.telegram_message_id,
          disable_notification: true,
        });
        await db.from("calendar_pin_messages").update({
          status: pinned?.ok ? "pinned" : "pin_failed",
          pinned_at: pinned?.ok ? now.toISOString() : existing.pinned_at,
          last_attempt_at: now.toISOString(),
          last_error: pinned?.ok ? null : "Pin failed: " + String(pinned?.description ?? "bot lacks pin permission").slice(0, 500),
          updated_at: now.toISOString(),
        }).eq("id", existing.id);
      }
    }
    if (calendarPinUpdateDue(event, existing.last_edited_at, now)) {
      const edited = await telegramApi("editMessageText", {
        chat_id: chat.chat_id, message_id: existing.telegram_message_id,
        text, parse_mode: "HTML", disable_web_page_preview: true,
        ...(keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {}),
      });
      const notModified = /message is not modified/i.test(String(edited?.description ?? ""));
      await db.from("calendar_pin_messages").update({
        event_payload: payload, unpin_after: unpinAfter,
        last_edited_at: edited?.ok || notModified ? now.toISOString() : existing.last_edited_at,
        last_error: edited?.ok || notModified ? null : "Edit failed: " + String(edited?.description ?? "unknown").slice(0, 500),
        updated_at: now.toISOString(),
      }).eq("id", existing.id);
    }
  }

  // Rows whose chat is no longer active/loaded still get unpinned when due.
  for (const row of rows ?? []) {
    if (chatById.has(row.chat_id)) continue;
    if (row.unpin_after && new Date(row.unpin_after).getTime() <= now.getTime()) {
      const { data: chat } = await db.from("chats").select("id, chat_id").eq("id", row.chat_id).maybeSingle();
      if (chat) await unpinRow(row, chat, "event-finished");
    }
  }
}

async function processAlerts(now = new Date()): Promise<void> {
  await unpinDueAlerts(now);
  const { data: chats, error: chatsError } = await db.from("chats")
    .select("*").eq("is_active", true).limit(200);
  if (chatsError) {
    await logWorker("warn", "alert chat query failed: " + chatsError.message);
    return;
  }
  const activeChats = (chats ?? []).filter((chat: any) =>
    normalizeEnabledMarkets(chat.enabled_markets).length > 0);
  if (!activeChats.length) return;

  const [{ data: sourceRows }, { data: selectionRows }, { data: historyRows }] = await Promise.all([
    db.from("news_sources").select("id, owner_id, active, kind, name").eq("kind", "rss"),
    db.from("chat_sources").select("chat_id, source_id, enabled"),
    db.from("news_deliveries").select("chat_id, alert_kind, dedupe_key, finished_at")
      .eq("status", "sent")
      .gte("finished_at", new Date(now.getTime() - 24 * 3600_000).toISOString())
      .limit(2000),
  ]);
  const sourceNames = new Map((sourceRows ?? []).map((s: any) => [s.id, s.name]));
  const sourceOwners = new Map((sourceRows ?? []).map((s: any) => [s.id, s.owner_id]));
  const historyByChat = new Map<string, DeliveryHistoryEntry[]>();
  for (const row of historyRows ?? []) {
    const list = historyByChat.get(row.chat_id) ?? [];
    list.push({ kind: row.alert_kind, sentAt: row.finished_at, dedupeKey: row.dedupe_key });
    historyByChat.set(row.chat_id, list);
  }

  // Breaking candidates: last 3 hours, re-scored here regardless of the
  // collector's stored flag, so old over-marked items cannot alert.
  const { data: newsRows } = await db.from("news_items")
    .select("id,title,url,summary,market,topic,language,importance,is_breaking,published_at,source_id")
    .not("published_at", "is", null)
    .gte("published_at", new Date(now.getTime() - 3 * 3600_000).toISOString())
    .order("published_at", { ascending: false })
    .limit(200);
  const candidates = (newsRows ?? [])
    .map((item: any) => ({
      item,
      assessment: assessBreakingNews({
        ...item, source_name: sourceNames.get(item.source_id),
      }, now),
    }))
    .filter(({ assessment }) => assessment.eligible)
    .sort((a, b) => b.assessment.score - a.assessment.score)
    .slice(0, 20);

  const calendarEvents = await loadCalendarEvents();
  await processCalendarPins(activeChats, calendarEvents, now);
  const observations = await sampleSharpPrices(now);
  const sharpMoves = (["BTC", "GOLD", "BRENT", "WTI"] as const)
    .map((asset) => evaluateSharpMove(observations, asset, now))
    .filter((move): move is NonNullable<typeof move> => move !== null);

  for (const chat of activeChats) {
    const lang = chat.language === "en" ? "en" : "fa";
    const timeZone = chat.timezone || "Asia/Tehran";
    const settings = normalizeAlertSettings(chat.alert_settings, chat.breaking_news_enabled !== false);
    const enabledMarkets = normalizeEnabledMarkets(chat.enabled_markets);
    const history = historyByChat.get(chat.id) ?? [];
    const localMinutes = alertLocalMinutes(now, timeZone);
    const allowedSourceIds = new Set(resolveAllowedSourceIds(
      sourceRows ?? [],
      (selectionRows ?? []).filter((row: any) => row.chat_id === chat.id),
    ));
    const decide = (kind: AlertKind, critical: boolean, cooldownScope?: string) =>
      decideAlertDelivery({ kind, settings, history, now, localMinutes, critical, cooldownScope });
    const recordSent = (kind: AlertKind, dedupeKey: string) =>
      history.push({ kind, sentAt: now.toISOString(), dedupeKey });
    const botUsername = await getBotUsername();
    const supportAvailable = await isSupportAvailable();

    // 1) Breaking news (source selection + market + language relevance).
    for (const { item, assessment } of candidates) {
      if (!allowedSourceIds.has(item.source_id)) continue;
      if (!newsRelevantToChat(item, enabledMarkets, chat.asset_preferences)) continue;
      if (lang === "en" && item.language === "fa") continue;
      const dedupeKey = `breaking:${item.id}`;
      const decision = decide("breaking_news", assessment.critical);
      if (!decision.allowed) {
        await claimAlertDelivery({
          chatDbId: chat.id, kind: "breaking_news", dedupeKey, market: item.market,
          newsItemId: item.id, skippedReason: decision.reason,
          payload: { title: item.title, score: assessment.score, reasons: assessment.reasons },
        });
        continue;
      }
      const whyUrl = sourceOwners.get(item.source_id) == null
        ? await privateDeepLink(`why_${item.id}`)
        : null;
      const sent = await deliverAlert({
        chat, kind: "breaking_news", dedupeKey, market: item.market,
        keyboard: buildAlertButtons({
          kind: "breaking", lang, privateUrl: whyUrl,
          chatType: chat.type, botUsername, supportAvailable,
        }),
        critical: assessment.critical, pinImportant: settings.pinImportant,
        newsItemId: item.id,
        payload: { title: item.title, score: assessment.score, reasons: assessment.reasons },
        text: formatBreakingAlert({
          lang, market: item.market, title: item.title, summary: item.summary,
          sourceName: sourceNames.get(item.source_id), url: item.url,
          timeText: alertTimeText(item.published_at, lang, timeZone),
          critical: assessment.critical,
        }),
      });
      if (sent) recordSent("breaking_news", dedupeKey);
    }

    // 2) Economic calendar warnings/results (inactive without provider).
    for (const event of calendarEvents) {
      const phase = calendarAlertPhase(event, now);
      if (!phase) continue;
      if (!calendarRelevantToChat(event, enabledMarkets, commodityAssets(chat.asset_preferences))) continue;
      const kind: AlertKind = phase === "warning30" ? "calendar_warning_30"
        : phase === "warning15" ? "calendar_warning_15" : "calendar_result";
      const dedupeKey = `${calendarEventKey(event)}:${phase}`;
      const critical = isVeryImportantEvent(event);
      const decision = decide(kind, critical);
      if (!decision.allowed) {
        await claimAlertDelivery({
          chatDbId: chat.id, kind, dedupeKey, market: calendarEventMarket(event),
          skippedReason: decision.reason,
          payload: { title: event.title, currency: event.currency, starts_at: event.startsAt },
        });
        continue;
      }
      const sent = await deliverAlert({
        chat, kind, dedupeKey, market: calendarEventMarket(event),
        keyboard: buildAlertButtons({
          kind: "calendar", lang,
          privateUrl: await privateDeepLink("calendar"),
          chatType: chat.type, botUsername, supportAvailable,
        }),
        critical, pinImportant: settings.pinImportant,
        payload: {
          title: event.title, currency: event.currency, starts_at: event.startsAt,
          forecast: event.provider === "official" ? null : event.forecast ?? null,
          previous: event.previous ?? null,
          actual: event.actual ?? null, source: event.sourceName,
          source_id: event.sourceId ?? null, reference_period: event.referencePeriod ?? null,
          result_status: event.resultStatus ?? null,
        },
        text: formatCalendarAlert({
          lang, kind: phase, title: event.title, titleFa: event.titleFa,
          currency: event.currency,
          timeText: `${alertTimeText(event.startsAt, lang, timeZone)} (${lang === "fa" ? "به وقت" : ""} ${timezoneLabel(timeZone, lang)})`.replace("( ", "("),
          forecast: event.forecast, previous: event.previous, actual: event.actual,
          sourceName: event.sourceName, url: event.url,
          market: calendarEventMarket(event),
          official: event.provider === "official",
          impact: event.impact === "high" ? (lang === "fa" ? "🔴 اثر بالا" : "🔴 High impact")
            : event.impact === "medium" ? (lang === "fa" ? "🟠 اثر متوسط" : "🟠 Medium impact") : event.impact,
          resultNote: event.resultStatus === "delayed-official-api"
            ? (lang === "fa" ? "رقم رسمی ادارهٔ آمار کار آمریکا (BLS) در API معمولاً با حدود یک روز تأخیر می‌آید." : "Official BLS API result is delayed.")
            : undefined,
        }),
      });
      if (sent) recordSent(kind, dedupeKey);
    }

    // 3) Sharp moves from timestamped observations only.
    for (const move of sharpMoves) {
      if (!sharpMoveRelevant(move.asset, enabledMarkets, chat.asset_preferences)) continue;
      const hourBucket = move.current.observedAt.slice(0, 13);
      const dedupeKey = `sharp:${move.asset}:${hourBucket}`;
      const decision = decide("sharp_move", move.critical, move.asset);
      if (!decision.allowed) {
        await claimAlertDelivery({
          chatDbId: chat.id, kind: "sharp_move", dedupeKey,
          market: move.asset === "BTC" ? "crypto" : "commodities",
          skippedReason: decision.reason,
          payload: { asset: move.asset, change_pct: move.changePct },
        });
        continue;
      }
      const priceSymbol = move.asset === "GOLD" ? "XAUUSD" : move.asset;
      const newsMarket = move.asset === "BTC" ? "crypto"
        : move.asset === "GOLD" ? "gold" : "oil";
      const sent = await deliverAlert({
        chat, kind: "sharp_move", dedupeKey,
        keyboard: buildAlertButtons({
          kind: "sharp", lang,
          privateUrl: await privateDeepLink(`price_${priceSymbol}`),
          relatedNewsUrl: await privateDeepLink(`news_${newsMarket}`),
          chatType: chat.type, botUsername, supportAvailable,
        }),
        market: move.asset === "BTC" ? "crypto" : "commodities",
        critical: move.critical, pinImportant: settings.pinImportant,
        payload: {
          asset: move.asset, change_pct: move.changePct,
          current_price: move.current.price, baseline_price: move.baseline.price,
          current_at: move.current.observedAt, baseline_at: move.baseline.observedAt,
          source: move.current.source,
        },
        text: formatSharpMoveAlert({
          lang, move,
          timeText: alertTimeText(move.current.observedAt, lang, timeZone),
          baselineTimeText: alertTimeText(move.baseline.observedAt, lang, timeZone),
        }),
      });
      if (sent) recordSent("sharp_move", dedupeKey);
    }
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
type ProcessChatResult = { sentCount: number; failedCount: number; skippedCount: number; messageIds: number[]; errors: string[]; };

async function logWorker(level: "info" | "warn" | "error", message: string) {
  const clean = message.slice(0, 4000);
  if (level !== "info") {
    const { data: claim, error: claimError } = await db.rpc("claim_operational_log", {
      p_fingerprint: operationalFingerprint("worker-tick", level, clean),
      p_scope: "worker-tick",
      p_level: level,
      p_message: clean,
      p_cooldown_seconds: operationalCooldownSeconds(level),
    });
    const row = Array.isArray(claim) ? claim[0] : claim;
    if (!claimError && row && row.should_log === false) return;
    if (claimError) console.error("operational log claim failed", claimError.message);
    const occurrence = Number(row?.occurrence_count ?? 1);
    const visible = occurrence > 1 ? `${clean} (occurrence ${occurrence})` : clean;
    const { error } = await db.from("system_logs").insert({
      scope: "worker-tick", level, message: visible.slice(0, 4000),
      meta: { occurrence_count: row?.occurrence_count ?? null },
    });
    if (error) console.error("worker log insert failed", error.message);
    // Optional private ops alert. Unset by default: no message is sent
    // until Behzad explicitly configures his private Telegram chat id.
    // Fail closed: only alert when the dedupe claim succeeded.
    const opsChatId = Number(Deno.env.get("GMIB_OPS_ALERT_TELEGRAM_CHAT_ID") ?? "");
    if (!claimError && row?.should_log === true && level === "error" &&
        Number.isSafeInteger(opsChatId) && opsChatId > 0) {
      await sendTelegram(opsChatId, `⚠️ GMIB worker error\n${clean.slice(0, 1000)}`)
        .catch(() => null);
    }
    return;
  }
  const { error } = await db.from("system_logs").insert({ scope: "worker-tick", level, message: clean });
  if (error) console.error("worker log insert failed", error.message);
}

function applyMarketHoliday(
  data: ReportData,
  market: Market | PrivateMarket,
  timezone: string,
  now = new Date(),
): void {
  const holiday = marketHolidayStatus(market, now, timezone);
  data.generatedAt = now.toISOString();
  data.marketHoliday = holiday;
  if (!holiday.closed) return;
  if (data.dataQuality === "live") data.dataQuality = "delayed";
  for (const point of data.dataPoints ?? []) {
    if (point.quality === "live") point.quality = "delayed";
  }
  for (const metric of data.metrics) {
    if (metric.quality === "live") metric.quality = "delayed";
  }
}

async function processChat(
  chatId: string, telegramChatId: number, lang: "fa" | "en", types: Market[],
  triggerKind: "scheduled" | "manual" = "scheduled",
): Promise<ProcessChatResult> {
  types = [...new Set(types)]; // never send the same market twice in one run
  const result: ProcessChatResult = { sentCount: 0, failedCount: 0, skippedCount: 0, messageIds: [], errors: [] };
  const { data: chatPrefs, error: prefsError } = await db.from("chats")
    .select("type, breaking_news_enabled, timezone, asset_preferences").eq("id", chatId).maybeSingle();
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
      applyMarketHoliday(data, type, data.timeZone);
      await enrichReportNewsWithAi({
        data, market: type, lang,
        scope: { kind: "chat", chatDbId: chatId },
      }).catch((error) => logWorker("warn", "AI report enrichment skipped: " + String(error?.message ?? error)));
      if (type === "forex" || type === "economy") {
        const events = await loadEconomicEvents(type === "forex" ? "forex" : undefined);
        if (events.length) data.economicEvents = events;
      }
      if (!hasUsableReportData(data)) {
        // No real number/event (e.g. stocks/economy placeholders): sending
        // an empty shell only annoys the chat. Skip quietly when scheduled;
        // tell the dashboard why when it was a manual test.
        result.skippedCount++;
        if (triggerKind === "manual") {
          result.errors.push(type + ": no_data");
        } else {
          await logWorker("info", "report " + type + " skipped for chat " + chatId + ": no usable data");
        }
        continue;
      }
      const message = formatReport(type, data, lang);
      const buttons = buildReportButtons({
        lang,
        botUsername: await getBotUsername() || undefined,
        chatType: chatPrefs?.type,
        supportAvailable: await isSupportAvailable(),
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
      const zone = escapeTelegramHtml(timezoneLabel(chat.timezone ?? "Asia/Tehran", lang));
      const text = lang === "en"
        ? `<b>🧭 GMIB setup</b>\n\nNo market was chosen for <b>${isolateAuto(escapeTelegramHtml(chat.title))}</b>, so based on its name I enabled <b>${names}</b> with reports at <b>08:00 and 20:00</b> (${zone}). Keep these markets, change them, or set up later.`
        : `<b>🧭 راه‌اندازی GMIB</b>\n\nبرای <b>${isolateAuto(escapeTelegramHtml(chat.title))}</b> بازاری انتخاب نشده بود؛ بر اساس نام گروه، <b>${names}</b> را با گزارش ساعت <b>۰۸:۰۰ و ۲۰:۰۰</b> (${zone}) فعال کردم. با همین بازارها ادامه بده، تغییرشان بده یا بعداً تنظیم کن.`;
      const messageId = await sendTelegramWithKeyboard(chat.chat_id, text, [
        [
          { text: lang === "en" ? "🚀 Start with these" : "🚀 شروع با همین بازارها", callback_data: buildOnboardingCallback("confirm", chat.chat_id) },
          { text: lang === "en" ? "✏️ Change markets" : "✏️ تغییر بازارها", callback_data: buildOnboardingCallback("change", chat.chat_id) },
          { text: lang === "en" ? "⏸️ Set up later" : "⏸️ بعداً تنظیم می‌کنم", callback_data: buildOnboardingCallback("disable", chat.chat_id) },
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

function nowForAlerts(): Date { return new Date(); }


/**
 * Slice 7 private-chat preview. Internal-secret only (enforced by caller):
 * returns structured price/news data or a formatted market overview to
 * telegram-webhook. It never sends Telegram messages, records reports, or
 * touches schedules/deliveries. Ordinary users only see active global
 * default sources; personal/dashboard sources are never exposed here.
 */
async function privatePreview(body: any): Promise<Response> {
  const request = body?.private_preview;
  if (!request || typeof request !== "object") {
    return jsonResponse({ error: "invalid_private_preview" }, 400);
  }
  const view = request.view as PrivateView;
  const market = request.market as PrivateMarket;
  const lang = request.language === "en" ? "en" : request.language === "fa" ? "fa" : null;
  const timezone = typeof request.timezone === "string" && isValidTimeZone(request.timezone)
    ? request.timezone
    : null;
  if (!["price", "news", "market"].includes(view) || !isPrivateMarket(market) || !lang || !timezone) {
    return jsonResponse({ error: "invalid_private_preview" }, 400);
  }
  if (view === "price" && market === "economy") {
    return jsonResponse({ error: "price_not_available_for_economy" }, 400);
  }
  const asset = typeof request.asset === "string" && request.asset
    ? parsePrivateAsset(request.asset)
    : null;
  if (request.asset && (!asset || asset.market !== market)) {
    return jsonResponse({ error: "invalid_private_asset" }, 400);
  }

  const { data: sourceRows, error: sourcesError } = await db
    .from("news_sources")
    .select("id")
    .eq("kind", "rss")
    .eq("active", true)
    .is("owner_id", null);
  if (sourcesError) throw sourcesError;
  const defaultSourceIds = (sourceRows ?? []).map((row: any) => row.id);
  const reportMarket = reportMarketForPrivate(market);

  if (view === "news") {
    let news = await getNews(reportMarket, 30, true, defaultSourceIds, 12);
    if (market === "gold") {
      news = news.filter((item: any) => /gold|bullion|xau/i.test(`${item.title} ${item.summary ?? ""}`));
    } else if (market === "oil") {
      news = news.filter((item: any) => /oil|brent|wti|crude|opec/i.test(`${item.title} ${item.summary ?? ""}`));
    }
    const previewData: ReportData = {
      metrics: [], news, summary: "", dataQuality: "delayed",
      lastUpdated: new Date().toISOString(),
    };
    await enrichReportNewsWithAi({
      data: previewData, market: reportMarket, lang,
      scope: { kind: "shared" },
    }).catch(() => undefined);
    return jsonResponse({ ok: true, view, market, news });
  }

  const assetPreferences = asset
    ? market === "crypto"
      ? { crypto: [asset.symbol] }
      : market === "forex"
        ? { forex: [asset.symbol] }
        : { commodities: [market] }
    : market === "gold" || market === "oil"
      ? { commodities: [market] }
      : {};
  // Price-only requests pass no source IDs so reporters skip news queries.
  const data = await REPORTERS[reportMarket](
    lang,
    true,
    view === "price" ? [] : defaultSourceIds,
    assetPreferences,
  );
  data.timeZone = timezone;
  applyMarketHoliday(data, market, timezone);

  if (view === "price") {
    const points = asset
      ? (data.dataPoints ?? []).filter((point) => point.symbol === asset.symbol)
      : data.dataPoints ?? [];
    return jsonResponse({
      ok: true,
      view,
      market,
      asset: asset?.symbol ?? null,
      data_points: points,
      data_quality: data.dataQuality,
      last_updated: data.lastUpdated,
      attributions: data.attributions ?? [],
      market_holiday: data.marketHoliday,
    });
  }

  if (reportMarket === "forex" || reportMarket === "economy") {
    const events = await loadEconomicEvents(reportMarket === "forex" ? "forex" : undefined);
    if (events.length) data.economicEvents = events;
  }
  return jsonResponse({
    ok: true,
    view,
    market,
    text: formatReport(reportMarket, data, lang),
    data_quality: data.dataQuality,
    last_updated: data.lastUpdated,
    market_holiday: data.marketHoliday,
  });
}


/**
 * Main-admin Stars refund. The browser never sees the bot token or charge id:
 * it sends only the ledger payment id with its Supabase bearer token. The
 * ledger claim is atomic, so concurrent dashboard clicks cannot both call
 * refundStarPayment. Internal-secret callers cannot refund; a real main-admin
 * dashboard session is required.
 */
async function handleDonationRefund(
  body: any,
  bearer: BearerUser | null,
): Promise<Response> {
  if (!bearer?.isMainAdmin) return jsonResponse({ error: "forbidden" }, 403);
  const paymentId = body?.donation_refund?.payment_id;
  if (!isDonationPaymentId(paymentId)) {
    return jsonResponse({ error: "invalid_payment_id" }, 400);
  }

  const { data: claim, error: claimError } = await db.rpc("claim_donation_refund", {
    p_payment_id: paymentId,
    p_admin_user_id: bearer.userId,
  });
  if (claimError) {
    await logWorker("error", "donation refund claim failed: " + claimError.message);
    return jsonResponse({ error: "refund_unavailable", message: "Refund is temporarily unavailable." }, 503);
  }
  if (claim?.outcome === "already_refunded") {
    return jsonResponse({ ok: true, already_refunded: true, payment_id: paymentId });
  }
  if (claim?.outcome === "processing") {
    return jsonResponse({
      error: "refund_processing",
      message: "This refund is already being processed. Wait a few minutes before retrying.",
    }, 409);
  }
  if (claim?.outcome !== "claimed") {
    return jsonResponse({
      error: "not_refundable",
      message: "This payment is not refundable.",
      status: claim?.status ?? claim?.outcome ?? null,
    }, 409);
  }

  const result = await telegramApi("refundStarPayment", {
    user_id: claim.telegram_user_id,
    telegram_payment_charge_id: claim.telegram_payment_charge_id,
  });

  if (result?.ok || isAlreadyRefundedTelegramError(result?.description)) {
    const { data: completed, error: completeError } = await db.rpc("complete_donation_refund", {
      p_payment_id: paymentId,
      p_admin_user_id: bearer.userId,
    });
    if (completeError || !["refunded", "already_refunded"].includes(completed?.outcome)) {
      // Telegram refunded but local completion failed. Leave the claim in
      // refund_processing; a later retry reconciles Telegram's
      // already-refunded response instead of refunding twice.
      await logWorker("error", "donation refund completed in Telegram but ledger completion failed for payment " + paymentId);
      return jsonResponse({
        error: "refund_reconciliation_needed",
        message: "Telegram accepted the refund, but the ledger needs reconciliation. Do not refund again immediately.",
      }, 502);
    }

    const lang = claim.language === "en" ? "en" : "fa";
    await telegramApi("sendMessage", {
      chat_id: claim.telegram_user_id,
      text: donationRefundDoneText(Number(claim.amount_stars), lang),
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: {
        inline_keyboard: [[
          { text: lang === "fa" ? "🧾 پشتیبانی پرداخت" : "🧾 Payment support", callback_data: "dn:paysupport" },
          { text: lang === "fa" ? "🏠 منوی اصلی" : "🏠 Main menu", callback_data: "pv:menu" },
        ]],
      },
    });
    return jsonResponse({ ok: true, refunded: true, payment_id: paymentId });
  }

  const description = String(result?.description ?? "refundStarPayment failed").slice(0, 1000);
  const { error: failError } = await db.rpc("fail_donation_refund", {
    p_payment_id: paymentId,
    p_error: description,
  });
  if (failError) {
    await logWorker("error", "donation refund failed and ledger release failed for payment " + paymentId + ": " + failError.message);
  }
  await logWorker("warn", "donation refund failed for payment " + paymentId + ": " + description);
  return jsonResponse({
    error: "refund_failed",
    message: "Telegram could not complete this refund. The request remains in the refund queue.",
  }, 502);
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
    const isDonationRefund = body?.donation_refund !== undefined;
    let bearer: BearerUser | null = null;
    if (!internalAuthorized || isDonationRefund) {
      bearer = await getBearerUser(req);
      if (!bearer) return jsonResponse({ error: "unauthorized" }, 401);
      if (!manualChatDbId && !isDonationRefund) {
        return jsonResponse({ error: "forbidden" }, 403);
      }
    }

    if (isDonationRefund) {
      return await handleDonationRefund(body, bearer);
    }

    if (body?.private_preview !== undefined) {
      if (!internalAuthorized) return jsonResponse({ error: "forbidden" }, 403);
      return await privatePreview(body);
    }

    if (body?.ai_request !== undefined) {
      if (!internalAuthorized) return jsonResponse({ error: "forbidden" }, 403);
      return await handleAiRequest(body);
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
        skipped: result.skippedCount,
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
      // Slice 6 alerts run inside the same tick lease (dedupe ledger +
      // caps/cooldown/quiet-hours inside processAlerts). A failure here
      // must never block scheduled reports.
      try {
        await processAlerts(nowForAlerts());
      } catch (e) {
        await logWorker("error", "alert processing failed: " + String((e as any)?.message ?? e));
      }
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
