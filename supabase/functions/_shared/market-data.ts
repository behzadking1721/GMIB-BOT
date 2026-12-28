import { breakingRankAdjustment } from "./alerts.ts";

// Pure market-data helpers shared by worker-tick and tests.
// No network, Deno, or Supabase dependencies live in this module.

export type DataQuality = "live" | "delayed" | "unavailable";

export interface MarketDatum {
  symbol: string;
  label: { fa: string; en: string };
  value: number | null;
  changePct: number | null;
  unit?: string;
  decimals?: number;
  source: string;
  sourceUrl?: string;
  asOf: string | null;
  quality: DataQuality;
  note?: { fa: string; en: string };
  dateOnly?: boolean;
}

export const DEFAULT_CRYPTO_ASSETS = ["BTC", "ETH", "SOL", "XRP", "BNB"] as const;
export const SUPPORTED_CRYPTO_ASSETS = [
  "BTC", "ETH", "SOL", "XRP", "BNB", "DOGE", "ADA", "LINK", "AVAX", "DOT",
] as const;
export const DEFAULT_FOREX_ASSETS = ["EURUSD", "GBPUSD", "USDJPY", "DXY"] as const;
export const SUPPORTED_FOREX_ASSETS = [
  "EURUSD", "GBPUSD", "USDJPY", "DXY", "USDCHF", "AUDUSD", "USDCAD", "NZDUSD",
] as const;

function preferenceList(raw: unknown, key: string): string[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const value = (raw as Record<string, unknown>)[key];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").map((item) => item.toUpperCase())
    : [];
}

export function normalizeAssetPreferences(
  raw: unknown,
  key: "crypto" | "forex",
): string[] {
  const supported = key === "crypto" ? SUPPORTED_CRYPTO_ASSETS : SUPPORTED_FOREX_ASSETS;
  const defaults = key === "crypto" ? DEFAULT_CRYPTO_ASSETS : DEFAULT_FOREX_ASSETS;
  const chosen = preferenceList(raw, key).filter((item) =>
    (supported as readonly string[]).includes(item)
  );
  const unique = Array.from(new Set(chosen)).slice(0, 8);
  return unique.length ? unique : [...defaults];
}

export function classifyFreshness(
  asOf: string | null | undefined,
  now = new Date(),
  liveWindowMs = 5 * 60_000,
  delayedWindowMs = 36 * 60 * 60_000,
): DataQuality {
  if (!asOf) return "unavailable";
  const parsed = new Date(asOf).getTime();
  if (!Number.isFinite(parsed)) return "unavailable";
  const age = now.getTime() - parsed;
  if (age < -5 * 60_000) return "unavailable";
  if (age <= liveWindowMs) return "live";
  if (age <= delayedWindowMs) return "delayed";
  return "unavailable";
}

export function percentChange(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export function formatNumber(value: number | null, decimals = 2): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatCompactUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return "$" + new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);
}

/**
 * ICE DXY formula applied to ECB reference rates. This is deliberately
 * labelled as calculated from ECB rates, not as the official ICE index.
 * ECB rates are quoted as foreign currency per EUR.
 */
export function calculateDxyFromEcbRates(rates: Record<string, number>): number | null {
  const required = ["USD", "JPY", "GBP", "CAD", "SEK", "CHF"];
  if (required.some((code) => !Number.isFinite(rates[code]) || rates[code] <= 0)) return null;
  const eurUsd = rates.USD;
  const usdJpy = rates.JPY / rates.USD;
  const gbpUsd = rates.USD / rates.GBP;
  const usdCad = rates.CAD / rates.USD;
  const usdSek = rates.SEK / rates.USD;
  const usdChf = rates.CHF / rates.USD;
  return 50.14348112 *
    Math.pow(eurUsd, -0.576) *
    Math.pow(usdJpy, 0.136) *
    Math.pow(gbpUsd, -0.119) *
    Math.pow(usdCad, 0.091) *
    Math.pow(usdSek, 0.042) *
    Math.pow(usdChf, 0.036);
}

export interface FrankfurterSeries {
  dates: string[];
  ratesByDate: Record<string, Record<string, number>>;
}

