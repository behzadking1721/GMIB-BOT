"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  supabase, isDemoMode, isReadOnlyPreview, useAuth,
} from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import {
  DEFAULT_DONATION_TEXT_EN,
  DEFAULT_DONATION_TEXT_FA,
  DONATION_DEFAULT_SUGGESTED_STARS,
  normalizeSuggestedDonationAmounts,
  safeDonationExternalUrl,
  summarizeDonationPayments,
} from "@/supabase/functions/_shared/donations";

interface DonationPaymentRow {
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

const STATUS_LABELS: Record<string, string> = {
  created: "Invoice created",
  invoice_sent: "Invoice sent",
  pre_checkout_approved: "Checkout approved",
  paid: "Paid",
  refund_requested: "Refund requested",
  refund_processing: "Refund processing",
  refunded: "Refunded",
  failed: "Failed",
  expired: "Expired",
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function truncateMiddle(value: string | null): string {
  if (!value) return "—";
  return value.length <= 18 ? value : `${value.slice(0, 8)}…${value.slice(-6)}`;
}

export default function DonationsPage() {
  const { toast } = useToast();
  const { session, role, loading: authLoading } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fa, setFa] = useState(DEFAULT_DONATION_TEXT_FA);
  const [en, setEn] = useState(DEFAULT_DONATION_TEXT_EN);
  const [starsEnabled, setStarsEnabled] = useState(false);
  const [suggestedInput, setSuggestedInput] = useState(
    DONATION_DEFAULT_SUGGESTED_STARS.join(", "),
  );
  const [externalUrl, setExternalUrl] = useState("");
  const [payments, setPayments] = useState<DonationPaymentRow[]>([]);
  const [paymentsTruncated, setPaymentsTruncated] = useState(false);

  const isMainAdmin = role === "main_admin";
  const stats = useMemo(() => summarizeDonationPayments(payments), [payments]);
  const refundQueue = useMemo(
    () => payments.filter((payment) =>
      ["refund_requested", "refund_processing"].includes(payment.status)),
    [payments],
  );

  const load = useCallback(async () => {
    if (!isMainAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    const [settingsResult, paymentsResult] = await Promise.all([
      supabase.from("app_settings").select("key, value")
        .in("key", [
          "donation_text_fa",
          "donation_text_en",
          "donation_stars_enabled",
          "donation_suggested_amounts",
          "donation_external_url",
        ]),
      supabase.from("donation_payments")
        .select(
          "id,telegram_user_id,amount_stars,currency,language,status," +
          "telegram_payment_charge_id,paid_at,refund_requested_at,refunded_at," +
          "last_error,created_at",
        )
        .order("created_at", { ascending: false })
        .limit(1000),
    ]);

    if (settingsResult.error) {
      setLoadError(settingsResult.error.message);
    } else {
      for (const row of settingsResult.data ?? []) {
        if (row.key === "donation_text_fa") setFa(String(row.value ?? ""));
        if (row.key === "donation_text_en") setEn(String(row.value ?? ""));
        if (row.key === "donation_stars_enabled") setStarsEnabled(Boolean(row.value));
        if (row.key === "donation_suggested_amounts") {
          const amounts = normalizeSuggestedDonationAmounts(row.value);
          if (amounts) setSuggestedInput(amounts.join(", "));
        }
        if (row.key === "donation_external_url") {
          setExternalUrl(typeof row.value === "string" ? row.value : "");
        }
      }
    }

    if (paymentsResult.error) {
      setPayments([]);
      setLoadError((current) => current ??
        `Payment ledger unavailable: ${paymentsResult.error.message}`);
    } else {
      const rows = (paymentsResult.data ?? []) as unknown as DonationPaymentRow[];
      setPayments(rows);
      setPaymentsTruncated(rows.length >= 1000);
    }
    setLoading(false);
  }, [isMainAdmin]);

  useEffect(() => {
    if (!authLoading) void load();
  }, [authLoading, load]);

  const save = async () => {
    if (isReadOnlyPreview || !isMainAdmin || saving) return;
    const suggestedAmounts = normalizeSuggestedDonationAmounts(suggestedInput);
    if (!suggestedAmounts) {
      toast({
        title: "Invalid suggested amounts",
        description: "Use 1–6 whole-number amounts from 1 to 10,000 Stars, separated by commas.",
        variant: "destructive",
      });
      return;
    }
    const trimmedExternalUrl = externalUrl.trim();
    const safeExternalUrl = trimmedExternalUrl
      ? safeDonationExternalUrl(trimmedExternalUrl)
      : "";
    if (trimmedExternalUrl && !safeExternalUrl) {
      toast({
        title: "Invalid external donation link",
        description: "Use a public HTTPS URL without credentials or a custom port. Leave it blank to hide the link.",
        variant: "destructive",
      });
      return;
    }
    if (!fa.trim() || !en.trim()) {
      toast({
        title: "Donation text is required",
        description: "Add both Persian and English support text.",
        variant: "destructive",
      });
      return;
    }

    setSaving(true);
    try {
      const { error } = await supabase.from("app_settings").upsert([
        { key: "donation_text_fa", value: fa.trim().slice(0, 700) },
        { key: "donation_text_en", value: en.trim().slice(0, 700) },
        { key: "donation_stars_enabled", value: starsEnabled },
        { key: "donation_suggested_amounts", value: suggestedAmounts },
        { key: "donation_external_url", value: safeExternalUrl ?? "" },
      ], { onConflict: "key" });
      if (error) throw new Error(error.message);
      setSuggestedInput(suggestedAmounts.join(", "));
      setExternalUrl(safeExternalUrl ?? "");
      toast({
        title: "Donation settings saved",
        description: starsEnabled
          ? "Telegram Stars support is enabled in private chat only."
          : "Telegram Stars support is disabled.",
      });
    } catch (error) {
      toast({
        title: "Could not save donation settings",
        description: error instanceof Error ? error.message : "Unknown save error",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const refund = async (payment: DonationPaymentRow) => {
    if (isReadOnlyPreview || isDemoMode || refundingId) return;
    if (!session?.access_token) {
      toast({ title: "Sign in again to refund", variant: "destructive" });
      return;
    }
    const confirmed = window.confirm(
      `Refund ${payment.amount_stars} Stars to Telegram user ${payment.telegram_user_id}? ` +
      "This calls Telegram's official refundStarPayment method.",
    );
    if (!confirmed) return;

    setRefundingId(payment.id);
    try {
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/worker-tick`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            donation_refund: { payment_id: payment.id },
          }),
        },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) {
        throw new Error(payload.message ?? payload.error ?? `Refund failed (${response.status})`);
      }
      toast({
        title: payload.already_refunded ? "Already refunded" : "Stars refund completed",
        description: "The ledger has been updated and the user was notified in private chat.",
      });
      await load();
    } catch (error) {
      toast({
        title: "Refund failed",
        description: error instanceof Error ? error.message : "Unknown refund error",
        variant: "destructive",
      });
      await load();
    } finally {
      setRefundingId(null);
    }
  };

  if (authLoading || loading) {
    return <p className="text-sm text-purple-300">Loading donations…</p>;
  }

  if (!isMainAdmin) {
    return (
      <Card className="bg-[#1a1033] border-purple-900/50">
        <CardHeader><CardTitle>Donations</CardTitle></CardHeader>
        <CardContent className="text-sm text-purple-300">
          Donation settings, payment statistics, and refunds are available only
          to the GMIB main admin. Group admins cannot read other users&apos;
          payment records.
        </CardContent>
      </Card>
    );
  }

  const disabled = isReadOnlyPreview || saving;

  return (
    <div>
      <h1 className="text-2xl font-bold mb-1">⭐ Donations</h1>
      <p className="text-sm text-purple-300 mb-6 max-w-3xl">
        Voluntary support only. Every GMIB feature stays free, donations unlock
        no perks, and prompts appear only in private chat — never under reports
        or breaking-news alerts.
      </p>

      {loadError && (
        <div role="alert" className="mb-4 rounded-lg border border-amber-500/40 bg-amber-950/50 p-3 text-sm text-amber-100">
          {loadError}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5 mb-6">
        {[
          ["Net Stars", stats.netStars, "Paid minus refunded"],
          ["Paid", `${stats.paidStars} ⭐`, `${stats.paidCount} payment(s)`],
          ["Refunded", `${stats.refundedStars} ⭐`, `${stats.refundedCount} refund(s)`],
          ["Refund queue", stats.refundRequestedCount, "Waiting for review"],
          ["Open invoices", stats.pendingInvoiceCount, "Created or checkout approved"],
        ].map(([label, value, hint]) => (
          <Card key={label} className="bg-[#17102e] border-amber-500/25">
            <CardContent className="pt-5">
              <div className="text-xs uppercase tracking-wide text-amber-200/80">{label}</div>
              <div className="mt-1 text-2xl font-bold text-white">{value}</div>
              <div className="mt-1 text-xs text-purple-300">{hint}</div>
            </CardContent>
          </Card>
        ))}
      </div>
      {paymentsTruncated && (
        <p className="mb-4 text-xs text-amber-200">
          Statistics currently summarize the latest 1,000 ledger rows.
        </p>
      )}

      <Card className="bg-[#1a1033] border-purple-900/50 mb-6">
        <CardHeader>
          <CardTitle className="text-base">Support settings</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <label className="flex items-start gap-3 rounded-lg border border-purple-800/70 bg-[#241546] p-4">
            <input
              type="checkbox"
              checked={starsEnabled}
              disabled={disabled}
              onChange={(event) => setStarsEnabled(event.target.checked)}
              className="mt-1 h-4 w-4 accent-amber-500"
            />
            <span>
              <span className="block font-semibold text-white">
                Enable Telegram Stars in private chat
              </span>
              <span className="mt-1 block text-sm text-purple-300">
                Enable only after the slice-8 migration and webhook are live.
                No BotFather payment-provider token is needed for Stars.
              </span>
            </span>
          </label>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="donation-suggested">Suggested amounts (Stars)</Label>
              <Input
                id="donation-suggested"
                value={suggestedInput}
                disabled={disabled}
                onChange={(event) => setSuggestedInput(event.target.value)}
                placeholder="25, 50, 100, 250"
                className="bg-[#241546] border-purple-800"
              />
              <p className="text-xs text-purple-400">
                1–6 whole numbers, each 1–10,000. Users can also enter a custom amount.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="donation-external">External donation link (optional)</Label>
              <Input
                id="donation-external"
                value={externalUrl}
                disabled={disabled}
                onChange={(event) => setExternalUrl(event.target.value)}
                placeholder="https://example.com/support-gmib"
                inputMode="url"
                className="bg-[#241546] border-purple-800"
              />
              <p className="text-xs text-purple-400">
                Public HTTPS only. Blank hides the button and overrides
                GMIB_DONATION_EXTERNAL_URL. If this dashboard value has never
                been saved, the env fallback may apply.
              </p>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="donation-fa">Persian support text</Label>
              <Textarea
                id="donation-fa"
                value={fa}
                disabled={disabled}
                onChange={(event) => setFa(event.target.value)}
                dir="rtl"
                lang="fa"
                rows={4}
                maxLength={700}
                className="bg-[#241546] border-purple-800"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="donation-en">English support text</Label>
              <Textarea
                id="donation-en"
                value={en}
                disabled={disabled}
                onChange={(event) => setEn(event.target.value)}
                rows={4}
                maxLength={700}
                className="bg-[#241546] border-purple-800"
              />
            </div>
          </div>

          <div className="rounded-lg border border-amber-500/25 bg-[#241a08] p-4 text-sm text-amber-100">
            <div dir="rtl" lang="fa" className="mb-2">⭐ حمایت از GMIB — {fa}</div>
            <div>⭐ Support GMIB — {en}</div>
          </div>

          <Button
            className="bg-amber-500 text-black hover:bg-amber-400"
            onClick={save}
            disabled={disabled}
          >
            {saving ? "Saving…" : "Save donation settings"}
          </Button>
          {isDemoMode && (
            <p className="text-xs text-amber-200">
              Demo mode: settings stay in this browser; refunds are disabled.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="bg-[#1a1033] border-purple-900/50">
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <CardTitle className="text-base">
            Payment ledger {refundQueue.length > 0 && `· ${refundQueue.length} in refund queue`}
          </CardTitle>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            Refresh
          </Button>
        </CardHeader>
        <CardContent>
          {payments.length === 0 ? (
            <p className="text-sm text-purple-300">
              No donation invoices or payments recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-purple-400">
                  <tr>
                    <th className="py-2 pr-3">Date</th>
                    <th className="py-2 pr-3">Telegram user</th>
                    <th className="py-2 pr-3">Amount</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Charge ID</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.slice(0, 50).map((payment) => {
                    const canRefund = ["paid", "refund_requested"].includes(payment.status);
                    return (
                      <tr key={payment.id} className="border-t border-purple-900/50 align-top">
                        <td className="py-3 pr-3 text-purple-200">
                          {formatDate(payment.paid_at ?? payment.created_at)}
                          <div className="text-xs text-purple-500">{payment.id.slice(0, 8)}</div>
                        </td>
                        <td className="py-3 pr-3 text-purple-200">{payment.telegram_user_id}</td>
                        <td className="py-3 pr-3 font-semibold text-amber-100">
                          ⭐ {payment.amount_stars} {payment.currency}
                        </td>
                        <td className="py-3 pr-3 text-purple-200">
                          {STATUS_LABELS[payment.status] ?? payment.status}
                          {payment.refund_requested_at && (
                            <div className="text-xs text-purple-500">
                              Requested {formatDate(payment.refund_requested_at)}
                            </div>
                          )}
                          {payment.last_error && (
                            <div className="max-w-xs text-xs text-red-300">{payment.last_error}</div>
                          )}
                        </td>
                        <td className="py-3 pr-3 font-mono text-xs text-purple-300">
                          {truncateMiddle(payment.telegram_payment_charge_id)}
                        </td>
                        <td className="py-3">
                          {canRefund ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="border-amber-500/50 text-amber-100 hover:bg-amber-950"
                              disabled={isReadOnlyPreview || isDemoMode || refundingId !== null}
                              onClick={() => void refund(payment)}
                            >
                              {refundingId === payment.id ? "Refunding…" : "Refund Stars"}
                            </Button>
                          ) : (
                            <span className="text-xs text-purple-500">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-4 text-xs text-purple-400">
            Refunds are claimed atomically in the ledger before Telegram is
            called, so double-clicking cannot refund twice. External-link
            donations are not in this ledger and follow that provider&apos;s
            refund policy.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
