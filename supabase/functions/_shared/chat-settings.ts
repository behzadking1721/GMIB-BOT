// Pure per-chat settings logic shared by the dashboard, telegram-webhook,
// worker-tick, and unit tests. No Deno/Supabase imports.
//
// Semantics that every surface must agree on:
// - A market in chats.enabled_markets means the chat wants that report type.
// - A schedules row with enabled=true means "send it daily at time_of_day in
//   the chat timezone". A scheduled report is sent only when BOTH the market
//   and its schedule are enabled and the chat is_active.
// - Turning a market off also disables its schedule; turning a schedule on
//   also enables its market. The worker still double-checks both, so a
//   contradictory row can never send.
// - Manual test reports are one market at a time from the dashboard, rate
//   limited per chat (see evaluateManualRateLimit).

// Zoned-time conversion is intentionally self-contained here (mirroring
// worker-tick/timezone.ts) so the Next.js dashboard can import this module
// without Deno-style .ts extension imports. Tests pin both implementations
// to the same instants.

interface LocalParts { year: number; month: number; day: number; hour: number; minute: number; }

function getZonedParts(date: Date, timeZone: string): LocalParts {
  const values: Record<string, number> = {};
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  for (const part of parts) if (part.type !== "literal") values[part.type] = Number(part.value);
  return { year: values.year, month: values.month, day: values.day, hour: values.hour, minute: values.minute };
}

function localDateTimeToUtc(local: LocalParts, timeZone: string): Date | null {
  const target = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  let guess = target;
  for (let i = 0; i < 6; i++) {
    const observed = getZonedParts(new Date(guess), timeZone);
    const observedAsUtc = Date.UTC(observed.year, observed.month - 1, observed.day, observed.hour, observed.minute);
    const delta = observedAsUtc - target;
    if (delta === 0) break;
    guess -= delta;
  }
  const check = getZonedParts(new Date(guess), timeZone);
  if (check.year !== local.year || check.month !== local.month || check.day !== local.day ||
      check.hour !== local.hour || check.minute !== local.minute) return null;
  return new Date(guess);
}

function nextLocalDay(local: LocalParts): LocalParts {
  const next = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate(), hour: local.hour, minute: local.minute };
}

export const MARKETS = [
  "crypto",
  "forex",
  "stocks",
  "iranian",
  "economy",
  "commodities",
] as const;
export type Market = (typeof MARKETS)[number];

export const MARKET_LABELS: Record<Market, { fa: string; en: string }> = {
  crypto: { fa: "کریپتو", en: "Crypto" },
  forex: { fa: "فارکس", en: "Forex" },
  stocks: { fa: "سهام", en: "Stocks" },
  iranian: { fa: "بازار ایران", en: "Iran market" },
  economy: { fa: "اقتصاد", en: "Economy" },
  commodities: { fa: "طلا و نفت", en: "Gold & oil" },
};

export const LANGUAGES = ["fa", "en"] as const;
export type ChatLanguage = (typeof LANGUAGES)[number];

export function isMarket(value: unknown): value is Market {
  return typeof value === "string" && (MARKETS as readonly string[]).includes(value);
}

export function isChatLanguage(value: unknown): value is ChatLanguage {
  return value === "fa" || value === "en";
}

/** Keep only known markets, de-duplicated, in canonical order. */
export function normalizeEnabledMarkets(value: unknown): Market[] {
  if (!Array.isArray(value)) return [];
  const present = new Set(value.filter(isMarket));
  return MARKETS.filter((market) => present.has(market));
}

