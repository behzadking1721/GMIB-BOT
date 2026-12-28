export type SystemLogLevel = "info" | "warn" | "error";

export interface SystemLogRow {
  id: string;
  level: string;
  scope: string;
  message: string;
  meta: unknown;
  created_at: string;
}

export interface SystemLogGroup {
  key: string;
  level: SystemLogLevel;
  scope: string;
  title: string;
  explanation: string;
  sampleMessage: string;
  count: number;
  firstAt: string;
  lastAt: string;
  occurrences: SystemLogRow[];
}

export const SYSTEM_LOG_LEVEL_LABELS: Record<SystemLogLevel, string> = {
  error: "خطا",
  warn: "هشدار",
  info: "موفق یا اطلاعی",
};

export const SYSTEM_LOG_SCOPE_LABELS: Record<string, string> = {
  "worker-tick": "زمان‌بند و ارسال گزارش",
  "news-collector": "جمع‌آوری خبر",
  telegram: "تلگرام",
  "telegram-claim": "اتصال گروه",
  "telegram-channel-claim": "اتصال کانال",
  "telegram-onboarding": "راه‌اندازی تلگرام",
  "telegram-webhook": "دریافت پیام تلگرام",
  donations: "حمایت با استارز",
  scheduler: "زمان‌بند",
  sources: "منابع خبر",
  auth: "ورود و حساب",
  demo: "محیط نمایشی",
};

const SAFE_META_LABELS: Record<string, string> = {
  occurrence_count: "شمار تکرار ثبت‌شده",
  count: "تعداد",
  collected: "خبر جمع‌آوری‌شده",
  inserted: "خبر تازه",
  failed: "ناموفق",
  duration_ms: "مدت اجرا (میلی‌ثانیه)",
  latency_ms: "زمان پاسخ (میلی‌ثانیه)",
  status: "وضعیت",
  http_status: "کد HTTP",
  reason: "دلیل",
  category: "دسته",
  market: "بازار",
  report_type: "نوع گزارش",
  source_name: "منبع",
};

export function normalizeSystemLogLevel(level: string): SystemLogLevel {
  return level === "error" || level === "warn" ? level : "info";
}

export function systemLogScopeLabel(scope: string): string {
  return SYSTEM_LOG_SCOPE_LABELS[scope] ?? scope;
}

/**
 * Logs are main-admin-only in RLS, but the dashboard still avoids echoing
 * credentials, account identifiers, chat titles, and payment identifiers.
 */
export function sanitizeSystemLogMessage(message: string): string {
  let text = String(message ?? "").replace(/\s+/g, " ").trim();

  text = text
    .replace(/^Chat registered:\s*.+$/i, "Chat registered: [نام چت پنهان شد]")
    .replace(/^Chat\s+.+?\s+connected to a dashboard account$/i,
      "Chat [نام چت پنهان شد] connected to a dashboard account")
    .replace(/^Channel\s+.+?\s+connected to a dashboard account$/i,
      "Channel [نام کانال پنهان شد] connected to a dashboard account")
    .replace(/\bfor target\s+@?[^\s:]+/gi, "for target [شناسه پنهان شد]")
    .replace(/\b(?:chat|channel|user|telegram_user|payment|intent|account|source)[ _-]?id\s*[:=]?\s*-?\d{5,}\b/gi,
      "[شناسه پنهان شد]")
    .replace(/\bfor chat\s+-?\d{5,}\b/gi, "for chat [شناسه پنهان شد]")
    .replace(/\bchat\s+-?\d{5,}\b/gi, "chat [شناسه پنهان شد]");

  text = text
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[ایمیل پنهان شد]")
    .replace(/https?:\/\/[^\s)]+/gi, (url) => {
      try {
        const parsed = new URL(url);
        return `${parsed.origin}${parsed.pathname}`;
      } catch {
        return "[نشانی پنهان شد]";
      }
    })
    .replace(/\b(?:authorization|bearer|api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|claim[_-]?code|code)\b\s*[:=]?\s*[^\s,;]+/gi,
      "[مقدار حساس پنهان شد]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,
      "[شناسه پنهان شد]")
    .replace(/\b(?:\+?\d[\d\s-]{8,}\d)\b/g, "[شماره پنهان شد]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[مقدار حساس پنهان شد]");

  return text.slice(0, 2000);
}

export function systemLogFingerprint(log: Pick<SystemLogRow, "level" | "scope" | "message">): string {
  const normalized = sanitizeSystemLogMessage(log.message)
    .replace(/\s*\(occurrence\s+\d+\)\s*$/i, "")
    .replace(/\d+(?:[.,]\d+)?/g, "#")
    .toLocaleLowerCase("en-US")
    .replace(/\s+/g, " ")
    .trim();
  return `${normalizeSystemLogLevel(log.level)}|${log.scope}|${normalized}`;
}

