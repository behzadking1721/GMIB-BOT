import {
  cleanHeadline, formatNumber, headlineTopicFa, rankAndDedupeNews,
  type DataQuality, type MarketDatum,
} from "../_shared/market-data.ts";
import {
  marketHolidayBanner, marketHolidayStatus, type MarketHolidayStatus,
} from "../_shared/market-holiday.ts";
import { timezoneLabel } from "../_shared/onboarding.ts";
import {
  buildShareSupportButtons, isolateAuto, isolateLtr,
  normalizeTelegramMessage,
} from "../_shared/telegram-text.ts";

export type Market = "crypto" | "forex" | "stocks" | "iranian" | "economy" | "commodities";

export interface NewsItem {
  id?: string;
  title: string;
  url: string;
  summary?: string | null;
  source_name?: string;
  published_at?: string;
  importance?: number;
  is_breaking?: boolean;
  ai_headline?: string;
  ai_summary?: string;
  ai_origin?: "ai" | "cache" | "fallback";
}
export interface Metric {
  label: string;
  labelFa?: string;
  value: string;
  change?: string;
  quality?: DataQuality;
  source?: string;
  asOf?: string | null;
}
export interface EconomicEventItem {
  title: string;
  titleFa?: string;
  currency: string;
  impact: "high" | "medium" | "low" | "holiday" | "unknown";
  startsAt: string;
  forecast?: string;
  previous?: string;
  actual?: string;
  url?: string;
  sourceName: string;
  provider?: string;
}
export interface ReportData {
  metrics: Metric[];
  /** Structured v2 data. When present, this is the primary price table. */
  dataPoints?: MarketDatum[];
  /** Factual one-line context, e.g. crypto breadth. Never a prediction. */
  mood?: { fa: string; en: string };
  news: NewsItem[];
  summary: string;
  dataQuality: DataQuality;
  lastUpdated: string;
  timeZone?: string;
  economicEvents?: EconomicEventItem[];
  /** Attribution lines required or appropriate for the providers used. */
  attributions?: string[];
  /** Explicit holiday status; false is used by dashboard fixtures. */
  marketHoliday?: boolean | MarketHolidayStatus;
  /** Generation time for holiday logic when lastUpdated is a data timestamp. */
  generatedAt?: string;
}

export const MARKET_IDENTITY: Record<Market, { square: string; icon: string; hex: string }> = {
  crypto: { square: "🟧", icon: "₿", hex: "#fb923c" },
  forex: { square: "🟦", icon: "💱", hex: "#38bdf8" },
  stocks: { square: "🟩", icon: "📈", hex: "#4ade80" },
  iranian: { square: "🟩", icon: "🇮🇷", hex: "#2dd4bf" },
  economy: { square: "🟪", icon: "🌍", hex: "#c084fc" },
  commodities: { square: "🟨", icon: "🥇", hex: "#facc15" },
};

const FLAG: Record<string, string> = {
  EUR: "🇪🇺", GBP: "🇬🇧", JPY: "🇯🇵", USD: "🇺🇸", IRR: "🇮🇷",
  CHF: "🇨🇭", AUD: "🇦🇺", CAD: "🇨🇦", CNY: "🇨🇳",
};
export function flag(code: string): string { return FLAG[code.toUpperCase()] ?? ""; }
export function fmtChange(v: number | undefined): string {
  if (v === undefined || Number.isNaN(v)) return "";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}
function escapeHtml(value: string): string {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[ch]!);
}
function safeUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch { return null; }
}
function sourceLabel(value: string | undefined): string {
  const safe = safeUrl(value);
  if (!safe) return "";
  const host = new URL(safe).hostname.toLowerCase().replace(/^www\./, "");
  const known: Record<string, string> = {
    "decrypt.co": "Decrypt", "coindesk.com": "CoinDesk",
    "cointelegraph.com": "Cointelegraph", "investing.com": "Investing.com",
    "investinglive.com": "investingLive", "aljazeera.com": "Al Jazeera",
    "reuters.com": "Reuters", "bloomberg.com": "Bloomberg", "cnbc.com": "CNBC",
    "theblock.co": "The Block", "cryptoslate.com": "CryptoSlate",
    "coinmarketcap.com": "CoinMarketCap", "coingecko.com": "CoinGecko",
  };
  return known[host] ?? host;
}
/** Display-only cleanup: feed plumbing words never belong in a report. */
export function displaySourceName(value: string | undefined): string {
  let name = (value ?? "").trim();
  // Strip one or more trailing feed words, e.g. "ForexLive RSS",
  // "Investing.com Forex RSS", "Example - Atom Feed".
  while (/(?:[\s\-–—|:·]+)(?:rss|atom|feed|xml)$/i.test(name)) {
    name = name.replace(/(?:[\s\-–—|:·]+)(?:rss|atom|feed|xml)$/i, "").trim();
  }
  if (/^(?:rss|atom|feed|xml)$/i.test(name)) return "";
  const canonical: Record<string, string> = {
    "reuters world": "Reuters", "cnbc economy": "CNBC",
    "investing.com forex": "Investing.com", "investing.com commodities": "Investing.com",
    "al jazeera economy": "Al Jazeera",
  };
  return canonical[name.toLowerCase()] ?? name;
}
function faDigits(value: string | number): string {
  return String(value).replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]).replace(".", "٫");
}
function dateTime(value: string, lang: "fa" | "en", timeZone: string): string {
  const normalized = value.includes("T") ? value : value.replace(" UTC", "Z").replace(" ", "T");
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", {
      timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(parsed);
  } catch { return value; }
}
function shortTime(value: string, lang: "fa" | "en", timeZone: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", {
      timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(parsed);
  } catch { return value; }
}
export function dedupeNews(news: NewsItem[]): NewsItem[] {
  return rankAndDedupeNews(news, new Date(), Math.max(news.length, 1));
}

