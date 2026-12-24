import {
  cleanHeadline, formatNumber, headlineTopicFa, rankAndDedupeNews,
  type DataQuality, type MarketDatum, type RankableNews,
} from "./market-data.ts";
import { escapeTelegramHtml, type BotLinks } from "./onboarding.ts";

// Pure ordinary-user private-chat helpers. Network, Telegram, and database
// access stay in telegram-webhook/worker-tick so this module is unit-testable.

export type PrivateLang = "fa" | "en";
export type PrivateMarket = "crypto" | "forex" | "gold" | "oil" | "economy";
export type PrivateReportMarket = "crypto" | "forex" | "commodities" | "economy";
export type PrivateView = "price" | "news" | "market";

export const PRIVATE_MARKETS: PrivateMarket[] = ["crypto", "forex", "gold", "oil", "economy"];
export const PRIVATE_TIMEZONES = [
  "Asia/Tehran", "UTC", "Europe/London", "America/New_York", "Asia/Dubai",
] as const;

export const PRIVATE_MARKET_LABELS: Record<PrivateMarket, {
  fa: string; en: string; square: string; icon: string; hashtagFa: string; hashtagEn: string;
}> = {
  crypto: { fa: "کریپتو", en: "Crypto", square: "🟧", icon: "₿", hashtagFa: "#کریپتو", hashtagEn: "#Crypto" },
  forex: { fa: "فارکس", en: "Forex", square: "🟦", icon: "💱", hashtagFa: "#فارکس", hashtagEn: "#Forex" },
  gold: { fa: "طلا", en: "Gold", square: "🟨", icon: "🥇", hashtagFa: "#طلا", hashtagEn: "#Gold" },
  oil: { fa: "نفت", en: "Oil", square: "🟫", icon: "🛢️", hashtagFa: "#نفت", hashtagEn: "#Oil" },
  economy: { fa: "اقتصاد", en: "Economy", square: "🟪", icon: "🌍", hashtagFa: "#اقتصاد", hashtagEn: "#Economy" },
};

export interface PrivatePreferences {
  language: PrivateLang;
  timezone: string;
  favoriteMarket: PrivateMarket;
}

export const DEFAULT_PRIVATE_PREFERENCES: PrivatePreferences = {
  language: "fa",
  timezone: "Asia/Tehran",
  favoriteMarket: "crypto",
};

export function normalizePrivatePreferences(
  raw: unknown,
  telegramLanguageCode?: string,
): PrivatePreferences {
  const row = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const language = row.language === "en" || row.language === "fa"
    ? row.language
    : telegramLanguageCode?.toLowerCase().startsWith("fa") ? "fa"
    : telegramLanguageCode ? "en" : "fa";
  const timezone = typeof row.timezone === "string" && row.timezone.trim()
    ? row.timezone.trim()
    : DEFAULT_PRIVATE_PREFERENCES.timezone;
  const favorite = typeof row.favorite_market === "string"
    ? row.favorite_market
    : typeof row.favoriteMarket === "string" ? row.favoriteMarket : "";
  return {
    language,
    timezone,
    favoriteMarket: isPrivateMarket(favorite) ? favorite : "crypto",
  };
}

export function isPrivateMarket(value: unknown): value is PrivateMarket {
  return typeof value === "string" && (PRIVATE_MARKETS as string[]).includes(value);
}

export function reportMarketForPrivate(market: PrivateMarket): PrivateReportMarket {
  return market === "gold" || market === "oil" ? "commodities" : market;
}

const MARKET_ALIASES: Record<string, PrivateMarket> = {
  crypto: "crypto", cryptocurrency: "crypto", bitcoin: "crypto", btc: "crypto",
  "کریپتو": "crypto", "رمزارز": "crypto", "بیت‌کوین": "crypto", "بیت کوین": "crypto",
  forex: "forex", fx: "forex", currency: "forex", "فارکس": "forex", "ارز": "forex",
  gold: "gold", xau: "gold", xauusd: "gold", "طلا": "gold", "طلای جهانی": "gold",
  oil: "oil", brent: "oil", wti: "oil", crude: "oil", "نفت": "oil",
  economy: "economy", economic: "economy", macro: "economy", "اقتصاد": "economy",
  commodities: "gold", commodity: "gold",
};

export function parsePrivateMarket(value: string | undefined | null): PrivateMarket | null {
  if (!value) return null;
  const key = value.trim().toLowerCase().replace(/_/g, " ");
  return MARKET_ALIASES[key] ?? (isPrivateMarket(key) ? key : null);
}

