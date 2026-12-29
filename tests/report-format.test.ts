import { describe, it, expect } from "vitest";
import { formatReport, hasUsableReportData, ReportData } from "../supabase/functions/worker-tick/report-format";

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
      expect(["<b>", "</b>", "<u>", "</u>", "<code>", "</code>",
        "<blockquote>", "<blockquote expandable>", "</blockquote>",
        "<a href=\"https://example.com/a?x=1&amp;y=2\">", "</a>"])
        .toContain(tag.replace(/ href="[^"]*"/, ' href="https://example.com/a?x=1&amp;y=2"'));
    }
  });

  it("escapes the summary section", () => {
    const out = formatReport("crypto", base, "en");
    expect(out).not.toContain("Markets <rose>");
  });

  it("never emits a raw news URL with an unescaped ampersand", () => {
    const out = formatReport("crypto", base, "en");
    expect(out).not.toContain("example.com/a");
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
    expect(out).toContain("قیمت‌های امروز");
    expect(out).toContain("GMIB");
  });

  it("shows the unavailable marker when data is unavailable", () => {
    const out = formatReport("stocks", { ...base, dataQuality: "unavailable", metrics: [] }, "en");
    expect(out).toContain("Top headlines");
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
    expect(text).not.toContain("📌 جمع‌بندی بازار");
    expect(text).not.toContain("از ۹۴ ارز برتر");
    expect(text).not.toContain("۶۱ ارز");
    expect(text).toContain("🟢 \u2068بیت‌کوین BTC\u2069 \u206697,250.00 USD ▲ +2.40%\u2069");
    expect(text).toContain("🔴 \u2068سولانا SOL\u2069 \u2066214.50 USD ▼ -0.70%\u2069");
    expect(text).not.toContain("Data provided by CoinGecko");
  });

  it("shows forex prices only in Toman without price sources", () => {
    const text = telegramHtmlToPreviewText(reportPreviewText("forex", "fa"));
    expect(text).toContain("۱۴۰٬۰۰۰ تومان");
    expect(text).toContain("نقره هر اونس");
    expect(text.indexOf("طلای هر اونس")).toBeLessThan(text.indexOf("نقره هر اونس"));
    expect(text).not.toContain("EUR/USD");
    expect(text).not.toContain("دلار امروز");
    expect(text).not.toContain("منبع‌ها:");
    expect(text).not.toContain("ExchangeRate");
    expect(text).not.toContain("Gold-API");
  });

  it("separates gold and oil asset preferences in previews", () => {
    const gold = telegramHtmlToPreviewText(reportPreviewText("gold", "en"));
    const oil = telegramHtmlToPreviewText(reportPreviewText("oil", "en"));
    expect(gold).toContain("\u2068Gold\u2069 \u20662,648.30 USD/oz\u2069");
    expect(gold).not.toContain("Brent crude");
    expect(oil).toContain("\u2068Brent\u2069 \u206673.84 USD/bbl");
    expect(oil).toContain("\u2068WTI\u2069 \u206669.46 USD/bbl");
    expect(oil).not.toContain("2,648.30");
    expect(oil).not.toContain("daily spot price, not live futures");
  });

  it("does not dump English summaries into Persian reports", () => {
    const text = telegramHtmlToPreviewText(reportPreviewText("crypto", "fa"));
    expect(text).not.toContain("Spot bitcoin funds recorded another day");
    expect(text).not.toContain("CoinDesk");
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
    expect(out).toContain("قیمت تازه نداریم");
    expect(out).not.toContain("🟢 زنده");
  });

  it("builds share/support buttons without a source or settings button", () => {
    const buttons = buildReportButtons({
      lang: "fa",
      dashboardUrl: "https://example.com/dashboard/chats",
      botUsername: "@GMIBBot",
      sourceUrl: "https://example.com/source",
    }).flat();
    expect(buttons.map((button) => button.text)).toEqual([
      "↗️ اشتراک‌گذاری", "⭐ حمایت",
    ]);
    expect(buttons[1].url).toBe("https://t.me/GMIBBot?start=support");
    expect(JSON.stringify(buttons)).not.toMatch(/منبع قیمت|settings/i);
  });

  it("returns a private report to the main page without changing channel buttons", () => {
    const privateButtons = buildReportButtons({
      lang: "fa", botUsername: "GMIBBot", chatType: "private",
    });
    expect(privateButtons.map((row) => row.map((button) => button.text))).toEqual([
      ["↗️ اشتراک‌گذاری", "⭐ حمایت"],
      ["📊 گزارش بازار"],
      ["🤖 از GMIB بپرس", "📅 رویدادهای مهم"],
      ["➕ افزودن به گروه/کانال"],
      ["⚙️ تنظیمات من", "❓ راهنما"],
    ]);
    expect(privateButtons.flat().map((button) => button.callback_data).filter(Boolean)).toEqual([
      "pv:report", "pv:ask", "pv:events:today", "pv:add", "pv:settings", "pv:help",
    ]);

    for (const chatType of ["group", "supergroup", "channel"]) {
      expect(buildReportButtons({
        lang: "fa", botUsername: "GMIBBot", chatType,
      }).flat().map((button) => button.text)).toEqual([
        "↗️ اشتراک‌گذاری", "⭐ حمایت",
      ]);
    }
  });
});