const TITLES: Record<Market, { fa: string; en: string }> = {
  crypto: { fa: "کریپتو | گزارش بازار", en: "Crypto | Market snapshot" },
  forex: { fa: "فارکس", en: "Forex" },
  stocks: { fa: "سهام و شاخص‌های جهانی", en: "Global stocks & indices" },
  iranian: { fa: "بازارهای ایران", en: "Iranian markets" },
  economy: { fa: "اقتصاد جهانی", en: "Global economy" },
  commodities: { fa: "طلا و نفت | گزارش بازار", en: "Gold & oil | Market snapshot" },
};
const QUALITY: Record<DataQuality, { fa: string; en: string }> = {
  live: { fa: "🟢 زنده", en: "🟢 Live" },
  delayed: { fa: "🟡 با تأخیر", en: "🟡 Delayed" },
  unavailable: { fa: "🔴 در دسترس نیست", en: "🔴 Unavailable" },
};
const IMPACT_LABEL: Record<EconomicEventItem["impact"], { fa: string; en: string }> = {
  high: { fa: "🔴 اثر بالا", en: "🔴 High impact" },
  medium: { fa: "🟡 اثر متوسط", en: "🟡 Medium impact" },
  low: { fa: "⚪ اثر کم", en: "⚪ Low impact" },
  holiday: { fa: "⚪ تعطیل", en: "⚪ Holiday" },
  unknown: { fa: "⚪ نامشخص", en: "⚪ Unknown" },
};

export const TELEGRAM_MAX_CHARS = 3900;
export const REPORT_TARGET_CHARS = 2500;

function direction(changePct: number | null | undefined): string {
  if (changePct === null || changePct === undefined || !Number.isFinite(changePct)) return "⚪";
  if (changePct > 0.005) return "🟢";
  if (changePct < -0.005) return "🔴";
  return "⚪";
}
function directionArrow(changePct: number | null | undefined): string {
  if (changePct === null || changePct === undefined || !Number.isFinite(changePct)) return "";
  if (changePct > 0.005) return "▲ ";
  if (changePct < -0.005) return "▼ ";
  return "● ";
}
function changeText(changePct: number | null | undefined): string {
  if (changePct === null || changePct === undefined || !Number.isFinite(changePct)) return "";
  return `${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%`;
}
function dominant<T>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: T | undefined;
  let bestCount = 0;
  counts.forEach((count, value) => {
    if (count > bestCount) { best = value; bestCount = count; }
  });
  return best;
}
function datumAsOf(datum: MarketDatum, lang: "fa" | "en", timeZone: string): string {
  if (!datum.asOf) return "";
  if (!datum.dateOnly) return dateTime(datum.asOf, lang, timeZone);
  const parsed = new Date(datum.asOf);
  if (Number.isNaN(parsed.getTime())) return datum.asOf;
  return new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", {
    timeZone: "UTC", day: "numeric", month: "short",
  }).format(parsed);
}

interface DataContext {
  source?: string;
  sourceUrl?: string;
  quality?: DataQuality;
  asOf?: string;
  note?: string;
}

function dataContext(
  dataPoints: MarketDatum[],
  lang: "fa" | "en",
  timeZone: string,
  holidayClosed = false,
): DataContext {
  if (!dataPoints.length) return {};
  const source = dominant(dataPoints.map((datum) => datum.source));
  return {
    source,
    sourceUrl: dataPoints.find((datum) => datum.source === source)?.sourceUrl,
    quality: dominant(dataPoints.map((datum) =>
      holidayClosed && datum.quality === "live" ? "delayed" : datum.quality)),
    asOf: dominant(dataPoints.map((datum) => datumAsOf(datum, lang, timeZone))),
    note: dominant(dataPoints.map((datum) => datum.note?.[lang] ?? "")),
  };
}

const COMPACT_LABELS: Record<string, { fa: string; en: string }> = {
  BTC: { fa: "بیت‌کوین BTC", en: "Bitcoin BTC" },
  ETH: { fa: "اتریوم ETH", en: "Ethereum ETH" },
  SOL: { fa: "سولانا SOL", en: "Solana SOL" },
  XRP: { fa: "ریپل XRP", en: "XRP" },
  BNB: { fa: "بی‌ان‌بی BNB", en: "BNB" },
  DOGE: { fa: "دوج‌کوین DOGE", en: "Dogecoin DOGE" },
  EURUSD: { fa: "EUR/USD", en: "EUR/USD" },
  GBPUSD: { fa: "GBP/USD", en: "GBP/USD" },
  USDJPY: { fa: "USD/JPY", en: "USD/JPY" },
  DXY: { fa: "💵 دلار (شاخص DXY)", en: "💵 Dollar index DXY" },
  USDIRR: { fa: "💵 دلار", en: "💵 Dollar" },
  XAUUSD: { fa: "طلای جهانی", en: "Gold" },
  XAGUSD: { fa: "نقره جهانی", en: "Silver" },
  BRENT: { fa: "نفت برنت", en: "Brent" },
  WTI: { fa: "نفت WTI", en: "WTI" },
};

