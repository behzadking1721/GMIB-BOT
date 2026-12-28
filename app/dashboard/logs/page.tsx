"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle, CheckCircle2, ChevronDown, Clock3, Layers3,
  LockKeyhole, RefreshCw, ScrollText, Search, XCircle,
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
import { formatRelativeFa } from "@/lib/source-health";
import {
  SYSTEM_LOG_LEVEL_LABELS, SYSTEM_LOG_SCOPE_LABELS, groupSystemLogs,
  normalizeSystemLogSearch, safeSystemLogMeta, sanitizeSystemLogMessage,
  systemLogGroupStorageId, systemLogScopeLabel,
  type SystemLogGroup, type SystemLogLevel, type SystemLogRow,
} from "@/lib/system-logs";

const OPEN_GROUPS_KEY = "gmib-system-log-open-groups-v1";
const LOG_LIMIT = 1000;
const RANGE_MS: Record<string, number | null> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
  all: null,
};
const RANGE_LABELS: Record<string, string> = {
  "24h": "۲۴ ساعت گذشته",
  "7d": "۷ روز گذشته",
  "30d": "۳۰ روز گذشته",
  all: "همه زمان‌ها",
};
const LEVEL_STYLES: Record<SystemLogLevel, string> = {
  error: "border-red-600/50 bg-red-500/15 text-red-100",
  warn: "border-amber-600/50 bg-amber-500/15 text-amber-100",
  info: "border-emerald-600/50 bg-emerald-500/15 text-emerald-100",
};

interface LogCounts {
  total: number;
  error: number;
  warn: number;
  info: number;
}

function faNumber(value: number): string {
  return new Intl.NumberFormat("fa-IR").format(value);
}
function formatTehranDate(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "نامشخص";
  return new Intl.DateTimeFormat("fa-IR", {
    timeZone: "Asia/Tehran", day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).format(date);
}
function readStoredIds(): string[] | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(OPEN_GROUPS_KEY) ?? "null");
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string") : null;
  } catch { return null; }
}
function LevelIcon({ level }: { level: SystemLogLevel }) {
  const className = "h-5 w-5 shrink-0";
  if (level === "error") return <XCircle className={`${className} text-red-300`} aria-hidden="true" />;
  if (level === "warn") return <AlertTriangle className={`${className} text-amber-300`} aria-hidden="true" />;
  return <CheckCircle2 className={`${className} text-emerald-300`} aria-hidden="true" />;
}

