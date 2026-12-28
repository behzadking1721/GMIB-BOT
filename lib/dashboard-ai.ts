export interface DashboardAiUsageRow {
  id: string;
  day_utc: string;
  provider: string;
  model: string;
  task: string;
  status: string;
  estimated_units: number;
  input_tokens: number;
  output_tokens: number;
  error_code: string | null;
  created_at: string;
}

export interface DashboardAiFormConfig {
  enabled: boolean;
  model: string;
  dailyUnitBudget: number;
  perUserDailyLimit: number;
  summaryEnabled: boolean;
  whyEnabled: boolean;
  qaEnabled: boolean;
}

export type AiUsageStatusGroup = "all" | "succeeded" | "fallback" | "failed" | "cache" | "claimed";

export const AI_TASK_LABELS_FA: Record<string, string> = {
  news_summary: "خلاصه خبر",
  why_important: "چرا این خبر مهم است؟",
  grounded_qa: "پرسش‌وپاسخ از منابع GMIB",
};

export const AI_STATUS_LABELS_FA: Record<string, string> = {
  claimed: "در حال تولید",
  succeeded: "پاسخ موفق",
  failed: "ناموفق",
  fallback: "پاسخ جایگزین بدون AI",
  cache_hit: "پاسخ از کش",
};

export const AI_STATUS_GROUP_LABELS_FA: Record<AiUsageStatusGroup, string> = {
  all: "همه وضعیت‌ها",
  succeeded: "فقط موفق",
  fallback: "فقط پاسخ جایگزین",
  failed: "فقط ناموفق",
  cache: "فقط کش",
  claimed: "فقط در حال تولید",
};

const GENERATED_STATUSES = new Set(["claimed", "succeeded", "failed", "fallback"]);

export function aiTaskLabelFa(task: string): string {
  return AI_TASK_LABELS_FA[task] ?? "کار هوش مصنوعی";
}

export function aiStatusLabelFa(status: string): string {
  return AI_STATUS_LABELS_FA[status] ?? "وضعیت نامشخص";
}

export function normalizeAiSearch(value: string): string {
  return String(value ?? "")
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/‌/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("fa-IR");
}

/** Accept Persian/Arabic digits and thousands separators in numeric fields. */
export function parseAiIntegerInput(value: string): number | null {
  const normalized = normalizeAiSearch(value)
    .replace(/[،,٬\s_]/g, "")
    .replace(/٫/g, ".");
  if (!/^\d+$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function formatAiNumberFa(value: number, maximumFractionDigits = 1): string {
  return new Intl.NumberFormat("fa-IR", { maximumFractionDigits }).format(
    Number.isFinite(value) ? value : 0,
  );
}

export function summarizeDashboardAiUsage(
  rows: DashboardAiUsageRow[],
  dayUtc: string,
  dailyBudget: number,
) {
  const today = rows.filter((row) => row.day_utc === dayUtc);
  const generated = today.filter((row) => GENERATED_STATUSES.has(row.status));
  const units = generated.reduce(
    (sum, row) => sum + Math.max(0, Number(row.estimated_units) || 0),
    0,
  );
  const budget = Math.max(0, Number(dailyBudget) || 0);
  const remaining = Math.max(0, budget - units);
  const budgetPercent = budget > 0 ? Math.min(100, (units / budget) * 100) : 0;
  const errorCounts = new Map<string, number>();
  for (const row of today) {
    if (!row.error_code) continue;
    const code = sanitizeAiErrorCode(row.error_code) ?? "خطای نامشخص";
    errorCounts.set(code, (errorCounts.get(code) ?? 0) + 1);
  }
  return {
    units,
    budget,
    remaining,
    budgetPercent,
    nearBudget: budget > 0 && budgetPercent >= 80,
    budgetExhausted: budget <= 0 || units >= budget,
    generated: generated.length,
    succeeded: today.filter((row) => row.status === "succeeded").length,
    failed: today.filter((row) => row.status === "failed").length,
    fallbacks: today.filter((row) => row.status === "fallback").length,
    claimed: today.filter((row) => row.status === "claimed").length,
    cacheHits: today.filter((row) => row.status === "cache_hit").length,
    inputTokens: generated.reduce(
      (sum, row) => sum + Math.max(0, Number(row.input_tokens) || 0), 0),
    outputTokens: generated.reduce(
      (sum, row) => sum + Math.max(0, Number(row.output_tokens) || 0), 0),
    topErrors: Array.from(errorCounts.entries())
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code))
      .slice(0, 5),
  };
}

