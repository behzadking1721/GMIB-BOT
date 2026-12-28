import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  changedConfigRows,
  languageChangeNeedsConfirm,
  normalizeDashboardLanguage,
  telegramWebhookUrl,
} from "../lib/dashboard-config";

const page = readFileSync(
  new URL("../app/dashboard/settings/page.tsx", import.meta.url), "utf8");
const layout = readFileSync(
  new URL("../app/dashboard/layout.tsx", import.meta.url), "utf8");

describe("dashboard configuration", () => {
  it("normalizes missing and invalid stored language honestly", () => {
    expect(normalizeDashboardLanguage(undefined))
      .toEqual({ language: "fa", missing: true, invalid: false });
    expect(normalizeDashboardLanguage("en"))
      .toEqual({ language: "en", missing: false, invalid: false });
    expect(normalizeDashboardLanguage("de"))
      .toEqual({ language: "fa", missing: false, invalid: true });
  });

  it("writes only a changed language row", () => {
    const stored = normalizeDashboardLanguage("fa");
    expect(changedConfigRows(stored, "fa")).toEqual([]);
    expect(changedConfigRows(stored, "en"))
      .toEqual([{ key: "default_language", value: "en" }]);
    expect(changedConfigRows(normalizeDashboardLanguage(undefined), "fa"))
      .toEqual([{ key: "default_language", value: "fa" }]);
  });

  it("requires confirmation only for a real stored-language change", () => {
    expect(languageChangeNeedsConfirm(normalizeDashboardLanguage("fa"), "en")).toBe(true);
    expect(languageChangeNeedsConfirm(normalizeDashboardLanguage("fa"), "fa")).toBe(false);
    expect(languageChangeNeedsConfirm(normalizeDashboardLanguage(undefined), "en")).toBe(false);
  });

  it("builds the webhook URL only outside demo and read-only preview", () => {
    expect(telegramWebhookUrl("https://example.supabase.co/", { demo: false, readOnlyPreview: false }))
      .toBe("https://example.supabase.co/functions/v1/telegram-webhook");
    expect(telegramWebhookUrl("https://example.supabase.co", { demo: true, readOnlyPreview: false }))
      .toBeNull();
    expect(telegramWebhookUrl("https://example.supabase.co", { demo: false, readOnlyPreview: true }))
      .toBeNull();
    expect(telegramWebhookUrl("not-a-url", { demo: false, readOnlyPreview: false })).toBeNull();
  });

  it("is Persian, collapsible, main-admin only, and never shows secrets", () => {
    expect(page).toContain('dir="rtl"');
    expect(page).toContain("gmib-config-open-sections-v1");
    expect(page).toContain("aria-expanded={isSectionOpen(id)}");
    expect(page).toContain("تأیید تغییر و ذخیره");
    expect(page).toContain("تلاش دوباره");
    expect(page).toContain("هیچ داده‌ای درخواست یا");
    expect(page).not.toContain("General Configuration");
    expect(page).not.toContain("TELEGRAM_BOT_TOKEN");
    expect(layout).toContain('label: "تنظیمات"');
    expect(layout).toContain('"/dashboard/settings"');
    expect(layout).not.toContain('label: "Configuration"');
  });

  it("states honestly that the stored default does not auto-apply to chats", () => {
    expect(page).toContain("خودکار روی گروه‌ها، کانال‌ها یا چت");
    expect(page).toContain("زبان هر چت جداگانه تنظیم");
  });
});
