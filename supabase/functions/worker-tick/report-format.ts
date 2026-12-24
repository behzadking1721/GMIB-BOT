import {
  cleanHeadline, formatNumber, headlineTopicFa, rankAndDedupeNews,
  type DataQuality, type MarketDatum,
} from "../_shared/market-data.ts";
import {
  marketHolidayBanner, marketHolidayStatus, type MarketHolidayStatus,
} from "../_shared/market-holiday.ts";
import { timezoneLabel } from "../_shared/onboarding.ts";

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
  return name;
}
function dateTime(value: string, lang: "fa" | "en", timeZone: string): string {
  const normalized = value.includes("T") ? value : value.replace(" UTC", "Z").replace(" ", "T");
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", {
      timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
    }).format(parsed);
  } catch { return value; }
}
function shortTime(value: string, lang: "fa" | "en", timeZone: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", {
      timeZone, weekday: "short", hour: "2-digit", minute: "2-digit",
    }).format(parsed);
  } catch { return value; }
}
export function dedupeNews(news: NewsItem[]): NewsItem[] {
  return rankAndDedupeNews(news, new Date(), Math.max(news.length, 1));
}

const TITLES: Record<Market, { fa: string; en: string }> = {
  crypto: { fa: "کریپتو | نگاه سریع بازار", en: "Crypto | Market snapshot" },
  forex: { fa: "فارکس | نرخ‌های مرجع", en: "Forex | Reference rates" },
  stocks: { fa: "سهام و شاخص‌های جهانی", en: "Global stocks & indices" },
  iranian: { fa: "بازارهای ایران", en: "Iranian markets" },
  economy: { fa: "اقتصاد جهانی", en: "Global economy" },
  commodities: { fa: "طلا و نفت | نگاه سریع بازار", en: "Gold & oil | Market snapshot" },
};
const QUALITY: Record<DataQuality, { fa: string; en: string }> = {
  live: { fa: "🟢 زنده", en: "🟢 Live" },
  delayed: { fa: "🟡 با تأخیر", en: "🟡 Delayed" },
  unavailable: { fa: "🔴 در دسترس نیست", en: "🔴 Unavailable" },
};
const IMPACT_LABEL: Record<EconomicEventItem["impact"], { fa: string; en: string }> = {
  high: { fa: "🔴 اثر بالا", en: "🔴 High" },
  medium: { fa: "🟠 اثر متوسط", en: "🟠 Medium" },
  low: { fa: "🟡 اثر کم", en: "🟡 Low" },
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
  return {
    source: dominant(dataPoints.map((datum) => datum.source)),
    quality: dominant(dataPoints.map((datum) =>
      holidayClosed && datum.quality === "live" ? "delayed" : datum.quality)),
    asOf: dominant(dataPoints.map((datum) => datumAsOf(datum, lang, timeZone))),
    note: dominant(dataPoints.map((datum) => datum.note?.[lang] ?? "")),
  };
}

const COMPACT_LABELS: Record<string, { fa: string; en: string }> = {
  BTC: { fa: "بیت‌کوین", en: "Bitcoin" },
  ETH: { fa: "اتریوم", en: "Ethereum" },
  SOL: { fa: "سولانا", en: "Solana" },
  XRP: { fa: "ریپل", en: "XRP" },
  BNB: { fa: "BNB", en: "BNB" },
  DOGE: { fa: "دوج‌کوین", en: "Dogecoin" },
  EURUSD: { fa: "EUR/USD", en: "EUR/USD" },
  GBPUSD: { fa: "GBP/USD", en: "GBP/USD" },
  USDJPY: { fa: "USD/JPY", en: "USD/JPY" },
  DXY: { fa: "شاخص دلار", en: "Dollar index" },
  XAUUSD: { fa: "طلای جهانی", en: "Gold" },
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
    ? `\n<i>${escapeHtml(exceptions.join(" · "))}</i>`
    : "";

  if (datum.value === null || datum.quality === "unavailable") {
    return `⚪ ${escapeHtml(label)} · ` +
      `${lang === "fa" ? "داده تازه در دسترس نیست" : "Fresh data unavailable"}${exceptionLine}`;
  }
  const unit = datum.unit ? ` ${datum.unit}` : "";
  const change = changeText(datum.changePct);
  const changePart = change
    ? ` ${directionArrow(datum.changePct)}${escapeHtml(change)}`
    : "";
  // Telegram has no font-size control; regular weight + one compact line
  // reads smaller and calmer than bold/code two-line cards.
  return `${direction(datum.changePct)} ${escapeHtml(label)} ` +
    `${escapeHtml(formatNumber(datum.value, datum.decimals ?? 2) + unit)}${changePart}${exceptionLine}`;
}

