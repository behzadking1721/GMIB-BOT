import { describe, expect, it } from "vitest";
import {
  assessBreakingNews, decideAlertDelivery, evaluateSharpMove,
  formatBreakingAlert, formatCalendarAlert, formatSharpMoveAlert,
  inQuietHours, normalizeAlertSettings, newsRelevantToChat,
} from "../supabase/functions/_shared/alerts";
import { categorize } from "../supabase/functions/_shared/news-helpers";
import { rankAndDedupeNews } from "../supabase/functions/_shared/market-data";
import {
  calendarAlertPhase, calendarProviderStatus, calendarRelevantToChat,
  parseLicensedCalendarPayload, type EconomicEvent,
} from "../supabase/functions/_shared/economic-calendar";

const now = new Date("2026-12-24T12:00:00Z");
const fresh = "2026-12-24T11:45:00Z";

describe("breaking eligibility", () => {
  it("suppresses holiday closures and minor hacks", () => {
    expect(assessBreakingNews({
      title: "Heads up: Which markets are closed over the Christmas holidays?",
      market: "forex", published_at: fresh, source_name: "ForexLive RSS",
      url: "https://example.com/a", importance: 5, is_breaking: true,
    }, now).eligible).toBe(false);
    expect(assessBreakingNews({
      title: "Evernode hack drains small protocol treasury",
      market: "crypto", published_at: fresh, source_name: "Cointelegraph",
      url: "https://example.com/b", importance: 5, is_breaking: true,
    }, now).suppressedBy).toBe("minor-hack");
  });
  it("accepts major exchange distress and surprise rate moves", () => {
    expect(assessBreakingNews({
      title: "Binance halts withdrawals after security incident",
      market: "crypto", published_at: fresh, source_name: "Reuters",
      url: "https://reuters.com/a",
    }, now).eligible).toBe(true);
    expect(assessBreakingNews({
      title: "Federal Reserve cuts interest rate in surprise emergency decision",
      market: "economy", published_at: fresh, source_name: "CNBC",
      url: "https://cnbc.com/a",
    }, now).eligible).toBe(true);
  });
  it("rejects stale news even with a strong signal", () => {
    expect(assessBreakingNews({
      title: "Binance halts withdrawals",
      market: "crypto", published_at: "2026-12-24T06:00:00Z",
      source_name: "Reuters", url: "https://reuters.com/a",
    }, now).eligible).toBe(false);
  });
  it("collector categorization no longer over-marks closures/minor hacks", () => {
    expect(categorize("Markets closed over Christmas holidays", "forex"))
      .toMatchObject({ importance: 1, isBreaking: false });
    expect(categorize("Small protocol hack reported", "crypto"))
      .toMatchObject({ importance: 2, isBreaking: false });
  });
  it("ranking sinks holiday closure below real macro news", () => {
    const ranked = rankAndDedupeNews([
      { title: "Which markets are closed over the Christmas holidays?", url: "https://x/1", market: "forex", published_at: fresh, importance: 5, is_breaking: true, source_name: "ForexLive RSS" },
      { title: "Dollar retreats after U.S. inflation data", url: "https://x/2", market: "forex", published_at: fresh, importance: 3, source_name: "Investing.com RSS" },
    ], now, 2);
    expect(ranked[0].url).toBe("https://x/2");
  });
});

