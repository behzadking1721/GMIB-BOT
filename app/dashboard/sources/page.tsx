"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ChevronDown,
  FlaskConical,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { isDemoMode, isReadOnlyPreview, supabase, useAuth } from "@/lib/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { MARKET_IDENTITY, type Market } from "@/lib/market-theme";
import {
  SOURCE_CATEGORY_LABELS,
  SOURCE_HEALTH_LABELS,
  SOURCE_KIND_LABELS,
  SOURCE_STATUS_LABELS,
  friendlySourceError,
  isKnownDeadSource,
  normalizeSourceSearch,
  sourceFeedUrl,
  sourceHealthState,
  validateSourceForm,
  type SourceHealthState,
  type SourceHealthSummary,
} from "@/lib/news-sources";

interface Source {
  id: string;
  owner_id: string | null;
  owner_chat_id: string | null;
  feed_format?: string | null;
  name: string;
  category: string;
  language: string;
  kind: string;
  website: string | null;
  feed_url: string | null;
  status: string;
  reliability: number;
  active: boolean;
}
interface Chat {
  id: string; title: string; type: string; is_active: boolean;
  source_selection_mode?: string | null;
}
interface ChatSource { chat_id: string; source_id: string; enabled: boolean }
type Health = SourceHealthSummary & { source_id: string };

const CATEGORIES = ["crypto", "forex", "stocks", "iranian", "economy", "commodities"];
const EMPTY = { name: "", category: "crypto", language: "en", feedUrl: "", scope: "own" };
const OPEN_SECTIONS_KEY = "gmib-news-sources-open-sections-v1";
const OPEN_SOURCES_KEY = "gmib-news-sources-open-sources-v1";

const HEALTH_STYLES: Record<SourceHealthState, string> = {
  healthy: "border-emerald-600/40 bg-emerald-500/15 text-emerald-200",
  failed: "border-red-600/40 bg-red-500/15 text-red-200",
  dead: "border-red-600/50 bg-red-500/20 text-red-100",
  inactive: "border-purple-700/60 bg-purple-500/10 text-purple-200",
  unknown: "border-amber-600/40 bg-amber-500/15 text-amber-200",
};

function formatTehranDate(value: string | null | undefined): string {
  if (!value) return "ثبت نشده";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "نامشخص";
  return new Intl.DateTimeFormat("fa-IR", {
    timeZone: "Asia/Tehran",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

function chatTypeLabel(type: string): string {
  return type === "channel" ? "کانال" : type === "private" ? "چت خصوصی" : "گروه";
}

function readStoredIds(key: string): string[] | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) ?? "null");
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : null;
  } catch {
    return null;
  }
}

