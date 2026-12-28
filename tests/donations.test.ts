import { describe, expect, it } from "vitest";
import {
  buildDonationCallback,
  buildDonationInvoice,
  buildDonationPayload,
  donationPaySupportKeyboard,
  donationPaySupportText,
  donationRefundEligible,
  donationSupportKeyboard,
  donationSupportText,
  donationTermsText,
  donationThanksText,
  isAlreadyRefundedTelegramError,
  normalizeDonationConfig,
  normalizeSuggestedDonationAmounts,
  parseCustomDonationAmount,
  parseDonationCallback,
  parseDonationPayload,
  safeDonationExternalUrl,
  summarizeDonationPayments,
  validateDonationPaymentEvent,
} from "../supabase/functions/_shared/donations";
import {
  parsePrivateCommand,
  privateHelpText,
  privateMenuKeyboard,
  privateSettingsKeyboard,
} from "../supabase/functions/_shared/private-chat";
import { buildBotLinks } from "../supabase/functions/_shared/onboarding";

const PAYMENT_ID = "123e4567-e89b-42d3-a456-426614174000";

describe("donation configuration", () => {
  it("defaults to Stars off, suggested amounts, and no external link", () => {
    const config = normalizeDonationConfig([]);
    expect(config.starsEnabled).toBe(false);
    expect(config.suggestedAmounts).toEqual([25, 50, 100, 250]);
    expect(config.externalUrl).toBeNull();
  });

  it("uses env fallbacks only when dashboard values are absent", () => {
    const env = {
      GMIB_DONATION_STARS_ENABLED: "true",
      GMIB_DONATION_SUGGESTED_STARS: "10, 20, 20",
      GMIB_DONATION_EXTERNAL_URL: "https://support.example.com/gmib",
    };
    expect(normalizeDonationConfig([], env)).toMatchObject({
      starsEnabled: true,
      suggestedAmounts: [10, 20],
      externalUrl: "https://support.example.com/gmib",
    });

    const dashboardWins = normalizeDonationConfig([
      { key: "donation_stars_enabled", value: false },
      { key: "donation_suggested_amounts", value: [5, 15] },
      { key: "donation_external_url", value: "" },
    ], env);
    expect(dashboardWins.starsEnabled).toBe(false);
    expect(dashboardWins.suggestedAmounts).toEqual([5, 15]);
    expect(dashboardWins.externalUrl).toBeNull();
  });

  it("rejects invalid suggested amounts", () => {
    expect(normalizeSuggestedDonationAmounts([0])).toBeNull();
    expect(normalizeSuggestedDonationAmounts([10_001])).toBeNull();
    expect(normalizeSuggestedDonationAmounts([1.5])).toBeNull();
    expect(normalizeSuggestedDonationAmounts("25, nope")).toBeNull();
    expect(normalizeSuggestedDonationAmounts([1, 2, 3, 4, 5, 6, 7])).toBeNull();
    expect(normalizeSuggestedDonationAmounts("250,25,50")).toEqual([25, 50, 250]);
  });

  it("only allows public HTTPS external links", () => {
    expect(safeDonationExternalUrl("https://example.com/support?x=1"))
      .toBe("https://example.com/support?x=1");
    expect(safeDonationExternalUrl("http://example.com/support")).toBeNull();
    expect(safeDonationExternalUrl("https://user:pass@example.com/support")).toBeNull();
    expect(safeDonationExternalUrl("https://localhost/support")).toBeNull();
    expect(safeDonationExternalUrl("https://127.0.0.1/support")).toBeNull();
    expect(safeDonationExternalUrl("https://example.com:8443/support")).toBeNull();
    expect(safeDonationExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeDonationExternalUrl("")).toBeNull();
  });
});

describe("custom amounts and callbacks", () => {
  it("parses English, Persian, and Arabic digits with separators", () => {
    expect(parseCustomDonationAmount("75")).toBe(75);
    expect(parseCustomDonationAmount("۷۵")).toBe(75);
    expect(parseCustomDonationAmount("١٠٠")).toBe(100);
    expect(parseCustomDonationAmount("1,000 Stars")).toBe(1000);
    expect(parseCustomDonationAmount("⭐ ۲۵ استارز")).toBe(25);
    expect(parseCustomDonationAmount("0")).toBeNull();
    expect(parseCustomDonationAmount("10001")).toBeNull();
    expect(parseCustomDonationAmount("12.5")).toBeNull();
    expect(parseCustomDonationAmount("-50")).toBeNull();
    expect(parseCustomDonationAmount("BTC")).toBeNull();
  });

  it("round-trips bounded donation callbacks and rejects malformed values", () => {
    const callbacks = [
      { action: "menu" },
      { action: "custom" },
      { action: "terms" },
      { action: "paysupport" },
      { action: "amount", amount: 100 },
      { action: "refund", paymentId: PAYMENT_ID },
    ] as const;
    for (const callback of callbacks) {
      const data = buildDonationCallback(callback);
      expect(data.length).toBeLessThanOrEqual(64);
      expect(parseDonationCallback(data)).toEqual(callback);
    }
    expect(parseDonationCallback("dn:amount:0")).toBeNull();
    expect(parseDonationCallback("dn:refund:not-a-uuid")).toBeNull();
    expect(parseDonationCallback("pv:menu")).toBeNull();
  });
});

