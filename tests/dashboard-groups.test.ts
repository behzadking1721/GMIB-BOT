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

  it("keeps many chats compact with an accessible remembered accordion", () => {
    expect(page).toContain("aria-expanded={isOpen}");
    expect(page).toContain("aria-controls={settingsId}");
    expect(page).toContain('role="region"');
    expect(page).toContain("gmib-groups-open-chats-v1");
    expect(page).toContain("window.localStorage.setItem(OPEN_CHATS_STORAGE_KEY");
    expect(page).toContain("گزارش بعدی:");
    expect(page).toContain("باز کردن همه");
    expect(page).toContain("بستن همه");
  });

  it("searches and filters chats before rendering cards", () => {
    expect(page).toContain("جست‌وجوی نام گروه یا کانال");
    expect(page).toContain("فقط کانال‌ها");
    expect(page).toContain("فقط فعال");
    expect(page).toContain("{visibleChats.map((chat) => {");
    expect(page).toContain("پاک کردن جست‌وجو و فیلترها");
  });

  it("has retryable errors and accessible switches", () => {
    expect(page).toContain("گروه‌ها و کانال‌ها بارگذاری نشدند");
    expect(page).toContain("تلاش دوباره");
    expect(page).toContain("aria-label={`فعال بودن ${chat.title}`}");
    expect(page).toContain("گزارش روزانه ${MARKET_LABELS[market].fa}");
    expect(page).toContain("<details");
  });
});
