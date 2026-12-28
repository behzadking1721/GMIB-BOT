"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity, AlertTriangle, CheckCircle2, ChevronDown, Clock3, Gauge,
  HeartPulse, Power, RefreshCw, Search, XCircle,
} from "lucide-react";
import { supabase, useAuth } from "@/lib/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  SOURCE_CATEGORY_LABELS, SOURCE_KIND_LABELS, friendlySourceError,
  normalizeSourceSearch, sourceFeedUrl, type SourceHealthSummary,
} from "@/lib/news-sources";
import {
  DASHBOARD_SOURCE_HEALTH_LABELS, averageLatencyMs,
  dashboardSourceHealthState, formatLatencyFa, formatRelativeFa,
  isProblemSourceHealth, recentSuccessRate, sourceHealthPriority,
  type DashboardSourceHealthState,
} from "@/lib/source-health";

interface Source {
  id: string; owner_id: string | null; owner_chat_id: string | null;
  name: string; category: string;
  language: string | null; kind: string; website: string | null;
  feed_url: string | null; status: string; reliability: number | null;
  active: boolean;
}
type HealthRow = SourceHealthSummary & { id: string; source_id: string };

const OPEN_SOURCES_KEY = "gmib-source-health-open-sources-v1";
const CATEGORIES = ["crypto", "forex", "stocks", "iranian", "economy", "commodities"];
const STATE_STYLES: Record<DashboardSourceHealthState, string> = {
  healthy: "border-emerald-600/40 bg-emerald-500/15 text-emerald-200",
  slow: "border-amber-600/40 bg-amber-500/15 text-amber-200",
  stale: "border-orange-600/40 bg-orange-500/15 text-orange-200",
  failed: "border-red-600/40 bg-red-500/15 text-red-200",
  dead: "border-red-600/50 bg-red-500/20 text-red-100",
  inactive: "border-purple-700/60 bg-purple-500/10 text-purple-200",
  unknown: "border-amber-600/40 bg-amber-500/15 text-amber-200",
};

function faNumber(value: number): string {
  return new Intl.NumberFormat("fa-IR").format(value);
}
function formatTehranDate(value: string | null | undefined): string {
  if (!value) return "ثبت نشده";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "نامشخص";
  return new Intl.DateTimeFormat("fa-IR", {
    timeZone: "Asia/Tehran", day: "numeric", month: "short",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(date);
}
function readStoredIds(): string[] | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(OPEN_SOURCES_KEY) ?? "null");
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string") : null;
  } catch { return null; }
}
function StateIcon({ state }: { state: DashboardSourceHealthState }) {
  const className = "h-5 w-5 shrink-0";
  if (state === "healthy") return <CheckCircle2 className={`${className} text-emerald-300`} aria-hidden="true" />;
  if (state === "failed" || state === "dead") return <XCircle className={`${className} text-red-300`} aria-hidden="true" />;
  if (state === "slow") return <Gauge className={`${className} text-amber-300`} aria-hidden="true" />;
  if (state === "stale" || state === "unknown") return <Clock3 className={`${className} text-orange-300`} aria-hidden="true" />;
  return <Power className={`${className} text-purple-300`} aria-hidden="true" />;
}

