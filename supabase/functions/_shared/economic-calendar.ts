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
  id?: string;
  provider?: string;
  sourceId?: string;
  referencePeriod?: string;
  veryImportant?: boolean;
  resultStatus?: "official" | "pending-official-api" | "delayed-official-api" | "pending-official-release" | "key-required" | "unverified";
  resultNote?: string;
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
  [/adp/i, "اشتغال بخش خصوصی آمریکا (ADP)"],
  [/non-?farm payrolls?.*unemployment rate/i, "اشتغال بخش غیرکشاورزی و نرخ بیکاری آمریکا (NFP)"],
  [/non-?farm payrolls?|employment change/i, "اشتغال بخش غیرکشاورزی آمریکا (NFP)"],
  [/unemployment rate/i, "نرخ بیکاری"],
  [/continuing jobless/i, "درخواست‌های ادامه‌دار بیمهٔ بیکاری آمریکا"],
  [/initial jobless|unemployment claims/i, "درخواست‌های اولیهٔ بیمهٔ بیکاری آمریکا"],
  [/core cpi/i, "تورم پایهٔ آمریکا، بدون غذا و انرژی (Core CPI)"],
  [/\bcpi\b|consumer price/i, "شاخص قیمت مصرف‌کننده (CPI)"],
  [/core ppi/i, "شاخص قیمت تولیدکنندهٔ پایهٔ آمریکا (Core PPI)"],
  [/\bppi\b|producer price/i, "شاخص قیمت تولیدکننده (PPI)"],
  [/\bpce\b|personal consumption/i, "شاخص قیمت مخارج مصرف شخصی (PCE)"],
  [/\bgdp\b|gross domestic/i, "تولید ناخالص داخلی (GDP)"],
  [/retail sales/i, "خرده‌فروشی"],
  [/fomc statement/i, "بیانیهٔ فدرال رزرو (FOMC)"],
  [/federal funds rate|interest rate decision|rate statement/i, "تصمیم نرخ بهره"],
  [/monetary policy/i, "تصمیم سیاست پولی"],
  [/fomc/i, "نشست FOMC"],
  [/\bpmi\b|purchasing managers/i, "شاخص مدیران خرید (PMI)"],
  [/consumer sentiment/i, "شاخص احساسات مصرف‌کننده"],
  [/consumer confidence/i, "شاخص اعتماد مصرف‌کننده"],
  [/trade balance/i, "تراز تجاری"],
  [/building permits/i, "مجوزهای ساخت‌وساز"],
  [/housing starts/i, "آغاز ساخت مسکن"],
  [/durable goods/i, "سفارش کالاهای بادوام آمریکا"],
  [/industrial production/i, "تولید صنعتی"],
  [/crude oil inventories/i, "موجودی نفت خام"],
  [/average hourly earnings/i, "میانگین دستمزد ساعتی"],
  [/jolts|job openings/i, "فرصت‌های شغلی (JOLTS)"],
];

