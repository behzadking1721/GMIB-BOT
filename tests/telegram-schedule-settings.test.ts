import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildOnboardingCallback,
  onboardingKeyboard,
  parseOnboardingCallback,
} from "../supabase/functions/_shared/onboarding";
import {
  nextScheduleReport,
  parseCustomScheduleCommand,
  parseScheduleTimeInput,
  telegramSettingsKeyboard,
  telegramSettingsText,
} from "../supabase/functions/_shared/telegram-settings";

const row: any = {
  chat_id: -1001,
  type: "group",
  title: "GMIB Test",
  language: "fa",
  timezone: "Asia/Tehran",
  enabled_markets: ["crypto", "forex", "commodities", "stocks"],
  asset_preferences: { commodities: ["gold", "oil"] },
  breaking_news_enabled: true,
  alert_settings: {},
  is_active: true,
  _schedules: [
    { report_type: "crypto", enabled: true, time_of_day: "07:30" },
    { report_type: "forex", enabled: false, time_of_day: "08:00" },
    { report_type: "stocks", enabled: true, time_of_day: "12:00" },
  ],
};

const labels = (keyboard: any[][]) => keyboard.flat().map((button) => button.text);
const callbacks = (keyboard: any[][]) =>
  keyboard.flat().map((button) => button.callback_data).filter(Boolean);

describe("Telegram report-time submenu", () => {
  it("lists each time separately and offers adding a market time", () => {
    const keyboard = telegramSettingsKeyboard("fa", "schedule", row, "https://example.com");
    expect(labels(keyboard)).toContain("🟢 کریپتو · ۰۷:۳۰");
    expect(labels(keyboard)).toContain("⚪ فارکس · ۰۸:۰۰");
    expect(labels(keyboard)).toContain("➕ ساعت تازه");
    expect(callbacks(keyboard)).toContain("gmib:scheduleadd");
    expect(labels(keyboard)).toContain("🗑 حذف");
    expect(callbacks(keyboard)).toContain("gmib:scheduledelete:crypto:0730");
    expect(labels(keyboard).join(" ")).not.toContain("به وقت تهران");
    expect(telegramSettingsText("fa", "schedule", row)).toContain("گزارش بعدی:");
  });

  it("asks before deleting a schedule time", () => {
    const keyboard = telegramSettingsKeyboard(
      "fa", "scheduledelete:crypto:0730", row, "https://example.com",
    );
    expect(labels(keyboard)).toContain("🗑 آره، حذفش کن");
    expect(callbacks(keyboard)).toContain("gmib:deletescheduletime:crypto:0730");
    expect(telegramSettingsText("fa", "scheduledelete:crypto:0730", row))
      .toContain("ساعت <b>۰۷:۳۰</b>");
  });

  it("chooses a market before preset/custom time", () => {
    const markets = telegramSettingsKeyboard("fa", "scheduleadd", row, "https://example.com");
    expect(callbacks(markets)).toContain("gmib:scheduleaddmarket:forex");
    expect(callbacks(markets)).toContain("gmib:scheduleaddmarket:commodities");

    const times = telegramSettingsKeyboard(
      "fa", "scheduletime:forex", row, "https://example.com",
    );
    expect(labels(times)).toContain("➕ ۰۷:۳۰");
    expect(labels(times)).toContain("⚪ ۰۸:۰۰");
    expect(labels(times)).toContain("➕ ۱۲:۰۰");
    expect(labels(times)).toContain("➕ ۲۰:۰۰");
    expect(callbacks(times)).toContain("gmib:addscheduletime:forex:0730");
    expect(telegramSettingsText("fa", "scheduleadd", row)).toContain("بازار را انتخاب کن")
    expect(telegramSettingsText("fa", "scheduletime:forex", row)).toContain("09:45")
    expect(telegramSettingsText("fa", "scheduletime:forex", row)).not.toContain("/scheduletime");
  });

  it("parses Persian custom times and private channel targets", () => {
    expect(parseScheduleTimeInput("۹:۴۵")).toBe("09:45");
    expect(parseScheduleTimeInput("0945")).toBe("09:45");
    expect(parseScheduleTimeInput("25:00")).toBeNull();
    expect(parseCustomScheduleCommand("/scheduletime crypto ۹:۴۵"))
      .toEqual({ market: "crypto", timeOfDay: "09:45" });
    expect(parseCustomScheduleCommand("/scheduletime @GMIBChannel forex 12:00"))
      .toEqual({ target: "@GMIBChannel", market: "forex", timeOfDay: "12:00" });
  });

  it("computes the next enabled report in the chat timezone", () => {
    const next = nextScheduleReport(row, new Date("2026-12-29T00:00:00Z"));
    expect(next?.market).toBe("crypto");
    expect(next?.timeOfDay).toBe("07:30");
    expect(next?.at.toISOString()).toBe("2026-12-29T04:00:00.000Z");
    expect(nextScheduleReport({ ...row, is_active: false })).toBeNull();
  });

  it("keeps channel schedule callbacks target-aware and within Telegram limits", () => {
    for (const action of ["schedule", "scheduleadd"] as const) {
      const data = buildOnboardingCallback(action, -1001234567890);
      expect(data.length).toBeLessThanOrEqual(64);
      expect(parseOnboardingCallback(data)?.action).toBe(action);
    }
    const preset = buildOnboardingCallback(
      "schedulepreset", -1001234567890, "commodities_0730",
    );
    expect(preset.length).toBeLessThanOrEqual(64);
    expect(parseOnboardingCallback(preset)).toEqual({
      action: "schedulepreset",
      targetChatId: "-1001234567890",
      value: "commodities_0730",
    });

    const keyboard = onboardingKeyboard(
      { ...row, type: "channel", onboarding_status: "completed" },
      "fa",
      { dashboardUrl: "https://example.com", context: "private" },
    );
    expect(labels(keyboard)).toContain("🕒 ساعت گزارش");
    expect(callbacks(keyboard)).toContain("ob:schedule:-1001");
  });

  it("prevents duplicates and caps times per market in the webhook", () => {
    const webhook = readFileSync(
      new URL("../supabase/functions/telegram-webhook/index.ts", import.meta.url),
      "utf8",
    );
    expect(webhook).toContain('return "duplicate"');
    expect(webhook).toContain("MAX_REPORT_TIMES_PER_MARKET");
    expect(webhook).toContain('onConflict: "chat_id,report_type,time_of_day"');
    expect(webhook).toContain("handlePrivateCustomSchedule");
    expect(webhook).toContain("handlePendingScheduleTime");
    expect(webhook).toContain("rememberPendingScheduleTime(q.from, chatId, action[2])");
    expect(webhook).toContain("rememberPendingScheduleTime(q.from, row.chat_id, parsed.value)");
    expect(webhook).toContain("claimOnboardingEvent(row.id, \"callback\"");
    expect(webhook).toContain("deleteScheduleTime");
    expect(webhook).toContain('from("schedules").delete()');
  });
});
