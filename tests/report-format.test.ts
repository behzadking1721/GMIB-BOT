import { describe, it, expect } from "vitest";
import { formatReport, ReportData } from "../supabase/functions/worker-tick/report-format";

const base: ReportData = {
  metrics: [
    { label: "Total market cap", value: "$1.2T", change: "+3.4%", quality: "live" },
    { label: "BTC dominance", value: "54.1%", quality: "live" },
  ],
  news: [
    { title: "Bitcoin <surges> as & ETF flows \"hit\" records", url: "https://example.com/a?x=1&y=2", importance: 4 },
  ],
  summary: "Markets <rose> sharply & volatility stayed high.",
  dataQuality: "delayed",
  lastUpdated: "2026-06-01 04:30 UTC",
};

describe("formatReport HTML safety", () => {
  it("escapes angle brackets and ampersands from metric values and news titles", () => {
    const out = formatReport("crypto", base, "en");
    expect(out).toContain("&lt;surges&gt;");
    expect(out).toContain("&amp;");
    expect(out).not.toMatch(/<surges>/);
    // Structural tags are the only permitted raw tags
    const rawTags = out.match(/<\/?[a-z]+[^>]*>/gi) ?? [];
    for (const tag of rawTags) {
      expect(["<b>", "</b>", "<i>", "</i>", "<u>", "</u>", "<code>", "</code>",
        "<blockquote>", "<blockquote expandable>", "</blockquote>",
        "<a href=\"https://example.com/a?x=1&amp;y=2\">", "</a>"])
        .toContain(tag.replace(/ href="[^"]*"/, ' href="https://example.com/a?x=1&amp;y=2"'));
    }
  });

  it("escapes the summary section", () => {
    const out = formatReport("crypto", base, "en");
    expect(out).toContain("Markets &lt;rose&gt; sharply &amp; volatility");
  });

  it("never emits a raw news URL with an unescaped ampersand", () => {
    const out = formatReport("crypto", base, "en");
    expect(out).toContain('href="https://example.com/a?x=1&amp;y=2"');
  });

  it("rejects javascript: URLs in news links", () => {
    const evil: ReportData = {
      ...base,
      news: [{ title: "innocent", url: "javascript:alert(1)", importance: 3 }],
    };
    const out = formatReport("crypto", evil, "en");
    expect(out).not.toContain("javascript:");
    expect(out).not.toMatch(/<a /);
  });

  it("renders Persian output with quality label", () => {
    const out = formatReport("crypto", base, "fa");
    expect(out).toContain("با تأخیر");
    expect(out).toContain("GMIB");
  });

  it("shows the unavailable marker when data is unavailable", () => {
    const out = formatReport("stocks", { ...base, dataQuality: "unavailable", metrics: [] }, "en");
    expect(out).toContain("Unavailable");
  });
});

import {
  buildReportButtons,
  REPORT_TARGET_CHARS,
} from "../supabase/functions/worker-tick/report-format";
import {
  reportPreviewText,
  telegramHtmlToPreviewText,
  type PreviewMarket,
} from "../lib/report-preview";

describe("slice 5 report design fixtures", () => {
  const markets: PreviewMarket[] = ["crypto", "forex", "gold", "oil"];

  it.each(markets)("renders readable Persian and English %s previews", (market) => {
    for (const lang of ["fa", "en"] as const) {
      const html = reportPreviewText(market, lang);
      const text = telegramHtmlToPreviewText(html);
      expect(html.length).toBeLessThanOrEqual(REPORT_TARGET_CHARS);
      expect(text).toContain("GMIB");
      expect(text).not.toContain("<b>");
      expect(text).not.toMatch(/donate|donation|حمایت مالی/i);
    }
  });

  it("shows crypto assets, breadth, green/red direction, and attribution", () => {
    const text = telegramHtmlToPreviewText(reportPreviewText("crypto", "fa"));
    expect(text).toContain("بیت‌کوین");
    expect(text).toContain("BNB");
    expect(text).toContain("۶۱ ارز از ۹۴");
    expect(text).toContain("🟢 بیت‌کوین 97,250.00 USD ▲ +2.40%");
    expect(text).toContain("🔴 سولانا 214.50 USD ▼ -0.70%");
    expect(text).toContain("Data provided by CoinGecko");
  });

  it("labels forex as delayed reference data and DXY as calculated", () => {
    const text = telegramHtmlToPreviewText(reportPreviewText("forex", "fa"));
    expect(text).toContain("نرخ مرجع روزانه، نه قیمت لحظه‌ای");
    expect(text).toContain("شاخص رسمی ICE نیست");
    expect(text).toContain("منبع: ECB via Frankfurter");
    expect(text).not.toContain("Source: ECB statistics via Frankfurter");
  });

  it("separates gold and oil asset preferences in previews", () => {
    const gold = telegramHtmlToPreviewText(reportPreviewText("gold", "en"));
    const oil = telegramHtmlToPreviewText(reportPreviewText("oil", "en"));
    expect(gold).toContain("Gold 2,648.30 USD/oz");
    expect(gold).not.toContain("Brent crude");
    expect(oil).toContain("Brent 73.84 USD/bbl");
    expect(oil).toContain("WTI 69.46 USD/bbl");
    expect(oil).not.toContain("Gold 2,648.30");
    expect(oil).toContain("daily spot price, not live futures");
  });

  it("does not dump English summaries into Persian reports", () => {
    const text = telegramHtmlToPreviewText(reportPreviewText("crypto", "fa"));
    expect(text).not.toContain("Spot bitcoin funds recorded another day");
    expect(text).toContain("CoinDesk");
  });

  it("handles missing and stale-looking data without presenting it as live", () => {
    const out = formatReport("commodities", {
      metrics: [],
      dataPoints: [{
        symbol: "BRENT",
        label: { fa: "نفت برنت", en: "Brent crude" },
        value: null,
        changePct: null,
        source: "U.S. EIA",
        asOf: "2026-12-01T00:00:00Z",
        quality: "unavailable",
      }],
      news: [],
      summary: "",
      dataQuality: "unavailable",
      lastUpdated: "2026-12-24T10:00:00Z",
      timeZone: "Asia/Tehran",
    }, "fa");
    expect(out).toContain("داده تازه در دسترس نیست");
    expect(out).not.toContain("🟢 زنده");
  });

  it("builds price-source/share buttons without settings and never a donation button", () => {
    const buttons = buildReportButtons({
      lang: "fa",
      dashboardUrl: "https://example.com/dashboard/chats",
      botUsername: "@GMIBBot",
      sourceUrl: "https://example.com/source",
    }).flat();
    expect(buttons.map((button) => button.text)).toEqual([
      "🔎 منبع قیمت", "↗️ اشتراک‌گذاری",
    ]);
    expect(JSON.stringify(buttons)).not.toMatch(/donate|حمایت/i);
  });
});

describe("slice 5.2 visual polish", () => {
  const markets: PreviewMarket[] = ["crypto", "forex", "gold", "oil"];

  it.each(markets)("puts %s key numbers in one non-expandable box in fa/en", (market) => {
    for (const lang of ["fa", "en"] as const) {
      const html = reportPreviewText(market, lang);
      const box = html.match(/<blockquote>([\s\S]*?)<\/blockquote>/)?.[1] ?? "";
      expect(box).not.toBe("");
      expect(html).not.toContain("<blockquote expandable><b>📊");
      expect(box).not.toContain("<code>");
      expect(box).not.toContain("<b>");
      if (market === "crypto" || market === "forex" || market === "oil") {
        expect(box).toContain("\n\n");
      }
    }
  });

  it("does not repeat the common crypto source, quality, time, or note per asset", () => {
    const html = reportPreviewText("crypto", "fa");
    expect(html.match(/CoinGecko/g)).toHaveLength(2); // context + required attribution
    expect(html.match(/🟢 زنده/g)).toHaveLength(2); // header + one context line
    expect(html.match(/تغییر ۲۴ ساعته/g)).toHaveLength(1);
    expect(html).toContain("🟢 بیت‌کوین 97,250.00 USD ▲ +2.40%");
    expect(html).toContain("ارزش ۱۰۰ ارز برتر");
  });

  it("keeps forex exceptions without repeating the daily-reference note", () => {
    const html = reportPreviewText("forex", "fa");
    expect(html.match(/نرخ مرجع روزانه، نه قیمت لحظه‌ای/g)).toHaveLength(1);
    expect(html).toContain("شاخص رسمی ICE نیست");
    expect(html).not.toContain("ECB via Frankfurter; GMIB calculation");
    expect(html).toContain("محاسباتی؛ شاخص رسمی ICE نیست");
    expect(html).toContain("🟢 EUR/USD 1.0842 ▲ +0.12%");
  });

  it("puts all headlines in one expandable box with plain headlines and linked sources", () => {
    const html = reportPreviewText("crypto", "fa");
    const news = html.split("📰 مهم‌ترین خبرها</b>\n\n")[1];
    expect(news.startsWith("<blockquote expandable>")).toBe(true);
    expect(html.match(/<blockquote expandable>/g)).toHaveLength(1);
    expect(html).not.toContain("خبر دیگر</b>");
    expect(html).not.toContain("Spot bitcoin funds recorded another day");
    // Plain headline (not bold, not a link); only source name is linked.
    expect(html).toMatch(/\d\. \[کریپتو\] Bitcoin ETF inflows rise/);
    expect(html).not.toMatch(/<a href="https:\/\/example\.com\/crypto-etf">[^<]*Bitcoin ETF/);
    expect(html).toContain('<a href="https://example.com/crypto-etf">CoinDesk</a>');
    expect(html).not.toContain("CoinDesk RSS");
    expect(news).toContain("</i>\n\n");
  });

  it("strips RSS/feed words from displayed source names", () => {
    const out = formatReport("forex", {
      metrics: [], dataPoints: [], summary: "", dataQuality: "delayed",
      lastUpdated: "2026-12-24T10:00:00Z", timeZone: "Asia/Tehran",
      news: [
        { title: "Dollar steadies", url: "https://example.com/a", source_name: "ForexLive RSS", published_at: "2026-12-24T07:44:00Z", importance: 3 },
        { title: "Euro holds", url: "https://example.com/b", source_name: "Investing.com Forex RSS", published_at: "2026-12-24T05:26:00Z", importance: 3 },
        { title: "Yen moves", url: "https://example.com/c", source_name: "Example - Atom Feed", published_at: "2026-12-24T00:26:00Z", importance: 3 },
      ],
    }, "fa");
    expect(out).toContain(">ForexLive</a>");
    expect(out).toContain(">Investing.com Forex</a>");
    expect(out).toContain(">Example</a>");
    expect(out).not.toMatch(/RSS|Atom Feed/);
    expect(out).toContain("#فارکس #اخبار_بازار #GMIB");
  });

  it("adds market hashtags in fa/en without spam", () => {
    expect(reportPreviewText("forex", "fa")).toContain("#فارکس #اخبار_بازار #GMIB");
    expect(reportPreviewText("forex", "en")).toContain("#Forex #MarketNews #GMIB");
    expect(reportPreviewText("crypto", "fa")).toContain("#کریپتو #اخبار_بازار #GMIB");
    expect(reportPreviewText("gold", "fa")).toContain("#طلا #اخبار_بازار #GMIB");
    expect(reportPreviewText("oil", "en")).toContain("#Oil #MarketNews #GMIB");
  });

  it("keeps partial data readable and labels the exception once", () => {
    const out = formatReport("commodities", {
      metrics: [],
      dataPoints: [
        {
          symbol: "XAUUSD", label: { fa: "طلای جهانی XAU/USD", en: "Gold XAU/USD" },
          value: 2648.3, changePct: null, unit: "USD/oz", decimals: 2,
          source: "Gold-API.com", asOf: "2026-12-24T10:00:00Z", quality: "live",
        },
        {
          symbol: "BRENT", label: { fa: "نفت برنت", en: "Brent crude" },
          value: null, changePct: null, source: "U.S. EIA",
          asOf: "2026-12-01T00:00:00Z", dateOnly: true, quality: "unavailable",
        },
      ],
      news: [], summary: "", dataQuality: "delayed",
      lastUpdated: "2026-12-24T10:00:00Z", timeZone: "Asia/Tehran",
    }, "fa");
    expect(out).toContain("<blockquote>⚪ طلای جهانی 2,648.30 USD/oz");
    expect(out).toContain("\n\n⚪ نفت برنت · داده تازه در دسترس نیست");
    expect(out).toContain("U.S. EIA · 🔴 در دسترس نیست");
    expect(out.length).toBeLessThanOrEqual(REPORT_TARGET_CHARS);
  });
});
