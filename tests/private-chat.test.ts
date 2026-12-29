import { describe, expect, it } from "vitest";
import {
  buildPrivateCallback,
  displayPrivateSourceName,
  formatPrivateCalendar,
  formatPrivateNews,
  formatPrivatePrices,
  normalizePrivatePreferences,
  parsePrivateAsset,
  parsePrivateCallback,
  parsePrivateCommand,
  privateCacheKey,
  privateMarketKeyboard,
  privateMenuKeyboard,
  privateMenuText,
  privateResultKeyboard,
  privateRateLimitDecision,
} from "../supabase/functions/_shared/private-chat";
import { buildBotLinks } from "../supabase/functions/_shared/onboarding";

describe("private commands and aliases", () => {
  it("parses price, news, calendar, markets, language, and timezone", () => {
    expect(parsePrivateCommand("/price BTC")).toMatchObject({
      kind: "price", asset: { symbol: "BTC", market: "crypto" },
    });
    expect(parsePrivateCommand("/price EUR/USD")).toMatchObject({
      kind: "price", asset: { symbol: "EURUSD", market: "forex" },
    });
    expect(parsePrivateCommand("/price gold")).toMatchObject({
      kind: "price", asset: { symbol: "XAUUSD", market: "gold" },
    });
    expect(parsePrivateCommand("/news forex")).toEqual({ kind: "news", market: "forex" });
    expect(parsePrivateCommand("/calendar")).toEqual({ kind: "calendar" });
    expect(parsePrivateCommand("/markets oil")).toEqual({ kind: "markets", market: "oil" });
    expect(parsePrivateCommand("/language en")).toEqual({ kind: "language", language: "en" });
    expect(parsePrivateCommand("/timezone Asia/Tehran")).toEqual({
      kind: "timezone", timezone: "Asia/Tehran",
    });
  });

  it("accepts plain asset names but does not pretend to answer free-form questions", () => {
    expect(parsePrivateCommand("BTC")).toMatchObject({ kind: "price", asset: { symbol: "BTC" } });
    expect(parsePrivateCommand("طلا")).toMatchObject({ kind: "price", asset: { symbol: "XAUUSD" } });
    expect(parsePrivateCommand("should I buy bitcoin now?").kind).toBe("unknown");
    expect(parsePrivateAsset("not-a-real-asset")).toBeNull();
  });

  it("round-trips bounded callbacks and rejects malformed or unsafe values", () => {
    const callbacks = [
      { action: "menu" },
      { action: "prices", market: "crypto" },
      { action: "news", market: "gold" },
      { action: "price", asset: "EURUSD" },
      { action: "favorite", market: "oil" },
      { action: "setlang", language: "en" },
      { action: "settz", timezone: "America/New_York" },
    ] as const;
    for (const callback of callbacks) {
      const data = buildPrivateCallback(callback);
      expect(data.length).toBeLessThanOrEqual(64);
      expect(parsePrivateCallback(data)).toEqual(callback);
    }
    expect(parsePrivateCallback("pv:price:../../etc")).toBeNull();
    expect(parsePrivateCallback("pv:settz:Not/AZone")).toBeNull();
    expect(parsePrivateCallback("gmib:menu")).toBeNull();
  });
});

describe("private menu and preferences", () => {
  it("shows the decluttered Phase A main menu", () => {
    const links = buildBotLinks("gmib_bot", "fa");
    const keyboard = privateMenuKeyboard("fa", links, "https://example.com/dashboard", {
      favoriteMarket: "gold",
    });
    expect(keyboard).toHaveLength(5);
    const labels = keyboard.flat().map((button) => button.text).join(" ");
    for (const label of ["قیمت‌ها", "خبرها", "از GMIB بپرس", "تقویم اقتصادی", "بازار محبوب", "افزودن GMIB", "راهنما", "تنظیمات من"]) {
      expect(labels).toContain(label);
    }
    for (const hidden of ["افزودن به گروه", "افزودن به کانال", "اشتراک‌گذاری", "زبان و منطقهٔ زمانی", "حمایت", "داشبورد"]) {
      expect(labels).not.toContain(hidden);
    }
    expect(keyboard.flat().find((button) => button.text.includes("بازار محبوب"))?.callback_data)
      .toBe("pv:market:gold");
    expect(privateMenuText("fa", "gold")).toContain("قیمت، خبر مهم و تقویم اقتصادی");
    expect(privateMenuText("en", "gold")).not.toContain("not buy/sell advice");
    expect(parsePrivateCommand("/settings")).toEqual({ kind: "settings" });
  });

  it("normalizes stored preferences and Telegram language safely", () => {
    expect(normalizePrivatePreferences({
      language: "en", timezone: "UTC", favorite_market: "oil",
    })).toEqual({ language: "en", timezone: "UTC", favoriteMarket: "oil" });
    expect(normalizePrivatePreferences({ language: "xx", favorite_market: "stocks" }, "fa-IR"))
      .toMatchObject({ language: "fa", favoriteMarket: "crypto" });
    expect(normalizePrivatePreferences(null, "en-US").language).toBe("en");
  });
});