function datumCard(
  datum: MarketDatum,
  lang: "fa" | "en",
  timeZone: string,
  context: DataContext,
  holidayClosed = false,
): string {
  const label = COMPACT_LABELS[datum.symbol.toUpperCase()]?.[lang] ?? datum.label[lang];
  const exceptions: string[] = [];
  const note = datum.note?.[lang] ?? "";
  const isCalculatedDxy = datum.symbol.toUpperCase() === "DXY" && /ICE/.test(note);
  if (isCalculatedDxy) {
    exceptions.push(lang === "fa" ? "محاسباتی؛ شاخص رسمی ICE نیست" : "calculated; not official ICE");
  } else {
    if (datum.source !== context.source) exceptions.push(datum.source);
    if (note && note !== context.note) exceptions.push(note);
  }
  const shownQuality = holidayClosed && datum.quality === "live" ? "delayed" : datum.quality;
  if (shownQuality !== context.quality) exceptions.push(QUALITY[shownQuality][lang]);
  const asOf = datumAsOf(datum, lang, timeZone);
  if (asOf && asOf !== context.asOf) exceptions.push(asOf);
  const exceptionLine = exceptions.length
    ? `\n${isolateAuto(escapeHtml(exceptions.join(" · ")))}`
    : "";

  if (datum.value === null || datum.quality === "unavailable") {
    return `⚪ ${escapeHtml(label)} · ` +
      `${lang === "fa" ? "قیمت به‌روز در دسترس نیست" : "Fresh data unavailable"}${exceptionLine}`;
  }
  const unit = datum.unit ? ` ${datum.unit}` : "";
  const change = changeText(datum.changePct);
  const changePart = change
    ? ` ${directionArrow(datum.changePct)}${escapeHtml(change)}`
    : "";
  // Telegram has no font-size control; regular weight + one compact line
  // reads smaller and calmer than bold/code two-line cards.
  return `${direction(datum.changePct)} ${isolateAuto(escapeHtml(label))} ` +
    `${isolateLtr(escapeHtml(formatNumber(datum.value, datum.decimals ?? 2) + unit) + changePart)}${exceptionLine}`;
}

const EMOJI_NUMBERS = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"];

