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
export interface ReportData {
  metrics: Metric[];
  news: NewsItem[];
  summary: string;
  dataQuality: "live" | "delayed" | "unavailable";
  lastUpdated: string;
}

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
function reportDateTime(value: string, lang: "fa" | "en"): string {
  const parsed = new Date(value.replace(" UTC", "Z").replace(" ", "T"));
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", {
    timeZone: "Asia/Tehran", dateStyle: "medium", timeStyle: "short",
  }).format(parsed);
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
export function formatReport(type: Market, data: ReportData, lang: "fa" | "en"): string {
  const lines: string[] = [];
  const title = TITLES[type][lang];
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
  lines.push(`📊 <b>${escapeHtml(title)}</b>`);
  lines.push(`📅 ${escapeHtml(reportDateTime(data.lastUpdated, lang))}`);
  lines.push("");
  lines.push(SEP, escapeHtml(quality[data.dataQuality]));
  if (type === "crypto") {
    const general = data.metrics.filter(m => !["۱۰ ارز برتر","Top 10","بیشترین رشد","Top gainers","بیشترین افت","Top losers"].includes(m.label));
    const top10 = data.metrics.find(m => ["۱۰ ارز برتر","Top 10"].includes(m.label));
    const gainers = data.metrics.find(m => ["بیشترین رشد","Top gainers"].includes(m.label));
    const losers = data.metrics.find(m => ["بیشترین افت","Top losers"].includes(m.label));
    section(lines, metricsHeading);
    if (general.length) for (const m of general) lines.push(...metricLines(m, lang));
    else lines.push(noData);
    if (top10) { section(lines, lang === "fa" ? "🏆 ۱۰ رمزارز برتر بر اساس ارزش بازار" : "🏆 Top 10 by market cap"); lines.push(...metricLines(top10, lang)); }
    if (gainers) { section(lines, lang === "fa" ? "🚀 بیشترین رشد ۲۴ ساعته" : "🚀 Top 24h gainers"); lines.push(...metricLines(gainers, lang)); }
    if (losers) { section(lines, lang === "fa" ? "📉 بیشترین افت ۲۴ ساعته" : "📉 Top 24h losers"); lines.push(...metricLines(losers, lang)); }
  } else {
    section(lines, metricsHeading);
    if (data.metrics.length) for (const m of data.metrics) lines.push(...metricLines(m, lang));
    else lines.push(noData);
  }
  if (data.summary) {
    section(lines, lang === "fa" ? "📌 جمع‌بندی بازار" : "📌 Market Overview");
    lines.push(escapeHtml(data.summary));
  }
  section(lines, newsHeading);
  if (data.news.length) {
    for (const n of data.news.slice(0, 5)) {
      const source = sourceLabel(n.url);
      const safeUrl = safeNewsUrl(n.url);
      const sourceText = source && safeUrl
        ? ` · <a href="${escapeHtml(safeUrl)}">${escapeHtml(source)}</a>`
        : "";
      lines.push(`${importanceLabel(n.importance, lang)}  ${escapeHtml(n.title)}${sourceText}`);
    }
  } else lines.push(noNews);
  lines.push(SEP);
  lines.push(`${lang === "fa" ? "آخرین به‌روزرسانی" : "Last updated"}: ${escapeHtml(reportDateTime(data.lastUpdated, lang))}`);
  lines.push("<b>GMIB</b>");
  lines.push("");
  lines.push(`💡 <i>${escapeHtml(dailyLine)}</i>`);
  return lines.join("\n");
}
