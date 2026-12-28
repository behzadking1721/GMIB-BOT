import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildOnboardingCallback,
  parseOnboardingCallback,
} from "../supabase/functions/_shared/onboarding.ts";
import {
  normalizeTelegramSettingsPage,
  telegramSettingsKeyboard,
  telegramSettingsText,
} from "../supabase/functions/_shared/telegram-settings.ts";

const row = {
  chat_id: -1001234567890,
  title: "GMIB Test",
  language: "fa",
  timezone: "Asia/Tehran",
  enabled_markets: ["crypto", "forex", "commodities"],
  asset_preferences: { commodities: ["gold"] },
  is_active: true,
  _schedules: [],
};

describe("Telegram test report tab", () => {
  it("opens market selection instead of sending the first enabled market", () => {
    const main = telegramSettingsKeyboard("fa", "main", row, "https://example.test");
    expect(main.flat()).toContainEqual(expect.objectContaining({
      text: "🧪 تست گزارش",
      callback_data: "gmib:test",
    }));
    expect(normalizeTelegramSettingsPage("test")).toBe("test");
    expect(telegramSettingsText("fa", "test", row)).toContain("بازار را انتخاب کن");
    const keyboard = telegramSettingsKeyboard("fa", "test", row, "https://example.test");
    expect(keyboard.flat().map((button) => button.callback_data)).toEqual([
      "gmib:testmarket:crypto",
      "gmib:testmarket:forex",
      "gmib:testmarket:commodities",
      "gmib:menu",
    ]);
    expect(keyboard.flat().map((button) => button.text)).toContain("🧪 طلا");
  });

  it("does not offer a send button when reports are off or no market is enabled", () => {
    for (const inactive of [
      { ...row, is_active: false },
      { ...row, enabled_markets: [] },
    ]) {
      const keyboard = telegramSettingsKeyboard("fa", "test", inactive, "https://example.test");
      expect(keyboard.flat().some((button) =>
        button.callback_data?.startsWith("gmib:testmarket:"))).toBe(false);
      expect(telegramSettingsText("fa", "test", inactive)).toContain("بازار");
    }
  });

  it("carries the chosen market through the private channel callback", () => {
    const data = buildOnboardingCallback("test", row.chat_id, "forex");
    expect(parseOnboardingCallback(data)).toEqual({
      action: "test",
      targetChatId: String(row.chat_id),
      value: "forex",
    });
    expect(parseOnboardingCallback("ob:test:-1001234567890:unknown")).toBeNull();
  });

  it("sends exactly the chosen market and explains no-data without an empty report", () => {
    const webhook = readFileSync(
      new URL("../supabase/functions/telegram-webhook/index.ts", import.meta.url),
      "utf8",
    );
    expect(webhook).toContain('body: JSON.stringify({ chat_db_id: row.id, manual: true, report_type: market })');
    expect(webhook).not.toContain("report_type: enabled[0]");
    expect(webhook).toContain("گزارش خالی نفرستادم");
    expect(webhook).toContain('page === "testmarket"');
  });
});
