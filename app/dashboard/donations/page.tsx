"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, ChevronDown, ExternalLink, Heart, LockKeyhole,
  RefreshCw, RotateCcw, Search, Star,
} from "lucide-react";
import {
  supabase, isDemoMode, isReadOnlyPreview, useAuth,
} from "@/lib/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { DashboardLoading } from "@/components/dashboard-loading";
import { readDashboardCache, writeDashboardCache } from "@/lib/dashboard-cache";
import {
  DEFAULT_DONATION_TEXT_EN,
  DEFAULT_DONATION_TEXT_FA,
  DONATION_DEFAULT_SUGGESTED_STARS,
  normalizeSuggestedDonationAmounts,
  safeDonationExternalUrl,
} from "@/supabase/functions/_shared/donations";
import {
  DONATION_STATUS_GROUP_LABELS_FA,
  canRefundDonation,
  donationStatusGroup,
  donationStatusLabelFa,
  filterDashboardDonations,
  maskDonationChargeId,
  maskTelegramUserId,
  normalizeSuggestedAmountsInput,
  sanitizeDonationError,
  summarizeDashboardDonations,
  type DashboardDonationPayment,
  type DonationSort,
  type DonationStatusGroup,
} from "@/lib/dashboard-donations";

const OPEN_SECTIONS_KEY = "gmib-donations-open-sections-v1";
const PAGE_SIZE = 50;

interface SettingsSnapshot {
  fa: string;
  en: string;
  starsEnabled: boolean;
  suggestedInput: string;
  externalUrl: string;
  starsPresent: boolean;
  externalPresent: boolean;
}

const DEFAULT_SNAPSHOT: SettingsSnapshot = {
  fa: DEFAULT_DONATION_TEXT_FA,
  en: DEFAULT_DONATION_TEXT_EN,
  starsEnabled: false,
  suggestedInput: DONATION_DEFAULT_SUGGESTED_STARS.join(", "),
  externalUrl: "",
  starsPresent: false,
  externalPresent: false,
};

function faNumber(value: number): string {
  return new Intl.NumberFormat("fa-IR").format(value);
}

function formatTehranDate(value: string | null): string {
  if (!value) return "ثبت نشده";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "نامشخص";
  return new Intl.DateTimeFormat("fa-IR", {
    timeZone: "Asia/Tehran",
    day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(date);
}

function readStoredSections(): string[] | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(OPEN_SECTIONS_KEY) ?? "null");
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string") : null;
  } catch { return null; }
}

const STATUS_STYLES: Record<string, string> = {
  paid: "border-emerald-600/40 bg-emerald-500/15 text-emerald-200",
  refund: "border-amber-600/40 bg-amber-500/15 text-amber-200",
  open: "border-sky-600/40 bg-sky-500/15 text-sky-200",
  failed: "border-red-600/40 bg-red-500/15 text-red-200",
};

