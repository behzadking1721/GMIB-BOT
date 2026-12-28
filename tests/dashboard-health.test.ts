import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  averageLatencyMs,
  dashboardSourceHealthState,
  formatLatencyFa,
  formatRelativeFa,
  recentSuccessRate,
} from "../lib/source-health";

const page = readFileSync(new URL("../app/dashboard/health/page.tsx", import.meta.url), "utf8");
const layout = readFileSync(new URL("../app/dashboard/layout.tsx", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../supabase/migrations/20261228160000_source_health_visibility.sql", import.meta.url),
  "utf8",
);

const source = {
  name: "CoinDesk", category: "crypto", kind: "rss",
  feed_url: "https://example.com/feed.xml", website: null, active: true,
};
const now = Date.parse("2026-12-28T12:00:00Z");

describe("dashboard source health", () => {
  it("classifies healthy, slow, stale, failed, inactive, and unknown sources", () => {
    expect(dashboardSourceHealthState(source, {
      checked_at: "2026-12-28T11:55:00Z", ok: true, latency_ms: 400, error: null,
    }, now)).toBe("healthy");
    expect(dashboardSourceHealthState(source, {
      checked_at: "2026-12-28T11:55:00Z", ok: true, latency_ms: 17_000, error: null,
    }, now)).toBe("slow");
    expect(dashboardSourceHealthState(source, {
      checked_at: "2026-12-28T11:00:00Z", ok: true, latency_ms: 400, error: null,
    }, now)).toBe("stale");
    expect(dashboardSourceHealthState(source, {
      checked_at: "2026-12-28T11:55:00Z", ok: false, latency_ms: 400, error: "timeout",
    }, now)).toBe("failed");
    expect(dashboardSourceHealthState({ ...source, active: false }, undefined, now)).toBe("inactive");
    expect(dashboardSourceHealthState(source, undefined, now)).toBe("unknown");
  });

  it("formats latency, relative time, success rate, and average latency in Persian", () => {
    expect(formatLatencyFa(450)).toContain("میلی‌ثانیه");
    expect(formatLatencyFa(17_000)).toContain("ثانیه");
    expect(formatRelativeFa("2026-12-28T11:45:00Z", now)).toContain("دقیقه پیش");
    const rows = [
      { checked_at: "2026-12-28T11:55:00Z", ok: true, latency_ms: 100, error: null },
      { checked_at: "2026-12-28T11:50:00Z", ok: false, latency_ms: 300, error: "x" },
    ];
    expect(recentSuccessRate(rows)).toBe(50);
    expect(averageLatencyMs(rows)).toBe(200);
  });

  it("is Persian, collapsible, searchable, filterable, sortable, and accessible", () => {
    expect(layout).toContain('label: "سلامت منابع"');
    expect(page).toContain('dir="rtl" lang="fa"');
    expect(page).toContain("gmib-source-health-open-sources-v1");
    expect(page).toContain("aria-expanded={isOpen}");
    expect(page).toContain("aria-controls={detailsId}");
    expect(page).toContain("فقط نیازمند توجه");
    expect(page).toContain("مشکل‌دارها اول");
    expect(page).toContain("کندترین پاسخ");
    expect(page).toContain("آخرین بررسی موفق");
    expect(page).toContain("بررسی‌های اخیر");
    expect(page).toContain("تلاش دوباره");
    expect(page).toContain("منبعی با این جست‌وجو و فیلترها پیدا نشد");
  });

  it("keeps ordinary users scoped to default and own source health", () => {
    expect(page).toContain("منابع دیگران نمایش داده نمی‌شوند");
    expect(page).toContain("owner_chat_id");
    expect(page).toContain("isAdmin && <SelectItem value=\"users\">منابع کاربران</SelectItem>");
    expect(migration).toContain("s.owner_id IS NULL OR s.owner_id = auth.uid()");
    expect(migration).toContain("private.is_main_admin()");
    expect(migration).not.toContain("DELETE");
  });
});