export interface PrivateAsset {
  symbol: string;
  market: PrivateMarket;
  label: { fa: string; en: string };
}

export const PRIVATE_ASSETS: PrivateAsset[] = [
  { symbol: "BTC", market: "crypto", label: { fa: "بیت‌کوین BTC", en: "Bitcoin BTC" } },
  { symbol: "ETH", market: "crypto", label: { fa: "اتریوم ETH", en: "Ethereum ETH" } },
  { symbol: "SOL", market: "crypto", label: { fa: "سولانا SOL", en: "Solana SOL" } },
  { symbol: "XRP", market: "crypto", label: { fa: "ریپل XRP", en: "XRP" } },
  { symbol: "BNB", market: "crypto", label: { fa: "BNB", en: "BNB" } },
  { symbol: "DOGE", market: "crypto", label: { fa: "دوج‌کوین DOGE", en: "Dogecoin DOGE" } },
  { symbol: "ADA", market: "crypto", label: { fa: "کاردانو ADA", en: "Cardano ADA" } },
  { symbol: "LINK", market: "crypto", label: { fa: "چین‌لینک LINK", en: "Chainlink LINK" } },
  { symbol: "AVAX", market: "crypto", label: { fa: "آوالانچ AVAX", en: "Avalanche AVAX" } },
  { symbol: "DOT", market: "crypto", label: { fa: "پولکادات DOT", en: "Polkadot DOT" } },
  { symbol: "EURUSD", market: "forex", label: { fa: "EUR/USD", en: "EUR/USD" } },
  { symbol: "GBPUSD", market: "forex", label: { fa: "GBP/USD", en: "GBP/USD" } },
  { symbol: "USDJPY", market: "forex", label: { fa: "USD/JPY", en: "USD/JPY" } },
  { symbol: "DXY", market: "forex", label: { fa: "شاخص دلار DXY", en: "Dollar index DXY" } },
  { symbol: "USDCHF", market: "forex", label: { fa: "USD/CHF", en: "USD/CHF" } },
  { symbol: "AUDUSD", market: "forex", label: { fa: "AUD/USD", en: "AUD/USD" } },
  { symbol: "USDCAD", market: "forex", label: { fa: "USD/CAD", en: "USD/CAD" } },
  { symbol: "NZDUSD", market: "forex", label: { fa: "NZD/USD", en: "NZD/USD" } },
  { symbol: "XAUUSD", market: "gold", label: { fa: "طلای جهانی XAU/USD", en: "Gold XAU/USD" } },
  { symbol: "BRENT", market: "oil", label: { fa: "نفت برنت", en: "Brent crude" } },
  { symbol: "WTI", market: "oil", label: { fa: "نفت WTI", en: "WTI crude" } },
];

const ASSET_ALIASES: Record<string, string> = {
  bitcoin: "BTC", "بیت‌کوین": "BTC", "بیت کوین": "BTC",
  ethereum: "ETH", ether: "ETH", "اتریوم": "ETH",
  solana: "SOL", "سولانا": "SOL", ripple: "XRP", "ریپل": "XRP",
  dogecoin: "DOGE", cardano: "ADA", chainlink: "LINK", avalanche: "AVAX", polkadot: "DOT",
  "eur/usd": "EURUSD", euro: "EURUSD", "یورو": "EURUSD",
  "gbp/usd": "GBPUSD", pound: "GBPUSD", "پوند": "GBPUSD",
  "usd/jpy": "USDJPY", yen: "USDJPY", "ین": "USDJPY",
  dollarindex: "DXY", "dollar index": "DXY", "شاخص دلار": "DXY",
  "usd/chf": "USDCHF", "aud/usd": "AUDUSD", "usd/cad": "USDCAD", "nzd/usd": "NZDUSD",
  gold: "XAUUSD", xau: "XAUUSD", "xau/usd": "XAUUSD", "طلا": "XAUUSD",
  oil: "BRENT", crude: "BRENT", "نفت": "BRENT",
};

export function parsePrivateAsset(value: string | undefined | null): PrivateAsset | null {
  if (!value) return null;
  const raw = value.trim();
  const key = raw.toLowerCase();
  const compact = key.replace(/[\s/_-]+/g, "");
  const symbol = ASSET_ALIASES[key] ?? ASSET_ALIASES[compact] ?? compact.toUpperCase();
  return PRIVATE_ASSETS.find((asset) => asset.symbol === symbol) ?? null;
}