export function isValidTimeOfDay(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** IANA zone names for pickers; falls back to a small curated list. */
export function listTimeZones(): string[] {
  const supported = (Intl as { supportedValuesOf?: (key: string) => string[] })
    .supportedValuesOf?.("timeZone");
  const zones = supported && supported.length > 0
    ? supported
    : ["Asia/Tehran", "UTC", "Europe/London", "America/New_York", "Asia/Dubai"];
  return zones.includes("UTC") ? zones : ["UTC", ...zones];
}

/**
 * Next daily run instant for a HH:MM wall-clock time in an IANA timezone.
 * Returns null for invalid input. A wall-clock time that does not exist on
 * the candidate day (DST spring-forward) rolls to the next day, matching
 * the worker, which skips nonexistent local slots.
 */
export function nextRunUtc(now: Date, timeOfDay: string, timeZone: string): Date | null {
  if (!isValidTimeOfDay(timeOfDay) || !isValidTimeZone(timeZone)) return null;
  const [hour, minute] = timeOfDay.split(":").map(Number);
  let local = { ...getZonedParts(now, timeZone), hour, minute };
  for (let attempt = 0; attempt < 3; attempt++) {
    const candidate = localDateTimeToUtc(local, timeZone);
    if (candidate && candidate.getTime() > now.getTime()) return candidate;
    local = nextLocalDay(local);
  }
  return null;
}

export type ScheduleState = "on" | "off-schedule" | "off-market" | "no-schedule";

export function scheduleState(
  marketEnabled: boolean,
  schedule: { enabled: boolean } | null | undefined,
): ScheduleState {
  if (!schedule) return "no-schedule";
  if (!marketEnabled) return "off-market";
  return schedule.enabled ? "on" : "off-schedule";
}

// ---- Manual test report authorization + rate limit ----

export const MANUAL_RATE_LIMIT_ENABLED = false;
// Intended future cooldown is 10 minutes, but it is temporarily disabled.
export const MANUAL_MIN_INTERVAL_MS = 10 * 60 * 1000;
export const MANUAL_DAILY_LIMIT = 10;
export const MANUAL_DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;

export function canRequestManualReport(input: {
  isMainAdmin: boolean;
  isChatAdmin: boolean;
}): boolean {
  return input.isMainAdmin || input.isChatAdmin;
}

export interface ManualRateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  reason: "ok" | "too-soon" | "daily-limit";
}

/**
 * Pure mirror of the claim_manual_report RPC rules. The manual-report
 * timer and daily cap are temporarily disabled; the intended future
 * cooldown is 10 minutes. Timestamps are previous claim instants.
 */
export function evaluateManualRateLimit(
  previousClaimMs: number[],
  nowMs: number,
): ManualRateLimitResult {
  if (!MANUAL_RATE_LIMIT_ENABLED) {
    return { allowed: true, reason: "ok", retryAfterSeconds: 0 };
  }
  const inDay = previousClaimMs.filter((t) => t > nowMs - MANUAL_DAILY_WINDOW_MS && t <= nowMs);
  if (inDay.length >= MANUAL_DAILY_LIMIT) {
    const oldest = Math.min(...inDay);
    return {
      allowed: false,
      reason: "daily-limit",
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + MANUAL_DAILY_WINDOW_MS - nowMs) / 1000)),
    };
  }
  const latest = inDay.length ? Math.max(...inDay) : null;
  if (latest !== null && nowMs - latest < MANUAL_MIN_INTERVAL_MS) {
    return {
      allowed: false,
      reason: "too-soon",
      retryAfterSeconds: Math.max(1, Math.ceil((latest + MANUAL_MIN_INTERVAL_MS - nowMs) / 1000)),
    };
  }
  return { allowed: true, reason: "ok", retryAfterSeconds: 0 };
}

/**
 * Distinct identity per market section, shared by dashboard and Telegram.
 * Telegram text has no font colors, so reports use the color square +
 * icon; the dashboard uses the same hex tokens for chips and accents.
 */
export interface MarketIdentity {
  /** Telegram color square. */
  square: string;
  icon: string;
  /** Dashboard accent hex (WCAG-checked on the dark navy background). */
  hex: string;
  /** Soft background hex for dashboard chips/cards. */
  softHex: string;
}

export const MARKET_IDENTITY: Record<Market, MarketIdentity> = {
  crypto: { square: "🟧", icon: "₿", hex: "#fb923c", softHex: "#431407" },
  forex: { square: "🟦", icon: "💱", hex: "#38bdf8", softHex: "#082f49" },
  stocks: { square: "🟩", icon: "📈", hex: "#4ade80", softHex: "#052e16" },
  iranian: { square: "🟩", icon: "🇮🇷", hex: "#2dd4bf", softHex: "#042f2e" },
  economy: { square: "🟪", icon: "🌍", hex: "#c084fc", softHex: "#3b0764" },
  commodities: { square: "🟨", icon: "🥇", hex: "#facc15", softHex: "#422006" },
};
