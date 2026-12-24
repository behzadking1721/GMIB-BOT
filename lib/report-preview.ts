import {
  formatReport,
  type Market,
  type ReportData,
} from "@/supabase/functions/worker-tick/report-format";

export type PreviewMarket = "crypto" | "forex" | "gold" | "oil";

const AS_OF = "2026-12-24T10:00:00Z";
const NEWS = [
  {
    title: "Bitcoin ETF inflows rise as investors return to crypto funds",
    summary: "Spot bitcoin funds recorded another day of net inflows, according to the issuer data cited in the report.",
    url: "https://example.com/crypto-etf",
    source_name: "CoinDesk RSS",
    published_at: "2026-12-24T09:30:00Z",
    importance: 4,
  },
  {
    title: "Federal Reserve officials signal patience on interest rate cuts",
    summary: "Policymakers said they want more inflation data before changing policy.",
    url: "https://example.com/fed-rates",
    source_name: "Reuters RSS",
    published_at: "2026-12-24T08:45:00Z",
    importance: 5,
  },
  {
    title: "Gold holds near record as dollar softens",
    url: "https://example.com/gold-dollar",
    source_name: "CNBC Economy RSS",
    published_at: "2026-12-24T08:10:00Z",
    importance: 3,
  },
  {
    title: "Oil traders watch inventories and holiday liquidity",
    url: "https://example.com/oil-inventories",
    source_name: "ForexLive RSS",
    published_at: "2026-12-24T07:40:00Z",
    importance: 3,
  },
  {
    title: "Dollar steadies before the next inflation release",
    url: "https://example.com/dollar-inflation",
    source_name: "Investing.com Forex RSS",
    published_at: "2026-12-24T07:05:00Z",
    importance: 3,
  },
];

const FIXTURES: Record<PreviewMarket, { market: Market; data: ReportData }> = {
  crypto: {
    market: "crypto",
    data: {
      metrics: [{
        label: "Top-100 market cap", labelFa: "ارزش ۱۰۰ ارز برتر", value: "$3.42T", quality: "live",
        source: "CoinGecko", asOf: AS_OF,
      }],
      dataPoints: [
        ["BTC", "بیت‌کوین BTC", "Bitcoin BTC", 97250, 2.4],
        ["ETH", "اتریوم ETH", "Ethereum ETH", 3420, 1.8],
        ["SOL", "سولانا SOL", "Solana SOL", 214.5, -0.7],
        ["XRP", "ریپل XRP", "XRP", 2.31, 0.9],
        ["BNB", "BNB", "BNB", 692, 0.4],
      ].map(([symbol, fa, en, value, changePct]) => ({
        symbol: String(symbol),
        label: { fa: String(fa), en: String(en) },
        value: Number(value), changePct: Number(changePct), unit: "USD",
        decimals: Number(value) < 10 ? 2 : 2,
        source: "CoinGecko", asOf: AS_OF, quality: "live" as const,
        note: { fa: "تغییر ۲۴ ساعته", en: "24h change" },
      })),
      mood: {
        fa: "در ۲۴ ساعت گذشته ۶۱ ارز از ۹۴ ارز برترِ غیراستیبل‌کوین مثبت بوده‌اند؛ یعنی بازار از نظر پهنا بیشتر سبز است.",
        en: "61 of the top 94 non-stablecoins rose over 24h, so market breadth is mostly green.",
      },
      news: NEWS, summary: "", dataQuality: "live", lastUpdated: AS_OF, marketHoliday: false,
      timeZone: "Asia/Tehran", attributions: ["Data provided by CoinGecko"],
    },
  },
  forex: {
    market: "forex",
    data: {
      metrics: [],
      dataPoints: [
        ["EURUSD", "یورو / دلار EUR/USD", "EUR/USD", 1.0842, 0.12, 4],
        ["GBPUSD", "پوند / دلار GBP/USD", "GBP/USD", 1.2695, -0.08, 4],
        ["USDJPY", "دلار / ین USD/JPY", "USD/JPY", 154.32, 0.21, 2],
        ["DXY", "شاخص دلار DXY (محاسباتی)", "Dollar index DXY (calculated)", 106.42, -0.1, 2],
      ].map(([symbol, fa, en, value, changePct, decimals]) => ({
        symbol: String(symbol), label: { fa: String(fa), en: String(en) },
        value: Number(value), changePct: Number(changePct), decimals: Number(decimals),
        source: symbol === "DXY" ? "ECB via Frankfurter; GMIB calculation" : "ECB via Frankfurter",
        dateOnly: true,
        asOf: "2026-12-23T15:00:00Z", quality: "delayed" as const,
        note: symbol === "DXY"
          ? { fa: "فرمول DXY روی نرخ مرجع ECB؛ شاخص رسمی ICE نیست", en: "DXY formula on ECB reference rates; not official ICE" }
          : { fa: "نرخ مرجع روزانه، نه قیمت لحظه‌ای", en: "daily reference rate, not a live quote" },
      })),
      news: NEWS.slice(1), summary: "", dataQuality: "delayed", lastUpdated: AS_OF, marketHoliday: false,
      timeZone: "Asia/Tehran", attributions: ["Source: ECB statistics via Frankfurter"],
    },
  },
  gold: {
    market: "commodities",
    data: {
      metrics: [],
      dataPoints: [{
        symbol: "XAUUSD", label: { fa: "طلای جهانی XAU/USD", en: "Gold XAU/USD" },
        value: 2648.3, changePct: null, unit: "USD/oz", decimals: 2,
        source: "Gold-API.com", asOf: AS_OF, quality: "live",
      }],
      news: NEWS.slice(1), summary: "", dataQuality: "live", lastUpdated: AS_OF, marketHoliday: false,
      timeZone: "Asia/Tehran", attributions: ["Gold price: Gold-API.com"],
    },
  },
  oil: {
    market: "commodities",
    data: {
      metrics: [],
      dataPoints: [
        {
          symbol: "BRENT", label: { fa: "نفت برنت", en: "Brent crude" },
          value: 73.84, changePct: 1.12, unit: "USD/bbl", decimals: 2,
          source: "U.S. EIA", dateOnly: true, asOf: "2026-12-22T00:00:00Z", quality: "delayed" as const,
          note: { fa: "قیمت اسپات روزانه، نه فیوچرز لحظه‌ای", en: "daily spot price, not live futures" },
        },
        {
          symbol: "WTI", label: { fa: "نفت WTI", en: "WTI crude" },
          value: 69.46, changePct: 0.94, unit: "USD/bbl", decimals: 2,
          source: "U.S. EIA", dateOnly: true, asOf: "2026-12-22T00:00:00Z", quality: "delayed" as const,
          note: { fa: "قیمت اسپات روزانه، نه فیوچرز لحظه‌ای", en: "daily spot price, not live futures" },
        },
      ],
      news: NEWS.slice(1), summary: "", dataQuality: "delayed", lastUpdated: AS_OF, marketHoliday: false,
      timeZone: "Asia/Tehran",
      attributions: ["Source: U.S. Energy Information Administration"],
    },
  },
};

export function reportPreviewText(market: PreviewMarket, lang: "fa" | "en"): string {
  const fixture = FIXTURES[market];
  return formatReport(fixture.market, fixture.data, lang);
}

/** Convert the trusted, fully escaped Telegram HTML to readable preview text. */
export function telegramHtmlToPreviewText(html: string): string {
  return html
    .replace(/<a href="[^"]*">/g, "")
    .replace(/<\/?(b|i|u|code|blockquote|a)(?:\s[^>]*)?>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}