export type PrivateCommand =
  | { kind: "menu"; payload?: string }
  | { kind: "help" }
  | { kind: "price"; asset?: PrivateAsset; market?: PrivateMarket; invalid?: string }
  | { kind: "news"; market?: PrivateMarket; invalid?: string }
  | { kind: "calendar" }
  | { kind: "markets"; market?: PrivateMarket; invalid?: string }
  | { kind: "language"; language?: PrivateLang }
  | { kind: "timezone"; timezone?: string }
  | { kind: "add" }
  | { kind: "share" }
  | { kind: "ask"; question?: string }
  | { kind: "support" }
  | { kind: "paysupport" }
  | { kind: "terms" }
  | { kind: "cancel" }
  | { kind: "unknown"; text: string };

export function parsePrivateCommand(text: string): PrivateCommand {
  const trimmed = text.trim();
  const match = /^\/([a-z_]+)(?:@[A-Za-z0-9_]+)?(?:\s+(.+))?$/i.exec(trimmed);
  if (!match) {
    const asset = parsePrivateAsset(trimmed);
    if (asset) return { kind: "price", asset, market: asset.market };
    const market = parsePrivateMarket(trimmed);
    if (market) return { kind: "markets", market };
    return { kind: "unknown", text: trimmed };
  }
  const command = match[1].toLowerCase();
  const arg = (match[2] ?? "").trim();
  switch (command) {
    case "start":
    case "menu":
      return { kind: "menu", payload: arg || undefined };
    case "help":
      return { kind: "help" };
    case "price":
    case "prices": {
      if (!arg) return { kind: "price" };
      const asset = parsePrivateAsset(arg);
      if (asset) return { kind: "price", asset, market: asset.market };
      const market = parsePrivateMarket(arg);
      if (market && market !== "economy") return { kind: "price", market };
      return { kind: "price", invalid: arg };
    }
    case "news": {
      if (!arg) return { kind: "news" };
      const asset = parsePrivateAsset(arg);
      if (asset) return { kind: "news", market: asset.market };
      const market = parsePrivateMarket(arg);
      return market ? { kind: "news", market } : { kind: "news", invalid: arg };
    }
    case "calendar":
    case "events":
      return { kind: "calendar" };
    case "markets":
    case "market": {
      if (!arg) return { kind: "markets" };
      const market = parsePrivateMarket(arg);
      return market ? { kind: "markets", market } : { kind: "markets", invalid: arg };
    }
    case "language":
    case "lang":
      return { kind: "language", language: arg === "fa" || arg === "en" ? arg : undefined };
    case "timezone":
    case "tz":
      return { kind: "timezone", timezone: arg || undefined };
    case "add":
      return { kind: "add" };
    case "share":
      return { kind: "share" };
    case "ask":
    case "ai":
      return { kind: "ask", question: arg || undefined };
    case "support":
    case "donate":
      return { kind: "support" };
    case "paysupport":
      return { kind: "paysupport" };
    case "terms":
      return { kind: "terms" };
    case "cancel":
      return { kind: "cancel" };
    default:
      return { kind: "unknown", text: trimmed };
  }
}

export type PrivateCallback =
  | { action: "menu" | "help" | "calendar" | "add" | "share" | "language" | "markets" | "ask" }
  | { action: "why"; newsId: string }
  | { action: "prices" | "news"; market?: PrivateMarket }
  | { action: "price"; asset: string }
  | { action: "market"; market: PrivateMarket }
  | { action: "favorite"; market: PrivateMarket }
  | { action: "setlang"; language: PrivateLang }
  | { action: "settz"; timezone: string };

export function buildPrivateCallback(callback: PrivateCallback): string {
  switch (callback.action) {
    case "prices":
    case "news":
      return callback.market ? `pv:${callback.action}:${callback.market}` : `pv:${callback.action}`;
    case "price":
      return `pv:price:${callback.asset}`;
    case "why":
      return `pv:why:${callback.newsId}`;
    case "market":
    case "favorite":
      return `pv:${callback.action}:${callback.market}`;
    case "setlang":
      return `pv:setlang:${callback.language}`;
    case "settz":
      return `pv:settz:${callback.timezone}`;
    default:
      return `pv:${callback.action}`;
  }
}

