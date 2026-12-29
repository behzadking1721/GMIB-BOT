"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase, useAuth, isDemoMode, isReadOnlyPreview } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { MARKET_IDENTITY, marketChipStyle } from "@/lib/market-theme";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChevronDown, Copy, Link2, Search, Send } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import {
  isValidTimeOfDay,
  isValidTimeZone,
  listTimeZones,
  MARKETS,
  MARKET_LABELS,
  nextRunUtc,
  normalizeEnabledMarkets,
  type Market,
} from "../../../supabase/functions/_shared/chat-settings";
import {
  buildDefaultScheduleRows,
  choicesFromChat,
  inferOnboardingChoices,
  ONBOARDING_CHOICE_LABELS,
  settingsFromChoices,
  type OnboardingChoice,
} from "../../../supabase/functions/_shared/onboarding";

interface Chat {
  id: string;
  chat_id: number;
  title: string;
  type: string;
  language: string;
  timezone: string;
  enabled_markets: string[];
  breaking_news_enabled: boolean;
  donation_banner_enabled: boolean;
  is_active: boolean;
  onboarding_status?: string;
  onboarding_started_at?: string | null;
  inferred_choices?: string[];
  asset_preferences?: { commodities?: string[] };
  bot_status?: string | null;
  alert_settings?: Record<string, unknown>;
  source_selection_mode?: string | null;
}
interface AlertDelivery {
  id: string; chat_id: string; alert_kind: string; market: string | null;
  status: string; pin_status: string; telegram_message_id: number | null;
  last_error: string | null; created_at: string;
  payload?: { title?: string; asset?: string; change_pct?: number };
}
interface CalendarStatus {
  provider: string; active: boolean; supports_actual: boolean;
  reason: string; last_checked_at: string | null; last_success_at: string | null;
  next_events?: Array<{
    id: string | null; title: string; title_fa: string | null; currency: string;
    impact: string; starts_at: string; source: string; url: string | null;
    previous: string | null; actual: string | null; result_status: string | null;
  }>;
  source_status?: Array<{
    source: string; name: string; schedule: string; result: string;
    detail: string; url: string;
  }>;
  notices?: string[];
}
interface Schedule {
  id: string;
  chat_id: string;
  report_type: string;
  enabled: boolean;
  time_of_day: string;
  last_run_at: string | null;
  next_run_at: string | null;
}
interface ChatSource { chat_id: string; source_id: string; enabled: boolean; }
interface Source { id: string; name: string; owner_id: string | null; owner_chat_id: string | null; active: boolean; kind: string; }

const TIME_ZONES = listTimeZones();
const OPEN_CHATS_STORAGE_KEY = "gmib-groups-open-chats-v1";

function normalizeSearch(value: string): string {
  return value
    .toLocaleLowerCase("fa-IR")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .trim();
}

function chatTypeLabel(type: string): string {
  return type === "channel" ? "کانال" : type === "private" ? "چت خصوصی" : "گروه";
}

