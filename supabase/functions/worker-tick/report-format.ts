export type Market = "crypto" | "forex" | "stocks" | "iranian" | "economy" | "commodities";

export interface NewsItem {
  title: string;
  url: string;
  source_name?: string;
  published_at?: string;
  importance?: number;
}
export interface Metric {
  label: string;
  value: string;
  change?: string;
  quality?: "live" | "delayed" | "unavailable";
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
}
export interface ReportData {
  metrics: Metric[];
  news: NewsItem[];
  summary: string;
  dataQuality: "live" | "delayed" | "unavailable";
  lastUpdated: string;
  /** Chat timezone for all displayed times; defaults to Asia/Tehran. */
  timeZone?: string;
  /** Economic-calendar events (forex/economy), when a provider is enabled. */
  economicEvents?: EconomicEventItem[];
}

/** Per-market Telegram identity: color square + icon (Telegram has no font colors). */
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
function safeNewsUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch { return null; }
}
function sourceLabel(value: string | undefined): string {
  const safe = safeNewsUrl(value);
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
let previousMotivationIndex = -1;
const DAILY_LINES = [
  { fa: "با قدم‌های کوچک و پیوسته، می‌توان به نتیجه‌های بزرگ رسید.", en: "Small, consistent steps can lead to meaningful progress." },
  { fa: "آگاهی، صبر و انضباط سه همراه تصمیم‌های بهترند.", en: "Awareness, patience, and discipline support better decisions." },
  { fa: "هر روز فرصتی تازه برای یادگیری و بهتر عمل کردن است.", en: "Every day is a new chance to learn and act better." },
  { fa: "به‌جای عجله، روی فهم بهتر شرایط تمرکز کنیم.", en: "Choose understanding over haste." },
  { fa: "تصمیم خوب از اطلاعات درست و نگاه آرام شروع می‌شود.", en: "Good decisions begin with sound information and a clear mind." },
  { fa: "پیوستگی در مسیر، از شتاب‌زدگی مهم‌تر است.", en: "Consistency matters more than rushing." },
];
function reportDateTime(value: string, lang: "fa" | "en", timeZone = "Asia/Tehran"): string {
  const parsed = new Date(value.replace(" UTC", "Z").replace(" ", "T"));
  if (Number.isNaN(parsed.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", {
      timeZone, dateStyle: "medium", timeStyle: "short",
    }).format(parsed);
  } catch {
    return new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", {
      timeZone: "Asia/Tehran", dateStyle: "medium", timeStyle: "short",
    }).format(parsed);
  }
}
function eventTime(value: string, lang: "fa" | "en", timeZone: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", {
      timeZone, weekday: "short", hour: "2-digit", minute: "2-digit",
    }).format(parsed);
  } catch { return value; }
}
/** Deduplicate headlines by normalized title or URL, keeping the first. */
export function dedupeNews(news: NewsItem[]): NewsItem[] {
  const seen = new Set<string>();
  const result: NewsItem[] = [];
  for (const item of news) {
    const titleKey = item.title.trim().toLowerCase().replace(/\s+/g, " ");
    const urlKey = (item.url ?? "").trim().toLowerCase().replace(/\/$/, "");
    if (!titleKey || seen.has(`t:${titleKey}`) || (urlKey && seen.has(`u:${urlKey}`))) continue;
    seen.add(`t:${titleKey}`);
    if (urlKey) seen.add(`u:${urlKey}`);
    result.push(item);
  }
  return result;
}
function importanceLabel(importance: number | undefined, lang: "fa" | "en"): string {
  if (importance !== undefined && importance >= 4) return lang === "fa" ? "🔴 خیلی مهم" : "🔴 Critical";
  if (importance !== undefined && importance >= 3) return lang === "fa" ? "🟡 مهم" : "🟡 Important";
  if (importance !== undefined && importance <= 2) return lang === "fa" ? "📰 عادی" : "📰 General";
  return lang === "fa" ? "📰 خبر" : "📰 News";
}
const TITLES: Record<Market, { fa: string; en: string }> = {
  crypto: { fa: "گزارش روزانه بازار رمزارزها", en: "Daily Cryptocurrency Market Report" },
  forex: { fa: "گزارش روزانه بازار فارکس", en: "Daily Forex Market Report" },
  stocks: { fa: "گزارش بازار سهام و شاخص‌های جهانی", en: "Global Stocks & Indices Report" },
  iranian: { fa: "گزارش روزانه بازارهای ایران", en: "Daily Iranian Markets Report" },
  economy: { fa: "گزارش روزانه اقتصاد جهانی", en: "Daily Global Economy Report" },
  commodities: { fa: "گزارش طلا، نفت و کالاها", en: "Gold, Oil & Commodities Report" },
};
const LABELS: Record<string, { fa: string; en: string }> = {
  "ارزش کل بازار": { fa: "ارزش کل بازار", en: "Total market cap" },
  "غلبه BTC": { fa: "دامیننس بیت‌کوین", en: "Bitcoin dominance" },
  "غلبه ETH": { fa: "دامیننس اتریوم", en: "Ethereum dominance" },
  "24h volume": { fa: "حجم معاملات ۲۴ ساعته", en: "24h trading volume" },
  "تغییر ۲۴ ساعته بازار": { fa: "تغییر ۲۴ ساعته بازار", en: "24h market change" },
  "۱۰ ارز برتر": { fa: "۱۰ رمزارز برتر", en: "Top 10 cryptocurrencies" },
  "Top 10": { fa: "۱۰ رمزارز برتر", en: "Top 10 cryptocurrencies" },
  "بیشترین رشد": { fa: "بیشترین رشد", en: "Top gainers" },
  "Top gainers": { fa: "بیشترین رشد", en: "Top gainers" },
  "بیشترین افت": { fa: "بیشترین افت", en: "Top losers" },
  "Top losers": { fa: "بیشترین افت", en: "Top losers" },
  "دلار آمریکا (ریال)": { fa: "نرخ مرجع دلار آمریکا", en: "US dollar reference rate" },
  "USD/IRR": { fa: "نرخ مرجع دلار آمریکا", en: "USD/IRR reference rate" },
};
const SEP = "────────────────";
function section(lines: string[], heading: string) {
  lines.push(SEP, `<b>${escapeHtml(heading)}</b>`);
}
function metricLines(metric: Metric, lang: "fa" | "en"): string[] {
  const label = LABELS[metric.label]?.[lang] ?? metric.label;
  const value = metric.value || "—";
  const direction = metric.change?.trim().startsWith("-") ? "🔴" :
    metric.change?.trim().startsWith("+") ? "🟢" :
    metric.quality === "unavailable" ? "🔴" :
    metric.quality === "delayed" ? "🟡" : "🟢";
  const splitValues = ["۱۰ ارز برتر", "Top 10", "بیشترین رشد", "Top gainers", "بیشترین افت", "Top losers"].includes(metric.label)
    ? value.split(" | ").filter(Boolean)
    : [];
  if (splitValues.length) {
    return [`<b>${escapeHtml(label)}</b>`, ...splitValues.map((item) => {
      const isGain = /\+\s*\d/.test(item);
      const isLoss = /-\s*\d/.test(item);
      const mark = isGain ? "🟢" : isLoss ? "🔴" : "🟡";
      const clean = item.replace(/^\d+\.\s*/, "");
      return `${mark} <code>${escapeHtml(clean.replace(/\s+\+/g, "  +").replace(/\s+-/g, "  -"))}</code>`;
    })];
  }
  const suffix = metric.change ? `  ${escapeHtml(metric.change)}` : "";
  return [`${direction} <b>${escapeHtml(label)}</b>  <code>${escapeHtml(value)}${suffix}</code>`];
}
const IMPACT_LABEL: Record<EconomicEventItem["impact"], { fa: string; en: string }> = {
  high: { fa: "🔴 اثر بالا", en: "🔴 High" },
  medium: { fa: "🟠 اثر متوسط", en: "🟠 Medium" },
  low: { fa: "🟡 اثر کم", en: "🟡 Low" },
  holiday: { fa: "⚪ تعطیل", en: "⚪ Holiday" },
  unknown: { fa: "⚪ نامشخص", en: "⚪ Unknown" },
};