export function persianEventTitle(title: string, currency?: string): string | undefined {
  for (const [pattern, fa] of TITLE_FA) {
    if (!pattern.test(title)) continue;
    let label = fa;
    // "Employment Change" is NFP only for USD; other currencies must not be
    // mislabeled as the US release.
    if (/employment change/i.test(title) && !/non-?farm/i.test(title) && currency && currency.toUpperCase() !== "USD") {
      label = "تغییر اشتغال";
    }
    const period = /\bm\/m\b|month(?:ly| over month)/i.test(title) ? "ماهانه"
      : /\by\/y\b|year(?:ly| over year)/i.test(title) ? "سالانه"
      : /\bq\/q\b|quarterly/i.test(title) ? "فصلی" : undefined;
    return period ? `${label} — ${period}` : label;
  }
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
      titleFa: persianEventTitle(title, currency),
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
  impacts: CalendarImpact[] = ["high", "medium", "low", "unknown"],
): EconomicEvent[] {
  const from = now.getTime() - 2 * 60 * 60 * 1000;
  const to = now.getTime() + 36 * 60 * 60 * 1000;
  const rank: Record<CalendarImpact, number> = {
    high: 0, medium: 1, low: 2, holiday: 3, unknown: 4,
  };
  return events
    .filter((event) => {
      const at = new Date(event.startsAt).getTime();
      return at >= from && at <= to && impacts.includes(event.impact);
    })
    .sort((a, b) =>
      rank[a.impact] - rank[b.impact] || a.startsAt.localeCompare(b.startsAt))
    .slice(0, limit)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

// ---- Slice 6 provider interface + alert classification ----

export type CalendarProviderId = "official" | "none" | "forex-factory-consented" | "licensed-api";
export interface CalendarProviderStatus {
  provider: CalendarProviderId;
  active: boolean;
  reason: string;
  supportsActual: boolean;
  cacheTtlMinutes: number;
}
export interface CalendarProvider {
  id: CalendarProviderId;
  status(env: Record<string, string | undefined>): CalendarProviderStatus;
  parse(payload: unknown): EconomicEvent[];
}

/**
 * Lawful-by-default gate. No provider is active merely because code exists:
 * Forex Factory requires the operator's explicit consent assertion; a
 * licensed API requires its key + provider selection. Absent either,
 * calendar alerts stay inactive and the dashboard shows why.
 */
export function calendarProviderStatus(
  env: Record<string, string | undefined>,
): CalendarProviderStatus {
  const selected = (env.GMIB_CALENDAR_PROVIDER ?? (env.GMIB_FF_CALENDAR_ENABLED === "true" ? "forex-factory-consented" : "official")).trim().toLowerCase();
  if (selected === "official" || selected === "") {
    return {
      provider: "official",
      active: true,
      reason: "Official free calendar active: Federal Reserve, BLS, BEA, ECB, Census and EIA. GMIB impact; no consensus forecast. BEA/EIA results need free API keys; Census/PPI results are warning-only until verified.",
      supportsActual: true,
      cacheTtlMinutes: 30,
    };
  }
  if (selected === "none") {
    return { provider: "none", active: false, reason: "Calendar disabled by operator (GMIB_CALENDAR_PROVIDER=none).", supportsActual: false, cacheTtlMinutes: 360 };
  }
  if (selected === "licensed-api") {
    const hasKey = Boolean(env.GMIB_CALENDAR_API_KEY);
    return {
      provider: "licensed-api",
      active: hasKey,
      reason: hasKey ? "Licensed calendar API configured." : "Licensed calendar API selected but GMIB_CALENDAR_API_KEY is missing.",
      supportsActual: true,
      cacheTtlMinutes: 15,
    };
  }
  if (selected === "forex-factory-consented" || env.GMIB_FF_CALENDAR_ENABLED === "true") {
    const consent = env.GMIB_CALENDAR_CONSENT_CONFIRMED === "true" || env.GMIB_FF_CALENDAR_ENABLED === "true";
    return {
      provider: "forex-factory-consented",
      active: consent,
      reason: consent
        ? "Forex Factory export enabled by operator consent assertion; weekly export has no actual values, so result alerts need another provider."
        : "Forex Factory export is disabled until written consent/a lawful basis is confirmed.",
      supportsActual: false,
      cacheTtlMinutes: 360,
    };
  }
  return {
    provider: "none",
    active: false,
    reason: "No lawful economic-calendar provider is configured; calendar alerts are safely inactive.",
    supportsActual: false,
    cacheTtlMinutes: 360,
  };
}

export const forexFactoryConsentedProvider: CalendarProvider = {
  id: "forex-factory-consented",
  status: calendarProviderStatus,
  parse: parseForexFactoryWeeklyJson,
};

/** Generic licensed-API shape: {events:[{id,title,currency,impact,starts_at,forecast,previous,actual,url,source}]}. */
export function parseLicensedCalendarPayload(payload: unknown): EconomicEvent[] {
  const root = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  const rows = Array.isArray(root.events) ? root.events : Array.isArray(payload) ? payload : [];
  const events: EconomicEvent[] = [];
  for (const raw of rows as Array<Record<string, unknown>>) {
    const title = cleanValue(raw?.title);
    const currency = cleanValue(raw?.currency ?? raw?.country)?.toUpperCase();
    const starts = cleanValue(raw?.starts_at ?? raw?.startsAt ?? raw?.date);
    if (!title || !currency || !starts || Number.isNaN(new Date(starts).getTime())) continue;
    events.push({
      title,
      titleFa: persianEventTitle(title, currency),
      currency,
      impact: normalizeImpact(raw.impact),
      startsAt: new Date(starts).toISOString(),
      forecast: cleanValue(raw.forecast),
      previous: cleanValue(raw.previous),
      actual: cleanValue(raw.actual),
      url: cleanValue(raw.url),
      sourceName: cleanValue(raw.source ?? raw.sourceName) ?? "Licensed calendar",
    });
  }
  return events.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

export function isVeryImportantEvent(event: EconomicEvent): boolean {
  if (typeof event.veryImportant === "boolean") return event.veryImportant;
  return /\b(non-?farm payrolls?|nfp|federal funds rate|interest rate decision|rate decision|fomc|monetary policy decision)\b/i.test(event.title) ||
    (event.impact === "high" && /\b(cpi|core pce|gdp)\b/i.test(event.title) && event.currency === "USD");
}
export function isMajorCalendarEvent(event: EconomicEvent): boolean {
  return event.impact === "high" || isVeryImportantEvent(event);
}
export function calendarEventKey(event: EconomicEvent): string {
  if (event.id) return `calendar:${event.id}`;
  const slug = event.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
  return `calendar:${event.currency}:${slug}:${event.startsAt}`;
}
export type CalendarAlertPhase = "warning30" | "warning15" | "result" | null;
export function calendarAlertPhase(event: EconomicEvent, now = new Date()): CalendarAlertPhase {
  if (!isMajorCalendarEvent(event)) return null;
  const minutes = (new Date(event.startsAt).getTime() - now.getTime()) / 60_000;
  if (minutes <= 35 && minutes > 20) return "warning30";
  if (minutes <= 20 && minutes > 5) return isVeryImportantEvent(event) ? "warning15" : null;
  if (minutes <= 5 && minutes >= -4320) return event.actual ? "result" : null; // BLS API lag: result may arrive next day
  return null;
}
export function calendarEventMarket(event: EconomicEvent): string {
  if (/crude oil inventories|opec/i.test(event.title) || event.sourceId === "eia") return "commodities";
  if (event.currency === "USD" && /\b(cpi|nfp|non-?farm|fomc|federal funds|pce|gdp)\b/i.test(event.title)) return "economy";
  return "forex";
}
export function calendarRelevantToChat(
  event: EconomicEvent,
  enabledMarkets: string[],
  commodityAssets: string[],
): boolean {
  if (!isMajorCalendarEvent(event)) return false;
  if (/crude oil inventories/i.test(event.title) || event.sourceId === "eia") {
    return enabledMarkets.includes("commodities") && commodityAssets.includes("oil");
  }
  const priority = ["crypto", "forex", "commodities", "economy"].some((m) => enabledMarkets.includes(m));
  if (!priority) return false;
  if (event.currency === "USD") return true;
  return enabledMarkets.includes("forex") || enabledMarkets.includes("economy");
}
