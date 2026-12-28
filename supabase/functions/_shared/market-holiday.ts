// Annual Christmas/New Year market-holiday guard for forex, gold, and oil.
//
// The closure is a global financial-market event, so the window is defined
// in UTC rather than by each chat's local calendar date. That prevents two
// common errors:
// - a Tehran morning report on 25 Dec being treated as a normal trading day;
// - a chat ahead of UTC seeing 26 Dec locally while the UTC holiday is still
//   in force, or a chat behind UTC seeing 24 Dec locally after closure began.
//
// Each holiday date closes from 22:00 UTC on the previous day (early close)
// through the end of the holiday date in UTC. When Christmas or New Year
// falls on a weekend, the observed weekday closure is included as well as
// the actual date. Crypto is deliberately unaffected.

export type MarketHolidayMarket =
  | "crypto"
  | "forex"
  | "gold"
  | "oil"
  | "commodities"
  | "stocks"
  | "iranian"
  | "economy"
  | string;

export type MarketHolidayKind = "christmas" | "new_year";

export interface MarketHolidayStatus {
  closed: boolean;
  holiday?: MarketHolidayKind;
  /** UTC holiday/observed date, YYYY-MM-DD. */
  holidayDate?: string;
  observed?: boolean;
  startsAt?: string;
  endsAt?: string;
  labelFa: string;
  labelEn: string;
}

const CLOSED_LABEL_FA = "بازار تعطیل است؛ آخرین قیمت پیش از تعطیلی";
const CLOSED_LABEL_EN = "Market closed; last closing price";
const AFFECTED = new Set(["forex", "gold", "oil", "commodities"]);

interface HolidayDate {
  kind: MarketHolidayKind;
  dateUtcMs: number;
  observed: boolean;
}

function utcDateMs(year: number, monthIndex: number, day: number): number {
  return Date.UTC(year, monthIndex, day);
}

function observedDateMs(actualMs: number): number {
  const day = new Date(actualMs).getUTCDay();
  if (day === 6) return actualMs - 24 * 60 * 60_000; // Saturday -> Friday
  if (day === 0) return actualMs + 24 * 60 * 60_000; // Sunday -> Monday
  return actualMs;
}

function holidayDatesAround(year: number): HolidayDate[] {
  const dates: HolidayDate[] = [];
  for (const candidateYear of [year - 1, year, year + 1]) {
    const actual = [
      { kind: "new_year" as const, dateUtcMs: utcDateMs(candidateYear, 0, 1) },
      { kind: "christmas" as const, dateUtcMs: utcDateMs(candidateYear, 11, 25) },
    ];
    for (const item of actual) {
      dates.push({ ...item, observed: false });
      const observed = observedDateMs(item.dateUtcMs);
      if (observed !== item.dateUtcMs) {
        dates.push({ kind: item.kind, dateUtcMs: observed, observed: true });
      }
    }
  }
  return dates.sort((a, b) => a.dateUtcMs - b.dateUtcMs);
}

export function marketHolidayStatus(
  market: MarketHolidayMarket,
  now: Date = new Date(),
  // Accepted for call-site clarity. The global UTC closure window does not
  // move with the chat timezone; see the module comment above.
  _timeZone?: string,
): MarketHolidayStatus {
  const open: MarketHolidayStatus = {
    closed: false,
    labelFa: CLOSED_LABEL_FA,
    labelEn: CLOSED_LABEL_EN,
  };
  if (!AFFECTED.has(String(market).toLowerCase())) return open;
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) return open;

  for (const holiday of holidayDatesAround(now.getUTCFullYear())) {
    const startsAtMs = holiday.dateUtcMs - 2 * 60 * 60_000; // 22:00 UTC previous day
    const endsAtMs = holiday.dateUtcMs + 24 * 60 * 60_000;
    if (nowMs >= startsAtMs && nowMs < endsAtMs) {
      return {
        closed: true,
        holiday: holiday.kind,
        holidayDate: new Date(holiday.dateUtcMs).toISOString().slice(0, 10),
        observed: holiday.observed,
        startsAt: new Date(startsAtMs).toISOString(),
        endsAt: new Date(endsAtMs).toISOString(),
        labelFa: CLOSED_LABEL_FA,
        labelEn: CLOSED_LABEL_EN,
      };
    }
  }
  return open;
}

export function isMarketHolidayClosed(
  market: MarketHolidayMarket,
  now: Date = new Date(),
  timeZone?: string,
): boolean {
  return marketHolidayStatus(market, now, timeZone).closed;
}

export function marketHolidayBanner(
  lang: "fa" | "en",
  market: MarketHolidayMarket,
): string {
  const fa = lang === "fa";
  const label = market === "forex"
    ? (fa ? "بازار تعطیل است؛ آخرین نرخ مرجع" : "Market closed; latest reference rate")
    : market === "oil"
      ? (fa ? "بازار تعطیل است؛ آخرین قیمت روزانه" : "Market closed; latest daily price")
      : (fa ? CLOSED_LABEL_FA : CLOSED_LABEL_EN);
  const note = market === "forex"
    ? (fa
        ? "تغییرها مربوط به آخرین نرخ مرجع نسبت به نرخ قبلی‌اند، نه حرکت امروز."
        : "Changes compare the last reference fixing with the previous fixing, not today's movement.")
    : market === "oil"
      ? (fa
          ? "تغییرها مربوط به آخرین مشاهده روزانه نسبت به مشاهده قبلی‌اند، نه حرکت امروز."
          : "Changes compare the last daily observation with the previous one, not today's movement.")
      : (fa
          ? "تغییرها مربوط به آخرین قیمت نسبت به قیمت قبلی‌اند، نه حرکت امروز."
          : "Changes compare the last price with the previous one, not today's movement.");
  return `⏸️ <b>${label}</b>\n${note}`;
}
