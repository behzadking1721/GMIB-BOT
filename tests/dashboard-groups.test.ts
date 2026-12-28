import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync(
  new URL("../app/dashboard/chats/page.tsx", import.meta.url),
  "utf8",
);

describe("dashboard groups", () => {
  it("is Persian-first and right-to-left", () => {
    expect(page).toContain('dir="rtl" lang="fa"');
    expect(page).toContain("گروه‌ها و کانال‌ها");
    expect(page).toContain("وصل کردن گروه یا کانال تلگرام");
    expect(page).toContain("فعال بودن چت");
    expect(page).toContain("ارسال گزارش آزمایشی");
  });

  it("keeps claim commands copyable and time-limited", () => {
    expect(page).toContain("/claimchannel");
    expect(page).toContain("۱۵ دقیقه اعتبار دارد");
    expect(page).toContain("کپی دستور");
    expect(page).toContain('dir="ltr"');
  });

  it("has retryable errors and accessible switches", () => {
    expect(page).toContain("گروه‌ها و کانال‌ها بارگذاری نشدند");
    expect(page).toContain("تلاش دوباره");
    expect(page).toContain('aria-label="فعال بودن چت"');
    expect(page).toContain("گزارش روزانه ${MARKET_LABELS[market].fa}");
    expect(page).toContain("<details");
  });
});
