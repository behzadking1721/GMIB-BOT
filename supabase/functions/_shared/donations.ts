import { escapeTelegramHtml } from "./onboarding.ts";

// Pure GMIB donation helpers. Telegram/database access stays in the Edge
// Functions so configuration, invoice construction, callbacks, policy text,
// and payment decisions can be unit-tested without touching a real payment.
//
// Product invariant: every GMIB feature is free. A donation is voluntary
// support only; it never unlocks a feature, priority, badge, or other perk,
// A small ⭐ Support button may sit under reports/alerts and deep-links to
// private chat; payment itself never happens in a group or channel.

export type DonationLang = "fa" | "en";

export const DONATION_CURRENCY = "XTR" as const;
export const DONATION_MIN_STARS = 1;
export const DONATION_MAX_STARS = 10_000;
export const DONATION_DEFAULT_SUGGESTED_STARS = [25, 50, 100, 250] as const;
export const DONATION_REFUND_WINDOW_DAYS = 30;
export const DONATION_CUSTOM_AMOUNT_TTL_MS = 15 * 60_000;

export const DONATION_SETTING_KEYS = [
  "donation_text_fa",
  "donation_text_en",
  "donation_stars_enabled",
  "donation_suggested_amounts",
  "donation_external_url",
] as const;

export interface DonationConfig {
  starsEnabled: boolean;
  suggestedAmounts: number[];
  externalUrl: string | null;
  textFa: string;
  textEn: string;
}

export interface DonationEnv {
  GMIB_DONATION_STARS_ENABLED?: string | null;
  GMIB_DONATION_SUGGESTED_STARS?: string | null;
  GMIB_DONATION_EXTERNAL_URL?: string | null;
}

export const DEFAULT_DONATION_TEXT_FA =
  "اگر GMIB برایت مفید است، می‌توانی داوطلبانه از ادامه‌اش حمایت کنی. همه قابلیت‌ها برای همه رایگان می‌مانند و حمایت هیچ مزیت یا دسترسی اضافه‌ای نمی‌دهد.";
export const DEFAULT_DONATION_TEXT_EN =
  "If GMIB is useful to you, you can voluntarily support its continued development. Every feature stays free for everyone, and support gives no extra access or advantage.";

function settingsRecord(
  settings: unknown,
): Record<string, unknown> {
  if (Array.isArray(settings)) {
    const record: Record<string, unknown> = {};
    for (const row of settings) {
      if (row && typeof row === "object") {
        const item = row as Record<string, unknown>;
        if (typeof item.key === "string") record[item.key] = item.value;
      }
    }
    return record;
  }
  return settings && typeof settings === "object"
    ? settings as Record<string, unknown>
    : {};
}

function parseBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1 ? true : value === 0 ? false : null;
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;
  return null;
}

export function isValidDonationAmount(value: unknown): value is number {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= DONATION_MIN_STARS &&
    value <= DONATION_MAX_STARS;
}

export function normalizeSuggestedDonationAmounts(value: unknown): number[] | null {
  let values: unknown[] = [];
  if (Array.isArray(value)) {
    values = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (!Array.isArray(parsed)) return null;
        values = parsed;
      } catch {
        return null;
      }
    } else {
      values = trimmed.split(/[\s,;|]+/).filter(Boolean);
    }
  } else {
    return null;
  }

  const amounts: number[] = [];
  for (const raw of values) {
    const amount = typeof raw === "number"
      ? raw
      : typeof raw === "string" && /^\d+$/.test(raw.trim())
        ? Number(raw.trim())
        : Number.NaN;
    if (!isValidDonationAmount(amount)) return null;
    if (!amounts.includes(amount)) amounts.push(amount);
  }
  if (amounts.length === 0 || amounts.length > 6) return null;
  return amounts.sort((a, b) => a - b);
}

/**
 * External donations are only ever linked over public HTTPS. Credentials,
 * localhost/private-looking hosts, IP literals, non-standard ports, and
 * non-HTTPS schemes are rejected and therefore hidden in Telegram.
 */
