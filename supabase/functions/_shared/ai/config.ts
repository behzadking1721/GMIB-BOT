import type { AiTask } from "./types.ts";

export const AI_SETTING_KEYS = [
  "ai_enabled",
  "ai_provider",
  "ai_model",
  "ai_daily_unit_budget",
  "ai_per_user_daily_limit",
  "ai_news_summary_enabled",
  "ai_why_important_enabled",
  "ai_grounded_qa_enabled",
  "ai_prompt_version",
] as const;

export const AI_PROMPT_VERSION = "gmib-ai-v1";
export const DEFAULT_AI_PROVIDER = "cloudflare-workers-ai";
export const DEFAULT_AI_MODEL = "@cf/zai-org/glm-4.7-flash";

/** Cloudflare free allocation is 10,000 Neurons/day; stay below it. */
export const DEFAULT_AI_DAILY_UNIT_BUDGET = 8_000;
export const MAX_AI_DAILY_UNIT_BUDGET = 9_500;
export const DEFAULT_AI_PER_USER_DAILY_LIMIT = 5;

export interface AiConfig {
  enabled: boolean;
  provider: string;
  model: string;
  dailyUnitBudget: number;
  perUserDailyLimit: number;
  tasks: Record<AiTask, boolean>;
  promptVersion: string;
}

export const DEFAULT_AI_CONFIG: AiConfig = {
  // Fail closed until migration + provider secret + dashboard enablement.
  enabled: false,
  provider: DEFAULT_AI_PROVIDER,
  model: DEFAULT_AI_MODEL,
  dailyUnitBudget: DEFAULT_AI_DAILY_UNIT_BUDGET,
  perUserDailyLimit: DEFAULT_AI_PER_USER_DAILY_LIMIT,
  tasks: {
    news_summary: true,
    why_important: true,
    grounded_qa: true,
  },
  promptVersion: AI_PROMPT_VERSION,
};

function settingMap(rows: unknown): Map<string, unknown> {
  const map = new Map<string, unknown>();
  if (!Array.isArray(rows)) return map;
  for (const row of rows) {
    if (row && typeof row === "object") {
      const key = (row as Record<string, unknown>).key;
      if (typeof key === "string") map.set(key, (row as Record<string, unknown>).value);
    }
  }
  return map;
}

function boolValue(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

function intValue(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

/**
 * Dashboard app_settings win over env fallbacks. Secrets are never part of
 * this config object and are read only by provider adapters.
 */
export function normalizeAiConfig(
  rows: unknown,
  env: Record<string, string | undefined> = {},
): AiConfig {
  const settings = settingMap(rows);
  const pick = (key: string, envKey: string) =>
    settings.has(key) ? settings.get(key) : env[envKey];

  return {
    enabled: boolValue(pick("ai_enabled", "GMIB_AI_ENABLED"), false),
    provider: stringValue(
      pick("ai_provider", "GMIB_AI_PROVIDER"),
      DEFAULT_AI_PROVIDER,
    ),
    model: stringValue(pick("ai_model", "GMIB_AI_MODEL"), DEFAULT_AI_MODEL),
    dailyUnitBudget: intValue(
      pick("ai_daily_unit_budget", "GMIB_AI_DAILY_UNIT_BUDGET"),
      DEFAULT_AI_DAILY_UNIT_BUDGET,
      0,
      MAX_AI_DAILY_UNIT_BUDGET,
    ),
    perUserDailyLimit: intValue(
      pick("ai_per_user_daily_limit", "GMIB_AI_PER_USER_DAILY_LIMIT"),
      DEFAULT_AI_PER_USER_DAILY_LIMIT,
      0,
      100,
    ),
    tasks: {
      news_summary: boolValue(
        pick("ai_news_summary_enabled", "GMIB_AI_NEWS_SUMMARY_ENABLED"),
        true,
      ),
      why_important: boolValue(
        pick("ai_why_important_enabled", "GMIB_AI_WHY_IMPORTANT_ENABLED"),
        true,
      ),
      grounded_qa: boolValue(
        pick("ai_grounded_qa_enabled", "GMIB_AI_GROUNDED_QA_ENABLED"),
        true,
      ),
    },
    // Prompt versions are code-reviewed constants. A dashboard value may
    // select a known version in future, but arbitrary prompt text is never
    // accepted from settings.
    promptVersion: AI_PROMPT_VERSION,
  };
}