export function parsePrivateCallback(data: unknown): PrivateCallback | null {
  if (typeof data !== "string" || data.length > 64) return null;
  const parts = data.split(":");
  if (parts[0] !== "pv" || parts.length < 2 || parts.length > 3) return null;
  const action = parts[1];
  const value = parts.slice(2).join(":");
  if (["menu", "help", "calendar", "add", "share", "language", "markets", "ask"].includes(action)) {
    return value ? null : { action } as PrivateCallback;
  }
  if (action === "prices" || action === "news") {
    if (!value) return { action };
    return isPrivateMarket(value) && !(action === "prices" && value === "economy")
      ? { action, market: value }
      : null;
  }
  if (action === "why") {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
      ? { action, newsId: value }
      : null;
  }
  if (action === "price") {
    const asset = PRIVATE_ASSETS.find((item) => item.symbol === value);
    return asset ? { action, asset: asset.symbol } : null;
  }
  if (action === "market" || action === "favorite") {
    return isPrivateMarket(value) ? { action, market: value } : null;
  }
  if (action === "setlang") {
    return value === "fa" || value === "en" ? { action, language: value } : null;
  }
  if (action === "settz") {
    return (PRIVATE_TIMEZONES as readonly string[]).includes(value)
      ? { action, timezone: value }
      : null;
  }
  return null;
}

export interface PrivateButton {
  text: string;
  callback_data?: string;
  url?: string;
}

function button(text: string, callback: PrivateCallback): PrivateButton {
  return { text, callback_data: buildPrivateCallback(callback) };
}

export function privateMenuText(lang: PrivateLang, favorite: PrivateMarket = "crypto"): string {
  const fav = PRIVATE_MARKET_LABELS[favorite];
  return lang === "en"
    ? [
        "<b>👋 GMIB | Market News</b>",
        "Prices, key headlines, and the economic calendar — short, sourced, and free.",
        `Your favorite market: ${fav.square} <b>${fav.en}</b>. Choose below or send <code>/price BTC</code>.`,
        "<i>Information only, not buy/sell advice.</i>",
      ].join("\n\n")
    : [
        "<b>👋 GMIB | اخبار بازار</b>",
        "قیمت، مهم‌ترین خبرها و تقویم اقتصادی؛ کوتاه، با منبع و رایگان.",
        `بازار محبوبت: ${fav.square} <b>${fav.fa}</b>. از دکمه‌ها انتخاب کن یا بفرست: <code>/price BTC</code>`,
        "<i>اطلاع‌رسانی است، نه توصیه خرید یا فروش.</i>",
      ].join("\n\n");
}

export function privateMenuKeyboard(
  lang: PrivateLang,
  links: BotLinks | null,
  dashboardUrl: string,
  options: { supportAvailable?: boolean } = {},
): PrivateButton[][] {
  const fa = lang === "fa";
  const keyboard: PrivateButton[][] = [
    [
      button(fa ? "💹 قیمت‌ها" : "💹 Prices", { action: "prices" }),
      button(fa ? "📰 خبرها" : "📰 News", { action: "news" }),
    ],
    [
      button(fa ? "🗓 تقویم اقتصادی" : "🗓 Economic calendar", { action: "calendar" }),
      button(fa ? "📊 بازارها" : "📊 Markets", { action: "markets" }),
    ],
    [button(fa ? "🤖 از GMIB بپرس" : "🤖 Ask GMIB", { action: "ask" })],
  ];
  if (links) {
    keyboard.push([
      { text: fa ? "➕ افزودن به گروه" : "➕ Add to group", url: links.addToGroup },
      { text: fa ? "📣 افزودن به کانال" : "📣 Add to channel", url: links.addToChannel },
    ]);
    keyboard.push([{ text: fa ? "🔗 اشتراک‌گذاری GMIB" : "🔗 Share GMIB", url: links.share }]);
  } else {
    keyboard.push([
      button(fa ? "➕ افزودن GMIB" : "➕ Add GMIB", { action: "add" }),
      button(fa ? "🔗 اشتراک‌گذاری" : "🔗 Share", { action: "share" }),
    ]);
  }
  keyboard.push([
    button(fa ? "🌐 زبان و ساعت" : "🌐 Language & time", { action: "language" }),
    button(fa ? "❓ راهنما" : "❓ Help", { action: "help" }),
  ]);
  if (options.supportAvailable !== false) {
    keyboard.push([{
      text: fa ? "⭐ حمایت داوطلبانه از GMIB" : "⭐ Support GMIB voluntarily",
      callback_data: "dn:menu",
    }]);
  }
  keyboard.push([{ text: fa ? "⚙️ داشبورد مدیرها" : "⚙️ Admin dashboard", url: dashboardUrl }]);
  return keyboard;
}

