import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  formatTimeFa,
  friendlyScheduleError,
  holidayNoteForNextRun,
  normalizeScheduleSearch,
  sameTimeConflicts,
  scheduleDeliveryState,
  validateScheduleTime,
  type ScheduleLike,
} from "../lib/schedule-settings";

const page = readFileSync(
  new URL("../app/dashboard/schedules/page.tsx", import.meta.url),
  "utf8",
);
const layout = readFileSync(
  new URL("../app/dashboard/layout.tsx", import.meta.url),
  "utf8",
);

const chat = {
  id: "chat-1",
  title: "گروه تست",
  type: "group",
  timezone: "Asia/Tehran",
  enabled_markets: ["crypto", "forex"],
  is_active: true,
};

function row(partial: Partial<ScheduleLike>): ScheduleLike {
  return {
    id: "row-1",
    chat_id: "chat-1",
    report_type: "crypto",
    enabled: true,
    time_of_day: "08:00",
    last_run_at: null,
    next_run_at: null,
    ...partial,
  };
}

describe("dashboard schedules", () => {
  it("is Persian-first, per-chat collapsible, searchable, and retryable", () => {
    expect(layout).toContain('label: "زمان‌بندی‌ها"');
    expect(page).toContain('dir="rtl" lang="fa"');
    expect(page).toContain("gmib-schedules-open-chats-v1");
    expect(page).toContain("aria-expanded={isOpen}");
    expect(page).toContain("aria-controls={detailsId}");
    expect(page).toContain("جست‌وجوی نام چت، بازار، ساعت یا منطقه زمانی");
    expect(page).toContain("زمان‌بندی‌ها بارگذاری نشدند");
    expect(page).toContain("تلاش دوباره");
    expect(page).toContain("تغییر یک چت روی چت‌های دیگر اثر نمی‌گذارد");
  });

  it("edits one schedule at a time with explicit save and duplicate protection", () => {
    expect(page).toContain("روشن‌کردن یک ساعت، بقیه ساعت‌های خاموش را خودکار روشن نمی‌کند");
    expect(page).toContain("ذخیره ساعت");
    expect(page).toContain("افزودن و روشن‌کردن");
    expect(page).not.toContain("onBlur={() =>");
    expect(validateScheduleTime([row({})], "chat-1", "crypto", "08:00")).toContain("از قبل");
    expect(validateScheduleTime([row({})], "chat-1", "crypto", "09:00", "row-1")).toBeNull();
    expect(validateScheduleTime([], "chat-1", "crypto", "25:00")).toContain("ساعت معتبر");
    const full = Array.from({ length: 8 }, (_, index) => row({
      id: `row-${index}`,
      time_of_day: `${String(index).padStart(2, "0")}:00`,
    }));
    expect(validateScheduleTime(full, "chat-1", "crypto", "12:00")).toContain("حداکثر");
  });

  it("explains why an enabled schedule may not send", () => {
    expect(scheduleDeliveryState(chat, "crypto", row({}))).toBe("will-send");
    expect(scheduleDeliveryState(chat, "crypto", row({ enabled: false }))).toBe("disabled");
    expect(scheduleDeliveryState({ ...chat, is_active: false }, "crypto", row({})))
      .toBe("chat-inactive");
    expect(scheduleDeliveryState(chat, "commodities", row({ report_type: "commodities" })))
      .toBe("market-off");
    expect(scheduleDeliveryState({ ...chat, timezone: "Invalid/Zone" }, "crypto", row({})))
      .toBe("invalid");
    expect(page).toContain("آخرین گزارش زمان‌بندی‌شده موفق");
    expect(page).toContain("گزارش بعدی");
  });

  it("detects same-time reports across markets without deleting them", () => {
    const conflicts = sameTimeConflicts([
      row({ id: "crypto-8" }),
      row({ id: "forex-8", report_type: "forex" }),
      row({ id: "forex-20", report_type: "forex", time_of_day: "20:00" }),
      row({ id: "disabled", report_type: "commodities", enabled: false }),
    ], "chat-1");
    expect(conflicts).toEqual([{
      timeOfDay: "08:00",
      markets: ["crypto", "forex"],
      scheduleIds: ["crypto-8", "forex-8"],
    }]);
    expect(page).toContain("این‌ها حذف نمی‌شوند");
  });

  it("clarifies Christmas/New Year holiday behavior", () => {
    const christmas = new Date("2026-12-25T10:00:00Z");
    expect(holidayNoteForNextRun("forex", christmas, "Asia/Tehran")).toContain("حذف نمی‌شود");
    expect(holidayNoteForNextRun("commodities", christmas, "Asia/Tehran")).toContain("بازار تعطیل");
    expect(holidayNoteForNextRun("crypto", christmas, "Asia/Tehran")).toBeNull();
    expect(page).toContain("کریپتو از این تعطیلی اثر نمی‌گیرد");
  });

  it("normalizes Persian search and friendly errors", () => {
    expect(normalizeScheduleSearch("ساعت ۰۸:۰۰ كريپتو")).toBe("ساعت 08:00 کریپتو");
    expect(formatTimeFa("08:05")).toBe("۰۸:۰۵");
    expect(friendlyScheduleError("duplicate key value violates unique constraint"))
      .toContain("از قبل");
    expect(friendlyScheduleError("new row violates row-level security policy"))
      .toContain("اجازه");
  });
});
