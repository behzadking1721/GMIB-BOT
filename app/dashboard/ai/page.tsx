"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, Bot, ChevronDown, Database, Gauge, LockKeyhole,
  RefreshCw, RotateCcw, Search,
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
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { DashboardLoading } from "@/components/dashboard-loading";
import { readDashboardCache, writeDashboardCache } from "@/lib/dashboard-cache";
import {
  AI_SETTING_KEYS, DEFAULT_AI_CONFIG, normalizeAiConfig,
} from "@/supabase/functions/_shared/ai/config";
import { CLOUDFLARE_AI_MODELS } from "@/supabase/functions/_shared/ai/providers/cloudflare";
import {
  AI_STATUS_GROUP_LABELS_FA,
  AI_TASK_LABELS_FA,
  aiErrorLabelFa,
  aiStatusLabelFa,
  aiTaskLabelFa,
  changedAiSettingRows,
  filterDashboardAiUsage,
  formatAiNumberFa,
  parseAiIntegerInput,
  summarizeDashboardAiUsage,
  type AiUsageStatusGroup,
  type DashboardAiFormConfig,
  type DashboardAiUsageRow,
} from "@/lib/dashboard-ai";

const OPEN_SECTIONS_KEY = "gmib-ai-open-sections-v1";
const PAGE_SIZE = 30;
const FREE_DAILY_NEURONS = 10_000;

const DEFAULT_FORM: DashboardAiFormConfig = {
  enabled: DEFAULT_AI_CONFIG.enabled,
  model: DEFAULT_AI_CONFIG.model,
  dailyUnitBudget: DEFAULT_AI_CONFIG.dailyUnitBudget,
  perUserDailyLimit: DEFAULT_AI_CONFIG.perUserDailyLimit,
  summaryEnabled: DEFAULT_AI_CONFIG.tasks.news_summary,
  whyEnabled: DEFAULT_AI_CONFIG.tasks.why_important,
  qaEnabled: DEFAULT_AI_CONFIG.tasks.grounded_qa,
};

function readStoredSections(): string[] | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(OPEN_SECTIONS_KEY) ?? "null");
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string") : null;
  } catch { return null; }
}

