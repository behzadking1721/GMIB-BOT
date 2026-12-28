import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  aiErrorLabelFa,
  changedAiSettingRows,
  filterDashboardAiUsage,
  parseAiIntegerInput,
  sanitizeAiErrorCode,
  summarizeDashboardAiUsage,
  type DashboardAiFormConfig,
  type DashboardAiUsageRow,
} from "../lib/dashboard-ai";

const page = readFileSync(
  new URL("../app/dashboard/ai/page.tsx", import.meta.url), "utf8");
const layout = readFileSync(
  new URL("../app/dashboard/layout.tsx", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../supabase/migrations/20261224210000_modular_free_ai.sql", import.meta.url),
  "utf8",
);

function usage(overrides: Partial<DashboardAiUsageRow>): DashboardAiUsageRow {
  return {
    id: "123e4567-e89b-12d3-a456-426614174000",
    day_utc: "2026-12-28",
    provider: "cloudflare-workers-ai",
    model: "@cf/zai-org/glm-4.7-flash",
    task: "grounded_qa",
    status: "succeeded",
    estimated_units: 10,
    input_tokens: 100,
    output_tokens: 50,
    error_code: null,
    created_at: "2026-12-28T10:00:00Z",
    ...overrides,
  };
}

const form: DashboardAiFormConfig = {
  enabled: true,
  model: "@cf/zai-org/glm-4.7-flash",
  dailyUnitBudget: 8000,
  perUserDailyLimit: 5,
  summaryEnabled: true,
  whyEnabled: true,
  qaEnabled: true,
};

describe("dashboard AI", () => {
  it("summarizes budget, success, fallback, failure, cache, and top errors", () => {
    const stats = summarizeDashboardAiUsage([
      usage({ id: "a", status: "succeeded", estimated_units: 100 }),
      usage({ id: "b", status: "fallback", estimated_units: 50, error_code: "quota_exhausted" }),
      usage({ id: "c", status: "failed", estimated_units: 25, error_code: "quota_exhausted" }),
      usage({ id: "d", status: "claimed", estimated_units: 25 }),
      usage({ id: "e", status: "cache_hit", estimated_units: 999 }),
      usage({ id: "f", day_utc: "2026-12-27", estimated_units: 999 }),
    ], "2026-12-28", 250);
    expect(stats).toMatchObject({
      units: 200,
      remaining: 50,
      budgetPercent: 80,
      nearBudget: true,
      budgetExhausted: false,
      generated: 4,
      succeeded: 1,
      fallbacks: 1,
      failed: 1,
      claimed: 1,
      cacheHits: 1,
      inputTokens: 400,
      outputTokens: 200,
    });
    expect(stats.topErrors).toEqual([{ code: "quota_exhausted", count: 2 }]);
  });

  it("accepts Persian digits and separators in budget fields", () => {
    expect(parseAiIntegerInput("۸٬۰۰۰")).toBe(8000);
    expect(parseAiIntegerInput("٥")).toBe(5);
    expect(parseAiIntegerInput("8,000")).toBe(8000);
    expect(parseAiIntegerInput("۸.۵")).toBeNull();
    expect(parseAiIntegerInput("")).toBeNull();
  });

  it("writes only changed AI settings and preserves provider/prompt config", () => {
    expect(changedAiSettingRows(form, form)).toEqual([]);
    expect(changedAiSettingRows(form, {
      ...form,
      dailyUnitBudget: 7000,
      qaEnabled: false,
    })).toEqual([
      { key: "ai_daily_unit_budget", value: 7000 },
      { key: "ai_grounded_qa_enabled", value: false },
    ]);
    expect(page).toContain("Only changed keys are written");
    expect(page).not.toContain('key: "ai_provider"');
    expect(page).not.toContain('key: "ai_prompt_version"');
  });

  it("filters usage by Persian task/status/search and sanitizes errors", () => {
    const rows = [
      usage({ id: "a", status: "succeeded" }),
      usage({ id: "b", status: "cache_hit", task: "news_summary" }),
      usage({
        id: "c", status: "fallback",
        error_code: "failed token=secretvalue user_id=123456789 person@example.com",
      }),
    ];
    expect(filterDashboardAiUsage(rows, { group: "cache" }).map((row) => row.id))
      .toEqual(["b"]);
    expect(filterDashboardAiUsage(rows, { task: "news_summary" }).map((row) => row.id))
      .toEqual(["b"]);
    expect(filterDashboardAiUsage(rows, { query: "خلاصه خبر" }).map((row) => row.id))
      .toEqual(["b"]);
    const clean = sanitizeAiErrorCode(rows[2].error_code);
    expect(clean).not.toContain("secretvalue");
    expect(clean).not.toContain("123456789");
    expect(clean).not.toContain("person@example.com");
    expect(aiErrorLabelFa("quota_exhausted")).toBe("سهمیه روزانه تمام شده است");
  });

  it("is Persian RTL, collapsible, searchable, and admin-gated without data requests", () => {
    expect(page).toContain('dir="rtl" lang="fa"');
    expect(page).toContain("هوش مصنوعی");
    expect(page).toContain("aria-expanded={isSectionOpen(id)}");
    expect(page).toContain("gmib-ai-open-sections-v1");
    expect(page).toContain("جست‌وجو در کار، وضعیت، مدل یا خطا");
    expect(page).toContain("role === null");
    expect(page).toContain("if (!isMainAdmin)");
    expect(page).toContain("هیچ داده مصرفی درخواست یا نمایش داده نمی‌شود");
    expect(layout).toContain('label: "هوش مصنوعی"');
    expect(layout).toContain('"/dashboard/ai"');
    expect(migration).toContain('CREATE POLICY "main admin read ai usage"');
    expect(migration).toContain("USING (private.is_main_admin())");
  });

  it("separates settings, usage, and cache errors without fake zero stats", () => {
    expect(page).toContain("settingsError");
    expect(page).toContain("usageError");
    expect(page).toContain("cacheError");
    expect(page).toContain("آمار صفر نمایش داده نمی‌شود");
    expect(page).toContain("صفر جعلی نمایش داده نمی‌شود");
    expect(page).toContain("تلاش دوباره");
    expect(page).not.toContain("AI usage unavailable");
    expect(page).not.toContain("Loading AI settings");
    expect(page).not.toContain("Save AI settings");
  });
});
