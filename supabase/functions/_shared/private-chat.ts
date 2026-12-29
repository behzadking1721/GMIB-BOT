import {
  cleanHeadline, formatNumber, headlineTopicFa, rankAndDedupeNews,
  type DataQuality, type MarketDatum, type RankableNews,
} from "./market-data.ts";
import {
  COMMON_TIMEZONES, escapeTelegramHtml, timezoneLabel, type BotLinks,
} from "./onboarding.ts";
import {
  marketHolidayBanner, marketHolidayStatus, type MarketHolidayStatus,
} from "./market-holiday.ts";
import {
  isolateAuto, isolateLtr, normalizeTelegramMessage,
} from "./telegram-text.ts";

// Pure ordinary-user private-chat helpers. Network, Telegram, and database
// access stay in telegram-webhook/worker-tick so this module is unit-testable.

export type PrivateLang = "fa" | "en";
export type PrivateMarket = "crypto" | "forex" | "gold" | "oil" | "economy";
export type PrivateReportMarket = "crypto" | "forex" | "commodities" | "economy";
export type PrivateView = "price" | "news" | "market";

export const PRIVATE_MARKETS: PrivateMarket[] = ["crypto", "forex", "gold", "oil", "economy"];
export const PRIVATE_NEWS_MARKETS: PrivateMarket[] = ["crypto", "forex", "gold", "oil"];
export const PRIVATE_TIMEZONES = COMMON_TIMEZONES;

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
  | { kind: "calendar"; scope?: PrivateEventScope }
  | { kind: "report"; market?: PrivateMarket; invalid?: string }
  | { kind: "markets"; market?: PrivateMarket; invalid?: string }
  | { kind: "language"; language?: PrivateLang }
  | { kind: "timezone"; timezone?: string }
  | { kind: "add" }
  | { kind: "share" }
  | { kind: "settings" }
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
      return { kind: "calendar", scope: arg === "today" ? "today" : "upcoming" };
    case "report": {
      if (!arg) return { kind: "report" };
      const market = parsePrivateMarket(arg);
      return market && market !== "economy"
        ? { kind: "report", market }
        : { kind: "report", invalid: arg };
    }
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
    case "settings":
      return { kind: "settings" };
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

export type PrivateHelpTopic = "quick" | "add" | "faq" | "daily" | "admin" | "support";
export type PrivateEventScope = "today" | "upcoming";
export type PrivateAlertKind = "breaking" | "calendar" | "sharp";

export type PrivateCallback =
  | { action: "menu" | "calendar" | "add" | "share" | "settings" | "language" | "markets" | "ask" | "mytime" | "mytimeadd" | "myalerts" }
  | { action: "report"; market?: PrivateMarket }
  | { action: "events"; scope: PrivateEventScope }
  | { action: "mytimepreset" | "mytimetoggle" | "mytimedelete" | "mytimedeleteconfirm"; time: string }
  | { action: "myalerttoggle"; kind: PrivateAlertKind }
  | { action: "help"; topic?: PrivateHelpTopic }
  | { action: "why"; newsId: string }
  | { action: "prices" | "news"; market?: PrivateMarket }
  | { action: "price"; asset: string }
  | { action: "market"; market: PrivateMarket }
  | { action: "favorite"; market: PrivateMarket; view?: PrivateView }
  | {
      action: "refresh";
      view: PrivateView | "calendar";
      market?: PrivateMarket;
      asset?: string;
    }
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
    case "help":
      return callback.topic ? `pv:help:${callback.topic}` : "pv:help";
    case "market":
      return `pv:market:${callback.market}`;
    case "favorite":
      return callback.view
        ? `pv:favorite:${callback.market}:${callback.view}`
        : `pv:favorite:${callback.market}`;
    case "refresh":
      return [
        "pv", "refresh", callback.view, callback.market ?? "",
        callback.asset ?? "",
      ].join(":").replace(/:+$/, "");
    case "setlang":
      return `pv:setlang:${callback.language}`;
    case "settz":
      return `pv:settz:${callback.timezone}`;
    case "report":
      return callback.market ? `pv:report:${callback.market}` : "pv:report";
    case "events":
      return `pv:events:${callback.scope}`;
    case "mytimepreset":
    case "mytimetoggle":
    case "mytimedelete":
    case "mytimedeleteconfirm":
      return `pv:${callback.action}:${callback.time.replace(":", "")}`;
    case "myalerttoggle":
      return `pv:myalerttoggle:${callback.kind}`;
    default:
      return `pv:${callback.action}`;
  }
}