function formatNextRun(chat: Chat, schedule: Schedule | undefined): string | null {
  if (!schedule?.enabled || !chat.is_active) return null;
  if (!normalizeEnabledMarkets(chat.enabled_markets).includes(schedule.report_type as Market)) return null;
  const next = nextRunUtc(new Date(), schedule.time_of_day, chat.timezone || "Asia/Tehran");
  if (!next) return null;
  try {
    return new Intl.DateTimeFormat("fa-IR", {
      timeZone: chat.timezone || "Asia/Tehran",
      weekday: "short", day: "numeric", month: "short",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(next);
  } catch {
    return next.toISOString().slice(0, 16).replace("T", " ") + " UTC";
  }
}

export default function ChatsPage() {
  const { session } = useAuth();
  const { toast } = useToast();
  const [chats, setChats] = useState<Chat[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [selections, setSelections] = useState<ChatSource[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [deliveries, setDeliveries] = useState<AlertDelivery[]>([]);
  const [calendarStatus, setCalendarStatus] = useState<CalendarStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [timezoneDrafts, setTimezoneDrafts] = useState<Record<string, string>>({});
  const [timeDrafts, setTimeDrafts] = useState<Record<string, string>>({});
  const [testMarket, setTestMarket] = useState<Record<string, string>>({});
  const [confirmChatId, setConfirmChatId] = useState<string | null>(null);
  const [sendingChatId, setSendingChatId] = useState<string | null>(null);
  const [previewResult, setPreviewResult] = useState<{ chatId: string; title: string; generatedAt: string; text: string } | null>(null);
  const [openChatIds, setOpenChatIds] = useState<string[] | null>(null);
  const [chatQuery, setChatQuery] = useState("");
  const [chatTypeFilter, setChatTypeFilter] = useState("all");
  const [chatStatusFilter, setChatStatusFilter] = useState("all");

  const [claimCode, setClaimCode] = useState<{ code: string; expiresAt: string; purpose: "group" | "channel" } | null>(null);
  const [generatingClaim, setGeneratingClaim] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!claimCode) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [claimCode]);

  const generateClaimCode = async (purpose: "group" | "channel" = "group") => {
    if (isReadOnlyPreview || isDemoMode) return;
    setGeneratingClaim(true);
    setClaimError(null);
    try {
      const { data, error } = purpose === "channel"
        ? await supabase.rpc("create_chat_claim_code", { p_purpose: "channel" })
        : await supabase.rpc("create_chat_claim_code");
      if (error) throw new Error(error.message);
      const row = Array.isArray(data) ? data[0] : data;
      if (!row?.code || !row?.expires_at) throw new Error("سرور کد اتصال برنگرداند.");
      setClaimCode({ code: String(row.code), expiresAt: String(row.expires_at), purpose });
      setNowMs(Date.now());
    } catch (error) {
      setClaimCode(null);
      setClaimError(error instanceof Error ? error.message : "ساخت کد اتصال انجام نشد.");
    } finally {
      setGeneratingClaim(false);
    }
  };

  const copyClaimCommand = async () => {
    if (!claimCode) return;
    try {
      await navigator.clipboard.writeText(
        claimCode.purpose === "channel"
          ? `/claimchannel ${claimCode.code} @yourchannel`
          : `/claim ${claimCode.code}`,
      );
      toast({ title: "دستور اتصال کپی شد" });
    } catch {
      toast({ title: "کپی انجام نشد", description: "کد را دستی کپی کنید.", variant: "destructive" });
    }
  };

  const claimSecondsLeft = claimCode
    ? Math.max(0, Math.floor((new Date(claimCode.expiresAt).getTime() - nowMs) / 1000))
    : 0;
  const claimExpired = claimCode !== null && claimSecondsLeft === 0;

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const [chatResult, scheduleResult, selectionResult, sourceResult, deliveryResult, calendarResult] = await Promise.all([
      supabase.from("chats").select("*").neq("type", "private").order("created_at", { ascending: false }),
      supabase.from("schedules").select("*").order("report_type"),
      supabase.from("chat_sources").select("chat_id,source_id,enabled"),
      supabase.from("news_sources").select("id,name,owner_id,owner_chat_id,active,kind"),
      // Slice 6 tables: optional until the migration is applied, so a
      // missing table must not break the whole settings page.
      supabase.from("news_deliveries")
        .select("id,chat_id,alert_kind,market,status,pin_status,telegram_message_id,last_error,created_at,payload")
        .order("created_at", { ascending: false }).limit(100),
      supabase.from("calendar_provider_status").select("*").eq("id", true).maybeSingle(),
    ]);
    const firstError = chatResult.error ?? scheduleResult.error ?? selectionResult.error ?? sourceResult.error;
    if (firstError) {
      setLoadError(firstError.message);
    }
    setChats((chatResult.data as Chat[]) ?? []);
    setSchedules((scheduleResult.data as Schedule[]) ?? []);
    setSelections((selectionResult.data as ChatSource[]) ?? []);
    setSources((sourceResult.data as Source[]) ?? []);
    setDeliveries((deliveryResult.data as AlertDelivery[]) ?? []);
    setCalendarStatus((calendarResult.data as CalendarStatus) ?? null);
    setLoading(false);
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (loading || openChatIds !== null) return;
    let stored: string[] | null = null;
    try {
      const raw = window.localStorage.getItem(OPEN_CHATS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) stored = parsed.filter((id): id is string => typeof id === "string");
    } catch {
      stored = null;
    }
    if (stored) {
      const known = new Set(chats.map((chat) => chat.id));
      setOpenChatIds(stored.filter((id) => known.has(id)));
      return;
    }
    const needsSetup = chats
      .filter((chat) => ["pending", "inferred"].includes(chat.onboarding_status ?? ""))
      .map((chat) => chat.id);
    setOpenChatIds(needsSetup.length ? needsSetup : chats.length === 1 ? [chats[0].id] : []);
  }, [chats, loading, openChatIds]);

  useEffect(() => {
    if (openChatIds === null) return;
    try {
      window.localStorage.setItem(OPEN_CHATS_STORAGE_KEY, JSON.stringify(openChatIds));
    } catch {
      // Storage can be unavailable in some embedded browsers; the accordion still works.
    }
  }, [openChatIds]);

  const toggleChatOpen = useCallback((chatId: string) => {
    setOpenChatIds((current) => {
      const open = current ?? [];
      return open.includes(chatId) ? open.filter((id) => id !== chatId) : [...open, chatId];
    });
  }, []);

  const schedulesFor = useCallback(
    (chatId: string, market: Market) =>
      schedules
        .filter((s) => s.chat_id === chatId && s.report_type === market)
        .sort((a, b) => a.time_of_day.localeCompare(b.time_of_day)),
    [schedules],
  );

  const runSave = async (key: string, action: () => Promise<void>, successTitle: string) => {
    if (isReadOnlyPreview || busyKey) return;
    setBusyKey(key);
    try {
      await action();
      await load();
      toast({ title: successTitle });
    } catch (error) {
      toast({
        title: "ذخیره انجام نشد",
        description: error instanceof Error ? error.message : "خطای نامشخص در تنظیمات",
        variant: "destructive",
      });
      await load();
    } finally {
      setBusyKey(null);
    }
  };

  const updateChat = (chat: Chat, patch: Partial<Chat>, title = "تنظیمات ذخیره شد") =>
    runSave(`chat:${chat.id}`, async () => {
      const { error } = await supabase.from("chats").update(patch).eq("id", chat.id);
      if (error) throw new Error(error.message);
    }, title);

  const alertSetting = (chat: Chat, key: string, fallback: unknown) =>
    chat.alert_settings && key in chat.alert_settings ? chat.alert_settings[key] : fallback;
  const updateAlertSettings = (chat: Chat, patch: Record<string, unknown>) =>
    updateChat(chat, { alert_settings: {
      ...(chat.alert_settings ?? {}), ...patch,
      // Red-event pin depends on calendar alerts; keep the switches connected.
      ...(patch.pin_red_calendar_events === true ? { calendar_enabled: true } : {}),
    } }, "تنظیمات هشدار ذخیره شد");

  const saveSchedule = (
    chat: Chat,
    market: Market,
    enabled: boolean,
    timeOfDay: string,
    scheduleId?: string,
  ) =>
    runSave(`schedule:${chat.id}:${market}`, async () => {
      if (!isValidTimeOfDay(timeOfDay)) throw new Error("ساعت باید به شکل ۲۴ساعته باشد؛ مثل ۰۸:۰۰.");
      // Enabling a schedule also enables its market, so the two switches
      // can never contradict each other.
      if (enabled && !normalizeEnabledMarkets(chat.enabled_markets).includes(market)) {
        const { error } = await supabase.from("chats")
          .update({
            enabled_markets: [...normalizeEnabledMarkets(chat.enabled_markets), market],
            ...(market === "commodities" && !chat.asset_preferences
              ? { asset_preferences: { commodities: ["gold", "oil"] } }
              : {}),
          })
          .eq("id", chat.id);
        if (error) throw new Error(error.message);
      }
      const existing = schedulesFor(chat.id, market);
      if (scheduleId) {
        // Editing one of possibly two daily times updates that row only.
        const next = enabled ? nextRunUtc(new Date(), timeOfDay, chat.timezone || "Asia/Tehran") : null;
        const { error } = await supabase.from("schedules")
          .update({ enabled, time_of_day: timeOfDay, next_run_at: next?.toISOString() ?? null })
          .eq("id", scheduleId);
        if (error) throw new Error(error.message);
      } else if (existing.length) {
        const { error } = await supabase.from("schedules")
          .update({ enabled })
          .eq("chat_id", chat.id).eq("report_type", market);
        if (error) throw new Error(error.message);
      } else if (enabled) {
        const rows = buildDefaultScheduleRows(chat.id, [market]).map((row) => ({
          ...row,
          next_run_at: nextRunUtc(new Date(), row.time_of_day, chat.timezone || "Asia/Tehran")?.toISOString() ?? null,
        }));
        const { error } = await supabase.from("schedules").upsert(rows, {
          onConflict: "chat_id,report_type,time_of_day",
          ignoreDuplicates: true,
        });
        if (error) throw new Error(error.message);
      }
    }, enabled ? "گزارش روزانه فعال شد" : "زمان‌بندی ذخیره شد");

  const confirmOnboarding = (chat: Chat) =>
    runSave(`onboarding:${chat.id}`, async () => {
      const inferred = (chat.inferred_choices ?? []).filter(
        (choice): choice is OnboardingChoice =>
          ["crypto", "forex", "gold", "oil"].includes(choice),
      );
      const choices = inferred.length
        ? inferred
        : inferOnboardingChoices(chat.title).choices;
      if (!choices.length) throw new Error("اول یک بازار را در تلگرام یا همین صفحه انتخاب کنید.");
      const settings = settingsFromChoices(choices);
      const preserved = normalizeEnabledMarkets(chat.enabled_markets).filter(
        (market) => !["crypto", "forex", "commodities"].includes(market),
      );
      const enabledMarkets = normalizeEnabledMarkets([...settings.enabledMarkets, ...preserved]);
      const { error } = await supabase.from("chats").update({
        enabled_markets: enabledMarkets,
        asset_preferences: settings.assetPreferences,
        inferred_choices: choices,
        onboarding_status: "completed",
        onboarding_completed_at: new Date().toISOString(),
        is_active: true,
      }).eq("id", chat.id);
      if (error) throw new Error(error.message);
      const { error: scheduleError } = await supabase.from("schedules").upsert(
        buildDefaultScheduleRows(chat.id, enabledMarkets),
        { onConflict: "chat_id,report_type,time_of_day", ignoreDuplicates: false },
      );
      if (scheduleError) throw new Error(scheduleError.message);
    }, "بازارها تأیید شدند؛ گزارش ساعت ۰۸:۰۰ و ۲۰:۰۰");

  const disableOnboarding = (chat: Chat) =>
    runSave(`onboarding:${chat.id}`, async () => {
      const { error } = await supabase.from("chats").update({
        onboarding_status: "disabled",
        is_active: false,
      }).eq("id", chat.id);
      if (error) throw new Error(error.message);
      const { error: scheduleError } = await supabase.from("schedules")
        .update({ enabled: false, next_run_at: null }).eq("chat_id", chat.id);
      if (scheduleError) throw new Error(scheduleError.message);
    }, "گزارش‌های این چت خاموش شد");

  const toggleMarket = (chat: Chat, market: Market) => {
    const current = normalizeEnabledMarkets(chat.enabled_markets);
    const turningOff = current.includes(market);
    return runSave(`market:${chat.id}:${market}`, async () => {
      const next = turningOff ? current.filter((m) => m !== market) : [...current, market];
      const { error } = await supabase.from("chats").update({
        enabled_markets: next,
        ...(market === "commodities" && turningOff
          ? { asset_preferences: { commodities: [] } }
          : market === "commodities" && !turningOff && !chat.asset_preferences
            ? { asset_preferences: { commodities: ["gold", "oil"] } }
            : {}),
      }).eq("id", chat.id);
      if (error) throw new Error(error.message);
      // A disabled market never keeps an enabled schedule.
      if (turningOff) {
        const { error: scheduleError } = await supabase.from("schedules")
          .update({ enabled: false, next_run_at: null })
          .eq("chat_id", chat.id).eq("report_type", market);
        if (scheduleError) throw new Error(scheduleError.message);
      }
    }, turningOff ? "بازار و زمان‌بندی آن خاموش شد" : "بازار فعال شد");
  };

  const saveTimezone = (chat: Chat) => {
    const value = (timezoneDrafts[chat.id] ?? chat.timezone).trim();
    if (!isValidTimeZone(value)) {
      toast({
        title: "منطقه زمانی معتبر نیست",
        description: "یک منطقه زمانی معتبر مثل Asia/Tehran انتخاب کنید.",
        variant: "destructive",
      });
      return;
    }
    void runSave(`tz:${chat.id}`, async () => {
      const { error } = await supabase.from("chats").update({ timezone: value }).eq("id", chat.id);
      if (error) throw new Error(error.message);
      // Refresh stored next_run_at for enabled schedules in the new zone.
      for (const schedule of schedules.filter((s) => s.chat_id === chat.id && s.enabled)) {
        const next = nextRunUtc(new Date(), schedule.time_of_day, value);
        await supabase.from("schedules")
          .update({ next_run_at: next?.toISOString() ?? null }).eq("id", schedule.id);
      }
      setTimezoneDrafts((drafts) => ({ ...drafts, [chat.id]: value }));
    }, "منطقه زمانی ذخیره شد");
  };

  const resetSources = (chat: Chat) =>
    runSave(`sources:${chat.id}`, async () => {
      const { error } = await supabase.from("chat_sources").delete().eq("chat_id", chat.id);
      if (error) throw new Error(error.message);
      const { error: modeError } = await supabase.from("chats")
        .update({ source_selection_mode: "explicit" }).eq("id", chat.id);
      if (modeError) throw new Error(modeError.message);
    }, "منابع به پیش‌فرض GMIB برگشت");

  const sendTestReport = async (chat: Chat, market: Market) => {
    if (isReadOnlyPreview || sendingChatId) return;
    setSendingChatId(chat.id);
    try {
      if (isDemoMode) {
        const generatedAt = new Date().toISOString();
        const preview = `پیش‌نمایش نمونه گزارش ${MARKET_LABELS[market].fa} برای ${chat.title}. چیزی به تلگرام ارسال نشد.`;
        const reportResult = await supabase.from("reports").insert({
          chat_id: chat.id,
          report_type: market,
          language: chat.language,
          content: { demo: true, generated_at: generatedAt, text: preview },
          data_quality: "delayed",
          telegram_message_id: null,
          trigger_kind: "manual",
        });
        if (reportResult.error) throw new Error(reportResult.error.message);
        setPreviewResult({ chatId: chat.id, title: chat.title, generatedAt, text: preview });
        toast({ title: "پیش‌نمایش گزارش ساخته شد", description: "فقط در همین مرورگر ذخیره شد و چیزی به تلگرام ارسال نشد." });
        return;
      }
      if (!session?.access_token) throw new Error("برای ارسال گزارش آزمایشی دوباره وارد شوید.");
      const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/worker-tick`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ chat_db_id: chat.id, manual: true, report_type: market }),
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 429) {
        const minutes = Math.max(1, Math.ceil((payload.retry_after_seconds ?? 300) / 60));
        throw new Error(`محدودیت ارسال فعال است؛ حدود ${minutes.toLocaleString("fa-IR")} دقیقه دیگر دوباره تلاش کنید.`);
      }
      if (!response.ok || payload.sent !== 1) {
        throw new Error(payload.message ?? payload.errors?.join(" | ") ?? `ارسال گزارش آزمایشی انجام نشد (${response.status}).`);
      }
      toast({ title: "گزارش آزمایشی ارسال شد", description: `گزارش ${MARKET_LABELS[market].fa} به ${chat.title} رسید.` });
    } catch (error) {
      toast({
        title: "ارسال گزارش آزمایشی انجام نشد",
        description: error instanceof Error ? error.message : "خطای نامشخص در ارسال گزارش",
        variant: "destructive",
      });
    } finally {
      setSendingChatId(null);
      setConfirmChatId(null);
    }
  };

  const sourceSummary = (chat: Chat) => {
    const chatSelections = selections.filter((s) => s.chat_id === chat.id);
    const defaults = sources.filter((s) =>
      s.owner_id === null && s.owner_chat_id === null && s.active && s.kind === "rss").length;
    if (chatSelections.length === 0) {
      return { explicit: false, text: `منابع پیش‌فرض GMIB (${defaults.toLocaleString("fa-IR")} منبع فعال)` };
    }
    const enabledIds = new Set(chatSelections.filter((s) => s.enabled).map((s) => s.source_id));
    const activeSelected = sources.filter((s) => enabledIds.has(s.id) && s.active && s.kind === "rss");
    const names = activeSelected.slice(0, 3).map((s) => s.name).join(", ");
    if (chat.source_selection_mode === "additive") {
      return {
        explicit: true,
        text: `پیش‌فرض GMIB + ${activeSelected.length.toLocaleString("fa-IR")} منبع چت${names ? ` — ${names}${activeSelected.length > 3 ? "، …" : ""}` : ""}`,
      };
    }
    return {
      explicit: true,
      text: `انتخاب دستی: ${activeSelected.length.toLocaleString("fa-IR")} منبع فعال${names ? ` — ${names}${activeSelected.length > 3 ? "، …" : ""}` : ""}`,
    };
  };

  const nextReportFor = (chat: Chat): string | null => {
    if (!chat.is_active) return null;
    const enabledMarkets = new Set(normalizeEnabledMarkets(chat.enabled_markets));
    const nextSchedule = schedules
      .filter((schedule) => schedule.chat_id === chat.id && schedule.enabled && enabledMarkets.has(schedule.report_type as Market))
      .map((schedule) => ({ schedule, next: nextRunUtc(new Date(), schedule.time_of_day, chat.timezone || "Asia/Tehran") }))
      .filter((item) => item.next)
      .sort((a, b) => a.next!.getTime() - b.next!.getTime())[0]?.schedule;
    return formatNextRun(chat, nextSchedule);
  };

  const normalizedQuery = normalizeSearch(chatQuery);
  const visibleChats = chats.filter((chat) => {
    if (chatTypeFilter !== "all" && chat.type !== chatTypeFilter) return false;
    if (chatStatusFilter === "active" && !chat.is_active) return false;
    if (chatStatusFilter === "inactive" && chat.is_active) return false;
    if (!normalizedQuery) return true;
    const markets = normalizeEnabledMarkets(chat.enabled_markets)
      .map((market) => MARKET_LABELS[market].fa)
      .join(" ");
    return normalizeSearch(`${chat.title} ${chatTypeLabel(chat.type)} ${chat.chat_id} ${markets}`).includes(normalizedQuery);
  });

  const disabled = isReadOnlyPreview || busyKey !== null;

  return (
    <div dir="rtl" lang="fa">
      <h1 className="mb-1 text-2xl font-bold">گروه‌ها و کانال‌ها</h1>
      <p className="mb-6 text-sm leading-7 text-purple-300">تنظیمات هر گروه یا کانال جدا است. گزارش روزانه فقط وقتی ارسال می‌شود که چت فعال و بازار و زمان‌بندی آن روشن باشند. ساعت‌ها بر اساس منطقه زمانی همان چت‌اند و هر مدیر فقط چت‌های خودش را می‌بیند.</p>

      <Card className="bg-[#1a1033] border-purple-900/50 mb-4">
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <Link2 className="h-4 w-4" aria-hidden="true" /> وصل کردن گروه یا کانال تلگرام
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm leading-7 text-purple-300">برای گروه: GMIB را اضافه و مدیر کنید، کد گروه بسازید و همان کد را به‌عنوان مدیر داخل گروه بفرستید. برای کانال: GMIB را مدیر کانال کنید، کد کانال بسازید و دستور را خصوصی برای ربات بفرستید؛ داخل کانال چیزی پست نمی‌شود. هر کد یک‌بارمصرف است و ۱۵ دقیقه اعتبار دارد.</p>
          {isReadOnlyPreview && (
            <p className="text-sm text-amber-300">کد اتصال در پیش‌نمایش فقط‌خواندنی غیرفعال است.</p>
          )}
          {isDemoMode && (
            <p className="text-sm text-amber-300">کد اتصال در فضای نمایشی غیرفعال است.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() => generateClaimCode("group")}
              disabled={isReadOnlyPreview || isDemoMode || generatingClaim}
              className="min-h-11 bg-[#14264a] hover:bg-[#1b3260] text-amber-100 border border-amber-400/40"
            >
              {generatingClaim ? "در حال ساخت…" : "ساخت کد گروه"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => generateClaimCode("channel")}
              disabled={isReadOnlyPreview || isDemoMode || generatingClaim}
              className="min-h-11 border-amber-400/50 text-amber-100"
            >
              ساخت کد کانال
            </Button>
          </div>
          {claimError && <p role="alert" className="text-sm text-red-300">{claimError}</p>}
          {claimCode && (
            <div className="rounded-md border border-purple-800 bg-[#120b24] p-4 space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <code dir="ltr" className="break-all text-left text-lg font-bold tracking-wide text-purple-100 sm:text-xl">
                  {claimCode.purpose === "channel"
                    ? `/claimchannel ${claimCode.code} @yourchannel`
                    : `/claim ${claimCode.code}`}
                </code>
                <Button size="sm" variant="outline" onClick={copyClaimCommand} disabled={claimExpired}
                  className="min-h-11 border-purple-700 text-purple-200">
                  <Copy className="ms-2 h-4 w-4" aria-hidden="true" /> کپی دستور
                </Button>
              </div>
              <p className="text-sm text-purple-300">
                {claimExpired
                  ? "این کد منقضی شده است؛ یک کد تازه بسازید."
                  : claimCode.purpose === "channel"
                    ? `این دستور را تا ${Math.floor(claimSecondsLeft / 60).toLocaleString("fa-IR")}:${String(claimSecondsLeft % 60).padStart(2, "0")} خصوصی برای ربات GMIB بفرستید و @yourchannel را با یوزرنیم کانال عوض کنید. فقط سازنده یا مدیر همان کانال می‌تواند از آن استفاده کند.`
                    : `این دستور را تا ${Math.floor(claimSecondsLeft / 60).toLocaleString("fa-IR")}:${String(claimSecondsLeft % 60).padStart(2, "0")} داخل گروه تلگرام بفرستید. فقط مدیر گروه می‌تواند از آن استفاده کند.`}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {loading && <p role="status" className="text-sm text-purple-300">در حال بارگذاری گروه‌ها و کانال‌ها…</p>}
      {!loading && loadError && (
        <div role="alert" className="mb-4 rounded-lg border border-red-500/40 bg-red-950/50 px-4 py-3 text-sm text-red-100">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>گروه‌ها و کانال‌ها بارگذاری نشدند.</span>
            <Button size="sm" variant="outline" className="min-h-11 border-red-400/50 text-red-100" onClick={() => void load()}>
              تلاش دوباره
            </Button>
          </div>
          <p className="mt-2 break-words text-xs text-red-300" dir="ltr">{loadError}</p>
        </div>
      )}
      {!loading && !loadError && chats.length === 0 && (
        <Card className="bg-[#1a1033] border-purple-900/50">
          <CardContent className="py-8 text-center text-purple-300">
            هنوز گروه یا کانالی به حساب شما وصل نشده است. GMIB را به گروه یا کانال اضافه کنید و با کد اتصال بالا وصلش کنید.
          </CardContent>
        </Card>
      )}

      {!loading && !loadError && chats.length > 1 && (
        <Card className="mb-4 border-purple-900/50 bg-[#1a1033]">
          <CardContent className="space-y-3 py-4">
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-purple-400" aria-hidden="true" />
              <Input
                value={chatQuery}
                onChange={(event) => setChatQuery(event.target.value)}
                aria-label="جست‌وجوی گروه یا کانال"
                placeholder="جست‌وجوی نام گروه یا کانال…"
                className="min-h-11 border-purple-800 bg-[#241546] ps-10"
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <Select value={chatTypeFilter} onValueChange={setChatTypeFilter}>
                <SelectTrigger aria-label="فیلتر نوع چت" className="min-h-11 border-purple-800 bg-[#241546]"><SelectValue /></SelectTrigger>
                <SelectContent className="border-purple-800 bg-[#241546]">
                  <SelectItem value="all">همه نوع‌ها</SelectItem>
                  <SelectItem value="group">فقط گروه‌ها</SelectItem>
                  <SelectItem value="channel">فقط کانال‌ها</SelectItem>
                  <SelectItem value="private">فقط چت‌های خصوصی</SelectItem>
                </SelectContent>
              </Select>
              <Select value={chatStatusFilter} onValueChange={setChatStatusFilter}>
                <SelectTrigger aria-label="فیلتر وضعیت چت" className="min-h-11 border-purple-800 bg-[#241546]"><SelectValue /></SelectTrigger>
                <SelectContent className="border-purple-800 bg-[#241546]">
                  <SelectItem value="all">فعال و خاموش</SelectItem>
                  <SelectItem value="active">فقط فعال</SelectItem>
                  <SelectItem value="inactive">فقط خاموش</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-purple-300">
              <span>{visibleChats.length.toLocaleString("fa-IR")} از {chats.length.toLocaleString("fa-IR")} چت نمایش داده می‌شود.</span>
              <span className="flex gap-2">
                <Button type="button" size="sm" variant="outline" className="min-h-11 border-purple-700 text-purple-200"
                  onClick={() => setOpenChatIds((current) => Array.from(new Set([...(current ?? []), ...visibleChats.map((chat) => chat.id)])))}>
                  باز کردن همه
                </Button>
                <Button type="button" size="sm" variant="outline" className="min-h-11 border-purple-700 text-purple-200"
                  onClick={() => setOpenChatIds((current) => (current ?? []).filter((id) => !visibleChats.some((chat) => chat.id === id)))}>
                  بستن همه
                </Button>
              </span>
            </div>
          </CardContent>
        </Card>
      )}

      {!loading && !loadError && chats.length > 0 && visibleChats.length === 0 && (
        <Card className="mb-4 border-purple-900/50 bg-[#1a1033]">
          <CardContent className="space-y-3 py-8 text-center text-purple-300">
            <p>گروه یا کانالی با این جست‌وجو و فیلتر پیدا نشد.</p>
            <Button type="button" variant="outline" className="min-h-11 border-purple-700 text-purple-200"
              onClick={() => { setChatQuery(""); setChatTypeFilter("all"); setChatStatusFilter("all"); }}>
              پاک کردن جست‌وجو و فیلترها
            </Button>
          </CardContent>
        </Card>
      )}

      <datalist id="gmib-timezones">
        {TIME_ZONES.map((zone) => <option key={zone} value={zone} />)}
      </datalist>

      <div className="space-y-4">
        {visibleChats.map((chat) => {
          const enabledMarkets = normalizeEnabledMarkets(chat.enabled_markets);
          const summary = sourceSummary(chat);
          const isOpen = openChatIds?.includes(chat.id) ?? false;
          const nextReport = nextReportFor(chat);
          const settingsId = `chat-settings-${chat.id}`;
          const toggleId = `chat-toggle-${chat.id}`;
          const chosenTestMarket = (testMarket[chat.id] && enabledMarkets.includes(testMarket[chat.id] as Market)
            ? testMarket[chat.id]
            : enabledMarkets[0]) as Market | undefined;
          return (
            <Card key={chat.id} className="bg-[#1a1033] border-purple-900/50">
              <CardHeader className="p-3 sm:p-4">
                <div className="flex items-start gap-2">
                  <button
                    id={toggleId}
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={settingsId}
                    aria-label={`${isOpen ? "بستن" : "باز کردن"} تنظیمات ${chat.title}`}
                    onClick={() => toggleChatOpen(chat.id)}
                    className="min-h-11 min-w-0 flex-1 rounded-lg px-2 py-1 text-start focus:outline-none focus:ring-2 focus:ring-purple-400"
                  >
                    <span className="flex min-w-0 items-start gap-2">
                      <ChevronDown className={`mt-1 h-5 w-5 shrink-0 text-purple-300 transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span dir="auto" className="block break-words text-base font-bold leading-7">{chat.title}</span>
                        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-normal text-purple-300">
                          <Badge className={chat.is_active
                            ? "border border-emerald-600/40 bg-emerald-500/20 text-emerald-300"
                            : "border border-red-600/40 bg-red-500/20 text-red-300"}>
                            {chat.is_active ? "فعال" : "خاموش"}
                          </Badge>
                          <span>{chatTypeLabel(chat.type)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{nextReport ? `گزارش بعدی: ${nextReport}` : chat.is_active ? "گزارش بعدی زمان‌بندی نشده" : "گزارش خودکار خاموش است"}</span>
                        </span>
                      </span>
                    </span>
                  </button>
                  <div className="flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-purple-800/70 bg-white/5 px-2 sm:px-3">
                    <Switch aria-label={`فعال بودن ${chat.title}`} checked={chat.is_active} disabled={disabled}
                      onCheckedChange={(v) => updateChat(chat, { is_active: v }, v ? "چت فعال شد" : "چت خاموش شد؛ گزارشی ارسال نمی‌شود")} />
                    <span className="hidden text-sm font-semibold sm:inline">فعال بودن چت</span>
                  </div>
                </div>
              </CardHeader>
              {isOpen && (
              <CardContent id={settingsId} role="region" aria-labelledby={toggleId} className="space-y-5 border-t border-purple-900/50 pt-5">
                {chat.onboarding_status && chat.onboarding_status !== "legacy" && (
                  <div className="rounded-md border border-amber-400/40 bg-[#14264a] p-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <Badge className="border border-amber-400/50 bg-amber-400/10 text-amber-200">
                        راه‌اندازی: {chat.onboarding_status === "completed" ? "کامل شده" : chat.onboarding_status === "disabled" ? "خاموش" : "در انتظار تأیید"}
                      </Badge>
                      <span className="text-purple-200">
                        {choicesFromChat(chat.enabled_markets, chat.asset_preferences)
                          .map((choice) => `${ONBOARDING_CHOICE_LABELS[choice].square} ${ONBOARDING_CHOICE_LABELS[choice].fa}`)
                          .join(", ") || "هنوز بازار اصلی انتخاب نشده است"}
                      </span>
                    </div>
                    {(chat.inferred_choices?.length ?? 0) > 0 && (
                      <p className="text-xs text-purple-300">
                        پیشنهاد بر اساس نام چت: {chat.inferred_choices!
                          .filter((choice): choice is OnboardingChoice =>
                            ["crypto", "forex", "gold", "oil"].includes(choice))
                          .map((choice) => ONBOARDING_CHOICE_LABELS[choice].fa)
                          .join(", ")}
                      </p>
                    )}
                    {chat.type === "channel" && (
                      <p className="text-xs text-purple-300">
                        راه‌اندازی کانال خصوصی با ربات یا همین‌جا انجام می‌شود؛ GMIB پیام راه‌اندازی داخل کانال پست نمی‌کند.
                      </p>
                    )}
                    {["pending", "inferred"].includes(chat.onboarding_status) && (
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" disabled={disabled} onClick={() => confirmOnboarding(chat)}
                          className="bg-amber-400 text-[#14264a] hover:bg-amber-300">
                          تأیید بازارها · ساعت ۰۸:۰۰ و ۲۰:۰۰
                        </Button>
                        <Button size="sm" variant="outline" disabled={disabled}
                          onClick={() => disableOnboarding(chat)}
                          className="border-purple-700 text-purple-200">
                          گزارش‌ها خاموش بماند
                        </Button>
                      </div>
                    )}
                  </div>
                )}
                <div className="grid gap-4 sm:grid-cols-2 xl:flex xl:flex-wrap xl:items-end xl:gap-6">
                  <div>
                    <div className="text-xs text-purple-400 mb-1">زبان گزارش</div>
                    <Select value={chat.language} onValueChange={(v) => updateChat(chat, { language: v })} disabled={disabled}>
                      <SelectTrigger aria-label="زبان گزارش" className="min-h-11 w-full bg-[#241546] border-purple-800 sm:w-40"><SelectValue /></SelectTrigger>
                      <SelectContent className="bg-[#241546] border-purple-800">
                        <SelectItem value="fa">فارسی</SelectItem>
                        <SelectItem value="en">English</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <div className="text-xs text-purple-400 mb-1">منطقه زمانی</div>
                    <div className="flex gap-2">
                      <Input
                        list="gmib-timezones"
                        value={timezoneDrafts[chat.id] ?? chat.timezone}
                        disabled={disabled}
                        onChange={(e) => setTimezoneDrafts((d) => ({ ...d, [chat.id]: e.target.value }))}
                        onKeyDown={(e) => { if (e.key === "Enter") saveTimezone(chat); }}
                        aria-label="منطقه زمانی" dir="ltr" className="min-h-11 min-w-0 flex-1 bg-[#241546] border-purple-800 text-left sm:w-52 sm:flex-none"
                        placeholder="Asia/Tehran"
                      />
                      <Button size="sm" variant="outline" className="border-purple-700 text-purple-200"
                        disabled={disabled || (timezoneDrafts[chat.id] ?? chat.timezone) === chat.timezone}
                        onClick={() => saveTimezone(chat)}>
                        ذخیره
                      </Button>
                    </div>
                  </div>
                  <div className="flex min-h-11 items-center gap-2">
                    <Switch aria-label="خبر فوری" checked={chat.breaking_news_enabled} disabled={disabled}
                      onCheckedChange={(v) => updateChat(chat, { breaking_news_enabled: v })} />
                    <span className="text-sm">خبر فوری</span>
                  </div>
                </div>

                <div>
                  <div className="text-xs text-purple-400 mb-2">
                    بازارها و ساعت گزارش روزانه — خاموش‌کردن بازار، زمان‌بندی آن را هم خاموش می‌کند؛ روشن‌کردن زمان‌بندی، بازار را هم فعال می‌کند.
                  </div>
                  <div className="divide-y divide-purple-900/40">
                    {MARKETS.map((market) => {
                      const marketSchedules = schedulesFor(chat.id, market);
                      const marketOn = enabledMarkets.includes(market);
                      const anyEnabled = marketSchedules.some((schedule) => schedule.enabled);
                      const nextSchedule = marketSchedules
                        .filter((schedule) => schedule.enabled)
                        .map((schedule) => ({ schedule, next: nextRunUtc(new Date(), schedule.time_of_day, chat.timezone || "Asia/Tehran") }))
                        .filter((item) => item.next)
                        .sort((a, b) => a.next!.getTime() - b.next!.getTime())[0]?.schedule;
                      const nextRun = formatNextRun(chat, nextSchedule);
                      const lastRun = marketSchedules
                        .map((schedule) => schedule.last_run_at)
                        .filter(Boolean)
                        .sort()
                        .at(-1);
                      return (
                        <div key={market} className="grid gap-3 py-3 sm:grid-cols-[minmax(9rem,1fr)_auto] lg:flex lg:flex-wrap lg:items-center">
                          <button
                            disabled={disabled}
                            onClick={() => toggleMarket(chat, market)}
                            aria-pressed={marketOn}
                            style={marketChipStyle(market, marketOn)}
                            className="min-h-11 px-3 py-2 rounded-full text-xs font-semibold border transition-colors disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-purple-400"
                          >
                            {MARKET_IDENTITY[market].square} {marketOn ? "✓ " : ""}{MARKET_LABELS[market].fa}
                          </button>
                          <div className="flex items-center gap-2">
                            <Switch
                              aria-label={`گزارش روزانه ${MARKET_LABELS[market].fa}`}
                              checked={anyEnabled && marketOn}
                              disabled={disabled}
                              onCheckedChange={(v) => saveSchedule(chat, market, v, marketSchedules[0]?.time_of_day ?? "08:00")}
                            />
                            <span className="text-xs text-purple-300">گزارش روزانه</span>
                          </div>
                          {marketSchedules.length ? marketSchedules.map((schedule) => {
                            const draftKey = `${chat.id}:${market}:${schedule.id}`;
                            const timeValue = timeDrafts[draftKey] ?? schedule.time_of_day;
                            return (
                              <Input
                                key={schedule.id}
                                type="time"
                                aria-label={`${MARKET_LABELS[market].fa} report time`}
                                value={timeValue}
                                disabled={disabled}
                                onChange={(e) => setTimeDrafts((d) => ({ ...d, [draftKey]: e.target.value }))}
                                onBlur={() => {
                                  if (timeValue !== schedule.time_of_day) {
                                    void saveSchedule(chat, market, schedule.enabled, timeValue, schedule.id);
                                  }
                                }}
                                dir="ltr" className="min-h-11 w-32 bg-[#241546] border-purple-800 text-left"
                              />
                            );
                          }) : (
                            <span className="text-xs text-purple-400">با فعال‌کردن، ساعت پیش‌فرض ۰۸:۰۰ و ۲۰:۰۰</span>
                          )}
                          <span className="text-xs text-purple-400">
                            {anyEnabled && marketOn
                              ? chat.is_active
                                ? `گزارش بعدی: ${nextRun ?? "—"} (${chat.timezone})`
                                : "چت خاموش است؛ گزارش ارسال نمی‌شود"
                              : anyEnabled && !marketOn
                                ? "زمان‌بندی روشن است اما بازار خاموش است؛ گزارش ارسال نمی‌شود"
                                : "زمان‌بندی نشده"}
                            {lastRun ? ` · آخرین گزارش: ${new Date(lastRun).toLocaleString("fa-IR", { timeZone: chat.timezone || "Asia/Tehran" })}` : ""}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <span className="text-purple-300">منابع خبر: {summary.text}</span>
                  <Link href="/dashboard/sources" className="text-purple-200 underline underline-offset-2">
                    مدیریت منابع
                  </Link>
                  {summary.explicit && (
                    <Button size="sm" variant="outline" className="border-purple-700 text-purple-200"
                      disabled={disabled} onClick={() => resetSources(chat)}>
                      برگرداندن به پیش‌فرض
                    </Button>
                  )}
                </div>

                <details className="group rounded-md border border-purple-900/60 bg-[#120b24] p-3">
                  <summary className="min-h-11 cursor-pointer list-none py-2 text-sm font-semibold text-purple-100 focus:outline-none focus:ring-2 focus:ring-purple-400">
                    🔴 هشدارها — خبر فوری، تقویم و حرکت تند قیمت
                    <span className="ms-2 text-xs font-normal text-purple-400">برای تنظیمات باز کنید</span>
                  </summary>
                  <div className="space-y-3 pt-2">
                  <p className="text-xs text-purple-300">
                    فقط خبرهای واقعاً مهم هشدار می‌گیرند. سقف روزانه، فاصله بین هشدارها و ساعت سکوت جلوی شلوغ‌شدن چت را می‌گیرند. پین‌کردن فقط با انتخاب شما فعال می‌شود. رویداد قرمز تقویم از یک ساعت قبل با شمارش معکوس پین می‌شود و ۳۰ دقیقه بعد از انتشار خودکار برداشته می‌شود؛ ربات باید اجازه پین داشته باشد.
                  </p>
                  <div className={`rounded-md border p-2 text-xs ${calendarStatus?.active
                    ? "border-emerald-700/50 bg-emerald-500/10 text-emerald-200"
                    : "border-amber-700/50 bg-amber-500/10 text-amber-200"}`}>
                    📅 تقویم اقتصادی: {calendarStatus
                      ? `${calendarStatus.active ? "فعال" : "غیرفعال"} · ${calendarStatus.provider} · ${calendarStatus.reason}`
                      : "وضعیت تقویم در دسترس نیست؛ هشدارهای تقویم برای امنیت غیرفعال می‌مانند."}
                    {calendarStatus?.active && !calendarStatus.supports_actual
                      ? " هشدار نتیجه به منبعی با رقم منتشرشده نیاز دارد."
                      : ""}
                    {calendarStatus?.provider === "official" && (
                      <div className="mt-2 space-y-2">
                        <div>فقط منابع رسمی · اهمیت از دید GMIB · بدون پیش‌بینی تحلیلگران.</div>
                        {!!calendarStatus.source_status?.length && (
                          <ul className="space-y-1">
                            {calendarStatus.source_status.map((source) => (
                              <li key={source.source}>
                                <a className="underline" href={source.url} target="_blank" rel="noreferrer">{source.name}</a>
                                {` · زمان‌بندی ${source.schedule} · نتیجه ${source.result} · ${source.detail}`}
                              </li>
                            ))}
                          </ul>
                        )}
                        {!!calendarStatus.next_events?.length && (
                          <div>
                            <div className="font-semibold">رویدادهای رسمی بعدی</div>
                            <ul className="space-y-1">
                              {calendarStatus.next_events.slice(0, 6).map((event, index) => (
                                <li key={event.id ?? index}>
                                  {new Date(event.starts_at).toLocaleString("fa-IR", { timeZone: chat.timezone || "Asia/Tehran" })} · {event.currency} · {event.impact} ·{" "}
                                  {event.url
                                    ? <a className="underline" href={event.url} target="_blank" rel="noreferrer">{event.source}</a>
                                    : event.source}
                                  {` · ${chat.language === "fa" && event.title_fa ? event.title_fa : event.title}`}
                                  {event.actual ? ` · رقم منتشرشده ${event.actual}` : event.previous ? ` · قبلی ${event.previous}` : ""}
                                  {event.result_status ? ` · ${event.result_status}` : ""}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {!!calendarStatus.notices?.length && (
                          <ul className="list-disc ps-4 opacity-80">
                            {calendarStatus.notices.map((notice) => <li key={notice}>{notice}</li>)}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-6 gap-y-2">
                    {([
                      ["calendar_enabled", "هشدار و نتیجه تقویم", true],
                      ["sharp_moves_enabled", "حرکت تند قیمت (بیت‌کوین ۳٪ · طلا ۱٪ · نفت ۲٪ در یک ساعت)", true],
                      ["pin_red_calendar_events", "پین رویداد قرمز تقویم با شمارش معکوس", false],
                      ["pin_important", "پین‌کردن هشدارهای بحرانی", false],
                      ["quiet_hours_enabled", "ساعت سکوت", true],
                      ["quiet_bypass_critical", "عبور هشدار بحرانی از ساعت سکوت", true],
                    ] as Array<[string, string, boolean]>).map(([key, label, fallback]) => (
                      <div key={key} className="flex items-center gap-2">
                        <Switch
                          aria-label={label}
                          checked={Boolean(alertSetting(chat, key, fallback))}
                          disabled={disabled}
                          onCheckedChange={(v) => updateAlertSettings(chat, { [key]: v })}
                        />
                        <span className="text-sm">{label}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-end gap-3 text-xs text-purple-300">
                    <label>شروع سکوت
                      <Input type="time" className="mt-1 w-28 bg-[#241546] border-purple-800"
                        disabled={disabled}
                        defaultValue={String(alertSetting(chat, "quiet_start", "23:00"))}
                        onBlur={(e) => updateAlertSettings(chat, { quiet_start: e.target.value })} />
                    </label>
                    <label>پایان سکوت
                      <Input type="time" className="mt-1 w-28 bg-[#241546] border-purple-800"
                        disabled={disabled}
                        defaultValue={String(alertSetting(chat, "quiet_end", "07:00"))}
                        onBlur={(e) => updateAlertSettings(chat, { quiet_end: e.target.value })} />
                    </label>
                    {([
                      ["breaking_daily_cap", "خبر فوری در روز", 3],
                      ["breaking_cooldown_minutes", "فاصله خبر فوری (دقیقه)", 60],
                      ["calendar_daily_cap", "تقویم در روز", 6],
                      ["sharp_daily_cap", "حرکت تند در روز", 3],
                      ["sharp_cooldown_minutes", "فاصله حرکت تند (دقیقه)", 240],
                    ] as Array<[string, string, number]>).map(([key, label, fallback]) => (
                      <label key={key}>{label}
                        <Input type="number" min={0} className="mt-1 w-24 bg-[#241546] border-purple-800"
                          disabled={disabled}
                          defaultValue={Number(alertSetting(chat, key, fallback))}
                          onBlur={(e) => updateAlertSettings(chat, { [key]: Number(e.target.value) })} />
                      </label>
                    ))}
                    <span>ساعت‌ها بر اساس {chat.timezone} هستند. هشدار حرکت تند نفت به خوراک لحظه‌ای مجاز نیاز دارد و داده روزانه نفت زنده حساب نمی‌شود.</span>
                  </div>
                  <div>
                    <div className="text-xs text-purple-400 mb-1">هشدارهای اخیر</div>
                    {deliveries.filter((d) => d.chat_id === chat.id).slice(0, 5).length ? (
                      <ul className="space-y-1 text-xs text-purple-200">
                        {deliveries.filter((d) => d.chat_id === chat.id).slice(0, 5).map((d) => (
                          <li key={d.id}>
                            {new Date(d.created_at).toLocaleString("fa-IR", { timeZone: chat.timezone || "Asia/Tehran" })} · {d.alert_kind} · {d.status}
                            {d.pin_status !== "not_requested" ? ` · پین: ${d.pin_status}` : ""}
                            {d.payload?.title ? ` · ${d.payload.title}` : d.payload?.asset ? ` · ${d.payload.asset}` : ""}
                            {d.last_error ? ` · ${d.last_error}` : ""}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-purple-400">هنوز هشداری ارسال یا رد نشده است.</p>
                    )}
                  </div>
                  </div>
                </details>

                <div className="rounded-md border border-purple-900/60 bg-[#120b24] p-3 space-y-3">
                  <div className="flex flex-wrap items-end gap-3">
                    <div>
                      <div className="text-xs text-purple-400 mb-1">بازار گزارش آزمایشی</div>
                      <Select
                        value={chosenTestMarket ?? ""}
                        disabled={disabled || enabledMarkets.length === 0}
                        onValueChange={(v) => setTestMarket((d) => ({ ...d, [chat.id]: v }))}
                      >
                        <SelectTrigger className="w-44 bg-[#241546] border-purple-800">
                          <SelectValue placeholder="اول یک بازار را فعال کنید" />
                        </SelectTrigger>
                        <SelectContent className="bg-[#241546] border-purple-800">
                          {enabledMarkets.map((market) => (
                            <SelectItem key={market} value={market}>{MARKET_LABELS[market].fa}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-purple-700 text-purple-200"
                      disabled={disabled || !chosenTestMarket || !chat.is_active || sendingChatId === chat.id}
                      onClick={() => setConfirmChatId(chat.id)}
                    >
                      <Send className="w-4 h-4 mr-2" />
                      {isDemoMode ? "پیش‌نمایش گزارش" : "ارسال گزارش آزمایشی"}
                    </Button>
                    <span className="text-xs text-purple-400">
                      {!chat.is_active
                        ? "برای ارسال گزارش آزمایشی، چت را فعال کنید."
                        : "محدودیت گزارش دستی فعلاً غیرفعال است."}
                    </span>
                  </div>
                  {confirmChatId === chat.id && chosenTestMarket && (
                    <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-700/50 bg-amber-500/10 p-3">
                      <span className="text-sm text-amber-200">
                        {isDemoMode
                          ? `پیش‌نمایش محلی گزارش ${MARKET_LABELS[chosenTestMarket].fa} برای «${chat.title}» ساخته شود؟ چیزی به تلگرام ارسال نمی‌شود.`
                          : `یک گزارش ${MARKET_LABELS[chosenTestMarket].fa} همین حالا به «${chat.title}» ارسال شود؟`}
                      </span>
                      <Button size="sm" className="bg-purple-600 hover:bg-purple-500 text-white"
                        disabled={sendingChatId === chat.id}
                        onClick={() => sendTestReport(chat, chosenTestMarket)}>
                        {sendingChatId === chat.id ? "در حال ارسال…" : "تأیید ارسال"}
                      </Button>
                      <Button size="sm" variant="ghost" className="text-purple-200"
                        disabled={sendingChatId === chat.id}
                        onClick={() => setConfirmChatId(null)}>
                        لغو
                      </Button>
                    </div>
                  )}
                </div>
              </CardContent>
              )}
            </Card>
          );
        })}
      </div>

      {isDemoMode && previewResult && (
        <Card className="mt-6 bg-[#1a1033] border-emerald-700/60">
          <CardHeader>
            <CardTitle className="text-emerald-300 text-base">پیش‌نمایش نمایشی ساخته شد</CardTitle>
            <p className="text-xs text-purple-300">
              {previewResult.title} · {new Date(previewResult.generatedAt).toLocaleString("fa-IR")}
            </p>
          </CardHeader>
          <CardContent>
            <div className="rounded-md border border-purple-800 bg-[#120b24] p-4 text-sm text-purple-100">
              {previewResult.text}
            </div>
            <p className="mt-3 text-xs text-emerald-300">
              فقط در همین مرورگر ذخیره شد؛ پیام تلگرامی ارسال نشد و به نسخه واقعی وصل نشد.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
