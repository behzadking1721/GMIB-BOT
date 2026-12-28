import { describe, expect, it } from "vitest";
import {
  impactLabel,
  parseForexFactoryWeeklyJson,
  persianEventTitle,
  selectUpcomingEvents,
} from "../supabase/functions/_shared/economic-calendar";
import {
  dedupeNews,
  formatReport,
  MARKET_IDENTITY,
  TELEGRAM_MAX_CHARS,
} from "../supabase/functions/worker-tick/report-format";

const SAMPLE = [
  {
    title: "Non-Farm Employment Change",
    country: "USD",
    date: "2026-12-25T08:30:00-05:00",
    impact: "High",
    forecast: "180K",
    previous: "165K",
    url: "https://www.forexfactory.com/calendar",
  },
  {
    title: "Core CPI m/m",
    country: "USD",
    date: "2026-12-25T08:30:00-05:00",
    impact: "High",
    forecast: "0.3%",
    previous: "0.2%",
  },
  { title: "Bank Holiday", country: "EUR", date: "2026-12-25T00:00:00+01:00", impact: "Holiday" },
  { title: "", country: "USD", date: "2026-12-25T00:00:00Z", impact: "Low" },
  { title: "Broken", country: "USD", date: "not-a-date", impact: "Low" },
  "junk",
];

describe("economic calendar adapter", () => {
  it("parses the weekly export shape and skips invalid rows", () => {
    const events = parseForexFactoryWeeklyJson(SAMPLE);
    expect(events).toHaveLength(3);
    expect(events[1].title).toBe("Non-Farm Employment Change");
    expect(events[1].startsAt).toBe("2026-12-25T13:30:00.000Z");
    expect(events[1].forecast).toBe("180K");
    expect(events[1].actual).toBeUndefined();
    expect(events[1].sourceName).toBe("Forex Factory");
  });

  it("returns empty for non-array payloads", () => {
    expect(parseForexFactoryWeeklyJson(null)).toEqual([]);
    expect(parseForexFactoryWeeklyJson({})).toEqual([]);
  });

  it("labels known indicators in Persian, keeps unknown in English", () => {
    expect(persianEventTitle("Non-Farm Employment Change")).toContain("NFP");
    expect(persianEventTitle("Core CPI m/m")).toContain("CPI");
    expect(persianEventTitle("Some Obscure Index")).toBeUndefined();
    expect(impactLabel("high", "fa")).toContain("اثر بالا");
  });

  it("selects upcoming high/medium events, excluding holidays", () => {
    const events = parseForexFactoryWeeklyJson(SAMPLE);
    const now = new Date("2026-12-25T10:00:00Z");
    const selected = selectUpcomingEvents(events, now);
    expect(selected.map((e) => e.title).sort()).toEqual([
      "Core CPI m/m",
      "Non-Farm Employment Change",
    ]);
  });
});

describe("telegram report design", () => {
  const base = {
    metrics: [{ label: "BTC", value: "$97,000", change: "+2.10%" }],
    news: [
      { title: "Bitcoin <b>rises</b> & rallies", url: "https://example.com/a", source_name: "Example", importance: 4, ai_headline: "بیت‌کوین <b>بالا رفت</b> & قوی شد", ai_origin: "ai" as const },
      { title: "Bitcoin <b>rises</b> & rallies", url: "https://example.com/b", importance: 3 },
      { title: "Different headline", url: "https://example.com/a", importance: 2 },
    ],
    summary: "",
    dataQuality: "live" as const,
    lastUpdated: "2026-12-24T04:00:00Z",
    timeZone: "Asia/Tehran",
  };

  it("deduplicates headlines by title and URL", () => {
    expect(dedupeNews(base.news)).toHaveLength(1);
  });

  it("uses market identity, escapes HTML, and shows fact guardrail (fa)", () => {
    const text = formatReport("crypto", base, "fa");
    expect(text).toContain(MARKET_IDENTITY.crypto.square);
    expect(text).toContain("&lt;b&gt;بالا رفت&lt;/b&gt; &amp; قوی شد");
    expect(text).not.toContain("<b>rises</b>");
    expect(text).toContain("نه توصیه خرید یا فروش");
    expect(text.length).toBeLessThanOrEqual(TELEGRAM_MAX_CHARS);
  });

  it("renders the economic calendar section in Persian with chat timezone", () => {
    const events = selectUpcomingEvents(
      parseForexFactoryWeeklyJson(SAMPLE),
      new Date("2026-12-25T10:00:00Z"),
    );
    const text = formatReport("forex", { ...base, economicEvents: events }, "fa");
    expect(text).toContain("رویدادهای مهم امروز و پیش‌رو");
    expect(text).toContain("NFP");
    expect(text).toContain("پیش‌بینی");
    expect(text).toContain("Forex Factory");
    expect(text).toContain(MARKET_IDENTITY.forex.square);
  });

  it("keeps very long reports under the Telegram limit", () => {
    const longNews = Array.from({ length: 5 }, (_, i) => ({
      title: `Headline ${i} ${"x".repeat(900)}`,
      url: `https://example.com/${i}`,
      importance: 3,
    }));
    const text = formatReport("economy", { ...base, news: longNews }, "en");
    expect(text.length).toBeLessThanOrEqual(TELEGRAM_MAX_CHARS);
  });

  it("each market has a distinct identity hex", () => {
    const hexes = Object.values(MARKET_IDENTITY).map((i) => i.hex);
    expect(new Set(hexes).size).toBe(6);
  });
});
