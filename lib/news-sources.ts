export interface SourceHealthSummary {
  checked_at: string;
  ok: boolean;
  latency_ms: number | null;
  error: string | null;
}

export interface NewsSourceLike {
  name: string;
  category: string;
  kind: string;
  feed_url: string | null;
  website: string | null;
  active: boolean;
}

export const SOURCE_CATEGORY_LABELS: Record<string, string> = {
  crypto: "کریپتو",
  forex: "فارکس",
  stocks: "سهام",
  iranian: "بازار ایران",
  economy: "اقتصاد",
  commodities: "طلا و نفت",
};

export const SOURCE_KIND_LABELS: Record<string, string> = {
  rss: "RSS",
  api: "API قیمت/داده",
  scrape: "داده وب",
};

export const SOURCE_STATUS_LABELS: Record<string, string> = {
  green: "پایدار",
  yellow: "قابل استفاده با احتیاط",
  blue: "اطلاعاتی",
  orange: "ناپایدار",
  red: "از کار افتاده",
};

const KNOWN_DEAD_FEEDS = new Set([
  "https://feeds.reuters.com/reuters/worldnews",
]);

export function normalizeSourceSearch(value: string): string {
  return value
    .toLocaleLowerCase("fa-IR")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[\u200c\u200d]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function sourceFeedUrl(source: Pick<NewsSourceLike, "feed_url" | "website">): string | null {
  return source.feed_url ?? source.website;
}

export function isKnownDeadSource(source: NewsSourceLike): boolean {
  const feed = sourceFeedUrl(source)?.trim().toLocaleLowerCase("en-US").replace(/\/$/, "");
  return source.kind === "rss" && Boolean(feed && KNOWN_DEAD_FEEDS.has(feed));
}

export type SourceHealthState = "healthy" | "failed" | "dead" | "inactive" | "unknown";

export function sourceHealthState(
  source: NewsSourceLike,
  latest: SourceHealthSummary | undefined,
): SourceHealthState {
  if (isKnownDeadSource(source)) return "dead";
  if (!source.active) return "inactive";
  if (!latest) return "unknown";
  return latest.ok ? "healthy" : "failed";
}

export const SOURCE_HEALTH_LABELS: Record<SourceHealthState, string> = {
  healthy: "سالم",
  failed: "آخرین بررسی ناموفق",
  dead: "فید قدیمی از کار افتاده",
  inactive: "خاموش",
  unknown: "بررسی نشده",
};

export function friendlySourceError(message: string | null | undefined): string {
  const text = (message ?? "").trim();
  if (!text) return "دلیل خطا ثبت نشده است.";
  if (/private address|private\/metadata|not public/i.test(text)) {
    return "نشانی فید به مقصد عمومی معتبر نمی‌رسد؛ این فید قابل استفاده نیست.";
  }
  if (/timed out|timeout|abort/i.test(text)) return "پاسخ منبع بیش از حد طول کشید.";
  if (/HTTP 404|not found/i.test(text)) return "فید پیدا نشد (404).";
  if (/HTTP 403|forbidden/i.test(text)) return "منبع دسترسی ربات را رد کرد (403).";
  if (/HTTP 429|rate/i.test(text)) return "منبع موقتاً درخواست‌ها را محدود کرده است (429).";
  if (/not.*rss|not.*atom|not.*json|invalid.*feed|parse|readable/i.test(text)) {
    return "پاسخ منبع خوراک خبر معتبر RSS، Atom یا JSON نبود.";
  }
  if (/fetch failed|network|dns|ENOTFOUND|ECONN/i.test(text)) {
    return "اتصال شبکه به منبع برقرار نشد.";
  }
  return text;
}

export function validateSourceForm(name: string, feedUrl: string): string | null {
  if (!name.trim()) return "نام منبع را وارد کنید.";
  if (name.trim().length > 80) return "نام منبع حداکثر ۸۰ نویسه باشد.";
  let url: URL;
  try {
    url = new URL(feedUrl.trim());
  } catch {
    return "نشانی خوراک خبر معتبر وارد کنید.";
  }
  if (url.protocol !== "https:") return "فقط نشانی عمومی HTTPS پذیرفته می‌شود.";
  if (url.username || url.password) return "نام کاربری یا رمز را داخل نشانی خوراک نگذارید.";
  return null;
}
