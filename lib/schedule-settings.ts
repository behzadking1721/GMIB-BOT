import {
  isValidTimeOfDay,
  isValidTimeZone,
  nextRunUtc,
  type Market,
} from "../supabase/functions/_shared/chat-settings";
import { marketHolidayStatus } from "../supabase/functions/_shared/market-holiday";

export interface ScheduleLike {
  id: string;
  chat_id: string;
  report_type: string;
  enabled: boolean;
  time_of_day: string;
  last_run_at: string | null;
  next_run_at: string | null;
}

export interface ScheduleChatLike {
  id: string;
  title: string;
  type: string;
  timezone: string;
  enabled_markets: string[];
  is_active: boolean;
}

export const MAX_SCHEDULES_PER_MARKET = 8;
export const DEFAULT_SCHEDULE_TIMES = ["08:00", "20:00"] as const;
export const COMMON_TIMEZONES = [
  "Asia/Tehran",
  "UTC",
  "Asia/Dubai",
  "Europe/Istanbul",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Asia/Tokyo",
  "Australia/Sydney",
] as const;

export function normalizeScheduleSearch(value: string): string {
  return value
    .toLocaleLowerCase("fa-IR")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[‌‍]/g, " ")
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/\s+/g, " ")
    .trim();
}

export function chatTypeLabelFa(type: string): string {
  if (type === "channel") return "کانال";
  if (type === "private") return "چت خصوصی";
  return "گروه";
}

export function formatTimeFa(timeOfDay: string): string {
  if (!isValidTimeOfDay(timeOfDay)) return timeOfDay || "ساعت نامعتبر";
  const [hour, minute] = timeOfDay.split(":").map(Number);
  return `${hour.toLocaleString("fa-IR", { minimumIntegerDigits: 2 })}:${minute.toLocaleString("fa-IR", { minimumIntegerDigits: 2 })}`;
}

export function formatScheduleDateFa(value: Date | string | null, timezone: string): string {
  if (!value) return "ثبت نشده";
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "زمان نامعتبر";
  const zone = isValidTimeZone(timezone) ? timezone : "Asia/Tehran";
  try {
    return new Intl.DateTimeFormat("fa-IR", {
      timeZone: zone,
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace("T", " ") + " UTC";
  }
}

export function computedNextRun(
  schedule: Pick<ScheduleLike, "enabled" | "time_of_day">,
  timezone: string,
  now = new Date(),
): Date | null {
  if (!schedule.enabled) return null;
  return nextRunUtc(now, schedule.time_of_day, timezone || "Asia/Tehran");
}

export type ScheduleDeliveryState =
  | "will-send"
  | "disabled"
  | "chat-inactive"
  | "market-off"
  | "invalid";

export function scheduleDeliveryState(
  chat: ScheduleChatLike,
  market: Market,
  schedule: ScheduleLike,
): ScheduleDeliveryState {
  if (!isValidTimeOfDay(schedule.time_of_day) || !isValidTimeZone(chat.timezone || "Asia/Tehran")) {
    return "invalid";
  }
  if (!schedule.enabled) return "disabled";
  if (!chat.is_active) return "chat-inactive";
  if (!chat.enabled_markets.includes(market)) return "market-off";
  return "will-send";
}

export const SCHEDULE_STATE_LABELS: Record<ScheduleDeliveryState, string> = {
  "will-send": "ارسال می‌شود",
  disabled: "ساعت خاموش است",
  "chat-inactive": "چت خاموش است؛ ارسال نمی‌شود",
  "market-off": "بازار خاموش است؛ ارسال نمی‌شود",
  invalid: "ساعت یا منطقه زمانی نامعتبر است",
};

export function validateScheduleTime(
  rows: readonly ScheduleLike[],
  chatId: string,
  market: Market,
  timeOfDay: string,
  exceptScheduleId?: string,
): string | null {
  if (!isValidTimeOfDay(timeOfDay)) return "ساعت معتبر ۲۴ساعته وارد کنید؛ مثل ۰۸:۰۰.";
  const marketRows = rows.filter((row) => row.chat_id === chatId && row.report_type === market);
  if (marketRows.some((row) => row.id !== exceptScheduleId && row.time_of_day === timeOfDay)) {
    return `برای این بازار در ساعت ${formatTimeFa(timeOfDay)} از قبل زمان‌بندی وجود دارد.`;
  }
  if (!exceptScheduleId && marketRows.length >= MAX_SCHEDULES_PER_MARKET) {
    return `برای هر بازار حداکثر ${MAX_SCHEDULES_PER_MARKET.toLocaleString("fa-IR")} ساعت قابل ثبت است.`;
  }
  return null;
}

export interface SameTimeConflict {
  timeOfDay: string;
  markets: string[];
  scheduleIds: string[];
}

/** Enabled reports for different markets at the same local time. */
export function sameTimeConflicts(
  rows: readonly ScheduleLike[],
  chatId: string,
): SameTimeConflict[] {
  const byTime = new Map<string, ScheduleLike[]>();
  for (const row of rows) {
    if (row.chat_id !== chatId || !row.enabled || !isValidTimeOfDay(row.time_of_day)) continue;
    byTime.set(row.time_of_day, [...(byTime.get(row.time_of_day) ?? []), row]);
  }
  return Array.from(byTime.entries())
    .filter(([, grouped]) => new Set(grouped.map((row) => row.report_type)).size > 1)
    .map(([timeOfDay, grouped]) => ({
      timeOfDay,
      markets: Array.from(new Set(grouped.map((row) => row.report_type))),
      scheduleIds: grouped.map((row) => row.id),
    }))
    .sort((a, b) => a.timeOfDay.localeCompare(b.timeOfDay));
}

export function holidayNoteForNextRun(
  market: Market,
  nextRun: Date | null,
  timezone: string,
): string | null {
  if (!nextRun) return null;
  const holiday = marketHolidayStatus(market, nextRun, timezone);
  if (!holiday.closed) return null;
  const name = holiday.holiday === "christmas" ? "کریسمس" : "سال نوی میلادی";
  return `گزارش بعدی در تعطیلی ${name} است؛ حذف نمی‌شود و با برچسب «بازار تعطیل» و آخرین قیمت پیش از تعطیلی ارسال می‌شود.`;
}

export function friendlyScheduleError(message: string | null | undefined): string {
  const text = (message ?? "").trim();
  if (!text) return "دلیل خطا ثبت نشده است.";
  if (/duplicate key|unique constraint|already exists/i.test(text)) {
    return "برای این چت، بازار و ساعت از قبل زمان‌بندی وجود دارد.";
  }
  if (/permission|row-level security|not authorized|forbidden/i.test(text)) {
    return "اجازه تغییر این زمان‌بندی را ندارید یا نشست شما منقضی شده است.";
  }
  if (/time_of_day|check constraint/i.test(text)) return "ساعت واردشده معتبر نیست.";
  if (/fetch failed|network|timeout/i.test(text)) return "اتصال شبکه برقرار نشد؛ دوباره تلاش کنید.";
  return text;
}
