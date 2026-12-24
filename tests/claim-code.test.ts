import { describe, it, expect } from "vitest";
import {
  CLAIM_CODE_ALPHABET,
  CLAIM_CODE_LENGTH,
  formatClaimCode,
  hashClaimCode,
  isValidClaimCodeFormat,
  normalizeClaimCode,
  parseClaimCommand,
} from "../supabase/functions/_shared/claim-code";

describe("claim code alphabet", () => {
  it("has 32 unique unambiguous characters", () => {
    expect(CLAIM_CODE_ALPHABET).toHaveLength(32);
    expect(new Set(CLAIM_CODE_ALPHABET).size).toBe(32);
    // L stays in the alphabet: digit 1 is excluded, so it cannot be confused.
    for (const ambiguous of ["0", "O", "1", "I"]) {
      expect(CLAIM_CODE_ALPHABET).not.toContain(ambiguous);
    }
  });
});

describe("normalizeClaimCode / isValidClaimCodeFormat", () => {
  it("accepts grouped and lowercase input", () => {
    expect(normalizeClaimCode(" abcde-fghjk ")).toBe("ABCDEFGHJK");
    expect(normalizeClaimCode("ABCDE FGHJK")).toBe("ABCDEFGHJK");
    expect(isValidClaimCodeFormat("abcde-fghjk")).toBe(true);
  });

  it("rejects wrong length and characters outside the alphabet", () => {
    expect(isValidClaimCodeFormat("ABCDE")).toBe(false);
    expect(isValidClaimCodeFormat("ABCDEFGHJKM")).toBe(false);
    expect(isValidClaimCodeFormat("ABCDE0GHJK")).toBe(false); // zero not in alphabet
    expect(isValidClaimCodeFormat("ABCDEOGHJK")).toBe(false); // letter O not in alphabet
    expect(isValidClaimCodeFormat("")).toBe(false);
  });

  it("formats as two groups", () => {
    expect(formatClaimCode("abcdefghjk")).toBe("ABCDE-FGHJK");
    expect(CLAIM_CODE_LENGTH).toBe(10);
  });
});

describe("parseClaimCommand", () => {
  it("parses plain and bot-addressed commands", () => {
    expect(parseClaimCommand("/claim ABCDE-FGHJK")).toBe("ABCDEFGHJK");
    expect(parseClaimCommand("/claim@GMIBBot abcdefghjk")).toBe("ABCDEFGHJK");
    expect(parseClaimCommand("  /CLAIM ABCDEFGHJK  ")).toBe("ABCDEFGHJK");
  });

  it("returns usage for missing or malformed codes", () => {
    expect(parseClaimCommand("/claim")).toBe("usage");
    expect(parseClaimCommand("/claim short")).toBe("usage");
    expect(parseClaimCommand("/claim ABCDEFGHJK extra")).toBe("usage");
  });

  it("returns null for other messages", () => {
    expect(parseClaimCommand("/settings")).toBeNull();
    expect(parseClaimCommand("hello /claim ABCDEFGHJK")).toBeNull();
    expect(parseClaimCommand("/claimx ABCDEFGHJK")).toBeNull();
  });
});

describe("hashClaimCode", () => {
  it("is the SHA-256 hex of the normalized code (matches the SQL hash)", async () => {
    // Independently known SHA-256 of "ABCDEFGHJK".
    const { createHash } = await import("node:crypto");
    const expected = createHash("sha256").update("ABCDEFGHJK", "utf8").digest("hex");
    await expect(hashClaimCode("abcde-fghjk")).resolves.toBe(expected);
    await expect(hashClaimCode("ABCDEFGHJK")).resolves.toBe(expected);
  });

  it("differs for different codes", async () => {
    await expect(hashClaimCode("ABCDEFGHJK")).resolves.not.toBe(
      await hashClaimCode("ABCDEFGHJM"),
    );
  });
});