function faGrouped(value: number): string {
  return faDigits(Math.round(value).toLocaleString("en-US").replace(/,/g, "٬"));
}
function faPercent(value: number): string {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${faDigits(Math.abs(value).toFixed(2))}٪`;
}
function shortSourceName(value: string): string {
  return displaySourceName(value)
    .replace(/ExchangeRate-API/i, "ExchangeRate")
    .replace(/Gold-API\.com/i, "Gold-API")
    .replace(/U\.S\. EIA.*$/i, "EIA")
    .replace(/ECB via Frankfurter.*$/i, "ECB")
    .trim();
}
function forexPriceQuote(datum: MarketDatum, lang: "fa" | "en", tomanPerUsd: number): string | null {
  if (datum.value === null || datum.quality === "unavailable" || !(tomanPerUsd > 0)) return null;
  const symbol = datum.symbol.toUpperCase();
  const toman = symbol === "USDIRR" ? datum.value / 10 : datum.value * tomanPerUsd;
  const forexLabels: Record<string,{fa:string;en:string}> = {
    USDIRR:{fa:"دلار",en:"Dollar"},
    XAUUSD:{fa:"طلای هر اونس",en:"Gold per ounce"},
    XAGUSD:{fa:"نقره هر اونس",en:"Silver per ounce"},
    BTC:{fa:"بیت‌کوین",en:"Bitcoin"},
    ETH:{fa:"اتریوم",en:"Ethereum"},
    BRENT:{fa:"نفت برنت هر بشکه",en:"Brent oil per barrel"},
  };
  const label = forexLabels[symbol]?.[lang] ?? datum.label[lang];
  const mark = direction(datum.changePct);
  const value = lang === "fa" ? `${faGrouped(toman)} تومان` : `${Math.round(toman).toLocaleString("en-US")} Toman`;
  const change = datum.changePct === null || datum.changePct === undefined
    ? "" : ` ${lang === "fa" ? faPercent(datum.changePct) : changeText(datum.changePct)}`;
  return `<blockquote>${mark} ${escapeHtml(label)}: ${escapeHtml(value)}${escapeHtml(change)}</blockquote>`;
}

function metricCard(metric: Metric, lang: "fa" | "en"): string {
  const numericChange = metric.change ? Number(metric.change.replace("%", "")) : null;
  const hasChange = numericChange !== null && Number.isFinite(numericChange);
  const mark = hasChange
    ? direction(numericChange)
    : metric.quality === "unavailable" ? "⚪" : "📌";
  const label = lang === "fa" && metric.labelFa ? metric.labelFa : metric.label;
  const changePart = metric.change
    ? ` ${hasChange ? directionArrow(numericChange) : ""}${escapeHtml(metric.change)}`
    : "";
  return `${mark} ${isolateAuto(escapeHtml(label))} ${isolateLtr(escapeHtml(metric.value || "—") + changePart)}`;
}

function dataContextLine(
  dataPoints: MarketDatum[],
  metrics: Metric[],
  lang: "fa" | "en",
  timeZone: string,
  context: DataContext,
  holidayClosed = false,
  suppressNote = false,
): string {
  const parts: string[] = [];
  const metricSources = Array.from(new Set(metrics.map((metric) => metric.source).filter(Boolean)));
  const source = context.source ?? (metricSources.length === 1 ? metricSources[0] : undefined);
  if (source) {
    const sourceUrl = safeUrl(context.sourceUrl);
    const sourceName = isolateLtr(escapeHtml(source));
    parts.push(`${lang === "fa" ? "منبع" : "Source"}: ${sourceUrl ? `<a href="${escapeHtml(sourceUrl)}">${sourceName}</a>` : sourceName}`);
  }
  if (context.quality) parts.push(isolateAuto(QUALITY[context.quality][lang]));
  if (context.asOf) parts.push(isolateAuto(escapeHtml(context.asOf)));
  if (context.note && !suppressNote) parts.push(isolateAuto(escapeHtml(context.note)));
  if (!dataPoints.length && metrics.length) {
    const qualities = Array.from(new Set(metrics
      .map((metric) => holidayClosed && metric.quality === "live" ? "delayed" : metric.quality)
      .filter(Boolean)));
    if (qualities.length === 1) parts.push(isolateAuto(QUALITY[qualities[0] as DataQuality][lang]));
    const times = Array.from(new Set(metrics
      .map((metric) => metric.asOf ? dateTime(metric.asOf, lang, timeZone) : "")
      .filter(Boolean)));
    if (times.length === 1) parts.push(isolateAuto(escapeHtml(times[0])));
  }
  return parts.length ? parts.join(" · ") : "";
}

function hook(type: Market, data: ReportData, lang: "fa" | "en", newsCount: number): string {
  if (data.mood) return data.mood[lang];
  const available = (data.dataPoints ?? []).filter((datum) => datum.value !== null);
  const movers = available.filter((datum) => datum.changePct !== null);
  if (movers.length) {
    const strongest = [...movers].sort((a, b) =>
      Math.abs(b.changePct ?? 0) - Math.abs(a.changePct ?? 0))[0];
    const sign = (strongest.changePct ?? 0) >= 0
      ? (lang === "fa" ? "رشد" : "up")
      : (lang === "fa" ? "افت" : "down");
    if (lang === "fa") {
      const base = `امروز ${isolateAuto(strongest.label.fa)} بیشتر از بقیه تکون خورده: ${faDigits(Math.abs(strongest.changePct ?? 0).toFixed(2))}٪ ${sign}.`;
      return newsCount > 0 ? `${base} ${faDigits(newsCount)} خبر مهم هم پایین‌تر آوردیم.` : base;
    }
    const base = `${isolateAuto(strongest.label.en)} is the biggest mover here, ${sign} ${isolateLtr(`${Math.abs(strongest.changePct ?? 0).toFixed(2)}%`)}.`;
    return newsCount > 0 ? `${base} ${isolateLtr(newsCount)} key headlines follow.` : base;
  }
  return lang === "fa"
    ? "عددهای اصلی و مهم‌ترین خبرها، کوتاه و بدون شلوغی."
    : "The key numbers and headlines, short and uncluttered.";
}

/** A report is worth sending only with a real number or a real event. */
export function hasUsableReportData(data: ReportData): boolean {
  if ((data.dataPoints ?? []).some((d) => d.value !== null && d.quality !== "unavailable")) return true;
  if (data.metrics.some((m) => m.value && m.value !== "—" && m.quality !== "unavailable")) return true;
  return (data.economicEvents?.length ?? 0) > 0;
}

export function formatReport(type: Market, data: ReportData, lang: "fa" | "en"): string {
  const ranked = rankAndDedupeNews(data.news, new Date(), 5);
  for (const newsLimit of [5, 4, 3, 2, 1, 0]) {
    const text = buildReport(type, { ...data, news: ranked }, lang, newsLimit);
    if (text.length <= REPORT_TARGET_CHARS || newsLimit === 0) {
      if (text.length <= TELEGRAM_MAX_CHARS) return text;
    }
  }
  const text = buildReport(type, { ...data, news: [] }, lang, 0);
  if (text.length <= TELEGRAM_MAX_CHARS) return text;
  const cut = text.slice(0, TELEGRAM_MAX_CHARS);
  return cut.slice(0, cut.lastIndexOf("\n"));
}

function semanticNewsTokens(item: NewsItem): Set<string> {
  const stop = new Set(["ترامپ", "گفت", "اعلام", "کرد", "ممکن", "است", "دوباره", "دیگر", "انجام", "شود", "خواهد", "بود", "برای", "این", "که", "با", "به", "از", "در", "را"]);
  const synonyms: Record<string, string> = {
    "حملات": "حمله", "حمله‌ای": "حمله", "حملهٔ": "حمله",
    "موفق": "موفق", "کاملاً": "کاملا",
  };
  const text = `${item.ai_headline ?? ""} ${item.title}`
    .toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, " ");
  return new Set(text.split(/\s+/)
    .map((token) => synonyms[token] ?? token)
    .filter((token) => token.length > 2 && !stop.has(token)));
}

function dedupeSemanticNews(news: NewsItem[]): NewsItem[] {
  const selected: NewsItem[] = [];
  for (const item of news) {
    const tokens = semanticNewsTokens(item);
    const duplicate = selected.some((chosen) => {
      const other = semanticNewsTokens(chosen);
      const shared = Array.from(tokens).filter((token) => other.has(token));
      // Same place + action (e.g. Cuba + attack) is one story even when
      // one headline says "successful" and the next says "another possible".
      const samePlaceAction = shared.includes("کوبا") && shared.includes("حمله");
      return samePlaceAction ||
        (shared.length >= 3 && shared.length / Math.max(1, Math.min(tokens.size, other.size)) >= 0.55);
    });
    if (!duplicate) selected.push(item);
  }
  return selected;
}

function affectedCurrencies(item: NewsItem, lang: "fa" | "en"): string[] {
  let text = `${item.title} ${item.summary ?? ""} ${item.ai_headline ?? ""} ${item.ai_summary ?? ""}`
    .toLowerCase();
  const found: string[] = [];
  const add = (code: string, fa: string, en: string, pattern: RegExp) => {
    if (!pattern.test(text)) return;
    found.push(lang === "fa" ? `${fa} ${code}` : `${en} ${code}`);
    text = text.replace(pattern, " ");
  };
  // Specific dollar names first so "Australian dollar" is not also read as USD.
  add("AUD", "دلار استرالیا", "Australian dollar", /aud|australian dollar|دلار استرالیا|\brba\b/g);
  add("CAD", "دلار کانادا", "Canadian dollar", /cad|canadian dollar|دلار کانادا|bank of canada|\bboc\b/g);
  add("EUR", "یورو", "Euro", /\beur\b|euro|یورو|\becb\b|european central bank|بانک مرکزی اروپا/g);
  add("GBP", "پوند", "Pound", /\bgbp\b|pound sterling|british pound|پوند|bank of england|\bboe\b|بانک مرکزی انگلیس/g);
  add("JPY", "ین ژاپن", "Japanese yen", /\bjpy\b|japanese yen|\byen\b|ین ژاپن|بانک مرکزی ژاپن|bank of japan|\bboj\b/g);
  add("CHF", "فرانک سوئیس", "Swiss franc", /\bchf\b|swiss franc|فرانک سوئیس|\bsnb\b/g);
  add("CNY", "یوآن چین", "Chinese yuan", /\bcny\b|chinese yuan|یوآن چین|people'?s bank of china|\bpboc\b/g);
  add("IRR", "ریال ایران", "Iranian rial", /\birr\b|iranian rial|ریال ایران|تومان/g);
  add(
    "USD", "دلار آمریکا", "US dollar",
    /\busd\b|u\.s\. dollar|us dollar|\bdollar\b|دلار|federal reserve|\bfomc\b|فدرال رزرو|(?:u\.s\.|us|united states|آمریکا).{0,40}(?:cpi|ppi|gdp|nfp|trade|inflation|jobs|economy|تراز تجاری|تورم|اشتغال|اقتصاد)|(?:cpi|ppi|gdp|nfp|trade balance|inflation|jobs report|تراز تجاری|تورم|اشتغال).{0,40}(?:u\.s\.|us|united states|آمریکا)/g,
  );
  return found;
}

function buildReport(type: Market, data: ReportData, lang: "fa" | "en", newsLimit: number): string {
  const identity = MARKET_IDENTITY[type];
  const timeZone = data.timeZone || "Asia/Tehran";
  // Persian reports never show an untranslated English headline, in any
  // market. A headline counts as Persian only with a validated AI headline
  // or an originally Persian title.
  const eligibleNews = lang === "fa"
    ? data.news.filter((item) =>
        /[\u0600-\u06ff]/.test(item.ai_origin !== "fallback" ? item.ai_headline ?? "" : "") ||
        /[\u0600-\u06ff]/.test(item.title))
    : data.news;
  const shownNews = dedupeSemanticNews(eligibleNews).slice(0, newsLimit);
  const symbols = new Set((data.dataPoints ?? []).map((point) => point.symbol));
  const title = type === "commodities" && symbols.has("XAUUSD") && !symbols.has("BRENT")
    ? (lang === "fa" ? "طلا | گزارش بازار" : "Gold | Market snapshot")
    : type === "commodities" && (symbols.has("BRENT") || symbols.has("WTI")) && !symbols.has("XAUUSD")
      ? (lang === "fa" ? "نفت | گزارش بازار" : "Oil | Market snapshot")
      : TITLES[type][lang];
  const icon = type === "commodities" && !symbols.has("XAUUSD") ? "🛢️" : identity.icon;
  const square = type === "commodities" && !symbols.has("XAUUSD") ? "🟫" : identity.square;
  const zoneLabel = timezoneLabel(timeZone, lang);
  const holidayMarket = type === "commodities" && symbols.has("XAUUSD") &&
      !symbols.has("BRENT") && !symbols.has("WTI")
    ? "gold"
    : type === "commodities" && (symbols.has("BRENT") || symbols.has("WTI")) &&
        !symbols.has("XAUUSD")
      ? "oil"
      : type;
  const generatedAt = data.generatedAt ? new Date(data.generatedAt) : new Date(
    data.lastUpdated.includes("T")
      ? data.lastUpdated
      : data.lastUpdated.replace(" UTC", "Z").replace(" ", "T"),
  );
  const holiday = typeof data.marketHoliday === "object"
    ? data.marketHoliday
    : data.marketHoliday === true
      ? { closed: true }
      : data.marketHoliday === false
        ? { closed: false }
        : marketHolidayStatus(
            holidayMarket,
            Number.isNaN(generatedAt.getTime()) ? new Date() : generatedAt,
            timeZone,
          );
  const shownQuality = holiday.closed && data.dataQuality === "live"
    ? "delayed"
    : data.dataQuality;

  const reportDate = Number.isNaN(generatedAt.getTime()) ? new Date() : generatedAt;
  const jalaliDate = new Intl.DateTimeFormat("fa-IR", {
    timeZone, weekday: "long", day: "numeric", month: "long",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(reportDate);
  const gregorianDate = new Intl.DateTimeFormat("en-GB", {
    timeZone, weekday: "long", day: "numeric", month: "long",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(reportDate);
  const sections: string[] = [
    type === "forex"
      ? `${square} ${icon} <b><u>${escapeHtml(title)}</u></b> 📊\n\n` +
        `📅 ${isolateAuto(escapeHtml(jalaliDate))} · ${isolateAuto(escapeHtml(zoneLabel))}\n` +
        `📅 ${isolateLtr(escapeHtml(gregorianDate))}`
      : `${square} ${icon} <b><u>${escapeHtml(title)}</u></b>\n\n` +
        `📅 ${isolateAuto(escapeHtml(dateTime(data.lastUpdated, lang, timeZone)))} · ${isolateAuto(escapeHtml(zoneLabel))} · ${isolateAuto(QUALITY[shownQuality][lang])}`,
    ...(holiday.closed
      ? [marketHolidayBanner(lang, holidayMarket)]
      : type === "forex"
        ? []
        : [lang === "fa"
            ? `<b>📌 جمع‌بندی بازار</b>\n\n${escapeHtml(hook(type, data, lang, shownNews.length))}`
            : escapeHtml(hook(type, data, lang, shownNews.length))]),
  ];

  const dataPoints = data.dataPoints ?? [];
  const context = dataContext(dataPoints, lang, timeZone, holiday.closed);
  const forexOrder = ["USDIRR", "XAUUSD", "XAGUSD", "BTC", "ETH", "BRENT"];
  const orderedForexPoints = [...dataPoints].sort((a, b) => {
    const ai = forexOrder.indexOf(a.symbol.toUpperCase());
    const bi = forexOrder.indexOf(b.symbol.toUpperCase());
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  });
  const usdIrr = dataPoints.find((d) => d.symbol.toUpperCase() === "USDIRR" && d.value !== null && d.quality !== "unavailable");
  const tomanPerUsd = usdIrr?.value ? usdIrr.value / 10 : 0;
  const cards = type === "forex"
    ? orderedForexPoints
        .filter((d) => forexOrder.includes(d.symbol.toUpperCase()))
        .map((datum) => forexPriceQuote(datum, lang, tomanPerUsd))
        .filter((row): row is string => Boolean(row))
    : [
        ...dataPoints.map((datum) => datumCard(datum, lang, timeZone, context, holiday.closed)),
        ...data.metrics.map((metric) => metricCard(metric, lang)),
      ];
  const contextLine = dataContextLine(
    dataPoints, data.metrics, lang, timeZone, context, holiday.closed,
    type === "crypto" && lang === "fa",
  );
  if (cards.length && type === "forex") {
    sections.push(
      `<b>${lang === "fa" ? "✨ قیمت‌های امروز" : "✨ Today’s prices"}</b>\n${cards.join("")}`,
    );
  } else if (cards.length) {
    sections.push(
      `<b>${lang === "fa" ? (type === "crypto" ? "📊 قیمت‌ها | تغییر ۲۴ ساعته" : "📊 قیمت‌ها و شاخص‌های مهم") : "📊 Key numbers"}</b>\n\n` +
        `<blockquote>${cards.join("\n\n")}</blockquote>${contextLine ? `\n\n${contextLine}` : ""}`,
    );
  } else if (!shownNews.length) {
    sections.push(lang === "fa" ? "دادهٔ معتبری در دسترس نیست." : "No reliable market data is available.");
  }

  if (type === "forex" || data.economicEvents?.length) {
    const visibleEvents = type === "forex"
      ? (data.economicEvents ?? []).filter((event) => event.impact === "high" || event.impact === "medium")
      : (data.economicEvents ?? []);
    const eventCards = visibleEvents.slice(0, 6).map((event) => {
      const name = lang === "fa" && event.titleFa ? event.titleFa : event.title;
      const url = safeUrl(event.url);
      const source = shortSourceName(event.sourceName) || event.sourceName;
      const sourceText = url ? `<a href="${escapeHtml(url)}">${isolateLtr(escapeHtml(source))}</a>` : isolateLtr(escapeHtml(source));
      const figures: string[] = [];
      if (event.actual) figures.push(`${lang === "fa" ? "واقعی" : "Actual"}: ${isolateAuto(escapeHtml(lang === "fa" ? faDigits(event.actual) : event.actual))}`);
      if (event.provider !== "official" && event.forecast) figures.push(`${lang === "fa" ? "پیش‌بینی" : "Forecast"}: ${isolateAuto(escapeHtml(lang === "fa" ? faDigits(event.forecast) : event.forecast))}`);
      if (event.previous) figures.push(`${lang === "fa" ? "قبلی" : "Previous"}: ${isolateAuto(escapeHtml(lang === "fa" ? faDigits(event.previous) : event.previous))}`);
      const minutes = Math.round((new Date(event.startsAt).getTime() - generatedAt.getTime()) / 60_000);
      const relative = minutes > 0
        ? (lang === "fa"
          ? minutes >= 60 ? `${faDigits(Math.floor(minutes / 60))} ساعت و ${faDigits(minutes % 60)} دقیقه مانده` : `${faDigits(minutes)} دقیقه مانده`
          : minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m remaining` : `${minutes}m remaining`)
        : minutes === 0 ? (lang === "fa" ? "همین حالا" : "now")
        : (lang === "fa" ? `${faDigits(-minutes)} دقیقه پیش` : `${-minutes}m ago`);
      const shownName = type === "forex"
        ? `<b>${isolateAuto(escapeHtml(name))}</b>`
        : isolateAuto(escapeHtml(name));
      const shownSource = type === "forex" ? `<blockquote>🔗 ${sourceText}</blockquote>` : sourceText;
      const eventDate = new Date(event.startsAt);
      const eventDateText = Number.isNaN(eventDate.getTime()) ? event.startsAt
        : new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", {
            timeZone, weekday: "long", day: "numeric", month: "long",
            hour: "2-digit", minute: "2-digit", hourCycle: "h23",
          }).format(eventDate);
      return `${isolateAuto(IMPACT_LABEL[event.impact][lang])} · ${flag(event.currency)} ${isolateLtr(escapeHtml(event.currency))}\n🗓️ <b>${isolateAuto(escapeHtml(eventDateText))}</b> (${isolateAuto(escapeHtml(zoneLabel))}) · ${isolateAuto(escapeHtml(relative))}\n` +
        `${shownName}${figures.length ? `\n${figures.join(" · ")}` : ""}\n${shownSource}`;
    });
    const official = visibleEvents.some((e) => e.provider === "official");
    if (type === "forex") {
      sections.push(
        `-----------       🌟🌟🌟       ---------\n\n<b>${lang === "fa" ? "🗓️ رویدادهای مهم فارکس" : "🗓️ Key forex events"}</b>\n\n` +
          (eventCards.length
            ? eventCards.join("\n\n")
            : (lang === "fa"
              ? (holiday.closed ? "بازار بسته است." : "خبری نیست.")
              : (holiday.closed ? "Market closed." : "No news."))) +
          "",
      );
    } else {
      sections.push(
        `<b>${lang === "fa" ? "📅 رویدادهای مهم امروز و پیش‌رو" : "📅 Important events today & ahead"}</b>\n\n` +
          (eventCards.length
            ? `<blockquote expandable>${eventCards.join("\n\n")}</blockquote>`
            : (lang === "fa"
              ? "رویداد قرمز یا زرد پیش‌رو در بازه بررسی‌شده نداریم."
              : "No upcoming red or yellow event in the checked window.")) +
          (official ? `\n\n${lang === "fa" ? "تقویم رسمی؛ بدون پیش‌بینی تحلیلگران" : "Official calendar; no consensus forecast"}` : ""),
      );
    }
  }

  if (data.summary) {
    sections.push(
      `<b>${lang === "fa" ? "📌 جمع‌بندی" : "📌 Summary"}</b>\n\n${escapeHtml(data.summary)}`,
    );
  }

  const newsCard = (item: NewsItem, index: number): string => {
    const translatedHeadline = lang === "fa" && item.ai_headline && item.ai_origin !== "fallback"
      ? cleanHeadline(item.ai_headline, lang)
      : "";
    const headline = translatedHeadline || cleanHeadline(item.title, lang);
    const url = safeUrl(item.url);
    const topic = lang === "fa" && !/[\u0600-\u06ff]/.test(headline)
      ? `[${headlineTopicFa(item.title)}] `
      : "";
    const importance = (item.importance ?? 0) >= 5 || item.is_breaking ? "⚡ " : "";
    const source = shortSourceName(displaySourceName(item.source_name) || sourceLabel(item.url));
    const time = item.published_at ? shortTime(item.published_at, lang, timeZone) : "";
    // Headline stays plain readable text; only the source name is the link.
    const linkedSource = source
      ? (url ? `<a href="${escapeHtml(url)}">${isolateLtr(escapeHtml(source))}</a>` : isolateLtr(escapeHtml(source)))
      : "";
    const sourceText = type === "forex"
      ? (linkedSource ? `🔗 ${linkedSource}` : "")
      : source && lang === "fa"
        ? `منبع: ${linkedSource}`
        : linkedSource;
    const meta = [sourceText, time ? isolateAuto(escapeHtml(time)) : ""]
      .filter(Boolean).join(" · ");
    const body = item.ai_summary && item.ai_origin !== "fallback"
      ? item.ai_summary.trim()
      : lang === "fa" && item.summary && /[\u0600-\u06ff]/.test(item.summary)
        ? item.summary.trim().slice(0, 320)
        : lang === "en" && item.summary
          ? item.summary.trim().slice(0, 320)
          : "";
    const aiSummary = body && (type === "forex" || index < 2)
      ? `\n\n${lang === "fa" ? "خلاصه: " : "🤖 "}${escapeHtml(body)}`
      : "";
    if (type === "forex") {
      const currencies = affectedCurrencies(item, lang);
      const affected = currencies.length
        ? `\n\n${lang === "fa" ? "ارزهای تحت تأثیر: " : "Affected currencies: "}${escapeHtml(currencies.join(lang === "fa" ? "، " : ", "))}`
        : `\n\n${lang === "fa" ? "ارز مشخصی در متن خبر نام برده نشده است." : "No specific currency is named in the story."}`;
      return `${importance}${EMOJI_NUMBERS[index] ?? `${index + 1}.`} <b><u>${escapeHtml(topic + headline)}</u></b>${aiSummary}${affected}` +
        (meta ? `\n<blockquote>${meta}</blockquote>` : "");
    }
    return `${importance}${index + 1}. ${escapeHtml(topic + headline)}${aiSummary}` +
      (meta ? `\n\n${meta}` : "");
  };

  if (shownNews.length) {
    // One expandable text box for every headline. Telegram shows the first
    // lines before expansion, so the top items stay visible without making
    // the whole message huge.
    sections.push(
      `${type === "forex" ? "-----------       🌟🌟🌟       ---------\n\n" : ""}<b>${lang === "fa"
        ? (type === "forex" ? "📰 مهم‌ترین خبرها" : "📰 مهم‌ترین خبرها")
        : (type === "forex" ? "📰 Top forex headlines" : "📰 Top headlines")}</b>\n\n` +
        (type === "forex"
          ? shownNews.map((item, i) => newsCard(item, i)).join("\n\n")
          : `<blockquote expandable>${shownNews.map(newsCard).join("\n\n")}</blockquote>`),
    );
  } else {
    sections.push(
      `<b>${lang === "fa" ? "📰 مهم‌ترین خبرها" : "📰 Top headlines"}</b>\n\n` +
        (lang === "fa" ? "خبر تازه و مرتبطی پیدا نشد." : "No fresh relevant headlines were found."),
    );
  }

  const attributions = (type === "forex" ? [] : Array.from(new Set(data.attributions ?? []))).filter((attribution) => {
    const normalized = attribution.toLowerCase();
    if (normalized.includes("data provided by")) return true;
    if (!context.source) return true;
    const sourceTokens = context.source.toLowerCase().split(/[^a-z0-9.]+/).filter((token) => token.length > 2);
    return !sourceTokens.every((token) => normalized.includes(token));
  });
  const hashtagMarket = type === "commodities" && symbols.has("XAUUSD") && !symbols.has("BRENT") && !symbols.has("WTI")
    ? (lang === "fa" ? "#طلا" : "#Gold")
    : type === "commodities" && (symbols.has("BRENT") || symbols.has("WTI")) && !symbols.has("XAUUSD")
      ? (lang === "fa" ? "#نفت" : "#Oil")
      : {
          crypto: lang === "fa" ? "#کریپتو" : "#Crypto",
          forex: lang === "fa" ? "#فارکس" : "#Forex",
          stocks: lang === "fa" ? "#سهام" : "#Stocks",
          iranian: lang === "fa" ? "#بازار_ایران" : "#IranMarkets",
          economy: lang === "fa" ? "#اقتصاد" : "#Economy",
          commodities: lang === "fa" ? "#طلا_و_نفت" : "#GoldAndOil",
        }[type];
  const hashtags = type === "forex"
    ? (lang === "fa"
      ? "#فارکس #ترید_فارکس #اخبار_فارکس #تحلیل_فارکس #Forex #ForexNews #ForexTrading #GMIB"
      : "#Forex #ForexNews #ForexTrading #CurrencyTrading #GMIB")
    : lang === "fa"
      ? `${hashtagMarket} #اخبار_بازار #GMIB`
      : `${hashtagMarket} #MarketNews #GMIB`;
  const footer = type === "forex"
    ? [
        lang === "fa" ? "-----------       🌟🌟🌟       ---------\n\n💰 <b>GMIB، پر سود باشید</b> ✨\n\n🌱 آروم، آگاهانه و با برنامه جلو برو؛ بازار همیشه یه فرصت تازه داره." : "-----------       🌟🌟🌟       ---------\n\n💰 <b>GMIB, trade profitably</b> ✨\n\n🌱 Stay calm, informed and planned; the market always brings a new opportunity.",
        hashtags,
      ].join("\n\n")
    : [
        ...attributions.map((attribution) => isolateLtr(escapeHtml(attribution))),
        `${square} <b>GMIB | ${lang === "fa" ? "اخبار بازار" : "Market News"}</b> · ${lang === "fa"
          ? "فقط برای اطلاعه، نه توصیه خرید یا فروش"
          : "Information only, not buy/sell advice"}`,
        hashtags,
      ].join("\n\n");
  sections.push(footer);
  return normalizeTelegramMessage(sections.join("\n\n\n"), lang);
}

export interface ReportButton { text: string; url?: string; callback_data?: string; }

/** Share/support only. Source attribution remains a linked name in the text. */
export function buildReportButtons(input: {
  lang: "fa" | "en";
  dashboardUrl?: string;
  botUsername?: string;
  /** @deprecated Source buttons were removed; attribution stays in the text. */
  sourceUrl?: string;
  chatType?: string;
  supportAvailable?: boolean;
}): ReportButton[][] {
  return buildShareSupportButtons({
    lang: input.lang,
    botUsername: input.botUsername,
    supportAvailable: input.supportAvailable,
  });
}