export function safeDonationExternalUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (url.port && url.port !== "443") return null;
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (!host || host === "localhost" || host.endsWith(".localhost")) return null;
    if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan")) {
      return null;
    }
    // Require a public DNS name rather than an IPv4/IPv6 literal. This also
    // keeps a misconfigured dashboard value from becoming an internal link.
    if (!host.includes(".") || /^[0-9.]+$/.test(host) || host.includes(":")) return null;
    if (!/^[a-z0-9.-]+$/.test(host) || host.startsWith(".") || host.includes("..")) {
      return null;
    }
    url.hostname = host;
    url.port = "";
    return url.toString();
  } catch {
    return null;
  }
}

function cleanDonationText(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const text = value.trim().slice(0, 700);
  return text || fallback;
}

/**
 * Dashboard settings win when present. Environment values are fallbacks for
 * deployments that prefer configuring donations outside the dashboard. An
 * explicitly saved empty external URL therefore hides an env link, while an
 * absent dashboard value allows the env value to apply.
 */
export function normalizeDonationConfig(
  settings: unknown,
  env: DonationEnv = {},
): DonationConfig {
  const record = settingsRecord(settings);
  const has = (key: string) => Object.prototype.hasOwnProperty.call(record, key);

  const starsFromDashboard = has("donation_stars_enabled")
    ? parseBoolean(record.donation_stars_enabled)
    : null;
  const starsEnabled = starsFromDashboard ??
    parseBoolean(env.GMIB_DONATION_STARS_ENABLED) ?? false;

  const suggestedAmounts =
    (has("donation_suggested_amounts")
      ? normalizeSuggestedDonationAmounts(record.donation_suggested_amounts)
      : null) ??
    normalizeSuggestedDonationAmounts(env.GMIB_DONATION_SUGGESTED_STARS) ??
    [...DONATION_DEFAULT_SUGGESTED_STARS];

  const externalUrl = has("donation_external_url")
    ? safeDonationExternalUrl(record.donation_external_url)
    : safeDonationExternalUrl(env.GMIB_DONATION_EXTERNAL_URL);

  return {
    starsEnabled,
    suggestedAmounts,
    externalUrl,
    textFa: cleanDonationText(record.donation_text_fa, DEFAULT_DONATION_TEXT_FA),
    textEn: cleanDonationText(record.donation_text_en, DEFAULT_DONATION_TEXT_EN),
  };
}

export function donationSupportAvailable(config: DonationConfig): boolean {
  return config.starsEnabled || !!config.externalUrl;
}

const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

export function parseCustomDonationAmount(value: unknown): number | null {
  if (typeof value !== "string") return null;
  let text = value.trim();
  for (let i = 0; i < 10; i++) {
    text = text.replaceAll(PERSIAN_DIGITS[i], String(i));
    text = text.replaceAll(ARABIC_DIGITS[i], String(i));
  }
  text = text
    .replace(/[⭐★]/g, " ")
    .replace(/\b(?:stars?|xtr)\b/gi, " ")
    .replace(/استارز|ستاره/g, " ")
    .replace(/[,\u060c\u066c_\s]/g, "")
    .trim();
  if (!/^\d+$/.test(text)) return null;
  const amount = Number(text);
  return isValidDonationAmount(amount) ? amount : null;
}

