import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildAlertButtons, formatBreakingAlert } from "../supabase/functions/_shared/alerts";
import { persianEventTitle } from "../supabase/functions/_shared/economic-calendar";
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
    }))).toEqual(["🗓 تقویم کامل"]);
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
    expect(fa).toBe("\u200fمنبع: Reuters · ۱۲:۰۰\n\n\u200f#GMIB");
    expect(fa).not.toContain("<i>");

    const en = normalizeTelegramMessage("  <em>Source: Reuters</em>\n\n\n  12:00", "en");
    expect(en).toBe("\u200eSource: Reuters\n\n\u200e12:00");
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
        importance: 4,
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
    expect(text).not.toMatch(/<i>|<\/i>|\n{3,}|^[ \t]/m);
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
      .toBe("شاخص قیمت مصرف‌کنندهٔ هسته‌ای (Core CPI)");
    expect(persianEventTitle("FOMC Statement")).toBe("بیانیهٔ FOMC");
    expect(persianEventTitle("Consumer Sentiment")).toBe("احساسات مصرف‌کننده");
    expect(persianEventTitle("Building Permits")).toBe("مجوزهای ساختمانی");
  });

  it("does not send the extra test-report success confirmation", () => {
    const webhook = readFileSync(
      new URL("../supabase/functions/telegram-webhook/index.ts", import.meta.url),
      "utf8",
    );
    expect(webhook).not.toContain("✅ Test report sent.");
    expect(webhook).not.toContain("✅ گزارش آزمایشی ارسال شد.");
    expect(webhook).toContain("A test report was sent recently.");
    expect(webhook).toContain("Test report failed. Try again later.");
  });
});
