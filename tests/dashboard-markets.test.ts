import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  hasCustomMarketAssets,
  mergeCommodityAssets,
  resetMarketAssets,
  selectedMarketAssets,
  toggleMarketAsset,
} from "../lib/market-settings";

const page = readFileSync(
  new URL("../app/dashboard/markets/page.tsx", import.meta.url),
  "utf8",
);
const marketData = readFileSync(
  new URL("../supabase/functions/_shared/market-data.ts", import.meta.url),
  "utf8",
);

describe("dashboard market settings", () => {
  it("is Persian-first, per-chat, and explicit that there is no global setting", () => {
    expect(page).toContain('dir="rtl" lang="fa"');
    expect(page).toContain("تنظیم بازارها");
    expect(page).toContain("اینجا تنظیم سراسری وجود ندارد");
    expect(page).toContain("تغییر یک چت، چت‌های دیگر را عوض نمی‌کند");
    expect(page).toContain("پیش‌فرض GMIB");
    expect(page).toContain("روشن‌کردن بازار به‌تنهایی ساعت گزارش نمی‌سازد");
  });

  it("keeps many chats compact with search, filters, and a remembered accordion", () => {
    expect(page).toContain("aria-expanded={isOpen}");
    expect(page).toContain("aria-controls={settingsId}");
    expect(page).toContain('role="region"');
    expect(page).toContain("gmib-market-settings-open-chats-v1");
    expect(page).toContain("جست‌وجوی نام گروه، کانال یا بازار");
    expect(page).toContain("باز کردن همه");
    expect(page).toContain("بستن همه");
  });

  it("has retryable load/news errors and an actionable empty state", () => {
    expect(page).toContain("تنظیم بازارها بارگذاری نشد");
    expect(page).toContain("خبرها بارگذاری نشدند؛ تنظیم بازارها همچنان در دسترس است");
    expect(page).toContain("هنوز گروه یا کانالی به حساب شما وصل نشده است");
    expect(page).toContain("رفتن به گروه‌ها و کانال‌ها");
    expect(page).toContain("aria-pressed={isSelected}");
  });

  it("mirrors worker asset defaults and supported assets", () => {
    expect(selectedMarketAssets(null, "crypto")).toEqual(["BTC", "ETH", "SOL", "XRP", "BNB"]);
    expect(selectedMarketAssets({}, "forex")).toEqual(["EURUSD", "GBPUSD", "USDJPY", "DXY"]);
    expect(marketData).toContain('DEFAULT_CRYPTO_ASSETS = ["BTC", "ETH", "SOL", "XRP", "BNB"]');
    expect(marketData).toContain('DEFAULT_FOREX_ASSETS = ["EURUSD", "GBPUSD", "USDJPY", "DXY"]');
    expect(marketData).toContain('"DOGE", "ADA", "LINK", "AVAX", "DOT"');
    expect(marketData).toContain('"USDCHF", "AUDUSD", "USDCAD", "NZDUSD"');
  });

  it("preserves other preferences while editing and resetting assets", () => {
    const current = { commodities: ["gold"], forex: ["EURUSD"], custom: true };
    const toggled = toggleMarketAsset(current, "crypto", "DOGE");
    expect(toggled).toEqual({
      commodities: ["gold"],
      forex: ["EURUSD"],
      custom: true,
      crypto: ["BTC", "ETH", "SOL", "XRP", "BNB", "DOGE"],
    });
    expect(hasCustomMarketAssets(toggled, "crypto")).toBe(true);
    expect(resetMarketAssets(toggled, "crypto")).toEqual(current);
    expect(mergeCommodityAssets(toggled, ["oil"])).toEqual({
      ...toggled,
      commodities: ["oil"],
    });
  });

  it("never allows an empty or over-limit asset selection", () => {
    expect(toggleMarketAsset({ crypto: ["BTC"] }, "crypto", "BTC")).toBeNull();
    expect(toggleMarketAsset(
      { crypto: ["BTC", "ETH", "SOL", "XRP", "BNB", "DOGE", "ADA", "LINK"] },
      "crypto",
      "AVAX",
    )).toBeNull();
    expect(toggleMarketAsset(null, "forex", "NOPE")).toBeNull();
  });
});