export function formatDonationAmount(amount: number, lang: DonationLang): string {
  return new Intl.NumberFormat(lang === "fa" ? "fa-IR" : "en-US")
    .format(amount);
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isDonationPaymentId(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function buildDonationPayload(paymentId: string): string {
  if (!isDonationPaymentId(paymentId)) throw new Error("Invalid donation payment id");
  return `gmibdon1:${paymentId.toLowerCase()}`;
}

export function parseDonationPayload(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 128) return null;
  const match = /^gmibdon1:([0-9a-f-]{36})$/i.exec(value);
  return match && isDonationPaymentId(match[1]) ? match[1].toLowerCase() : null;
}

export function buildDonationStartParameter(paymentId: string): string {
  if (!isDonationPaymentId(paymentId)) throw new Error("Invalid donation payment id");
  return `donate_${paymentId.replaceAll("-", "").toLowerCase()}`;
}

export interface DonationInvoice {
  chat_id: number;
  title: string;
  description: string;
  payload: string;
  currency: typeof DONATION_CURRENCY;
  prices: [{ label: string; amount: number }];
  start_parameter: string;
  // Deliberately no provider_token: Telegram Stars invoices do not use a
  // BotFather payment-provider token. Current Bot API guidance is to omit it.
}

export function buildDonationInvoice(args: {
  chatId: number;
  paymentId: string;
  amount: number;
  lang: DonationLang;
}): DonationInvoice {
  if (!Number.isSafeInteger(args.chatId) || args.chatId <= 0) {
    throw new Error("Donation invoices are private-chat only");
  }
  if (!isValidDonationAmount(args.amount)) throw new Error("Invalid donation amount");
  const fa = args.lang === "fa";
  return {
    chat_id: args.chatId,
    title: fa ? "حمایت داوطلبانه از GMIB" : "Support GMIB",
    description: fa
      ? "حمایت داوطلبانه با Telegram Stars. همه قابلیت‌های GMIB رایگان می‌مانند و هیچ مزیت اضافه‌ای ایجاد نمی‌شود."
      : "Voluntary Telegram Stars support. Every GMIB feature stays free and no extra advantage is created.",
    payload: buildDonationPayload(args.paymentId),
    currency: DONATION_CURRENCY,
    prices: [{
      label: fa ? "حمایت داوطلبانه" : "Voluntary support",
      amount: args.amount,
    }],
    start_parameter: buildDonationStartParameter(args.paymentId),
  };
}

export type DonationCallback =
  | { action: "menu" | "custom" | "cancel" | "terms" | "paysupport" | "back" }
  | { action: "amount"; amount: number }
  | { action: "refund"; paymentId: string };

export function buildDonationCallback(callback: DonationCallback): string {
  switch (callback.action) {
    case "amount":
      if (!isValidDonationAmount(callback.amount)) throw new Error("Invalid donation amount");
      return `dn:amount:${callback.amount}`;
    case "refund":
      if (!isDonationPaymentId(callback.paymentId)) throw new Error("Invalid donation payment id");
      return `dn:refund:${callback.paymentId.toLowerCase()}`;
    default:
      return `dn:${callback.action}`;
  }
}

export function parseDonationCallback(data: unknown): DonationCallback | null {
  if (typeof data !== "string" || data.length > 64) return null;
  const parts = data.split(":");
  if (parts[0] !== "dn" || parts.length < 2 || parts.length > 3) return null;
  const action = parts[1];
  const value = parts[2] ?? "";
  if (["menu", "custom", "cancel", "terms", "paysupport", "back"].includes(action)) {
    return value ? null : { action } as DonationCallback;
  }
  if (action === "amount" && /^\d+$/.test(value)) {
    const amount = Number(value);
    return isValidDonationAmount(amount) ? { action, amount } : null;
  }
  if (action === "refund" && isDonationPaymentId(value)) {
    return { action, paymentId: value.toLowerCase() };
  }
  return null;
}

export interface DonationButton {
  text: string;
  callback_data?: string;
  url?: string;
}

function donationButton(text: string, callback: DonationCallback): DonationButton {
  return { text, callback_data: buildDonationCallback(callback) };
}

export function donationSupportText(
  config: DonationConfig,
  lang: DonationLang,
  notice?: string,
): string {
  const fa = lang === "fa";
  const customText = fa ? config.textFa : config.textEn;
  const sections = [
    fa ? "<b>⭐ حمایت از GMIB</b>" : "<b>⭐ Support GMIB</b>",
    escapeTelegramHtml(customText),
    fa
      ? "<blockquote>✅ همه قابلیت‌ها برای همه رایگان‌اند.\n🎁 حمایت هیچ قابلیت، اولویت یا نشان ویژه‌ای را فعال نمی‌کند.\n⭐ دکمه حمایت فقط تو را به همین صفحه خصوصی می‌آورد؛ پرداخت داخل گروه یا کانال انجام نمی‌شود.</blockquote>"
      : "<blockquote>✅ Every feature is free for everyone.\n🎁 Support unlocks no feature, priority, or badge.\n⭐ The Support button only opens this private page; payment never happens in a group or channel.</blockquote>",
  ];
  if (config.starsEnabled) {
    sections.push(fa
      ? "یک مبلغ پیشنهادی انتخاب کن یا مبلغ دلخواهت را با استارز تلگرام (Telegram Stars) بفرست:"
      : "Choose a suggested amount or enter your own amount in Telegram Stars:");
  }
  if (config.externalUrl) {
    sections.push(fa
      ? "اگر نمی‌خواهی با استارز پرداخت کنی، پرداخت از طریق لینک خارجی هم ممکن است؛ قوانین پرداخت و بازپرداخت همان سرویس اعمال می‌شود."
      : "If you would rather not pay with Stars, an external support link is also available; its payment and refund rules apply there.");
  }
  if (!donationSupportAvailable(config)) {
    sections.push(fa
      ? "حمایت فعلاً فعال نیست؛ GMIB همچنان کاملاً رایگان است."
      : "Donations are not enabled right now; GMIB remains completely free.");
  }
  if (notice) sections.unshift(escapeTelegramHtml(notice));
  sections.push(fa
    ? "پیش از پرداخت، شرایط و سیاست بازپرداخت را ببین: /terms · /paysupport"
    : "Before paying, review the terms and refund policy: /terms · /paysupport");
  return sections.join("\n\n");
}

export function donationSupportKeyboard(
  config: DonationConfig,
  lang: DonationLang,
): DonationButton[][] {
  const fa = lang === "fa";
  const rows: DonationButton[][] = [];
  if (config.starsEnabled) {
    for (let i = 0; i < config.suggestedAmounts.length; i += 2) {
      rows.push(config.suggestedAmounts.slice(i, i + 2).map((amount) =>
        donationButton(
          `⭐ ${formatDonationAmount(amount, lang)} ${fa ? "استارز" : "Stars"}`,
          { action: "amount", amount },
        )));
    }
    rows.push([
      donationButton(fa ? "✏️ مبلغ دلخواه" : "✏️ Custom amount", { action: "custom" }),
    ]);
  }
  if (config.externalUrl) {
    rows.push([{
      text: fa ? "🌐 پرداخت از طریق لینک خارجی" : "🌐 Pay via external link",
      url: config.externalUrl,
    }]);
  }
  rows.push([
    donationButton(fa ? "📜 شرایط" : "📜 Terms", { action: "terms" }),
    donationButton(fa ? "🧾 پشتیبانی پرداخت" : "🧾 Payment support", { action: "paysupport" }),
  ]);
  rows.push([
    { text: fa ? "➡️ بازگشت" : "⬅️ Back", callback_data: "pv:settings" },
    { text: fa ? "🏠 منوی اصلی" : "🏠 Main menu", callback_data: "pv:menu" },
  ]);
  return rows;
}

export function donationTermsKeyboard(lang: DonationLang): DonationButton[][] {
  const fa = lang === "fa";
  return [[
    donationButton(fa ? "➡️ بازگشت" : "⬅️ Back", { action: "menu" }),
    { text: fa ? "🏠 منوی اصلی" : "🏠 Main menu", callback_data: "pv:menu" },
  ]];
}

export function donationCustomAmountText(lang: DonationLang): string {
  return lang === "fa"
    ? [
        "<b>✏️ مبلغ دلخواه</b>",
        `فقط تعداد استارز را بفرست؛ مثلاً <code>75</code> یا <code>۷۵</code>.`,
        `مبلغ مجاز: ${formatDonationAmount(DONATION_MIN_STARS, lang)} تا ${formatDonationAmount(DONATION_MAX_STARS, lang)} استارز.`,
        "حمایت داوطلبانه است و هیچ قابلیتی را فعال نمی‌کند.",
      ].join("\n\n")
    : [
        "<b>✏️ Custom amount</b>",
        "Send only the number of Stars, for example <code>75</code>.",
        `Allowed amount: ${formatDonationAmount(DONATION_MIN_STARS, lang)} to ${formatDonationAmount(DONATION_MAX_STARS, lang)} Stars.`,
        "Support is voluntary and unlocks no feature.",
      ].join("\n\n");
}

export function donationCustomAmountKeyboard(lang: DonationLang): DonationButton[][] {
  return [[
    donationButton(
      lang === "fa" ? "✖️ لغو و بازگشت" : "✖️ Cancel and go back",
      { action: "cancel" },
    ),
  ]];
}

export function donationTermsText(lang: DonationLang): string {
  return lang === "fa"
    ? [
        "<b>📜 شرایط حمایت از GMIB</b>",
        "<blockquote>• GMIB یک سرویس اطلاع‌رسانی بازار است و همه قابلیت‌هایش رایگان‌اند.\n• حمایت با Telegram Stars یا لینک خارجی کاملاً داوطلبانه است.\n• حمایت هیچ قابلیت، اولویت، نشان، سیگنال یا توصیه خرید/فروش ایجاد نمی‌کند.\n• پرداخت Stars داخل تلگرام انجام می‌شود؛ GMIB اطلاعات کارت یا حساب بانکی تو را دریافت نمی‌کند.\n• لینک خارجی، اگر فعال باشد، سرویس جداگانه‌ای است و شرایط و بازپرداختش تابع همان سرویس است.</blockquote>",
        "<b>بازپرداخت Stars</b>",
        `اگر پرداخت اشتباهی، تکراری یا بدون اجازه بوده، حداکثر تا ${formatDonationAmount(DONATION_REFUND_WINDOW_DAYS, lang)} روز بعد از پرداخت از /paysupport درخواست بررسی بده. درخواست‌ها بررسی می‌شوند و در صورت تأیید، بازپرداخت از مسیر رسمی Telegram Stars انجام می‌شود. صرف پشیمانی از یک حمایت داوطلبانه، به‌تنهایی تضمین بازپرداخت نیست؛ اما هر درخواست با حسن نیت بررسی می‌شود.`,
        "با ادامه و پرداخت، این شرایط را می‌پذیری. پشتیبانی پرداخت: /paysupport",
      ].join("\n\n")
    : [
        "<b>📜 GMIB support terms</b>",
        "<blockquote>• GMIB is a market-information service and every feature is free.\n• Telegram Stars or external-link support is completely voluntary.\n• Support creates no feature, priority, badge, signal, or buy/sell advice.\n• Stars payment happens inside Telegram; GMIB does not receive your card or bank details.\n• An external link, when enabled, is a separate service with its own terms and refund rules.</blockquote>",
        "<b>Stars refunds</b>",
        `For an accidental, duplicate, or unauthorized payment, request a review through /paysupport within ${DONATION_REFUND_WINDOW_DAYS} days. Requests are reviewed and, when approved, refunded through Telegram's official Stars refund method. Simply changing your mind about a voluntary donation does not guarantee a refund, but every request is reviewed in good faith.`,
        "By continuing and paying, you accept these terms. Payment support: /paysupport",
      ].join("\n\n");
}

export interface DonationPaymentSummary {
  id: string;
  amount_stars: number;
  status: string;
  paid_at?: string | null;
  created_at?: string | null;
  refund_requested_at?: string | null;
  refunded_at?: string | null;
}

export function donationRefundEligible(
  payment: Pick<DonationPaymentSummary, "status" | "paid_at">,
  now = new Date(),
): boolean {
  if (payment.status !== "paid" || !payment.paid_at) return false;
  const paidAt = new Date(payment.paid_at).getTime();
  if (!Number.isFinite(paidAt)) return false;
  return now.getTime() - paidAt <= DONATION_REFUND_WINDOW_DAYS * 24 * 60 * 60_000;
}

function donationStatusLabel(status: string, lang: DonationLang): string {
  const labels: Record<string, { fa: string; en: string }> = {
    paid: { fa: "پرداخت‌شده", en: "Paid" },
    refund_requested: { fa: "در انتظار بررسی بازپرداخت", en: "Refund review requested" },
    refund_processing: { fa: "در حال بازپرداخت", en: "Refund processing" },
    refunded: { fa: "بازپرداخت‌شده", en: "Refunded" },
    failed: { fa: "ناموفق", en: "Failed" },
  };
  return labels[status]?.[lang] ?? status;
}

function donationDate(value: string | null | undefined, lang: DonationLang, timezone: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(lang === "fa" ? "fa-IR" : "en-GB", {
      timeZone: timezone,
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export function donationPaySupportText(args: {
  lang: DonationLang;
  timezone: string;
  payments: DonationPaymentSummary[];
  notice?: string;
}): string {
  const { lang, timezone, payments } = args;
  const fa = lang === "fa";
  const sections = [
    fa ? "<b>🧾 پشتیبانی پرداخت GMIB</b>" : "<b>🧾 GMIB payment support</b>",
    fa
      ? `برای پرداخت اشتباهی، تکراری یا بدون اجازه، تا ${formatDonationAmount(DONATION_REFUND_WINDOW_DAYS, lang)} روز بعد از پرداخت درخواست بررسی بده. بازپرداخت تأییدشده با روش رسمی Telegram Stars انجام می‌شود.`
      : `For an accidental, duplicate, or unauthorized payment, request a review within ${DONATION_REFUND_WINDOW_DAYS} days. Approved refunds use Telegram's official Stars refund method.`,
  ];
  if (args.notice) sections.unshift(escapeTelegramHtml(args.notice));
  if (payments.length) {
    const cards = payments.slice(0, 5).map((payment) => {
      const date = donationDate(payment.paid_at ?? payment.created_at, lang, timezone);
      const code = payment.id.slice(0, 8);
      return `⭐ ${formatDonationAmount(payment.amount_stars, lang)} ${fa ? "استارز" : "Stars"} · ${escapeTelegramHtml(donationStatusLabel(payment.status, lang))}` +
        `${date ? `\n${escapeTelegramHtml(date)}` : ""}\n<code>${escapeTelegramHtml(code)}</code>`;
    });
    sections.push(`<blockquote>${cards.join("\n\n")}</blockquote>`);
  } else {
    sections.push(fa
      ? "پرداخت Stars ثبت‌شده‌ای برای این حساب پیدا نشد. اگر از لینک خارجی پرداخت کرده‌ای، بازپرداخت را از همان سرویس پیگیری کن."
      : "No recorded Stars payment was found for this account. If you paid through the external link, follow that provider's refund process.");
  }
  sections.push(fa
    ? "پشتیبانی تلگرام نمی‌تواند پرداخت داخل این ربات را بازپرداخت کند؛ درخواست را همین‌جا ثبت کن. شرایط: /terms"
    : "Telegram support cannot refund a payment made in this bot; submit the request here. Terms: /terms");
  return sections.join("\n\n");
}

export function donationPaySupportKeyboard(
  lang: DonationLang,
  payments: DonationPaymentSummary[],
  now = new Date(),
): DonationButton[][] {
  const fa = lang === "fa";
  const rows: DonationButton[][] = payments
    .filter((payment) => donationRefundEligible(payment, now))
    .slice(0, 5)
    .map((payment) => [
      donationButton(
        fa
          ? `↩️ درخواست بازپرداخت ${formatDonationAmount(payment.amount_stars, lang)} استارز`
          : `↩️ Request ${formatDonationAmount(payment.amount_stars, lang)} Stars refund`,
        { action: "refund", paymentId: payment.id },
      ),
    ]);
  rows.push([
    donationButton(fa ? "⭐ حمایت" : "⭐ Support", { action: "menu" }),
    donationButton(fa ? "📜 شرایط" : "📜 Terms", { action: "terms" }),
  ]);
  rows.push([
    { text: fa ? "🏠 منوی اصلی" : "🏠 Main menu", callback_data: "pv:menu" },
  ]);
  return rows;
}

export function donationThanksText(amount: number, lang: DonationLang): string {
  return lang === "fa"
    ? [
        "<b>💛 ممنون از حمایتت</b>",
        `حمایت داوطلبانه‌ات به مبلغ <b>⭐ ${formatDonationAmount(amount, lang)} استارز</b> ثبت شد.`,
        "GMIB برای همه رایگان می‌ماند و این حمایت هیچ مزیت اضافه‌ای ایجاد نمی‌کند؛ فقط کمک می‌کند سرویس بهتر و پایدارتر ادامه پیدا کند.",
        "برای مشکل پرداخت: /paysupport · شرایط: /terms",
      ].join("\n\n")
    : [
        "<b>💛 Thank you for supporting GMIB</b>",
        `Your voluntary support of <b>⭐ ${formatDonationAmount(amount, lang)} Stars</b> has been recorded.`,
        "GMIB stays free for everyone and this support creates no extra advantage; it simply helps the service continue and improve.",
        "Payment help: /paysupport · Terms: /terms",
      ].join("\n\n");
}

export function donationRefundDoneText(amount: number, lang: DonationLang): string {
  return lang === "fa"
    ? `↩️ بازپرداخت <b>⭐ ${formatDonationAmount(amount, lang)} استارز</b> از مسیر Telegram Stars انجام شد. اگر مشکلی دیدی، /paysupport را بفرست.`
    : `↩️ Your <b>⭐ ${formatDonationAmount(amount, lang)} Stars</b> refund was completed through Telegram Stars. Send /paysupport if anything looks wrong.`;
}

export function donationPreCheckoutError(lang: DonationLang, reason?: string): string {
  const fa = lang === "fa";
  if (reason === "disabled") {
    return fa ? "حمایت با Stars فعلاً غیرفعال است." : "Stars support is currently disabled.";
  }
  if (reason === "expired") {
    return fa ? "این درخواست پرداخت منقضی شده است؛ از منوی حمایت یک مبلغ تازه انتخاب کن." : "This invoice has expired; choose a fresh amount from the support menu.";
  }
  if (reason === "already_paid" || reason === "already_processing") {
    return fa ? "این درخواست پرداخت قبلاً پرداخت شده یا در حال پردازش است." : "This invoice was already paid or is being processed.";
  }
  return fa
    ? "این پرداخت قابل تأیید نیست؛ از منوی حمایت دوباره تلاش کن یا /paysupport را بفرست."
    : "This payment cannot be confirmed; try again from the support menu or send /paysupport.";
}

export interface DonationIntentLike {
  telegram_user_id: number;
  amount_stars: number;
  currency: string;
  status: string;
}

export function validateDonationPaymentEvent(args: {
  intent: DonationIntentLike | null;
  telegramUserId: number;
  amount: number;
  currency: string;
}): { ok: boolean; reason?: string } {
  if (!args.intent) return { ok: false, reason: "unknown_invoice" };
  if (args.currency !== DONATION_CURRENCY || args.intent.currency !== DONATION_CURRENCY) {
    return { ok: false, reason: "currency_mismatch" };
  }
  if (!isValidDonationAmount(args.amount) || args.amount !== args.intent.amount_stars) {
    return { ok: false, reason: "amount_mismatch" };
  }
  if (args.telegramUserId !== args.intent.telegram_user_id) {
    return { ok: false, reason: "user_mismatch" };
  }
  if (["paid", "refund_requested", "refund_processing", "refunded"].includes(args.intent.status)) {
    return { ok: false, reason: "already_paid" };
  }
  if (args.intent.status === "expired") return { ok: false, reason: "expired" };
  if (!["created", "invoice_sent", "pre_checkout_approved"].includes(args.intent.status)) {
    return { ok: false, reason: "invalid_status" };
  }
  return { ok: true };
}

export interface DonationStats {
  paidCount: number;
  paidStars: number;
  refundedCount: number;
  refundedStars: number;
  netStars: number;
  refundRequestedCount: number;
  pendingInvoiceCount: number;
}

export function summarizeDonationPayments(
  payments: Array<Pick<DonationPaymentSummary, "amount_stars" | "status">>,
): DonationStats {
  const stats: DonationStats = {
    paidCount: 0,
    paidStars: 0,
    refundedCount: 0,
    refundedStars: 0,
    netStars: 0,
    refundRequestedCount: 0,
    pendingInvoiceCount: 0,
  };
  for (const payment of payments) {
    const amount = Number(payment.amount_stars) || 0;
    if (["paid", "refund_requested", "refund_processing", "refunded"].includes(payment.status)) {
      stats.paidCount += 1;
      stats.paidStars += amount;
    }
    if (payment.status === "refunded") {
      stats.refundedCount += 1;
      stats.refundedStars += amount;
    }
    if (payment.status === "refund_requested") stats.refundRequestedCount += 1;
    if (["created", "invoice_sent", "pre_checkout_approved"].includes(payment.status)) {
      stats.pendingInvoiceCount += 1;
    }
  }
  stats.netStars = stats.paidStars - stats.refundedStars;
  return stats;
}

export function isAlreadyRefundedTelegramError(description: unknown): boolean {
  return typeof description === "string" &&
    /already refunded|CHARGE_ALREADY_REFUNDED/i.test(description);
}
