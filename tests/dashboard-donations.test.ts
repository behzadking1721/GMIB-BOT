import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  canRefundDonation,
  donationStatusLabelFa,
  filterDashboardDonations,
  maskDonationChargeId,
  maskTelegramUserId,
  normalizeSuggestedAmountsInput,
  sanitizeDonationError,
  summarizeDashboardDonations,
  type DashboardDonationPayment,
} from "../lib/dashboard-donations";
import { normalizeSuggestedDonationAmounts } from "../supabase/functions/_shared/donations";

const page = readFileSync(
  new URL("../app/dashboard/donations/page.tsx", import.meta.url), "utf8");
const layout = readFileSync(
  new URL("../app/dashboard/layout.tsx", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../supabase/migrations/20261224200000_donations_stars.sql", import.meta.url),
  "utf8",
);

function payment(overrides: Partial<DashboardDonationPayment>): DashboardDonationPayment {
  return {
    id: "123e4567-e89b-12d3-a456-426614174000",
    telegram_user_id: 123456789,
    amount_stars: 50,
    currency: "XTR",
    language: "fa",
    status: "paid",
    telegram_payment_charge_id: "charge_abcdefghijklmnopqrstuvwxyz",
    paid_at: "2026-12-28T10:00:00Z",
    refund_requested_at: null,
    refunded_at: null,
    last_error: null,
    created_at: "2026-12-28T09:00:00Z",
    ...overrides,
  };
}

describe("dashboard donations", () => {
  it("summarizes gross, net, refund queue including processing, and open invoices", () => {
    expect(summarizeDashboardDonations([
      payment({ status: "paid", amount_stars: 100 }),
      payment({ status: "refund_requested", amount_stars: 50 }),
      payment({ status: "refund_processing", amount_stars: 25 }),
      payment({ status: "refunded", amount_stars: 10 }),
      payment({ status: "invoice_sent", amount_stars: 250 }),
      payment({ status: "expired", amount_stars: 250 }),
    ])).toEqual({
      grossPaidStars: 185,
      paidCount: 4,
      refundedStars: 10,
      refundedCount: 1,
      refundQueueCount: 2,
      openInvoiceCount: 1,
      failedCount: 1,
      netStars: 175,
    });
  });

  it("masks user and charge identifiers and sanitizes ledger errors", () => {
    expect(maskTelegramUserId(123456789)).toBe("•••6789");
    expect(maskTelegramUserId(123)).toBe("•••");
    expect(maskDonationChargeId("charge_abcdefghijklmnopqrstuvwxyz")).toBe("char…wxyz");
    const clean = sanitizeDonationError(
      "failed user_id=123456789 token=abc123 person@example.com " +
      "https://example.com/x?api_key=secret " +
      "123e4567-e89b-12d3-a456-426614174000",
    );
    expect(clean).not.toContain("123456789");
    expect(clean).not.toContain("abc123");
    expect(clean).not.toContain("person@example.com");
    expect(clean).not.toContain("api_key");
    expect(clean).not.toContain("123e4567");
  });

  it("filters by group/language/Persian search and puts refund queue first", () => {
    const rows = [
      payment({ id: "a", status: "paid", amount_stars: 100, paid_at: "2026-12-28T12:00:00Z" }),
      payment({
        id: "b", status: "refund_processing", amount_stars: 50,
        paid_at: "2026-12-28T08:00:00Z",
      }),
      payment({
        id: "c", status: "refund_requested", amount_stars: 25, language: "en",
        paid_at: "2026-12-28T07:00:00Z",
      }),
      payment({ id: "d", status: "invoice_sent", amount_stars: 250, paid_at: null }),
    ];
    expect(filterDashboardDonations(rows).map((row) => row.id))
      .toEqual(["c", "b", "a", "d"]);
    expect(filterDashboardDonations(rows, { group: "refund", language: "fa" })
      .map((row) => row.id)).toEqual(["b"]);
    expect(filterDashboardDonations(rows, { query: "۱۰۰" }).map((row) => row.id))
      .toEqual(["a"]);
    expect(filterDashboardDonations(rows, { query: "بازپرداخت" }).map((row) => row.id))
      .toEqual(["c", "b"]);
    expect(filterDashboardDonations(rows, { sort: "amount_desc" }).map((row) => row.id))
      .toEqual(["d", "a", "b", "c"]);
  });

  it("accepts Persian digits and comma in suggested amounts", () => {
    expect(normalizeSuggestedDonationAmounts(
      normalizeSuggestedAmountsInput("۲۵، ۵۰، ۱۰۰، ۲۵۰"),
    )).toEqual([25, 50, 100, 250]);
    expect(normalizeSuggestedDonationAmounts(
      normalizeSuggestedAmountsInput("۰، ۱۰۰۰۱"),
    )).toBeNull();
  });

  it("only allows refund action before processing starts", () => {
    expect(canRefundDonation("paid")).toBe(true);
    expect(canRefundDonation("refund_requested")).toBe(true);
    expect(canRefundDonation("refund_processing")).toBe(false);
    expect(canRefundDonation("refunded")).toBe(false);
    expect(donationStatusLabelFa("refund_processing")).toBe("در حال بازپرداخت");
    expect(donationStatusLabelFa("unknown_status")).toBe("وضعیت نامشخص");
  });

  it("is Persian RTL, collapsible, searchable, and access-gated without data requests", () => {
    expect(page).toContain('dir="rtl" lang="fa"');
    expect(page).toContain("حمایت‌ها");
    expect(page).toContain("aria-expanded={isSectionOpen(id)}");
    expect(page).toContain("aria-expanded={isOpen}");
    expect(page).toContain("gmib-donations-open-sections-v1");
    expect(page).toContain("جست‌وجو");
    expect(page).toContain("صف بازپرداخت اول");
    expect(page).toContain("role === null");
    expect(page).toContain("if (!isMainAdmin)");
    expect(page).toContain("هیچ داده پرداختی درخواست یا نمایش داده نمی‌شود");
    expect(page).toContain("maskTelegramUserId(payment.telegram_user_id)");
    expect(page).not.toContain("{payment.telegram_user_id}");
    expect(layout).toContain('label: "حمایت‌ها"');
    expect(layout).toContain('"/dashboard/donations"');
    expect(migration).toContain('CREATE POLICY "main admin read donation payments"');
    expect(migration).toContain("USING (private.is_main_admin())");
  });

  it("preserves absent env-fallback settings and separates load errors", () => {
    expect(page).toContain("Only changed keys are written");
    expect(page).toContain("starsTouched || starsEnabled !== snapshot.starsEnabled");
    expect(page).toContain("externalTouched || (safeExternalUrl ?? \"\") !== snapshot.externalUrl");
    expect(page).toContain("settingsError");
    expect(page).toContain("paymentsError");
    expect(page).toContain("آمار صفر نمایش داده نمی‌شود");
    expect(page).toContain("دکمه حمایت\n            کنار گزارش کانال فقط کاربر را به چت خصوصی می‌برد");
    expect(page).not.toContain("never under reports");
    expect(page).not.toContain("Payment ledger unavailable");
  });
});