export function parsePrivateCallback(data: unknown): PrivateCallback | null {
  if (typeof data !== "string" || data.length > 64) return null;
  const parts = data.split(":");
  if (parts[0] !== "pv" || parts.length < 2 || parts.length > 5) return null;
  const action = parts[1];
  const value = parts.slice(2).join(":");
  if (["menu", "calendar", "add", "share", "settings", "language", "markets", "ask", "mytime", "mytimeadd", "myalerts"].includes(action)) {
    return value ? null : { action } as PrivateCallback;
  }
  if (action === "help") {
    if (!value) return { action };
    return ["quick", "add", "faq", "daily", "admin", "support"].includes(value)
      ? { action, topic: value as PrivateHelpTopic }
      : null;
  }
  if (action === "refresh") {
    const view = parts[2];
    if (view === "calendar") {
      return parts.length === 3 ? { action, view } : null;
    }
    if (!["price", "news", "market"].includes(view)) return null;
    const market = parts[3];
    if (!isPrivateMarket(market) || (view === "price" && market === "economy")) {
      return null;
    }
    const assetSymbol = parts[4];
    if (assetSymbol) {
      const asset = PRIVATE_ASSETS.find((item) => item.symbol === assetSymbol);
      if (view !== "price" || !asset || asset.market !== market) return null;
      return { action, view, market, asset: asset.symbol };
    }
    return parts.length === 4 ? { action, view: view as PrivateView, market } : null;
  }
  if (action === "report") {
    if (!value) return { action };
    return isPrivateMarket(value) && value !== "economy"
      ? { action, market: value }
      : null;
  }
  if (action === "events") {
    return value === "today" || value === "upcoming"
      ? { action, scope: value }
      : null;
  }
  if (["mytimepreset", "mytimetoggle", "mytimedelete", "mytimedeleteconfirm"].includes(action)) {
    if (!/^(?:[01]\d|2[0-3])[0-5]\d$/.test(value)) return null;
    return {
      action,
      time: `${value.slice(0, 2)}:${value.slice(2)}`,
    } as PrivateCallback;
  }
  if (action === "myalerttoggle") {
    return ["breaking", "calendar", "sharp"].includes(value)
      ? { action, kind: value as PrivateAlertKind }
      : null;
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
  if (action === "market") {
    return isPrivateMarket(value) ? { action, market: value } : null;
  }
  if (action === "favorite") {
    const market = parts[2];
    const view = parts[3];
    if (!isPrivateMarket(market)) return null;
    if (!view) return parts.length === 3 ? { action, market } : null;
    return ["price", "news", "market"].includes(view) && parts.length === 4
      ? { action, market, view: view as PrivateView }
      : null;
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

export function privateMenuText(
  lang: PrivateLang,
  _favorite: PrivateMarket = "crypto",
): string {
  return lang === "en"
    ? [
        "<b>👋 GMIB | Market News</b>",
        "Market prices, headlines, and key events — short, sourced, and free.",
        "Choose a button, or tap <b>Ask GMIB</b> and write your question.",
      ].join("\n\n")
    : [
        "<b>👋 GMIB | اخبار بازار</b>",
        "قیمت، خبر و رویداد مهم بازار؛ کوتاه، با منبع و رایگان.",
        "یک دکمه را انتخاب کن، یا روی <b>از GMIB بپرس</b> بزن و سؤالت را بنویس.",
      ].join("\n\n");
}

export function privateMenuKeyboard(
  lang: PrivateLang,
  _links: BotLinks | null,
  _dashboardUrl: string,
  _options: { supportAvailable?: boolean; favoriteMarket?: PrivateMarket } = {},
): PrivateButton[][] {
  const fa = lang === "fa";
  return [
    [button(fa ? "📊 گزارش بازار" : "📊 Market report", { action: "report" })],
    [
      button(fa ? "🤖 از GMIB بپرس" : "🤖 Ask GMIB", { action: "ask" }),
      button(fa ? "📅 رویدادهای مهم" : "📅 Key events", { action: "events", scope: "today" }),
    ],
    [button(fa ? "➕ افزودن به گروه/کانال" : "➕ Add to group/channel", { action: "add" })],
    [
      button(fa ? "⚙️ تنظیمات من" : "⚙️ My settings", { action: "settings" }),
      button(fa ? "❓ راهنما" : "❓ Help", { action: "help" }),
    ],
  ];
}

export function privateReportKeyboard(
  lang: PrivateLang,
  favorite: PrivateMarket,
): PrivateButton[][] {
  const rows: PrivateButton[][] = [];
  for (let i = 0; i < PRIVATE_NEWS_MARKETS.length; i += 2) {
    rows.push(PRIVATE_NEWS_MARKETS.slice(i, i + 2).map((market) => {
      const label = PRIVATE_MARKET_LABELS[market];
      return button(
        `${market === favorite ? "⭐ " : ""}${label.square} ${label[lang]}`,
        { action: "report", market },
      );
    }));
  }
  rows.push(privateBackKeyboard(lang)[0]);
  return rows;
}

export function privateEventsKeyboard(
  lang: PrivateLang,
  scope: PrivateEventScope,
): PrivateButton[][] {
  const fa = lang === "fa";
  return [
    [
      button(`${scope === "today" ? "✅ " : ""}${fa ? "📅 امروز" : "📅 Today"}`, { action: "events", scope: "today" }),
      button(`${scope === "upcoming" ? "✅ " : ""}${fa ? "⏭️ پیش‌رو" : "⏭️ Upcoming"}`, { action: "events", scope: "upcoming" }),
    ],
    [button(fa ? "🔄 به‌روزرسانی" : "🔄 Refresh", { action: "events", scope })],
    privateBackKeyboard(lang)[0],
  ];
}

export function privateBackKeyboard(
  lang: PrivateLang,
  parent?: PrivateCallback,
): PrivateButton[][] {
  if (!parent || parent.action === "menu") {
    return [[button(lang === "fa" ? "🏠 منوی اصلی" : "🏠 Main menu", { action: "menu" })]];
  }
  return [[
    button(lang === "fa" ? "➡️ بازگشت" : "⬅️ Back", parent),
    button(lang === "fa" ? "🏠 منوی اصلی" : "🏠 Main menu", { action: "menu" }),
  ]];
}

export function privateAddText(lang: PrivateLang): string {
  return lang === "en"
    ? [
        "<b>➕ Add GMIB</b>",
        "Add GMIB to a group or channel, choose crypto, forex, gold, or oil, and get short market updates automatically. Everything is free.",
        "Channel admins: after adding GMIB as a channel admin, set it up privately with <code>/setup @yourchannel</code>.",
      ].join("\n\n")
    : [
        "<b>➕ افزودن GMIB</b>",
        "GMIB را به گروه یا کانالت اضافه کن، بازار را انتخاب کن و خبر و قیمت را خودکار بگیر. همه‌چیز رایگان است.",
        "مدیر کانال: اول GMIB را مدیر کانال کن، بعد اینجا بفرست: <code>/setup @yourchannel</code>",
      ].join("\n\n");
}

export function privateAddKeyboard(
  lang: PrivateLang,
  links: BotLinks | null,
): PrivateButton[][] {
  const fa = lang === "fa";
  const rows: PrivateButton[][] = [];
  if (links) {
    rows.push([
      { text: fa ? "➕ افزودن به گروه" : "➕ Add to group", url: links.addToGroup },
      { text: fa ? "📣 افزودن به کانال" : "📣 Add to channel", url: links.addToChannel },
    ]);
  }
  rows.push(privateBackKeyboard(lang)[0]);
  return rows;
}

export function privateSettingsText(
  lang: PrivateLang,
  prefs: PrivatePreferences,
  summary: { times?: string[]; alertsOn?: number } = {},
): string {
  const favorite = PRIVATE_MARKET_LABELS[prefs.favoriteMarket];
  return lang === "en"
    ? [
        "<b>⚙️ My settings</b>",
        `Favorite market: ${favorite.square} <b>${favorite.en}</b>`,
        `Report times: <b>${summary.times?.length ? summary.times.join(", ") : "off"}</b>`,
        `Alerts: <b>${summary.alertsOn ? `${summary.alertsOn} on` : "off"}</b>`,
        `Language: <b>English</b>`,
      ].join("\n\n")
    : [
        "<b>⚙️ تنظیمات من</b>",
        `بازار محبوب: ${favorite.square} <b>${favorite.fa}</b>`,
        `ساعت گزارش: <b>${summary.times?.length ? summary.times.map((time) => time.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)])).join(" و ") : "خاموش"}</b>`,
        `هشدارها: <b>${summary.alertsOn ? `${String(summary.alertsOn).replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)])} روشن` : "خاموش"}</b>`,
        `زبان: <b>فارسی</b>`,
      ].join("\n\n");
}

