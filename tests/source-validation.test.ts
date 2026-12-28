import { describe, expect, it } from "vitest";
import {
  friendlyFeedError,
  inspectFeedBody,
  isPrivateIp,
  safeFetchFeed,
  validateFeedUrl,
  validateSourceInput,
} from "../supabase/functions/_shared/source-validation";

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title>
<item><title>Bitcoin market update</title><link>https://example.com/a</link></item>
<item><title>Gold price update</title><link>https://example.com/b</link></item>
</channel></rss>`;

describe("feed URL validation", () => {
  it("accepts a public HTTPS hostname and strips fragments", () => {
    expect(validateFeedUrl("https://feeds.example.com/rss#x").toString())
      .toBe("https://feeds.example.com/rss");
  });

  it.each([
    "http://example.com/feed",
    "https://localhost/feed",
    "https://service.local/feed",
    "https://metadata.google.internal/computeMetadata/v1/",
    "https://127.0.0.1/feed",
    "https://10.0.0.5/feed",
    "https://[::1]/feed",
    "https://8.8.8.8/feed",
    "https://user:pass@example.com/feed",
    "https://example.com:8443/feed",
    "https://example/feed",
  ])("rejects unsafe URL %s", (url) => {
    expect(() => validateFeedUrl(url)).toThrow();
  });

  it("classifies private addresses", () => {
    expect(isPrivateIp("192.168.1.1")).toBe(true);
    expect(isPrivateIp("169.254.169.254")).toBe(true);
    expect(isPrivateIp("fd00::1")).toBe(true);
    expect(isPrivateIp("8.8.8.8")).toBe(false);
  });

  it("validates source fields", () => {
    expect(validateSourceInput({
      name: "  My   Feed ",
      category: "crypto",
      language: "fa",
      feed_url: "https://example.com/feed",
    })).toEqual({
      name: "My Feed",
      category: "crypto",
      language: "fa",
      feedUrl: "https://example.com/feed",
    });
    expect(() => validateSourceInput({
      name: "x", category: "crypto", language: "en", feed_url: "https://example.com/feed",
    })).toThrow();
  });
});

describe("feed inspection and safe fetch", () => {
  it("detects RSS items, source name, and latest headline", () => {
    const inspected = inspectFeedBody(RSS, "application/rss+xml");
    expect(inspected.format).toBe("rss");
    expect(inspected.feedTitle).toBe("Feed");
    expect(inspected.itemCount).toBe(2);
    expect(inspected.sampleTitles).toEqual(["Bitcoin market update", "Gold price update"]);
    expect(inspected.latestItem).toMatchObject({
      title: "Bitcoin market update",
      url: "https://example.com/a",
    });
    expect(() => inspectFeedBody("<html><title>No</title></html>", "text/html")).toThrow();
  });

  it("detects Atom and Persian JSON news feeds", () => {
    const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
      <title>Atom News</title><entry><title>Oil rises</title>
      <link href="https://example.com/oil"/><published>2026-12-29T00:00:00Z</published>
      <summary>Brent moved.</summary></entry></feed>`;
    expect(inspectFeedBody(atom, "application/atom+xml")).toMatchObject({
      format: "atom",
      feedTitle: "Atom News",
      latestItem: { title: "Oil rises", url: "https://example.com/oil" },
    });

    const json = JSON.stringify({
      title: "خبر بازار",
      items: [{
        title: "قیمت طلا بالا رفت",
        url: "https://example.com/gold",
        summary: "خلاصه خبر",
        date_published: "2026-12-29T00:00:00Z",
      }],
    });
    expect(inspectFeedBody(json, "application/feed+json")).toMatchObject({
      format: "json",
      feedTitle: "خبر بازار",
      language: "fa",
      latestItem: { title: "قیمت طلا بالا رفت", url: "https://example.com/gold" },
    });
    expect(() => inspectFeedBody('{"hello":"world"}', "application/json")).toThrow();
    expect(friendlyFeedError(new Error("x"), "fa")).toContain("دوباره");
  });

  it("revalidates redirects and rejects a private redirect target", async () => {
    const fetchImpl = async () => new Response(null, {
      status: 302,
      headers: { location: "https://127.0.0.1/admin" },
    });
    await expect(safeFetchFeed("https://example.com/feed", { fetchImpl: fetchImpl as typeof fetch }))
      .rejects.toThrow(/IP-address|private/i);
  });

  it("rejects hostnames resolving to private addresses", async () => {
    const fetchImpl = async () => new Response(RSS, { headers: { "content-type": "application/rss+xml" } });
    await expect(safeFetchFeed("https://example.com/feed", {
      fetchImpl: fetchImpl as typeof fetch,
      resolveDns: async () => ["169.254.169.254"],
    })).rejects.toThrow(/private address/i);
  });

  it("enforces response size and redirect limits", async () => {
    const bigFetch = async () => new Response(RSS, {
      headers: { "content-type": "application/rss+xml", "content-length": "999999" },
    });
    await expect(safeFetchFeed("https://example.com/feed", {
      fetchImpl: bigFetch as typeof fetch,
      maxBytes: 100,
    })).rejects.toThrow(/too large/i);

    const loopFetch = async () => new Response(null, {
      status: 302,
      headers: { location: "https://example.com/feed" },
    });
    await expect(safeFetchFeed("https://example.com/feed", {
      fetchImpl: loopFetch as typeof fetch,
      maxRedirects: 2,
    })).rejects.toThrow(/redirected too many/i);
  });
});