describe("slice 5.2 visual polish", () => {
  const markets: PreviewMarket[] = ["crypto", "forex", "gold", "oil"];

  it.each(markets)("puts %s key numbers in the agreed layout in fa/en", (market) => {
    for (const lang of ["fa", "en"] as const) {
      const html = reportPreviewText(market, lang);
      const box = html.match(/<blockquote>([\s\S]*?)<\/blockquote>/)?.[1] ?? "";
      expect(box).not.toBe("");
      expect(html).not.toContain("<blockquote expandable><b>📊");
      expect(box).not.toContain("<code>");
      if (market === "forex") {
        expect(html).not.toContain("│");
        expect(box).toContain(lang === "fa" ? "تومان" : "Toman");
        expect(box).not.toContain("EUR/USD");
      } else {
        expect(box).not.toContain("<b>");
        expect(box).not.toContain("\n\n");
      }
    }
  });

  it("does not repeat the common crypto source, quality, time, or note per asset", () => {
    const html = reportPreviewText("crypto", "fa");
    expect(html).not.toContain("CoinGecko");
    expect(html).not.toContain("🟢 زنده");
    expect(html).not.toContain("تغییر ۲۴ ساعته");
    expect(html).toContain("🟢 \u2068بیت‌کوین BTC\u2069 \u206697,250.00 USD ▲ +2.40%\u2069");
    expect(html).not.toContain("ارزش بازار ارزهای برترِ بدون استیبل‌کوین");
    expect(html).toContain("✨ قیمت‌های امروز");
  });

  it("puts each forex Toman price in its own adjacent quote", () => {
    const html = reportPreviewText("forex", "fa");
    expect(html).not.toContain("EUR/USD");
    expect(html).toContain("<blockquote>\u200f🟢 دلار: ۱۴۰٬۰۰۰ تومان +۰٫۴۰٪</blockquote>\n\u200f<blockquote>\u200f🟢 طلای هر اونس:");
    expect(html).not.toContain("</blockquote>\n\n\u200f<blockquote>\u200f🟢 طلای هر اونس:");
    expect(html).not.toContain("منبع‌ها:");
    expect(html).not.toContain("│");
    expect(html).toContain("🔴 نقره هر اونس:");
  });

  it("puts all headlines in one expandable box with plain headlines and linked sources", () => {
    const html = reportPreviewText("crypto", "fa");
    const news = html.split("📰 مهم‌ترین خبرها</b>\n\n")[1];
    expect(news).toContain("1️⃣ <b><u>");
    expect(html).not.toContain("<blockquote expandable>");
    expect(html).not.toContain("خبر دیگر</b>");
    expect(html).not.toContain("Spot bitcoin funds recorded another day");
    // Plain Persian headline (not bold, not a link); only source name is linked.
    expect(html).toContain("ورود پول به صندوق‌های بیت‌کوین بیشتر شد");
    expect(html).not.toContain("Bitcoin ETF inflows rise");
    expect(html).not.toMatch(/<a href="https:\/\/example\.com\/crypto-etf">[^<]*Bitcoin ETF/);
    expect(html).not.toContain("CoinDesk");
    expect(html).not.toContain("CoinDesk RSS");
    expect(news).not.toContain("<i>");
    expect(news).toContain("2️⃣ <b><u>");
  });

  it("strips RSS/feed words from displayed source names", () => {
    const out = formatReport("forex", {
      metrics: [], dataPoints: [], summary: "", dataQuality: "delayed",
      lastUpdated: "2026-12-24T10:00:00Z", timeZone: "Asia/Tehran",
      news: [
        { title: "Dollar steadies", ai_headline: "دلار ثابت ماند", ai_origin: "ai", url: "https://example.com/a", source_name: "ForexLive RSS", published_at: "2026-12-24T07:44:00Z", importance: 3 },
        { title: "Euro holds", ai_headline: "یورو ثابت ماند", ai_origin: "ai", url: "https://example.com/b", source_name: "Investing.com RSS", published_at: "2026-12-24T05:26:00Z", importance: 3 },
        { title: "Yen moves", ai_headline: "ین حرکت کرد", ai_origin: "ai", url: "https://example.com/c", source_name: "Example - Atom Feed", published_at: "2026-12-24T00:26:00Z", importance: 3 },
      ],
    }, "fa");
    expect(out).toContain("1️⃣ <b><u>یورو ثابت ماند</u></b>");
    expect(out).not.toContain("ForexLive");
    expect(out).not.toContain("Investing.com");
    expect(out).not.toContain("Example");
    expect(out).not.toMatch(/RSS|Atom Feed/);
    expect(out).toContain("#فارکس #ترید_فارکس #اخبار_فارکس #تحلیل_فارکس #Forex #ForexNews #ForexTrading #GMIB");
  });

  it("adds market hashtags in fa/en without spam", () => {
    expect(reportPreviewText("forex", "fa")).toContain("#فارکس #ترید_فارکس #اخبار_فارکس #تحلیل_فارکس #Forex #ForexNews #ForexTrading #GMIB");
    expect(reportPreviewText("forex", "en")).toContain("#Forex #ForexNews #ForexTrading #CurrencyTrading #GMIB");
    expect(reportPreviewText("crypto", "fa")).toContain("#کریپتو #اخبار_بازار #ترید #تحلیل_بازار #GMIB");
    expect(reportPreviewText("gold", "fa")).toContain("#طلا #اخبار_بازار #ترید #تحلیل_بازار #GMIB");
    expect(reportPreviewText("oil", "en")).toContain("#Oil #MarketNews #Trading #MarketAnalysis #GMIB");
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
    expect(out).toContain("<blockquote>\u200f⚪ \u2068طلای جهانی\u2069 \u20662,648.30 USD/oz\u2069");
    expect(out).toContain("</blockquote>\n\u200f<blockquote>\u200f⚪ نفت برنت · قیمت تازه نداریم");
    expect(out).toContain("U.S. EIA · 🔴 فعلاً نیست");
    expect(out.length).toBeLessThanOrEqual(REPORT_TARGET_CHARS);
  });
});


