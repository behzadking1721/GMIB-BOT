export type AssetMarket = "crypto" | "forex";

export const MAX_SELECTED_ASSETS = 8;

export const DEFAULT_MARKET_ASSETS: Record<AssetMarket, readonly string[]> = {
  crypto: ["BTC", "ETH", "SOL", "XRP", "BNB"],
  forex: ["EURUSD", "GBPUSD", "USDJPY", "DXY"],
};

export const SUPPORTED_MARKET_ASSETS: Record<AssetMarket, readonly string[]> = {
  crypto: ["BTC", "ETH", "SOL", "XRP", "BNB", "DOGE", "ADA", "LINK", "AVAX", "DOT"],
  forex: ["EURUSD", "GBPUSD", "USDJPY", "DXY", "USDCHF", "AUDUSD", "USDCAD", "NZDUSD"],
};

export const MARKET_ASSET_LABELS: Record<string, string> = {
  BTC: "بیت‌کوین",
  ETH: "اتریوم",
  SOL: "سولانا",
  XRP: "ریپل",
  BNB: "بایننس کوین",
  DOGE: "دوج‌کوین",
  ADA: "کاردانو",
  LINK: "چین‌لینک",
  AVAX: "آوالانچ",
  DOT: "پولکادات",
  EURUSD: "یورو / دلار",
  GBPUSD: "پوند / دلار",
  USDJPY: "دلار / ین",
  DXY: "شاخص دلار",
  USDCHF: "دلار / فرانک",
  AUDUSD: "دلار استرالیا / دلار آمریکا",
  USDCAD: "دلار آمریکا / دلار کانادا",
  NZDUSD: "دلار نیوزیلند / دلار آمریکا",
};

export type AssetPreferences = Record<string, unknown>;

function preferenceRecord(value: unknown): AssetPreferences {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...(value as AssetPreferences) }
    : {};
}

function customAssets(value: unknown, market: AssetMarket): string[] {
  const raw = preferenceRecord(value)[market];
  if (!Array.isArray(raw)) return [];
  const supported = SUPPORTED_MARKET_ASSETS[market];
  return Array.from(new Set(
    raw
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.toUpperCase())
      .filter((item) => supported.includes(item)),
  )).slice(0, MAX_SELECTED_ASSETS);
}

export function hasCustomMarketAssets(value: unknown, market: AssetMarket): boolean {
  return customAssets(value, market).length > 0;
}

/** Mirrors worker-tick: no valid custom list means the GMIB defaults. */
export function selectedMarketAssets(value: unknown, market: AssetMarket): string[] {
  const custom = customAssets(value, market);
  return custom.length ? custom : [...DEFAULT_MARKET_ASSETS[market]];
}

export function toggleMarketAsset(
  value: unknown,
  market: AssetMarket,
  asset: string,
): AssetPreferences | null {
  if (!SUPPORTED_MARKET_ASSETS[market].includes(asset)) return null;
  const selected = selectedMarketAssets(value, market);
  const next = selected.includes(asset)
    ? selected.filter((item) => item !== asset)
    : [...selected, asset];
  if (next.length === 0 || next.length > MAX_SELECTED_ASSETS) return null;
  return { ...preferenceRecord(value), [market]: next };
}

/** Removing the key restores defaults without touching other preferences. */
export function resetMarketAssets(
  value: unknown,
  market: AssetMarket,
): AssetPreferences {
  const next = preferenceRecord(value);
  delete next[market];
  return next;
}

export function mergeCommodityAssets(
  value: unknown,
  commodities: readonly string[],
): AssetPreferences {
  return { ...preferenceRecord(value), commodities: [...commodities] };
}