export default function HealthPage() {
  const { role, user } = useAuth();
  const isAdmin = role === "main_admin";
  const [sources, setSources] = useState<Source[]>([]);
  const [health, setHealth] = useState<HealthRow[]>([]);
  const [successHealth, setSuccessHealth] = useState<HealthRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [stateFilter, setStateFilter] = useState("all");
  const [scopeFilter, setScopeFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [sort, setSort] = useState("problem");
  const [openSourceIds, setOpenSourceIds] = useState<string[] | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const [sourceResult, healthResult, successResult] = await Promise.all([
      supabase.from("news_sources")
        .select("id,owner_id,owner_chat_id,name,category,language,kind,website,feed_url,status,reliability,active")
        .order("category, name"),
      supabase.from("source_health")
        .select("id,source_id,checked_at,ok,latency_ms,error")
        .order("checked_at", { ascending: false }).limit(2000),
      supabase.from("source_health")
        .select("id,source_id,checked_at,ok,latency_ms,error")
        .eq("ok", true).order("checked_at", { ascending: false }).limit(2000),
    ]);
    if (sourceResult.error || healthResult.error || successResult.error) {
      setLoadError("سلامت منابع بارگذاری نشد؛ اتصال را بررسی کنید و دوباره تلاش کنید.");
    }
    setSources(sourceResult.error ? [] : ((sourceResult.data as Source[]) ?? []));
    setHealth(healthResult.error ? [] : ((healthResult.data as HealthRow[]) ?? []));
    setSuccessHealth(successResult.error ? [] : ((successResult.data as HealthRow[]) ?? []));
    setNowMs(Date.now());
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (openSourceIds === null) setOpenSourceIds(readStoredIds() ?? []);
  }, [openSourceIds]);
  useEffect(() => {
    if (openSourceIds !== null) {
      try { window.localStorage.setItem(OPEN_SOURCES_KEY, JSON.stringify(openSourceIds)); }
      catch { /* optional */ }
    }
  }, [openSourceIds]);

  const historyBySource = useMemo(() => {
    const map = new Map<string, HealthRow[]>();
    for (const row of health) {
      const rows = map.get(row.source_id) ?? [];
      if (rows.length < 20) rows.push(row);
      map.set(row.source_id, rows);
    }
    return map;
  }, [health]);
  const latestBySource = useMemo(() => {
    const map = new Map<string, HealthRow>();
    for (const row of health) if (!map.has(row.source_id)) map.set(row.source_id, row);
    return map;
  }, [health]);
  const lastSuccessBySource = useMemo(() => {
    const map = new Map<string, HealthRow>();
    for (const row of successHealth) if (!map.has(row.source_id)) map.set(row.source_id, row);
    return map;
  }, [successHealth]);

  const decorated = useMemo(() => sources.map((source) => {
    const latest = latestBySource.get(source.id);
    const history = historyBySource.get(source.id) ?? [];
    return {
      source, latest, history,
      lastSuccess: lastSuccessBySource.get(source.id),
      state: dashboardSourceHealthState(source, latest, nowMs),
      successRate: recentSuccessRate(history),
      averageLatency: averageLatencyMs(history),
      scope: source.owner_chat_id !== null ? "mine"
        : source.owner_id === null ? "default"
          : source.owner_id === user?.id ? "mine" : "users",
    };
  }), [historyBySource, lastSuccessBySource, latestBySource, nowMs, sources, user]);

  const summary = useMemo(() => ({
    total: decorated.length,
    healthy: decorated.filter((item) => item.state === "healthy").length,
    problem: decorated.filter((item) => isProblemSourceHealth(item.state)).length,
    failed: decorated.filter((item) => ["failed", "dead"].includes(item.state)).length,
    slowOrStale: decorated.filter((item) => ["slow", "stale"].includes(item.state)).length,
  }), [decorated]);

  const visible = useMemo(() => {
    const normalized = normalizeSourceSearch(query);
    const filtered = decorated.filter((item) => {
      if (stateFilter === "problem" && !isProblemSourceHealth(item.state)) return false;
      if (stateFilter !== "all" && stateFilter !== "problem" && item.state !== stateFilter) return false;
      if (scopeFilter !== "all" && item.scope !== scopeFilter) return false;
      if (categoryFilter !== "all" && item.source.category !== categoryFilter) return false;
      if (!normalized) return true;
      return normalizeSourceSearch([
        item.source.name,
        SOURCE_CATEGORY_LABELS[item.source.category] ?? item.source.category,
        item.source.category, sourceFeedUrl(item.source) ?? "",
        DASHBOARD_SOURCE_HEALTH_LABELS[item.state], item.latest?.error ?? "",
      ].join(" ")).includes(normalized);
    });
    return [...filtered].sort((a, b) => {
      if (sort === "latest") return Date.parse(b.latest?.checked_at ?? "") - Date.parse(a.latest?.checked_at ?? "");
      if (sort === "slowest") return (b.latest?.latency_ms ?? -1) - (a.latest?.latency_ms ?? -1);
      if (sort === "success") return (a.successRate ?? 101) - (b.successRate ?? 101);
      if (sort === "name") return a.source.name.localeCompare(b.source.name, "fa");
      return sourceHealthPriority(a.state) - sourceHealthPriority(b.state) ||
        Date.parse(b.latest?.checked_at ?? "") - Date.parse(a.latest?.checked_at ?? "") ||
        a.source.name.localeCompare(b.source.name, "fa");
    });
  }, [categoryFilter, decorated, query, scopeFilter, sort, stateFilter]);

  const hasActiveFilter = Boolean(query.trim()) || stateFilter !== "all" ||
    scopeFilter !== "all" || categoryFilter !== "all";
  const clearFilters = () => {
    setQuery(""); setStateFilter("all"); setScopeFilter("all"); setCategoryFilter("all");
  };
  const toggleSource = (sourceId: string) => {
    setOpenSourceIds((current) => {
      const values = current ?? [];
      return values.includes(sourceId)
        ? values.filter((id) => id !== sourceId) : [...values, sourceId];
    });
  };

  return (
    <div dir="rtl" lang="fa">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="mb-1 flex items-center gap-2 text-2xl font-bold">
            <HeartPulse className="h-6 w-6 text-purple-300" aria-hidden="true" />
            سلامت منابع
          </h1>
          <p className="max-w-3xl text-sm leading-7 text-purple-300">
            آخرین بررسی هر منبع، سرعت پاسخ و خطاها را اینجا ببینید. منبع کند یعنی پاسخ
            آخرین بررسی حداقل ۵ ثانیه طول کشیده و بررسی قدیمی یعنی بیش از ۳۰ دقیقه از
            آخرین بررسی گذشته است.
          </p>
          <p className="mt-1 text-xs leading-6 text-purple-400">
            {isAdmin
              ? "به‌عنوان مدیر اصلی، منابع پیش‌فرض، شخصی، گروه‌ها/کانال‌ها و کاربران را می‌بینید."
              : "منابع پیش‌فرض GMIB، شخصی خودتان و گروه‌ها/کانال‌هایتان را می‌بینید؛ منابع دیگران نمایش داده نمی‌شوند."}
          </p>
        </div>
        <Button type="button" variant="outline"
          className="min-h-11 border-purple-700 text-purple-100 hover:bg-purple-800/40"
          onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`ml-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          تازه‌سازی
        </Button>
      </div>

      {loadError && (
        <Card className="mb-5 border-red-700/50 bg-red-950/40" role="alert">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="text-sm text-red-100">{loadError}</p>
            <Button type="button" className="min-h-11" onClick={() => void load()}>تلاش دوباره</Button>
          </CardContent>
        </Card>
      )}

      <section aria-label="خلاصه سلامت منابع" className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          ["همه منابع قابل مشاهده", summary.total, Activity],
          ["سالم", summary.healthy, CheckCircle2],
          ["نیازمند توجه", summary.problem, AlertTriangle],
          ["ناموفق یا از کار افتاده", summary.failed, XCircle],
          ["کند یا بررسی قدیمی", summary.slowOrStale, Gauge],
        ].map(([label, value, Icon]) => {
          const SummaryIcon = Icon as typeof Activity;
          return (
            <Card key={String(label)} className="border-purple-900/50 bg-[#1a1033]">
              <CardContent className="p-4">
                <SummaryIcon className="mb-2 h-5 w-5 text-purple-300" aria-hidden="true" />
                <div className="text-2xl font-bold">{faNumber(Number(value))}</div>
                <div className="mt-1 text-xs leading-5 text-purple-300">{String(label)}</div>
              </CardContent>
            </Card>
          );
        })}
      </section>

      <Card className="mb-5 border-purple-900/50 bg-[#1a1033]">
        <CardContent className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-5">
          <div className="space-y-2 xl:col-span-2">
            <Label htmlFor="health-search">جست‌وجو</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-purple-400" aria-hidden="true" />
              <Input id="health-search" value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="نام منبع، دسته، نشانی فید یا خطا"
                className="min-h-11 border-purple-800 bg-[#120a26] pr-10" />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="health-state">وضعیت</Label>
            <Select value={stateFilter} onValueChange={setStateFilter}>
              <SelectTrigger id="health-state" className="min-h-11 border-purple-800 bg-[#120a26]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">همه وضعیت‌ها</SelectItem>
                <SelectItem value="problem">فقط نیازمند توجه</SelectItem>
                <SelectItem value="healthy">سالم</SelectItem>
                <SelectItem value="slow">کند</SelectItem>
                <SelectItem value="stale">بررسی قدیمی</SelectItem>
                <SelectItem value="failed">آخرین بررسی ناموفق</SelectItem>
                <SelectItem value="dead">فید قدیمی از کار افتاده</SelectItem>
                <SelectItem value="unknown">بررسی نشده</SelectItem>
                <SelectItem value="inactive">خاموش</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="health-scope">نوع منبع</Label>
            <Select value={scopeFilter} onValueChange={setScopeFilter}>
              <SelectTrigger id="health-scope" className="min-h-11 border-purple-800 bg-[#120a26]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">همه منابع</SelectItem>
                <SelectItem value="default">پیش‌فرض GMIB</SelectItem>
                <SelectItem value="mine">شخصی و چت‌های من</SelectItem>
                {isAdmin && <SelectItem value="users">منابع کاربران</SelectItem>}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="health-category">دسته</Label>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger id="health-category" className="min-h-11 border-purple-800 bg-[#120a26]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">همه دسته‌ها</SelectItem>
                {CATEGORIES.map((category) => (
                  <SelectItem key={category} value={category}>{SOURCE_CATEGORY_LABELS[category]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="health-sort">مرتب‌سازی</Label>
            <Select value={sort} onValueChange={setSort}>
              <SelectTrigger id="health-sort" className="min-h-11 border-purple-800 bg-[#120a26]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="problem">مشکل‌دارها اول</SelectItem>
                <SelectItem value="latest">تازه‌ترین بررسی</SelectItem>
                <SelectItem value="slowest">کندترین پاسخ</SelectItem>
                <SelectItem value="success">کمترین موفقیت اخیر</SelectItem>
                <SelectItem value="name">نام منبع</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap items-end gap-2 xl:col-span-5">
            <Button type="button" variant="outline"
              className="min-h-11 border-purple-700 text-purple-100 hover:bg-purple-800/40"
              onClick={() => setOpenSourceIds(visible.map((item) => item.source.id))}
              disabled={visible.length === 0}>باز کردن همه</Button>
            <Button type="button" variant="outline"
              className="min-h-11 border-purple-700 text-purple-100 hover:bg-purple-800/40"
              onClick={() => setOpenSourceIds([])} disabled={visible.length === 0}>بستن همه</Button>
            {hasActiveFilter && (
              <Button type="button" variant="ghost" className="min-h-11 text-purple-200" onClick={clearFilters}>
                پاک‌کردن جست‌وجو و فیلترها
              </Button>
            )}
            <span className="mr-auto text-xs text-purple-400" aria-live="polite">
              {faNumber(visible.length)} منبع نمایش داده می‌شود
            </span>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <div className="py-12 text-center text-sm text-purple-300" role="status" aria-live="polite">
          در حال بارگذاری سلامت منابع…
        </div>
      ) : sources.length === 0 && !loadError ? (
        <Card className="border-purple-900/50 bg-[#1a1033]">
          <CardContent className="p-8 text-center">
            <HeartPulse className="mx-auto mb-3 h-8 w-8 text-purple-300" aria-hidden="true" />
            <h2 className="font-bold">منبعی برای نمایش نیست</h2>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-7 text-purple-300">
              هنوز منبع پیش‌فرض یا شخصی قابل مشاهده‌ای برای حساب شما ثبت نشده است.
            </p>
            <Button asChild className="mt-4 min-h-11">
              <Link href="/dashboard/sources">رفتن به منابع خبر</Link>
            </Button>
          </CardContent>
        </Card>
      ) : visible.length === 0 ? (
        <Card className="border-purple-900/50 bg-[#1a1033]">
          <CardContent className="p-8 text-center">
            <Search className="mx-auto mb-3 h-8 w-8 text-purple-300" aria-hidden="true" />
            <h2 className="font-bold">منبعی با این جست‌وجو و فیلترها پیدا نشد</h2>
            <Button type="button" className="mt-4 min-h-11" onClick={clearFilters}>
              پاک‌کردن جست‌وجو و فیلترها
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {visible.map((item) => {
            const { source, latest, state } = item;
            const isOpen = openSourceIds?.includes(source.id) ?? false;
            const detailsId = `source-health-details-${source.id}`;
            const scopeLabel = source.owner_chat_id !== null ? "منبع گروه/کانال"
              : item.scope === "default" ? "پیش‌فرض GMIB"
                : item.scope === "mine" ? "شخصی من" : "منبع کاربر";
            return (
              <Card key={source.id} className="overflow-hidden border-purple-900/50 bg-[#1a1033]">
                <button type="button"
                  className="flex min-h-16 w-full items-center gap-3 p-4 text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300"
                  aria-expanded={isOpen} aria-controls={detailsId}
                  aria-label={`${isOpen ? "بستن" : "باز کردن"} جزئیات سلامت منبع ${source.name}`}
                  onClick={() => toggleSource(source.id)}>
                  <StateIcon state={state} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold" dir="auto">{source.name}</span>
                    <span className="mt-1 block text-xs leading-5 text-purple-300">
                      {scopeLabel} · {SOURCE_CATEGORY_LABELS[source.category] ?? source.category} · آخرین بررسی {formatRelativeFa(latest?.checked_at, nowMs)}
                    </span>
                  </span>
                  <span className="hidden text-left text-xs leading-5 text-purple-300 sm:block">
                    <span className="block">زمان پاسخ</span>
                    <span className="font-semibold text-purple-100">{formatLatencyFa(latest?.latency_ms)}</span>
                  </span>
                  <Badge variant="outline" className={STATE_STYLES[state]}>
                    {DASHBOARD_SOURCE_HEALTH_LABELS[state]}
                  </Badge>
                  <ChevronDown className={`h-5 w-5 shrink-0 text-purple-300 transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                </button>
                {isOpen && (
                  <CardContent id={detailsId} className="border-t border-purple-900/50 p-4">
                    <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                      <div className="rounded-lg bg-[#120a26] p-3">
                        <dt className="text-xs text-purple-400">آخرین بررسی</dt>
                        <dd className="mt-1 font-semibold">{formatTehranDate(latest?.checked_at)}</dd>
                        <dd className="mt-1 text-xs text-purple-300">{formatRelativeFa(latest?.checked_at, nowMs)} · ساعت تهران</dd>
                      </div>
                      <div className="rounded-lg bg-[#120a26] p-3">
                        <dt className="text-xs text-purple-400">آخرین بررسی موفق</dt>
                        <dd className="mt-1 font-semibold">{formatTehranDate(item.lastSuccess?.checked_at)}</dd>
                        <dd className="mt-1 text-xs text-purple-300">{formatRelativeFa(item.lastSuccess?.checked_at, nowMs)}</dd>
                      </div>
                      <div className="rounded-lg bg-[#120a26] p-3">
                        <dt className="text-xs text-purple-400">زمان پاسخ آخرین بررسی</dt>
                        <dd className="mt-1 font-semibold">{formatLatencyFa(latest?.latency_ms)}</dd>
                        <dd className="mt-1 text-xs text-purple-300">میانگین اخیر: {formatLatencyFa(item.averageLatency)}</dd>
                      </div>
                      <div className="rounded-lg bg-[#120a26] p-3">
                        <dt className="text-xs text-purple-400">موفقیت بررسی‌های اخیر</dt>
                        <dd className="mt-1 font-semibold">
                          {item.successRate === null ? "داده کافی نیست" : `${faNumber(item.successRate)}٪`}
                        </dd>
                        <dd className="mt-1 text-xs text-purple-300">
                          از {faNumber(item.history.length)} بررسی نمایش‌داده‌شده
                        </dd>
                      </div>
                    </dl>
                    {latest && !latest.ok && (
                      <div className="mt-3 rounded-lg border border-red-700/40 bg-red-950/40 p-3" role="alert">
                        <div className="text-sm font-semibold text-red-100">خطای آخرین بررسی</div>
                        <p className="mt-1 text-sm leading-7 text-red-200">{friendlySourceError(latest.error)}</p>
                        {latest.error && friendlySourceError(latest.error) !== latest.error && (
                          <p className="mt-1 break-words text-xs text-red-300/80" dir="ltr" lang="en">{latest.error}</p>
                        )}
                      </div>
                    )}
                    <div className="mt-4 grid gap-2 text-xs leading-6 text-purple-300 sm:grid-cols-3">
                      <span>نوع: {SOURCE_KIND_LABELS[source.kind] ?? source.kind}</span>
                      <span>وضعیت منبع: {source.active ? "روشن" : "خاموش"}</span>
                      <span>قابلیت اعتماد ثبت‌شده: {source.reliability === null ? "ثبت نشده" : `${faNumber(source.reliability)} از ۵`}</span>
                    </div>
                    {sourceFeedUrl(source) && (
                      <p className="mt-2 break-all text-xs text-purple-400" dir="ltr" lang="en">{sourceFeedUrl(source)}</p>
                    )}
                    <h3 className="mb-2 mt-5 text-sm font-bold">بررسی‌های اخیر</h3>
                    {item.history.length === 0 ? (
                      <p className="text-sm text-purple-300">هنوز بررسی سلامت برای این منبع ثبت نشده است.</p>
                    ) : (
                      <ol className="divide-y divide-purple-900/40 rounded-lg border border-purple-900/50">
                        {item.history.slice(0, 8).map((row) => (
                          <li key={row.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
                            {row.ok
                              ? <CheckCircle2 className="h-4 w-4 text-emerald-300" aria-label="موفق" />
                              : <XCircle className="h-4 w-4 text-red-300" aria-label="ناموفق" />}
                            <span>{formatTehranDate(row.checked_at)}</span>
                            <span className="text-purple-400">{formatRelativeFa(row.checked_at, nowMs)}</span>
                            <span className="mr-auto font-semibold">{formatLatencyFa(row.latency_ms)}</span>
                            {!row.ok && <span className="w-full text-red-200">{friendlySourceError(row.error)}</span>}
                          </li>
                        ))}
                      </ol>
                    )}
                  </CardContent>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
