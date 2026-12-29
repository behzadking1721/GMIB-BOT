import { describe, expect, it } from "vitest";
import {
  alertHashtags, buildAlertButtons, formatCalendarAlert,
  formatSharpMoveAlert,
} from "../supabase/functions/_shared/alerts.ts";
import {
  buildPrivateCallback, formatPrivateNews, parsePrivateCallback,
  privateActionErrorKeyboard, privateAiResultKeyboard,
  privateAskPromptKeyboard, privateAskPromptText, privateHelpKeyboard,
  privateHelpText, privateResultKeyboard, privateWhyKeyboard,
  type PrivatePreferences,
} from "../supabase/functions/_shared/private-chat.ts";
import {
  telegramSettingsKeyboard, telegramSettingsText,
} from "../supabase/functions/_shared/telegram-settings.ts";
import { buildReportButtons } from "../supabase/functions/worker-tick/report-format.ts";

const prefs: PrivatePreferences = {
  language: "fa",
  timezone: "Asia/Tehran",
  favoriteMarket: "crypto",
};

const labels = (rows: any[][]) => rows.flat().map((button) => button.text).join(" ");
const callbacks = (rows: any[][]) =>
  rows.flat().map((button) => button.callback_data).filter(Boolean);

describe("Phase B private ask and layered help", () => {
  it("prompts for a plain question without requiring /ask", () => {
    expect(privateAskPromptText("fa")).toContain("سؤالت را همین‌جا بنویس");
    expect(privateAskPromptText("fa")).not.toContain("/ask");
    expect(labels(privateAskPromptKeyboard("fa"))).toContain("✖️ لغو");
  });

  it("layers help into quick start, add, and FAQ", () => {
    const keyboard = privateHelpKeyboard("fa");
    expect(labels(keyboard)).toContain("شروع سریع");
    expect(labels(keyboard)).toContain("افزودن به گروه/کانال");
    expect(labels(keyboard)).toContain("سؤال‌های پرتکرار");
    expect(callbacks(keyboard)).toEqual([
      "pv:help:quick", "pv:help:add", "pv:help:faq", "pv:menu",
    ]);
    expect(privateHelpText("fa", "quick")).toContain("گزارش بازار");
    expect(privateHelpText("fa", "faq")).toContain("ساعت گزارش");
    expect(labels(privateHelpKeyboard("fa", "faq"))).toContain("بازگشت");
  });

  it("adds another-question and related-headline actions after AI", () => {
    const keyboard = privateAiResultKeyboard("fa", "gold", { action: "report" });
    expect(labels(keyboard)).toContain("سؤال دیگر");
    expect(labels(keyboard)).toContain("گزارش همین بازار");
    expect(callbacks(keyboard)).toContain("pv:ask");
    expect(callbacks(keyboard)).toContain("pv:report:gold");
  });
});

describe("Phase B favorite and result actions", () => {
  it("refreshes, changes market, and keeps favorite state on the result", () => {
    const price = privateResultKeyboard({
      lang: "fa", prefs, market: "gold", view: "price", asset: "XAUUSD",
    });
    expect(labels(price)).toContain("به‌روزرسانی");
    expect(labels(price)).toContain("تغییر بازار");
    expect(labels(price)).toContain("بازار محبوب من شود");
    expect(callbacks(price)).toContain("pv:refresh:price:gold:XAUUSD");
    expect(callbacks(price)).toContain("pv:favorite:gold:price");
    expect(parsePrivateCallback("pv:refresh:price:gold:XAUUSD")).toEqual({
      action: "refresh", view: "price", market: "gold", asset: "XAUUSD",
    });
    expect(parsePrivateCallback("pv:favorite:gold:price")).toEqual({
      action: "favorite", market: "gold", view: "price",
    });

    const favorite = privateResultKeyboard({
      lang: "fa", prefs, market: "crypto", view: "market",
    });
    expect(labels(favorite)).toContain("📌 کریپتو، بازار محبوب من");
    expect(labels(favorite)).not.toContain("قیمت‌ها");
  });

  it("compacts why buttons into one numbered row and explains them", () => {
    const news = [1, 2, 3].map((index) => ({
      id: `11111111-1111-4111-8111-11111111111${index}`,
      title: [
        "Bitcoin ETF inflows rise as institutions add exposure",
        "Ethereum upgrade timeline clarified by core developers",
        "Solana network activity climbs after validator update",
      ][index - 1],
      url: `https://example.com/${index}`,
      market: "crypto",
      published_at: new Date().toISOString(),
      source_name: "Example RSS",
      importance: 3,
    }));
    const persianNews = news.map((item, index) => ({
      ...item,
      ai_headline: ["ورود پول به صندوق بیت‌کوین بیشتر شد", "زمان ارتقای اتریوم روشن شد", "فعالیت شبکه سولانا بالا رفت"][index],
      ai_origin: "cache",
    }));
    const why = privateWhyKeyboard("fa", persianNews as any);
    expect(why).toHaveLength(1);
    expect(why[0].map((button) => button.text)).toEqual([
      "🤖 چرا مهم است؟ ۱", "🤖 چرا مهم است؟ ۲", "🤖 چرا مهم است؟ ۳",
    ]);
    expect(formatPrivateNews({
      market: "crypto", news: persianNews as any, lang: "fa",
      timezone: "Asia/Tehran",
    })).toContain("دکمه شماره‌اش را بزن");
  });

  it("offers retry plus back/home on actionable errors", () => {
    const keyboard = privateActionErrorKeyboard(
      "fa", { action: "refresh", view: "calendar" },
    );
    expect(labels(keyboard)).toContain("تلاش دوباره");
    expect(labels(keyboard)).not.toContain("بازگشت");
    expect(labels(keyboard)).toContain("منوی اصلی");
  });
});

