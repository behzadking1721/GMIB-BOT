import { describe, expect, it } from "vitest";
import {
  isMarketHolidayClosed,
  marketHolidayBanner,
  marketHolidayStatus,
} from "../supabase/functions/_shared/market-holiday";
import { telegramCommandSets } from "../supabase/functions/_shared/telegram-commands";
import {
  buildBotLinks,
  onboardingKeyboard,
  onboardingStatusText,
  timezoneLabel,
} from "../supabase/functions/_shared/onboarding";
import {
  normalizeTelegramSettingsPage,
  telegramSettingsKeyboard,
  telegramSettingsText,
} from "../supabase/functions/_shared/telegram-settings";
import {
  formatPrivatePrices,
  privateAddKeyboard,
  privateAddText,
  privateAssetKeyboard,
  privateBackKeyboard,
  privateGroupRedirectText,
  privateLanguageKeyboard,
  privateSettingsKeyboard,
  privateSettingsText,
} from "../supabase/functions/_shared/private-chat";
import {
  donationCustomAmountKeyboard,
  donationSupportKeyboard,
  donationTermsKeyboard,
  normalizeDonationConfig,
} from "../supabase/functions/_shared/donations";
import { MARKET_LABELS } from "../supabase/functions/_shared/chat-settings";
import { formatReport, type ReportData } from "../supabase/functions/worker-tick/report-format";
import { reportPreviewText } from "../lib/report-preview";

const labels = (rows: any[][]) => rows.flat().map((button) => button.text).join(" ");
const callbacks = (rows: any[][]) => rows.flat().map((button) => button.callback_data).filter(Boolean);

describe("market holiday guard", () => {
  it("closes forex, gold, oil, and commodities on Christmas and New Year, not crypto", () => {
    for (const instant of ["2026-12-25T08:00:00Z", "2027-01-01T08:00:00Z"]) {
      for (const market of ["forex", "gold", "oil", "commodities"]) {
        expect(isMarketHolidayClosed(market, new Date(instant), "Asia/Tehran")).toBe(true);
      }
      expect(isMarketHolidayClosed("crypto", new Date(instant), "Asia/Tehran")).toBe(false);
      expect(isMarketHolidayClosed("stocks", new Date(instant), "Asia/Tehran")).toBe(false);
    }
  });

  it("uses a UTC closure window independent of chat timezone", () => {
    // 22:00 UTC on Dec 24 is already Dec 25 in Tehran and still Dec 24 in
    // New York; both chats must see the same market closure.
    const earlyClose = new Date("2026-12-24T22:00:00Z");
    expect(marketHolidayStatus("forex", earlyClose, "Asia/Tehran").closed).toBe(true);
    expect(marketHolidayStatus("forex", earlyClose, "America/New_York").closed).toBe(true);
    expect(marketHolidayStatus("forex", new Date("2026-12-24T21:59:59Z"), "Asia/Tehran").closed)
      .toBe(false);
    expect(marketHolidayStatus("forex", new Date("2026-12-26T00:00:00Z"), "Asia/Tehran").closed)
      .toBe(false);
  });

  it("includes observed Friday/Monday shifts when the holiday is on a weekend", () => {
    // Christmas 2027 is Saturday; New Year 2028 is Saturday.
    expect(isMarketHolidayClosed("gold", new Date("2027-12-24T12:00:00Z"))).toBe(true);
    expect(isMarketHolidayClosed("gold", new Date("2027-12-25T12:00:00Z"))).toBe(true);
    expect(isMarketHolidayClosed("oil", new Date("2027-12-31T12:00:00Z"))).toBe(true);
    // Christmas 2028 is Monday; New Year 2029 is Monday. Sunday before a
    // Monday holiday is not the observed closure, but the early-close
    // window starts Sunday 22:00 UTC.
    expect(isMarketHolidayClosed("forex", new Date("2028-12-24T12:00:00Z"))).toBe(false);
    expect(isMarketHolidayClosed("forex", new Date("2028-12-24T22:00:00Z"))).toBe(true);
    expect(isMarketHolidayClosed("forex", new Date("2028-12-25T12:00:00Z"))).toBe(true);
  });

  it("uses the exact Persian and English labels with change-basis notes", () => {
    expect(marketHolidayBanner("fa", "gold")).toContain("بازار بسته است؛ آخرین قیمت قبل از تعطیلی");
    expect(marketHolidayBanner("en", "oil")).toContain("Market closed; latest daily price");
    expect(marketHolidayBanner("fa", "forex")).toContain("نه حرکت امروز");
    expect(marketHolidayBanner("en", "oil")).toContain("not today's movement");
  });
});