export function privateSettingsKeyboard(
  lang: PrivateLang,
  _dashboardUrl: string,
  options: { supportAvailable?: boolean } = {},
): PrivateButton[][] {
  const fa = lang === "fa";
  const rows: PrivateButton[][] = [
    [
      button(fa ? "📌 بازار محبوب" : "📌 Favorite market", { action: "markets" }),
      button(fa ? "🕒 ساعت گزارش" : "🕒 Report times", { action: "mytime" }),
    ],
    [
      button(fa ? "🔔 هشدارها" : "🔔 Alerts", { action: "myalerts" }),
      button(fa ? "🌐 زبان" : "🌐 Language", { action: "language" }),
    ],
  ];
  if (options.supportAvailable !== false) {
    rows.push([{ text: fa ? "⭐ حمایت" : "⭐ Support", callback_data: "dn:menu" }]);
  }
  rows.push(privateBackKeyboard(lang)[0]);
  return rows;
}

export interface PrivateScheduleItem {
  time_of_day: string;
  enabled: boolean;
}

function displayPrivateTime(time: string, lang: PrivateLang): string {
  return lang === "fa"
    ? time.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)])
    : time;
}

export function privateTimeText(
  lang: PrivateLang,
  favorite: PrivateMarket,
  schedules: PrivateScheduleItem[],
): string {
  const label = PRIVATE_MARKET_LABELS[favorite][lang];
  if (lang === "en") {
    return [
      "<b>🕒 Report times</b>",
      `Your <b>${label}</b> report can arrive here automatically.`,
      schedules.length
        ? "Tap a time to turn it on or off."
        : "No time yet. Add one below.",
    ].join("\n\n");
  }
  return [
    "<b>🕒 ساعت گزارش</b>",
    `گزارش <b>${label}</b> می‌تواند خودکار همین‌جا بیاید.`,
    schedules.length
      ? "روی هر ساعت بزن تا روشن یا خاموش شود."
      : "هنوز ساعتی نداری؛ یکی اضافه کن.",
  ].join("\n\n");
}

export function privateTimeKeyboard(
  lang: PrivateLang,
  schedules: PrivateScheduleItem[],
): PrivateButton[][] {
  const fa = lang === "fa";
  const rows: PrivateButton[][] = [...schedules]
    .sort((a, b) => a.time_of_day.localeCompare(b.time_of_day))
    .map((schedule) => [
      button(
        `${schedule.enabled ? "🟢" : "⚪"} ${displayPrivateTime(schedule.time_of_day, lang)}`,
        { action: "mytimetoggle", time: schedule.time_of_day },
      ),
      button(fa ? "🗑 حذف" : "🗑 Delete", {
        action: "mytimedelete", time: schedule.time_of_day,
      }),
    ]);
  rows.push([button(fa ? "➕ ساعت تازه" : "➕ New time", { action: "mytimeadd" })]);
  rows.push(privateBackKeyboard(lang, { action: "settings" })[0]);
  return rows;
}

export function privateTimeAddText(lang: PrivateLang, favorite: PrivateMarket): string {
  const label = PRIVATE_MARKET_LABELS[favorite][lang];
  return lang === "en"
    ? `<b>➕ New ${label} time</b>\n\nPick a preset, or just send your time here, like <code>09:45</code>`
    : `<b>➕ ساعت تازه ${label}</b>\n\nیک ساعت آماده انتخاب کن، یا ساعتت را همین‌جا بفرست؛ مثلاً <code>09:45</code>`;
}

export function privateTimeAddKeyboard(
  lang: PrivateLang,
  schedules: PrivateScheduleItem[],
): PrivateButton[][] {
  const existing = new Map(schedules.map((item) => [item.time_of_day, item.enabled]));
  const presets = ["07:30", "08:00", "12:00", "20:00"];
  const rows: PrivateButton[][] = [];
  for (let i = 0; i < presets.length; i += 2) {
    rows.push(presets.slice(i, i + 2).map((time) => button(
      `${existing.get(time) ? "✅" : existing.has(time) ? "⚪" : "➕"} ${displayPrivateTime(time, lang)}`,
      { action: "mytimepreset", time },
    )));
  }
  rows.push(privateBackKeyboard(lang, { action: "mytime" })[0]);
  return rows;
}