function formatTehranDate(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "نامشخص";
  return new Intl.DateTimeFormat("fa-IR", {
    timeZone: "Asia/Tehran",
    day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(date);
}

const STATUS_STYLES: Record<string, string> = {
  succeeded: "border-emerald-600/40 bg-emerald-500/15 text-emerald-200",
  fallback: "border-amber-600/40 bg-amber-500/15 text-amber-200",
  failed: "border-red-600/40 bg-red-500/15 text-red-200",
  cache_hit: "border-sky-600/40 bg-sky-500/15 text-sky-200",
  claimed: "border-purple-600/40 bg-purple-500/15 text-purple-200",
};

export default function AiPage() {
  const { toast } = useToast();
  const { session, role, loading: authLoading } = useAuth();
  const isMainAdmin = role === "main_admin";
  const preloadStartedFor = useRef<string | null>(null);
  const cachedSnapshot = readDashboardCache<DashboardAiFormConfig>("ai-settings");
  const cachedUsage = readDashboardCache<DashboardAiUsageRow[]>("ai-usage");
  const cachedCacheCount = readDashboardCache<number>("ai-cache-count");
  const [loading, setLoading] = useState(!(cachedSnapshot && cachedUsage));
  const [saving, setSaving] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [cacheError, setCacheError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<DashboardAiFormConfig>(cachedSnapshot ?? DEFAULT_FORM);
  const [enabled, setEnabled] = useState(cachedSnapshot?.enabled ?? DEFAULT_FORM.enabled);
  const [model, setModel] = useState(cachedSnapshot?.model ?? DEFAULT_FORM.model);
  const [dailyBudgetInput, setDailyBudgetInput] = useState(
    String(cachedSnapshot?.dailyUnitBudget ?? DEFAULT_FORM.dailyUnitBudget));
  const [perUserLimitInput, setPerUserLimitInput] = useState(
    String(cachedSnapshot?.perUserDailyLimit ?? DEFAULT_FORM.perUserDailyLimit));
  const [summaryEnabled, setSummaryEnabled] = useState(cachedSnapshot?.summaryEnabled ?? DEFAULT_FORM.summaryEnabled);
  const [whyEnabled, setWhyEnabled] = useState(cachedSnapshot?.whyEnabled ?? DEFAULT_FORM.whyEnabled);
  const [qaEnabled, setQaEnabled] = useState(cachedSnapshot?.qaEnabled ?? DEFAULT_FORM.qaEnabled);
  const [usage, setUsage] = useState<DashboardAiUsageRow[]>(cachedUsage ?? []);
  const [usageTruncated, setUsageTruncated] = useState(false);
  const [cacheCount, setCacheCount] = useState<number | null>(cachedCacheCount);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<AiUsageStatusGroup>("all");
  const [taskFilter, setTaskFilter] = useState("all");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [openSections, setOpenSections] = useState<string[] | null>(null);

  const todayUtc = new Date().toISOString().slice(0, 10);
  const parsedBudget = parseAiIntegerInput(dailyBudgetInput);
  const parsedPerUserLimit = parseAiIntegerInput(perUserLimitInput);
  const effectiveBudget = parsedBudget ?? snapshot.dailyUnitBudget;
  const stats = useMemo(
    () => summarizeDashboardAiUsage(usage, todayUtc, effectiveBudget),
    [usage, todayUtc, effectiveBudget],
  );
  const visibleUsage = useMemo(() => filterDashboardAiUsage(usage, {
    query, group: statusFilter, task: taskFilter,
  }), [usage, query, statusFilter, taskFilter]);
  const hasActiveFilter = Boolean(query.trim()) || statusFilter !== "all" ||
    taskFilter !== "all";
  const currentForm: DashboardAiFormConfig | null =
    parsedBudget === null || parsedPerUserLimit === null ? null : {
      enabled,
      model,
      dailyUnitBudget: parsedBudget,
      perUserDailyLimit: parsedPerUserLimit,
      summaryEnabled,
      whyEnabled,
      qaEnabled,
    };
  const changedRows = currentForm
    ? changedAiSettingRows(snapshot, currentForm) : [];

  const load = useCallback(async (preload = false) => {
    if (!isMainAdmin && !preload) {
      setLoading(false);
      return;
    }
    if (!readDashboardCache("ai-settings")) setLoading(true);
    setSettingsError(null);
    setUsageError(null);
    setCacheError(null);
    const [settingsResult, usageResult, recentResult, cacheResult] = await Promise.all([
      supabase.from("app_settings").select("key, value")
        .in("key", [...AI_SETTING_KEYS]),
      supabase.from("ai_usage_events")
        .select("id,day_utc,provider,model,task,status,estimated_units,input_tokens,output_tokens,error_code,created_at")
        .eq("day_utc", todayUtc)
        .order("created_at", { ascending: false })
        .limit(1000),
      supabase.from("ai_usage_events")
        .select("id,day_utc,provider,model,task,status,estimated_units,input_tokens,output_tokens,error_code,created_at")
        .order("created_at", { ascending: false })
        .limit(100),
      supabase.from("ai_cache").select("cache_key", { count: "exact", head: true }),
    ]);

    if (settingsResult.error) {
      setSettingsError(
        "تنظیمات هوش مصنوعی بارگذاری نشد؛ برای جلوگیری از بازنویسی تنظیمات فعلی، ذخیره موقتاً بسته است.");
    } else {
      const config = normalizeAiConfig(settingsResult.data ?? []);
      const next: DashboardAiFormConfig = {
        enabled: config.enabled,
        model: config.model,
        dailyUnitBudget: config.dailyUnitBudget,
        perUserDailyLimit: config.perUserDailyLimit,
        summaryEnabled: config.tasks.news_summary,
        whyEnabled: config.tasks.why_important,
        qaEnabled: config.tasks.grounded_qa,
      };
      setSnapshot(next);
      if (isMainAdmin) writeDashboardCache("ai-settings", next);
      setEnabled(next.enabled);
      setModel(next.model);
      setDailyBudgetInput(String(next.dailyUnitBudget));
      setPerUserLimitInput(String(next.perUserDailyLimit));
      setSummaryEnabled(next.summaryEnabled);
      setWhyEnabled(next.whyEnabled);
      setQaEnabled(next.qaEnabled);
    }

    if (usageResult.error || recentResult.error) {
      setUsage([]);
      setUsageTruncated(false);
      setUsageError(
        "مصرف هوش مصنوعی بارگذاری نشد؛ آمار صفر نمایش داده نمی‌شود تا گمراه‌کننده نباشد.");
    } else {
      const merged = new Map<string, DashboardAiUsageRow>();
      for (const row of [...(recentResult.data ?? []), ...(usageResult.data ?? [])] as unknown as DashboardAiUsageRow[]) {
        merged.set(row.id, row);
      }
      const rows = Array.from(merged.values()).sort((a, b) => b.created_at.localeCompare(a.created_at));
      setUsage(rows);
      if (isMainAdmin) writeDashboardCache("ai-usage", rows);
      setUsageTruncated(rows.length >= 1000);
    }

    if (cacheResult.error) {
      setCacheCount(null);
      setCacheError("تعداد خروجی‌های کش بارگذاری نشد؛ صفر جعلی نمایش داده نمی‌شود.");
    } else {
      setCacheCount(cacheResult.count ?? 0);
      if (isMainAdmin) writeDashboardCache("ai-cache-count", cacheResult.count ?? 0);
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
      setOpenSections(readStoredSections() ?? ["settings", "usage"]);
    }
  }, [openSections]);

  useEffect(() => {
    if (openSections !== null) {
      try { window.localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify(openSections)); }
      catch { /* optional */ }
    }
  }, [openSections]);

  useEffect(() => { setVisibleCount(PAGE_SIZE); }, [query, statusFilter, taskFilter]);

  const toggleSection = (id: string) => {
    setOpenSections((current) => {
      const values = current ?? [];
      return values.includes(id)
        ? values.filter((item) => item !== id) : [...values, id];
    });
  };
  const isSectionOpen = (id: string) => (openSections ?? []).includes(id);

  const save = async () => {
    if (isReadOnlyPreview || !isMainAdmin || saving || settingsError) return;
    if (parsedBudget === null || parsedBudget < 0 || parsedBudget > 9500) {
      toast({
        title: "بودجه روزانه درست نیست",
        description: "عدد صحیح بین ۰ تا ۹٬۵۰۰ Neurons وارد کنید؛ سهمیه رایگان Cloudflare روزانه ۱۰٬۰۰۰ است.",
        variant: "destructive",
      });
      return;
    }
    if (parsedPerUserLimit === null || parsedPerUserLimit < 0 || parsedPerUserLimit > 100) {
      toast({
        title: "سقف هر کاربر درست نیست",
        description: "عدد صحیح بین ۰ تا ۱۰۰ پاسخ تولیدشده برای هر کاربر تلگرام در روز UTC وارد کنید.",
        variant: "destructive",
      });
      return;
    }
    if (!CLOUDFLARE_AI_MODELS.some((item) => item.id === model)) {
      toast({
        title: "مدل انتخاب‌شده در فهرست رایگان مجاز نیست",
        variant: "destructive",
      });
      return;
    }
    if (!currentForm || changedRows.length === 0) {
      toast({ title: "تغییری برای ذخیره نیست" });
      return;
    }

    setSaving(true);
    try {
      // Only changed keys are written. Provider/prompt version stay code-owned,
      // and an unrelated save cannot overwrite env/default-backed AI values.
      const { error } = await supabase.from("app_settings")
        .upsert(changedRows, { onConflict: "key" });
      if (error) throw new Error(error.message);
      setSnapshot(currentForm);
      setDailyBudgetInput(String(currentForm.dailyUnitBudget));
      setPerUserLimitInput(String(currentForm.perUserDailyLimit));
      toast({
        title: "تنظیمات هوش مصنوعی ذخیره شد",
        description: enabled
          ? "هوش مصنوعی رایگان Cloudflare در سقف بودجه روزانه فعال است."
          : "هوش مصنوعی خاموش است؛ گزارش و چت خصوصی از پاسخ جایگزین منبع‌دار استفاده می‌کنند.",
      });
    } catch {
      toast({
        title: "ذخیره تنظیمات هوش مصنوعی انجام نشد",
        description: "اتصال را بررسی کنید و دوباره تلاش کنید؛ تنظیمات قبلی دست‌نخورده ماند.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  if (authLoading || role === null || loading) {
    return <DashboardLoading title="هوش مصنوعی" />;
  }

  if (!isMainAdmin) {
    return (
      <div dir="rtl" lang="fa">
        <Card className="border-purple-900/50 bg-[#1a1033]">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <LockKeyhole className="h-5 w-5 text-purple-300" aria-hidden="true" />
              هوش مصنوعی
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm leading-7 text-purple-300">
            تنظیمات ارائه‌دهنده، بودجه و مصرف هوش مصنوعی فقط برای مدیر اصلی GMIB است.
            در این صفحه هیچ داده مصرفی درخواست یا نمایش داده نمی‌شود.
          </CardContent>
        </Card>
      </div>
    );
  }

  const disabled = isReadOnlyPreview || saving || Boolean(settingsError);
  const clearFilters = () => {
    setQuery(""); setStatusFilter("all"); setTaskFilter("all");
  };
  const sectionHeader = (id: string, title: string, hint: string) => (
    <button
      type="button"
      className="flex min-h-11 w-full items-center justify-between gap-3 text-right"
      aria-expanded={isSectionOpen(id)}
      aria-controls={`ai-${id}`}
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

  const statCards = usageError ? [] : [
    {
      label: "مصرف امروز (تخمینی)",
      value: `${formatAiNumberFa(stats.units)} Neurons`,
      hint: `از بودجه داخلی ${formatAiNumberFa(stats.budget)}؛ روز بر اساس UTC است`,
    },
    {
      label: "بودجه باقی‌مانده امروز",
      value: `${formatAiNumberFa(stats.remaining)} Neurons`,
      hint: stats.budgetExhausted
        ? "بودجه تمام یا صفر است؛ پاسخ جایگزین استفاده می‌شود"
        : stats.nearBudget
          ? "نزدیک سقف بودجه؛ پاسخ‌های تازه ممکن است جایگزین شوند"
          : `${formatAiNumberFa(stats.budgetPercent, 0)}٪ بودجه مصرف شده است`,
    },
    {
      label: "پاسخ موفق امروز",
      value: formatAiNumberFa(stats.succeeded, 0),
      hint: `${formatAiNumberFa(stats.generated, 0)} تولید شروع‌شده؛ ${formatAiNumberFa(stats.claimed, 0)} در حال تولید`,
    },
    {
      label: "پاسخ جایگزین و ناموفق",
      value: formatAiNumberFa(stats.fallbacks + stats.failed, 0),
      hint: `${formatAiNumberFa(stats.fallbacks, 0)} جایگزین؛ ${formatAiNumberFa(stats.failed, 0)} ناموفق`,
    },
    {
      label: "پاسخ از کش امروز",
      value: formatAiNumberFa(stats.cacheHits, 0),
      hint: "کش سهمیه کاربر و بودجه Neurons مصرف نمی‌کند",
    },
    {
      label: "خروجی‌های ذخیره‌شده در کش",
      value: cacheCount === null ? "نامشخص" : formatAiNumberFa(cacheCount, 0),
      hint: cacheError ?? "خروجی معتبر قبلی برای پاسخ سریع‌تر نگه داشته می‌شود",
    },
  ];

  return (
    <div dir="rtl" lang="fa">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="mb-1 flex items-center gap-2 text-2xl font-bold">
            <Bot className="h-6 w-6 text-purple-300" aria-hidden="true" />
            هوش مصنوعی
          </h1>
          <p className="max-w-3xl text-sm leading-7 text-purple-300">
            GMIB فعلاً فقط از سهمیه رایگان Cloudflare Workers AI استفاده می‌کند.
            اگر AI خاموش باشد، بودجه تمام شود یا پاسخ معتبر نرسد، تیتر و خلاصه
            منبع‌دار بدون AI نمایش داده می‌شود و سیگنال خرید یا فروش ساخته نمی‌شود.
          </p>
          <p className="mt-1 text-xs leading-6 text-purple-400">
            بودجه داخلی پیش‌فرض ۸٬۰۰۰ از سهمیه رایگان روزانه ۱۰٬۰۰۰ Neurons است؛
            روز مصرف با UTC حساب می‌شود، نه ساعت تهران.
          </p>
        </div>
        <Button type="button" variant="outline"
          className="min-h-11 border-purple-700 text-purple-100 hover:bg-purple-800/40"
          onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`ml-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          تازه‌سازی
        </Button>
      </div>

      {(settingsError || usageError || cacheError) && (
        <Card className="mb-5 border-red-700/50 bg-red-950/40" role="alert">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="space-y-1 text-sm text-red-100">
              {settingsError && <p>{settingsError}</p>}
              {usageError && <p>{usageError}</p>}
              {cacheError && <p>{cacheError}</p>}
            </div>
            <Button type="button" variant="outline"
              className="min-h-11 border-red-500/50 text-red-100 hover:bg-red-900/40"
              onClick={() => void load()}>
              <RotateCcw className="ml-2 h-4 w-4" aria-hidden="true" />
              تلاش دوباره
            </Button>
          </CardContent>
        </Card>
      )}

      {!usageError && (
        <>
          <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {statCards.map((card) => (
              <Card key={card.label} className="border-purple-900/50 bg-[#1a1033]">
                <CardHeader className="pb-2">
                  <CardTitle className="text-xs font-medium text-purple-400">
                    {card.label}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{card.value}</div>
                  <p className="mt-1 text-xs leading-5 text-purple-400">{card.hint}</p>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card className="mb-5 border-purple-900/50 bg-[#1a1033]">
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="flex items-center gap-2 font-semibold">
                  <Gauge className="h-4 w-4 text-purple-300" aria-hidden="true" />
                  مصرف بودجه داخلی امروز
                </span>
                <span dir="ltr" className="text-purple-300">
                  {formatAiNumberFa(stats.units)} / {formatAiNumberFa(stats.budget)} Neurons
                </span>
              </div>
              <div className="h-3 overflow-hidden rounded-full bg-purple-950"
                role="progressbar" aria-label="درصد مصرف بودجه روزانه هوش مصنوعی"
                aria-valuemin={0} aria-valuemax={100}
                aria-valuenow={Math.round(stats.budgetPercent)}>
                <div
                  className={`h-full rounded-full ${stats.budgetExhausted
                    ? "bg-red-500" : stats.nearBudget ? "bg-amber-400" : "bg-purple-500"}`}
                  style={{ width: `${stats.budgetPercent}%` }}
                />
              </div>
              <p className="text-xs leading-6 text-purple-400">
                سهمیه رایگان Cloudflare روزانه {formatAiNumberFa(FREE_DAILY_NEURONS, 0)} Neurons است.
                پاسخ کش و پاسخ جایگزین سهمیه کاربر را کم نمی‌کنند؛ تولید ناموفقِ شروع‌شده
                ممکن است واحد تخمینی مصرف کرده باشد.
              </p>
              {stats.topErrors.length > 0 && (
                <div className="flex flex-wrap gap-2" aria-label="خطاهای پرتکرار امروز">
                  {stats.topErrors.map((item) => (
                    <Badge key={item.code} variant="outline"
                      className="border-amber-600/40 bg-amber-500/10 text-amber-200">
                      <AlertTriangle className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
                      {aiErrorLabelFa(item.code)} · {formatAiNumberFa(item.count, 0)} بار
                    </Badge>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <div className="space-y-4">
        <Card className="border-purple-900/50 bg-[#1a1033]">
          <CardHeader className="p-4">
            {sectionHeader("settings", "ارائه‌دهنده، مدل و سهمیه",
              "کلید اصلی، بودجه روزانه، سقف هر کاربر و کارهای فعال")}
          </CardHeader>
          {isSectionOpen("settings") && (
            <CardContent id="ai-settings" className="space-y-5 border-t border-purple-900/50 p-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label htmlFor="ai-enabled">فعال بودن هوش مصنوعی</Label>
                  <p className="mt-1 text-xs leading-5 text-purple-400">
                    کلید اصلی است. وقتی خاموش باشد یا بودجه تمام شود، GMIB از
                    پاسخ جایگزین منبع‌دار استفاده می‌کند.
                  </p>
                </div>
                <Switch id="ai-enabled" checked={enabled}
                  onCheckedChange={setEnabled} disabled={disabled}
                  aria-label="فعال بودن هوش مصنوعی" />
              </div>

              <div className="space-y-2">
                <Label htmlFor="ai-provider">ارائه‌دهنده</Label>
                <Input id="ai-provider" value="Cloudflare Workers AI (free)" readOnly
                  dir="ltr" className="border-purple-800 bg-[#241546] text-left" />
                <p className="text-xs leading-5 text-purple-400">
                  شناسه حساب و توکن API فقط در Secretهای Supabase می‌مانند و اینجا
                  نمایش داده نمی‌شوند. کلید شخصی کاربران در نسخه بعدی با ذخیره امن جدا اضافه می‌شود.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="ai-model">مدل</Label>
                <Select value={model} onValueChange={setModel} disabled={disabled}>
                  <SelectTrigger id="ai-model" dir="ltr"
                    className="border-purple-800 bg-[#241546] text-left">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="border-purple-800 bg-[#241546]">
                    {CLOUDFLARE_AI_MODELS.map((item) => (
                      <SelectItem key={item.id} value={item.id} dir="ltr">
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-purple-400" dir="ltr">{model}</p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="ai-daily-budget">بودجه روزانه (Neurons)</Label>
                  <Input id="ai-daily-budget" inputMode="numeric" dir="ltr"
                    value={dailyBudgetInput}
                    onChange={(event) => setDailyBudgetInput(event.target.value)}
                    disabled={disabled}
                    aria-invalid={parsedBudget === null || parsedBudget > 9500}
                    className="border-purple-800 bg-[#241546] text-left" />
                  <p className="text-xs leading-5 text-purple-400">
                    رقم فارسی هم پذیرفته می‌شود. پیش‌فرض ۸٬۰۰۰ از ۱۰٬۰۰۰ سهمیه رایگان روزانه است؛
                    سقف داشبورد ۹٬۵۰۰ است.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ai-per-user-limit">سقف پاسخ هر کاربر در روز</Label>
                  <Input id="ai-per-user-limit" inputMode="numeric" dir="ltr"
                    value={perUserLimitInput}
                    onChange={(event) => setPerUserLimitInput(event.target.value)}
                    disabled={disabled}
                    aria-invalid={parsedPerUserLimit === null || parsedPerUserLimit > 100}
                    className="border-purple-800 bg-[#241546] text-left" />
                  <p className="text-xs leading-5 text-purple-400">
                    فقط پاسخ تولیدشده موفق سهمیه کاربر را کم می‌کند؛ کش و پاسخ
                    جایگزین از سهمیه کاربر کم نمی‌کنند. روز با UTC حساب می‌شود.
                  </p>
                </div>
              </div>

              <div className="space-y-3 rounded-lg border border-purple-900/60 p-3">
                <p className="text-sm font-semibold">کارهای هوش مصنوعی</p>
                {!enabled && (
                  <p className="text-xs leading-5 text-amber-300">
                    کلید اصلی خاموش است؛ این گزینه‌ها تا روشن‌شدن AI اجرا نمی‌شوند.
                  </p>
                )}
                {[
                  {
                    id: "ai-summary",
                    label: "خلاصه فارسی و انگلیسی خبر",
                    hint: "تیتر و خلاصه کوتاه گزارش‌ها را از منابع انتخاب‌شده می‌سازد.",
                    value: summaryEnabled,
                    setter: setSummaryEnabled,
                  },
                  {
                    id: "ai-why",
                    label: "توضیح «چرا این خبر مهم است؟»",
                    hint: "اثر احتمالی خبر را بدون پیش‌بینی قطعی یا سیگنال توضیح می‌دهد.",
                    value: whyEnabled,
                    setter: setWhyEnabled,
                  },
                  {
                    id: "ai-qa",
                    label: "پرسش‌وپاسخ از منابع GMIB",
                    hint: "سؤال گروه و چت خصوصی فقط بر اساس منابع GMIB پاسخ داده می‌شود.",
                    value: qaEnabled,
                    setter: setQaEnabled,
                  },
                ].map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-4">
                    <div>
                      <Label htmlFor={item.id}>{item.label}</Label>
                      <p className="mt-1 text-xs leading-5 text-purple-400">{item.hint}</p>
                    </div>
                    <Switch id={item.id} checked={item.value}
                      onCheckedChange={item.setter} disabled={disabled}
                      aria-label={item.label} />
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" className="min-h-11 bg-purple-600 hover:bg-purple-700"
                  onClick={() => void save()}
                  disabled={disabled || changedRows.length === 0}>
                  {saving ? "در حال ذخیره…" : "ذخیره تنظیمات هوش مصنوعی"}
                </Button>
                <span className="text-xs text-purple-400">
                  {changedRows.length > 0
                    ? `${formatAiNumberFa(changedRows.length, 0)} تغییر ذخیره‌نشده`
                    : "تغییر ذخیره‌نشده‌ای نیست"}
                </span>
              </div>
              {(isDemoMode || isReadOnlyPreview) && (
                <p className="text-xs leading-5 text-amber-300">
                  حالت نمایشی یا فقط‌خواندنی است؛ تنظیمات واقعی هوش مصنوعی اینجا تغییر نمی‌کند.
                </p>
              )}
            </CardContent>
          )}
        </Card>

        <Card className="border-purple-900/50 bg-[#1a1033]">
          <CardHeader className="p-4">
            {sectionHeader("usage", "مصرف اخیر هوش مصنوعی",
              "پاسخ موفق، جایگزین، ناموفق، کش و خطاهای امروز و روزهای قبل")}
          </CardHeader>
          {isSectionOpen("usage") && (
            <CardContent id="ai-usage" className="space-y-4 border-t border-purple-900/50 p-4">
              {usageError ? (
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-red-200">
                  <p>{usageError}</p>
                  <Button type="button" variant="outline"
                    className="min-h-11 border-red-500/50 text-red-100 hover:bg-red-900/40"
                    onClick={() => void load()}>
                    تلاش دوباره
                  </Button>
                </div>
              ) : (
                <>
                  <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_220px_220px]">
                    <div className="relative">
                      <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-purple-400"
                        aria-hidden="true" />
                      <Input value={query} onChange={(event) => setQuery(event.target.value)}
                        placeholder="جست‌وجو در کار، وضعیت، مدل یا خطا"
                        aria-label="جست‌وجو در مصرف هوش مصنوعی"
                        className="min-h-11 border-purple-800 bg-[#241546] pr-10" />
                    </div>
                    <Select value={statusFilter}
                      onValueChange={(value) => setStatusFilter(value as AiUsageStatusGroup)}>
                      <SelectTrigger className="min-h-11 border-purple-800 bg-[#241546]"
                        aria-label="فیلتر وضعیت مصرف هوش مصنوعی">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="border-purple-800 bg-[#241546]">
                        {(Object.keys(AI_STATUS_GROUP_LABELS_FA) as AiUsageStatusGroup[])
                          .map((value) => (
                            <SelectItem key={value} value={value}>
                              {AI_STATUS_GROUP_LABELS_FA[value]}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                    <Select value={taskFilter} onValueChange={setTaskFilter}>
                      <SelectTrigger className="min-h-11 border-purple-800 bg-[#241546]"
                        aria-label="فیلتر کار هوش مصنوعی">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="border-purple-800 bg-[#241546]">
                        <SelectItem value="all">همه کارها</SelectItem>
                        {Object.entries(AI_TASK_LABELS_FA).map(([value, label]) => (
                          <SelectItem key={value} value={value}>{label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-purple-400">
                    <span>
                      {formatAiNumberFa(visibleUsage.length, 0)} رویداد
                      {usageTruncated ? " از تازه‌ترین ۱٬۰۰۰ رویداد بارگذاری‌شده" : ""}
                    </span>
                    {hasActiveFilter && (
                      <Button type="button" variant="ghost" size="sm"
                        className="min-h-11 text-purple-200 hover:bg-purple-800/40"
                        onClick={clearFilters}>
                        پاک‌کردن فیلترها
                      </Button>
                    )}
                  </div>

                  {usage.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-purple-800 p-6 text-center">
                      <Database className="mx-auto mb-2 h-6 w-6 text-purple-400" aria-hidden="true" />
                      <p className="text-sm text-purple-300">هنوز مصرفی برای هوش مصنوعی ثبت نشده است.</p>
                      <p className="mt-1 text-xs text-purple-500">
                        بعد از نخستین خلاصه یا پرسش، وضعیت و مصرف تخمینی اینجا دیده می‌شود.
                      </p>
                    </div>
                  ) : visibleUsage.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-purple-800 p-6 text-center text-sm text-purple-300">
                      برای این جست‌وجو یا فیلتر رویدادی پیدا نشد.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {visibleUsage.slice(0, visibleCount).map((row) => {
                        const errorLabel = aiErrorLabelFa(row.error_code);
                        return (
                          <div key={row.id}
                            className="rounded-lg border border-purple-900/50 bg-[#150d2b] p-3">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <p className="text-sm font-semibold text-white">
                                  {aiTaskLabelFa(row.task)}
                                </p>
                                <p className="mt-1 text-xs text-purple-400">
                                  {formatTehranDate(row.created_at)} · روز UTC:{" "}
                                  <span dir="ltr">{row.day_utc}</span>
                                </p>
                              </div>
                              <Badge variant="outline"
                                className={STATUS_STYLES[row.status] ??
                                  "border-purple-700 bg-purple-500/10 text-purple-200"}>
                                {aiStatusLabelFa(row.status)}
                              </Badge>
                            </div>
                            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs leading-5 text-purple-300">
                              <span>
                                مصرف تخمینی: {formatAiNumberFa(Number(row.estimated_units) || 0, 2)} Neurons
                              </span>
                              <span>
                                توکن ورودی/خروجی: {formatAiNumberFa(Number(row.input_tokens) || 0, 0)}
                                {" / "}
                                {formatAiNumberFa(Number(row.output_tokens) || 0, 0)}
                              </span>
                              <span dir="ltr" className="text-purple-400">
                                {row.provider} · {row.model}
                              </span>
                            </div>
                            {errorLabel && (
                              <p className="mt-2 flex items-start gap-1.5 text-xs leading-5 text-amber-200">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span>{errorLabel}</span>
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {visibleUsage.length > visibleCount && (
                    <Button type="button" variant="outline"
                      className="min-h-11 w-full border-purple-700 text-purple-100 hover:bg-purple-800/40"
                      onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}>
                      نمایش بیشتر
                    </Button>
                  )}
                </>
              )}
            </CardContent>
          )}
        </Card>
      </div>
    </div>
  );
}