/** Telegram message limit is 4096 chars; keep a safety margin. */
export const TELEGRAM_MAX_CHARS = 3900;

export function formatReport(type: Market, data: ReportData, lang: "fa" | "en"): string {
  const news = dedupeNews(data.news);
  for (const newsLimit of [5, 4, 3, 2, 1, 0]) {
    const text = buildReport(type, { ...data, news }, lang, newsLimit);
    if (text.length <= TELEGRAM_MAX_CHARS) return text;
  }
  // Last resort: hard-trim on a line boundary so HTML tags stay balanced
  // (all dynamic text is escaped and tags never span lines here).
  const text = buildReport(type, { ...data, news: [] }, lang, 0);
  if (text.length <= TELEGRAM_MAX_CHARS) return text;
  const cut = text.slice(0, TELEGRAM_MAX_CHARS);
  return cut.slice(0, cut.lastIndexOf("\n"));
}

function buildReport(type: Market, data: ReportData, lang: "fa" | "en", newsLimit: number): string {
  const lines: string[] = [];
  const identity = MARKET_IDENTITY[type];
  const title = TITLES[type][lang];
  const timeZone = data.timeZone || "Asia/Tehran";
  const randomBytes = new Uint32Array(1);
  crypto.getRandomValues(randomBytes);
  const dailyIndex = previousMotivationIndex < 0
    ? randomBytes[0] % DAILY_LINES.length
    : (previousMotivationIndex + 1 + (randomBytes[0] % (DAILY_LINES.length - 1))) % DAILY_LINES.length;
  previousMotivationIndex = dailyIndex;
  const dailyLine = DAILY_LINES[dailyIndex][lang];
  const metricsHeading = lang === "fa" ? "📊 وضعیت بازار" : "📊 Market Snapshot";
  const newsHeading = lang === "fa" ? "📰 مهم‌ترین خبرها" : "📰 Key News";
  const quality = {
    live: lang === "fa" ? "🟢 داده زنده" : "🟢 Live data",
    delayed: lang === "fa" ? "🟡 داده با تأخیر" : "🟡 Delayed data",
    unavailable: lang === "fa" ? "🔴 داده در دسترس نیست" : "🔴 Data unavailable",
  };
  const noData = lang === "fa" ? "داده قابل اتکای بیشتری در دسترس نیست." : "No additional reliable market data is currently available.";
  const noNews = lang === "fa" ? "خبر تازه و مرتبطی در بازه بررسی‌شده ثبت نشده است." : "No recent relevant news was found in the checked period.";

  // Header: market color identity + title, then a one-line factual hook.
  lines.push(`${identity.square} ${identity.icon} <b><u>${escapeHtml(title)}</u></b>`);
  lines.push(`📅 ${escapeHtml(reportDateTime(data.lastUpdated, lang, timeZone))} · <code>${escapeHtml(timeZone)}</code>`);
  const hookParts = [quality[data.dataQuality]];
  if (data.metrics.length) {
    hookParts.push(lang === "fa" ? `${data.metrics.length} شاخص کلیدی` : `${data.metrics.length} key metrics`);
  }
  if (data.news.length) {
    hookParts.push(lang === "fa" ? `${Math.min(data.news.length, newsLimit || data.news.length)} خبر مهم` : `${Math.min(data.news.length, newsLimit || data.news.length)} key headlines`);
  }
  if (data.economicEvents?.length) {
    hookParts.push(lang === "fa" ? `${data.economicEvents.length} رویداد اقتصادی پیش‌رو` : `${data.economicEvents.length} upcoming economic events`);
  }
  lines.push(`<blockquote>${escapeHtml(hookParts.join(" · "))}</blockquote>`);

  if (type === "crypto") {
    const general = data.metrics.filter(m => !["۱۰ ارز برتر","Top 10","بیشترین رشد","Top gainers","بیشترین افت","Top losers"].includes(m.label));
    const top10 = data.metrics.find(m => ["۱۰ ارز برتر","Top 10"].includes(m.label));
    const gainers = data.metrics.find(m => ["بیشترین رشد","Top gainers"].includes(m.label));
    const losers = data.metrics.find(m => ["بیشترین افت","Top losers"].includes(m.label));
    section(lines, metricsHeading);
    if (general.length) for (const m of general) lines.push(...metricLines(m, lang));
    else lines.push(noData);
    // Long lists go in an expandable quote so the message stays scannable.
    if (top10) { section(lines, lang === "fa" ? "🏆 ۱۰ رمزارز برتر بر اساس ارزش بازار" : "🏆 Top 10 by market cap"); lines.push(`<blockquote expandable>${metricLines(top10, lang).slice(1).join("\n")}</blockquote>`); }
    if (gainers) { section(lines, lang === "fa" ? "🚀 بیشترین رشد ۲۴ ساعته" : "🚀 Top 24h gainers"); lines.push(...metricLines(gainers, lang).slice(1)); }
    if (losers) { section(lines, lang === "fa" ? "📉 بیشترین افت ۲۴ ساعته" : "📉 Top 24h losers"); lines.push(...metricLines(losers, lang).slice(1)); }
  } else {
    section(lines, metricsHeading);
    if (data.metrics.length) for (const m of data.metrics) lines.push(...metricLines(m, lang));
    else lines.push(noData);
  }

  if (data.economicEvents?.length) {
    section(lines, lang === "fa" ? "🗓 تقویم اقتصادی پیش‌رو" : "🗓 Upcoming Economic Calendar");
    for (const event of data.economicEvents) {
      const name = lang === "fa" && event.titleFa ? event.titleFa : event.title;
      const safeUrl = safeNewsUrl(event.url);
      const nameText = safeUrl ? `<a href="${escapeHtml(safeUrl)}">${escapeHtml(name)}</a>` : escapeHtml(name);
      lines.push(`${IMPACT_LABEL[event.impact][lang]} · ${flag(event.currency)} <b>${escapeHtml(event.currency)}</b> · <code>${escapeHtml(eventTime(event.startsAt, lang, timeZone))}</code>`);
      lines.push(`   ${nameText}`);
      const figures: string[] = [];
      if (event.actual) figures.push(`${lang === "fa" ? "واقعی" : "Actual"}: <code>${escapeHtml(event.actual)}</code>`);
      if (event.forecast) figures.push(`${lang === "fa" ? "پیش‌بینی" : "Forecast"}: <code>${escapeHtml(event.forecast)}</code>`);
      if (event.previous) figures.push(`${lang === "fa" ? "قبلی" : "Previous"}: <code>${escapeHtml(event.previous)}</code>`);
      if (figures.length) lines.push(`   ${figures.join(" · ")}`);
    }
    const provider = data.economicEvents[0]?.sourceName;
    if (provider) lines.push(`<i>${lang === "fa" ? "منبع تقویم" : "Calendar source"}: ${escapeHtml(provider)}</i>`);
  }

  if (data.summary) {
    section(lines, lang === "fa" ? "📌 جمع‌بندی بازار" : "📌 Market Overview");
    lines.push(escapeHtml(data.summary));
  }

  section(lines, newsHeading);
  const shown = data.news.slice(0, newsLimit);
  if (shown.length) {
    for (const n of shown) {
      const source = n.source_name || sourceLabel(n.url);
      const safeUrl = safeNewsUrl(n.url);
      const sourceText = source && safeUrl
        ? ` · <a href="${escapeHtml(safeUrl)}">${escapeHtml(source)}</a>`
        : source ? ` · ${escapeHtml(source)}` : "";
      const timeText = n.published_at
        ? ` · <code>${escapeHtml(eventTime(n.published_at, lang, timeZone))}</code>` : "";
      lines.push(`${importanceLabel(n.importance, lang)}  <b>${escapeHtml(n.title)}</b>${sourceText}${timeText}`);
    }
  } else lines.push(noNews);

  // Fact vs interpretation guardrail, stated once, briefly.
  lines.push(`<blockquote><i>${lang === "fa"
    ? "اعداد و خبرها «واقعیت» گزارش‌اند؛ اثر احتمالی بر بازار قطعی نیست و این پیام توصیه معاملاتی نیست."
    : "Numbers and headlines are the facts; any market impact is uncertain and this is not trading advice."}</i></blockquote>`);
  lines.push(SEP);
  lines.push(`${lang === "fa" ? "آخرین به‌روزرسانی" : "Last updated"}: ${escapeHtml(reportDateTime(data.lastUpdated, lang, timeZone))}`);
  lines.push(`${identity.square} <b>GMIB</b>`);
  lines.push("");
  lines.push(`💡 <i>${escapeHtml(dailyLine)}</i>`);
  return lines.join("\n");
}
