import { describe, expect, it } from "vitest";
import {
  canRequestManualReport,
  evaluateManualRateLimit,
  isChatLanguage,
  isMarket,
  isValidTimeOfDay,
  isValidTimeZone,
  listTimeZones,
  nextRunUtc,
  normalizeEnabledMarkets,
  scheduleState,
} from "../supabase/functions/_shared/chat-settings";
import { localDateTimeToUtc } from "../supabase/functions/worker-tick/timezone";

describe("settings validation", () => {
  it("accepts only known markets and languages", () => {
    expect(isMarket("crypto")).toBe(true);
    expect(isMarket("bitcoin")).toBe(false);
    expect(isMarket(42)).toBe(false);
    expect(isChatLanguage("fa")).toBe(true);
    expect(isChatLanguage("en")).toBe(true);
    expect(isChatLanguage("de")).toBe(false);
  });

  it("normalizes enabled markets to canonical order without duplicates", () => {
    expect(normalizeEnabledMarkets(["forex", "crypto", "crypto", "bogus"])).toEqual([
      "crypto",
      "forex",
    ]);
    expect(normalizeEnabledMarkets("crypto")).toEqual([]);
    expect(normalizeEnabledMarkets(null)).toEqual([]);
  });

  it("validates HH:MM times", () => {
    expect(isValidTimeOfDay("07:30")).toBe(true);
    expect(isValidTimeOfDay("23:59")).toBe(true);
    expect(isValidTimeOfDay("24:00")).toBe(false);
    expect(isValidTimeOfDay("7:30")).toBe(false);
    expect(isValidTimeOfDay("07:60")).toBe(false);
  });

  it("validates IANA timezones", () => {
    expect(isValidTimeZone("Asia/Tehran")).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("Europe/London")).toBe(true);
    expect(isValidTimeZone("Tehran")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(isValidTimeZone(null)).toBe(false);
    expect(listTimeZones()).toContain("Asia/Tehran");
  });
});

describe("nextRunUtc", () => {
  it("returns today's slot when it is still ahead in Tehran", () => {
    // 2026-06-01T00:00Z == 03:30 Tehran; 07:30 Tehran == 04:00Z.
    const next = nextRunUtc(new Date("2026-06-01T00:00:00Z"), "07:30", "Asia/Tehran");
    expect(next?.toISOString()).toBe("2026-06-01T04:00:00.000Z");
  });

  it("rolls to tomorrow once today's slot has passed", () => {
    const next = nextRunUtc(new Date("2026-06-01T05:00:00Z"), "07:30", "Asia/Tehran");
    expect(next?.toISOString()).toBe("2026-06-02T04:00:00.000Z");
  });

  it("agrees with the worker timezone helper on the same slot", () => {
    const workerSlot = localDateTimeToUtc(
      { year: 2026, month: 6, day: 1, hour: 7, minute: 30 },
      "Asia/Tehran",
    );
    const next = nextRunUtc(new Date("2026-06-01T00:00:00Z"), "07:30", "Asia/Tehran");
    expect(next?.getTime()).toBe(workerSlot?.getTime());
  });

  it("skips a nonexistent DST wall-clock time to the next day", () => {
    // 2026-03-08 02:30 does not exist in America/New_York (spring forward).
    // Before it (2026-03-08T06:00Z == 01:00 EST), the next 02:30 run is
    // 2026-03-09 02:30 EDT == 06:30Z.
    const next = nextRunUtc(new Date("2026-03-08T06:00:00Z"), "02:30", "America/New_York");
    expect(next?.toISOString()).toBe("2026-03-09T06:30:00.000Z");
  });

  it("returns null for invalid input", () => {
    expect(nextRunUtc(new Date(), "25:00", "Asia/Tehran")).toBeNull();
    expect(nextRunUtc(new Date(), "07:30", "Nowhere/Special")).toBeNull();
  });
});

describe("schedule semantics", () => {
  it("requires both market and schedule", () => {
    expect(scheduleState(true, { enabled: true })).toBe("on");
    expect(scheduleState(true, { enabled: false })).toBe("off-schedule");
    expect(scheduleState(false, { enabled: true })).toBe("off-market");
    expect(scheduleState(true, null)).toBe("no-schedule");
  });
});

describe("manual report authorization", () => {
  it("allows main admin and linked chat admin only", () => {
    expect(canRequestManualReport({ isMainAdmin: true, isChatAdmin: false })).toBe(true);
    expect(canRequestManualReport({ isMainAdmin: false, isChatAdmin: true })).toBe(true);
    expect(canRequestManualReport({ isMainAdmin: false, isChatAdmin: false })).toBe(false);
  });
});

describe("manual report rate limit", () => {
  const now = Date.parse("2026-06-01T12:00:00Z");

  it("allows the first request", () => {
    expect(evaluateManualRateLimit([], now)).toEqual({
      allowed: true, reason: "ok", retryAfterSeconds: 0,
    });
  });

  it("blocks a second request within 5 minutes", () => {
    const result = evaluateManualRateLimit([now - 60_000], now);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("too-soon");
    expect(result.retryAfterSeconds).toBe(240);
  });

  it("allows again after 5 minutes", () => {
    expect(evaluateManualRateLimit([now - 5 * 60_000], now).allowed).toBe(true);
  });

  it("blocks the 11th request in 24 hours", () => {
    const previous = Array.from({ length: 10 }, (_, i) => now - (i + 1) * 60 * 60_000);
    const result = evaluateManualRateLimit(previous, now);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("daily-limit");
    expect(result.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("ignores claims older than 24 hours", () => {
    const previous = Array.from({ length: 10 }, (_, i) => now - (25 + i) * 60 * 60_000);
    expect(evaluateManualRateLimit(previous, now).allowed).toBe(true);
  });
});
