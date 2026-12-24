import {
  MARKET_IDENTITY,
  MARKET_LABELS,
  type Market,
} from "@/supabase/functions/_shared/chat-settings";

/**
 * Dashboard market identity, mirrored from the Telegram report identity
 * (same color square/icon/hex) so a section looks the same in both places.
 * Telegram has no font colors; the dashboard uses the hex tokens.
 */
export { MARKET_IDENTITY, MARKET_LABELS };
export type { Market };

export function marketChipStyle(market: Market, enabled: boolean): React.CSSProperties {
  const identity = MARKET_IDENTITY[market];
  return enabled
    ? { backgroundColor: identity.softHex, color: identity.hex, borderColor: identity.hex }
    : { color: "#a78bca", borderColor: "rgba(139,92,246,0.35)" };
}

export function marketAccentStyle(market: Market): React.CSSProperties {
  return { borderTopColor: MARKET_IDENTITY[market].hex };
}
