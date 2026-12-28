import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  friendlySystemLog,
  groupSystemLogs,
  safeSystemLogMeta,
  sanitizeSystemLogMessage,
  type SystemLogRow,
} from "../lib/system-logs";

const page = readFileSync(new URL("../app/dashboard/logs/page.tsx", import.meta.url), "utf8");
const layout = readFileSync(new URL("../app/dashboard/layout.tsx", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../supabase/migrations/20261224120000_multi_user_chat_claim.sql", import.meta.url),
  "utf8",
);

function log(overrides: Partial<SystemLogRow>): SystemLogRow {
  return {
    id: "log-1",
    level: "warn",
    scope: "worker-tick",
    message: "Source request timed out after 17000ms",
    meta: null,
    created_at: "2026-12-28T10:00:00Z",
    ...overrides,
  };
}

describe("dashboard system logs", () => {
  it("groups repeated errors while ignoring changing numbers and occurrence suffixes", () => {
    const groups = groupSystemLogs([
      log({ id: "1", created_at: "2026-12-28T10:00:00Z" }),
      log({
        id: "2",
        message: "Source request timed out after 9000ms (occurrence 42)",
        created_at: "2026-12-28T11:00:00Z",
      }),
      log({
        id: "3",
        level: "info",
        scope: "news-collector",
        message: "Collected 12 news items",
        created_at: "2026-12-28T12:00:00Z",
      }),
    ]);

    expect(groups).toHaveLength(2);
    expect(groups.find((group) => group.level === "warn")).toMatchObject({
      count: 2,
      firstAt: "2026-12-28T10:00:00Z",
      lastAt: "2026-12-28T11:00:00Z",
    });
  });

  it("redacts credentials, identifiers, email, URL queries, and chat titles", () => {
    const clean = sanitizeSystemLogMessage(
      "Chat registered: Private Family Group token=abc123 user_id=123456789 " +
      "email person@example.com https://example.com/path?api_key=secret " +
      "id 123e4567-e89b-12d3-a456-426614174000",
    );

    expect(clean).not.toContain("Private Family Group");
    expect(clean).not.toContain("abc123");
    expect(clean).not.toContain("123456789");
    expect(clean).not.toContain("person@example.com");
    expect(clean).not.toContain("api_key");
    expect(clean).not.toContain("123e4567");
    expect(clean).toContain("نام چت پنهان شد");
  });

  it("only exposes allowlisted safe metadata", () => {
    expect(safeSystemLogMeta({
      occurrence_count: 7,
      http_status: 429,
      chat_id: "-100123456789",
      telegram_user_id: 123456789,
      token: "secret",
      target: "@private",
    })).toEqual([
      { label: "شمار تکرار ثبت‌شده", value: "7" },
      { label: "کد HTTP", value: "429" },
    ]);
  });

  it("explains known failures in Persian", () => {
    expect(friendlySystemLog(log({
      message: "new row violates check constraint news_deliveries_status_check",
    })).title).toContain("ثبت تحویل هشدار");
    expect(friendlySystemLog(log({
      scope: "telegram-claim",
      message: "Failed chat claim for chat -100123456789",
    })).explanation).toContain("خود کد");
  });

  it("is Persian, grouped, filterable, collapsible, and accessible", () => {
    expect(layout).toContain('label: "گزارش‌های سیستم"');
    expect(page).toContain('dir="rtl" lang="fa"');
    expect(page).toContain("gmib-system-log-open-groups-v1");
    expect(page).toContain("aria-expanded={isOpen}");
    expect(page).toContain("aria-controls={detailsId}");
    expect(page).toContain("فقط خطا و هشدار");
    expect(page).toContain("پرتکرارترین‌ها");
    expect(page).toContain("بازه زمانی");
    expect(page).toContain("بخش سیستم");
    expect(page).toContain("تلاش دوباره");
    expect(page).toContain("رویدادی با این جست‌وجو و فیلترها پیدا نشد");
    expect(page).toContain('{ count: "exact", head: true }');
  });

  it("keeps operational logs main-admin-only in nav, page, and RLS", () => {
    expect(layout).toContain('"/dashboard/logs", "/dashboard/donations", "/dashboard/ai"');
    expect(page).toContain("این بخش فقط برای مدیر اصلی است");
    expect(page).toContain("if (!isAdmin) return;");
    expect(migration).toContain('CREATE POLICY "main admin read logs"');
    expect(migration).toContain("USING (private.is_main_admin())");
  });
});
