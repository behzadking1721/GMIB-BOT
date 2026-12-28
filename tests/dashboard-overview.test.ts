import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync(new URL("../app/dashboard/page.tsx", import.meta.url), "utf8");
const demo = readFileSync(new URL("../lib/demo-supabase.ts", import.meta.url), "utf8");

describe("dashboard overview", () => {
  it("is Persian-first and explains the scope of every count", () => {
    expect(page).toContain('dir="rtl" lang="fa"');
    expect(page).toContain("نمای کلی");
    expect(page).toContain("گروه‌ها و کانال‌های فعال");
    expect(page).toContain("۲۴ ساعت گذشته");
    expect(page).toContain("منابع عمومی و شخصی شما");
  });

  it("counts only active chats/sources and delivered reports", () => {
    expect(page).toContain('.eq("is_active", true)');
    expect(page).toContain('.in("type", ["group", "supergroup", "channel"])');
    expect(page).toContain('.eq("active", true)');
    expect(page).toContain('.not("telegram_message_id", "is", null)');
    expect(demo).toContain('case "not_is"');
    expect(demo).toContain('case "gte"');
  });

  it("does not show group admins a permanent zero news count", () => {
    expect(page).toContain("زمان‌بندی‌های فعال");
    expect(page).toContain("isMainAdmin");
  });
});
