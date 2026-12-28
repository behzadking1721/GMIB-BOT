export type OperationalLevel = "info" | "warn" | "error";

/** Stable, non-sensitive fingerprint: IDs/numbers collapse so the same
 * recurring failure does not create a new log every minute. */
export function operationalFingerprint(scope: string, level: string, message: string): string {
  const normalized = message
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, "<uuid>")
    .replace(/\b\d{5,}\b/g, "<id>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
  return `${scope}:${level}:${normalized}`.slice(0, 200).padEnd(8, "-");
}

export function operationalCooldownSeconds(level: OperationalLevel): number {
  return level === "error" ? 3600 : 6 * 3600;
}
