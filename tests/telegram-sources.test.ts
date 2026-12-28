import { describe, expect, it } from "vitest";
import {
  buildOnboardingCallback,
  onboardingKeyboard,
  parseOnboardingCallback,
} from "../supabase/functions/_shared/onboarding";
import {
  sourceHealthReason,
  telegramSettingsKeyboard,
  telegramSettingsText,
} from "../supabase/functions/_shared/telegram-settings";

const sourceId = "123e4567-e89b-12d3-a456-426614174000";
const row: any = {
  chat_id: -1001234567890,
  title: "GMIB Test",
  language: "fa",
  timezone: "Asia/Tehran",
  enabled_markets: ["crypto", "forex"],
  asset_preferences: { commodities: ["gold", "oil"] },
  is_active: true,
  source_selection_mode: "additive",
  _schedules: [],
  _sources: [
    {
      id: sourceId,
      name: "خبر سالم",
      category: "crypto",
      feed_url: "https://example.com/feed",
      feed_format: "json",
      active: true,
      enabled: true,
      healthy: true,
      owner_chat_id: "chat-1",
    },
    {
      id: "123e4567-e89b-12d3-a456-426614174001",
      name: "خبر خراب",
      category: "forex",
      feed_url: "https://example.org/feed",
      feed_format: "rss",
      active: true,
      enabled: true,
      healthy: false,
      health_error: "Feed returned HTTP 404.",
      owner_chat_id: "chat-1",
    },
  ],
  _pendingSource: {
    market: "crypto",
    url: "https://example.com/feed",
    name: "خبر سالم",
    format: "json",
    itemCount: 12,
    latestTitle: "بیت‌کوین بالا رفت",
    latestUrl: "https://example.com/news",
  },
};

describe("Telegram news sources", () => {
  it("adds source settings to the main menu", () => {
    const keyboard = telegramSettingsKeyboard("fa", "main", row, "https://example.com");
    expect(keyboard.flat().map((button) => button.callback_data)).toContain("gmib:sources");
    expect(keyboard.flat().map((button) => button.text)).toContain("📰 منبع خبر");
  });

  it("shows green/red sources with a simple red reason and toggle/delete buttons", () => {
    const text = telegramSettingsText("fa", "sources", row);
    expect(text).toContain("🟢");
    expect(text).toContain("خبر سالم");
    expect(text).toContain("🔴");
    expect(text).toContain("خراب — سایت منبع جواب درستی نمی‌دهد");
    expect(text).toContain("منبع‌های پیش‌فرض GMIB هم فعال‌اند");
    const keyboard = telegramSettingsKeyboard("fa", "sources", row, "https://example.com");
    expect(keyboard.flat().map((button) => button.callback_data)).toContain(`gmib:sourcetoggle:${sourceId}`);
    expect(keyboard.flat().map((button) => button.callback_data)).toContain(`gmib:sourcedelete:${sourceId}`);
    expect(sourceHealthReason("abort timeout", "fa")).toContain("طول می‌کشد");
  });

  it("chooses market before explaining the RSS/Atom/JSON link", () => {
    expect(telegramSettingsText("fa", "sourceadd", row)).toContain("کدام بازار");
    const markets = telegramSettingsKeyboard("fa", "sourceadd", row, "https://example.com");
    expect(markets.flat().map((button) => button.callback_data)).toContain("gmib:sourceaddmarket:crypto");
    const prompt = telegramSettingsText("fa", "sourcelink:crypto", row);
    expect(prompt).toContain("RSS");
    expect(prompt).toContain("Atom");
    expect(prompt).toContain("JSON خبری");
    expect(prompt).toContain("https://example.com/feed");
    expect(prompt).toContain("صفحه معمولی سایت کار نمی‌کند");
  });

  it("previews source name, format, count, and latest headline before confirm", () => {
    const text = telegramSettingsText("fa", "sourceconfirm", row);
    expect(text).toContain("🟢 منبع سالم است");
    expect(text).toContain("خبر سالم");
    expect(text).toContain("JSON");
    expect(text).toContain("بیت‌کوین بالا رفت");
    const keyboard = telegramSettingsKeyboard("fa", "sourceconfirm", row, "https://example.com");
    expect(keyboard.flat().map((button) => button.callback_data)).toEqual([
      "gmib:sourceconfirm",
      "gmib:sourcecancel",
    ]);
  });

  it("keeps private channel source callbacks within Telegram limits", () => {
    const data = buildOnboardingCallback("srcdelok", -1001234567890, sourceId);
    expect(data.length).toBeLessThanOrEqual(64);
    expect(parseOnboardingCallback(data)).toEqual({
      action: "srcdelok",
      targetChatId: "-1001234567890",
      value: sourceId,
    });
    expect(parseOnboardingCallback("ob:srcmarket:-1001234567890:unknown")).toBeNull();
    const keyboard = onboardingKeyboard({
      ...row,
      onboarding_status: "completed",
    }, "fa", {
      dashboardUrl: "https://example.com",
      context: "private",
    });
    expect(keyboard.flat().map((button) => button.callback_data))
      .toContain("ob:src:-1001234567890");
  });
});
