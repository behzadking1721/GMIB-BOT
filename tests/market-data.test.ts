import { describe, expect, it } from "vitest";
import {
  calculateDxyFromEcbRates,
  classifyFreshness,
  cleanHeadline,
  extractiveSummary,
  forexPairValue,
  headlineSimilarity,
  normalizeAssetPreferences,
  parseEiaOilPayload,
  parseFrankfurterSeries,
  parseOilCsv,
  percentChange,
  rankAndDedupeNews,
} from "../supabase/functions/_shared/market-data";

describe("asset preferences", () => {
  it("uses BTC ETH SOL XRP BNB by default", () => {
    expect(normalizeAssetPreferences({}, "crypto"))
      .toEqual(["BTC", "ETH", "SOL", "XRP", "BNB"]);
  });

  it("keeps supported admin choices and drops unsupported values", () => {
    expect(normalizeAssetPreferences(
      { crypto: ["doge", "BTC", "BTC", "NOPE"], forex: ["USDJPY", "DXY"] },
      "crypto",
    )).toEqual(["DOGE", "BTC"]);
    expect(normalizeAssetPreferences(
      { forex: ["USDJPY", "DXY"] },
      "forex",
    )).toEqual(["USDJPY", "DXY"]);
  });
});

describe("freshness", () => {
  const now = new Date("2026-12-24T12:00:00Z");
  it("classifies live, delayed, stale, and future data", () => {
    expect(classifyFreshness("2026-12-24T11:58:00Z", now)).toBe("live");
    expect(classifyFreshness("2026-12-24T06:00:00Z", now)).toBe("delayed");
    expect(classifyFreshness("2026-12-20T12:00:00Z", now)).toBe("unavailable");
    expect(classifyFreshness("2026-12-24T13:00:00Z", now)).toBe("unavailable");
    expect(classifyFreshness(null, now)).toBe("unavailable");
  });
});

describe("forex and DXY calculations", () => {
  const rates = {
    USD: 1.0842, GBP: 0.854, JPY: 167.3, CAD: 1.51,
    SEK: 11.4, CHF: 0.94, AUD: 1.66, NZD: 1.79,
  };

  it("derives pairs from EUR-based ECB rates", () => {
    expect(forexPairValue("EURUSD", rates)).toBeCloseTo(1.0842);
    expect(forexPairValue("GBPUSD", rates)).toBeCloseTo(1.2696, 3);
    expect(forexPairValue("USDJPY", rates)).toBeCloseTo(154.31, 1);
  });

  it("calculates a DXY-formula value and rejects incomplete baskets", () => {
    expect(calculateDxyFromEcbRates(rates)).toBeGreaterThan(90);
    expect(calculateDxyFromEcbRates(rates)).toBeLessThan(120);
    expect(calculateDxyFromEcbRates({ USD: 1.08 })).toBeNull();
  });

  it("parses Frankfurter range and latest payloads", () => {
    const range = parseFrankfurterSeries({
      rates: {
        "2026-12-22": { USD: 1.08 },
        "2026-12-23": { USD: 1.0842 },
      },
    });
    expect(range.dates).toEqual(["2026-12-22", "2026-12-23"]);
    expect(parseFrankfurterSeries({ date: "2026-12-23", rates: { USD: 1.0842 } }).dates)
      .toEqual(["2026-12-23"]);
  });

  it("calculates percent change safely", () => {
    expect(percentChange(110, 100)).toBeCloseTo(10);
    expect(percentChange(90, 100)).toBeCloseTo(-10);
    expect(percentChange(1, 0)).toBeNull();
  });
});

describe("oil parsers", () => {
  it("parses public CSV observations", () => {
    expect(parseOilCsv("Date,Price\n2026-12-21,72.9\n2026-12-22,73.84\nbad,x"))
      .toEqual([
        { date: "2026-12-21", value: 72.9 },
        { date: "2026-12-22", value: 73.84 },
      ]);
  });

  it("parses EIA API observations for the requested series only", () => {
    const payload = { response: { data: [
      { series: "RBRTE", period: "2026-12-22", value: "73.84" },
      { series: "RWTC", period: "2026-12-22", value: "69.46" },
    ] } };
    expect(parseEiaOilPayload(payload, "RBRTE"))
      .toEqual([{ date: "2026-12-22", value: 73.84 }]);
  });
});

describe("news ranking and cleanup", () => {
  const now = new Date("2026-12-24T12:00:00Z");

  it("ranks important fresh news first and removes near duplicates", () => {
    const ranked = rankAndDedupeNews([
      {
        title: "Bitcoin rises as ETF inflows increase",
        url: "https://example.com/1", source_name: "CoinDesk",
        published_at: "2026-12-24T11:00:00Z", importance: 4,
      },
      {
        title: "Bitcoin rises as ETF inflows increase today",
        url: "https://example.com/2", source_name: "Unknown",
        published_at: "2026-12-24T11:30:00Z", importance: 3,
      },
      {
        title: "Federal Reserve holds interest rates steady",
        url: "https://example.com/3", source_name: "Reuters",
        published_at: "2026-12-24T10:00:00Z", importance: 5, is_breaking: true,
      },
      {
        title: "Old market story",
        url: "https://example.com/4", source_name: "Unknown",
        published_at: "2026-12-21T12:00:00Z", importance: 3,
      },
    ], now, 5);
    expect(ranked.map((item) => item.url)).toEqual([
      "https://example.com/3",
      "https://example.com/1",
      "https://example.com/4",
    ]);
    expect(headlineSimilarity(
      "Bitcoin rises as ETF inflows increase",
      "Bitcoin rises as ETF inflows increase today",
    )).toBeGreaterThan(0.72);
  });

  it("cleans source suffixes without mixed-language rewriting", () => {
    expect(cleanHeadline("Bitcoin and gold rise as dollar falls - Reuters", "fa"))
      .toBe("Bitcoin and gold rise as dollar falls");
    expect(cleanHeadline("Bitcoin rises - CoinDesk", "en")).toBe("Bitcoin rises");
  });

  it("extracts a short first summary sentence without inventing text", () => {
    expect(extractiveSummary(
      "Oil rose after inventories fell more than expected. Traders also watched OPEC comments.",
    )).toBe("Oil rose after inventories fell more than expected.");
    expect(extractiveSummary(null)).toBe("");
  });
});
