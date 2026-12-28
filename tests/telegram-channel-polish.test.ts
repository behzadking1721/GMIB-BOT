import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildAlertButtons, formatBreakingAlert } from "../supabase/functions/_shared/alerts";
import { persianEventTitle } from "../supabase/functions/_shared/economic-calendar";
import { headlineTopicFa } from "../supabase/functions/_shared/market-data";
import {
  buildShareSupportButtons, normalizeTelegramMessage,
} from "../supabase/functions/_shared/telegram-text";
import { buildReportButtons, formatReport } from "../supabase/functions/worker-tick/report-format";

const labels = (rows: Array<Array<{ text: string }>>) =>
  rows.flat().map((button) => button.text);

describe("channel message polish", () => {
  it("channel reports and every alert kind expose only Share + Support", () => {
    expect(labels(buildReportButtons({
      lang: "fa", botUsername: "GMIBBot", chatType: "channel",
      sourceUrl: "https://example.com/source",
    }))).toEqual(["↗️ اشتراک‌گذاری", "⭐ حمایت"]);

    for (const kind of ["breaking", "calendar", "sharp"] as const) {
      const buttons = buildAlertButtons({
        kind, lang: "en", chatType: "channel", botUsername: "GMIBBot",
        sourceUrl: "https://example.com/source",
        privateUrl: "https://t.me/GMIBBot?start=calendar",
        relatedNewsUrl: "https://t.me/GMIBBot?start=news_crypto",
      });
      expect(labels(buttons)).toEqual(["↗️ Share", "⭐ Support"]);
      expect(buttons[0][1].url).toBe("https://t.me/GMIBBot?start=support");
    }
  });

  it("keeps useful group alert actions but removes every source button", () => {
    expect(labels(buildAlertButtons({
      kind: "breaking", lang: "fa", chatType: "supergroup",
      sourceUrl: "https://example.com/story",
      privateUrl: "https://t.me/GMIBBot?start=why_1",
    }))).toEqual(["🤖 چرا مهم است؟"]);
    expect(labels(buildAlertButtons({
      kind: "calendar", lang: "fa", chatType: "group",
      sourceUrl: "https://example.com/official",
      privateUrl: "https://t.me/GMIBBot?start=calendar",
    }))).toEqual(["🗓 تقویم اقتصادی"]);
    expect(labels(buildAlertButtons({
      kind: "sharp", lang: "en", chatType: "supergroup",
      privateUrl: "https://t.me/GMIBBot?start=price_BTC",
      relatedNewsUrl: "https://t.me/GMIBBot?start=news_crypto",
    }))).toEqual(["💹 Current price", "📰 Related headlines"]);
  });

  it("omits support when donations are unavailable", () => {
    expect(labels(buildShareSupportButtons({
      lang: "en", botUsername: "GMIBBot", supportAvailable: false,
    }))).toEqual(["↗️ Share"]);
  });

  it("normalizes italics, indentation, blank runs, and line direction", () => {
    const fa = normalizeTelegramMessage(
      "  <i>منبع: Reuters</i> · ۱۲:۰۰\r\n\r\n\r\n   #GMIB  ",
      "fa",
    );
    expect(fa).toBe("\u200fمنبع: Reuters · ۱۲:۰۰\n\n\n\u200f#GMIB");
    expect(fa).not.toContain("<i>");

    const en = normalizeTelegramMessage("  <em>Source: Reuters</em>\n\n\n  12:00", "en");
    expect(en).toBe("\u200eSource: Reuters\n\n\n\u200e12:00");
  });

  it("keeps source-name links and isolates time/numbers in reports", () => {
    const text = formatReport("crypto", {
      metrics: [],
      dataPoints: [{
        symbol: "BTC", label: { fa: "بیت‌کوین", en: "Bitcoin" },
        value: 97250, changePct: 2.4, unit: "USD", decimals: 2,
        source: "CoinGecko", sourceUrl: "https://www.coingecko.com/",
        asOf: "2026-12-25T08:00:00Z", quality: "live",
      }],
      news: [{
        title: "Bitcoin ETF inflows rise", url: "https://example.com/story",
        source_name: "CoinDesk RSS", published_at: "2026-12-25T07:30:00Z",
        importance: 4, ai_headline: "ورود پول به صندوق‌های بیت‌کوین بیشتر شد", ai_origin: "ai" as const,
      }],
      summary: "", dataQuality: "live",
      lastUpdated: "2026-12-25T08:00:00Z", timeZone: "Asia/Tehran",
    }, "fa");
    expect(text).toContain(
      '<a href="https://www.coingecko.com/">\u2066CoinGecko\u2069</a>',
    );
    expect(text).toContain(
      '<a href="https://example.com/story">\u2066CoinDesk\u2069</a>',
    );
    expect(text).toContain("\u206697,250.00 USD ▲ +2.40%\u2069");
    expect(text).not.toMatch(/<i>|<\/i>|\n{4,}|^[ \t]/m);
    expect(text.split("\n").filter(Boolean).every((line) =>
      line.startsWith("\u200f") || line.startsWith("</blockquote>"))).toBe(true);
  });

  it("alert text retains the linked source name without italics", () => {
    const text = formatBreakingAlert({
      lang: "fa", market: "forex", title: "Dollar jumps",
      sourceName: "ForexLive RSS", url: "https://example.com/story",
      timeText: "پنجشنبه ۱۲:۰۰", critical: true,
    });
    expect(text).toContain(
      '<a href="https://example.com/story">\u2066ForexLive\u2069</a>',
    );
    expect(text).toContain("\u2068پنجشنبه ۱۲:۰۰\u2069");
    expect(text).not.toContain("<i>");
  });

  it("fixes economic-event Persian labels that previously collapsed", () => {
    expect(persianEventTitle("ADP Non-Farm Employment Change"))
      .toBe("اشتغال بخش خصوصی آمریکا (ADP)");
    expect(persianEventTitle("Non-Farm Payrolls and Unemployment Rate"))
      .toBe("اشتغال بخش غیرکشاورزی و نرخ بیکاری آمریکا (NFP)");
    expect(persianEventTitle("Core CPI"))
      .toBe("تورم پایهٔ آمریکا، بدون غذا و انرژی (Core CPI)");
    expect(persianEventTitle("FOMC Statement")).toBe("بیانیهٔ فدرال رزرو (FOMC)");
    expect(persianEventTitle("Consumer Sentiment")).toBe("شاخص احساسات مصرف‌کننده");
    expect(persianEventTitle("Building Permits")).toBe("مجوزهای ساخت‌وساز");
  });

  it("does not send the extra test-report success confirmation", () => {
    const webhook = readFileSync(
      new URL("../supabase/functions/telegram-webhook/index.ts", import.meta.url),
      "utf8",
    );
    expect(webhook).not.toContain("✅ Test report sent.");
    expect(webhook).not.toContain("✅ گزارش آزمایشی ارسال شد.");
    expect(webhook).toContain("A test report cannot be sent right now.");
    expect(webhook).toContain("Test report failed. Try again later.");
  });
});