export function parseFrankfurterSeries(payload: unknown): FrankfurterSeries {
  const root = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  const rawRates = root.rates && typeof root.rates === "object"
    ? root.rates as Record<string, unknown>
    : {};
  const ratesByDate: Record<string, Record<string, number>> = {};
  for (const [date, value] of Object.entries(rawRates)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !value || typeof value !== "object") continue;
    const rates: Record<string, number> = {};
    for (const [code, rate] of Object.entries(value as Record<string, unknown>)) {
      if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) rates[code] = rate;
    }
    if (Object.keys(rates).length) ratesByDate[date] = rates;
  }
  // Frankfurter "latest" shape: { date, rates: { USD: ... } }
  if (typeof root.date === "string" && Object.keys(ratesByDate).length === 0) {
    const rates: Record<string, number> = {};
    for (const [code, rate] of Object.entries(rawRates)) {
      if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) rates[code] = rate;
    }
    if (Object.keys(rates).length) ratesByDate[root.date] = rates;
  }
  return { dates: Object.keys(ratesByDate).sort(), ratesByDate };
}

export function forexPairValue(asset: string, ecbRates: Record<string, number>): number | null {
  const usd = ecbRates.USD;
  if (!Number.isFinite(usd) || usd <= 0) return null;
  switch (asset) {
    case "EURUSD": return usd;
    case "GBPUSD": return ecbRates.GBP ? usd / ecbRates.GBP : null;
    case "USDJPY": return ecbRates.JPY ? ecbRates.JPY / usd : null;
    case "USDCHF": return ecbRates.CHF ? ecbRates.CHF / usd : null;
    case "AUDUSD": return ecbRates.AUD ? usd / ecbRates.AUD : null;
    case "USDCAD": return ecbRates.CAD ? ecbRates.CAD / usd : null;
    case "NZDUSD": return ecbRates.NZD ? usd / ecbRates.NZD : null;
    case "DXY": return calculateDxyFromEcbRates(ecbRates);
    default: return null;
  }
}

export interface OilObservation { date: string; value: number; }