export function privateBackKeyboard(lang: PrivateLang): PrivateButton[][] {
  return [[button(lang === "fa" ? "⬅️ منوی اصلی" : "⬅️ Main menu", { action: "menu" })]];
}

export function privateMarketKeyboard(
  lang: PrivateLang,
  action: "prices" | "news" | "market",
  favorite: PrivateMarket,
): PrivateButton[][] {
  const markets = PRIVATE_MARKETS.filter((market) => action !== "prices" || market !== "economy");
  const rows: PrivateButton[][] = [];
  for (let i = 0; i < markets.length; i += 2) {
    rows.push(markets.slice(i, i + 2).map((market) => {
      const label = PRIVATE_MARKET_LABELS[market];
      const star = market === favorite ? "⭐ " : "";
      const callback: PrivateCallback = action === "market"
        ? { action: "market", market }
        : { action, market };
      return button(`${star}${label.square} ${label[lang]}`, callback);
    }));
  }
  rows.push(privateBackKeyboard(lang)[0]);
  return rows;
}

export function privateAssetKeyboard(lang: PrivateLang, market: PrivateMarket): PrivateButton[][] {
  const assets = PRIVATE_ASSETS.filter((asset) => asset.market === market);
  const rows: PrivateButton[][] = [];
  for (let i = 0; i < assets.length; i += 2) {
    rows.push(assets.slice(i, i + 2).map((asset) =>
      button(asset.label[lang], { action: "price", asset: asset.symbol })));
  }
  rows.push([
    button(lang === "fa" ? "📊 همه قیمت‌های بازار" : "📊 All market prices", { action: "prices", market }),
  ]);
  rows.push(privateBackKeyboard(lang)[0]);
  return rows;
}

export function privateLanguageKeyboard(
  lang: PrivateLang,
  timezone: string,
): PrivateButton[][] {
  return [
    [
      button(`${lang === "fa" ? "✅ " : ""}فارسی`, { action: "setlang", language: "fa" }),
      button(`${lang === "en" ? "✅ " : ""}English`, { action: "setlang", language: "en" }),
    ],
    ...PRIVATE_TIMEZONES.map((zone) => [
      button(`${zone === timezone ? "✅ " : "🕒 "}${zone}`, { action: "settz", timezone: zone }),
    ]),
    privateBackKeyboard(lang)[0],
  ];
}

export function privateHelpText(lang: PrivateLang): string {
  return lang === "en"
    ? [
        "<b>❓ GMIB help</b>",
        "<blockquote>/price BTC — one price\n/price crypto — market prices\n/news forex — top headlines\n/ask why is gold moving? — grounded answer\n/calendar — upcoming official events\n/markets — choose a market\n/language fa|en — language\n/timezone Asia/Tehran — timezone\n/support — voluntary support\n/paysupport — payment help and refunds\n/terms — support terms</blockquote>",
        "You can also send an asset name such as <b>BTC</b>, <b>gold</b>, or <b>EUR/USD</b>.",
        "Group/channel admins configure automatic reports from the setup message or dashboard. Ordinary members use this private chat so groups stay uncluttered.",
        "<i>No signals or buy/sell advice.</i>",
      ].join("\n\n")
    : [
        "<b>❓ راهنمای GMIB</b>",
        "<blockquote>/price BTC — قیمت یک دارایی\n/price crypto — قیمت‌های بازار\n/news forex — مهم‌ترین خبرها\n/ask چرا طلا حرکت کرده؟ — پاسخ با منبع\n/calendar — رویدادهای رسمی پیش‌رو\n/markets — انتخاب بازار\n/language fa|en — زبان\n/timezone Asia/Tehran — منطقه زمانی\n/support — حمایت داوطلبانه\n/paysupport — پشتیبانی پرداخت و بازپرداخت\n/terms — شرایط حمایت</blockquote>",
        "می‌توانی فقط اسم دارایی را هم بفرستی؛ مثل <b>BTC</b>، <b>طلا</b> یا <b>EUR/USD</b>.",
        "مدیر گروه/کانال گزارش خودکار را از پیام راه‌اندازی یا داشبورد تنظیم می‌کند. اعضای عادی از همین چت خصوصی استفاده می‌کنند تا گروه شلوغ نشود.",
        "<i>سیگنال یا توصیه خرید و فروش نمی‌دهیم.</i>",
      ].join("\n\n");
}

