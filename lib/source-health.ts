import {
  isKnownDeadSource,
  type NewsSourceLike,
  type SourceHealthSummary,
} from "@/lib/news-sources";

export const SLOW_SOURCE_MS = 5_000;
export const STALE_SOURCE_MS = 30 * 60 * 1000;

export type DashboardSourceHealthState =
  | "healthy"
  | "slow"
  | "stale"
  | "failed"
  | "dead"
  | "inactive"
  | "unknown";

export const DASHBOARD_SOURCE_HEALTH_LABELS: Record<DashboardSourceHealthState, string> = {
  healthy: "سالم",
  slow: "کند",
  stale: "بررسی قدیمی",
  failed: "آخرین بررسی ناموفق",
  dead: "فید قدیمی از کار افتاده",
  inactive: "خاموش",
  unknown: "بررسی نشده",
};

export function dashboardSourceHealthState(
  source: NewsSourceLike,
  latest: SourceHealthSummary | undefined,
  nowMs = Date.now(),
): DashboardSourceHealthState {
  if (isKnownDeadSource(source)) return "dead";
  if (!source.active) return "inactive";
  if (!latest) return "unknown";
  if (!latest.ok) return "failed";
  const checkedMs = Date.parse(latest.checked_at);
  if (!Number.isFinite(checkedMs) || nowMs - checkedMs > STALE_SOURCE_MS) return "stale";
  if ((latest.latency_ms ?? 0) >= SLOW_SOURCE_MS) return "slow";
  return "healthy";
}

export function isProblemSourceHealth(state: DashboardSourceHealthState): boolean {
  return ["slow", "stale", "failed", "dead", "unknown"].includes(state);
}

export function sourceHealthPriority(state: DashboardSourceHealthState): number {
  return {
    failed: 0,
    dead: 1,
    unknown: 2,
    stale: 3,
    slow: 4,
    healthy: 5,
    inactive: 6,
  }[state];
}

export function recentSuccessRate(rows: SourceHealthSummary[]): number | null {
  if (rows.length === 0) return null;
  return Math.round((rows.filter((row) => row.ok).length / rows.length) * 100);
}

export function averageLatencyMs(rows: SourceHealthSummary[]): number | null {
  const values = rows
    .map((row) => row.latency_ms)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (values.length === 0) return null;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

export function formatLatencyFa(latencyMs: number | null | undefined): string {
  if (latencyMs === null || latencyMs === undefined || !Number.isFinite(latencyMs)) {
    return "ثبت نشده";
  }
  if (latencyMs < 1000) {
    return `${new Intl.NumberFormat("fa-IR").format(Math.round(latencyMs))} میلی‌ثانیه`;
  }
  return `${new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 }).format(latencyMs / 1000)} ثانیه`;
}

export function formatRelativeFa(value: string | null | undefined, nowMs = Date.now()): string {
  if (!value) return "ثبت نشده";
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "نامشخص";
  const diffMs = Math.max(0, nowMs - time);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "همین حالا";
  if (minutes < 60) return `${new Intl.NumberFormat("fa-IR").format(minutes)} دقیقه پیش`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${new Intl.NumberFormat("fa-IR").format(hours)} ساعت پیش`;
  const days = Math.floor(hours / 24);
  return `${new Intl.NumberFormat("fa-IR").format(days)} روز پیش`;
}
