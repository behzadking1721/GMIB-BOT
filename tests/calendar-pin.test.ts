import { describe, expect, it } from "vitest";
import {
  calendarPinUpdateDue, countdownText, formatCalendarPin, selectCalendarPinEvent,
} from "../supabase/functions/_shared/calendar-pin.ts";
import { normalizeAlertSettings, alertSettingsToJson } from "../supabase/functions/_shared/alerts.ts";
import { selectUpcomingEvents, type EconomicEvent } from "../supabase/functions/_shared/economic-calendar.ts";
import { rankAndDedupeNews } from "../supabase/functions/_shared/market-data.ts";
import { formatReport } from "../supabase/functions/worker-tick/report-format.ts";

const now = new Date("2026-12-28T16:00:00Z");
const red: EconomicEvent = {
  id: "bls-cpi:test", provider: "official", sourceId: "bls",
  title: "Consumer Price Index (CPI)", titleFa: "شاخص قیمت مصرف‌کننده (CPI)",
  currency: "USD", impact: "high", startsAt: "2026-12-28T16:30:00Z",
  previous: "CPI +0.30% m/m", sourceName: "BLS", url: "https://www.bls.gov/news.release/cpi.htm",
  veryImportant: true,
};
const orange: EconomicEvent = {
  ...red, id: "jolts:test", title: "Job Openings (JOLTS)", impact: "medium",
  startsAt: "2026-12-28T17:00:00Z",
};

describe("red calendar pin", () => {
  it("selects nearest red event and lists later red events", () => {
    const later = { ...red, id: "fomc:test", title: "FOMC", startsAt: "2026-12-29T10:00:00Z" };
    const selected = selectCalendarPinEvent([orange, later, red], ["forex"], ["gold", "oil"], now);
    expect(selected?.event.id).toBe(red.id);
    expect(selected?.others.map((e) => e.id)).toEqual([later.id]);
  });
  it("does not select orange or events more than an hour away", () => {
    expect(selectCalendarPinEvent([orange], ["forex"], [], now)).toBeNull();
    expect(selectCalendarPinEvent([{ ...red, startsAt: "2026-12-28T17:01:00Z" }], ["forex"], [], now)).toBeNull();
  });
  it("formats Persian countdown, previous and official-source note", () => {
    const text = formatCalendarPin({ lang: "fa", event: red, timeText: "دوشنبه ۱۹:۳۰", now });
    expect(text).toContain("۳۰ دقیقه مانده");
    expect(text).toContain("رقم قبلی");
    expect(text).toContain("پیش‌بینی تحلیلگران نمایش داده نمی‌شود");
    expect(countdownText(red, "fa", now)).toContain("۳۰");
  });
  it("updates every five minutes, then every minute in final ten", () => {
    expect(calendarPinUpdateDue(red, "2026-12-28T15:55:00Z", now)).toBe(true);
    expect(calendarPinUpdateDue(red, "2026-12-28T15:59:00Z", now)).toBe(false);
    expect(calendarPinUpdateDue(red, "2026-12-28T16:24:00Z", new Date("2026-12-28T16:25:00Z"))).toBe(true);
  });
  it("pin opt-in defaults off and round-trips", () => {
    expect(normalizeAlertSettings({}).pinRedCalendarEvents).toBe(false);
    const on = normalizeAlertSettings({ pin_red_calendar_events: true });
    expect(alertSettingsToJson(on).pin_red_calendar_events).toBe(true);
  });
});

describe("forex report calendar and summary", () => {
  it("selects only red/yellow events for forex", () => {
    const low = { ...red, id: "low", impact: "low" as const };
    expect(selectUpcomingEvents([low, orange, red], now, 6, ["high", "medium"]).map((e) => e.id))
      .toEqual([red.id, orange.id]);
  });
  it("shows calendar inside one forex report without pair prices", () => {
    const text = formatReport("forex", {
      metrics: [], summary: "", dataQuality: "delayed",
      lastUpdated: now.toISOString(), generatedAt: now.toISOString(), timeZone: "Asia/Tehran",
      dataPoints: [
        { symbol: "EURUSD", label: { fa: "EUR/USD", en: "EUR/USD" }, value: 1.0677, changePct: -0.17, decimals: 4, source: "ECB via Frankfurter", quality: "delayed", asOf: now.toISOString() },
        { symbol: "DXY", label: { fa: "شاخص دلار", en: "Dollar index" }, value: 106.36, changePct: 0.14, decimals: 2, source: "ECB via Frankfurter", quality: "delayed", asOf: now.toISOString() },
      ],
      news: [], economicEvents: [red, orange],
    }, "fa");
    expect(text).not.toContain("دلار امروز");
    expect(text).not.toContain("EUR/USD");
    expect(text).toContain("رویدادهای مهم فارکس");
    expect(text).toContain("🔴 اثر بالا");
    expect(text).toContain("🟡 اثر متوسط");
    expect(text).toContain("۳۰ دقیقه مانده");
  });
  it("always shows forex calendar section, explicitly empty when no red/yellow", () => {
    const text = formatReport("forex", {
      metrics: [], summary: "", dataQuality: "delayed",
      lastUpdated: now.toISOString(), generatedAt: now.toISOString(), timeZone: "Asia/Tehran",
      dataPoints: [{ symbol: "DXY", label: { fa: "شاخص دلار", en: "Dollar index" }, value: 106.36, changePct: 0.14, decimals: 2, source: "ECB via Frankfurter", quality: "delayed", asOf: now.toISOString() }],
      news: [
        { title: "Trump says Cuba attacks were successful", ai_headline: "ترامپ: حمله به کوبا کاملاً موفق بود", ai_origin: "ai", url: "https://a.test/1", source_name: "ForexLive", published_at: now.toISOString() },
        { title: "Trump: another attack on Cuba is possible", ai_headline: "ترامپ: حمله دیگری به کوبا ممکن است انجام شود", ai_origin: "ai", url: "https://a.test/2", source_name: "ForexLive", published_at: now.toISOString() },
      ],
      economicEvents: [],
    }, "fa");
    expect(text).toContain("رویدادهای مهم فارکس");
    expect(text).toContain("فعلاً خبر قرمز یا زردی");
    expect(text.match(/کوبا/g)).toHaveLength(1);
  });
  it("dedupes similar Cuba and yen stories", () => {
    const items = [
      { title: "Trump: Another attack on Cuba is possible", url: "https://a.test/1", importance: 5, published_at: now.toISOString() },
      { title: "Trump says Cuba attacks were successful, more strikes possible", url: "https://a.test/2", importance: 5, published_at: now.toISOString() },
      { title: "Asia FX: Yen hits 5-month low as BOJ flags inflation risks", url: "https://a.test/3", importance: 4, published_at: now.toISOString() },
      { title: "Yen briefly hits 5-month low after BOJ policy signals", url: "https://a.test/4", importance: 4, published_at: now.toISOString() },
    ];
    expect(rankAndDedupeNews(items, now, 5)).toHaveLength(2);
  });
});