describe("scoped Telegram commands", () => {
  it("separates private, ordinary group, and group-admin command menus", () => {
    const sets = telegramCommandSets();
    expect(sets).toHaveLength(8);
    const byScope = (scope: string, languageCode?: string) =>
      sets.find((set) => set.scope.type === scope && set.languageCode === languageCode)!;
    expect(byScope("all_private_chats").commands.map((c) => c.command))
      .toEqual(["start", "report", "ask", "events", "settings", "support", "help"]);
    expect(byScope("all_group_chats").commands.map((c) => c.command)).toEqual(["ask", "help"]);
    expect(byScope("all_chat_administrators").commands.map((c) => c.command))
      .toEqual(["settings", "report", "ask", "help"]);
    expect(byScope("default", "en").commands.map((c) => c.command)).toEqual(["start", "help"]);
    const all = sets.flatMap((set) => set.commands.map((c) => c.command));
    for (const technical of ["claim", "claimchannel", "setup", "markets", "language", "timezone", "paysupport", "terms"]) {
      expect(all).not.toContain(technical);
    }
  });
});

describe("onboarding Phase A", () => {
  const pending = {
    chat_id: -1001,
    title: "Crypto Signals",
    type: "supergroup",
    language: "fa",
    timezone: "Asia/Tehran",
    enabled_markets: [],
    asset_preferences: { commodities: [] },
    breaking_news_enabled: true,
    onboarding_status: "pending",
    is_active: true,
  };

  it("keeps pending setup to five rows without confirm/add/share/breaking duplicates", () => {
    const keyboard = onboardingKeyboard(pending, "fa", {
      dashboardUrl: "https://example.com/dashboard",
      links: buildBotLinks("gmib_bot", "fa"),
      context: "group",
    });
    expect(keyboard).toHaveLength(5);
    expect(labels(keyboard)).toContain("شروع با همین بازارها");
    expect(labels(keyboard)).toContain("تهران");
    expect(labels(keyboard)).not.toContain("Asia/Tehran");
    for (const hidden of ["همین بازارها درست است", "افزودن به گروه", "اشتراک‌گذاری", "خبر فوری مهم"]) {
      expect(labels(keyboard)).not.toContain(hidden);
    }
  });

  it("shows add/share only after completion and never exposes raw legacy", () => {
    const completed = {
      ...pending,
      enabled_markets: ["crypto"],
      onboarding_status: "completed",
    };
    const keyboard = onboardingKeyboard(completed, "en", {
      dashboardUrl: "https://example.com/dashboard",
      links: buildBotLinks("gmib_bot", "en"),
      context: "group",
    });
    expect(labels(keyboard)).toContain("Send a test report");
    expect(labels(keyboard)).toContain("Add to another group");
    expect(labels(keyboard)).toContain("Share");

    const legacyText = onboardingStatusText(
      { ...completed, onboarding_status: "legacy" },
      "en",
    );
    expect(legacyText).not.toContain("legacy");
    expect(legacyText).toContain("Tehran");
    expect(legacyText).not.toContain("Asia/Tehran");
    expect(timezoneLabel("America/New_York", "fa")).toBe("نیویورک");
  });
});

