// Pure + injectable validation helpers for user-supplied RSS feeds.
// The Edge Functions provide fetch/DNS implementations; tests provide fakes.

export const SOURCE_CATEGORIES = ["crypto", "forex", "stocks", "iranian", "economy", "commodities"] as const;
export const SOURCE_LANGUAGES = ["fa", "en"] as const;
export type SourceCategory = typeof SOURCE_CATEGORIES[number];
export type SourceLanguage = typeof SOURCE_LANGUAGES[number];

export interface SourceInput {
  name: string;
  category: SourceCategory;
  language: SourceLanguage;
  feedUrl: string;
}

export class SourceValidationError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const KNOWN_DEAD_FEEDS = new Set([
  "https://feeds.reuters.com/reuters/worldnews",
]);

export function isKnownDeadFeedUrl(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  return KNOWN_DEAD_FEEDS.has(raw.trim().toLowerCase().replace(/\/$/, ""));
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.google",
  "instance-data",
]);
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".home", ".lan", ".corp", ".intranet"];

function parseIpv4(host: string): number[] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? nums : null;
}

export function isPrivateIp(address: string): boolean {
  const host = address.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const v4 = parseIpv4(host);
  if (v4) {
    const [a, b] = v4;
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 88 || b === 168)) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0);
  }
  if (host.includes(":")) {
    if (host === "::" || host === "::1") return true;
    // IPv4-mapped / compatible forms.
    const mapped = host.match(/(?:^|:)(\d+\.\d+\.\d+\.\d+)$/)?.[1];
    if (mapped) return isPrivateIp(mapped);
    const first = host.split(":").filter(Boolean)[0] ?? "";
    const firstValue = parseInt(first || "0", 16);
    return (firstValue & 0xfe00) === 0xfc00 || // fc00::/7 unique local
      (firstValue & 0xffc0) === 0xfe80 || // fe80::/10 link local
      (firstValue & 0xff00) === 0xff00 || // multicast
      host.startsWith("2001:db8:") || host === "2001:db8::";
  }
  return false;
}

function isIpLiteral(host: string): boolean {
  return parseIpv4(host) !== null || host.includes(":");
}

export function validateFeedUrl(raw: unknown): URL {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 2048) {
    throw new SourceValidationError("invalid_feed_url", "A valid HTTPS RSS URL is required.");
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new SourceValidationError("invalid_feed_url", "A valid HTTPS RSS URL is required.");
  }
  if (url.protocol !== "https:") {
    throw new SourceValidationError("https_required", "Only public HTTPS feed URLs are allowed.");
  }
  if (url.username || url.password) {
    throw new SourceValidationError("url_credentials_forbidden", "Feed URLs must not contain credentials.");
  }
  if (url.port && url.port !== "443") {
    throw new SourceValidationError("url_port_forbidden", "Only the standard HTTPS port is allowed.");
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new SourceValidationError("private_feed_url", "Private or local feed URLs are not allowed.");
  }
  // Reject all IP literals, public or private. This avoids ambiguous numeric
  // host encodings and keeps user feeds on named public hosts.
  if (isIpLiteral(host) || isPrivateIp(host)) {
    throw new SourceValidationError("private_feed_url", "IP-address feed URLs are not allowed; use a public hostname.");
  }
  if (!host.includes(".") || /[^a-z0-9.-]/.test(host) || host.startsWith(".") || host.includes("..")) {
    throw new SourceValidationError("invalid_feed_url", "A public feed hostname is required.");
  }
  url.hash = "";
  return url;
}

export function validateSourceInput(body: any): SourceInput {
  const name = typeof body?.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  if (name.length < 2 || name.length > 80) {
    throw new SourceValidationError("invalid_name", "Source name must be 2-80 characters.");
  }
  if (!SOURCE_CATEGORIES.includes(body?.category)) {
    throw new SourceValidationError("invalid_category", "Choose a valid market category.");
  }
  if (!SOURCE_LANGUAGES.includes(body?.language)) {
    throw new SourceValidationError("invalid_language", "Choose Persian or English.");
  }
  const feedUrl = validateFeedUrl(body?.feed_url ?? body?.feedUrl).toString();
  if (isKnownDeadFeedUrl(feedUrl)) {
    throw new SourceValidationError(
      "known_dead_feed",
      "This legacy Reuters public feed is no longer available; add a replacement source.",
      422,
    );
  }
  return {
    name,
    category: body.category,
    language: body.language,
    feedUrl,
  };
}

export type DnsResolver = (hostname: string) => Promise<string[]>;