export function privateTimeDeleteText(lang: PrivateLang, time: string): string {
  return lang === "en"
    ? `<b>🗑 Delete this time?</b>\n\nRemove <b>${time}</b>?`
    : `<b>🗑 حذف ساعت؟</b>\n\nساعت <b>${displayPrivateTime(time, lang)}</b> پاک شود؟`;
}

export function privateTimeDeleteKeyboard(
  lang: PrivateLang,
  time: string,
): PrivateButton[][] {
  return [
    [button(lang === "fa" ? "🗑 آره، حذفش کن" : "🗑 Yes, delete it", {
      action: "mytimedeleteconfirm", time,
    })],
    privateBackKeyboard(lang, { action: "mytime" })[0],
  ];
}

export interface PrivateAlertState {
  breaking: boolean;
  calendar: boolean;
  sharp: boolean;
}

export function privateAlertsText(lang: PrivateLang, favorite: PrivateMarket): string {
  const label = PRIVATE_MARKET_LABELS[favorite][lang];
  return lang === "en"
    ? `<b>🔔 Alerts</b>\n\nOnly important ${label} alerts arrive here. Turn each one on or off.`
    : `<b>🔔 هشدارها</b>\n\nفقط هشدار مهم ${label} همین‌جا می‌آید. هرکدام را خواستی روشن یا خاموش کن.`;
}

export function privateAlertsKeyboard(
  lang: PrivateLang,
  state: PrivateAlertState,
): PrivateButton[][] {
  const fa = lang === "fa";
  const toggle = (on: boolean, label: string, kind: PrivateAlertKind) =>
    [button(`${on ? "✅" : "▫️"} ${label}`, { action: "myalerttoggle", kind })];
  return [
    toggle(state.breaking, fa ? "خبر فوری" : "Breaking news", "breaking"),
    toggle(state.calendar, fa ? "رویداد مهم" : "Key events", "calendar"),
    toggle(state.sharp, fa ? "جهش یا افت شدید قیمت" : "Sharp price moves", "sharp"),
    privateBackKeyboard(lang, { action: "settings" })[0],
  ];
}

export function privateMarketKeyboard(
  lang: PrivateLang,
  action: "prices" | "news" | "market",
  favorite: PrivateMarket,
  parent?: PrivateCallback,
): PrivateButton[][] {
  const markets = PRIVATE_NEWS_MARKETS;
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
  rows.push(privateBackKeyboard(lang, parent)[0]);
  return rows;
}

export function privateAssetKeyboard(
  lang: PrivateLang,
  market: PrivateMarket,
  parent: PrivateCallback = { action: "prices" },
): PrivateButton[][] {
  const assets = PRIVATE_ASSETS.filter((asset) => asset.market === market);
  const rows: PrivateButton[][] = [];
  for (let i = 0; i < assets.length; i += 2) {
    rows.push(assets.slice(i, i + 2).map((asset) =>
      button(asset.label[lang], { action: "price", asset: asset.symbol })));
  }
  rows.push([
    button(lang === "fa" ? "📊 همه قیمت‌های بازار" : "📊 All market prices", { action: "prices", market }),
  ]);
  rows.push(privateBackKeyboard(lang, parent)[0]);
  return rows;
}

export function privateLanguageKeyboard(
  lang: PrivateLang,
  _timezone?: string,
  parent: PrivateCallback = { action: "settings" },
): PrivateButton[][] {
  return [
    [
      button(`${lang === "fa" ? "✅ " : ""}فارسی`, { action: "setlang", language: "fa" }),
      button(`${lang === "en" ? "✅ " : ""}English`, { action: "setlang", language: "en" }),
    ],
    privateBackKeyboard(lang, parent)[0],
  ];
}

