import { describe, it, expect } from "vitest";
import {
  categorize,
  decodeEntities,
  extractLink,
  extractTag,
  isRelevantTitle,
  normalizeUrl,
} from "../supabase/functions/_shared/news-helpers";

describe("decodeEntities", () => {
  it("decodes standard entities and CDATA", () => {
    expect(decodeEntities("<![CDATA[Markets &amp; Prices]]>")).toBe("Markets & Prices");
    expect(decodeEntities("&#39;quoted&#39;")).toBe("'quoted'");
    expect(decodeEntities("&#x1F600;")).toBe("\u{1F600}");
  });
});

describe("extractTag / extractLink", () => {
  it("extracts title and handles Atom href links", () => {
    const atom = `<entry><title>Feed &amp; Grow</title><link rel="alternate" href="https://example.com/x?u=1&amp;v=2"/></entry>`;
    expect(extractTag(atom, "title")).toBe("Feed & Grow");
    expect(extractLink(atom)).toBe("https://example.com/x?u=1&v=2");
  });
});

describe("normalizeUrl", () => {
  it("strips fragments and rejects non-http protocols", () => {
    expect(normalizeUrl("https://Example.com/a#frag")).toBe("https://example.com/a");
    expect(normalizeUrl("ftp://example.com/x")).toBeNull();
    expect(normalizeUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeUrl("not a url")).toBeNull();
  });
});

describe("categorize", () => {
  it("detects crypto by subject even from an economy feed", () => {
    expect(categorize("Bitcoin ETF sees record inflows", "economy").market).toBe("crypto");
  });
  it("detects commodities, iranian, stocks, forex", () => {
    expect(categorize("Gold price hits new high", "economy").market).toBe("commodities");
    expect(categorize("Tehran stock exchange weekly review", "economy").market).toBe("iranian");
    expect(categorize("Nasdaq closes lower", "economy").market).toBe("stocks");
    expect(categorize("EUR/USD holds near parity", "economy").market).toBe("forex");
  });
  it("flags breaking security stories with importance 5", () => {
    const c = categorize("Major exchange hack drains funds", "crypto");
    expect(c.isBreaking).toBe(true);
    expect(c.importance).toBe(5);
    expect(c.topic).toBe("security");
  });
  it("defaults to economy when nothing matches", () => {
    expect(categorize("Completely unrelated title here", "economy").market).toBe("economy");
  });
});

describe("isRelevantTitle", () => {
  it("trusts dedicated market feeds unconditionally", () => {
    expect(isRelevantTitle("Anything at all", "crypto")).toBe(true);
  });
  it("filters broad economy feeds without a finance signal", () => {
    expect(isRelevantTitle("Local football team wins cup", "economy")).toBe(false);
    expect(isRelevantTitle("Inflation slows to 3 percent", "economy")).toBe(true);
  });
  it("requires an Iran signal plus finance signal for iranian", () => {
    expect(isRelevantTitle("Tehran weather report", "iranian")).toBe(false);
    expect(isRelevantTitle("Iranian rial exchange rate moves", "iranian")).toBe(true);
  });
});
