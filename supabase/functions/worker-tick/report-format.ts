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

export function flag(code: string): string {
  return FLAG[code.toUpperCase()] ?? "";
}

export function fmtChange(v: number | undefined): string {
  if (v === undefined || Number.isNaN(v)) return "";
  const sign = v >= 0 ? "+" : "";
  return `${sign}${v.toFixed(2)}%`;
}

export function formatReport(
  type: Market,
  data: ReportData,
  lang: "fa" | "en"
): string {
  const titles: Record<Market, { fa: string; en: string }> = {
    crypto: { fa: "گزارش صبح رمزارزها", en: "Crypto Morning Report" },
    forex: { fa: "گزارش صبح فارکس", en: "Forex Morning Report" },
    stocks: { fa: "گزارش سهام و شاخص‌های جهانی", en: "Global Stocks & Indices" },
    iranian: { fa: "گزارش بازارهای ایران", en: "Iranian Markets Report" },
    economy: { fa: "گزارش اقتصاد جهانی", en: "Global Economy Report" },
    commodities: { fa: "گزارش کالاها", en: "Commodities Report" },
  };

  const qualityLabel: Record<ReportData["dataQuality"], { fa: string; en: string }> = {
    live: { fa: "🟢 داده زنده", en: "🟢 Live data" },
    delayed: { fa: "🟡 داده با تأخیر", en: "🟡 Delayed data" },
    unavailable: { fa: "🔴 داده در دسترس نیست", en: "🔴 Data unavailable" },
  };

  const lines: string[] = [];
  lines.push(`📊 ${titles[type][lang]}`);
  lines.push("");
  lines.push(qualityLabel[data.dataQuality][lang]);
  lines.push("");

  if (data.metrics.length === 0 && data.dataQuality === "unavailable") {
    lines.push(lang === "fa" ? "داده قابل اعتمادی در دسترس نیست." : "No reliable data available.");
    lines.push("");
  }

  for (const m of data.metrics) {
    let line = `• ${m.label}: ${m.value}`;
    if (m.change) line += ` (${m.change})`;
    lines.push(line);
  }
  if (data.metrics.length > 0) lines.push("");

  if (data.summary) {
    lines.push(lang === "fa" ? "📌 خلاصه بازار:" : "📌 Market overview:");
    lines.push(data.summary);
    lines.push("");
  }

  if (data.news.length > 0) {
    lines.push(lang === "fa" ? "📰 اخبار مهم:" : "📰 Important news:");
    for (const n of data.news.slice(0, 5)) {
      lines.push(`- ${n.title}`);
      if (n.url) lines.push(`  ${n.url}`);
    }
    lines.push("");
  }

  lines.push(lang === "fa"
    ? `آخرین به‌روزرسانی: ${data.lastUpdated}`
    : `Last updated: ${data.lastUpdated}`);
  lines.push("GMIB");

  return lines.join("\n");
}
