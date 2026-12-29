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
  privateReportKeyboard,
  privateEventsKeyboard,
  privateSettingsKeyboard,
  privateSettingsText,
  privateTimeKeyboard,
  privateAlertsKeyboard,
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
    expect(parsePrivateCommand("/calendar")).toEqual({ kind: "calendar", scope: "upcoming" });
    expect(parsePrivateCommand("/events")).toEqual({ kind: "calendar", scope: "upcoming" });
    expect(parsePrivateCommand("/events today")).toEqual({ kind: "calendar", scope: "today" });
    expect(parsePrivateCommand("/report gold")).toEqual({ kind: "report", market: "gold" });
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
      { action: "report", market: "oil" },
      { action: "events", scope: "today" },
      { action: "mytimepreset", time: "09:45" },
      { action: "myalerttoggle", kind: "calendar" },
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
  it("shows the agreed private structure", () => {
    const links = buildBotLinks("gmib_bot", "fa");
    const keyboard = privateMenuKeyboard("fa", links, "https://example.com/dashboard", {
      favoriteMarket: "gold",
    });
    expect(keyboard.map((row) => row.map((button) => button.text))).toEqual([
      ["📊 گزارش بازار"],
      ["🤖 از GMIB بپرس", "📅 رویدادهای مهم"],
      ["➕ افزودن به گروه/کانال"],
      ["⚙️ تنظیمات من", "❓ راهنما"],
    ]);
    const labels = keyboard.flat().map((button) => button.text).join(" ");
    for (const hidden of ["قیمت‌ها", "خبرها", "تقویم اقتصادی", "بازار محبوب", "اشتراک‌گذاری", "داشبورد"]) {
      expect(labels).not.toContain(hidden);
    }
    expect(privateMenuText("fa", "gold")).toContain("قیمت، خبر و رویداد مهم بازار");
    expect(parsePrivateCommand("/settings")).toEqual({ kind: "settings" });

    const report = privateReportKeyboard("fa", "gold");
    expect(report.flat().map((button) => button.callback_data)).toEqual([
      "pv:report:crypto", "pv:report:forex", "pv:report:gold", "pv:report:oil",
      "pv:menu",
    ]);
    expect(report.flat().find((button) => button.callback_data === "pv:report:gold")?.text)
      .toContain("⭐");

    const completedReport = privateResultKeyboard({
      lang: "fa",
      prefs: { language: "fa", timezone: "Asia/Tehran", favoriteMarket: "gold" },
      market: "gold",
      view: "market",
    });
    expect(completedReport.slice(-4).map((row) => row.map((button) => button.text))).toEqual([
      ["📊 گزارش بازار"],
      ["🤖 از GMIB بپرس", "📅 رویدادهای مهم"],
      ["➕ افزودن به گروه/کانال"],
      ["⚙️ تنظیمات من", "❓ راهنما"],
    ]);
    expect(completedReport.flat().map((button) => button.text)).not.toContain("🏠 منوی اصلی");

    const events = privateEventsKeyboard("fa", "today");
    expect(events.flat().map((button) => button.text).join(" ")).toContain("امروز");
    expect(events.flat().map((button) => button.text).join(" ")).toContain("پیش‌رو");

    const settings = privateSettingsKeyboard("fa", "https://example.com/dashboard");
    expect(settings.flat().map((button) => button.text)).toEqual([
      "📌 بازار محبوب", "🕒 ساعت گزارش", "🔔 هشدارها", "🌐 زبان", "⭐ حمایت",
      "🏠 منوی اصلی",
    ]);
    expect(settings.flat().some((button) => button.url)).toBe(false);
    expect(privateSettingsText("fa", {
      language: "fa", timezone: "Asia/Tehran", favoriteMarket: "gold",
    }, { times: ["08:00"], alertsOn: 2 })).toContain("ساعت گزارش: <b>۰۸:۰۰</b>");

    expect(privateTimeKeyboard("fa", [{ time_of_day: "08:00", enabled: true }])
      .flat().map((button) => button.callback_data)).toContain("pv:mytimetoggle:0800");
    expect(privateAlertsKeyboard("fa", { breaking: true, calendar: false, sharp: false })
      .flat().map((button) => button.callback_data)).toContain("pv:myalerttoggle:breaking");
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
    expect(callbacks).toContain("pv:report");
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
    expect(text).toContain("رویدادهای مهم پیش‌رو");
    expect(text).toContain("تصمیم نرخ بهره FOMC");
    expect(text).toContain("قبلی: \u20663.50%–3.75%\u2069");
    expect(text).toContain(">\u2066Federal Reserve\u2069</a>");
    expect(text).toContain("بدون پیش‌بینی تحلیلگرها");
    expect(text).not.toContain("پیش‌بینی 3");
    const today = formatPrivateCalendar({
      lang: "fa", timezone: "Asia/Tehran",
      now: new Date("2026-12-24T12:00:00Z"), scope: "today",
      events: [{
        title_fa: "رویداد فردا", currency: "USD", impact: "high",
        starts_at: "2026-12-25T12:00:00Z", source: "Official",
      }],
    });
    expect(today).toContain("امروز رویداد مهمی نداریم");
    expect(today).not.toContain("رویداد فردا");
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