describe("private formatting", () => {
  it("formats prices in one textbox with source, quality, time, attribution, and hashtags", () => {
    const text = formatPrivatePrices({
      market: "crypto",
      lang: "fa",
      timezone: "Asia/Tehran",
      attributions: ["Data provided by CoinGecko"],
      points: [{
        symbol: "BTC",
        label: { fa: "بیت‌کوین BTC", en: "Bitcoin BTC" },
        value: 48229,
        changePct: 2.23,
        unit: "USD",
        decimals: 2,
        source: "CoinGecko",
        asOf: "2026-12-24T12:00:00Z",
        quality: "live",
        note: { fa: "تغییر ۲۴ ساعته", en: "24h change" },
      }],
    });
    expect(text).toContain("<blockquote>");
    expect(text).toContain("🟢 \u2068بیت‌کوین BTC\u2069 \u206648,229.00 USD ▲ +2.23%\u2069");
    expect(text).toContain("منبع: \u2066CoinGecko\u2069 · \u2068🟢 زنده\u2069");
    expect(text).toContain("Data provided by CoinGecko");
    expect(text).toContain("#کریپتو #اخبار_بازار #GMIB");
    expect(text).not.toContain("RSS");
  });

  it("shows only Persian headlines, emoji numbers, and linked short sources", () => {
    const text = formatPrivateNews({
      market: "forex",
      lang: "fa",
      timezone: "Asia/Tehran",
      now: new Date("2026-12-24T12:00:00Z"),
      news: [
        {
          title: "Dollar steadies before inflation data",
          ai_headline: "دلار پیش از داده تورم ثابت ماند",
          ai_origin: "cache",
          url: "https://example.com/a",
          source_name: "ForexLive RSS",
          published_at: "2026-12-24T11:00:00Z",
          importance: 4,
          market: "forex",
        },
        {
          title: "Euro traders watch ECB speakers",
          url: "https://example.com/b",
          source_name: "Investing.com RSS",
          published_at: "2026-12-24T10:00:00Z",
          importance: 3,
          market: "forex",
        },
      ],
    });
    expect(text).toContain("📰 <b>خبرهای فارکس</b>");
    expect(text).toContain("1️⃣ <u>دلار پیش از داده تورم ثابت ماند</u>");
    expect(text).not.toContain("Dollar steadies");
    expect(text).not.toContain("Euro traders");
    expect(text).toContain('<a href="https://example.com/a">\u2066ForexLive\u2069</a>');
    expect(text).not.toContain("RSS");
    expect(text).not.toContain("چرا مهم است");
  });

  it("offers only crypto, forex, gold, and oil in private news", () => {
    const keyboard = privateMarketKeyboard("fa", "news", "crypto");
    const labels = keyboard.flat().map((button) => button.text).join(" ");
    for (const label of ["کریپتو", "فارکس", "طلا", "نفت"]) expect(labels).toContain(label);
    expect(labels).not.toContain("اقتصاد");
    expect(keyboard.flat().map((button) => button.callback_data)).not.toContain("pv:news:economy");
  });

  it("does not create an invalid prices button for legacy economy news", () => {
    const keyboard = privateResultKeyboard({
      lang: "fa",
      prefs: { language: "fa", timezone: "Asia/Tehran", favoriteMarket: "economy" },
      market: "economy",
      view: "news",
      news: [],
    });
    const callbacks = keyboard.flat().map((button) => button.callback_data);
    expect(callbacks).toContain("pv:calendar");
    expect(callbacks).not.toContain("pv:prices:economy");
  });

  it("formats official calendar events without inventing a forecast", () => {
    const text = formatPrivateCalendar({
      lang: "fa",
      timezone: "Asia/Tehran",
      now: new Date("2026-12-24T12:00:00Z"),
      active: true,
      events: [{
        title: "FOMC rate decision",
        title_fa: "تصمیم نرخ بهره FOMC",
        currency: "USD",
        impact: "critical",
        starts_at: "2027-01-27T19:00:00Z",
        source: "Federal Reserve",
        url: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
        previous: "3.50%–3.75%",
        actual: null,
      }],
    });
    expect(text).toContain("تقویم اقتصادی رسمی");
    expect(text).toContain("تصمیم نرخ بهره FOMC");
    expect(text).toContain("قبلی: \u20663.50%–3.75%\u2069");
    expect(text).toContain(">\u2066Federal Reserve\u2069</a>");
    expect(text).toContain("بدون پیش‌بینی تحلیلگرها");
    expect(text).not.toContain("پیش‌بینی 3");
  });
});

describe("private rate limits and cache keys", () => {
  it("allows normal tapping and blocks minute/day abuse", () => {
    const now = new Date("2026-12-24T12:00:00Z");
    expect(privateRateLimitDecision([], now).allowed).toBe(true);
    const minute = Array.from({ length: 20 }, (_, i) =>
      new Date(now.getTime() - i * 1000).toISOString());
    expect(privateRateLimitDecision(minute, now)).toMatchObject({
      allowed: false, reason: "minute-limit",
    });
    const day = Array.from({ length: 200 }, (_, i) =>
      new Date(now.getTime() - (i + 2) * 60_000).toISOString());
    expect(privateRateLimitDecision(day, now)).toMatchObject({
      allowed: false, reason: "daily-limit",
    });
  });

  it("separates cache entries by language, timezone, view, market, and asset", () => {
    expect(privateCacheKey({
      lang: "fa", timezone: "Asia/Tehran", view: "price", market: "crypto", asset: "BTC",
    })).not.toBe(privateCacheKey({
      lang: "en", timezone: "Asia/Tehran", view: "price", market: "crypto", asset: "BTC",
    }));
  });
});
