import { describe, it, expect } from "vitest";
import { getZonedParts, localDateTimeToUtc, nextLocalDay } from "../supabase/functions/worker-tick/timezone";

describe("getZonedParts", () => {
  it("returns Tehran local parts for a UTC instant", () => {
    // 2026-06-01T04:30:00Z == 08:00 Tehran (UTC+3:30, DST abolished in 2022)
    const parts = getZonedParts(new Date("2026-06-01T04:30:00Z"), "Asia/Tehran");
    expect(parts).toEqual({ year: 2026, month: 6, day: 1, hour: 8, minute: 0 });
  });

  it("returns UTC parts for the UTC timezone", () => {
    const parts = getZonedParts(new Date("2026-01-15T12:34:00Z"), "UTC");
    expect(parts).toEqual({ year: 2026, month: 1, day: 15, hour: 12, minute: 34 });
  });
});

describe("localDateTimeToUtc", () => {
  it("round-trips a Tehran local time to the correct UTC instant", () => {
    const utc = localDateTimeToUtc(
      { year: 2026, month: 6, day: 1, hour: 8, minute: 0 },
      "Asia/Tehran",
    );
    expect(utc).not.toBeNull();
    expect(utc!.toISOString()).toBe("2026-06-01T04:30:00.000Z");
  });

  it("handles winter time (UTC+3:30) in Tehran", () => {
    const utc = localDateTimeToUtc(
      { year: 2026, month: 1, day: 15, hour: 8, minute: 0 },
      "Asia/Tehran",
    );
    expect(utc!.toISOString()).toBe("2026-01-15T04:30:00.000Z");
  });

  it("returns null for a nonexistent local time", () => {
    // In many zones with DST, spring-forward skips a wall-clock hour.
    // Tehran abolished DST in 2022, so use a DST zone for this case.
    // 2026-03-08 02:30 does not exist in America/New_York (2:00 -> 3:00).
    const utc = localDateTimeToUtc(
      { year: 2026, month: 3, day: 8, hour: 2, minute: 30 },
      "America/New_York",
    );
    expect(utc).toBeNull();
  });
});

describe("nextLocalDay", () => {
  it("advances the calendar day and keeps the clock time", () => {
    const next = nextLocalDay({ year: 2026, month: 12, day: 31, hour: 7, minute: 30 });
    expect(next).toEqual({ year: 2027, month: 1, day: 1, hour: 7, minute: 30 });
  });
});