export function privateGroupRedirectText(lang: PrivateLang): string {
  return lang === "en"
    ? "💬 To keep this group uncluttered, ask GMIB privately for prices, news, and the calendar."
    : "💬 برای اینکه گروه شلوغ نشود، قیمت، خبر و تقویم را در چت خصوصی GMIB بگیر.";
}

const QUALITY: Record<DataQuality, { fa: string; en: string }> = {
  live: { fa: "🟢 زنده", en: "🟢 Live" },
  delayed: { fa: "🟡 با تأخیر", en: "🟡 Delayed" },
  unavailable: { fa: "🔴 در دسترس نیست", en: "🔴 Unavailable" },
};

function safeHttpsUrl(value: string | undefined | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function displayPrivateSourceName(value: string | undefined | null): string {
  let name = (value ?? "").trim();
  while (/(?:[\s\-–—|:·]+)(?:rss|atom|feed|xml)$/i.test(name)) {
    name = name.replace(/(?:[\s\-–—|:·]+)(?:rss|atom|feed|xml)$/i, "").trim();
  }
  return /^(?:rss|atom|feed|xml)$/i.test(name) ? "" : name;
}

function formatPrivateTime(
  value: string | null | undefined,
  lang: PrivateLang,
  timezone: string,
  dateOnly = false,
): string {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", dateOnly
      ? { timeZone: "UTC", day: "numeric", month: "short" }
      : { timeZone: timezone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
    ).format(parsed);
  } catch {
    return value;
  }
}

function privateFooter(market: PrivateMarket, lang: PrivateLang): string {
  const label = PRIVATE_MARKET_LABELS[market];
  const hashtags = lang === "fa"
    ? `${label.hashtagFa} #اخبار_بازار #GMIB`
    : `${label.hashtagEn} #MarketNews #GMIB`;
  return `${label.square} <b>GMIB | ${lang === "fa" ? "اخبار بازار" : "Market News"}</b> · ` +
    `<i>${lang === "fa" ? "اطلاع‌رسانی است، نه توصیه خرید یا فروش" : "Information only, not buy/sell advice"}</i>\n${hashtags}`;
}

function direction(changePct: number | null): string {
  if (changePct === null || !Number.isFinite(changePct)) return "⚪";
  if (changePct > 0.005) return "🟢";
  if (changePct < -0.005) return "🔴";
  return "⚪";
}

export function formatPrivatePrices(args: {
  market: PrivateMarket;
  points: MarketDatum[];
  lang: PrivateLang;
  timezone: string;
  attributions?: string[];
}): string {
  const { market, points, lang, timezone } = args;
  const label = PRIVATE_MARKET_LABELS[market];
  const title = lang === "fa" ? `قیمت‌های ${label.fa}` : `${label.en} prices`;
  const cards = points.map((point) => {
    const asset = PRIVATE_ASSETS.find((item) => item.symbol === point.symbol.toUpperCase());
    const name = asset?.label[lang] ?? point.label[lang];
    if (point.value === null || point.quality === "unavailable") {
      return `⚪ ${escapeTelegramHtml(name)} · ${lang === "fa" ? "داده تازه در دسترس نیست" : "Fresh data unavailable"}`;
    }
    const change = point.changePct === null || !Number.isFinite(point.changePct)
      ? ""
      : ` ${point.changePct > 0.005 ? "▲" : point.changePct < -0.005 ? "▼" : "●"} ${point.changePct >= 0 ? "+" : ""}${point.changePct.toFixed(2)}%`;
    const unit = point.unit ? ` ${point.unit}` : "";
    return `${direction(point.changePct)} ${escapeTelegramHtml(name)} ${escapeTelegramHtml(formatNumber(point.value, point.decimals ?? 2) + unit)}${escapeTelegramHtml(change)}`;
  });
  const sources = Array.from(new Set(points.map((point) => point.source).filter(Boolean)));
  const qualities = Array.from(new Set(points.map((point) => point.quality)));
  const times = Array.from(new Set(points
    .map((point) => formatPrivateTime(point.asOf, lang, timezone, point.dateOnly))
    .filter(Boolean)));
  const notes = Array.from(new Set(points.map((point) => point.note?.[lang] ?? "").filter(Boolean)));
  const meta = [
    sources.length ? `${lang === "fa" ? "منبع" : "Source"}: ${sources.join(" · ")}` : "",
    qualities.length === 1 ? QUALITY[qualities[0]][lang] : "",
    times.length === 1 ? times[0] : "",
    ...notes,
  ].filter(Boolean).join(" · ");
  const sections = [
    `${label.square} ${label.icon} <b><u>${escapeTelegramHtml(title)}</u></b>`,
    cards.length
      ? `<blockquote>${cards.join("\n\n")}</blockquote>${meta ? `\n<i>${escapeTelegramHtml(meta)}</i>` : ""}`
      : (lang === "fa" ? "داده قابل اتکایی در دسترس نیست." : "No reliable price data is available."),
  ];
  for (const attribution of Array.from(new Set(args.attributions ?? []))) {
    sections.push(`<i>${escapeTelegramHtml(attribution)}</i>`);
  }
  sections.push(privateFooter(market, lang));
  return sections.join("\n\n").slice(0, 3900);
}

