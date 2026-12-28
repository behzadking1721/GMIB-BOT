import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  friendlySourceError,
  isKnownDeadSource,
  normalizeSourceSearch,
  sourceHealthState,
  validateSourceForm,
} from "../lib/news-sources";
import {
  isKnownDeadFeedUrl,
  validateSourceInput,
} from "../supabase/functions/_shared/source-validation";

const page = readFileSync(
  new URL("../app/dashboard/sources/page.tsx", import.meta.url),
  "utf8",
);
const layout = readFileSync(
  new URL("../app/dashboard/layout.tsx", import.meta.url),
  "utf8",
);
const collector = readFileSync(
  new URL("../supabase/functions/news-collector/index.ts", import.meta.url),
  "utf8",
);
const migration = readFileSync(
  new URL(
    "../supabase/migrations/20261228150000_deactivate_dead_reuters_feed.sql",
    import.meta.url,
  ),
  "utf8",
);

const reuters = {
  name: "Reuters World RSS",
  category: "economy",
  kind: "rss",
  feed_url: "https://feeds.reuters.com/reuters/worldNews",
  website: null,
  active: true,
};

describe("dashboard news sources", () => {
  it("is Persian-first and keeps personal/default/per-chat scope explicit", () => {
    expect(layout).toContain('label: "منابع خبر"');
    expect(page).toContain('dir="rtl" lang="fa"');
    expect(page).toContain("منبع شخصی شما فقط برای حساب خودتان است");
    expect(page).toContain("تغییر یک چت روی چت‌های دیگر اثر نمی‌گذارد");
    expect(page).toContain("منابع پیش‌فرض GMIB");
    expect(page).toContain("آخرین بررسی موفق");
  });

  it("keeps many sources compact with search, filters, and remembered accordions", () => {
    expect(page).toContain("gmib-news-sources-open-sections-v1");
    expect(page).toContain("gmib-news-sources-open-sources-v1");
    expect(page).toContain("aria-expanded={isOpen}");
    expect(page).toContain("aria-controls={detailsId}");
    expect(page).toContain("نام منبع، دسته یا نشانی فید");
    expect(page).toContain("پاک‌کردن جست‌وجو و فیلترها");
    expect(page).toContain('aria-label={`فعال بودن منبع ${source.name}`}');
  });

  it("has retryable load errors, separate health errors, and actionable empty states", () => {
    expect(page).toContain("منابع خبر بارگذاری نشدند");
    expect(page).toContain("تلاش دوباره");
    expect(page).toContain("وضعیت سلامت منابع بارگذاری نشد");
    expect(page).toContain("هنوز گروه یا کانالی به حساب شما وصل نشده است");
    expect(page).toContain("رفتن به گروه‌ها و کانال‌ها");
    expect(page).toContain("هنوز منبع شخصی اضافه نکرده‌اید");
  });

  it("never offers hard deletion from this page", () => {
    expect(page).not.toContain("Trash2");
    expect(page).not.toContain('.from("news_sources").delete()');
    expect(page).toContain("خاموش‌کردن منبع برگشت‌پذیر است");
    expect(page).toContain("حذف دائمی انجام نمی‌شود");
  });

  it("recognizes and excludes the dead Reuters feed everywhere", () => {
    expect(isKnownDeadSource(reuters)).toBe(true);
    expect(sourceHealthState(reuters, undefined)).toBe("dead");
    expect(isKnownDeadFeedUrl(reuters.feed_url)).toBe(true);
    expect(() => validateSourceInput({
      name: "Reuters",
      category: "economy",
      language: "en",
      feed_url: reuters.feed_url,
    })).toThrow("legacy Reuters public feed");
    expect(page).toContain("!isKnownDeadSource(source)");
    expect(collector).toContain("isKnownDeadFeedUrl(source.feed_url ?? source.website)");
    expect(migration).toContain("owner_id IS NULL");
    expect(migration).toContain("active = false");
    expect(migration).not.toContain("DELETE");
    expect(migration).toContain("Coindex");
  });

  it("validates add-source input and translates common health errors", () => {
    expect(validateSourceForm("", "https://example.com/feed.xml")).toContain("نام منبع");
    expect(validateSourceForm("خبر", "http://example.com/feed.xml")).toContain("HTTPS");
    expect(validateSourceForm("خبر", "https://user:pass@example.com/feed.xml")).toContain("رمز");
    expect(validateSourceForm("خبر بازار", "https://example.com/feed.xml")).toBeNull();
    expect(friendlySourceError("The feed hostname resolves to a private address."))
      .toContain("قابل استفاده نیست");
    expect(friendlySourceError("request timed out")).toContain("بیش از حد طول کشید");
    expect(normalizeSourceSearch("منبع يک كريپتو")).toBe("منبع یک کریپتو");
  });

  it("distinguishes healthy, failed, inactive, and unknown sources", () => {
    const source = { ...reuters, feed_url: "https://example.com/feed.xml" };
    expect(sourceHealthState(source, {
      checked_at: "2026-12-28T10:00:00Z", ok: true, latency_ms: 10, error: null,
    })).toBe("healthy");
    expect(sourceHealthState(source, {
      checked_at: "2026-12-28T10:00:00Z", ok: false, latency_ms: 10, error: "timeout",
    })).toBe("failed");
    expect(sourceHealthState({ ...source, active: false }, undefined)).toBe("inactive");
    expect(sourceHealthState(source, undefined)).toBe("unknown");
  });
});