export function privateHelpText(
  lang: PrivateLang,
  topic?: PrivateHelpTopic,
): string {
  const fa = lang === "fa";
  if (!topic) {
    return fa
      ? [
          "<b>❓ راهنمای GMIB</b>",
          "از <b>گزارش بازار</b> شروع کن؛ قیمت، خبر و رویداد مهم همان بازار با هم می‌آیند.",
          "GMIB فقط اطلاع می‌دهد و سیگنال خرید یا فروش نمی‌دهد.",
        ].join("\n\n")
      : [
          "<b>❓ GMIB help</b>",
          "Start with <b>Market report</b>; prices, headlines, and key events arrive together.",
          "GMIB is information only, not buy/sell advice.",
        ].join("\n\n");
  }
  if (topic === "quick" || topic === "daily") {
    return fa
      ? [
          "<b>🚀 شروع سریع</b>",
          "۱. <b>گزارش بازار</b> را بزن و کریپتو، فارکس، طلا یا نفت را انتخاب کن.",
          "۲. برای سؤال، <b>از GMIB بپرس</b> را بزن و ساده بنویس.",
          "۳. در <b>تنظیمات من</b> بازار محبوب، ساعت گزارش و هشدارها را انتخاب کن.",
        ].join("\n\n")
      : [
          "<b>🚀 Quick start</b>",
          "1. Tap <b>Market report</b> and choose crypto, forex, gold, or oil.",
          "2. Tap <b>Ask GMIB</b> and write your question simply.",
          "3. In <b>My settings</b>, choose your favorite market, report times, and alerts.",
        ].join("\n\n");
  }
  if (topic === "add" || topic === "admin") {
    return fa
      ? [
          "<b>➕ افزودن به گروه/کانال</b>",
          "از صفحه اصلی <b>افزودن به گروه/کانال</b> را بزن، GMIB را اضافه کن و بازار را انتخاب کن.",
          "در کانال پیام راه‌اندازی برای اعضا نمی‌رود؛ مدیر در چت خصوصی تنظیم می‌کند.",
          "مدیر کانال بعد از مدیرکردن ربات، اینجا می‌فرستد: <code>/setup @yourchannel</code>",
        ].join("\n\n")
      : [
          "<b>➕ Add to a group/channel</b>",
          "From the main menu, tap <b>Add to group/channel</b>, add GMIB, and choose a market.",
          "Channels never receive a setup post for members; the admin configures it privately.",
          "After adding GMIB as a channel admin, send here: <code>/setup @yourchannel</code>",
        ].join("\n\n");
  }
  if (topic === "support") {
    return fa
      ? [
          "<b>⭐ حمایت</b>",
          "GMIB برای همه رایگان است. حمایت با استارز داوطلبانه است و قابلیت اضافه‌ای فعال نمی‌کند.",
          "از <b>تنظیمات من ← حمایت</b> انجامش بده؛ شرایط و پشتیبانی پرداخت هم همان‌جاست: <code>/support</code>",
        ].join("\n\n")
      : [
          "<b>⭐ Support</b>",
          "GMIB is free for everyone. Stars support is voluntary and unlocks no extra feature.",
          "Use <b>My settings → Support</b>; terms and refunds are there too: <code>/support</code>",
        ].join("\n\n");
  }
  return fa
    ? [
        "<b>❓ سؤال‌های پرتکرار</b>",
        "<b>چرا خبر یک بازار نیست؟</b>\nاگر خبر فارسی تازه و مطمئن نباشد، بخش خبر نمی‌آید.",
        "<b>ساعت گزارش کجاست؟</b>\nتنظیمات من ← ساعت گزارش.",
        "<b>هشدارها چطور روشن می‌شوند؟</b>\nتنظیمات من ← هشدارها.",
        "<b>حمایت اجباری است؟</b>\nنه؛ GMIB رایگان است.",
      ].join("\n\n")
    : [
        "<b>❓ Frequently asked questions</b>",
        "<b>Why is there no headline section?</b>\nIt is omitted when no fresh reliable headline is available.",
        "<b>Where are report times?</b>\nMy settings → Report times.",
        "<b>How do I turn alerts on?</b>\nMy settings → Alerts.",
        "<b>Is support required?</b>\nNo; GMIB is free.",
      ].join("\n\n");
}

export function privateHelpKeyboard(
  lang: PrivateLang,
  topic?: PrivateHelpTopic,
): PrivateButton[][] {
  const fa = lang === "fa";
  if (topic) {
    return [[
      button(fa ? "➡️ بازگشت" : "⬅️ Back", { action: "help" }),
      button(fa ? "🏠 منوی اصلی" : "🏠 Main menu", { action: "menu" }),
    ]];
  }
  return [
    [button(fa ? "🚀 شروع سریع" : "🚀 Quick start", { action: "help", topic: "quick" })],
    [button(fa ? "➕ افزودن به گروه/کانال" : "➕ Add to group/channel", { action: "help", topic: "add" })],
    [button(fa ? "❓ سؤال‌های پرتکرار" : "❓ FAQ", { action: "help", topic: "faq" })],
    privateBackKeyboard(lang)[0],
  ];
}

export function privateAskPromptText(lang: PrivateLang): string {
  return lang === "fa"
    ? "🤖 سؤالت را همین‌جا بنویس؛ مثلاً:\n<b>چرا امروز طلا حرکت کرده؟</b>\n\nفقط از خبر و منبع‌های GMIB جواب می‌دهم؛ توصیه معامله نمی‌دهم."
    : "🤖 Write your question here, for example:\n<b>Why is gold moving today?</b>\n\nI answer only from GMIB headlines and sources; no trading advice.";
}

export function privateAskPromptKeyboard(lang: PrivateLang): PrivateButton[][] {
  return [[button(lang === "fa" ? "✖️ لغو" : "✖️ Cancel", { action: "menu" })]];
}

export function privateAiResultKeyboard(
  lang: PrivateLang,
  market: PrivateMarket,
  parent?: PrivateCallback,
): PrivateButton[][] {
  const fa = lang === "fa";
  return [
    [
      button(fa ? "💬 سؤال دیگر" : "💬 Another question", { action: "ask" }),
      button(fa ? "📊 گزارش همین بازار" : "📊 This market report", { action: "report", market }),
    ],
    privateBackKeyboard(lang, parent)[0],
  ];
}

export function privateResultKeyboard(args: {
  lang: PrivateLang;
  prefs: PrivatePreferences;
  market: PrivateMarket;
  view: PrivateView | "calendar";
  asset?: string;
  news?: PrivateNewsItem[];
  now?: Date;
  eventScope?: PrivateEventScope;
}): PrivateButton[][] {
  const { lang, prefs, market, view } = args;
  const fa = lang === "fa";
  if (view === "calendar") {
    return privateEventsKeyboard(lang, args.eventScope ?? "today");
  }
  const rows: PrivateButton[][] = [];
  if (view === "news") rows.push(...privateWhyKeyboard(lang, args.news ?? [], args.now));
  rows.push([
    button(fa ? "🔄 به‌روزرسانی" : "🔄 Refresh", {
      action: "refresh", view, market, asset: args.asset,
    }),
    button(fa ? "📊 تغییر بازار" : "📊 Change market", { action: "report" }),
  ]);
  if (market !== "economy") {
    rows.push([
      button(
        prefs.favoriteMarket === market
          ? (fa ? `📌 ${PRIVATE_MARKET_LABELS[market].fa}، بازار محبوب من` : `⭐ ${PRIVATE_MARKET_LABELS[market].en} is my favorite`)
          : (fa ? `📌 ${PRIVATE_MARKET_LABELS[market].fa} بازار محبوب من شود` : `⭐ Make ${PRIVATE_MARKET_LABELS[market].en} my favorite`),
        { action: "favorite", market, view },
      ),
    ]);
  }
  if (view === "market") {
    // A completed private report returns the user to the main page controls
    // directly under the report, while keeping refresh/favorite actions.
    rows.push(...privateMenuKeyboard(lang, null, "", {
      favoriteMarket: prefs.favoriteMarket,
    }));
  } else {
    rows.push(privateBackKeyboard(lang, { action: "report" })[0]);
  }
  return rows;
}