describe("Telegram Stars invoice", () => {
  it("builds a private single-use XTR invoice without provider_token", () => {
    const invoice = buildDonationInvoice({
      chatId: 123456,
      paymentId: PAYMENT_ID,
      amount: 100,
      lang: "fa",
    });
    expect(invoice.currency).toBe("XTR");
    expect(invoice.prices).toEqual([{ label: "حمایت داوطلبانه", amount: 100 }]);
    expect(invoice.payload).toBe(buildDonationPayload(PAYMENT_ID));
    expect(parseDonationPayload(invoice.payload)).toBe(PAYMENT_ID);
    expect(invoice.start_parameter).toBe("donate_123e4567e89b42d3a456426614174000");
    expect(invoice).not.toHaveProperty("provider_token");
    expect(invoice.title.length).toBeLessThanOrEqual(32);
    expect(invoice.description.length).toBeLessThanOrEqual(255);
    expect(new TextEncoder().encode(invoice.payload).length).toBeLessThanOrEqual(128);
  });

  it("rejects group chats and invalid amounts", () => {
    expect(() => buildDonationInvoice({
      chatId: -100123, paymentId: PAYMENT_ID, amount: 100, lang: "en",
    })).toThrow(/private-chat/);
    expect(() => buildDonationInvoice({
      chatId: 123, paymentId: PAYMENT_ID, amount: 0, lang: "en",
    })).toThrow(/amount/);
  });

  it("validates user, amount, currency, and one-time status", () => {
    const intent = {
      telegram_user_id: 123,
      amount_stars: 100,
      currency: "XTR",
      status: "invoice_sent",
    };
    expect(validateDonationPaymentEvent({
      intent, telegramUserId: 123, amount: 100, currency: "XTR",
    })).toEqual({ ok: true });
    expect(validateDonationPaymentEvent({
      intent, telegramUserId: 999, amount: 100, currency: "XTR",
    }).reason).toBe("user_mismatch");
    expect(validateDonationPaymentEvent({
      intent, telegramUserId: 123, amount: 50, currency: "XTR",
    }).reason).toBe("amount_mismatch");
    expect(validateDonationPaymentEvent({
      intent, telegramUserId: 123, amount: 100, currency: "USD",
    }).reason).toBe("currency_mismatch");
    expect(validateDonationPaymentEvent({
      intent: { ...intent, status: "paid" },
      telegramUserId: 123, amount: 100, currency: "XTR",
    }).reason).toBe("already_paid");
  });
});