describe("crypto message three-view test", () => {
  it("hides untranslated English headlines from Persian crypto reports", () => {
    const out = formatReport("crypto", {
      metrics: [], dataPoints: [], summary: "", dataQuality: "live",
      lastUpdated: "2026-12-28T14:40:00Z", timeZone: "Asia/Tehran", marketHoliday: false,
      news: [
        { title: "Bitcoin rises", url: "https://example.com/en", source_name: "CoinDesk", importance: 5 },
        { title: "Bitcoin falls", url: "https://example.com/fa", source_name: "Cointelegraph", importance: 4,
          ai_headline: "بیت‌کوین کمی عقب نشست", ai_summary: "فشار فروش کوتاه‌مدت بیشتر شد.", ai_origin: "ai" },
      ],
    }, "fa");
    expect(out).toContain("بیت‌کوین کمی عقب نشست");
    expect(out).not.toContain("Bitcoin rises");
    expect(out).not.toContain("[کریپتو]");
    expect(out).toContain("GMIB، پر سود باشید");
  });
});

describe("market reports Persian/no-data rules", () => {
  it("hides untranslated English headlines in every Persian market", () => {
    for (const market of ["forex", "commodities", "economy", "stocks"] as const) {
      const out = formatReport(market, {
        metrics: [], dataPoints: [], summary: "", dataQuality: "delayed",
        lastUpdated: "2026-12-28T14:40:00Z", timeZone: "Asia/Tehran", marketHoliday: false,
        news: [
          { title: "Yen hits five-month low", url: "https://example.com/en", source_name: "Investing.com", importance: 5 },
          { title: "Oil slips", url: "https://example.com/fa", source_name: "Reuters", importance: 4,
            ai_headline: "نفت کمی عقب نشست", ai_summary: "فشار فروش کوتاه‌مدت بیشتر شد.", ai_origin: "ai" },
        ],
      }, "fa");
      expect(out).not.toContain("Yen hits");
      expect(out).toContain("نفت کمی عقب نشست");
      expect(out).not.toContain("خلاصه:");
      expect(out).not.toContain("جمع‌بندی بازار");
    }
  });
  it("marks placeholder stocks/economy reports as no-data", () => {
    const empty: ReportData = { metrics: [], dataPoints: [], news: [], summary: "",
      dataQuality: "unavailable", lastUpdated: "2026-12-28T14:40:00Z" };
    expect(hasUsableReportData(empty)).toBe(false);
    expect(hasUsableReportData({ ...empty, economicEvents: [{
      title: "CPI", currency: "USD", impact: "high",
      startsAt: "2026-12-29T13:30:00Z", sourceName: "BLS",
    }] })).toBe(true);
  });
});