export interface PrivateNewsItem extends RankableNews {
  id?: string;
  ai_headline?: string;
  ai_summary?: string;
  ai_origin?: "ai" | "cache" | "fallback";
}

export function formatPrivateNews(args: {
  market: PrivateMarket;
  news: PrivateNewsItem[];
  lang: PrivateLang;
  timezone: string;
  now?: Date;
}): string {
  const { market, lang, timezone } = args;
  const label = PRIVATE_MARKET_LABELS[market];
  const ranked = rankAndDedupeNews(args.news, args.now ?? new Date(), 5);
  const cards = ranked.map((item, index) => {
    const headline = cleanHeadline(item.title, lang);
    const topic = lang === "fa" && !/[\u0600-\u06ff]/.test(headline)
      ? `[${headlineTopicFa(item.title)}] `
      : "";
    const source = displayPrivateSourceName(item.source_name);
    const url = safeHttpsUrl(item.url);
    const sourceText = source
      ? url ? `<a href="${escapeTelegramHtml(url)}">${escapeTelegramHtml(source)}</a>` : escapeTelegramHtml(source)
      : "";
    const time = formatPrivateTime(item.published_at, lang, timezone);
    const meta = [sourceText, time ? `<i>${escapeTelegramHtml(time)}</i>` : ""].filter(Boolean).join(" · ");
    const urgent = (item.importance ?? 0) >= 5 || item.is_breaking ? "🔴 " : "";
    const privateItem = item as PrivateNewsItem;
    const aiSummary = privateItem.ai_summary && privateItem.ai_origin !== "fallback"
      ? `\n🤖 ${escapeTelegramHtml(privateItem.ai_summary)}`
      : "";
    return `${urgent}${index + 1}. ${escapeTelegramHtml(topic + headline)}${aiSummary}${meta ? `\n${meta}` : ""}`;
  });
  const title = lang === "fa" ? `مهم‌ترین خبرهای ${label.fa}` : `Top ${label.en} headlines`;
  return [
    `${label.square} 📰 <b><u>${escapeTelegramHtml(title)}</u></b>`,
    cards.length
      ? `<blockquote expandable>${cards.join("\n\n")}</blockquote>`
      : (lang === "fa" ? "خبر تازه و مرتبطی پیدا نشد." : "No fresh relevant headlines were found."),
    privateFooter(market, lang),
  ].join("\n\n").slice(0, 3900);
}

export interface PrivateCalendarEvent {
  title?: string;
  title_fa?: string | null;
  titleFa?: string | null;
  currency?: string;
  impact?: string;
  starts_at?: string;
  startsAt?: string;
  source?: string;
  sourceName?: string;
  url?: string | null;
  previous?: string | null;
  actual?: string | null;
  result_status?: string | null;
  resultStatus?: string | null;
}

const IMPACT: Record<string, { fa: string; en: string }> = {
  critical: { fa: "🔴 اثر خیلی بالا", en: "🔴 Critical" },
  high: { fa: "🔴 اثر بالا", en: "🔴 High" },
  medium: { fa: "🟠 اثر متوسط", en: "🟠 Medium" },
  low: { fa: "🟡 اثر کم", en: "🟡 Low" },
  holiday: { fa: "⚪ تعطیل", en: "⚪ Holiday" },
  unknown: { fa: "⚪ نامشخص", en: "⚪ Unknown" },
};