describe("fa/en support presentation and policy", () => {
  const config = normalizeDonationConfig([
    { key: "donation_stars_enabled", value: true },
    { key: "donation_external_url", value: "https://support.example.com/gmib" },
  ]);

  it("shows suggested/custom/external/terms/paysupport without perks", () => {
    const fa = donationSupportText(config, "fa");
    expect(fa).toContain("حمایت از GMIB");
    expect(fa).toContain("همه قابلیت‌ها برای همه رایگان‌اند");
    expect(fa).toContain("هیچ قابلیت، اولویت یا نشان ویژه‌ای را فعال نمی‌کند");
    expect(fa).toContain("دکمه حمایت فقط تو را به همین صفحه خصوصی می‌آورد");
    const keyboard = donationSupportKeyboard(config, "fa").flat();
    const labels = keyboard.map((button) => button.text).join(" ");
    expect(labels).toContain("۲۵ استارز");
    expect(labels).toContain("مبلغ دلخواه");
    expect(labels).toContain("لینک خارجی");
    expect(labels).toContain("پشتیبانی پرداخت");
    expect(keyboard.some((button) => button.url === "https://support.example.com/gmib"))
      .toBe(true);
  });

  it("hides external button when unset and explains disabled support", () => {
    const disabled = normalizeDonationConfig([]);
    const keyboard = donationSupportKeyboard(disabled, "en").flat();
    expect(keyboard.some((button) => button.url)).toBe(false);
    expect(keyboard.map((button) => button.text).join(" ")).not.toContain("Custom amount");
    expect(donationSupportText(disabled, "en")).toContain("completely free");
  });

  it("escapes admin support text", () => {
    const unsafe = normalizeDonationConfig([
      { key: "donation_text_en", value: "<b>not bold</b><script>x</script>" },
    ]);
    const text = donationSupportText(unsafe, "en");
    expect(text).toContain("&lt;b&gt;not bold&lt;/b&gt;");
    expect(text).not.toContain("<script>");
  });

  it("terms and thanks state no perks and refund route", () => {
    expect(donationTermsText("fa")).toContain("/paysupport");
    expect(donationTermsText("en")).toContain("no feature, priority, badge");
    expect(donationThanksText(100, "fa")).toContain("هیچ مزیت اضافه‌ای");
    expect(donationThanksText(100, "en")).toContain("no extra advantage");
  });

  it("paysupport lists own payments and only eligible refund buttons", () => {
    const now = new Date("2026-12-24T12:00:00Z");
    const payments = [
      {
        id: PAYMENT_ID, amount_stars: 100, status: "paid",
        paid_at: "2026-12-20T12:00:00Z", created_at: "2026-12-20T12:00:00Z",
      },
      {
        id: "223e4567-e89b-42d3-a456-426614174000", amount_stars: 50,
        status: "paid", paid_at: "2026-10-01T12:00:00Z",
        created_at: "2026-10-01T12:00:00Z",
      },
    ];
    expect(donationRefundEligible(payments[0], now)).toBe(true);
    expect(donationRefundEligible(payments[1], now)).toBe(false);
    const text = donationPaySupportText({
      lang: "en", timezone: "UTC", payments,
    });
    expect(text).toContain("100 Stars");
    expect(text).not.toContain("telegram_payment_charge_id");
    const keyboard = donationPaySupportKeyboard("en", payments, now).flat();
    expect(keyboard.filter((button) => button.callback_data?.startsWith("dn:refund:")))
      .toHaveLength(1);
  });
});

describe("private menu and commands", () => {
  it("keeps support under My settings, not the main menu", () => {
    const links = buildBotLinks("gmib_bot", "fa");
    const main = privateMenuKeyboard("fa", links, "https://example.com", {
      supportAvailable: true,
    }).flat();
    expect(main.some((button) => button.callback_data === "dn:menu")).toBe(false);

    const withSupport = privateSettingsKeyboard("fa", "https://example.com", {
      supportAvailable: true,
    }).flat();
    expect(withSupport.some((button) => button.callback_data === "dn:menu")).toBe(true);
    expect(withSupport.map((button) => button.text).join(" ")).toContain("حمایت از GMIB");

    const withoutSupport = privateSettingsKeyboard("fa", "https://example.com", {
      supportAvailable: false,
    }).flat();
    expect(withoutSupport.some((button) => button.callback_data === "dn:menu")).toBe(false);
  });

  it("parses support, paysupport, terms, and cancel commands", () => {
    expect(parsePrivateCommand("/support")).toEqual({ kind: "support" });
    expect(parsePrivateCommand("/donate")).toEqual({ kind: "support" });
    expect(parsePrivateCommand("/paysupport")).toEqual({ kind: "paysupport" });
    expect(parsePrivateCommand("/terms")).toEqual({ kind: "terms" });
    expect(parsePrivateCommand("/cancel")).toEqual({ kind: "cancel" });
    expect(privateHelpText("fa", "support")).toContain("پشتیبانی پرداخت");
    expect(privateHelpText("fa", "support")).toContain("/support");
    expect(privateHelpText("en", "support")).toContain("terms and refunds");
    expect(privateHelpText("en", "support")).toContain("/support");
  });
});

describe("admin stats and refund reconciliation", () => {
  it("summarizes paid, refunded, net, queue, and open invoices", () => {
    expect(summarizeDonationPayments([
      { amount_stars: 100, status: "paid" },
      { amount_stars: 50, status: "refund_requested" },
      { amount_stars: 25, status: "refunded" },
      { amount_stars: 250, status: "invoice_sent" },
      { amount_stars: 10, status: "expired" },
    ])).toEqual({
      paidCount: 3,
      paidStars: 175,
      refundedCount: 1,
      refundedStars: 25,
      netStars: 150,
      refundRequestedCount: 1,
      pendingInvoiceCount: 1,
    });
  });

  it("recognizes Telegram already-refunded responses", () => {
    expect(isAlreadyRefundedTelegramError("Bad Request: CHARGE_ALREADY_REFUNDED")).toBe(true);
    expect(isAlreadyRefundedTelegramError("payment already refunded")).toBe(true);
    expect(isAlreadyRefundedTelegramError("user not found")).toBe(false);
  });
});