export default function SourcesPage() {
  const { role, user, session } = useAuth();
  const isAdmin = role === "main_admin";
  const [sources, setSources] = useState<Source[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [selections, setSelections] = useState<ChatSource[]>([]);
  const [health, setHealth] = useState<Health[]>([]);
  const [successHealth, setSuccessHealth] = useState<Health[]>([]);
  const [selectedChatId, setSelectedChatId] = useState("");
  const [form, setForm] = useState({ ...EMPTY });
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [scopeFilter, setScopeFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [healthFilter, setHealthFilter] = useState("all");
  const [openSections, setOpenSections] = useState<string[] | null>(null);
  const [openSourceIds, setOpenSourceIds] = useState<string[] | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setHealthError(null);
    const [sourceResult, chatResult, selectionResult, healthResult, successResult] =
      await Promise.all([
        supabase.from("news_sources").select("*").order("category, name"),
        supabase.from("chats").select("id,title,type,is_active,source_selection_mode").neq("type", "private").order("created_at", { ascending: false }),
        supabase.from("chat_sources").select("chat_id,source_id,enabled"),
        supabase
          .from("source_health")
          .select("source_id,checked_at,ok,latency_ms,error")
          .order("checked_at", { ascending: false })
          .limit(500),
        supabase
          .from("source_health")
          .select("source_id,checked_at,ok,latency_ms,error")
          .eq("ok", true)
          .order("checked_at", { ascending: false })
          .limit(500),
      ]);
    const firstError = sourceResult.error ?? chatResult.error ?? selectionResult.error;
    if (firstError) setLoadError(firstError.message);
    if (healthResult.error || successResult.error) {
      setHealthError("وضعیت سلامت منابع بارگذاری نشد؛ خود منابع و انتخاب‌ها همچنان در دسترس‌اند.");
    }
    setSources((sourceResult.data as Source[]) ?? []);
    const nextChats = (chatResult.data as Chat[]) ?? [];
    setChats(nextChats);
    setSelectedChatId((current) =>
      nextChats.some((chat) => chat.id === current) ? current : nextChats[0]?.id || "",
    );
    setSelections((selectionResult.data as ChatSource[]) ?? []);
    setHealth(healthResult.error ? [] : ((healthResult.data as Health[]) ?? []));
    setSuccessHealth(successResult.error ? [] : ((successResult.data as Health[]) ?? []));
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (openSections === null) {
      setOpenSections(readStoredIds(OPEN_SECTIONS_KEY) ?? ["selection", "mine", "defaults"]);
    }
    if (openSourceIds === null) setOpenSourceIds(readStoredIds(OPEN_SOURCES_KEY) ?? []);
  }, [openSections, openSourceIds]);

  useEffect(() => {
    if (openSections !== null) {
      try { window.localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify(openSections)); } catch { /* optional */ }
    }
  }, [openSections]);
  useEffect(() => {
    if (openSourceIds !== null) {
      try { window.localStorage.setItem(OPEN_SOURCES_KEY, JSON.stringify(openSourceIds)); } catch { /* optional */ }
    }
  }, [openSourceIds]);

  const latestHealth = useMemo(() => {
    const map = new Map<string, Health>();
    for (const row of health) if (!map.has(row.source_id)) map.set(row.source_id, row);
    return map;
  }, [health]);
  const lastSuccess = useMemo(() => {
    const map = new Map<string, Health>();
    for (const row of successHealth) if (!map.has(row.source_id)) map.set(row.source_id, row);
    return map;
  }, [successHealth]);

  const ownSources = useMemo(
    () => sources.filter((source) =>
      (user && source.owner_id === user.id) ||
      (!isAdmin && source.owner_chat_id !== null)),
    [sources, user, isAdmin],
  );
  const defaultSources = useMemo(
    () => sources.filter((source) => source.owner_id === null && source.owner_chat_id === null),
    [sources],
  );
  const otherSources = useMemo(
    () => isAdmin
      ? sources.filter((source) =>
          source.owner_chat_id !== null ||
          (source.owner_id !== null && source.owner_id !== user?.id))
      : [],
    [sources, isAdmin, user],
  );

  const matchesFilters = useCallback((source: Source) => {
    if (scopeFilter === "mine" &&
        source.owner_id !== user?.id && source.owner_chat_id === null) return false;
    if (scopeFilter === "default" &&
        (source.owner_id !== null || source.owner_chat_id !== null)) return false;
    if (scopeFilter === "users" &&
        source.owner_chat_id === null &&
        (source.owner_id === null || source.owner_id === user?.id)) return false;
    if (categoryFilter !== "all" && source.category !== categoryFilter) return false;
    const state = sourceHealthState(source, latestHealth.get(source.id));
    if (healthFilter === "healthy" && state !== "healthy") return false;
    if (healthFilter === "problem" && !["failed", "dead"].includes(state)) return false;
    if (healthFilter === "inactive" && state !== "inactive") return false;
    if (healthFilter === "unknown" && state !== "unknown") return false;
    const normalized = normalizeSourceSearch(query);
    if (!normalized) return true;
    return normalizeSourceSearch([
      source.name,
      SOURCE_CATEGORY_LABELS[source.category] ?? source.category,
      source.category,
      sourceFeedUrl(source) ?? "",
      SOURCE_HEALTH_LABELS[state],
    ].join(" ")).includes(normalized);
  }, [categoryFilter, healthFilter, latestHealth, query, scopeFilter, user]);

  const visibleOwn = ownSources.filter(matchesFilters);
  const visibleDefaults = defaultSources.filter(matchesFilters);
  const visibleOther = otherSources.filter(matchesFilters);
  const hasActiveFilter = Boolean(query.trim()) || scopeFilter !== "all" ||
    categoryFilter !== "all" || healthFilter !== "all";

  const chatSelections = useMemo(
    () => selections.filter((selection) => selection.chat_id === selectedChatId),
    [selections, selectedChatId],
  );
  const selectedChatForMode = chats.find((chat) => chat.id === selectedChatId);
  const additiveMode = chatSelections.length > 0 &&
    selectedChatForMode?.source_selection_mode === "additive";
  const explicitMode = chatSelections.length > 0 && !additiveMode;
  const effectiveIds = useMemo(() => {
    const usableRss = sources.filter(
      (source) => source.active && source.kind === "rss" && !isKnownDeadSource(source),
    );
    const defaults = usableRss.filter(
      (source) => source.owner_id === null && source.owner_chat_id === null,
    );
    if (!chatSelections.length) return new Set(defaults.map((source) => source.id));
    const enabled = new Set(
      chatSelections.filter((selection) => selection.enabled).map((selection) => selection.source_id),
    );
    const selected = usableRss.filter((source) => enabled.has(source.id));
    return new Set((additiveMode ? [...defaults, ...selected] : selected).map((source) => source.id));
  }, [sources, chatSelections, additiveMode]);

  const selectableSources = sources.filter(
    (source) => source.kind === "rss" &&
      ((source.owner_id === null && source.owner_chat_id === null) ||
        source.owner_id === user?.id ||
        source.owner_chat_id === selectedChatId ||
        (isAdmin && source.owner_chat_id === null)) &&
      matchesFilters(source),
  );
  const selectedChat = chats.find((chat) => chat.id === selectedChatId);
  const deadActiveSources = sources.filter((source) => source.active && isKnownDeadSource(source));
  const healthyCount = sources.filter(
    (source) => sourceHealthState(source, latestHealth.get(source.id)) === "healthy",
  ).length;
  const problemCount = sources.filter((source) =>
    ["failed", "dead"].includes(sourceHealthState(source, latestHealth.get(source.id))),
  ).length;

  const toggleSection = (section: string) => {
    setOpenSections((current) => {
      const values = current ?? [];
      return values.includes(section)
        ? values.filter((value) => value !== section)
        : [...values, section];
    });
  };
  const toggleSourceDetails = (sourceId: string) => {
    setOpenSourceIds((current) => {
      const values = current ?? [];
      return values.includes(sourceId)
        ? values.filter((value) => value !== sourceId)
        : [...values, sourceId];
    });
  };

  const callSourceFunction = async (action: "validate" | "create") => {
    if (isReadOnlyPreview || busyKey) return;
    const validationError = validateSourceForm(form.name, form.feedUrl);
    if (validationError) { setError(validationError); return; }
    const duplicate = sources.some((source) =>
      normalizeSourceSearch(sourceFeedUrl(source) ?? "") ===
        normalizeSourceSearch(form.feedUrl.trim()),
    );
    if (action === "create" && duplicate) {
      setError("همین نشانی خوراک قبلاً در منابع شما یا منابع پیش‌فرض ثبت شده است.");
      return;
    }
    setBusyKey(action);
    setError(null);
    setNotice(null);
    try {
      if (isDemoMode) {
        if (action === "validate") {
          setNotice("حالت نمایشی: فید واقعاً بررسی نشد و به منبع بیرونی وصل نشدیم.");
          return;
        }
        const { error: insertError } = await supabase.from("news_sources").insert({
          owner_id: form.scope === "global" ? null : user?.id ?? null,
          name: form.name.trim(),
          category: form.category,
          language: form.language,
          kind: "rss",
          website: form.feedUrl.trim(),
          feed_url: form.feedUrl.trim(),
          status: "green",
          reliability: 3,
          active: true,
        });
        if (insertError) throw new Error(insertError.message);
        setForm({ ...EMPTY });
        setNotice("منبع نمایشی فقط در همین مرورگر اضافه شد.");
        await load();
        return;
      }
      if (!session?.access_token) throw new Error("برای افزودن منبع دوباره وارد حساب شوید.");
      const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/source-validate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action,
          scope: isAdmin ? form.scope : "own",
          name: form.name.trim(),
          category: form.category,
          language: form.language,
          feed_url: form.feedUrl.trim(),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(friendlySourceError(payload.message ?? `درخواست منبع ناموفق بود (${response.status}).`));
      }
      const samples = Array.isArray(payload.sample_titles) && payload.sample_titles.length
        ? ` تازه‌ترین خبر: ${payload.sample_titles[0]}`
        : "";
      setNotice(action === "validate"
        ? `فید کار می‌کند؛ ${Number(payload.item_count ?? 0).toLocaleString("fa-IR")} خبر پیدا شد.${samples}`
        : `منبع بررسی و اضافه شد؛ ${Number(payload.item_count ?? 0).toLocaleString("fa-IR")} خبر پیدا شد.${samples}`);
      if (action === "create") {
        setForm({ ...EMPTY });
        await load();
      }
    } catch (caught) {
      setError(friendlySourceError(caught instanceof Error ? caught.message : "درخواست منبع ناموفق بود."));
    } finally {
      setBusyKey(null);
    }
  };

  const canManage = (source: Source) => isAdmin ||
    Boolean(user && source.owner_id === user.id) ||
    Boolean(source.owner_chat_id && chats.some((chat) => chat.id === source.owner_chat_id));
  const toggleSource = async (source: Source) => {
    if (isReadOnlyPreview || busyKey || !canManage(source)) return;
    if (!source.active && isKnownDeadSource(source)) {
      setError("این فید قدیمی از کار افتاده و دوباره فعال نمی‌شود؛ منبع جایگزین اضافه کنید.");
      return;
    }
    if (source.active && !window.confirm(
      `منبع «${source.name}» خاموش شود؟ حذف نمی‌شود و بعداً می‌توانید دوباره روشنش کنید.`,
    )) return;
    setBusyKey(`toggle-${source.id}`);
    setError(null);
    const { error: updateError } = await supabase
      .from("news_sources")
      .update({ active: !source.active })
      .eq("id", source.id);
    if (updateError) setError(friendlySourceError(updateError.message));
    else setNotice(source.active ? `«${source.name}» خاموش شد.` : `«${source.name}» روشن شد.`);
    await load();
    setBusyKey(null);
  };

  const saveSelection = async (source: Source, checked: boolean) => {
    if (isReadOnlyPreview || !selectedChatId || busyKey) return;
    if (checked && (!source.active || isKnownDeadSource(source))) return;
    setBusyKey(`selection-${source.id}`);
    setError(null);
    try {
      const next = new Set(effectiveIds);
      if (checked) next.add(source.id); else next.delete(source.id);
      const { error: deleteError } = await supabase
        .from("chat_sources")
        .delete()
        .eq("chat_id", selectedChatId);
      if (deleteError) throw new Error(deleteError.message);
      const rows = next.size
        ? Array.from(next).map((sourceId) => ({
            chat_id: selectedChatId,
            source_id: sourceId,
            enabled: true,
          }))
        : [{ chat_id: selectedChatId, source_id: source.id, enabled: false }];
      const { error: insertError } = await supabase.from("chat_sources").insert(rows);
      if (insertError) throw new Error(insertError.message);
      const { error: modeError } = await supabase.from("chats")
        .update({ source_selection_mode: "explicit" })
        .eq("id", selectedChatId);
      if (modeError) throw new Error(modeError.message);
      setNotice("انتخاب منابع این چت ذخیره شد؛ از حالا انتخاب اختصاصی دارد.");
      await load();
    } catch (caught) {
      setError(friendlySourceError(
        caught instanceof Error ? caught.message : "انتخاب منابع ذخیره نشد.",
      ));
      await load();
    } finally {
      setBusyKey(null);
    }
  };

  const resetSelection = async () => {
    if (isReadOnlyPreview || !selectedChatId || busyKey) return;
    if (!window.confirm("انتخاب اختصاصی این چت پاک شود و به منابع پیش‌فرض GMIB برگردد؟")) return;
    setBusyKey("reset-selection");
    const { error: deleteError } = await supabase
      .from("chat_sources")
      .delete()
      .eq("chat_id", selectedChatId);
    const { error: modeError } = deleteError ? { error: null } : await supabase
      .from("chats")
      .update({ source_selection_mode: "explicit" })
      .eq("id", selectedChatId);
    if (deleteError || modeError) {
      setError(friendlySourceError((deleteError ?? modeError)?.message ?? "بازنشانی انجام نشد."));
    }
    else setNotice("این چت دوباره از منابع پیش‌فرض فعال GMIB استفاده می‌کند.");
    await load();
    setBusyKey(null);
  };

  const collectNow = async () => {
    if (isReadOnlyPreview || !isAdmin || busyKey) return;
    if (isDemoMode) {
      setNotice("حالت نمایشی: جمع‌آوری خبر شبیه‌سازی شد و منبع بیرونی بررسی نشد.");
      return;
    }
    setBusyKey("collect");
    setError(null);
    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/news-collector`, {
        method: "POST",
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`جمع‌آوری خبر ناموفق بود (${response.status}).`);
      setNotice(
        `بررسی منابع تمام شد؛ ${Number(payload.sources_checked ?? 0).toLocaleString("fa-IR")} منبع بررسی و ` +
        `${Number(payload.collected ?? 0).toLocaleString("fa-IR")} خبر تازه ثبت شد.`,
      );
      await load();
    } catch (caught) {
      setError(friendlySourceError(caught instanceof Error ? caught.message : "جمع‌آوری خبر ناموفق بود."));
    } finally {
      setBusyKey(null);
    }
  };

  const renderSource = (source: Source) => {
    const latest = latestHealth.get(source.id);
    const success = lastSuccess.get(source.id);
    const state = sourceHealthState(source, latest);
    const isOpen = (openSourceIds ?? []).includes(source.id);
    const detailsId = `source-details-${source.id}`;
    const scopeLabel = source.owner_chat_id !== null
      ? "منبع گروه/کانال"
      : source.owner_id === null
        ? "پیش‌فرض GMIB"
        : source.owner_id === user?.id ? "شخصی شما" : "منبع کاربر";
    return (
      <div key={source.id} className="px-3 py-3 sm:px-4">
        <div className="flex items-start gap-3">
          <button
            type="button"
            aria-expanded={isOpen}
            aria-controls={detailsId}
            onClick={() => toggleSourceDetails(source.id)}
            className="min-h-11 min-w-0 flex-1 rounded-lg text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300"
          >
            <span className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 truncate text-sm font-semibold" dir="auto">
                {MARKET_IDENTITY[source.category as Market]
                  ? <span aria-hidden="true">{MARKET_IDENTITY[source.category as Market].square} </span>
                  : null}
                {source.name}
              </span>
              <Badge className={`border ${HEALTH_STYLES[state]}`}>{SOURCE_HEALTH_LABELS[state]}</Badge>
              <Badge className="border border-purple-700/60 text-purple-200">{scopeLabel}</Badge>
            </span>
            <span className="mt-1 block text-xs leading-5 text-purple-300">
              {SOURCE_CATEGORY_LABELS[source.category] ?? source.category} · {SOURCE_KIND_LABELS[source.kind] ?? source.kind}
              {latest
                ? ` · آخرین بررسی ${formatTehranDate(latest.checked_at)}`
                : " · هنوز بررسی سلامت ثبت نشده"}
            </span>
          </button>
          <ChevronDown
            aria-hidden="true"
            className={`mt-3 h-5 w-5 shrink-0 text-purple-300 transition-transform ${isOpen ? "rotate-180" : ""}`}
          />
          <div className="flex shrink-0 flex-col items-center gap-1">
            <Switch
              checked={source.active}
              onCheckedChange={() => void toggleSource(source)}
              disabled={!canManage(source) || isReadOnlyPreview || busyKey !== null ||
                (!source.active && isKnownDeadSource(source))}
              aria-label={`فعال بودن منبع ${source.name}`}
              className="min-h-6"
            />
            <span className="text-[11px] text-purple-300">{source.active ? "روشن" : "خاموش"}</span>
          </div>
        </div>
        {isOpen && (
          <div id={detailsId} role="region" aria-label={`جزئیات ${source.name}`} className="mt-3 space-y-2 rounded-xl bg-purple-950/35 p-3 text-xs leading-6 text-purple-200">
            <p>
              وضعیت کلی: {SOURCE_STATUS_LABELS[source.status] ?? source.status} · اعتبار{" "}
              {source.reliability.toLocaleString("fa-IR")} از ۵ · زبان {source.language === "fa" ? "فارسی" : "انگلیسی"}
            </p>
            <p>آخرین بررسی موفق: {formatTehranDate(success?.checked_at)}</p>
            {latest?.latency_ms != null && (
              <p>زمان پاسخ آخرین بررسی: {latest.latency_ms.toLocaleString("fa-IR")} میلی‌ثانیه</p>
            )}
            {latest && !latest.ok && (
              <p role="alert" className="text-red-200">خطا: {friendlySourceError(latest.error)}</p>
            )}
            {isKnownDeadSource(source) && (
              <p className="text-red-100">
                فید عمومی قدیمی Reuters دیگر پاسخ معتبر نمی‌دهد؛ GMIB آن را در انتخاب گزارش‌ها حساب نمی‌کند.
              </p>
            )}
            {sourceFeedUrl(source) && (
              <p className="break-all text-purple-400" dir="ltr">{sourceFeedUrl(source)}</p>
            )}
            {!canManage(source) && <p>این منبع پیش‌فرض است و فقط مدیر اصلی می‌تواند روشن یا خاموشش کند.</p>}
            {canManage(source) && <p>خاموش‌کردن منبع برگشت‌پذیر است؛ از این صفحه حذف دائمی انجام نمی‌شود.</p>}
          </div>
        )}
      </div>
    );
  };

  const renderSection = (
    id: string,
    title: string,
    description: string,
    items: Source[],
    total: number,
    emptyText: string,
  ) => {
    const isOpen = (openSections ?? []).includes(id);
    const regionId = `sources-section-${id}`;
    return (
      <Card className="mb-5 border-purple-900/50 bg-[#1a1033]">
        <CardHeader className="p-0">
          <button
            type="button"
            aria-expanded={isOpen}
            aria-controls={regionId}
            onClick={() => toggleSection(id)}
            className="flex min-h-14 w-full items-center gap-3 rounded-t-xl px-4 py-3 text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-300"
          >
            <span className="min-w-0 flex-1">
              <CardTitle className="text-base">{title}</CardTitle>
              <span className="mt-1 block text-xs leading-5 text-purple-300">{description}</span>
            </span>
            <Badge className="border border-purple-700 text-purple-100">
              {items.length.toLocaleString("fa-IR")}{hasActiveFilter ? ` از ${total.toLocaleString("fa-IR")}` : ""}
            </Badge>
            <ChevronDown aria-hidden="true" className={`h-5 w-5 shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} />
          </button>
        </CardHeader>
        {isOpen && (
          <CardContent id={regionId} role="region" aria-label={title} className="p-0">
            <div className="divide-y divide-purple-900/40">
              {items.map(renderSource)}
              {!loading && items.length === 0 && (
                <div className="px-4 py-8 text-center text-sm leading-6 text-purple-300">
                  {hasActiveFilter ? "با این جست‌وجو و فیلتر منبعی پیدا نشد." : emptyText}
                </div>
              )}
            </div>
          </CardContent>
        )}
      </Card>
    );
  };

  const selectionOpen = (openSections ?? []).includes("selection");
  const addOpen = (openSections ?? []).includes("add");

  return (
    <div dir="rtl" lang="fa">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">منابع خبر</h1>
        {isAdmin && (
          <Button
            variant="outline"
            size="sm"
            className="min-h-11 border-purple-700 text-purple-200"
            onClick={() => void collectNow()}
            disabled={isReadOnlyPreview || busyKey !== null}
          >
            <RefreshCw className={`ml-2 h-4 w-4 ${busyKey === "collect" ? "animate-spin" : ""}`} aria-hidden="true" />
            {isDemoMode ? "شبیه‌سازی بررسی" : "بررسی منابع الان"}
          </Button>
        )}
      </div>
      <p className="mb-5 text-sm leading-7 text-purple-300">
        منبع شخصی شما فقط برای حساب خودتان است. برای هر گروه یا کانال جداگانه انتخاب کنید کدام
        منابع خبرش را تأمین کنند؛ تغییر یک چت روی چت‌های دیگر اثر نمی‌گذارد.
      </p>

      {loadError && (
        <div role="alert" className="mb-4 rounded-xl border border-red-700/50 bg-red-950/40 p-4 text-sm leading-6 text-red-100">
          <p className="font-semibold">منابع خبر بارگذاری نشدند.</p>
          <p className="mt-1 text-red-200">{friendlySourceError(loadError)}</p>
          <Button size="sm" variant="outline" className="mt-3 min-h-11 border-red-400/60 text-red-100" onClick={() => void load()}>
            تلاش دوباره
          </Button>
        </div>
      )}
      {healthError && <p role="alert" className="mb-4 text-sm leading-6 text-amber-200">{healthError}</p>}
      {error && <p role="alert" className="mb-4 text-sm leading-6 text-red-300">{error}</p>}
      {notice && <p role="status" className="mb-4 text-sm leading-6 text-emerald-300">{notice}</p>}
      {isReadOnlyPreview && <p className="mb-4 text-sm text-purple-300">پیش‌نمایش فقط‌خواندنی است؛ تغییر منابع غیرفعال است.</p>}
      {deadActiveSources.length > 0 && (
        <div role="alert" className="mb-5 rounded-xl border border-red-700/50 bg-red-950/35 p-4 text-sm leading-7 text-red-100">
          فید قدیمی Reuters از کار افتاده است. GMIB دیگر آن را منبع مؤثر گزارش‌ها حساب نمی‌کند
          {isAdmin ? "؛ برای تمیز ماندن فهرست، کلیدش را خاموش کنید." : "."}
        </div>
      )}

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["همه منابع قابل مشاهده", sources.length],
          ["منابع شخصی شما", ownSources.length],
          ["سالم در آخرین بررسی", healthyCount],
          ["دارای مشکل", problemCount],
        ].map(([label, value]) => (
          <Card key={label} className="border-purple-900/50 bg-[#1a1033]">
            <CardContent className="p-4">
              <div className="text-2xl font-bold">{Number(value).toLocaleString("fa-IR")}</div>
              <div className="mt-1 text-xs leading-5 text-purple-300">{label}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="mb-5 border-purple-900/50 bg-[#1a1033]">
        <CardContent className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-5">
          <div className="space-y-1 xl:col-span-2">
            <Label htmlFor="source-search" className="text-xs">جست‌وجو</Label>
            <div className="relative">
              <Search aria-hidden="true" className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-purple-400" />
              <Input
                id="source-search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="min-h-11 border-purple-800 bg-[#241546] pr-10"
                placeholder="نام منبع، دسته یا نشانی فید"
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">نوع منبع</Label>
            <Select value={scopeFilter} onValueChange={setScopeFilter}>
              <SelectTrigger className="min-h-11 border-purple-800 bg-[#241546]"><SelectValue /></SelectTrigger>
              <SelectContent className="border-purple-800 bg-[#241546]">
                <SelectItem value="all">همه</SelectItem>
                <SelectItem value="mine">شخصی من</SelectItem>
                <SelectItem value="default">پیش‌فرض GMIB</SelectItem>
                {isAdmin && <SelectItem value="users">منابع کاربران</SelectItem>}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">دسته</Label>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="min-h-11 border-purple-800 bg-[#241546]"><SelectValue /></SelectTrigger>
              <SelectContent className="border-purple-800 bg-[#241546]">
                <SelectItem value="all">همه دسته‌ها</SelectItem>
                {CATEGORIES.map((category) => (
                  <SelectItem key={category} value={category}>{SOURCE_CATEGORY_LABELS[category]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">سلامت</Label>
            <Select value={healthFilter} onValueChange={setHealthFilter}>
              <SelectTrigger className="min-h-11 border-purple-800 bg-[#241546]"><SelectValue /></SelectTrigger>
              <SelectContent className="border-purple-800 bg-[#241546]">
                <SelectItem value="all">همه وضعیت‌ها</SelectItem>
                <SelectItem value="healthy">سالم</SelectItem>
                <SelectItem value="problem">دارای مشکل</SelectItem>
                <SelectItem value="inactive">خاموش</SelectItem>
                <SelectItem value="unknown">بررسی‌نشده</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {hasActiveFilter && (
            <Button
              variant="outline"
              className="min-h-11 border-purple-700 text-purple-200 md:col-span-2 xl:col-span-5"
              onClick={() => {
                setQuery("");
                setScopeFilter("all");
                setCategoryFilter("all");
                setHealthFilter("all");
              }}
            >
              پاک‌کردن جست‌وجو و فیلترها
            </Button>
          )}
        </CardContent>
      </Card>

      {!isReadOnlyPreview && (
        <Card className="mb-5 border-purple-900/50 bg-[#1a1033]">
          <CardHeader className="p-0">
            <button
              type="button"
              aria-expanded={addOpen}
              aria-controls="add-source-region"
              onClick={() => toggleSection("add")}
              className="flex min-h-14 w-full items-center gap-3 rounded-t-xl px-4 py-3 text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-300"
            >
              <span className="min-w-0 flex-1">
                <CardTitle className="text-base">افزودن منبع خبر</CardTitle>
                <span className="mt-1 block text-xs leading-5 text-purple-300">
                  اول فید را آزمایش کنید؛ فقط نشانی عمومی HTTPS پذیرفته می‌شود.
                </span>
              </span>
              <ChevronDown aria-hidden="true" className={`h-5 w-5 transition-transform ${addOpen ? "rotate-180" : ""}`} />
            </button>
          </CardHeader>
          {addOpen && (
            <CardContent id="add-source-region" role="region" aria-label="افزودن منبع خبر" className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="source-name" className="text-xs">نام منبع</Label>
                <Input
                  id="source-name"
                  value={form.name}
                  maxLength={80}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  className="min-h-11 border-purple-800 bg-[#241546]"
                  placeholder="مثلاً خبر بازار من"
                />
              </div>
              <div className="space-y-1 md:col-span-2">
                <Label htmlFor="source-feed" className="text-xs">نشانی عمومی HTTPS خوراک RSS، Atom یا JSON</Label>
                <Input
                  id="source-feed"
                  value={form.feedUrl}
                  onChange={(event) => setForm({ ...form, feedUrl: event.target.value })}
                  className="min-h-11 border-purple-800 bg-[#241546] text-left"
                  dir="ltr"
                  inputMode="url"
                  placeholder="https://example.com/feed.xml"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">دسته</Label>
                <Select value={form.category} onValueChange={(value) => setForm({ ...form, category: value })}>
                  <SelectTrigger className="min-h-11 border-purple-800 bg-[#241546]"><SelectValue /></SelectTrigger>
                  <SelectContent className="border-purple-800 bg-[#241546]">
                    {CATEGORIES.map((category) => (
                      <SelectItem key={category} value={category}>{SOURCE_CATEGORY_LABELS[category]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">زبان خبرها</Label>
                <Select value={form.language} onValueChange={(value) => setForm({ ...form, language: value })}>
                  <SelectTrigger className="min-h-11 border-purple-800 bg-[#241546]"><SelectValue /></SelectTrigger>
                  <SelectContent className="border-purple-800 bg-[#241546]">
                    <SelectItem value="fa">فارسی</SelectItem>
                    <SelectItem value="en">انگلیسی</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {isAdmin ? (
                <div className="space-y-1">
                  <Label className="text-xs">دامنه منبع</Label>
                  <Select value={form.scope} onValueChange={(value) => setForm({ ...form, scope: value })}>
                    <SelectTrigger className="min-h-11 border-purple-800 bg-[#241546]"><SelectValue /></SelectTrigger>
                    <SelectContent className="border-purple-800 bg-[#241546]">
                      <SelectItem value="own">شخصی من</SelectItem>
                      <SelectItem value="global">پیش‌فرض GMIB برای همه</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <p className="self-end text-xs leading-6 text-purple-300">حداکثر ۲۰ منبع شخصی می‌توانید داشته باشید.</p>
              )}
              <div className="flex flex-wrap gap-2 md:col-span-3">
                <Button
                  variant="outline"
                  className="min-h-11 border-purple-700 text-purple-200"
                  onClick={() => void callSourceFunction("validate")}
                  disabled={busyKey !== null}
                >
                  <FlaskConical className="ml-2 h-4 w-4" aria-hidden="true" />
                  {busyKey === "validate" ? "در حال آزمایش…" : "آزمایش فید"}
                </Button>
                <Button
                  className="min-h-11 bg-purple-600 hover:bg-purple-700"
                  onClick={() => void callSourceFunction("create")}
                  disabled={busyKey !== null}
                >
                  <Plus className="ml-2 h-4 w-4" aria-hidden="true" />
                  {busyKey === "create" ? "در حال بررسی و افزودن…" : "بررسی و افزودن"}
                </Button>
              </div>
            </CardContent>
          )}
        </Card>
      )}

      <Card className="mb-5 border-purple-900/50 bg-[#1a1033]">
        <CardHeader className="p-0">
          <button
            type="button"
            aria-expanded={selectionOpen}
            aria-controls="chat-source-selection"
            onClick={() => toggleSection("selection")}
            className="flex min-h-14 w-full items-center gap-3 rounded-t-xl px-4 py-3 text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-300"
          >
            <span className="min-w-0 flex-1">
              <CardTitle className="text-base">منابع هر گروه یا کانال</CardTitle>
              <span className="mt-1 block text-xs leading-5 text-purple-300">
                انتخاب هر چت جداست و خبر فوری همان چت هم از همین منابع می‌آید.
              </span>
            </span>
            <Badge className="border border-purple-700 text-purple-100">
              {effectiveIds.size.toLocaleString("fa-IR")} منبع مؤثر
            </Badge>
            <ChevronDown aria-hidden="true" className={`h-5 w-5 transition-transform ${selectionOpen ? "rotate-180" : ""}`} />
          </button>
        </CardHeader>
        {selectionOpen && (
          <CardContent id="chat-source-selection" role="region" aria-label="منابع هر گروه یا کانال" className="space-y-4">
            {chats.length === 0 ? (
              <div className="rounded-xl bg-purple-950/35 p-4 text-sm leading-7 text-purple-200">
                <p>هنوز گروه یا کانالی به حساب شما وصل نشده است.</p>
                <Button asChild variant="outline" className="mt-3 min-h-11 border-purple-700 text-purple-100">
                  <Link href="/dashboard/chats">رفتن به گروه‌ها و کانال‌ها</Link>
                </Button>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-56 flex-1 space-y-1">
                    <Label className="text-xs">گروه یا کانال</Label>
                    <Select value={selectedChatId} onValueChange={setSelectedChatId}>
                      <SelectTrigger className="min-h-11 border-purple-800 bg-[#241546]"><SelectValue /></SelectTrigger>
                      <SelectContent className="border-purple-800 bg-[#241546]">
                        {chats.map((chat) => (
                          <SelectItem key={chat.id} value={chat.id}>
                            {chat.title} · {chatTypeLabel(chat.type)}{chat.is_active ? "" : " · خاموش"}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Badge className="border border-purple-700 text-purple-100">
                    {additiveMode ? "پیش‌فرض + منبع‌های چت" : explicitMode ? "انتخاب اختصاصی" : "منابع پیش‌فرض"}
                  </Badge>
                  {(explicitMode || additiveMode) && !isReadOnlyPreview && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-11 border-purple-700 text-purple-200"
                      onClick={() => void resetSelection()}
                      disabled={busyKey !== null}
                    >
                      برگشت به پیش‌فرض
                    </Button>
                  )}
                </div>
                <p className="text-xs leading-6 text-purple-300">
                  {explicitMode
                    ? `برای «${selectedChat?.title ?? "این چت"}» فقط منابع تیک‌خورده و سالمِ روشن استفاده می‌شوند.`
                    : "این چت انتخاب اختصاصی ندارد و از منابع پیش‌فرض روشن GMIB استفاده می‌کند. تغییر اولین تیک، انتخاب اختصاصی می‌سازد."}
                </p>
                <div className="divide-y divide-purple-900/40">
                  {selectableSources.map((source) => {
                    const checked = effectiveIds.has(source.id);
                    const unavailable = !source.active || isKnownDeadSource(source);
                    const state = sourceHealthState(source, latestHealth.get(source.id));
                    return (
                      <label
                        key={source.id}
                        className="flex min-h-12 cursor-pointer items-center gap-3 py-2 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isReadOnlyPreview || busyKey !== null || unavailable}
                          onChange={(event) => void saveSelection(source, event.target.checked)}
                          className="h-5 w-5 shrink-0 accent-purple-600"
                          aria-label={`استفاده از منبع ${source.name} برای ${selectedChat?.title ?? "چت انتخاب‌شده"}`}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium" dir="auto">{source.name}</span>
                          <span className="mt-0.5 block text-xs leading-5 text-purple-300">
                            {SOURCE_CATEGORY_LABELS[source.category] ?? source.category} ·{" "}
                            {source.owner_chat_id !== null ? "منبع چت" : source.owner_id === null ? "پیش‌فرض" : source.owner_id === user?.id ? "شخصی شما" : "کاربر"} ·{" "}
                            {SOURCE_HEALTH_LABELS[state]}
                            {unavailable ? " · قابل انتخاب نیست" : ""}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                  {selectableSources.length === 0 && (
                    <p className="py-6 text-center text-sm text-purple-300">
                      با جست‌وجو و فیلتر فعلی منبع خبر قابل انتخابی پیدا نشد.
                    </p>
                  )}
                </div>
              </>
            )}
          </CardContent>
        )}
      </Card>

      {loading && <p role="status" className="mb-4 text-sm text-purple-300">در حال بارگذاری منابع…</p>}
      {renderSection(
        "mine",
        "منابع شخصی من",
        "فقط شما این منابع را می‌بینید و می‌توانید برای چت‌های خودتان انتخابشان کنید.",
        visibleOwn,
        ownSources.length,
        "هنوز منبع شخصی اضافه نکرده‌اید؛ از بخش «افزودن منبع خبر» شروع کنید.",
      )}
      {renderSection(
        "defaults",
        "منابع پیش‌فرض GMIB",
        "برای چت‌هایی استفاده می‌شوند که انتخاب اختصاصی ندارند.",
        visibleDefaults,
        defaultSources.length,
        "منبع پیش‌فرضی ثبت نشده است.",
      )}
      {isAdmin && otherSources.length > 0 && renderSection(
        "users",
        "منابع کاربران",
        "فقط مدیر اصلی این فهرست را می‌بیند؛ خاموش‌کردن منبع کاربر برگشت‌پذیر است.",
        visibleOther,
        otherSources.length,
        "منبع کاربری وجود ندارد.",
      )}
    </div>
  );
}