export function privateActionErrorKeyboard(
  lang: PrivateLang,
  retry?: PrivateCallback,
  parent?: PrivateCallback,
): PrivateButton[][] {
  const rows: PrivateButton[][] = [];
  if (retry) {
    rows.push([button(lang === "fa" ? "🔄 تلاش دوباره" : "🔄 Try again", retry)]);
  }
  rows.push(parent
    ? privateBackKeyboard(lang, parent)[0]
    : [button(lang === "fa" ? "🏠 منوی اصلی" : "🏠 Main menu", { action: "menu" })]);
  return rows;
}

export type PrivateGroupRedirectKind =
  | "data" | "support" | "terms" | "paysupport" | "menu" | "help";

export function privateGroupRedirectText(
  lang: PrivateLang,
  kind: PrivateGroupRedirectKind = "data",
): string {
  if (lang === "en") {
    switch (kind) {
      case "support":
        return "⭐ Support is voluntary and handled privately so the group stays uncluttered.";
      case "terms":
        return "📜 Support terms and refunds are in GMIB private chat.";
      case "paysupport":
        return "🧾 Payment support and refund requests are handled in GMIB private chat.";
      case "menu":
      case "help":
        return "💬 Open GMIB privately for prices, headlines, the calendar, and help.";
      default:
        return "💬 To keep this group uncluttered, get prices, headlines, and the calendar in GMIB private chat.";
    }
  }
  switch (kind) {
    case "support":
      return "⭐ حمایت داوطلبانه در چت خصوصی است تا گروه شلوغ نشود.";
    case "terms":
      return "📜 شرایط حمایت و بازپرداخت در چت خصوصی GMIB است.";
    case "paysupport":
      return "🧾 پشتیبانی پرداخت و بازپرداخت در چت خصوصی GMIB است.";
    case "menu":
    case "help":
      return "💬 برای قیمت، خبر، تقویم و راهنما وارد چت خصوصی GMIB شو.";
    default:
      return "💬 برای شلوغ‌نشدن گروه، قیمت، خبر و تقویم را در چت خصوصی GMIB بگیر.";
  }
}

const QUALITY: Record<DataQuality, { fa: string; en: string }> = {
  live: { fa: "🟢 زنده", en: "🟢 Live" },
  delayed: { fa: "🟡 با تأخیر", en: "🟡 Delayed" },
  unavailable: { fa: "🔴 فعلاً نیست", en: "🔴 Unavailable" },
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
  const canonical: Record<string, string> = {
    "reuters world": "Reuters", "cnbc economy": "CNBC",
    "investing.com forex": "Investing.com", "investing.com commodities": "Investing.com",
    "al jazeera economy": "Al Jazeera",
  };
  name = canonical[name.toLowerCase()] ?? name;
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
    `${lang === "fa" ? "فقط برای اطلاعه؛ توصیه خرید یا فروش نیست" : "Information only, not buy/sell advice"}\n${hashtags}`;
}

function direction(changePct: number | null): string {
  if (changePct === null || !Number.isFinite(changePct)) return "⚪";
  if (changePct > 0.005) return "🟢";
  if (changePct < -0.005) return "🔴";
  return "⚪";
}

function fitTelegramMessage(text: string): string {
  if (text.length <= 3900) return text;
  const lines = text.split("\n");
  while (lines.length > 1 && lines.join("\n").length > 3900) {
    // Drop whole lines from the middle (never cut HTML/tags/footer).
    lines.splice(Math.max(1, lines.length - 4), 1);
  }
  return lines.join("\n");
}