describe("Phase B group schedule and language/time", () => {
  const row: any = {
    chat_id: -1001,
    title: "GMIB Test",
    language: "fa",
    timezone: "Asia/Tehran",
    enabled_markets: ["crypto", "commodities"],
    asset_preferences: { commodities: ["gold"] },
    breaking_news_enabled: true,
    alert_settings: {},
    is_active: true,
    _schedules: [
      { report_type: "crypto", enabled: true, time_of_day: "08:00" },
      { report_type: "crypto", enabled: false, time_of_day: "20:00" },
      { report_type: "commodities", enabled: true, time_of_day: "08:00" },
    ],
  };

  it("toggles each report time separately", () => {
    const keyboard = telegramSettingsKeyboard("fa", "schedule", row, "https://example.com");
    expect(labels(keyboard)).toContain("🟢 کریپتو · ۰۸:۰۰");
    expect(labels(keyboard)).toContain("⚪ کریپتو · ۲۰:۰۰");
    expect(callbacks(keyboard)).toContain("gmib:togglescheduletime:crypto:0800");
    expect(callbacks(keyboard)).toContain("gmib:togglescheduletime:crypto:2000");
    expect(callbacks(keyboard)).not.toContain("gmib:toggleschedule:crypto");
    expect(telegramSettingsText("fa", "schedule", row)).toContain("روی هر ساعت بزن");
  });

  it("keeps only language on the language settings page", () => {
    const keyboard = telegramSettingsKeyboard("fa", "language", row, "https://example.com");
    expect(labels(keyboard)).toContain("فارسی");
    expect(labels(keyboard)).toContain("English");
    expect(labels(keyboard)).not.toContain("تهران");
    expect(callbacks(keyboard).some((callback) => callback.includes("settz"))).toBe(false);
    expect(telegramSettingsText("fa", "language", row)).toContain("🌐 زبان");
    expect(telegramSettingsText("fa", "language", row)).not.toContain("ساعت");
    expect(telegramSettingsText("fa", "main", row)).not.toContain("· ساعت:");
  });
});

describe("Phase B alert and report actions", () => {
  it("uses kind-specific hashtags and calmer calendar/sharp headings", () => {
    expect(alertHashtags("crypto", "fa", "breaking")).toContain("#خبر_فوری");
    expect(alertHashtags("forex", "fa", "calendar")).toContain("#تقویم_اقتصادی");
    expect(alertHashtags("forex", "fa", "calendar")).not.toContain("#خبر_فوری");
    expect(alertHashtags("gold", "fa", "sharp")).toContain("#حرکت_بازار");

    const calendar = formatCalendarAlert({
      lang: "fa", kind: "warning30", title: "CPI", currency: "USD",
      timeText: "today", sourceName: "BLS", url: "https://example.com",
      official: true,
    });
    expect(calendar).toContain("🟠");
    expect(calendar).toContain("منبع رسمی · بدون پیش‌بینی تحلیلگران");
    expect(calendar).toContain("#تقویم_اقتصادی");

    const sharp = formatSharpMoveAlert({
      lang: "fa",
      move: {
        asset: "BTC", changePct: 3.2, threshold: 3, critical: false,
        current: {
          asset: "BTC", price: 103200, observedAt: new Date().toISOString(),
          source: "CoinGecko",
        },
        baseline: {
          asset: "BTC", price: 100000,
          observedAt: new Date(Date.now() - 3600_000).toISOString(),
          source: "CoinGecko",
        },
      },
      timeText: "now", baselineTimeText: "before",
    });
    expect(sharp).toContain("🟠");
    expect(sharp).toContain("#حرکت_بازار");
  });

  it("builds source/why, calendar, and price/news alert buttons", () => {
    expect(labels(buildAlertButtons({
      kind: "breaking", lang: "fa",
      sourceUrl: "https://example.com/news",
      privateUrl: "https://t.me/GMIBBot?start=why_1",
    }))).toContain("چرا مهم است؟");
    expect(labels(buildAlertButtons({
      kind: "calendar", lang: "fa",
      sourceUrl: "https://example.com/official",
      privateUrl: "https://t.me/GMIBBot?start=calendar",
    }))).toContain("تقویم اقتصادی");
    expect(labels(buildAlertButtons({
      kind: "sharp", lang: "fa",
      privateUrl: "https://t.me/GMIBBot?start=price_BTC",
      relatedNewsUrl: "https://t.me/GMIBBot?start=news_crypto",
    }))).toContain("خبرهای مرتبط");
  });

  it("keeps settings and source out of member report buttons; support deep-links private", () => {
    const buttons = buildReportButtons({
      lang: "fa",
      dashboardUrl: "https://example.com/dashboard",
      botUsername: "GMIBBot",
      sourceUrl: "https://example.com/source",
    }).flat();
    expect(buttons.map((button) => button.text)).toEqual([
      "↗️ اشتراک‌گذاری", "⭐ حمایت",
    ]);
    expect(buttons[1].url).toBe("https://t.me/GMIBBot?start=support");
  });

  it("round-trips new private callbacks within Telegram limits", () => {
    for (const callback of [
      { action: "help", topic: "daily" },
      { action: "refresh", view: "calendar" },
      { action: "refresh", view: "news", market: "gold" },
      { action: "favorite", market: "oil", view: "news" },
    ] as const) {
      const encoded = buildPrivateCallback(callback as any);
      expect(encoded.length).toBeLessThanOrEqual(64);
      expect(parsePrivateCallback(encoded)).toEqual(callback);
    }
  });
});