describe("group settings Phase A", () => {
  const row = {
    chat_id: -1002,
    title: "GMIB Test",
    type: "supergroup",
    language: "fa",
    timezone: "Asia/Tehran",
    enabled_markets: ["crypto", "commodities", "stocks"],
    asset_preferences: { commodities: ["gold"] },
    breaking_news_enabled: true,
    alert_settings: {},
    onboarding_status: "legacy",
    is_active: true,
    _schedules: [
      { report_type: "crypto", enabled: true, time_of_day: "08:00" },
      { report_type: "crypto", enabled: true, time_of_day: "20:00" },
      { report_type: "commodities", enabled: false, time_of_day: "08:00" },
    ],
  };

  it("deduplicates main settings and renames news to alerts", () => {
    const keyboard = telegramSettingsKeyboard("fa", "main", row, "https://example.com");
    expect(labels(keyboard)).toContain("هشدارها");
    expect(labels(keyboard)).toContain("ساعت گزارش");
    expect(labels(keyboard)).toContain("🌐 زبان");
    expect(labels(keyboard)).not.toContain("زبان و ساعت");
    for (const hidden of ["وضعیت تنظیمات", "راه‌اندازی بازارها", "اخبار", "افزودن", "اشتراک"]) {
      expect(labels(keyboard)).not.toContain(hidden);
    }
    expect(callbacks(keyboard)).toContain("gmib:close");
    expect(normalizeTelegramSettingsPage("news")).toBe("alerts");
    expect(normalizeTelegramSettingsPage("status")).toBe("main");
  });

  it("separates gold/oil, separates schedule times, and fixes stale calendar/oil text", () => {
    const markets = telegramSettingsKeyboard("fa", "markets", row, "https://example.com");
    expect(labels(markets)).toContain("طلا");
    expect(labels(markets)).toContain("نفت");
    expect(labels(markets)).not.toContain("کالاها");
    expect(callbacks(markets)).toContain("gmib:togglechoice:gold");
    expect(callbacks(markets)).toContain("gmib:togglechoice:oil");

    const schedule = telegramSettingsKeyboard("fa", "schedule", row, "https://example.com");
    expect(labels(schedule)).toContain("کریپتو · ۰۸:۰۰");
    expect(labels(schedule)).toContain("کریپتو · ۲۰:۰۰");
    expect(labels(schedule)).not.toContain("همه ساعت‌ها");
    expect(labels(schedule)).not.toContain("به وقت تهران");
    expect(labels(schedule)).not.toContain("Asia/Tehran");
    const info = telegramSettingsKeyboard("fa", "scheduleinfo", row, "https://example.com");
    expect(callbacks(info)).toEqual(["gmib:schedule"]);

    const alertsText = telegramSettingsText("fa", "alerts", row);
    expect(alertsText).toContain("هرکدام را خواستی روشن یا خاموش کن.");
    expect(alertsText).not.toContain("فقط با ارائه‌دهنده قانونی");
    expect(alertsText).not.toContain("نفت 2%");
    expect(telegramSettingsText("en", "alerts", { ...row, language: "en" }))
      .toContain("Turn each one on or off.");
  });
});

describe("private submenus and back/home", () => {
  const prefs = { language: "fa" as const, timezone: "Asia/Tehran", favoriteMarket: "gold" as const };

  it("keeps add to group/channel and personal settings one level down", () => {
    const add = privateAddKeyboard("fa", buildBotLinks("gmib_bot", "fa"));
    expect(labels(add)).toContain("افزودن به گروه");
    expect(labels(add)).toContain("افزودن به کانال");
    expect(labels(add)).not.toContain("اشتراک‌گذاری");
    expect(privateAddText("en")).not.toContain("/claimchannel");
    expect(privateAddText("fa")).toContain("/setup @yourchannel");

    const settings = privateSettingsKeyboard("fa", "https://example.com", {
      supportAvailable: true,
    });
    expect(labels(settings)).toContain("🌐 زبان");
    expect(labels(settings)).not.toContain("زبان و ساعت");
    expect(labels(settings)).toContain("⭐ حمایت");
    expect(labels(settings)).not.toContain("داشبورد");
    expect(labels(settings)).toContain("ساعت گزارش");
    expect(labels(settings)).toContain("هشدارها");
    expect(privateSettingsText("fa", prefs)).toContain("زبان: <b>فارسی</b>");
    expect(privateSettingsText("fa", prefs)).not.toContain("تهران");
    expect(privateSettingsText("fa", prefs)).not.toContain("Asia/Tehran");
  });

  it("returns to the parent page and home from deeper pages", () => {
    expect(callbacks(privateBackKeyboard("en", { action: "settings" })))
      .toEqual(["pv:settings", "pv:menu"]);
    expect(callbacks(privateAssetKeyboard("en", "crypto"))).toContain("pv:prices");
    expect(callbacks(privateAssetKeyboard("en", "crypto"))).toContain("pv:menu");
    const language = privateLanguageKeyboard("en", "Asia/Tehran");
    expect(labels(language)).toContain("English");
    expect(labels(language)).not.toContain("Tehran");
    expect(labels(language)).not.toContain("Asia/Tehran");
    expect(callbacks(language).some((callback) => callback.includes("settz"))).toBe(false);
    expect(callbacks(language)).toContain("pv:settings");
    expect(callbacks(language)).toContain("pv:menu");
  });

  it("uses kind-specific group redirect copy in both languages", () => {
    expect(privateGroupRedirectText("fa", "support")).toContain("حمایت داوطلبانه");
    expect(privateGroupRedirectText("en", "terms")).toContain("terms and refunds");
    expect(privateGroupRedirectText("en", "paysupport")).toContain("Payment support");
    expect(privateGroupRedirectText("fa", "data")).toContain("قیمت، خبر و تقویم");
  });
});

