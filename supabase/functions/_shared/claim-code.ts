// Pure helpers for the one-time Telegram chat claim code.
//
// The code itself is generated inside Postgres by
// public.create_chat_claim_code() (see the multi-user claim migration) and
// only its SHA-256 hash is stored. These helpers are shared by the
// telegram-webhook Edge Function and the unit tests so the parsing rules
// stay identical everywhere.

/** Unambiguous 32-character alphabet (no 0/O or 1/I pairs). */
export const CLAIM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CLAIM_CODE_LENGTH = 10;
export const CLAIM_CODE_TTL_MINUTES = 15;

const CLAIM_CODE_PATTERN = new RegExp(
  `^[${CLAIM_CODE_ALPHABET}]{${CLAIM_CODE_LENGTH}}$`,
);

/**
 * Normalize user input: trim, uppercase, and drop grouping separators
 * (spaces and dashes) so "abcde-fghjk" and "ABCDE FGHJK" both work.
 */
export function normalizeClaimCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]+/g, "");
}

export function isValidClaimCodeFormat(raw: string): boolean {
  return CLAIM_CODE_PATTERN.test(normalizeClaimCode(raw));
}

/** Display form, e.g. "ABCDE-FGHJK". Input is normalized first. */
export function formatClaimCode(raw: string): string {
  const code = normalizeClaimCode(raw);
  const half = Math.floor(code.length / 2);
  return `${code.slice(0, half)}-${code.slice(half)}`;
}

/**
 * Parse a Telegram message as a claim command.
 * Returns the normalized code, "usage" when /claim has no/invalid argument,
 * or null when the message is not a claim command at all.
 * Handles the /claim@BotName form Telegram uses in groups.
 */
export function parseClaimCommand(text: string): string | "usage" | null {
  const match = /^\/claim(?:@\w+)?(?:\s+(\S+))?\s*$/i.exec(text.trim());
  if (!match) {
    // A message that starts with /claim but has extra junk is still a claim
    // attempt; answer with usage instead of ignoring it.
    if (/^\/claim(?:@\w+)?(\s|$)/i.test(text.trim())) return "usage";
    return null;
  }
  if (!match[1]) return "usage";
  const code = normalizeClaimCode(match[1]);
  return isValidClaimCodeFormat(code) ? code : "usage";
}

/** SHA-256 hex digest; must match encode(sha256(convert_to(code,'UTF8')),'hex') in SQL. */
export async function hashClaimCode(code: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(normalizeClaimCode(code)),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
