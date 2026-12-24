// Economic-calendar adapter (Forex Factory weekly export format).
//
// IMPORTANT — licensing: Forex Factory has no documented developer API.
// Its public Notices prohibit copying/republishing/redistributing its
// content, explicitly including calendar schedules, without prior written
// consent. The weekly export files (nfs.faireconomy.media) are therefore
// NOT enabled by default in GMIB. The worker only fetches them when the
// operator explicitly sets GMIB_FF_CALENDAR_ENABLED=true, which is their
// assertion that they have consent or a lawful basis for their use.
// See docs/chat-settings.md for the route evidence and alternatives
// (paid Persian API at forexfactoryiran.ir, FXMacroData, official agency
// calendars). This module is a pure parser/labeler so the provider can be
// swapped without touching report formatting.

export type CalendarImpact = "high" | "medium" | "low" | "holiday" | "unknown";

export interface EconomicEvent {
  title: string;
  /** Persian label when a known indicator translation exists. */
  titleFa?: string;
  currency: string;
  impact: CalendarImpact;
  /** ISO instant of the release. */
  startsAt: string;
  forecast?: string;
  previous?: string;
  actual?: string;
  url?: string;
  sourceName: string;
}

export const FOREX_FACTORY_WEEKLY_JSON_URL =
  "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
export const FOREX_FACTORY_CALENDAR_URL = "https://www.forexfactory.com/calendar";

/** Common indicator names in Persian; unknown titles stay in English. */
const TITLE_FA: Array<[RegExp, string]> = [
  [/non-?farm payroll|employment change/i, "اشتغال بخش غیرکشاورزی آمریکا (NFP)"],
  [/unemployment rate/i, "نرخ بیکاری"],
  [/unemployment claims|initial jobless/i, "مدعیان بیمه بیکاری"],
  [/core cpi/i, "تورم هسته‌ای مصرف‌کننده (Core CPI)"],
  [/\bcpi\b|consumer price/i, "شاخص قیمت مصرف‌کننده (CPI)"],
  [/core ppi/i, "تورم هسته‌ای تولیدکننده (Core PPI)"],
  [/\bppi\b|producer price/i, "شاخص قیمت تولیدکننده (PPI)"],
  [/\bpce\b|personal consumption/i, "شاخص هزینه‌های مصرف شخصی (PCE)"],
  [/\bgdp\b|gross domestic/i, "تولید ناخالص داخلی (GDP)"],
  [/retail sales/i, "خرده‌فروشی"],
  [/federal funds rate|interest rate decision|rate statement|monetary policy/i, "تصمیم نرخ بهره"],
  [/fomc/i, "نشست فدرال رزرو (FOMC)"],
  [/\bpmi\b|purchasing managers/i, "شاخص مدیران خرید (PMI)"],
  [/consumer confidence|consumer sentiment/i, "اعتماد مصرف‌کننده"],
  [/trade balance/i, "تراز تجاری"],
  [/housing starts|building permits/i, "ساخت‌وساز مسکن"],
  [/durable goods/i, "سفارش کالاهای بادوام"],
  [/industrial production/i, "تولید صنعتی"],
  [/crude oil inventories/i, "موجودی نفت خام"],
  [/average hourly earnings/i, "میانگین دستمزد ساعتی"],
  [/adp non-?farm/i, "اشتغال ADP"],
  [/jolts|job openings/i, "فرصت‌های شغلی (JOLTS)"],
];

export function persianEventTitle(title: string): string | undefined {
  for (const [pattern, fa] of TITLE_FA) if (pattern.test(title)) return fa;
  return undefined;
}

export function impactLabel(impact: CalendarImpact, lang: "fa" | "en"): string {
  const labels: Record<CalendarImpact, { fa: string; en: string }> = {
    high: { fa: "🔴 اثر بالا", en: "🔴 High impact" },
    medium: { fa: "🟠 اثر متوسط", en: "🟠 Medium impact" },
    low: { fa: "🟡 اثر کم", en: "🟡 Low impact" },
    holiday: { fa: "⚪ تعطیل", en: "⚪ Holiday" },
    unknown: { fa: "⚪ نامشخص", en: "⚪ Unknown impact" },
  };
  return labels[impact][lang];
}

function normalizeImpact(value: unknown): CalendarImpact {
  const text = String(value ?? "").trim().toLowerCase();
  if (text === "high") return "high";
  if (text === "medium") return "medium";
  if (text === "low") return "low";
  if (text === "holiday") return "holiday";
  return "unknown";
}

function cleanValue(value: unknown): string | undefined {
  const text = String(value ?? "").trim();
  return text ? text : undefined;
}

/**
 * Parse the Forex Factory weekly export JSON array. Rows look like:
 * {title, country, date (ISO with offset), impact, forecast, previous, url}
 * The export carries no actual value; actual stays undefined unless a
 * future provider supplies it. Invalid rows are skipped, never invented.
 */
export function parseForexFactoryWeeklyJson(payload: unknown): EconomicEvent[] {
  if (!Array.isArray(payload)) return [];
  const events: EconomicEvent[] = [];
  for (const row of payload as Array<Record<string, unknown>>) {
    const title = cleanValue(row?.title);
    const currency = cleanValue(row?.country)?.toUpperCase();
    const dateText = cleanValue(row?.date);
    if (!title || !currency || !dateText) continue;
    const startsAt = new Date(dateText);
    if (Number.isNaN(startsAt.getTime())) continue;
    events.push({
      title,
      titleFa: persianEventTitle(title),
      currency,
      impact: normalizeImpact(row.impact),
      startsAt: startsAt.toISOString(),
      forecast: cleanValue(row.forecast),
      previous: cleanValue(row.previous),
      actual: cleanValue(row.actual),
      url: cleanValue(row.url) ?? FOREX_FACTORY_CALENDAR_URL,
      sourceName: "Forex Factory",
    });
  }
  return events.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

/**
 * Events relevant to a report: from 2 hours ago to the next 36 hours,
 * high/medium impact first, capped. Deterministic for tests via `now`.
 */
export function selectUpcomingEvents(
  events: EconomicEvent[],
  now: Date,
  limit = 5,
): EconomicEvent[] {
  const from = now.getTime() - 2 * 60 * 60 * 1000;
  const to = now.getTime() + 36 * 60 * 60 * 1000;
  const rank: Record<CalendarImpact, number> = {
    high: 0, medium: 1, low: 2, holiday: 3, unknown: 4,
  };
  return events
    .filter((event) => {
      const at = new Date(event.startsAt).getTime();
      return at >= from && at <= to && event.impact !== "holiday";
    })
    .sort((a, b) =>
      rank[a.impact] - rank[b.impact] || a.startsAt.localeCompare(b.startsAt))
    .slice(0, limit)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
