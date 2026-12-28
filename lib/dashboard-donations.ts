export interface DashboardDonationPayment {
  id: string;
  telegram_user_id: number;
  amount_stars: number;
  currency: string;
  language: string;
  status: string;
  telegram_payment_charge_id: string | null;
  paid_at: string | null;
  refund_requested_at: string | null;
  refunded_at: string | null;
  last_error: string | null;
  created_at: string;
}

export type DonationStatusGroup =
  | "all" | "paid" | "refund" | "open" | "failed";
export type DonationSort =
  | "refund_first" | "newest" | "oldest" | "amount_desc" | "amount_asc";

export const DONATION_STATUS_LABELS_FA: Record<string, string> = {
  created: "صورتحساب ساخته شد",
  invoice_sent: "صورتحساب ارسال شد",
  pre_checkout_approved: "پرداخت در حال تأیید",
  paid: "پرداخت‌شده",
  refund_requested: "در انتظار بررسی بازپرداخت",
  refund_processing: "در حال بازپرداخت",
  refunded: "بازپرداخت‌شده",
  failed: "ناموفق",
  expired: "منقضی‌شده",
};

export const DONATION_STATUS_GROUP_LABELS_FA: Record<DonationStatusGroup, string> = {
  all: "همه وضعیت‌ها",
  paid: "پرداخت‌شده",
  refund: "بازپرداخت و صف بررسی",
  open: "صورتحساب باز",
  failed: "ناموفق یا منقضی",
};

const PAID_STATUSES = ["paid", "refund_requested", "refund_processing", "refunded"];
const REFUND_STATUSES = ["refund_requested", "refund_processing", "refunded"];
const OPEN_STATUSES = ["created", "invoice_sent", "pre_checkout_approved"];
const FAILED_STATUSES = ["failed", "expired"];

export function donationStatusLabelFa(status: string): string {
  return DONATION_STATUS_LABELS_FA[status] ?? "وضعیت نامشخص";
}

export function donationStatusGroup(status: string): Exclude<DonationStatusGroup, "all"> {
  if (status === "paid") return "paid";
  if (REFUND_STATUSES.includes(status)) return "refund";
  if (OPEN_STATUSES.includes(status)) return "open";
  return "failed";
}

export function canRefundDonation(status: string): boolean {
  return status === "paid" || status === "refund_requested";
}

export function summarizeDashboardDonations(
  payments: Array<Pick<DashboardDonationPayment, "amount_stars" | "status">>,
) {
  const stats = {
    grossPaidStars: 0,
    paidCount: 0,
    refundedStars: 0,
    refundedCount: 0,
    refundQueueCount: 0,
    openInvoiceCount: 0,
    failedCount: 0,
    netStars: 0,
  };
  for (const payment of payments) {
    const amount = Number.isSafeInteger(payment.amount_stars)
      ? Math.max(0, payment.amount_stars) : 0;
    if (PAID_STATUSES.includes(payment.status)) {
      stats.grossPaidStars += amount;
      stats.paidCount += 1;
    }
    if (payment.status === "refunded") {
      stats.refundedStars += amount;
      stats.refundedCount += 1;
    }
    if (["refund_requested", "refund_processing"].includes(payment.status)) {
      stats.refundQueueCount += 1;
    }
    if (OPEN_STATUSES.includes(payment.status)) stats.openInvoiceCount += 1;
    if (FAILED_STATUSES.includes(payment.status)) stats.failedCount += 1;
  }
  stats.netStars = stats.grossPaidStars - stats.refundedStars;
  return stats;
}

/** Ledger is main-admin-only in RLS; the UI still masks identifiers. */
export function maskTelegramUserId(value: number | string): string {
  const text = String(value).replace(/\D/g, "");
  if (!text) return "نامشخص";
  return text.length <= 4 ? "•••" : `•••${text.slice(-4)}`;
}

export function maskDonationChargeId(value: string | null): string {
  if (!value) return "ثبت نشده";
  return value.length <= 10 ? "•••" : `${value.slice(0, 4)}…${value.slice(-4)}`;
}

export function sanitizeDonationError(value: string | null): string | null {
  if (!value) return null;
  const clean = value
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[ایمیل پنهان شد]")
    .replace(/https?:\/\/[^\s)]+/gi, (url) => {
      try {
        const parsed = new URL(url);
        return `${parsed.origin}${parsed.pathname}`;
      } catch {
        return "[نشانی پنهان شد]";
      }
    })
    .replace(/\b(?:authorization|bearer|api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password)\b\s*[:=]?\s*[^\s,;]+/gi,
      "[مقدار حساس پنهان شد]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,
      "[شناسه پنهان شد]")
    .replace(/\b(?:chat|channel|user|telegram_user|payment|charge)[ _-]?id\s*[:=]?\s*-?[\w-]{5,}\b/gi,
      "[شناسه پنهان شد]")
    .replace(/\b\d{7,}\b/g, "[شماره پنهان شد]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[مقدار حساس پنهان شد]")
    .replace(/\s+/g, " ")
    .trim();
  return clean ? clean.slice(0, 500) : null;
}

export function normalizeDonationSearch(value: string): string {
  return String(value ?? "")
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[‌\u200c]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("fa-IR");
}

/** Accept Persian/Arabic digits and Persian comma in the amounts field. */
export function normalizeSuggestedAmountsInput(value: string): string {
  return normalizeDonationSearch(value)
    .replace(/[،؛|]/g, ",")
    .replace(/\s+/g, " ");
}

export interface DonationFilterOptions {
  query?: string;
  group?: DonationStatusGroup;
  language?: string;
  sort?: DonationSort;
}

function paymentTime(payment: DashboardDonationPayment): number {
  const time = Date.parse(payment.paid_at ?? payment.created_at);
  return Number.isFinite(time) ? time : 0;
}

function refundPriority(status: string): number {
  if (status === "refund_requested") return 0;
  if (status === "refund_processing") return 1;
  return 2;
}

export function filterDashboardDonations(
  payments: DashboardDonationPayment[],
  options: DonationFilterOptions = {},
): DashboardDonationPayment[] {
  const query = normalizeDonationSearch(options.query ?? "");
  const group = options.group ?? "all";
  const language = options.language ?? "all";
  const sort = options.sort ?? "refund_first";

  const filtered = payments.filter((payment) => {
    if (group !== "all" && donationStatusGroup(payment.status) !== group) return false;
    if (language !== "all" && payment.language !== language) return false;
    if (!query) return true;
    return normalizeDonationSearch([
      donationStatusLabelFa(payment.status),
      payment.status,
      String(payment.amount_stars),
      payment.language === "fa" ? "فارسی" : payment.language === "en" ? "انگلیسی english" : payment.language,
      maskTelegramUserId(payment.telegram_user_id),
      payment.id.slice(0, 8),
      maskDonationChargeId(payment.telegram_payment_charge_id),
    ].join(" ")).includes(query);
  });

  return [...filtered].sort((a, b) => {
    if (sort === "oldest") return paymentTime(a) - paymentTime(b);
    if (sort === "amount_desc") return b.amount_stars - a.amount_stars || paymentTime(b) - paymentTime(a);
    if (sort === "amount_asc") return a.amount_stars - b.amount_stars || paymentTime(b) - paymentTime(a);
    if (sort === "refund_first") {
      const priority = refundPriority(a.status) - refundPriority(b.status);
      if (priority !== 0) return priority;
    }
    return paymentTime(b) - paymentTime(a);
  });
}
