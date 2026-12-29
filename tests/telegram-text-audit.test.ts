import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("Telegram Persian text audit", () => {
  it("keeps labels consistent and avoids formal or stale copy", () => {
    const botCopy = [
      "supabase/functions/_shared/ai/format.ts",
      "supabase/functions/_shared/ai/providers/extractive.ts",
      "supabase/functions/_shared/alerts.ts",
      "supabase/functions/_shared/calendar-pin.ts",
      "supabase/functions/_shared/donations.ts",
      "supabase/functions/_shared/onboarding.ts",
      "supabase/functions/_shared/private-chat.ts",
      "supabase/functions/_shared/telegram-settings.ts",
      "supabase/functions/telegram-webhook/index.ts",
      "supabase/functions/worker-tick/report-format.ts",
    ].map(read).join("\n");

    expect(botCopy).toContain("پین رویداد قرمز");
    expect(botCopy).toContain("🧪 تست گزارش");
    expect(botCopy).toContain("منبع خبر را از <b>تنظیمات ← منبع خبر</b> اضافه کن");
    for (const stale of [
      "پین خبر قرمز",
      "🧪 گزارش آزمایشی",
      "🧪 ارسال گزارش آزمایشی",
      "صرفاً اطلاع‌رسانی است",
      "شواهد کافی برای پاسخ مطمئن",
      "رویداد مهم پیش‌رویی",
      "دادهٔ معتبری در دسترس نیست",
      "قیمت به‌روز در دسترس نیست",
      "پاسخ جایگزین بدون هوش مصنوعی",
      "برای منبع شخصی و تنظیم دقیق‌تر",
    ]) {
      expect(botCopy).not.toContain(stale);
    }
  });
});