export async function assertPublicHostname(url: URL, resolveDns?: DnsResolver): Promise<void> {
  validateFeedUrl(url.toString());
  if (!resolveDns) return;
  let addresses: string[];
  try {
    addresses = await resolveDns(url.hostname);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Some Edge runtimes do not expose resolveDns. The caller decides whether
    // to pass a resolver; if it does and DNS says the host does not exist,
    // fail closed. Permission/not-implemented errors are documented residual
    // risk and do not block otherwise valid public feeds.
    if (/not found|nxdomain|no such host|name or service/i.test(message)) {
      throw new SourceValidationError("feed_host_not_found", "The feed hostname could not be resolved.", 422);
    }
    return;
  }
  if (!addresses.length || addresses.some(isPrivateIp)) {
    throw new SourceValidationError("private_feed_url", "The feed hostname resolves to a private address.");
  }
}

export interface FeedInspection {
  finalUrl: string;
  itemCount: number;
  sampleTitles: string[];
  contentType: string | null;
}

function decodeBasicEntities(value: string): string {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function inspectFeedBody(body: string, contentType: string | null): { itemCount: number; sampleTitles: string[] } {
  const head = body.slice(0, 4096).trimStart().toLowerCase();
  const looksXml = head.startsWith("<?xml") || head.startsWith("<rss") || head.startsWith("<feed") || head.startsWith("<rdf");
  const hasFeedRoot = /<(?:rss|feed|rdf:rdf)\b/i.test(body.slice(0, 20000));
  const items = body.match(/<(?:item|entry)\b[^>]*>[\s\S]*?<\/(?:item|entry)\s*>/gi) ?? [];
  const titles = items.map((item) => {
    const title = item.match(/<title(?:\s[^>]*)?>([\s\S]*?)<\/title\s*>/i)?.[1];
    return title ? decodeBasicEntities(title).slice(0, 160) : "";
  }).filter(Boolean);
  const typeOk = !contentType || /(?:rss|atom|xml|text\/plain|application\/octet-stream)/i.test(contentType);
  if (!looksXml || !hasFeedRoot || !typeOk || titles.length === 0) {
    throw new SourceValidationError("not_a_feed", "The URL did not return a readable RSS/Atom feed with items.", 422);
  }
  return { itemCount: items.length, sampleTitles: titles.slice(0, 3) };
}

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  resolveDns?: DnsResolver;
  fetchImpl?: typeof fetch;
  headers?: Record<string, string>;
}

export async function safeFetchFeed(rawUrl: string, options: SafeFetchOptions = {}): Promise<FeedInspection & { body: string }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxRedirects = options.maxRedirects ?? 3;
  const maxBytes = options.maxBytes ?? 2_000_000;
  const timeoutMs = options.timeoutMs ?? 10_000;
  let url = validateFeedUrl(rawUrl);

  for (let redirect = 0; redirect <= maxRedirects; redirect++) {
    await assertPublicHostname(url, options.resolveDns);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetchImpl(url.toString(), {
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": "GMIB/2.0 (+https://t.me/GMIB_GlobalBot; news feed reader)",
          "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.1",
          ...(options.headers ?? {}),
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new SourceValidationError("feed_fetch_failed", `Feed could not be fetched: ${message.slice(0, 160)}`, 422);
    } finally {
      clearTimeout(timeout);
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirect === maxRedirects) {
        throw new SourceValidationError("too_many_redirects", "The feed redirected too many times.", 422);
      }
      url = validateFeedUrl(new URL(location, url).toString());
      continue;
    }
    if (!response.ok) {
      throw new SourceValidationError("feed_http_error", `Feed returned HTTP ${response.status}.`, 422);
    }
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > maxBytes) {
      throw new SourceValidationError("feed_too_large", "The feed response is too large.", 422);
    }
    const reader = response.body?.getReader();
    let body = "";
    if (reader) {
      const decoder = new TextDecoder();
      let bytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new SourceValidationError("feed_too_large", "The feed response is too large.", 422);
        }
        body += decoder.decode(value, { stream: true });
      }
      body += decoder.decode();
    } else {
      body = await response.text();
      if (new TextEncoder().encode(body).byteLength > maxBytes) {
        throw new SourceValidationError("feed_too_large", "The feed response is too large.", 422);
      }
    }
    const contentType = response.headers.get("content-type");
    const inspected = inspectFeedBody(body, contentType);
    return { body, finalUrl: url.toString(), contentType, ...inspected };
  }
  throw new SourceValidationError("too_many_redirects", "The feed redirected too many times.", 422);
}