function metricCard(metric: Metric, lang: "fa" | "en"): string {
  const numericChange = metric.change ? Number(metric.change.replace("%", "")) : null;
  const hasChange = numericChange !== null && Number.isFinite(numericChange);
  const mark = hasChange
    ? direction(numericChange)
    : metric.quality === "unavailable" ? "⚪" : "🟡";
  const label = lang === "fa" && metric.labelFa ? metric.labelFa : metric.label;
  const changePart = metric.change
    ? ` ${hasChange ? directionArrow(numericChange) : ""}${escapeHtml(metric.change)}`
    : "";
  return `${mark} ${escapeHtml(label)} ${escapeHtml(metric.value || "—")}${changePart}`;
}

function dataContextLine(
  dataPoints: MarketDatum[],
  metrics: Metric[],
  lang: "fa" | "en",
  timeZone: string,
  context: DataContext,
  holidayClosed = false,
): string {
  const parts: string[] = [];
  const metricSources = Array.from(new Set(metrics.map((metric) => metric.source).filter(Boolean)));
  const source = context.source ?? (metricSources.length === 1 ? metricSources[0] : undefined);
  if (source) parts.push(`${lang === "fa" ? "منبع" : "Source"}: ${source}`);
  if (context.quality) parts.push(QUALITY[context.quality][lang]);
  if (context.asOf) parts.push(context.asOf);
  if (context.note) parts.push(context.note);
  if (!dataPoints.length && metrics.length) {
    const qualities = Array.from(new Set(metrics
      .map((metric) => holidayClosed && metric.quality === "live" ? "delayed" : metric.quality)
      .filter(Boolean)));
    if (qualities.length === 1) parts.push(QUALITY[qualities[0] as DataQuality][lang]);
    const times = Array.from(new Set(metrics
      .map((metric) => metric.asOf ? dateTime(metric.asOf, lang, timeZone) : "")
      .filter(Boolean)));
    if (times.length === 1) parts.push(times[0]);
  }
  return parts.length ? `<i>${escapeHtml(parts.join(" · "))}</i>` : "";
}