export function formatPrivateCalendar(args: {
  events: PrivateCalendarEvent[];
  lang: PrivateLang;
  timezone: string;
  now?: Date;
  active?: boolean;
}): string {
  const { lang, timezone } = args;
  const nowMs = (args.now ?? new Date()).getTime();
  const upcoming = args.events
    .map((event) => ({ event, startsAt: event.starts_at ?? event.startsAt ?? "" }))
    .filter(({ startsAt }) => {
      const parsed = new Date(startsAt).getTime();
      return Number.isFinite(parsed) && parsed >= nowMs - 60 * 60_000;
    })
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .slice(0, 6);
  const cards = upcoming.map(({ event, startsAt }) => {
    const name = lang === "fa" ? event.title_fa ?? event.titleFa ?? event.title : event.title;
    const impact = IMPACT[event.impact ?? "unknown"] ?? IMPACT.unknown;
    const source = displayPrivateSourceName(event.source ?? event.sourceName);
    const url = safeHttpsUrl(event.url);
    const sourceText = source
      ? url ? `<a href="${escapeTelegramHtml(url)}">${escapeTelegramHtml(source)}</a>` : escapeTelegramHtml(source)
      : "";
    const figures = [
      event.actual ? `${lang === "fa" ? "واقعی" : "Actual"} ${escapeTelegramHtml(event.actual)}` : "",
      event.previous ? `${lang === "fa" ? "قبلی" : "Previous"} ${escapeTelegramHtml(event.previous)}` : "",
    ].filter(Boolean).join(" · ");
    return [
      `${impact[lang]} · ${escapeTelegramHtml(event.currency ?? "")} · ${escapeTelegramHtml(formatPrivateTime(startsAt, lang, timezone))}`,
      escapeTelegramHtml(name ?? (lang === "fa" ? "رویداد اقتصادی" : "Economic event")),
      figures,
      sourceText,
    ].filter(Boolean).join("\n");
  });
  const empty = args.active === false
    ? (lang === "fa"
        ? "تقویم رسمی هنوز داده تازه‌ای برنگردانده است؛ عدد یا رویداد ساختگی نمایش نمی‌دهیم."
        : "The official calendar has not returned fresh events yet; we do not show invented events.")
    : (lang === "fa" ? "رویداد مهم پیش‌رویی در فهرست فعلی نیست." : "No major upcoming event is in the current list.");
  return [
    `🟪 🗓 <b><u>${lang === "fa" ? "تقویم اقتصادی رسمی" : "Official economic calendar"}</u></b>`,
    cards.length ? `<blockquote expandable>${cards.join("\n\n")}</blockquote>` : empty,
    `<i>${lang === "fa"
      ? "منابع رسمی؛ بدون پیش‌بینی اجماع بازار"
      : "Official sources; no consensus forecast"}</i>`,
    privateFooter("economy", lang),
  ].join("\n\n").slice(0, 3900);
}

export function privateWhyKeyboard(
  lang: PrivateLang,
  news: PrivateNewsItem[],
): PrivateButton[][] {
  const rows = rankAndDedupeNews(news, new Date(), 5)
    .slice(0, 3)
    .map((item, index) => {
      const id = (item as PrivateNewsItem).id;
      return id
        ? [button(
            lang === "fa"
              ? `🤖 چرا خبر ${index + 1} مهم است؟`
              : `🤖 Why does headline ${index + 1} matter?`,
            { action: "why", newsId: id },
          )]
        : [];
    })
    .filter((row) => row.length);
  return rows;
}

export function privateRateLimitDecision(
  requestTimes: string[],
  now = new Date(),
  perMinute = 20,
  perDay = 200,
): { allowed: boolean; retryAfterSeconds?: number; reason?: "minute-limit" | "daily-limit" } {
  const nowMs = now.getTime();
  const times = requestTimes
    .map((value) => new Date(value).getTime())
    .filter((value) => Number.isFinite(value) && value <= nowMs)
    .sort((a, b) => a - b);
  const day = times.filter((value) => value > nowMs - 24 * 60 * 60_000);
  if (day.length >= perDay) {
    return {
      allowed: false,
      reason: "daily-limit",
      retryAfterSeconds: Math.max(1, Math.ceil((day[0] + 24 * 60 * 60_000 - nowMs) / 1000)),
    };
  }
  const minute = times.filter((value) => value > nowMs - 60_000);
  if (minute.length >= perMinute) {
    return {
      allowed: false,
      reason: "minute-limit",
      retryAfterSeconds: Math.max(1, Math.ceil((minute[0] + 60_000 - nowMs) / 1000)),
    };
  }
  return { allowed: true };
}

export function privateCacheKey(args: {
  lang: PrivateLang;
  timezone: string;
  view: PrivateView | "calendar";
  market?: PrivateMarket;
  asset?: string;
}): string {
  return [args.lang, args.timezone, args.view, args.market ?? "", args.asset ?? ""].join(":");
}