describe("donation navigation", () => {
  it("terms has back/home without amounts and custom amount has one cancel/back", () => {
    const terms = donationTermsKeyboard("en");
    expect(callbacks(terms)).toEqual(["dn:menu", "pv:menu"]);
    expect(labels(terms)).not.toContain("Stars");
    const custom = donationCustomAmountKeyboard("fa");
    expect(custom.flat()).toHaveLength(1);
    expect(labels(custom)).toContain("✖️ لغو");
    expect(callbacks(custom)).toEqual(["dn:cancel"]);

    const config = normalizeDonationConfig([
      { key: "donation_stars_enabled", value: true },
    ], {});
    const support = donationSupportKeyboard(config, "en");
    expect(callbacks(support)).toContain("pv:settings");
    expect(callbacks(support)).toContain("pv:menu");
  });
});

describe("holiday labels in reports and private prices", () => {
  const goldData: ReportData = {
    metrics: [],
    dataPoints: [{
      symbol: "XAUUSD",
      label: { fa: "طلای جهانی", en: "Gold" },
      value: 2648.3,
      changePct: null,
      unit: "USD/oz",
      decimals: 2,
      source: "Gold-API.com",
      asOf: "2026-12-24T20:00:00Z",
      quality: "live",
    }],
    news: [],
    summary: "",
    dataQuality: "live",
    lastUpdated: "2026-12-25T08:00:00Z",
    generatedAt: "2026-12-25T08:00:00Z",
    timeZone: "Asia/Tehran",
  };

  it("labels gold/forex/oil reports and downgrades live to delayed", () => {
    const gold = formatReport("commodities", goldData, "fa");
    expect(gold).toContain("بازار بسته است؛ آخرین قیمت قبل از تعطیلی");
    expect(gold).not.toContain("با تأخیر");
    expect(gold).not.toContain("🟢 زنده");

    const forex = formatReport("forex", {
      ...goldData,
      dataPoints: [{
        symbol: "EURUSD",
        label: { fa: "EUR/USD", en: "EUR/USD" },
        value: 1.08,
        changePct: 0.1,
        decimals: 4,
        source: "ECB via Frankfurter",
        asOf: "2026-12-24T15:00:00Z",
        quality: "delayed",
        dateOnly: true,
      }],
      dataQuality: "delayed",
    }, "en");
    expect(forex).toContain("Market closed; latest reference rate");
    expect(forex).toContain("not today's movement");

    const oil = formatReport("commodities", {
      ...goldData,
      dataPoints: [{
        symbol: "BRENT",
        label: { fa: "نفت برنت", en: "Brent" },
        value: 73.84,
        changePct: 1.12,
        unit: "USD/bbl",
        decimals: 2,
        source: "U.S. EIA",
        asOf: "2026-12-24T00:00:00Z",
        quality: "delayed",
        dateOnly: true,
      }],
      dataQuality: "delayed",
    }, "fa");
    expect(oil).toContain("بازار بسته است؛ آخرین قیمت روزانه");
    expect(oil).toContain("نه حرکت امروز");
  });

  it("keeps crypto normal and dashboard fixtures unlabeled", () => {
    const crypto = formatReport("crypto", {
      ...goldData,
      dataPoints: [{
        symbol: "BTC",
        label: { fa: "بیت‌کوین", en: "Bitcoin" },
        value: 97250,
        changePct: 1.2,
        unit: "USD",
        decimals: 2,
        source: "CoinGecko",
        asOf: "2026-12-25T08:00:00Z",
        quality: "live",
      }],
    }, "fa");
    expect(crypto).not.toContain("بازار تعطیل است");
    expect(crypto).not.toContain("🟢 زنده");
    expect(reportPreviewText("gold", "fa")).not.toContain("بازار تعطیل است");
    expect(reportPreviewText("forex", "en")).not.toContain("Market closed");
  });

  it("labels private gold prices and never shows them as live on a holiday", () => {
    const text = formatPrivatePrices({
      market: "gold",
      lang: "en",
      timezone: "Asia/Tehran",
      now: new Date("2026-12-25T08:00:00Z"),
      points: goldData.dataPoints!,
    });
    expect(text).toContain("Market closed; last closing price");
    expect(text).toContain("Delayed");
    expect(text).not.toContain("🟢 Live");
  });

  it("uses ordinary market vocabulary", () => {
    expect(MARKET_LABELS.crypto).toEqual({ fa: "کریپتو", en: "Crypto" });
    expect(MARKET_LABELS.commodities).toEqual({ fa: "طلا و نفت", en: "Gold & oil" });
  });
});