describe("Persian message regressions", () => {
  it("transport normalization respects an already Persian-marked alert", () => {
    const alert = formatBreakingAlert({
      lang: "fa", market: "crypto",
      title: "Bitcoin rises after a very large institutional purchase announcement",
      summary: "A long English summary that would otherwise outnumber the Persian banner and footer in a naive language detector.",
      sourceName: "CoinDesk", url: "https://example.com/story",
      timeText: "دوشنبه ۷ دی، ۱۷:۰۰", critical: true,
    });
    expect(normalizeTelegramMessage(alert)).toBe(alert);
    expect(alert).toContain("[کریپتو] Bitcoin rises");
    expect(alert).not.toContain("\u200e\u200f");
  });

  it("truncates breaking summaries at a word boundary", () => {
    const alert = formatBreakingAlert({
      lang: "fa", market: "economy", title: "Markets move",
      summary: `${"word ".repeat(80)}tail`,
      sourceName: "Reuters", url: "https://example.com/story", timeText: "12:00",
    });
    expect(alert).toContain("word…");
    expect(alert).not.toContain("wor…");
  });

  it("avoids headline topic false positives", () => {
    expect(headlineTopicFa("Goldman Sachs raises forecast")).not.toBe("طلا");
    expect(headlineTopicFa("Gold ETF inflows rise")).toBe("طلا");
    expect(headlineTopicFa("Dollar General opens stores")).not.toBe("فارکس");
  });

  it("keeps calendar period and currency meaning in Persian labels", () => {
    expect(persianEventTitle("Core CPI m/m", "USD")).toContain("ماهانه");
    expect(persianEventTitle("Core CPI y/y", "USD")).toContain("سالانه");
    expect(persianEventTitle("Employment Change", "EUR")).toBe("تغییر اشتغال");
    expect(persianEventTitle("Employment Change", "USD")).toContain("NFP");
  });

  it("omits empty key-numbers section when only headlines exist", () => {
    const text = formatReport("stocks", {
      metrics: [], dataPoints: [], summary: "", dataQuality: "unavailable",
      lastUpdated: "2026-12-28T08:00:00Z", timeZone: "Asia/Tehran",
      news: [{ title: "Stocks rise", url: "https://example.com/stocks", source_name: "Reuters" }],
    }, "fa");
    expect(text).not.toContain("قیمت‌ها و شاخص‌های مهم");
    expect(text).toContain("مهم‌ترین خبرها");
  });
});