export function parseOilCsv(csv: string): OilObservation[] {
  const rows: OilObservation[] = [];
  for (const line of csv.split(/\r?\n/).slice(1)) {
    const [date, rawValue] = line.split(",").map((part) => part?.trim());
    const value = Number(rawValue);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date ?? "") && Number.isFinite(value) && value > 0) {
      rows.push({ date, value });
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

export function parseEiaOilPayload(payload: unknown, seriesId: string): OilObservation[] {
  const root = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  const response = root.response && typeof root.response === "object"
    ? root.response as Record<string, unknown>
    : {};
  const data = Array.isArray(response.data) ? response.data : [];
  const rows: OilObservation[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (row.series !== seriesId && row["series-id"] !== seriesId) continue;
    const date = typeof row.period === "string" ? row.period : "";
    const value = Number(row.value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(value) && value > 0) {
      rows.push({ date, value });
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

// ---- News ranking, near-duplicate removal, and deterministic cleanup ----

export interface RankableNews {
  title: string;
  url: string;
  summary?: string | null;
  source_name?: string;
  published_at?: string;
  importance?: number;
  is_breaking?: boolean;
  market?: string;
}

const SOURCE_QUALITY: Array<[RegExp, number]> = [
  [/reuters|bloomberg|associated press|\bap news\b/i, 5],
  [/cnbc|financial times|wall street journal|bbc|al jazeera/i, 4],
  [/coindesk|the block|cointelegraph|decrypt|investing/i, 3],
];

export function sourceQualityScore(sourceName: string | undefined, url: string): number {
  const haystack = `${sourceName ?? ""} ${url}`;
  return SOURCE_QUALITY.find(([pattern]) => pattern.test(haystack))?.[1] ?? 1;
}

function normalizedTokens(title: string): Set<string> {
  const stop = new Set(["the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "as", "at", "by", "with", "asia", "fx", "briefly", "another", "more", "says", "said", "flags", "signals", "policy"]);
  const synonyms: Record<string, string> = {
    attacks: "attack", strikes: "attack", strike: "attack", japanese: "yen", japan: "yen",
    months: "month", lows: "low", hits: "hit", falls: "fall", drops: "fall",
  };
  return new Set(
    title.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, " ").split(/\s+/)
      .map((token) => synonyms[token] ?? token)
      .filter((token) => token.length > 2 && !stop.has(token)),
  );
}

export function headlineSimilarity(a: string, b: string): number {
  const left = normalizedTokens(a);
  const right = normalizedTokens(b);
  if (!left.size || !right.size) return 0;
  const intersection = Array.from(left).filter((token) => right.has(token)).length;
  return intersection / Math.max(left.size, right.size);
}

export function rankAndDedupeNews<T extends RankableNews>(
  news: T[],
  now = new Date(),
  limit = 5,
): T[] {
  const scored = news
    .filter((item) => item.title?.trim())
    .map((item) => {
      const published = item.published_at ? new Date(item.published_at).getTime() : NaN;
      const ageHours = Number.isFinite(published)
        ? Math.max(0, (now.getTime() - published) / 3_600_000)
        : 72;
      const recency = Math.max(0, 24 - Math.min(ageHours, 24)) / 4;
      const importance = Math.min(5, Math.max(0, item.importance ?? 3)) * 3;
      const breaking = item.is_breaking ? 4 : 0;
      const adjustment = breakingRankAdjustment({
        title: item.title, summary: item.summary, market: item.market ?? "economy",
        importance: item.importance, is_breaking: item.is_breaking,
        published_at: item.published_at, source_name: item.source_name, url: item.url,
      }, now);
      const score = importance + breaking + recency + sourceQualityScore(item.source_name, item.url) + adjustment;
      return { item, score, published: Number.isFinite(published) ? published : 0 };
    })
    .sort((a, b) => b.score - a.score || b.published - a.published);

  const selected: T[] = [];
  const seenUrls = new Set<string>();
  for (const { item } of scored) {
    const urlKey = item.url.trim().toLowerCase().replace(/\/$/, "");
    if (urlKey && seenUrls.has(urlKey)) continue;
    if (selected.some((chosen) => {
      const left = normalizedTokens(chosen.title);
      const right = normalizedTokens(item.title);
      const shared = Array.from(left).filter((token) => right.has(token)).length;
      // Semantic story match: same actor/place/action can be worded very
      // differently ("another attack possible" vs "attacks successful").
      return headlineSimilarity(chosen.title, item.title) >= 0.55 ||
        (shared >= 3 && shared / Math.max(1, Math.min(left.size, right.size)) >= 0.5);
    })) continue;
    selected.push(item);
    if (urlKey) seenUrls.add(urlKey);
    if (selected.length >= limit) break;
  }
  return selected;
}

export function cleanHeadline(title: string, _lang: "fa" | "en", maxLength = 150): string {
  // No machine translation and no mixed-language glossary rewriting.
  // Persian reports add a short Persian topic label in the formatter and
  // keep the linked original headline authoritative.
  const cleaned = title
    .replace(/\s+/g, " ")
    .replace(/\s+[-|–—]\s+(Reuters|Bloomberg|CNBC|CoinDesk|Cointelegraph|Decrypt|Al Jazeera|ForexLive|investingLive|Investing\.com|The Block|CryptoSlate|CoinMarketCap|CoinGecko|FXStreet|DailyFX)\s*$/i, "")
    .trim();
  if (cleaned.length <= maxLength) return cleaned;
  const cut = cleaned.slice(0, maxLength - 1);
  return cut.slice(0, Math.max(40, cut.lastIndexOf(" "))).trim() + "…";
}

export function headlineTopicFa(title: string): string {
  const t = title.toLowerCase();
  // Word boundaries/order matter: Goldman Sachs is not gold, a gold ETF is
  // not crypto, and Dollar General is not forex.
  if (/\b(gold|bullion|xau)\b/.test(t) && !/\bgoldman\b/.test(t)) return "طلا";
  if (/\b(oil|brent|wti|crude|opec)\b/.test(t)) return "نفت";
  if (/\b(bitcoin|ethereum|crypto|solana|xrp|btc|eth|stablecoin)\b/.test(t)) return "کریپتو";
  if (/\b(federal reserve|fed|interest rate|inflation|cpi|ppi|jobs|payroll|gdp|unemployment)\b/.test(t)) return "اقتصاد آمریکا";
  if (/\b(euro|pound|yen|forex|currency|eur\/usd|gbp\/usd|usd\/jpy)\b/.test(t) ||
      (/\bdollar\b/.test(t) && !/\bdollar (general|tree)\b/.test(t))) return "فارکس";
  if (/\betf\b/.test(t)) return "بازار";
  return "بازار";
}

export function extractiveSummary(summary: string | null | undefined, maxLength = 180): string {
  if (!summary) return "";
  const cleaned = summary.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  const firstSentence = cleaned.match(/^.*?[.!?。](?:\s|$)/)?.[0]?.trim() ?? cleaned;
  const chosen = firstSentence.length >= 45 ? firstSentence : cleaned;
  if (chosen.length <= maxLength) return chosen;
  const cut = chosen.slice(0, maxLength - 1);
  return cut.slice(0, Math.max(60, cut.lastIndexOf(" "))).trim() + "…";
}
