// Pure + injectable validation helpers for user-supplied RSS/Atom/JSON feeds.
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

export type FeedFormat = "rss" | "atom" | "json";

export interface FeedItem {
  title: string;
  url: string;
  summary: string | null;
  publishedAt: string | null;
}

export interface FeedInspection {
  finalUrl: string;
  format: FeedFormat;
  feedTitle: string | null;
  language: SourceLanguage;
  itemCount: number;
  sampleTitles: string[];
  latestItem: FeedItem | null;
  items: FeedItem[];
  contentType: string | null;
}

function decodeBasicEntities(value: string): string {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function cleanText(value: unknown, max = 300): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return decodeBasicEntities(String(value)).slice(0, max).trim();
}

function validItemUrl(value: unknown, base?: string): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(decodeBasicEntities(value), base);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function validDate(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function detectLanguage(...values: Array<string | null | undefined>): SourceLanguage {
  return /[\u0600-\u06ff]/.test(values.filter(Boolean).join(" ")) ? "fa" : "en";
}

function tagText(block: string, tag: string): string {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = block.match(new RegExp("<" + escaped + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + escaped + "\\s*>", "i"));
  return match ? cleanText(match[1], 2000) : "";
}

function xmlItemLink(block: string): string | null {
  const textLink = tagText(block, "link");
  if (textLink) return validItemUrl(textLink);
  const links = Array.from(block.matchAll(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi));
  const preferred = links.find((match) => !/\brel=["'](?:self|enclosure)["']/i.test(match[0])) ?? links[0];
  return preferred ? validItemUrl(preferred[1]) : null;
}

function inspectXmlFeed(body: string): Omit<FeedInspection, "finalUrl" | "contentType"> {
  const head = body.slice(0, 4096).trimStart().toLowerCase();
  const looksXml = head.startsWith("<?xml") || head.startsWith("<rss") ||
    head.startsWith("<feed") || head.startsWith("<rdf");
  const root = body.slice(0, 20000).match(/<(rss|feed|rdf:rdf)\b/i)?.[1]?.toLowerCase();
  if (!looksXml || !root) {
    throw new SourceValidationError("not_a_feed", "The URL did not return a readable RSS/Atom/JSON feed with items.", 422);
  }
  const format: FeedFormat = root === "feed" ? "atom" : "rss";
  const firstItemAt = body.search(/<(?:item|entry)\b/i);
  const header = firstItemAt >= 0 ? body.slice(0, firstItemAt) : body.slice(0, 20000);
  const feedTitle = cleanText(tagText(header, "title"), 80) || null;
  const declaredLanguage = tagText(header, "language").toLowerCase();
  const blocks = body.match(/<(?:item|entry)\b[^>]*>[\s\S]*?<\/(?:item|entry)\s*>/gi) ?? [];
  const items = blocks.map((block): FeedItem | null => {
    const title = cleanText(tagText(block, "title"), 300);
    const url = xmlItemLink(block);
    if (!title || !url) return null;
    const summary = cleanText(
      tagText(block, "description") || tagText(block, "summary") ||
      tagText(block, "content:encoded") || tagText(block, "content"),
      2000,
    ) || null;
    const publishedAt = validDate(
      tagText(block, "pubDate") || tagText(block, "published") ||
      tagText(block, "updated") || tagText(block, "dc:date"),
    );
    return { title, url, summary, publishedAt };
  }).filter((item): item is FeedItem => item !== null);
  if (!items.length) {
    throw new SourceValidationError("not_a_feed", "The feed has no readable news item with a title and link.", 422);
  }
  return {
    format,
    feedTitle,
    language: declaredLanguage.startsWith("fa") ? "fa" : detectLanguage(feedTitle, items[0].title),
    itemCount: items.length,
    sampleTitles: items.slice(0, 3).map((item) => item.title.slice(0, 160)),
    latestItem: items[0],
    items,
  };
}

function firstString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
    if (typeof value === "number") return String(value);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const nested = firstString(value as Record<string, unknown>, ["url", "href", "link", "name", "title"]);
      if (nested) return nested;
    }
  }
  return "";
}

function jsonItemsFrom(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  for (const key of ["items", "articles", "results", "data", "news", "entries", "posts"]) {
    if (Array.isArray(record[key])) return record[key] as unknown[];
    const nested = jsonItemsFrom(record[key]);
    if (nested.length) return nested;
  }
  return [];
}