export function formatPrivatePrices(args: {
  market: PrivateMarket;
  points: MarketDatum[];
  lang: PrivateLang;
  timezone: string;
  attributions?: string[];
  marketHoliday?: boolean | MarketHolidayStatus;
  now?: Date;
}): string {
  const { market, points, lang, timezone } = args;
  const holiday = typeof args.marketHoliday === "object"
    ? args.marketHoliday
    : args.marketHoliday === true
      ? { closed: true }
      : args.marketHoliday === false
        ? { closed: false }
        : marketHolidayStatus(market, args.now ?? new Date(), timezone);
  const label = PRIVATE_MARKET_LABELS[market];
  const title = lang === "fa" ? `قیمت‌های ${label.fa}` : `${label.en} prices`;
  const cards = points.map((point) => {
    const asset = PRIVATE_ASSETS.find((item) => item.symbol === point.symbol.toUpperCase());
    const name = asset?.label[lang] ?? point.label[lang];
    if (point.value === null || point.quality === "unavailable") {
      return `⚪ ${isolateAuto(escapeTelegramHtml(name))} · ${lang === "fa" ? "قیمت تازه نداریم" : "Fresh data unavailable"}`;
    }
    const change = point.changePct === null || !Number.isFinite(point.changePct)
      ? ""
      : ` ${point.changePct > 0.005 ? "▲" : point.changePct < -0.005 ? "▼" : "●"} ${point.changePct >= 0 ? "+" : ""}${point.changePct.toFixed(2)}%`;
    const unit = point.unit ? ` ${point.unit}` : "";
    return `${direction(point.changePct)} ${isolateAuto(escapeTelegramHtml(name))} ${isolateLtr(escapeTelegramHtml(formatNumber(point.value, point.decimals ?? 2) + unit + change))}`;
  });
  const sourceEntries = Array.from(new Map(points
    .filter((point) => point.source)
    .map((point) => [point.source, point.sourceUrl])).entries());
  const sources = sourceEntries.map(([source]) => source);
  const qualities = Array.from(new Set(points.map((point) =>
    holiday.closed && point.quality === "live" ? "delayed" : point.quality)));
  const times = Array.from(new Set(points
    .map((point) => formatPrivateTime(point.asOf, lang, timezone, point.dateOnly))
    .filter(Boolean)));
  const notes = Array.from(new Set(points.map((point) => point.note?.[lang] ?? "").filter(Boolean)));
  const meta = [
    sources.length ? `${lang === "fa" ? (sources.length > 1 ? "منابع" : "منبع") : (sources.length > 1 ? "Sources" : "Source")}: ${sourceEntries.map(([source, sourceUrl]) => {
      const label = isolateLtr(escapeTelegramHtml(source));
      const url = safeHttpsUrl(sourceUrl);
      return url ? `<a href="${escapeTelegramHtml(url)}">${label}</a>` : label;
    }).join(" · ")}` : "",
    qualities.length === 1 ? isolateAuto(QUALITY[qualities[0]][lang]) : "",
    times.length === 1 ? isolateAuto(escapeTelegramHtml(times[0])) : "",
    ...notes.map((note) => isolateAuto(escapeTelegramHtml(note))),
  ].filter(Boolean).join(" · ");
  const sections = [
    `${label.square} ${label.icon} <b><u>${escapeTelegramHtml(title)}</u></b>`,
    ...(holiday.closed ? [marketHolidayBanner(lang, market)] : []),
    cards.length
      ? `<blockquote>${cards.join("\n\n")}</blockquote>${meta ? `\n\n${meta}` : ""}`
      : (lang === "fa" ? "داده مطمئنی الان نداریم." : "No reliable price data is available."),
  ];
  for (const attribution of Array.from(new Set(args.attributions ?? []))) {
    sections.push(isolateLtr(escapeTelegramHtml(attribution)));
  }
  sections.push(privateFooter(market, lang));
  return fitTelegramMessage(normalizeTelegramMessage(sections.join("\n\n"), lang));
}

export interface PrivateNewsItem extends RankableNews {
  id?: string;
  ai_headline?: string;
  ai_summary?: string;
  ai_origin?: "ai" | "cache" | "fallback";
}

const PRIVATE_NEWS_EMOJI_NUMBERS = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣"];

function privateNewsHeadline(item: PrivateNewsItem, lang: PrivateLang): string {
  const translated = lang === "fa" && item.ai_origin !== "fallback"
    ? cleanHeadline(item.ai_headline ?? "", lang)
    : "";
  if (/[\u0600-\u06ff]/.test(translated)) return translated;
  const original = cleanHeadline(item.title, lang);
  return lang === "en" || /[\u0600-\u06ff]/.test(original) ? original : "";
}

function privateNewsTokens(item: PrivateNewsItem, lang: PrivateLang): Set<string> {
  const stop = new Set(["ترامپ", "گفت", "اعلام", "کرد", "ممکن", "است", "دوباره", "دیگر", "انجام", "شود", "خواهد", "بود", "برای", "این", "که", "با", "به", "از", "در", "را", "the", "and", "for", "with", "from", "says", "said"]);
  const text = `${privateNewsHeadline(item, lang)} ${item.title}`
    .toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, " ");
  return new Set(text.split(/\s+/).filter((token) => token.length > 2 && !stop.has(token)));
}

/**
 * One shared selection for the visible headlines and the numbered
 * "why it matters" buttons. Persian private news follows the approved
 * report rule: never show an untranslated English headline.
 */
export function selectPrivateNews(
  news: PrivateNewsItem[],
  lang: PrivateLang,
  now = new Date(),
): PrivateNewsItem[] {
  const ranked = rankAndDedupeNews(news, now, 12)
    .filter((item) => Boolean(privateNewsHeadline(item, lang)));
  const selected: PrivateNewsItem[] = [];
  for (const item of ranked) {
    const tokens = privateNewsTokens(item, lang);
    const duplicate = selected.some((chosen) => {
      const other = privateNewsTokens(chosen, lang);
      const shared = Array.from(tokens).filter((token) => other.has(token));
      const samePlaceAction =
        (shared.includes("کوبا") && shared.includes("حمله")) ||
        (shared.includes("cuba") && shared.some((token) => token.startsWith("attack")));
      return samePlaceAction ||
        (shared.length >= 3 && shared.length / Math.max(1, Math.min(tokens.size, other.size)) >= 0.55);
    });
    if (!duplicate) selected.push(item);
    if (selected.length >= 5) break;
  }
  return selected;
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
  const ranked = selectPrivateNews(args.news, lang, args.now ?? new Date());
  const cards = ranked.map((item, index) => {
    const headline = privateNewsHeadline(item, lang);
    const source = displayPrivateSourceName(item.source_name);
    const url = safeHttpsUrl(item.url);
    const sourceText = source
      ? url ? `<a href="${escapeTelegramHtml(url)}">${isolateLtr(escapeTelegramHtml(source))}</a>` : isolateLtr(escapeTelegramHtml(source))
      : "";
    const time = formatPrivateTime(item.published_at, lang, timezone);
    const meta = [sourceText, time ? isolateAuto(escapeTelegramHtml(time)) : ""].filter(Boolean).join(" · ");
    const urgent = (item.importance ?? 0) >= 5 || item.is_breaking ? "🔴 " : "";
    return `${urgent}${PRIVATE_NEWS_EMOJI_NUMBERS[index]} <u>${escapeTelegramHtml(headline)}</u>${meta ? `\n${meta}` : ""}`;
  });
  const title = lang === "fa" ? `خبرهای ${label.fa}` : `${label.en} headlines`;
  const whyAvailable = ranked.slice(0, 3).some((item) => Boolean(item.id));
  return fitTelegramMessage(normalizeTelegramMessage([
    `${label.square} 📰 <b>${escapeTelegramHtml(title)}</b>`,
    ...(cards.length && whyAvailable
      ? [`${lang === "fa"
          ? "برای توضیح کوتاه هر خبر، دکمه شماره‌اش را بزن."
          : "Tap a headline's number for a short explanation."}`]
      : []),
    cards.length
      ? `<blockquote expandable>${cards.join("\n\n")}</blockquote>`
      : (lang === "fa"
          ? "خبر فارسی تازه و مطمئنی برای این بازار پیدا نکردم؛ بازار دیگری را انتخاب کن یا کمی بعد دوباره بزن."
          : "No fresh reliable headlines for this market yet; choose another market or try again shortly."),
    privateFooter(market, lang),
  ].join("\n\n"), lang));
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
  critical: { fa: "🔴 اثر خیلی بالا", en: "🔴 Critical impact" },
  high: { fa: "🔴 اثر بالا", en: "🔴 High impact" },
  medium: { fa: "🟠 اثر متوسط", en: "🟠 Medium impact" },
  low: { fa: "🟡 اثر کم", en: "🟡 Low impact" },
  holiday: { fa: "⚪ تعطیل", en: "⚪ Holiday" },
  unknown: { fa: "⚪ نامشخص", en: "⚪ Unknown" },
};