describe("relevance and anti-spam", () => {
  it("respects market and gold/oil selection", () => {
    expect(newsRelevantToChat({ market: "commodities", title: "Gold jumps 2%" }, ["commodities"], { commodities: ["oil"] })).toBe(false);
    expect(newsRelevantToChat({ market: "commodities", title: "Oil jumps 3%" }, ["commodities"], { commodities: ["oil"] })).toBe(true);
    expect(newsRelevantToChat({ market: "crypto", title: "Bitcoin ETF approved" }, ["forex"], {})).toBe(false);
  });
  it("defaults pin off and bounds caps", () => {
    const s = normalizeAlertSettings({ pin_important: "yes", breaking_daily_cap: 99 });
    expect(s.pinImportant).toBe(false);
    expect(s.breakingDailyCap).toBe(10);
  });
  it("quiet hours wrap midnight; critical can bypass", () => {
    expect(inQuietHours(23 * 60 + 30, "23:00", "07:00")).toBe(true);
    expect(inQuietHours(12 * 60, "23:00", "07:00")).toBe(false);
    const settings = normalizeAlertSettings({});
    expect(decideAlertDelivery({
      kind: "breaking_news", settings, history: [], now, localMinutes: 0,
    })).toEqual({ allowed: false, reason: "quiet-hours" });
    expect(decideAlertDelivery({
      kind: "breaking_news", settings, history: [], now, localMinutes: 0, critical: true,
    }).allowed).toBe(true);
  });
  it("enforces daily cap and cooldown", () => {
    const settings = normalizeAlertSettings({});
    const history = [0, 1, 2].map((h) => ({
      kind: "breaking_news" as const,
      sentAt: new Date(now.getTime() - (h + 2) * 3600_000).toISOString(),
    }));
    expect(decideAlertDelivery({
      kind: "breaking_news", settings, history, now, localMinutes: 720,
    }).reason).toBe("daily-cap");
    expect(decideAlertDelivery({
      kind: "breaking_news", settings, now, localMinutes: 720,
      history: [{ kind: "breaking_news", sentAt: new Date(now.getTime() - 10 * 60_000).toISOString() }],
    }).reason).toBe("cooldown");
  });
});

describe("calendar provider and phases", () => {
  const nfp: EconomicEvent = {
    title: "Non-Farm Payrolls", currency: "USD", impact: "high",
    startsAt: "2026-12-24T12:30:00Z", forecast: "180K", previous: "150K",
    sourceName: "Licensed calendar", url: "https://example.com/nfp",
  };
  it("official free calendar is the default lawful provider", () => {
    expect(calendarProviderStatus({})).toMatchObject({ provider: "official", active: true, supportsActual: true });
    expect(calendarProviderStatus({ GMIB_CALENDAR_PROVIDER: "none" }).active).toBe(false);
    expect(calendarProviderStatus({ GMIB_CALENDAR_PROVIDER: "forex-factory-consented" }).active).toBe(false);
    expect(calendarProviderStatus({ GMIB_FF_CALENDAR_ENABLED: "true" }).supportsActual).toBe(false);
    expect(calendarProviderStatus({
      GMIB_CALENDAR_PROVIDER: "licensed-api", GMIB_CALENDAR_API_KEY: "x",
    })).toMatchObject({ active: true, supportsActual: true });
  });
  it("30m for major, 15m only very important, result needs actual", () => {
    expect(calendarAlertPhase(nfp, new Date("2026-12-24T12:00:00Z"))).toBe("warning30");
    expect(calendarAlertPhase(nfp, new Date("2026-12-24T12:15:00Z"))).toBe("warning15");
    const medium: EconomicEvent = { ...nfp, title: "Retail Sales", impact: "high" };
    expect(calendarAlertPhase(medium, new Date("2026-12-24T12:15:00Z"))).toBeNull();
    expect(calendarAlertPhase(nfp, new Date("2026-12-24T12:35:00Z"))).toBeNull();
    expect(calendarAlertPhase({ ...nfp, actual: "210K" }, new Date("2026-12-24T12:35:00Z"))).toBe("result");
  });
  it("parses licensed payload and relevance", () => {
    const events = parseLicensedCalendarPayload({ events: [{
      title: "Non-Farm Payrolls", currency: "USD", impact: "high",
      starts_at: nfp.startsAt, forecast: "180K", previous: "150K", actual: "210K",
    }] });
    expect(events[0].actual).toBe("210K");
    expect(calendarRelevantToChat(nfp, ["crypto"], [])).toBe(true);
    expect(calendarRelevantToChat(nfp, ["stocks"], [])).toBe(false);
  });
});