export default function LogsPage() {
  const { role } = useAuth();
  const isAdmin = role === "main_admin";
  const [logs, setLogs] = useState<SystemLogRow[]>([]);
  const [counts, setCounts] = useState<LogCounts>({ total: 0, error: 0, warn: 0, info: 0 });
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [range, setRange] = useState("7d");
  const [query, setQuery] = useState("");
  const [levelFilter, setLevelFilter] = useState("all");
  const [scopeFilter, setScopeFilter] = useState("all");
  const [sort, setSort] = useState("latest");
  const [openGroupIds, setOpenGroupIds] = useState<string[] | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const load = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setLoadError(null);
    const rangeMs = RANGE_MS[range];
    const since = rangeMs === null ? null : new Date(Date.now() - rangeMs).toISOString();

    const rowsQuery = () => {
      let request = supabase.from("system_logs")
        .select("id,level,scope,message,meta,created_at")
        .order("created_at", { ascending: false })
        .limit(LOG_LIMIT);
      if (since) request = request.gte("created_at", since);
      return request;
    };
    const countQuery = (level?: SystemLogLevel) => {
      let request = supabase.from("system_logs")
        .select("id", { count: "exact", head: true });
      if (since) request = request.gte("created_at", since);
      if (level) request = request.eq("level", level);
      return request;
    };

    const [rowsResult, totalResult, errorResult, warnResult, infoResult] = await Promise.all([
      rowsQuery(), countQuery(), countQuery("error"), countQuery("warn"), countQuery("info"),
    ]);
    const failed = [rowsResult, totalResult, errorResult, warnResult, infoResult]
      .some((result) => result.error);
    if (failed) {
      setLoadError("گزارش‌های سیستم بارگذاری نشد؛ اتصال را بررسی کنید و دوباره تلاش کنید.");
    }
    setLogs(rowsResult.error ? [] : ((rowsResult.data as SystemLogRow[]) ?? []));
    setCounts({
      total: totalResult.error ? 0 : totalResult.count ?? 0,
      error: errorResult.error ? 0 : errorResult.count ?? 0,
      warn: warnResult.error ? 0 : warnResult.count ?? 0,
      info: infoResult.error ? 0 : infoResult.count ?? 0,
    });
    setNowMs(Date.now());
    setLoading(false);
  }, [isAdmin, range]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (openGroupIds === null) setOpenGroupIds(readStoredIds() ?? []);
  }, [openGroupIds]);
  useEffect(() => {
    if (openGroupIds !== null) {
      try { window.localStorage.setItem(OPEN_GROUPS_KEY, JSON.stringify(openGroupIds)); }
      catch { /* optional */ }
    }
  }, [openGroupIds]);

  const groups = useMemo(() => groupSystemLogs(logs), [logs]);
  const repeatedGroups = groups.filter((group) => group.count > 1).length;
  const repeatedOccurrences = groups.reduce(
    (sum, group) => sum + Math.max(0, group.count - 1), 0,
  );
  const scopeOptions = useMemo(() => {
    const scopes = new Set([...Object.keys(SYSTEM_LOG_SCOPE_LABELS), ...logs.map((log) => log.scope)]);
    return Array.from(scopes).sort((a, b) =>
      systemLogScopeLabel(a).localeCompare(systemLogScopeLabel(b), "fa"));
  }, [logs]);

  const visible = useMemo(() => {
    const normalized = normalizeSystemLogSearch(query);
    const filtered = groups.filter((group) => {
      if (levelFilter === "problem" && group.level === "info") return false;
      if (levelFilter !== "all" && levelFilter !== "problem" && group.level !== levelFilter) return false;
      if (scopeFilter !== "all" && group.scope !== scopeFilter) return false;
      if (!normalized) return true;
      return normalizeSystemLogSearch([
        group.title, group.explanation, group.sampleMessage, group.scope,
        systemLogScopeLabel(group.scope), SYSTEM_LOG_LEVEL_LABELS[group.level],
      ].join(" ")).includes(normalized);
    });
    const severity = (group: SystemLogGroup) =>
      group.level === "error" ? 0 : group.level === "warn" ? 1 : 2;
    return [...filtered].sort((a, b) => {
      if (sort === "repeated") {
        return b.count - a.count || Date.parse(b.lastAt) - Date.parse(a.lastAt);
      }
      if (sort === "severity") {
        return severity(a) - severity(b) || b.count - a.count ||
          Date.parse(b.lastAt) - Date.parse(a.lastAt);
      }
      return Date.parse(b.lastAt) - Date.parse(a.lastAt) || b.count - a.count;
    });
  }, [groups, levelFilter, query, scopeFilter, sort]);

  const hasActiveFilter = Boolean(query.trim()) || levelFilter !== "all" || scopeFilter !== "all";
  const clearFilters = () => {
    setQuery(""); setLevelFilter("all"); setScopeFilter("all");
  };
  const toggleGroup = (group: SystemLogGroup) => {
    const id = systemLogGroupStorageId(group.key);
    setOpenGroupIds((current) => {
      const values = current ?? [];
      return values.includes(id) ? values.filter((item) => item !== id) : [...values, id];
    });
  };

  if (role === null) {
    return (
      <div dir="rtl" lang="fa" className="py-12 text-center text-sm text-purple-300"
        role="status" aria-live="polite">
        در حال بررسی دسترسی به گزارش‌های سیستم…
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div dir="rtl" lang="fa">
        <h1 className="mb-1 flex items-center gap-2 text-2xl font-bold">
          <ScrollText className="h-6 w-6 text-purple-300" aria-hidden="true" />
          گزارش‌های سیستم
        </h1>
        <Card className="mt-6 border-purple-900/50 bg-[#1a1033]">
          <CardContent className="p-8 text-center">
            <LockKeyhole className="mx-auto mb-3 h-8 w-8 text-purple-300" aria-hidden="true" />
            <h2 className="font-bold">این بخش فقط برای مدیر اصلی است</h2>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-7 text-purple-300">
              گزارش‌های عملیاتی می‌توانند وضعیت چت‌ها و کاربران دیگر را نشان دهند؛
              برای همین در حساب مدیر گروه نمایش داده نمی‌شوند. وضعیت منابع خودتان را
              در سلامت منابع ببینید.
            </p>
            <Button asChild className="mt-4 min-h-11">
              <Link href="/dashboard/health">رفتن به سلامت منابع</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div dir="rtl" lang="fa">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="mb-1 flex items-center gap-2 text-2xl font-bold">
            <ScrollText className="h-6 w-6 text-purple-300" aria-hidden="true" />
            گزارش‌های سیستم
          </h1>
          <p className="max-w-3xl text-sm leading-7 text-purple-300">
            خطاها، هشدارها و رویدادهای موفق GMIB اینجا گروه‌بندی می‌شوند تا تکرار یک
            مشکل صفحه را شلوغ نکند. این بخش فقط برای مدیر اصلی است و رمز، کد اتصال،
            ایمیل، شناسه کاربر و نام چت در آن نمایش داده نمی‌شود.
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

      <section aria-label="خلاصه گزارش‌های سیستم" className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          [`همه رویدادها در ${RANGE_LABELS[range]}`, counts.total, ScrollText],
          ["خطا", counts.error, XCircle],
          ["هشدار", counts.warn, AlertTriangle],
          ["موفق یا اطلاعی", counts.info, CheckCircle2],
          ["گروه تکراری در فهرست بارگذاری‌شده", repeatedGroups, Layers3],
        ].map(([label, value, Icon]) => {
          const SummaryIcon = Icon as typeof ScrollText;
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

      {counts.total > logs.length && !loadError && (
        <p className="mb-5 rounded-lg border border-amber-700/40 bg-amber-950/30 p-3 text-sm leading-7 text-amber-100" role="status">
          شمارش کارت‌های بالا دقیق است؛ برای گروه‌بندی، تازه‌ترین {faNumber(logs.length)} رویداد
          از {faNumber(counts.total)} رویداد این بازه بارگذاری شده است. بازه کوتاه‌تر،
          تصویر کامل‌تری از همان دوره می‌دهد.
        </p>
      )}

      <Card className="mb-5 border-purple-900/50 bg-[#1a1033]">
        <CardContent className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-5">
          <div className="space-y-2 xl:col-span-2">
            <Label htmlFor="logs-search">جست‌وجو</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-purple-400" aria-hidden="true" />
              <Input id="logs-search" value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="عنوان، بخش سیستم یا متن امن رویداد"
                className="min-h-11 border-purple-800 bg-[#120a26] pr-10" />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="logs-range">بازه زمانی</Label>
            <Select value={range} onValueChange={setRange}>
              <SelectTrigger id="logs-range" className="min-h-11 border-purple-800 bg-[#120a26]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="24h">۲۴ ساعت گذشته</SelectItem>
                <SelectItem value="7d">۷ روز گذشته</SelectItem>
                <SelectItem value="30d">۳۰ روز گذشته</SelectItem>
                <SelectItem value="all">همه زمان‌ها</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="logs-level">نوع رویداد</Label>
            <Select value={levelFilter} onValueChange={setLevelFilter}>
              <SelectTrigger id="logs-level" className="min-h-11 border-purple-800 bg-[#120a26]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">همه رویدادها</SelectItem>
                <SelectItem value="problem">فقط خطا و هشدار</SelectItem>
                <SelectItem value="error">خطا</SelectItem>
                <SelectItem value="warn">هشدار</SelectItem>
                <SelectItem value="info">موفق یا اطلاعی</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="logs-scope">بخش سیستم</Label>
            <Select value={scopeFilter} onValueChange={setScopeFilter}>
              <SelectTrigger id="logs-scope" className="min-h-11 border-purple-800 bg-[#120a26]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">همه بخش‌ها</SelectItem>
                {scopeOptions.map((scope) => (
                  <SelectItem key={scope} value={scope}>{systemLogScopeLabel(scope)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="logs-sort">مرتب‌سازی</Label>
            <Select value={sort} onValueChange={setSort}>
              <SelectTrigger id="logs-sort" className="min-h-11 border-purple-800 bg-[#120a26]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="latest">تازه‌ترین رویداد</SelectItem>
                <SelectItem value="repeated">پرتکرارترین‌ها</SelectItem>
                <SelectItem value="severity">خطاها و هشدارها اول</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap items-end gap-2 xl:col-span-4">
            <Button type="button" variant="outline"
              className="min-h-11 border-purple-700 text-purple-100 hover:bg-purple-800/40"
              onClick={() => setOpenGroupIds(visible.map((group) => systemLogGroupStorageId(group.key)))}
              disabled={visible.length === 0}>باز کردن همه</Button>
            <Button type="button" variant="outline"
              className="min-h-11 border-purple-700 text-purple-100 hover:bg-purple-800/40"
              onClick={() => setOpenGroupIds([])} disabled={visible.length === 0}>بستن همه</Button>
            {hasActiveFilter && (
              <Button type="button" variant="ghost" className="min-h-11 text-purple-200" onClick={clearFilters}>
                پاک‌کردن جست‌وجو و فیلترها
              </Button>
            )}
            <span className="mr-auto text-xs leading-6 text-purple-400" aria-live="polite">
              {faNumber(visible.length)} گروه از {faNumber(logs.length)} رویداد بارگذاری‌شده
              {repeatedOccurrences > 0 && ` · ${faNumber(repeatedOccurrences)} تکرار در گروه‌ها جمع شده است`}
            </span>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <div className="py-12 text-center text-sm text-purple-300" role="status" aria-live="polite">
          در حال بارگذاری گزارش‌های سیستم…
        </div>
      ) : logs.length === 0 && !loadError ? (
        <Card className="border-purple-900/50 bg-[#1a1033]">
          <CardContent className="p-8 text-center">
            <CheckCircle2 className="mx-auto mb-3 h-8 w-8 text-emerald-300" aria-hidden="true" />
            <h2 className="font-bold">در این بازه رویدادی ثبت نشده است</h2>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-7 text-purple-300">
              بازه زمانی بلندتری را انتخاب کنید یا بعداً دوباره بررسی کنید.
            </p>
          </CardContent>
        </Card>
      ) : visible.length === 0 ? (
        <Card className="border-purple-900/50 bg-[#1a1033]">
          <CardContent className="p-8 text-center">
            <Search className="mx-auto mb-3 h-8 w-8 text-purple-300" aria-hidden="true" />
            <h2 className="font-bold">رویدادی با این جست‌وجو و فیلترها پیدا نشد</h2>
            <Button type="button" className="mt-4 min-h-11" onClick={clearFilters}>
              پاک‌کردن جست‌وجو و فیلترها
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {visible.map((group) => {
            const storageId = systemLogGroupStorageId(group.key);
            const isOpen = openGroupIds?.includes(storageId) ?? false;
            const detailsId = `system-log-details-${storageId}`;
            return (
              <Card key={group.key} className="overflow-hidden border-purple-900/50 bg-[#1a1033]">
                <button type="button"
                  className="flex min-h-16 w-full items-center gap-3 p-4 text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300"
                  aria-expanded={isOpen} aria-controls={detailsId}
                  aria-label={`${isOpen ? "بستن" : "باز کردن"} جزئیات رویداد ${group.title}`}
                  onClick={() => toggleGroup(group)}>
                  <LevelIcon level={group.level} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold leading-7">{group.title}</span>
                    <span className="mt-1 block text-xs leading-5 text-purple-300">
                      {systemLogScopeLabel(group.scope)} · آخرین بار {formatRelativeFa(group.lastAt, nowMs)}
                      {group.count > 1 && ` · ${faNumber(group.count)} بار در فهرست بارگذاری‌شده`}
                    </span>
                  </span>
                  <Badge variant="outline" className={LEVEL_STYLES[group.level]}>
                    {SYSTEM_LOG_LEVEL_LABELS[group.level]}
                  </Badge>
                  <ChevronDown className={`h-5 w-5 shrink-0 text-purple-300 transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                </button>
                {isOpen && (
                  <CardContent id={detailsId} className="border-t border-purple-900/50 p-4">
                    <p className="text-sm leading-7 text-purple-200">{group.explanation}</p>
                    <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
                      <div className="rounded-lg bg-[#120a26] p-3">
                        <dt className="text-xs text-purple-400">تعداد در فهرست بارگذاری‌شده</dt>
                        <dd className="mt-1 font-semibold">{faNumber(group.count)} بار</dd>
                      </div>
                      <div className="rounded-lg bg-[#120a26] p-3">
                        <dt className="text-xs text-purple-400">نخستین بار در این گروه</dt>
                        <dd className="mt-1 font-semibold">{formatTehranDate(group.firstAt)}</dd>
                        <dd className="mt-1 text-xs text-purple-300">{formatRelativeFa(group.firstAt, nowMs)} · ساعت تهران</dd>
                      </div>
                      <div className="rounded-lg bg-[#120a26] p-3">
                        <dt className="text-xs text-purple-400">آخرین بار</dt>
                        <dd className="mt-1 font-semibold">{formatTehranDate(group.lastAt)}</dd>
                        <dd className="mt-1 text-xs text-purple-300">{formatRelativeFa(group.lastAt, nowMs)} · ساعت تهران</dd>
                      </div>
                    </dl>

                    <h3 className="mb-2 mt-5 text-sm font-bold">متن امن رویداد</h3>
                    <p className="break-words rounded-lg border border-purple-900/50 bg-[#120a26] p-3 text-xs leading-6 text-purple-200"
                      dir="auto" lang="en">
                      {group.sampleMessage}
                    </p>

                    <h3 className="mb-2 mt-5 flex items-center gap-2 text-sm font-bold">
                      <Clock3 className="h-4 w-4 text-purple-300" aria-hidden="true" />
                      رخدادهای اخیر این گروه
                    </h3>
                    <ol className="divide-y divide-purple-900/40 rounded-lg border border-purple-900/50">
                      {group.occurrences.slice(0, 8).map((log) => {
                        const safeMeta = safeSystemLogMeta(log.meta);
                        return (
                          <li key={log.id} className="px-3 py-3 text-xs leading-6">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold">{formatTehranDate(log.created_at)}</span>
                              <span className="text-purple-400">{formatRelativeFa(log.created_at, nowMs)}</span>
                              <span className="mr-auto text-purple-300">{systemLogScopeLabel(log.scope)}</span>
                            </div>
                            {sanitizeSystemLogMessage(log.message) !== group.sampleMessage && (
                              <p className="mt-1 break-words text-purple-300" dir="auto" lang="en">
                                {sanitizeSystemLogMessage(log.message)}
                              </p>
                            )}
                            {safeMeta.length > 0 && (
                              <dl className="mt-2 flex flex-wrap gap-2">
                                {safeMeta.map((item) => (
                                  <span key={item.label} className="rounded-full bg-purple-900/40 px-2 py-1 text-purple-100">
                                    {item.label}: {item.value}
                                  </span>
                                ))}
                              </dl>
                            )}
                          </li>
                        );
                      })}
                    </ol>
                    {group.count > 8 && (
                      <p className="mt-2 text-xs leading-6 text-purple-400">
                        فقط ۸ رخداد تازه‌تر این گروه نشان داده می‌شود؛ شمار کلی گروه در بالای کارت آمده است.
                      </p>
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
