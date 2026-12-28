"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle, Bot, CalendarClock, ChevronDown, Copy, Heart,
  Languages, Link2, LockKeyhole, Newspaper, RefreshCw, RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { supabase, useAuth, isDemoMode, isReadOnlyPreview } from "@/lib/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { DashboardLoading } from "@/components/dashboard-loading";
import { readDashboardCache, writeDashboardCache } from "@/lib/dashboard-cache";
import {
  LANGUAGE_LABELS_FA,
  changedConfigRows,
  languageChangeNeedsConfirm,
  normalizeDashboardLanguage,
  telegramWebhookUrl,
  type DashboardConfigSnapshot,
  type DashboardLanguage,
} from "@/lib/dashboard-config";

const OPEN_SECTIONS_KEY = "gmib-config-open-sections-v1";
const DEFAULT_SNAPSHOT: DashboardConfigSnapshot = {
  language: "fa", missing: true, invalid: false,
};

function readStoredSections(): string[] | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(OPEN_SECTIONS_KEY) ?? "null");
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string") : null;
  } catch { return null; }
}

export default function SettingsPage() {
  const { toast } = useToast();
  const { session, role, loading: authLoading } = useAuth();
  const isMainAdmin = role === "main_admin";
  const preloadStartedFor = useRef<string | null>(null);
  const cached = readDashboardCache<DashboardConfigSnapshot>("settings");
  const [loading, setLoading] = useState(!cached);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<DashboardConfigSnapshot>(cached ?? DEFAULT_SNAPSHOT);
  const [language, setLanguage] = useState<DashboardLanguage>(cached?.language ?? "fa");
  const [confirming, setConfirming] = useState(false);
  const [openSections, setOpenSections] = useState<string[] | null>(null);

  const webhookUrl = telegramWebhookUrl(process.env.NEXT_PUBLIC_SUPABASE_URL, {
    demo: isDemoMode,
    readOnlyPreview: isReadOnlyPreview,
  });
  const changedRows = changedConfigRows(snapshot, language);
  const needsConfirm = languageChangeNeedsConfirm(snapshot, language);

  const load = useCallback(async (preload = false) => {
    if (!isMainAdmin && !preload) {
      setLoading(false);
      return;
    }
    if (!readDashboardCache("settings")) setLoading(true);
    setLoadError(null);
    const { data, error } = await supabase.from("app_settings")
      .select("key, value").eq("key", "default_language").maybeSingle();
    if (error) {
      setLoadError(
        "تنظیمات عمومی بارگذاری نشد؛ برای جلوگیری از بازنویسی تنظیمات فعلی، ذخیره موقتاً بسته است.");
    } else {
      const next = normalizeDashboardLanguage(data?.value);
      setSnapshot(next);
      if (isMainAdmin) writeDashboardCache("settings", next);
      setLanguage(next.language);
      setConfirming(false);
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
      setOpenSections(readStoredSections() ?? ["defaults", "telegram"]);
    }
  }, [openSections]);

  useEffect(() => {
    if (openSections !== null) {
      try { window.localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify(openSections)); }
      catch { /* optional */ }
    }
  }, [openSections]);

  const toggleSection = (id: string) => {
    setOpenSections((current) => {
      const values = current ?? [];
      return values.includes(id)
        ? values.filter((item) => item !== id) : [...values, id];
    });
  };
  const isSectionOpen = (id: string) => (openSections ?? []).includes(id);

  const save = async () => {
    if (isReadOnlyPreview || !isMainAdmin || saving || loadError) return;
    if (changedRows.length === 0) {
      toast({ title: "تغییری برای ذخیره نیست" });
      return;
    }
    if (needsConfirm && !confirming) {
      setConfirming(true);
      return;
    }
    setSaving(true);
    try {
      // Only the changed key is written; other app_settings rows
      // (AI, donations, …) are never touched from this page.
      const { error } = await supabase.from("app_settings")
        .upsert(changedRows, { onConflict: "key" });
      if (error) throw new Error(error.message);
      const next = { language, missing: false, invalid: false };
      setSnapshot(next);
      if (isMainAdmin) writeDashboardCache("settings", next);
      setConfirming(false);
      toast({
        title: "تنظیمات عمومی ذخیره شد",
        description: `زبان پیش‌فرض ذخیره‌شده: ${LANGUAGE_LABELS_FA[language]}`,
      });
    } catch {
      toast({
        title: "ذخیره تنظیمات انجام نشد",
        description: "اتصال را بررسی کنید و دوباره تلاش کنید؛ تنظیمات قبلی دست‌نخورده ماند.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const copyWebhook = async () => {
    if (!webhookUrl) return;
    try {
      await navigator.clipboard.writeText(webhookUrl);
      toast({ title: "نشانی وب‌هوک کپی شد" });
    } catch {
      toast({
        title: "کپی انجام نشد",
        description: "نشانی را دستی انتخاب و کپی کنید.",
        variant: "destructive",
      });
    }
  };

  if (authLoading || role === null || loading) {
    return <DashboardLoading title="تنظیمات" />;
  }

  if (!isMainAdmin) {
    return (
      <div dir="rtl" lang="fa">
        <Card className="border-purple-900/50 bg-[#1a1033]">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <LockKeyhole className="h-5 w-5 text-purple-300" aria-hidden="true" />
              تنظیمات
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm leading-7 text-purple-300">
            تنظیمات عمومی GMIB فقط برای مدیر اصلی است. زبان، بازارها و ساعت‌های
            گروه یا کانال خودتان را از بخش‌های «گروه‌ها و کانال‌ها» و
            «زمان‌بندی‌ها» تغییر دهید. در این صفحه هیچ داده‌ای درخواست یا
            نمایش داده نمی‌شود.
          </CardContent>
        </Card>
      </div>
    );
  }

  const disabled = isReadOnlyPreview || saving || Boolean(loadError);
  const sectionHeader = (id: string, title: string, hint: string) => (
    <button
      type="button"
      className="flex min-h-11 w-full items-center justify-between gap-3 text-right"
      aria-expanded={isSectionOpen(id)}
      aria-controls={`config-${id}`}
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
    <div dir="rtl" lang="fa" className="space-y-4">
      <div>
        <h1 className="mb-1 text-2xl font-bold">تنظیمات</h1>
        <p className="text-sm leading-6 text-purple-400">
          تنظیمات عمومی GMIB؛ فقط مدیر اصلی می‌تواند آن‌ها را تغییر دهد.
          تنظیمات هر گروه یا کانال جداست و از این صفحه تغییر نمی‌کند.
        </p>
      </div>

      {loadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          <span>{loadError}</span>
          <Button type="button" variant="outline" size="sm"
            className="min-h-11 border-red-400/50 text-red-100 hover:bg-red-500/20"
            onClick={() => void load()}>
            <RefreshCw className="ml-2 h-4 w-4" aria-hidden="true" />
            تلاش دوباره
          </Button>
        </div>
      )}

      <Card className="border-purple-900/50 bg-[#1a1033]">
        <CardHeader className="pb-2">
          {sectionHeader("defaults", "پیش‌فرض‌های عمومی",
            "زبان پیش‌فرض ذخیره‌شده برای GMIB")}
        </CardHeader>
        {isSectionOpen("defaults") && (
          <CardContent id="config-defaults" className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="config-language" className="flex items-center gap-2">
                <Languages className="h-4 w-4 text-purple-300" aria-hidden="true" />
                زبان پیش‌فرض
              </Label>
              <Select
                value={language}
                onValueChange={(value) => {
                  setLanguage(value as DashboardLanguage);
                  setConfirming(false);
                }}
                disabled={disabled}
              >
                <SelectTrigger id="config-language"
                  className="min-h-11 w-full max-w-xs border-purple-800 bg-[#241546]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-purple-800 bg-[#241546]">
                  <SelectItem value="fa">فارسی</SelectItem>
                  <SelectItem value="en">English</SelectItem>
                </SelectContent>
              </Select>
              {snapshot.missing && !loadError && (
                <p className="text-xs leading-5 text-purple-400">
                  هنوز مقداری ذخیره نشده است؛ «فارسی» پیش‌فرض فعلی است و با
                  ذخیره، همین مقدار ثبت می‌شود.
                </p>
              )}
              {snapshot.invalid && !loadError && (
                <p role="alert" className="text-xs leading-5 text-amber-300">
                  مقدار ذخیره‌شده قبلی معتبر نیست و «فارسی» در نظر گرفته شده
                  است؛ با ذخیره، مقدار معتبر جای آن را می‌گیرد.
                </p>
              )}
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-6 text-amber-200">
                <AlertTriangle className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  در نسخه فعلی، این مقدار خودکار روی گروه‌ها، کانال‌ها یا چت
                  خصوصی کاربران اعمال نمی‌شود؛ زبان هر چت جداگانه تنظیم
                  می‌شود. تغییرش فقط مقدار پیش‌فرض ذخیره‌شده را عوض می‌کند.
                </span>
              </div>
            </div>

            {confirming && needsConfirm ? (
              <div role="alertdialog" aria-labelledby="config-confirm-title"
                className="space-y-3 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3">
                <p id="config-confirm-title" className="text-sm font-semibold text-red-200">
                  زبان پیش‌فرض از «{LANGUAGE_LABELS_FA[snapshot.language]}» به
                  «{LANGUAGE_LABELS_FA[language]}» تغییر کند؟
                </p>
                <p className="text-xs leading-6 text-red-200/80">
                  این تغییر روی چت‌های موجود اثر خودکار ندارد، اما مقدار
                  پیش‌فرض عمومی GMIB عوض می‌شود.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" className="min-h-11 bg-red-600 hover:bg-red-700"
                    onClick={() => void save()} disabled={disabled}>
                    {saving ? "در حال ذخیره…" : "تأیید تغییر و ذخیره"}
                  </Button>
                  <Button type="button" variant="outline"
                    className="min-h-11 border-purple-700 text-purple-100 hover:bg-purple-800/40"
                    onClick={() => {
                      setLanguage(snapshot.language);
                      setConfirming(false);
                    }}
                    disabled={saving}>
                    <RotateCcw className="ml-2 h-4 w-4" aria-hidden="true" />
                    برگشت به مقدار قبلی
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" className="min-h-11 bg-purple-600 hover:bg-purple-700"
                  onClick={() => void save()}
                  disabled={disabled || changedRows.length === 0}>
                  {saving ? "در حال ذخیره…" : "ذخیره تنظیمات"}
                </Button>
                {changedRows.length === 0 && !loadError && (
                  <span className="text-xs text-purple-400">تغییری برای ذخیره نیست.</span>
                )}
                {isReadOnlyPreview && (
                  <Badge variant="outline" className="border-sky-500/40 text-sky-300">
                    پیش‌نمایش فقط‌خواندنی
                  </Badge>
                )}
              </div>
            )}
          </CardContent>
        )}
      </Card>

      <Card className="border-purple-900/50 bg-[#1a1033]">
        <CardHeader className="pb-2">
          {sectionHeader("telegram", "اتصال تلگرام",
            "نشانی وب‌هوک ربات؛ فقط برای بررسی و کپی")}
        </CardHeader>
        {isSectionOpen("telegram") && (
          <CardContent id="config-telegram" className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="config-webhook" className="flex items-center gap-2">
                <Link2 className="h-4 w-4 text-purple-300" aria-hidden="true" />
                نشانی وب‌هوک تلگرام
              </Label>
              {webhookUrl ? (
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input id="config-webhook" readOnly value={webhookUrl} dir="ltr"
                    className="min-h-11 border-purple-800 bg-[#241546] text-left text-xs" />
                  <Button type="button" variant="outline"
                    className="min-h-11 shrink-0 border-purple-700 text-purple-100 hover:bg-purple-800/40"
                    onClick={() => void copyWebhook()}>
                    <Copy className="ml-2 h-4 w-4" aria-hidden="true" />
                    کپی نشانی
                  </Button>
                </div>
              ) : (
                <p className="text-sm leading-7 text-purple-300">
                  {isDemoMode
                    ? "در حالت نمایشی، اتصال تلگرام خاموش است."
                    : isReadOnlyPreview
                      ? "در پیش‌نمایش فقط‌خواندنی، نشانی وب‌هوک نمایش داده نمی‌شود."
                      : "نشانی وب‌هوک در این نسخه در دسترس نیست."}
                </p>
              )}
            </div>
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-6 text-amber-200">
              <AlertTriangle className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                این نشانی از اینجا قابل ویرایش نیست. تغییر وب‌هوک در BotFather
                یا تلگرام می‌تواند دریافت پیام‌های ربات را قطع کند؛ فقط وقتی
                لازم است و با بررسی دقیق انجام شود.
              </span>
            </div>
          </CardContent>
        )}
      </Card>

      <Card className="border-purple-900/50 bg-[#1a1033]">
        <CardHeader className="pb-2">
          {sectionHeader("security", "امنیت و رازها",
            "توکن‌ها و کلیدها هرگز در داشبورد نمایش داده نمی‌شوند")}
        </CardHeader>
        {isSectionOpen("security") && (
          <CardContent id="config-security" className="space-y-3 text-sm leading-7 text-purple-300">
            <p className="flex items-start gap-2">
              <ShieldCheck className="mt-1 h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
              <span>
                توکن ربات تلگرام و کلیدهای سرویس‌ها فقط در محل امن سرور
                نگهداری می‌شوند و مقدارشان در داشبورد، مرورگر یا این صفحه
                دیده نمی‌شود.
              </span>
            </p>
            <p>
              اگر روزی لازم شد توکن یا کلیدی عوض شود، تغییر باید در همان محل
              امن سرور انجام شود؛ هیچ مقداری را در داشبورد یا چت وارد نکنید.
            </p>
            <p>
              مدیر گروه به این صفحه دسترسی ندارد و تنظیمات عمومی، هوش مصنوعی،
              حمایت‌ها و گزارش‌های سیستم فقط برای مدیر اصلی باز است.
            </p>
          </CardContent>
        )}
      </Card>

      <Card className="border-purple-900/50 bg-[#1a1033]">
        <CardHeader className="pb-2">
          {sectionHeader("specialized", "تنظیمات تخصصی",
            "هر بخش تنظیمات خودش را در همان تب دارد")}
        </CardHeader>
        {isSectionOpen("specialized") && (
          <CardContent id="config-specialized" className="grid gap-2 sm:grid-cols-2">
            {[
              { href: "/dashboard/ai", label: "هوش مصنوعی", hint: "بودجه و سقف پاسخ", icon: Bot },
              { href: "/dashboard/donations", label: "حمایت‌ها", hint: "استارز و متن حمایت", icon: Heart },
              { href: "/dashboard/sources", label: "منابع خبر", hint: "منابع پیش‌فرض و شخصی", icon: Newspaper },
              { href: "/dashboard/schedules", label: "زمان‌بندی‌ها", hint: "ساعت گزارش هر چت", icon: CalendarClock },
            ].map((item) => (
              <Link key={item.href} href={item.href}
                className="flex min-h-11 items-center gap-3 rounded-xl border border-purple-900/60 bg-[#241546] px-3 py-2 text-sm text-purple-100 transition-colors hover:bg-purple-800/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400">
                <item.icon className="h-4 w-4 shrink-0 text-purple-300" aria-hidden="true" />
                <span>
                  <span className="block font-semibold">{item.label}</span>
                  <span className="block text-xs text-purple-400">{item.hint}</span>
                </span>
              </Link>
            ))}
          </CardContent>
        )}
      </Card>
    </div>
  );
}