export function filterDashboardAiUsage(
  rows: DashboardAiUsageRow[],
  options: { query?: string; group?: AiUsageStatusGroup; task?: string } = {},
): DashboardAiUsageRow[] {
  const query = normalizeAiSearch(options.query ?? "");
  const group = options.group ?? "all";
  const task = options.task ?? "all";
  return rows.filter((row) => {
    if (task !== "all" && row.task !== task) return false;
    if (group === "cache" && row.status !== "cache_hit") return false;
    if (group !== "all" && group !== "cache" && row.status !== group) return false;
    if (!query) return true;
    return normalizeAiSearch([
      aiTaskLabelFa(row.task),
      row.task,
      aiStatusLabelFa(row.status),
      row.status,
      row.provider,
      row.model,
      sanitizeAiErrorCode(row.error_code) ?? "",
      row.day_utc,
    ].join(" ")).includes(query);
  });
}

/**
 * Only changed keys are written. Provider and prompt version are code-owned;
 * saving one dashboard field must not overwrite env/default-backed values.
 */
export function changedAiSettingRows(
  before: DashboardAiFormConfig,
  after: DashboardAiFormConfig,
): Array<{ key: string; value: boolean | number | string }> {
  const rows: Array<{ key: string; value: boolean | number | string }> = [];
  if (before.enabled !== after.enabled) {
    rows.push({ key: "ai_enabled", value: after.enabled });
  }
  if (before.model !== after.model) {
    rows.push({ key: "ai_model", value: after.model });
  }
  if (before.dailyUnitBudget !== after.dailyUnitBudget) {
    rows.push({ key: "ai_daily_unit_budget", value: after.dailyUnitBudget });
  }
  if (before.perUserDailyLimit !== after.perUserDailyLimit) {
    rows.push({ key: "ai_per_user_daily_limit", value: after.perUserDailyLimit });
  }
  if (before.summaryEnabled !== after.summaryEnabled) {
    rows.push({ key: "ai_news_summary_enabled", value: after.summaryEnabled });
  }
  if (before.whyEnabled !== after.whyEnabled) {
    rows.push({ key: "ai_why_important_enabled", value: after.whyEnabled });
  }
  if (before.qaEnabled !== after.qaEnabled) {
    rows.push({ key: "ai_grounded_qa_enabled", value: after.qaEnabled });
  }
  return rows;
}

export function sanitizeAiErrorCode(value: string | null | undefined): string | null {
  if (!value) return null;
  const clean = String(value)
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[ایمیل پنهان شد]")
    .replace(/https?:\/\/[^\s)]+/gi, "[نشانی پنهان شد]")
    .replace(/\b(?:authorization|bearer|api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password)\b\s*[:=]?\s*[^\s,;]+/gi,
      "[مقدار حساس پنهان شد]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,
      "[شناسه پنهان شد]")
    .replace(/\b(?:chat|channel|user|telegram_user|payment|charge)[ _-]?id\s*[:=]?\s*-?[\w-]{5,}\b/gi,
      "[شناسه پنهان شد]")
    .replace(/\b\d{7,}\b/g, "[شماره پنهان شد]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[مقدار حساس پنهان شد]")
    .replace(/\s+/g, " ")
    .trim();
  return clean ? clean.slice(0, 240) : null;
}

export function aiErrorLabelFa(value: string | null | undefined): string | null {
  const code = sanitizeAiErrorCode(value);
  if (!code) return null;
  const known: Record<string, string> = {
    ai_disabled: "هوش مصنوعی خاموش است",
    task_disabled: "این کار AI خاموش است",
    no_documents: "منبع خبری برای پاسخ نبود",
    provider_not_registered: "ارائه‌دهنده AI ثبت نشده است",
    provider_capability_missing: "ارائه‌دهنده این کار یا زبان را پشتیبانی نمی‌کند",
    model_not_allowed: "مدل انتخاب‌شده مجاز نیست",
    provider_not_configured: "تنظیمات ارائه‌دهنده کامل نیست",
    daily_budget_zero: "بودجه روزانه صفر است",
    quota_store_unavailable: "بررسی سهمیه در دسترس نبود",
    quota_exhausted: "سهمیه روزانه تمام شده است",
    provider_failed: "ارائه‌دهنده AI پاسخ نداد",
  };
  return known[code] ?? code;
}