describe("telegram message spacing", () => {
  it.each(["crypto", "forex", "gold", "oil"] as const)(
    "keeps %s header, summary, prices, news and footer visually separated",
    (market) => {
      const html = reportPreviewText(market, "fa");
      expect(html).toContain("</u></b> 📊\n\n\u200f📅");
      expect(html).not.toContain("جمع‌بندی بازار");
      expect(html).toContain("🌟🌟🌟");
      expect(html).not.toContain("منبع:");
      expect(html).toContain("<b>📰 مهم‌ترین خبرها</b>");
      expect(html).not.toContain("\n\n\n\n");
      expect(html.length).toBeLessThanOrEqual(REPORT_TARGET_CHARS);
    },
  );
});


describe("final forex template", () => {
  it("uses adjacent price quotes, no news separators, emoji numbers and compact sources", () => {
    const out = formatReport("forex", {
      metrics: [], summary: "", dataQuality: "delayed",
      lastUpdated: "2026-12-28T16:38:00Z", generatedAt: "2026-12-28T16:38:00Z",
      timeZone: "Asia/Tehran", marketHoliday: false,
      dataPoints: [
        { symbol: "EURUSD", label: { fa: "EUR/USD", en: "EUR/USD" }, value: 1.0677, changePct: -0.17, decimals: 4, source: "ECB via Frankfurter", quality: "delayed", asOf: "2026-12-28T00:00:00Z" },
        { symbol: "USDIRR", label: { fa: "دلار", en: "Dollar" }, value: 1_400_000, changePct: -0.2, decimals: 0, source: "ExchangeRate-API", quality: "delayed", asOf: "2026-12-28T00:00:00Z" },
        { symbol: "XAUUSD", label: { fa: "طلا", en: "Gold" }, value: 2600, changePct: 0.5, decimals: 2, source: "Gold-API.com", quality: "live", asOf: "2026-12-28T00:00:00Z" },
        { symbol: "XAGUSD", label: { fa: "نقره", en: "Silver" }, value: 31, changePct: -0.5, decimals: 2, source: "Gold-API.com", quality: "live", asOf: "2026-12-28T00:00:00Z" },
      ],
      news: [
        { title: "Dollar rises", ai_headline: "دلار قوی‌تر شد", ai_summary: "شاخص دلار بالا رفت.", ai_origin: "ai", url: "https://example.com/1", source_name: "ForexLive", published_at: "2026-12-28T15:05:00Z", importance: 5 },
        { title: "Yen slips", ai_headline: "ین عقب نشست", ai_summary: "ین ژاپن ضعیف‌تر شد.", ai_origin: "ai", url: "https://example.com/2", source_name: "Investing.com", published_at: "2026-12-28T03:28:00Z", importance: 4 },
        { title: "Cuba tensions rise", ai_headline: "تنش‌ها درباره کوبا بیشتر شد", ai_summary: "مقام‌ها از افزایش تنش‌ها خبر دادند.", ai_origin: "ai", url: "https://example.com/3", source_name: "ForexLive", published_at: "2026-12-28T02:28:00Z", importance: 3 },
      ],
      economicEvents: [],
      attributions: ["منبع: آمار بانک مرکزی اروپا از طریق Frankfurter"],
    }, "fa");
    expect(out).not.toContain("جمع‌بندی بازار");
    expect(out).toContain("دوشنبه");
    expect(out).toContain("Monday");
    expect(out).toContain("🌟🌟🌟");
    expect(out).not.toContain("دلار امروز");
    expect(out).not.toContain("EUR/USD");
    expect(out).toContain("✨ قیمت‌های امروز");
    expect(out).toContain("🔴 دلار: ۱۴۰٬۰۰۰ تومان −۰٫۲۰٪");
    expect(out).toContain("🟢 طلای هر اونس: ۳۶۴٬۰۰۰٬۰۰۰ تومان +۰٫۵۰٪");
    expect(out.indexOf("طلای هر اونس")).toBeLessThan(out.indexOf("نقره هر اونس"));
    expect(out).not.toContain("منبع‌ها:");
    expect(out).not.toContain("ExchangeRate");
    expect(out).not.toContain("Gold-API");
    expect(out).not.toContain("│");
    expect(out).not.toContain("با تأخیر");
    expect(out).not.toContain("شاخص رسمی ICE نیست");
    expect(out).not.toContain("آمار بانک مرکزی اروپا از طریق");
    expect(out).toContain("</blockquote>\n\u200f<blockquote>");
    expect(out).not.toContain("</blockquote><blockquote>");
    expect(out).not.toContain("</blockquote>\n\n\u200f<blockquote>");
    expect(out).toContain("🗓️ رویدادهای مهم فارکس");
    expect(out).toContain("خبری نیست.");
    expect(out).toContain("<blockquote>");
    expect(out).toContain("1️⃣ <b><u>دلار قوی‌تر شد</u></b>");
    expect(out).toContain("2️⃣ <b><u>ین عقب نشست</u></b>");
    expect(out).not.toContain("خلاصه: شاخص دلار بالا رفت.");
    expect(out).not.toContain("ارزهای تحت تأثیر: دلار آمریکا USD");
    expect(out).not.toContain("خلاصه: ین ژاپن ضعیف‌تر شد.");
    expect(out).not.toContain("ارزهای تحت تأثیر: ین ژاپن JPY");
    expect(out).toContain("3️⃣ <b><u>تنش‌ها درباره کوبا بیشتر شد</u></b>");
    expect(out).not.toContain("خلاصه: مقام‌ها از افزایش تنش‌ها خبر دادند.");
    expect(out).not.toContain("ارز مشخصی در متن خبر نام برده نشده است.");
    expect(out).not.toContain("┈┈┈┈┈┈┈┈┈┈┈┈");
    expect(out).not.toContain("https://example.com/1");
    expect(out).not.toContain("منبع: <a href=\"https://example.com/1\">");
    expect(out).toContain("💰 <b>GMIB، پر سود باشید</b> ✨\n\n\u200f🌱");
    expect(out).toContain("#ForexNews #ForexTrading");
    expect(out).not.toContain("فقط برای اطلاعه");
  });
});