function hook(type: Market, data: ReportData, lang: "fa" | "en", newsCount: number): string {
  if (data.mood) return data.mood[lang];
  if (type === "forex") {
    return lang === "fa"
      ? "نرخ مرجع روزانه بانک مرکزی اروپا؛ برای نگاه کلی بازار است، نه قیمت لحظه‌ای معامله."
      : "Daily ECB reference rates for a market overview, not live tradable quotes.";
  }
  const available = (data.dataPoints ?? []).filter((datum) => datum.value !== null);
  const movers = available.filter((datum) => datum.changePct !== null);
  if (movers.length) {
    const strongest = [...movers].sort((a, b) =>
      Math.abs(b.changePct ?? 0) - Math.abs(a.changePct ?? 0))[0];
    const sign = (strongest.changePct ?? 0) >= 0
      ? (lang === "fa" ? "رشد" : "up")
      : (lang === "fa" ? "افت" : "down");
    return lang === "fa"
      ? `${strongest.label.fa} با ${Math.abs(strongest.changePct ?? 0).toFixed(2)}٪ ${sign}، پرتحرک‌ترین بخش این گزارش است؛ ${newsCount} خبر مهم هم پایین آمده.`
      : `${strongest.label.en} is the biggest mover here, ${sign} ${Math.abs(strongest.changePct ?? 0).toFixed(2)}%; ${newsCount} key headlines follow.`;
  }
  return lang === "fa"
    ? "عددهای اصلی و مهم‌ترین خبرها، کوتاه و بدون شلوغی."
    : "The key numbers and headlines, short and uncluttered.";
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

function buildReport(type: Market, data: ReportData, lang: "fa" | "en", newsLimit: number): string {
  const identity = MARKET_IDENTITY[type];
  const timeZone = data.timeZone || "Asia/Tehran";
  const shownNews = data.news.slice(0, newsLimit);
  const symbols = new Set((data.dataPoints ?? []).map((point) => point.symbol));
  const title = type === "commodities" && symbols.has("XAUUSD") && !symbols.has("BRENT")
    ? (lang === "fa" ? "طلا | نگاه سریع بازار" : "Gold | Market snapshot")
    : type === "commodities" && (symbols.has("BRENT") || symbols.has("WTI")) && !symbols.has("XAUUSD")
      ? (lang === "fa" ? "نفت | نگاه سریع بازار" : "Oil | Market snapshot")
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

  const sections: string[] = [
    `${square} ${icon} <b><u>${escapeHtml(title)}</u></b>\n` +
      `📅 ${escapeHtml(dateTime(data.lastUpdated, lang, timeZone))} · ${escapeHtml(zoneLabel)} · ${QUALITY[shownQuality][lang]}`,
    ...(holiday.closed
      ? [marketHolidayBanner(lang, holidayMarket)]
      : [`<i>${escapeHtml(hook(type, data, lang, shownNews.length))}</i>`]),
  ];

  const dataPoints = data.dataPoints ?? [];
  const context = dataContext(dataPoints, lang, timeZone, holiday.closed);
  const cards = [
    ...dataPoints.map((datum) => datumCard(datum, lang, timeZone, context, holiday.closed)),
    ...data.metrics.map((metric) => metricCard(metric, lang)),
  ];
  const contextLine = dataContextLine(
    dataPoints, data.metrics, lang, timeZone, context, holiday.closed,
  );
  sections.push(
    `<b>${lang === "fa" ? "📊 عددهای مهم" : "📊 Key numbers"}</b>\n\n` +
      (cards.length
        ? `<blockquote>${cards.join("\n\n")}</blockquote>${contextLine ? `\n${contextLine}` : ""}`
        : (lang === "fa" ? "داده قابل اتکایی در دسترس نیست." : "No reliable market data is available.")),
  );

  if (data.economicEvents?.length) {
    const eventCards = data.economicEvents.slice(0, 4).map((event) => {
      const name = lang === "fa" && event.titleFa ? event.titleFa : event.title;
      const url = safeUrl(event.url);
      const source = displaySourceName(event.sourceName) || event.sourceName;
      const sourceText = url ? `<a href="${escapeHtml(url)}">${escapeHtml(source)}</a>` : escapeHtml(source);
      const figures: string[] = [];
      if (event.actual) figures.push(`${lang === "fa" ? "واقعی" : "Actual"} ${escapeHtml(event.actual)}`);
      if (event.provider !== "official" && event.forecast) figures.push(`${lang === "fa" ? "پیش‌بینی" : "Forecast"} ${escapeHtml(event.forecast)}`);
      if (event.previous) figures.push(`${lang === "fa" ? "قبلی" : "Previous"} ${escapeHtml(event.previous)}`);
      return `${IMPACT_LABEL[event.impact][lang]} · ${flag(event.currency)} ${escapeHtml(event.currency)} · ${escapeHtml(shortTime(event.startsAt, lang, timeZone))}\n` +
        `${escapeHtml(name)}${figures.length ? `\n${figures.join(" · ")}` : ""}\n${sourceText}`;
    });
    const official = data.economicEvents.some((e) => e.provider === "official");
    sections.push(
      `<b>${lang === "fa" ? "🗓 رویدادهای پیش‌رو" : "🗓 Upcoming events"}</b>\n\n` +
        `<blockquote expandable>${eventCards.join("\n\n")}</blockquote>` +
        (official ? `\n<i>${lang === "fa" ? "تقویم رسمی؛ بدون پیش‌بینی اجماع بازار" : "Official calendar; no consensus forecast"}</i>` : ""),
    );
  }

  if (data.summary) {
    sections.push(
      `<b>${lang === "fa" ? "📌 جمع‌بندی" : "📌 Overview"}</b>\n\n${escapeHtml(data.summary)}`,
    );
  }

  const newsCard = (item: NewsItem, index: number): string => {
    const headline = cleanHeadline(item.title, lang);
    const url = safeUrl(item.url);
    const topic = lang === "fa" && !/[\u0600-\u06ff]/.test(headline)
      ? `[${headlineTopicFa(item.title)}] `
      : "";
    const importance = (item.importance ?? 0) >= 5 || item.is_breaking ? "🔴 " : "";
    const source = displaySourceName(item.source_name) || sourceLabel(item.url);
    const time = item.published_at ? shortTime(item.published_at, lang, timeZone) : "";
    // Headline stays plain readable text; only the source name is the link.
    const sourceText = source
      ? (url ? `<a href="${escapeHtml(url)}">${escapeHtml(source)}</a>` : escapeHtml(source))
      : "";
    const meta = [sourceText, time ? `<i>${escapeHtml(time)}</i>` : ""]
      .filter(Boolean).join(" · ");
    const aiSummary = item.ai_summary && item.ai_origin !== "fallback"
      ? `\n🤖 ${escapeHtml(item.ai_summary)}`
      : "";
    return `${importance}${index + 1}. ${escapeHtml(topic + headline)}${aiSummary}` +
      (meta ? `\n${meta}` : "");
  };

  if (shownNews.length) {
    // One expandable text box for every headline. Telegram shows the first
    // lines before expansion, so the top items stay visible without making
    // the whole message huge.
    sections.push(
      `<b>${lang === "fa" ? "📰 مهم‌ترین خبرها" : "📰 Top headlines"}</b>\n\n` +
        `<blockquote expandable>${shownNews.map(newsCard).join("\n\n")}</blockquote>`,
    );
  } else {
    sections.push(
      `<b>${lang === "fa" ? "📰 مهم‌ترین خبرها" : "📰 Top headlines"}</b>\n\n` +
        (lang === "fa" ? "خبر تازه و مرتبطی پیدا نشد." : "No fresh relevant headlines were found."),
    );
  }

  const attributions = Array.from(new Set(data.attributions ?? [])).filter((attribution) => {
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
  const hashtags = lang === "fa"
    ? `${hashtagMarket} #اخبار_بازار #GMIB`
    : `${hashtagMarket} #MarketNews #GMIB`;
  const footer = [
    ...attributions.map((attribution) => `<i>${escapeHtml(attribution)}</i>`),
    `${square} <b>GMIB | ${lang === "fa" ? "اخبار بازار" : "Market News"}</b> · <i>${lang === "fa"
      ? "اطلاع‌رسانی است، نه توصیه خرید یا فروش"
      : "Information only, not buy/sell advice"}</i>`,
    hashtags,
  ].join("\n");
  sections.push(footer);
  return sections.join("\n\n");
}

export interface ReportButton { text: string; url?: string; callback_data?: string; }

/** Source/settings/share buttons. Donation is deliberately never included. */
export function buildReportButtons(input: {
  lang: "fa" | "en";
  dashboardUrl?: string;
  botUsername?: string;
  sourceUrl?: string;
}): ReportButton[][] {
  const buttons: ReportButton[] = [];
  const sourceUrl = safeUrl(input.sourceUrl);
  const dashboardUrl = safeUrl(input.dashboardUrl);
  if (sourceUrl) {
    buttons.push({ text: input.lang === "fa" ? "🔎 منبع" : "🔎 Source", url: sourceUrl });
  }
  if (dashboardUrl) {
    buttons.push({ text: input.lang === "fa" ? "⚙️ تنظیمات" : "⚙️ Settings", url: dashboardUrl });
  }
  const username = input.botUsername?.replace(/^@/, "").trim();
  if (username && /^[A-Za-z0-9_]{5,32}$/.test(username)) {
    const shareText = input.lang === "fa"
      ? "GMIB اخبار کریپتو، فارکس، طلا و نفت را رایگان به گروه یا کانالت می‌فرستد."
      : "GMIB sends free crypto, forex, gold, and oil updates to your group or channel.";
    buttons.push({
      text: input.lang === "fa" ? "↗️ اشتراک‌گذاری" : "↗️ Share",
      url: `https://t.me/share/url?url=${encodeURIComponent(`https://t.me/${username}`)}&text=${encodeURIComponent(shareText)}`,
    });
  }
  return buttons.length ? [buttons] : [];
}