export default function DonationsPage() {
  const { toast } = useToast();
  const { session, role, loading: authLoading } = useAuth();
  const cachedSnapshot = readDashboardCache<SettingsSnapshot>("donations-settings");
  const cachedPayments = readDashboardCache<DashboardDonationPayment[]>("donations-payments");
  const cached = cachedSnapshot && cachedPayments ? { snapshot: cachedSnapshot, payments: cachedPayments } : null;
  const [loading, setLoading] = useState(!cached);
  const [saving, setSaving] = useState(false);
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<SettingsSnapshot>(cached?.snapshot ?? DEFAULT_SNAPSHOT);
  const [fa, setFa] = useState(cached?.snapshot.fa ?? DEFAULT_SNAPSHOT.fa);
  const [en, setEn] = useState(cached?.snapshot.en ?? DEFAULT_SNAPSHOT.en);
  const [starsEnabled, setStarsEnabled] = useState(cached?.snapshot.starsEnabled ?? false);
  const [starsTouched, setStarsTouched] = useState(false);
  const [suggestedInput, setSuggestedInput] = useState(cached?.snapshot.suggestedInput ?? DEFAULT_SNAPSHOT.suggestedInput);
  const [externalUrl, setExternalUrl] = useState(cached?.snapshot.externalUrl ?? "");
  const [externalTouched, setExternalTouched] = useState(false);
  const [payments, setPayments] = useState<DashboardDonationPayment[]>(cached?.payments ?? []);
  const [paymentsTruncated, setPaymentsTruncated] = useState(false);
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState<DonationStatusGroup>("all");
  const [languageFilter, setLanguageFilter] = useState("all");
  const [sort, setSort] = useState<DonationSort>("refund_first");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [openSections, setOpenSections] = useState<string[] | null>(null);
  const [openPaymentIds, setOpenPaymentIds] = useState<string[]>([]);

  const isMainAdmin = role === "main_admin";
  const preloadStartedFor = useRef<string | null>(null);
  const stats = useMemo(() => summarizeDashboardDonations(payments), [payments]);
  const visiblePayments = useMemo(() => filterDashboardDonations(payments, {
    query, group: groupFilter, language: languageFilter, sort,
  }), [payments, query, groupFilter, languageFilter, sort]);
  const hasActiveFilter = Boolean(query.trim()) || groupFilter !== "all" ||
    languageFilter !== "all";

  const suggestedAmounts = useMemo(
    () => normalizeSuggestedDonationAmounts(normalizeSuggestedAmountsInput(suggestedInput)),
    [suggestedInput],
  );
  const trimmedExternalUrl = externalUrl.trim();
  const safeExternalUrl = trimmedExternalUrl
    ? safeDonationExternalUrl(trimmedExternalUrl) : "";
  const externalInvalid = Boolean(trimmedExternalUrl && !safeExternalUrl);

  const load = useCallback(async (preload = false) => {
    if (!isMainAdmin && !preload) {
      setLoading(false);
      return;
    }
    if (!readDashboardCache("donations-settings")) setLoading(true);
    setSettingsError(null);
    setPaymentsError(null);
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
        .limit(300),
    ]);

    if (settingsResult.error) {
      setSettingsError("تنظیمات حمایت بارگذاری نشد؛ برای جلوگیری از بازنویسی تنظیمات فعلی، ذخیره موقتاً بسته است.");
    } else {
      const next: SettingsSnapshot = { ...DEFAULT_SNAPSHOT };
      for (const row of settingsResult.data ?? []) {
        if (row.key === "donation_text_fa" && typeof row.value === "string" && row.value.trim()) {
          next.fa = row.value;
        }
        if (row.key === "donation_text_en" && typeof row.value === "string" && row.value.trim()) {
          next.en = row.value;
        }
        if (row.key === "donation_stars_enabled") {
          next.starsPresent = true;
          next.starsEnabled = Boolean(row.value);
        }
        if (row.key === "donation_suggested_amounts") {
          const amounts = normalizeSuggestedDonationAmounts(row.value);
          if (amounts) next.suggestedInput = amounts.join(", ");
        }
        if (row.key === "donation_external_url") {
          next.externalPresent = true;
          next.externalUrl = typeof row.value === "string" ? row.value : "";
        }
      }
      setSnapshot(next);
      if (isMainAdmin) writeDashboardCache("donations-settings", next);
      setFa(next.fa);
      setEn(next.en);
      setStarsEnabled(next.starsEnabled);
      setStarsTouched(false);
      setSuggestedInput(next.suggestedInput);
      setExternalUrl(next.externalUrl);
      setExternalTouched(false);
    }

    if (paymentsResult.error) {
      setPayments([]);
      setPaymentsTruncated(false);
      setPaymentsError("دفتر پرداخت بارگذاری نشد؛ آمار صفر نمایش داده نمی‌شود تا گمراه‌کننده نباشد.");
    } else {
      const rows = (paymentsResult.data ?? []) as unknown as DashboardDonationPayment[];
      setPayments(rows);
      if (isMainAdmin) writeDashboardCache("donations-payments", rows);
      setPaymentsTruncated(rows.length >= 300);
    }
    setLoading(false);
  }, [isMainAdmin]);

  useEffect(() => {
    // Start the data queries while the role query is still running. RLS
    // protects the data and nothing renders until main_admin is verified.
    const userId = session?.user?.id;
    if (!authLoading && userId && role === null && preloadStartedFor.current !== userId) {
      preloadStartedFor.current = userId;
      void load(true);
    } else if (!authLoading && role !== null && preloadStartedFor.current !== userId) {
      void load();
    }
  }, [authLoading, role, load, session]);

  useEffect(() => {
    if (openSections === null) {
      setOpenSections(readStoredSections() ?? ["stars", "ledger"]);
    }
  }, [openSections]);

  useEffect(() => {
    if (openSections !== null) {
      try { window.localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify(openSections)); }
      catch { /* optional */ }
    }
  }, [openSections]);

  useEffect(() => { setVisibleCount(PAGE_SIZE); }, [query, groupFilter, languageFilter, sort]);

  const toggleSection = (id: string) => {
    setOpenSections((current) => {
      const values = current ?? [];
      return values.includes(id) ? values.filter((item) => item !== id) : [...values, id];
    });
  };
  const isSectionOpen = (id: string) => (openSections ?? []).includes(id);

  const save = async () => {
    if (isReadOnlyPreview || !isMainAdmin || saving || settingsError) return;
    if (!suggestedAmounts) {
      toast({
        title: "مبلغ‌های پیشنهادی درست نیست",
        description: "۱ تا ۶ عدد صحیح بین ۱ تا ۱۰٬۰۰۰ استارز، جدا با ویرگول وارد کنید.",
        variant: "destructive",
      });
      return;
    }
    if (externalInvalid) {
      toast({
        title: "لینک حمایت بیرونی درست نیست",
        description: "فقط نشانی عمومی HTTPS بدون نام کاربری، رمز و پورت اختصاصی پذیرفته می‌شود؛ خالی یعنی دکمه پنهان است.",
        variant: "destructive",
      });
      return;
    }
    if (!fa.trim() || !en.trim()) {
      toast({
        title: "متن حمایت لازم است",
        description: "متن فارسی و انگلیسی هر دو باید پر باشند.",
        variant: "destructive",
      });
      return;
    }

    // Only changed keys are written. In particular, an absent Stars/external
    // dashboard value lets the server env fallback apply; saving an unrelated
    // text change must not silently disable Stars or hide an env link.
    const rows: Array<{ key: string; value: unknown }> = [];
    if (fa.trim() !== snapshot.fa.trim()) {
      rows.push({ key: "donation_text_fa", value: fa.trim().slice(0, 700) });
    }
    if (en.trim() !== snapshot.en.trim()) {
      rows.push({ key: "donation_text_en", value: en.trim().slice(0, 700) });
    }
    if (starsTouched || starsEnabled !== snapshot.starsEnabled) {
      rows.push({ key: "donation_stars_enabled", value: starsEnabled });
    }
    if (suggestedAmounts.join(",") !==
        (normalizeSuggestedDonationAmounts(snapshot.suggestedInput) ?? []).join(",")) {
      rows.push({ key: "donation_suggested_amounts", value: suggestedAmounts });
    }
    if (externalTouched || (safeExternalUrl ?? "") !== snapshot.externalUrl) {
      rows.push({ key: "donation_external_url", value: safeExternalUrl ?? "" });
    }
    if (rows.length === 0) {
      toast({ title: "تغییری برای ذخیره نیست" });
      return;
    }

    setSaving(true);
    try {
      const { error } = await supabase.from("app_settings")
        .upsert(rows, { onConflict: "key" });
      if (error) throw new Error(error.message);
      const next: SettingsSnapshot = {
        fa: fa.trim().slice(0, 700),
        en: en.trim().slice(0, 700),
        starsEnabled,
        suggestedInput: suggestedAmounts.join(", "),
        externalUrl: safeExternalUrl ?? "",
        starsPresent: snapshot.starsPresent || starsTouched,
        externalPresent: snapshot.externalPresent || externalTouched,
      };
      setSnapshot(next);
      if (isMainAdmin) writeDashboardCache("donations-settings", next);
      setFa(next.fa);
      setEn(next.en);
      setSuggestedInput(next.suggestedInput);
      setExternalUrl(next.externalUrl);
      setStarsTouched(false);
      setExternalTouched(false);
      toast({
        title: "تنظیمات حمایت ذخیره شد",
        description: starsEnabled
          ? "حمایت با استارز در چت خصوصی فعال است؛ دکمه حمایت کانال کاربر را به چت خصوصی می‌برد."
          : "حمایت با استارز خاموش است.",
      });
    } catch {
      toast({
        title: "ذخیره تنظیمات حمایت انجام نشد",
        description: "اتصال را بررسی کنید و دوباره تلاش کنید؛ تنظیمات قبلی دست‌نخورده ماند.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const refund = async (payment: DashboardDonationPayment) => {
    if (isReadOnlyPreview || isDemoMode || refundingId) return;
    if (!session?.access_token) {
      toast({ title: "برای بازپرداخت دوباره وارد شوید", variant: "destructive" });
      return;
    }
    const confirmed = window.confirm(
      `${faNumber(payment.amount_stars)} استارز به کاربر تلگرام ${maskTelegramUserId(payment.telegram_user_id)} برگردد؟ ` +
      "این کار روش رسمی بازپرداخت استارز تلگرام را صدا می‌زند و برگشت‌پذیر نیست.",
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
          body: JSON.stringify({ donation_refund: { payment_id: payment.id } }),
        },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) {
        throw new Error("refund failed");
      }
      toast({
        title: payload.already_refunded ? "قبلاً بازپرداخت شده بود" : "بازپرداخت استارز انجام شد",
        description: "دفتر پرداخت به‌روز شد و کاربر در چت خصوصی خبر گرفت.",
      });
      await load();
    } catch {
      toast({
        title: "بازپرداخت انجام نشد",
        description: "وضعیت تازه دفتر پرداخت دوباره خوانده شد؛ پیش از تلاش بعدی آن را بررسی کنید.",
        variant: "destructive",
      });
      await load();
    } finally {
      setRefundingId(null);
    }
  };

  if (authLoading || role === null || loading) {
    return <DashboardLoading title="حمایت‌ها" />;
  }

  if (!isMainAdmin) {
    return (
      <div dir="rtl" lang="fa">
        <Card className="border-purple-900/50 bg-[#1a1033]">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <LockKeyhole className="h-5 w-5 text-purple-300" aria-hidden="true" />
              حمایت‌ها
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm leading-7 text-purple-300">
            تنظیمات حمایت، آمار پرداخت و بازپرداخت فقط برای مدیر اصلی GMIB است.
            مدیر گروه به رکورد پرداخت کاربران دیگر دسترسی ندارد و در این صفحه
            هیچ داده پرداختی درخواست یا نمایش داده نمی‌شود.
          </CardContent>
        </Card>
      </div>
    );
  }

  const disabled = isReadOnlyPreview || saving || Boolean(settingsError);
  const clearFilters = () => {
    setQuery(""); setGroupFilter("all"); setLanguageFilter("all");
  };

  const sectionHeader = (id: string, title: string, hint: string) => (
    <button
      type="button"
      className="flex min-h-11 w-full items-center justify-between gap-3 text-right"
      aria-expanded={isSectionOpen(id)}
      aria-controls={`donations-${id}`}
      onClick={() => toggleSection(id)}
    >
      <span>
        <span className="block font-semibold text-white">{title}</span>
        <span className="mt-0.5 block text-xs leading-5 text-purple-400">{hint}</span>
      </span>
      <ChevronDown
        className={`h-5 w-5 shrink-0 text-purple-300 transition-transform ${isSectionOpen(id) ? "rotate-180" : ""}`}
        aria-hidden="true"
      />
    </button>
  );

  return (
    <div dir="rtl" lang="fa">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="mb-1 flex items-center gap-2 text-2xl font-bold">
            <Heart className="h-6 w-6 text-amber-300" aria-hidden="true" />
            حمایت‌ها
          </h1>
          <p className="max-w-3xl text-sm leading-7 text-purple-300">
            حمایت کاملاً داوطلبانه است و هیچ قابلیتی را باز نمی‌کند. دکمه حمایت
            کنار گزارش کانال فقط کاربر را به چت خصوصی می‌برد؛ پرداخت با استارز
            فقط در چت خصوصی انجام می‌شود، نه داخل گروه یا کانال.
          </p>
          <p className="mt-1 text-xs leading-6 text-purple-400">
            این صفحه و دفتر پرداخت فقط برای مدیر اصلی است؛ شناسه کاربر و کد
            پرداخت در نمایش پوشانده می‌شوند.
          </p>
        </div>
        <Button type="button" variant="outline"
          className="min-h-11 border-purple-700 text-purple-100 hover:bg-purple-800/40"
          onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`ml-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          تازه‌سازی
        </Button>
      </div>

      {(settingsError || paymentsError) && (
        <Card className="mb-5 border-red-700/50 bg-red-950/40" role="alert">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="space-y-1 text-sm text-red-100">
              {settingsError && <p>{settingsError}</p>}
              {paymentsError && <p>{paymentsError}</p>}
            </div>
            <Button type="button" className="min-h-11" onClick={() => void load()}>
              تلاش دوباره
            </Button>
          </CardContent>
        </Card>
      )}

      {!paymentsError && (
        <>
          <section aria-label="خلاصه حمایت‌ها" className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-5">
            {[
              ["استارز خالص", `${faNumber(stats.netStars)} ⭐`, "پرداخت‌شده منهای بازپرداخت‌شده"],
              ["مجموع پرداخت‌شده", `${faNumber(stats.grossPaidStars)} ⭐`, `${faNumber(stats.paidCount)} پرداخت`],
              ["بازپرداخت‌شده", `${faNumber(stats.refundedStars)} ⭐`, `${faNumber(stats.refundedCount)} بازپرداخت`],
              ["صف بازپرداخت", faNumber(stats.refundQueueCount), "در انتظار بررسی یا در حال انجام"],
              ["صورتحساب باز", faNumber(stats.openInvoiceCount), "ساخته‌شده یا در حال تأیید پرداخت"],
            ].map(([label, value, hint]) => (
              <Card key={label} className="border-amber-500/25 bg-[#17102e]">
                <CardContent className="p-4">
                  <div className="text-xs text-amber-200/80">{label}</div>
                  <div className="mt-1 text-2xl font-bold text-white">{value}</div>
                  <div className="mt-1 text-xs leading-5 text-purple-300">{hint}</div>
                </CardContent>
              </Card>
            ))}
          </section>
          {paymentsTruncated && (
            <p className="mb-5 flex items-start gap-2 text-xs leading-6 text-amber-200" role="status">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              آمار و فهرست بر پایه تازه‌ترین ۱٬۰۰۰ رکورد دفتر پرداخت است.
            </p>
          )}
        </>
      )}

      <Card className="mb-5 border-purple-900/50 bg-[#1a1033]">
        <CardHeader className="pb-3">
          {sectionHeader("stars", "حمایت با استارز و مبلغ‌های پیشنهادی",
            starsEnabled ? "در چت خصوصی فعال است" : "خاموش است")}
        </CardHeader>
        {isSectionOpen("stars") && (
          <CardContent id="donations-stars" className="space-y-5">
            <label className="flex min-h-11 items-start gap-3 rounded-lg border border-purple-800/70 bg-[#241546] p-4">
              <input
                type="checkbox"
                checked={starsEnabled}
                disabled={disabled}
                onChange={(event) => {
                  setStarsEnabled(event.target.checked);
                  setStarsTouched(true);
                }}
                className="mt-1 h-5 w-5 shrink-0 accent-amber-500"
              />
              <span>
                <span className="block font-semibold text-white">
                  فعال بودن حمایت با استارز تلگرام در چت خصوصی
                </span>
                <span className="mt-1 block text-sm leading-6 text-purple-300">
                  برای استارز به توکن ارائه‌دهنده پرداخت BotFather نیاز نیست.
                  {!snapshot.starsPresent && !starsTouched &&
                    " این گزینه هنوز در داشبورد ذخیره نشده و ممکن است تنظیم سرور اعمال شود؛ ذخیره تغییرات دیگر آن را تغییر نمی‌دهد."}
                </span>
              </span>
            </label>

            <div className="space-y-2">
              <Label htmlFor="donation-suggested">مبلغ‌های پیشنهادی (استارز)</Label>
              <Input
                id="donation-suggested"
                value={suggestedInput}
                disabled={disabled}
                onChange={(event) => setSuggestedInput(event.target.value)}
                placeholder="۲۵، ۵۰، ۱۰۰، ۲۵۰"
                inputMode="numeric"
                dir="ltr"
                aria-invalid={!suggestedAmounts}
                aria-describedby="donation-suggested-hint"
                className="min-h-11 border-purple-800 bg-[#241546] text-left"
              />
              <p id="donation-suggested-hint" className="text-xs leading-6 text-purple-400">
                ۱ تا ۶ عدد صحیح، هرکدام ۱ تا ۱۰٬۰۰۰؛ رقم فارسی هم پذیرفته می‌شود.
                کاربر می‌تواند مبلغ دلخواه هم وارد کند.
              </p>
              {suggestedAmounts ? (
                <div className="flex flex-wrap gap-2" aria-label="پیش‌نمایش مبلغ‌های پیشنهادی">
                  {suggestedAmounts.map((amount) => (
                    <Badge key={amount} className="border-amber-500/40 bg-amber-500/15 text-amber-100">
                      <Star className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
                      {faNumber(amount)} استارز
                    </Badge>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-red-300" role="alert">
                  مبلغ‌ها درست نیستند؛ پیش از ذخیره اصلاحشان کنید.
                </p>
              )}
            </div>
          </CardContent>
        )}
      </Card>

      <Card className="mb-5 border-purple-900/50 bg-[#1a1033]">
        <CardHeader className="pb-3">
          {sectionHeader("external", "لینک حمایت بیرونی",
            trimmedExternalUrl ? "لینک وارد شده است" : "اختیاری؛ خالی یعنی دکمه پنهان است")}
        </CardHeader>
        {isSectionOpen("external") && (
          <CardContent id="donations-external" className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="donation-external">نشانی حمایت بیرونی (اختیاری)</Label>
              <Input
                id="donation-external"
                value={externalUrl}
                disabled={disabled}
                onChange={(event) => {
                  setExternalUrl(event.target.value);
                  setExternalTouched(true);
                }}
                placeholder="https://example.com/support-gmib"
                inputMode="url"
                dir="ltr"
                aria-invalid={externalInvalid}
                aria-describedby="donation-external-hint"
                className="min-h-11 border-purple-800 bg-[#241546] text-left"
              />
              <p id="donation-external-hint" className="text-xs leading-6 text-purple-400">
                فقط نشانی عمومی HTTPS بدون نام کاربری، رمز و پورت اختصاصی.
                پرداخت و بازپرداخت لینک بیرونی تابع قانون همان ارائه‌دهنده است و
                در دفتر پرداخت استارز ثبت نمی‌شود.
                {!snapshot.externalPresent && !externalTouched &&
                  " این لینک هنوز در داشبورد ذخیره نشده و ممکن است تنظیم سرور اعمال شود؛ ذخیره تغییرات دیگر آن را پنهان نمی‌کند."}
                {!snapshot.externalPresent && externalTouched && !trimmedExternalUrl &&
                  " ذخیره این حالت خالی، لینک احتمالی سرور را هم پنهان می‌کند."}
              </p>
              {externalInvalid && (
                <p className="text-xs text-red-300" role="alert">
                  این نشانی پذیرفته نمی‌شود؛ یک نشانی عمومی HTTPS وارد کنید یا خالی بگذارید.
                </p>
              )}
              {safeExternalUrl && (
                <a
                  href={safeExternalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-2 text-sm text-amber-200 underline-offset-4 hover:underline"
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  باز کردن پیش‌نمایش لینک
                </a>
              )}
            </div>
          </CardContent>
        )}
      </Card>

      <Card className="mb-5 border-purple-900/50 bg-[#1a1033]">
        <CardHeader className="pb-3">
          {sectionHeader("texts", "متن حمایت و پیش‌نمایش", "فارسی و انگلیسی، حداکثر ۷۰۰ نویسه")}
        </CardHeader>
        {isSectionOpen("texts") && (
          <CardContent id="donations-texts" className="space-y-5">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="donation-fa">متن حمایت فارسی</Label>
                <Textarea
                  id="donation-fa"
                  value={fa}
                  disabled={disabled}
                  onChange={(event) => setFa(event.target.value)}
                  dir="rtl"
                  lang="fa"
                  rows={4}
                  maxLength={700}
                  aria-describedby="donation-fa-count"
                  className="border-purple-800 bg-[#241546]"
                />
                <p id="donation-fa-count" className="text-xs text-purple-400">
                  {faNumber(fa.length)} از ۷۰۰ نویسه
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="donation-en">متن حمایت انگلیسی</Label>
                <Textarea
                  id="donation-en"
                  value={en}
                  disabled={disabled}
                  onChange={(event) => setEn(event.target.value)}
                  dir="ltr"
                  lang="en"
                  rows={4}
                  maxLength={700}
                  aria-describedby="donation-en-count"
                  className="border-purple-800 bg-[#241546] text-left"
                />
                <p id="donation-en-count" className="text-xs text-purple-400">
                  {faNumber(en.length)} از ۷۰۰ نویسه
                </p>
              </div>
            </div>
            <div className="rounded-lg border border-amber-500/25 bg-[#241a08] p-4 text-sm leading-7 text-amber-100">
              <div dir="rtl" lang="fa" className="mb-2">⭐ حمایت از GMIB — {fa}</div>
              <div dir="ltr" lang="en" className="text-left">⭐ Support GMIB — {en}</div>
            </div>
          </CardContent>
        )}
      </Card>

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          className="min-h-11 bg-amber-500 text-black hover:bg-amber-400"
          onClick={save}
          disabled={disabled}
        >
          {saving ? "در حال ذخیره…" : "ذخیره تنظیمات حمایت"}
        </Button>
        {isDemoMode && (
          <p className="text-xs text-amber-200">
            حالت نمایشی: تنظیمات فقط در همین مرورگر می‌مانند و بازپرداخت بسته است.
          </p>
        )}
        {isReadOnlyPreview && (
          <p className="text-xs text-sky-200">پیش‌نمایش فقط‌خواندنی: ذخیره و بازپرداخت بسته است.</p>
        )}
      </div>

      <Card className="border-purple-900/50 bg-[#1a1033]">
        <CardHeader className="pb-3">
          {sectionHeader("ledger", "دفتر پرداخت استارز",
            paymentsError ? "بارگذاری نشد" :
              `${faNumber(payments.length)} رکورد · ${faNumber(stats.refundQueueCount)} در صف بازپرداخت`)}
        </CardHeader>
        {isSectionOpen("ledger") && (
          <CardContent id="donations-ledger" className="space-y-4">
            {paymentsError ? (
              <div className="py-6 text-center" role="alert">
                <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-red-300" aria-hidden="true" />
                <p className="text-sm text-red-100">{paymentsError}</p>
                <Button type="button" className="mt-4 min-h-11" onClick={() => void load()}>
                  تلاش دوباره
                </Button>
              </div>
            ) : payments.length === 0 ? (
              <div className="py-8 text-center" role="status">
                <Heart className="mx-auto mb-3 h-8 w-8 text-purple-300" aria-hidden="true" />
                <h2 className="font-bold">هنوز صورتحساب یا پرداخت حمایتی ثبت نشده است</h2>
                <p className="mx-auto mt-2 max-w-xl text-sm leading-7 text-purple-300">
                  وقتی کاربری در چت خصوصی حمایت با استارز را شروع کند، رکوردش
                  با وضعیت و مبلغ اینجا دیده می‌شود. حمایت از لینک بیرونی در این
                  دفتر ثبت نمی‌شود.
                </p>
              </div>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <div className="space-y-2 sm:col-span-2 xl:col-span-1">
                    <Label htmlFor="donations-search">جست‌وجو</Label>
                    <div className="relative">
                      <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-purple-400" aria-hidden="true" />
                      <Input
                        id="donations-search"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="وضعیت، مبلغ یا چهار رقم پایانی کاربر"
                        className="min-h-11 border-purple-800 bg-[#120a26] pr-10"
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="donations-status">وضعیت</Label>
                    <Select value={groupFilter}
                      onValueChange={(value) => setGroupFilter(value as DonationStatusGroup)}>
                      <SelectTrigger id="donations-status" className="min-h-11 border-purple-800 bg-[#120a26]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(Object.keys(DONATION_STATUS_GROUP_LABELS_FA) as DonationStatusGroup[])
                          .map((group) => (
                            <SelectItem key={group} value={group}>
                              {DONATION_STATUS_GROUP_LABELS_FA[group]}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="donations-language">زبان کاربر</Label>
                    <Select value={languageFilter} onValueChange={setLanguageFilter}>
                      <SelectTrigger id="donations-language" className="min-h-11 border-purple-800 bg-[#120a26]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">همه زبان‌ها</SelectItem>
                        <SelectItem value="fa">فارسی</SelectItem>
                        <SelectItem value="en">انگلیسی</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="donations-sort">مرتب‌سازی</Label>
                    <Select value={sort}
                      onValueChange={(value) => setSort(value as DonationSort)}>
                      <SelectTrigger id="donations-sort" className="min-h-11 border-purple-800 bg-[#120a26]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="refund_first">صف بازپرداخت اول</SelectItem>
                        <SelectItem value="newest">تازه‌ترین</SelectItem>
                        <SelectItem value="oldest">قدیمی‌ترین</SelectItem>
                        <SelectItem value="amount_desc">بیشترین مبلغ</SelectItem>
                        <SelectItem value="amount_asc">کمترین مبلغ</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-purple-400" role="status">
                    {faNumber(visiblePayments.length)} رکورد با این جست‌وجو و فیلترها
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {hasActiveFilter && (
                      <Button type="button" variant="outline" size="sm"
                        className="min-h-11 border-purple-700 text-purple-100"
                        onClick={clearFilters}>
                        پاک‌کردن جست‌وجو و فیلترها
                      </Button>
                    )}
                    <Button type="button" variant="outline" size="sm"
                      className="min-h-11 border-purple-700 text-purple-100"
                      onClick={() => setOpenPaymentIds(
                        openPaymentIds.length ? [] : visiblePayments.slice(0, visibleCount).map((p) => p.id),
                      )}>
                      {openPaymentIds.length ? "بستن همه رکوردها" : "باز کردن رکوردهای نمایشی"}
                    </Button>
                  </div>
                </div>

                {visiblePayments.length === 0 ? (
                  <div className="py-8 text-center" role="status">
                    <Search className="mx-auto mb-3 h-8 w-8 text-purple-300" aria-hidden="true" />
                    <h2 className="font-bold">رکوردی با این جست‌وجو و فیلترها پیدا نشد</h2>
                    <Button type="button" variant="outline"
                      className="mt-4 min-h-11 border-purple-700 text-purple-100"
                      onClick={clearFilters}>
                      پاک‌کردن جست‌وجو و فیلترها
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {visiblePayments.slice(0, visibleCount).map((payment) => {
                      const isOpen = openPaymentIds.includes(payment.id);
                      const detailsId = `donation-payment-${payment.id}`;
                      const cleanError = sanitizeDonationError(payment.last_error);
                      return (
                        <article key={payment.id}
                          className="rounded-lg border border-purple-900/60 bg-[#150d2b] p-4">
                          <button
                            type="button"
                            className="flex min-h-11 w-full flex-wrap items-center justify-between gap-3 text-right"
                            aria-expanded={isOpen}
                            aria-controls={detailsId}
                            onClick={() => setOpenPaymentIds((current) =>
                              current.includes(payment.id)
                                ? current.filter((id) => id !== payment.id)
                                : [...current, payment.id])}
                          >
                            <span className="min-w-0">
                              <span className="block font-semibold text-amber-100">
                                ⭐ {faNumber(payment.amount_stars)} استارز
                              </span>
                              <span className="mt-1 block text-xs leading-5 text-purple-400">
                                {formatTehranDate(payment.paid_at ?? payment.created_at)} · کاربر {maskTelegramUserId(payment.telegram_user_id)}
                              </span>
                            </span>
                            <span className="flex items-center gap-2">
                              <Badge className={STATUS_STYLES[donationStatusGroup(payment.status)]}>
                                {donationStatusLabelFa(payment.status)}
                              </Badge>
                              <ChevronDown
                                className={`h-5 w-5 text-purple-300 transition-transform ${isOpen ? "rotate-180" : ""}`}
                                aria-hidden="true"
                              />
                            </span>
                          </button>

                          {isOpen && (
                            <div id={detailsId} className="mt-4 space-y-3 border-t border-purple-900/60 pt-4 text-sm">
                              <dl className="grid gap-3 sm:grid-cols-2">
                                <div>
                                  <dt className="text-xs text-purple-400">زبان کاربر</dt>
                                  <dd className="mt-1 text-purple-100">
                                    {payment.language === "fa" ? "فارسی" :
                                      payment.language === "en" ? "انگلیسی" : "نامشخص"}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-xs text-purple-400">کد پرداخت تلگرام (پوشانده)</dt>
                                  <dd className="mt-1 font-mono text-xs text-purple-200" dir="ltr">
                                    {maskDonationChargeId(payment.telegram_payment_charge_id)}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-xs text-purple-400">ساخته‌شده</dt>
                                  <dd className="mt-1 text-purple-100">{formatTehranDate(payment.created_at)}</dd>
                                </div>
                                <div>
                                  <dt className="text-xs text-purple-400">پرداخت‌شده</dt>
                                  <dd className="mt-1 text-purple-100">{formatTehranDate(payment.paid_at)}</dd>
                                </div>
                                {payment.refund_requested_at && (
                                  <div>
                                    <dt className="text-xs text-purple-400">درخواست بازپرداخت</dt>
                                    <dd className="mt-1 text-purple-100">
                                      {formatTehranDate(payment.refund_requested_at)}
                                    </dd>
                                  </div>
                                )}
                                {payment.refunded_at && (
                                  <div>
                                    <dt className="text-xs text-purple-400">بازپرداخت‌شده</dt>
                                    <dd className="mt-1 text-purple-100">
                                      {formatTehranDate(payment.refunded_at)}
                                    </dd>
                                  </div>
                                )}
                              </dl>
                              {cleanError && (
                                <p className="rounded-md border border-red-700/40 bg-red-950/40 p-3 text-xs leading-6 text-red-200" dir="auto">
                                  آخرین خطا: {cleanError}
                                </p>
                              )}
                              {payment.status === "refund_processing" && (
                                <p className="text-xs leading-6 text-amber-200" role="status">
                                  بازپرداخت این رکورد در حال انجام است و دکمه دوباره برای جلوگیری از بازپرداخت تکراری بسته است.
                                </p>
                              )}
                              {canRefundDonation(payment.status) && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="min-h-11 border-amber-500/50 text-amber-100 hover:bg-amber-950"
                                  disabled={isReadOnlyPreview || isDemoMode || refundingId !== null}
                                  onClick={() => void refund(payment)}
                                >
                                  <RotateCcw className="ml-2 h-4 w-4" aria-hidden="true" />
                                  {refundingId === payment.id ? "در حال بازپرداخت…" : "بازپرداخت استارز"}
                                </Button>
                              )}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}

                {visiblePayments.length > visibleCount && (
                  <Button type="button" variant="outline"
                    className="min-h-11 w-full border-purple-700 text-purple-100"
                    onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}>
                    نمایش رکوردهای بیشتر
                  </Button>
                )}
              </>
            )}
            <p className="text-xs leading-6 text-purple-400">
              بازپرداخت پیش از صدا زدن تلگرام در دفتر پرداخت قفل می‌شود تا
              دوبار کلیک‌کردن باعث بازپرداخت تکراری نشود. حمایت لینک بیرونی در
              این دفتر نیست و بازپرداختش تابع قانون همان ارائه‌دهنده است.
            </p>
          </CardContent>
        )}
      </Card>
    </div>
  );
}