function inspectJsonFeed(body: string): Omit<FeedInspection, "finalUrl" | "contentType"> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new SourceValidationError("not_a_feed", "The URL did not return a readable RSS/Atom/JSON feed with items.", 422);
  }
  const root = parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : {};
  const feedTitle = cleanText(firstString(root, ["title", "name", "source", "feed_title"]), 80) || null;
  const rawItems = jsonItemsFrom(parsed);
  const items = rawItems.map((raw): FeedItem | null => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    const title = cleanText(firstString(record, ["title", "headline", "name"]), 300);
    const url = validItemUrl(firstString(record, ["url", "link", "href", "permalink", "external_url"]));
    if (!title || !url) return null;
    const summary = cleanText(firstString(record, [
      "summary", "description", "content_text", "content", "excerpt", "body",
    ]), 2000) || null;
    const publishedAt = validDate(firstString(record, [
      "date_published", "published_at", "publishedAt", "published", "date", "time", "updated_at",
    ]));
    return { title, url, summary, publishedAt };
  }).filter((item): item is FeedItem => item !== null);
  if (!items.length) {
    throw new SourceValidationError("not_a_feed", "The JSON has no readable news item with a title and link.", 422);
  }
  const declaredLanguage = firstString(root, ["language", "lang"]).toLowerCase();
  return {
    format: "json",
    feedTitle,
    language: declaredLanguage.startsWith("fa") ? "fa" : detectLanguage(feedTitle, items[0].title),
    itemCount: items.length,
    sampleTitles: items.slice(0, 3).map((item) => item.title.slice(0, 160)),
    latestItem: items[0],
    items,
  };
}

export function inspectFeedBody(
  body: string,
  contentType: string | null,
): Omit<FeedInspection, "finalUrl" | "contentType"> {
  const trimmed = body.trimStart();
  const type = (contentType ?? "").toLowerCase();
  const looksJson = trimmed.startsWith("{") || trimmed.startsWith("[") ||
    /(?:application\/json|application\/feed\+json|\+json)/i.test(type);
  const typeOk = !contentType ||
    /(?:rss|atom|xml|json|text\/plain|application\/octet-stream)/i.test(contentType);
  if (!typeOk) {
    throw new SourceValidationError("not_a_feed", "The URL did not return a readable RSS/Atom/JSON feed with items.", 422);
  }
  return looksJson ? inspectJsonFeed(body) : inspectXmlFeed(body);
}

export function friendlyFeedError(error: unknown, lang: "fa" | "en" = "fa"): string {
  const code = error instanceof SourceValidationError ? error.code : "";
  const message = error instanceof Error ? error.message : String(error ?? "");
  const fa: Record<string, string> = {
    invalid_feed_url: "این لینک درست نیست؛ لینک کامل خوراک خبر را بفرست.",
    https_required: "لینک باید با https شروع شود.",
    url_credentials_forbidden: "نام کاربری یا رمز را داخل لینک نگذار.",
    url_port_forbidden: "این لینک پورت غیرمعمول دارد و قبولش نمی‌کنم.",
    private_feed_url: "این لینک عمومی نیست و نمی‌توانم بررسی‌اش کنم.",
    known_dead_feed: "این منبع قدیمی دیگر کار نمی‌کند؛ یک منبع دیگر بفرست.",
    feed_host_not_found: "سایت این لینک پیدا نشد.",
    not_a_feed: "این لینک خوراک خبر نیست؛ لینک RSS، Atom یا JSON خبری بفرست، نه صفحه معمولی سایت.",
    feed_http_error: "سایت منبع جواب درستی نداد؛ لینک را چک کن و دوباره بفرست.",
    feed_too_large: "پاسخ این منبع خیلی بزرگ است و نمی‌توانم بخوانمش.",
    too_many_redirects: "این لینک زیادی جابه‌جا می‌شود؛ لینک مستقیم خوراک را بفرست.",
    feed_fetch_failed: "به این منبع وصل نشدم؛ چند لحظه بعد دوباره بفرست.",
    duplicate_source: "این منبع قبلاً برای همین گروه یا کانال ثبت شده است.",
    rate_limited: "چند لینک پشت سر هم بررسی شد؛ کمی صبر کن و دوباره بفرست.",
    source_limit: "برای این گروه یا کانال همین تعداد منبع کافی است.",
  };
  const en: Record<string, string> = {
    invalid_feed_url: "That link is not valid; send the full news-feed link.",
    https_required: "The link must start with https.",
    url_credentials_forbidden: "Do not put a username or password in the link.",
    url_port_forbidden: "That link uses an unusual port, so I cannot accept it.",
    private_feed_url: "That link is not public, so I cannot check it.",
    known_dead_feed: "That old source no longer works; send another source.",
    feed_host_not_found: "That site could not be found.",
    not_a_feed: "That is not a news feed; send an RSS, Atom, or news JSON link, not a normal web page.",
    feed_http_error: "The source did not answer properly; check the link and send it again.",
    feed_too_large: "That source response is too large for me to read.",
    too_many_redirects: "That link redirects too much; send the direct feed link.",
    feed_fetch_failed: "I could not connect to that source; try again shortly.",
    duplicate_source: "That source is already registered for this group or channel.",
    rate_limited: "Several links were checked in a row; wait a bit and try again.",
    source_limit: "This group or channel already has enough sources.",
  };
  if (/abort|timed out|timeout/i.test(message)) {
    return lang === "fa" ? "پاسخ منبع طول کشید؛ دوباره بفرست." : "The source took too long; send it again.";
  }
  return (lang === "fa" ? fa : en)[code] ??
    (lang === "fa" ? "این لینک را نتوانستم بررسی کنم؛ دوباره بفرست." : "I could not check that link; send it again.");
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
          "Accept": "application/rss+xml, application/atom+xml, application/feed+json, application/json, application/xml, text/xml;q=0.9, */*;q=0.1",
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
