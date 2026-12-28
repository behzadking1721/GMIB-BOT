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
    ai_headline: "ورود پول به صندوق‌های بیت‌کوین بیشتر شد",
    ai_summary: "صندوق‌های نقدی بیت‌کوین یک روز دیگر هم ورود خالص پول داشتند.",
    ai_origin: "ai" as const,
    source_name: "CoinDesk RSS",
    published_at: "2026-12-24T09:30:00Z",
    importance: 4,
  },
  {
    title: "Federal Reserve officials signal patience on interest rate cuts",
    summary: "Policymakers said they want more inflation data before changing policy.",
    url: "https://example.com/fed-rates",
    ai_headline: "فدرال رزرو برای کاهش نرخ بهره عجله ندارد",
    ai_summary: "مقام‌های فدرال رزرو گفتند پیش از تغییر سیاست، داده‌های بیشتری از تورم می‌خواهند.",
    ai_origin: "ai" as const,
    source_name: "Reuters RSS",
    published_at: "2026-12-24T08:45:00Z",
    importance: 5,
  },
  {
    title: "Gold holds near record as dollar softens",
    url: "https://example.com/gold-dollar",
    ai_headline: "طلا نزدیک رکورد ماند و دلار کمی ضعیف شد",
    ai_summary: "ضعیف‌شدن دلار آمریکا از قیمت طلا حمایت کرد.",
    ai_origin: "ai" as const,
    source_name: "CNBC Economy RSS",
    published_at: "2026-12-24T08:10:00Z",
    importance: 3,
  },
  {
    title: "Oil traders watch inventories and holiday liquidity",
    url: "https://example.com/oil-inventories",
    ai_headline: "معامله‌گران نفت چشمشان به موجودی‌ها و نقدینگی تعطیلات است",
    ai_summary: "معامله‌گران منتظر آمار تازه موجودی نفت و برگشت نقدینگی بازارند.",
    ai_origin: "ai" as const,
    source_name: "ForexLive RSS",
    published_at: "2026-12-24T07:40:00Z",
    importance: 3,
  },
  {
    title: "Dollar steadies before the next inflation release",
    url: "https://example.com/dollar-inflation",
    ai_headline: "دلار پیش از انتشار داده تورم تقریباً ثابت ماند",
    ai_summary: "بازار پیش از داده تورم آمریکا حرکت بزرگی در دلار آمریکا ندید.",
    ai_origin: "ai" as const,
    source_name: "Investing.com Forex RSS",
    published_at: "2026-12-24T07:05:00Z",
    importance: 3,
  },
];

const CRYPTO_NEWS = [
  { title: "Bitcoin ETF inflows rise", url: "https://example.com/crypto-etf", ai_headline: "ورود پول به صندوق‌های بیت‌کوین بیشتر شد", ai_summary: "صندوق‌های نقدی بیت‌کوین یک روز دیگر هم ورود خالص پول داشتند.", ai_origin: "ai" as const, source_name: "CoinDesk RSS", published_at: "2026-12-24T09:30:00Z", importance: 5 },
  { title: "Ethereum staking demand grows", url: "https://example.com/eth-staking", ai_headline: "تقاضا برای استیکینگ اتریوم بیشتر شد", ai_summary: "سرمایه‌گذاران بیشتری اتریومشان را برای دریافت پاداش قفل کردند.", ai_origin: "ai" as const, source_name: "Cointelegraph RSS", published_at: "2026-12-24T08:45:00Z", importance: 4 },
  { title: "Solana network activity climbs", url: "https://example.com/solana-activity", ai_headline: "فعالیت شبکه سولانا بالا رفت", ai_summary: "", ai_origin: "ai" as const, source_name: "Decrypt RSS", published_at: "2026-12-24T08:10:00Z", importance: 3 },
  { title: "Stablecoin supply expands", url: "https://example.com/stablecoin-supply", ai_headline: "عرضه استیبل‌کوین‌ها بیشتر شد", ai_summary: "", ai_origin: "ai" as const, source_name: "The Block RSS", published_at: "2026-12-24T07:40:00Z", importance: 3 },
  { title: "Crypto traders watch Fed signals", url: "https://example.com/crypto-fed", ai_headline: "تریدرهای کریپتو چشمشان به پیام‌های فدرال رزرو است", ai_summary: "", ai_origin: "ai" as const, source_name: "Reuters RSS", published_at: "2026-12-24T07:05:00Z", importance: 3 },
];

const FIXTURES: Record<PreviewMarket, { market: Market; data: ReportData }> = {
  crypto: {
    market: "crypto",
    data: {
      metrics: [{
        label: "Top-100 market cap", labelFa: "ارزش بازار ارزهای برترِ بدون استیبل‌کوین", value: "$3.42T", quality: "live",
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
        fa: "بازار امروز بیشتر سبزه؛ از ۹۴ ارز برترِ بدون استیبل‌کوین، ۶۱ ارز در ۲۴ ساعت گذشته مثبت بودن.",
        en: "61 of the top 94 non-stablecoins rose over 24h, so market breadth is mostly green.",
      },
      news: CRYPTO_NEWS, summary: "", dataQuality: "live", lastUpdated: AS_OF, marketHoliday: false,
      timeZone: "Asia/Tehran", attributions: ["Data provided by CoinGecko"],
    },
  },
  forex: {
    market: "forex",
    data: {
      metrics: [],
      dataPoints: [
        { symbol: "USDIRR", label: { fa: "دلار", en: "Dollar" }, value: 1_400_000, changePct: 0.4, unit: "IRR", decimals: 0, source: "ExchangeRate-API", asOf: AS_OF, quality: "delayed" as const },
        { symbol: "XAUUSD", label: { fa: "طلا", en: "Gold" }, value: 2648.3, changePct: 0.8, unit: "USD/oz", decimals: 2, source: "Gold-API.com", asOf: AS_OF, quality: "live" as const },
        { symbol: "XAGUSD", label: { fa: "نقره", en: "Silver" }, value: 31.2, changePct: -0.6, unit: "USD/oz", decimals: 2, source: "Gold-API.com", asOf: AS_OF, quality: "live" as const },
        { symbol: "BTC", label: { fa: "بیت‌کوین", en: "Bitcoin" }, value: 97250, changePct: 2.4, unit: "USD", decimals: 2, source: "CoinGecko", asOf: AS_OF, quality: "live" as const },
        { symbol: "ETH", label: { fa: "اتریوم", en: "Ethereum" }, value: 3420, changePct: -1.8, unit: "USD", decimals: 2, source: "CoinGecko", asOf: AS_OF, quality: "live" as const },
        { symbol: "BRENT", label: { fa: "نفت برنت", en: "Brent" }, value: 73.84, changePct: 1.12, unit: "USD/bbl", decimals: 2, source: "U.S. EIA", asOf: AS_OF, quality: "delayed" as const },
      ],
      news: NEWS.slice(1), summary: "", dataQuality: "delayed", lastUpdated: AS_OF, marketHoliday: false,
      timeZone: "Asia/Tehran", attributions: [],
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
