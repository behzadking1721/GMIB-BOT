// Short-lived in-memory cache for dashboard tab revisits. Data is never
// persisted to browser storage; a fresh page load always queries Supabase.
const entries = new Map<string, { at: number; value: unknown }>();
export const DASHBOARD_CACHE_TTL_MS = 30_000;

export function readDashboardCache<T>(key: string): T | null {
  const entry = entries.get(key);
  if (!entry || Date.now() - entry.at > DASHBOARD_CACHE_TTL_MS) return null;
  return entry.value as T;
}

export function writeDashboardCache<T>(key: string, value: T): void {
  entries.set(key, { at: Date.now(), value });
}

export function clearDashboardCache(key?: string): void {
  if (key) entries.delete(key);
  else entries.clear();
}
