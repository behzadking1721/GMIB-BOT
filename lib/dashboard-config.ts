export type DashboardLanguage = "fa" | "en";

export interface DashboardConfigSnapshot {
  language: DashboardLanguage;
  /** True when app_settings has no default_language row yet. */
  missing: boolean;
  /** True when a stored value exists but is not fa/en. */
  invalid: boolean;
}

export const LANGUAGE_LABELS_FA: Record<DashboardLanguage, string> = {
  fa: "فارسی",
  en: "English",
};

export function normalizeDashboardLanguage(value: unknown): DashboardConfigSnapshot {
  if (value === null || value === undefined) {
    return { language: "fa", missing: true, invalid: false };
  }
  if (value === "fa" || value === "en") {
    return { language: value, missing: false, invalid: false };
  }
  return { language: "fa", missing: false, invalid: true };
}

/**
 * Rows to upsert into app_settings. Only a real change (or repairing a
 * missing/invalid row) produces a row, so an unrelated save can never
 * overwrite the stored configuration.
 */
export function changedConfigRows(
  snapshot: DashboardConfigSnapshot,
  language: DashboardLanguage,
): Array<{ key: string; value: DashboardLanguage }> {
  if (!snapshot.missing && !snapshot.invalid && snapshot.language === language) {
    return [];
  }
  return [{ key: "default_language", value: language }];
}

/** Changing the stored default language needs an explicit confirmation. */
export function languageChangeNeedsConfirm(
  snapshot: DashboardConfigSnapshot,
  language: DashboardLanguage,
): boolean {
  return !snapshot.missing && !snapshot.invalid && snapshot.language !== language;
}

export function telegramWebhookUrl(
  supabaseUrl: string | undefined,
  mode: { demo: boolean; readOnlyPreview: boolean },
): string | null {
  if (mode.demo || mode.readOnlyPreview) return null;
  const base = (supabaseUrl ?? "").trim().replace(/\/+$/, "");
  if (!/^https:\/\/[^\s/]+(?:\.[^\s/]+)+$/.test(base)) return null;
  return `${base}/functions/v1/telegram-webhook`;
}
