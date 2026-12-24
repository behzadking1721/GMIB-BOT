import { describe, it, expect } from "vitest";
import { formatReport, ReportData } from "../supabase/functions/worker-tick/report-format";

const base: ReportData = {
  metrics: [
    { label: "Total market cap", value: "$1.2T", change: "+3.4%", quality: "live" },
    { label: "BTC dominance", value: "54.1%", quality: "live" },
  ],
  news: [
    { title: "Bitcoin <surges> as & ETF flows \"hit\" records", url: "https://example.com/a?x=1&y=2", importance: 4 },
  ],
  summary: "Markets <rose> sharply & volatility stayed high.",
  dataQuality: "delayed",
  lastUpdated: "2026-06-01 04:30 UTC",
};

describe("formatReport HTML safety", () => {
  it("escapes angle brackets and ampersands from metric values and news titles", () => {
    const out = formatReport("crypto", base, "en");
    expect(out).toContain("&lt;surges&gt;");
    expect(out).toContain("&amp;");
    expect(out).not.toMatch(/<surges>/);
    // Structural tags are the only permitted raw tags
    const rawTags = out.match(/<\/?[a-z]+[^>]*>/gi) ?? [];
    for (const tag of rawTags) {
      expect(["<b>", "</b>", "<i>", "</i>", "<u>", "</u>", "<code>", "</code>",
        "<blockquote>", "<blockquote expandable>", "</blockquote>",
        "<a href=\"https://example.com/a?x=1&amp;y=2\">", "</a>"])
        .toContain(tag.replace(/ href="[^"]*"/, ' href="https://example.com/a?x=1&amp;y=2"'));
    }
  });

  it("escapes the summary section", () => {
    const out = formatReport("crypto", base, "en");
    expect(out).toContain("Markets &lt;rose&gt; sharply &amp; volatility");
  });

  it("never emits a raw news URL with an unescaped ampersand", () => {
    const out = formatReport("crypto", base, "en");
    expect(out).toContain('href="https://example.com/a?x=1&amp;y=2"');
  });

  it("rejects javascript: URLs in news links", () => {
    const evil: ReportData = {
      ...base,
      news: [{ title: "innocent", url: "javascript:alert(1)", importance: 3 }],
    };
    const out = formatReport("crypto", evil, "en");
    expect(out).not.toContain("javascript:");
    expect(out).not.toMatch(/<a /);
  });

  it("renders Persian output with quality label", () => {
    const out = formatReport("crypto", base, "fa");
    expect(out).toContain("داده با تأخیر");
    expect(out).toContain("GMIB");
  });

  it("shows the unavailable marker when data is unavailable", () => {
    const out = formatReport("stocks", { ...base, dataQuality: "unavailable", metrics: [] }, "en");
    expect(out).toContain("Data unavailable");
  });
});