describe("sharp moves", () => {
  const obs = (asset: "BTC" | "GOLD" | "WTI", price: number, at: string) => ({
    asset, price, observedAt: at, source: "Test feed",
  });
  it("requires fresh timestamped current + ~1h baseline", () => {
    const move = evaluateSharpMove([
      obs("BTC", 100, "2026-12-24T11:00:00Z"),
      obs("BTC", 103.5, "2026-12-24T12:00:00Z"),
    ], "BTC", now);
    expect(move?.changePct).toBeCloseTo(3.5);
    expect(evaluateSharpMove([
      obs("WTI", 70, "2026-12-23T12:00:00Z"),
      obs("WTI", 73, "2026-12-24T00:00:00Z"),
    ], "WTI", now)).toBeNull(); // stale/daily data never alerts
    expect(evaluateSharpMove([
      obs("GOLD", 100, "2026-12-24T11:00:00Z"),
      obs("GOLD", 100.5, "2026-12-24T12:00:00Z"),
    ], "GOLD", now)).toBeNull(); // below 1%
  });
});

describe("alert formatting", () => {
  it("breaking: banner textbox, source hyperlink without RSS, hashtags", () => {
    const text = formatBreakingAlert({
      lang: "fa", market: "forex", title: "Fed <surprise> & rates",
      sourceName: "ForexLive RSS", url: "https://example.com/story",
      timeText: "پنجشنبه ۱۵:۰۰", critical: true,
    });
    expect(text).toContain("<blockquote>");
    expect(text).toContain('<a href="https://example.com/story">\u2066ForexLive\u2069</a>');
    expect(text).not.toContain("RSS");
    expect(text).toContain("#فارکس #خبر_فوری #اخبار_بازار #GMIB");
    expect(text).toContain("&lt;surprise&gt;");
  });
  it("calendar result compares actual/forecast/previous", () => {
    const text = formatCalendarAlert({
      lang: "fa", kind: "result", title: "Non-Farm Payrolls",
      titleFa: "اشتغال بخش غیرکشاورزی آمریکا (NFP)", currency: "USD",
      timeText: "۱۶:۰۰", actual: "210K", forecast: "180K", previous: "150K",
      sourceName: "Licensed calendar", url: "https://example.com/nfp", market: "economy",
    });
    expect(text).toContain("رقم منتشرشده");
    expect(text).toContain("210K");
    expect(text).toContain("#اقتصاد");
  });
  it("sharp move shows both timestamped prices and source", () => {
    const move = evaluateSharpMove([
      { asset: "BTC", price: 100, observedAt: "2026-12-24T11:00:00Z", source: "CoinGecko" },
      { asset: "BTC", price: 104, observedAt: "2026-12-24T12:00:00Z", source: "CoinGecko", sourceUrl: "https://www.coingecko.com/en/api" },
    ], "BTC", now)!;
    const text = formatSharpMoveAlert({ lang: "fa", move, timeText: "۱۵:۳۰", baselineTimeText: "۱۴:۳۰" });
    expect(text).toContain("+4.00%");
    expect(text).toContain("CoinGecko");
    expect(text).toContain("#کریپتو");
  });
});

describe("alert message spacing", () => {
  it("separates alert heading, body, footer and hashtags", () => {
    const breaking = formatBreakingAlert({
      lang: "fa", market: "crypto", title: "بیت‌کوین جهش کرد",
      summary: "قیمت در چند دقیقه بالا رفت.", sourceName: "CoinDesk",
      url: "https://example.com/btc", timeText: "۱۸:۳۰",
    });
    expect(breaking).toContain("</b>\n\n\n\u200f<blockquote>");
    expect(breaking).toContain("</blockquote>\n\n\n");
    expect(breaking).toMatch(/GMIB \| اخبار بازار[^\n]*\n\n\u200f#کریپتو/);
    expect(breaking).not.toContain("\n\n\n\n");
  });
});