export function friendlySystemLog(log: Pick<SystemLogRow, "level" | "scope" | "message">): {
  title: string;
  explanation: string;
} {
  const message = sanitizeSystemLogMessage(log.message);
  const lower = message.toLocaleLowerCase("en-US");

  if (/news_deliveries|status_check|violates check constraint/.test(lower)) {
    return {
      title: "ثبت تحویل هشدار در پایگاه داده ناموفق بود",
      explanation: "مقدار وضعیت هشدار با قانون جدول تحویل هماهنگ نبود؛ این مورد باید در پایگاه داده اصلاح شود.",
    };
  }
  if (/timed out|timeout|abort/.test(lower)) {
    return {
      title: "پاسخ یک سرویس یا منبع بیش از حد طول کشید",
      explanation: "درخواست در زمان مجاز کامل نشد و GMIB آن تلاش را ناموفق ثبت کرد.",
    };
  }
  if (/http\s*(403|404|429|5\d\d)|status\s*(403|404|429|5\d\d)/.test(lower)) {
    return {
      title: "یک سرویس بیرونی پاسخ خطا داد",
      explanation: "کد پاسخ در جزئیات امن پایین آمده است؛ معمولاً منبع موقتاً در دسترس نیست یا درخواست را محدود کرده است.",
    };
  }
  if (/fetch failed|network|dns|enotfound|econn/.test(lower)) {
    return {
      title: "اتصال شبکه برقرار نشد",
      explanation: "GMIB نتوانست به مقصد برسد؛ این خطا می‌تواند موقتی یا مربوط به منبع بیرونی باشد.",
    };
  }
  if (/failed (chat|channel) claim/.test(lower)) {
    return {
      title: "تلاش ناموفق برای اتصال چت",
      explanation: "کد اتصال معتبر نبود، منقضی شده بود یا کاربر اجازه اتصال آن چت را نداشت. خود کد در این صفحه نمایش داده نمی‌شود.",
    };
  }
  if (/connected to a dashboard account|chat registered/.test(lower)) {
    return {
      title: "چت به حساب داشبورد متصل شد",
      explanation: "اتصال با موفقیت ثبت شده است؛ نام و شناسه چت برای حفظ حریم خصوصی پنهان می‌شود.",
    };
  }
  if (/donation|payment|pre-checkout/.test(lower)) {
    return {
      title: "رویداد پرداخت یا حمایت نیازمند بررسی است",
      explanation: "جزئیات پرداخت و شناسه‌ها نمایش داده نمی‌شوند؛ وضعیت نهایی باید از دفتر حمایت بررسی شود.",
    };
  }
  if (/collected|inserted|news collection/.test(lower)) {
    return {
      title: "جمع‌آوری خبر انجام شد",
      explanation: "جمع‌آورنده خبر اجرای خود را ثبت کرده است؛ تعدادهای امن در جزئیات دیده می‌شود.",
    };
  }
  if (/source|feed|rss/.test(lower)) {
    return {
      title: "در بررسی یک منبع خبر مشکلی ثبت شد",
      explanation: "برای وضعیت فعلی هر منبع، تب سلامت منابع را ببینید.",
    };
  }
  if (/report|schedule|worker/.test(lower) || log.scope === "worker-tick") {
    return {
      title: normalizeSystemLogLevel(log.level) === "info"
        ? "اجرای زمان‌بند ثبت شد"
        : "در اجرای زمان‌بند یا ارسال گزارش مشکلی ثبت شد",
      explanation: "این رویداد از بخش زمان‌بندی و ارسال گزارش آمده است.",
    };
  }

  return {
    title: normalizeSystemLogLevel(log.level) === "error"
      ? "خطای سیستم ثبت شد"
      : normalizeSystemLogLevel(log.level) === "warn"
        ? "هشدار سیستم ثبت شد"
        : "رویداد موفق یا اطلاعی ثبت شد",
    explanation: `بخش ثبت‌کننده: ${systemLogScopeLabel(log.scope)}`,
  };
}

export function groupSystemLogs(logs: SystemLogRow[]): SystemLogGroup[] {
  const groups = new Map<string, SystemLogGroup>();
  const sorted = [...logs].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

  for (const log of sorted) {
    const key = systemLogFingerprint(log);
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
      existing.occurrences.push(log);
      if (Date.parse(log.created_at) < Date.parse(existing.firstAt)) existing.firstAt = log.created_at;
      if (Date.parse(log.created_at) > Date.parse(existing.lastAt)) existing.lastAt = log.created_at;
      continue;
    }
    const friendly = friendlySystemLog(log);
    groups.set(key, {
      key,
      level: normalizeSystemLogLevel(log.level),
      scope: log.scope,
      title: friendly.title,
      explanation: friendly.explanation,
      sampleMessage: sanitizeSystemLogMessage(log.message)
        .replace(/\s*\(occurrence\s+\d+\)\s*$/i, ""),
      count: 1,
      firstAt: log.created_at,
      lastAt: log.created_at,
      occurrences: [log],
    });
  }

  return Array.from(groups.values());
}

export function safeSystemLogMeta(meta: unknown): Array<{ label: string; value: string }> {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return [];
  const record = meta as Record<string, unknown>;
  return Object.entries(SAFE_META_LABELS).flatMap(([key, label]) => {
    const value = record[key];
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
      return [];
    }
    const clean = sanitizeSystemLogMessage(String(value)).slice(0, 160);
    return clean ? [{ label, value: clean }] : [];
  });
}

export function normalizeSystemLogSearch(value: string): string {
  return value
    .toLocaleLowerCase("fa-IR")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[\u200c\u200d]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function systemLogGroupStorageId(key: string): string {
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `log-${(hash >>> 0).toString(36)}`;
}