export function formatPrivateCalendar(args: {
  events: PrivateCalendarEvent[];
  lang: PrivateLang;
  timezone: string;
  now?: Date;
  active?: boolean;
  scope?: PrivateEventScope;
}): string {
  const { lang, timezone } = args;
  const scope = args.scope ?? "upcoming";
  const now = args.now ?? new Date();
  const nowMs = now.getTime();
  const localDay = (value: Date) => new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(value);
  const today = localDay(now);
  const upcoming = args.events
    .map((event) => ({ event, startsAt: event.starts_at ?? event.startsAt ?? "" }))
    .filter(({ startsAt }) => {
      const parsedDate = new Date(startsAt);
      const parsed = parsedDate.getTime();
      if (!Number.isFinite(parsed) || parsed < nowMs - 60 * 60_000) return false;
      return scope === "upcoming" || localDay(parsedDate) === today;
    })
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .slice(0, 6);
  const cards = upcoming.map(({ event, startsAt }) => {
    const name = lang === "fa" ? event.title_fa ?? event.titleFa ?? event.title : event.title;
    const impact = IMPACT[event.impact ?? "unknown"] ?? IMPACT.unknown;
    const source = displayPrivateSourceName(event.source ?? event.sourceName);
    const url = safeHttpsUrl(event.url);
    const sourceText = source
      ? url ? `<a href="${escapeTelegramHtml(url)}">${isolateLtr(escapeTelegramHtml(source))}</a>` : isolateLtr(escapeTelegramHtml(source))
      : "";
    const figures = [
      event.actual ? `${lang === "fa" ? "رقم منتشرشده" : "Actual"}: ${isolateLtr(escapeTelegramHtml(event.actual))}` : "",
      event.previous ? `${lang === "fa" ? "رقم قبلی" : "Previous"}: ${isolateLtr(escapeTelegramHtml(event.previous))}` : "",
    ].filter(Boolean).join(" · ");
    return [
      `${isolateAuto(impact[lang])} · ${isolateLtr(escapeTelegramHtml(event.currency ?? ""))} · ${isolateAuto(escapeTelegramHtml(formatPrivateTime(startsAt, lang, timezone)))}`,
      isolateAuto(escapeTelegramHtml(name ?? (lang === "fa" ? "رویداد اقتصادی" : "Economic event"))),
      figures,
      sourceText,
    ].filter(Boolean).join("\n");
  });
  const empty = args.active === false
    ? (lang === "fa"
        ? "تقویم رسمی فعلاً فعال نیست؛ رویداد ساختگی نشان نمی‌دهیم."
        : "The official calendar is not active right now; we do not show invented events.")
    : scope === "today"
      ? (lang === "fa" ? "امروز رویداد مهمی نداریم." : "No key event today.")
      : (lang === "fa" ? "رویداد مهمی در راه نیست." : "No major upcoming event is in the current list.");
  return fitTelegramMessage(normalizeTelegramMessage([
    `🟪 📅 <b><u>${scope === "today"
      ? (lang === "fa" ? "رویدادهای مهم امروز" : "Key events today")
      : (lang === "fa" ? "رویدادهای مهم پیش‌رو" : "Upcoming key events")}</u></b>`,
    cards.length ? `<blockquote expandable>${cards.join("\n\n")}</blockquote>` : empty,
    `${lang === "fa"
      ? `ساعت‌ها به وقت ${timezoneLabel(timezone, lang)} هستند · منبع رسمی، بدون پیش‌بینی تحلیلگرها`
      : `Times are ${timezoneLabel(timezone, lang)} time · Official sources; no consensus forecast`}`,
    privateFooter("economy", lang),
  ].join("\n\n"), lang));
}

export function privateWhyKeyboard(
  lang: PrivateLang,
  news: PrivateNewsItem[],
  now = new Date(),
): PrivateButton[][] {
  const buttons = selectPrivateNews(news, lang, now)
    .slice(0, 3)
    .map((item, index) => {
      const id = (item as PrivateNewsItem).id;
      return id
        ? button(
            lang === "fa" ? `🤖 چرا مهم است؟ ${"۱۲۳"[index]}` : `🤖 Why it matters? ${index + 1}`,
            { action: "why", newsId: id },
          )
        : null;
    })
    .filter((item): item is PrivateButton => Boolean(item));
  return buttons.length ? [buttons] : [];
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
