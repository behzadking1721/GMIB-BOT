"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarClock, ChevronDown, Plus, Search } from "lucide-react";
import { isDemoMode, isReadOnlyPreview, supabase } from "@/lib/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { readDashboardCache, writeDashboardCache } from "@/lib/dashboard-cache";
import { MARKET_IDENTITY } from "@/lib/market-theme";
import {
  COMMON_TIMEZONES,
  DEFAULT_SCHEDULE_TIMES,
  MAX_SCHEDULES_PER_MARKET,
  SCHEDULE_STATE_LABELS,
  chatTypeLabelFa,
  computedNextRun,
  formatScheduleDateFa,
  formatTimeFa,
  friendlyScheduleError,
  holidayNoteForNextRun,
  normalizeScheduleSearch,
  sameTimeConflicts,
  scheduleDeliveryState,
  validateScheduleTime,
  type ScheduleLike,
} from "@/lib/schedule-settings";
import {
  MARKETS,
  MARKET_LABELS,
  isValidTimeZone,
  nextRunUtc,
  normalizeEnabledMarkets,
  type Market,
} from "../../../supabase/functions/_shared/chat-settings";

interface Chat {
  id: string;
  title: string;
  type: string;
  language: string;
  timezone: string;
  enabled_markets: string[];
  is_active: boolean;
  onboarding_status?: string;
  asset_preferences?: Record<string, unknown> | null;
}

type Schedule = ScheduleLike;

const OPEN_CHATS_STORAGE_KEY = "gmib-schedules-open-chats-v1";
const PRIMARY_MARKETS: Market[] = ["crypto", "forex", "commodities"];
const OTHER_MARKETS: Market[] = ["stocks", "iranian", "economy"];

function timezoneOptions(current: string): string[] {
  return COMMON_TIMEZONES.includes(current as (typeof COMMON_TIMEZONES)[number])
    ? [...COMMON_TIMEZONES]
    : [current, ...COMMON_TIMEZONES].filter(Boolean);
}

export default function SchedulesPage() {
  const { toast } = useToast();
  const cached = readDashboardCache<{ chats: Chat[]; rows: Schedule[] }>("schedules");
  const [chats, setChats] = useState<Chat[]>(cached?.chats ?? []);
  const [rows, setRows] = useState<Schedule[]>(cached?.rows ?? []);
  const [loading, setLoading] = useState(!cached);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [openChatIds, setOpenChatIds] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [marketFilter, setMarketFilter] = useState("all");
  const [timeDrafts, setTimeDrafts] = useState<Record<string, string>>({});
  const [addDrafts, setAddDrafts] = useState<Record<string, string>>({});
  const [timezoneDrafts, setTimezoneDrafts] = useState<Record<string, string>>({});
  const disabled = isReadOnlyPreview || busyKey !== null;

  const load = useCallback(async () => {
    if (!readDashboardCache("schedules")) setLoading(true);
    setLoadError(null);
    const [chatResult, scheduleResult] = await Promise.all([
      supabase
        .from("chats")
        .select("id,title,type,language,timezone,enabled_markets,is_active,onboarding_status,asset_preferences")
        .neq("type", "private")
        .order("created_at", { ascending: false }),
      supabase
        .from("schedules")
        .select("id,chat_id,report_type,enabled,time_of_day,last_run_at,next_run_at")
        .order("time_of_day"),
    ]);
    const firstError = chatResult.error ?? scheduleResult.error;
    if (firstError) setLoadError(firstError.message);
    const nextChats = (chatResult.data as Chat[]) ?? [];
    const nextRows = (scheduleResult.data as Schedule[]) ?? [];
    setChats(nextChats);
    setRows(nextRows);
    if (!firstError) writeDashboardCache("schedules", { chats: nextChats, rows: nextRows });
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (loading || openChatIds !== null) return;
    let stored: string[] | null = null;
    try {
      const parsed = JSON.parse(window.localStorage.getItem(OPEN_CHATS_STORAGE_KEY) ?? "null");
      if (Array.isArray(parsed)) stored = parsed.filter((id): id is string => typeof id === "string");
    } catch {
      stored = null;
    }
    if (stored) {
      const known = new Set(chats.map((chat) => chat.id));
      setOpenChatIds(stored.filter((id) => known.has(id)));
    } else {
      setOpenChatIds(chats.length === 1 ? [chats[0].id] : []);
    }
  }, [chats, loading, openChatIds]);

  useEffect(() => {
    if (openChatIds === null) return;
    try {
      window.localStorage.setItem(OPEN_CHATS_STORAGE_KEY, JSON.stringify(openChatIds));
    } catch {
      // Accordion still works without browser storage.
    }
  }, [openChatIds]);

  const visibleChats = useMemo(() => {
    const normalized = normalizeScheduleSearch(query);
    return chats.filter((chat) => {
      if (typeFilter === "group" && !["group", "supergroup"].includes(chat.type)) return false;
      if (typeFilter === "channel" && chat.type !== "channel") return false;
      if (typeFilter === "private" && chat.type !== "private") return false;
      const chatRows = rows.filter((row) => row.chat_id === chat.id);
      const enabledRows = chatRows.filter((row) => row.enabled);
      if (statusFilter === "active" && !chat.is_active) return false;
      if (statusFilter === "inactive" && chat.is_active) return false;
      if (statusFilter === "scheduled" && enabledRows.length === 0) return false;
      if (statusFilter === "unscheduled" && enabledRows.length > 0) return false;
      if (statusFilter === "conflict" && sameTimeConflicts(rows, chat.id).length === 0) return false;
      if (marketFilter !== "all") {
        const market = marketFilter as Market;
        if (!normalizeEnabledMarkets(chat.enabled_markets).includes(market) &&
            !chatRows.some((row) => row.report_type === market)) return false;
      }
      if (!normalized) return true;
      const searchable = [
        chat.title,
        chatTypeLabelFa(chat.type),
        chat.timezone,
        ...normalizeEnabledMarkets(chat.enabled_markets).map((market) => MARKET_LABELS[market].fa),
        ...chatRows.flatMap((row) => [row.report_type, row.time_of_day, formatTimeFa(row.time_of_day)]),
      ].join(" ");
      return normalizeScheduleSearch(searchable).includes(normalized);
    });
  }, [chats, marketFilter, query, rows, statusFilter, typeFilter]);

  const summary = useMemo(() => {
    const enabled = rows.filter((row) => row.enabled);
    const nextRuns = chats.flatMap((chat) => rows
      .filter((row) => row.chat_id === chat.id && chat.is_active &&
        normalizeEnabledMarkets(chat.enabled_markets).includes(row.report_type as Market))
      .map((row) => computedNextRun(row, chat.timezone))
      .filter((date): date is Date => Boolean(date)));
    return {
      activeChats: chats.filter((chat) => chat.is_active).length,
      enabled: enabled.length,
      conflicts: chats.reduce((count, chat) => count + sameTimeConflicts(rows, chat.id).length, 0),
      next: nextRuns.sort((a, b) => a.getTime() - b.getTime())[0] ?? null,
    };
  }, [chats, rows]);

  const runSave = async (key: string, action: () => Promise<void>, successTitle: string) => {
    if (disabled) return;
    setBusyKey(key);
    try {
      await action();
      await load();
      toast({ title: successTitle });
    } catch (error) {
      toast({
        title: "ذخیره انجام نشد",
        description: friendlyScheduleError(error instanceof Error ? error.message : String(error)),
        variant: "destructive",
      });
      await load();
    } finally {
      setBusyKey(null);
    }
  };

  const ensureMarketEnabled = async (chat: Chat, market: Market) => {
    const enabledMarkets = normalizeEnabledMarkets(chat.enabled_markets);
    if (enabledMarkets.includes(market)) return;
    const assetPreferences = market === "commodities" &&
      !(chat.asset_preferences && typeof chat.asset_preferences === "object" &&
        Array.isArray((chat.asset_preferences as { commodities?: unknown }).commodities) &&
        ((chat.asset_preferences as { commodities: unknown[] }).commodities.length > 0))
      ? { ...(chat.asset_preferences ?? {}), commodities: ["gold", "oil"] }
      : chat.asset_preferences;
    const { error } = await supabase.from("chats").update({
      enabled_markets: [...enabledMarkets, market],
      ...(assetPreferences !== chat.asset_preferences ? { asset_preferences: assetPreferences } : {}),
    }).eq("id", chat.id);
    if (error) throw new Error(error.message);
  };

  const toggleSchedule = (chat: Chat, market: Market, schedule: Schedule, enabled: boolean) =>
    runSave(`toggle:${schedule.id}`, async () => {
      if (enabled) await ensureMarketEnabled(chat, market);
      const next = enabled
        ? nextRunUtc(new Date(), schedule.time_of_day, chat.timezone || "Asia/Tehran")
        : null;
      if (enabled && !next) throw new Error("ساعت یا منطقه زمانی معتبر نیست.");
      const { error } = await supabase.from("schedules").update({
        enabled,
        next_run_at: next?.toISOString() ?? null,
      }).eq("id", schedule.id);
      if (error) throw new Error(error.message);
    }, enabled ? "ساعت گزارش روشن شد" : "ساعت گزارش خاموش شد");

  const saveScheduleTime = (chat: Chat, market: Market, schedule: Schedule) => {
    const draft = timeDrafts[schedule.id] ?? schedule.time_of_day;
    const validation = validateScheduleTime(rows, chat.id, market, draft, schedule.id);
    if (validation) {
      toast({ title: "ساعت ذخیره نشد", description: validation, variant: "destructive" });
      return;
    }
    void runSave(`time:${schedule.id}`, async () => {
      const next = schedule.enabled
        ? nextRunUtc(new Date(), draft, chat.timezone || "Asia/Tehran")
        : null;
      if (schedule.enabled && !next) throw new Error("ساعت یا منطقه زمانی معتبر نیست.");
      const { error } = await supabase.from("schedules").update({
        time_of_day: draft,
        next_run_at: next?.toISOString() ?? null,
      }).eq("id", schedule.id);
      if (error) throw new Error(error.message);
      setTimeDrafts((current) => {
        const nextDrafts = { ...current };
        delete nextDrafts[schedule.id];
        return nextDrafts;
      });
    }, "ساعت گزارش ذخیره شد");
  };

  const addSchedule = (chat: Chat, market: Market) => {
    const key = `${chat.id}:${market}`;
    const draft = addDrafts[key] ?? "";
    const validation = validateScheduleTime(rows, chat.id, market, draft);
    if (validation) {
      toast({ title: "ساعت اضافه نشد", description: validation, variant: "destructive" });
      return;
    }
    void runSave(`add:${key}`, async () => {
      await ensureMarketEnabled(chat, market);
      const next = nextRunUtc(new Date(), draft, chat.timezone || "Asia/Tehran");
      if (!next) throw new Error("ساعت یا منطقه زمانی معتبر نیست.");
      const { error } = await supabase.from("schedules").insert({
        chat_id: chat.id,
        report_type: market,
        enabled: true,
        time_of_day: draft,
        next_run_at: next.toISOString(),
      });
      if (error) throw new Error(error.message);
      setAddDrafts((current) => ({ ...current, [key]: "" }));
    }, "ساعت گزارش اضافه و روشن شد");
  };

  const addDefaultSchedules = (chat: Chat, market: Market) =>
    runSave(`defaults:${chat.id}:${market}`, async () => {
      await ensureMarketEnabled(chat, market);
      const defaults = DEFAULT_SCHEDULE_TIMES.map((timeOfDay) => ({
        chat_id: chat.id,
        report_type: market,
        enabled: true,
        time_of_day: timeOfDay,
        next_run_at: nextRunUtc(new Date(), timeOfDay, chat.timezone || "Asia/Tehran")?.toISOString() ?? null,
      }));
      const { error } = await supabase.from("schedules").upsert(defaults, {
        onConflict: "chat_id,report_type,time_of_day",
        ignoreDuplicates: true,
      });
      if (error) throw new Error(error.message);
    }, "ساعت‌های پیش‌فرض ۰۸:۰۰ و ۲۰:۰۰ اضافه شدند");

  const disableMarketSchedules = (chat: Chat, market: Market) =>
    runSave(`disable-market:${chat.id}:${market}`, async () => {
      const { error } = await supabase.from("schedules")
        .update({ enabled: false, next_run_at: null })
        .eq("chat_id", chat.id)
        .eq("report_type", market);
      if (error) throw new Error(error.message);
    }, "همه ساعت‌های این بازار خاموش شدند");

  const enableMarket = (chat: Chat, market: Market) =>
    runSave(`enable-market:${chat.id}:${market}`, async () => {
      await ensureMarketEnabled(chat, market);
    }, "بازار برای این چت فعال شد");

  const saveTimezone = (chat: Chat) => {
    const draft = (timezoneDrafts[chat.id] ?? chat.timezone).trim();
    if (!isValidTimeZone(draft)) {
      toast({
        title: "منطقه زمانی ذخیره نشد",
        description: "یک منطقه زمانی معتبر مثل Asia/Tehran انتخاب کنید.",
        variant: "destructive",
      });
      return;
    }
    void runSave(`timezone:${chat.id}`, async () => {
      const { error } = await supabase.from("chats").update({ timezone: draft }).eq("id", chat.id);
      if (error) throw new Error(error.message);
      for (const schedule of rows.filter((row) => row.chat_id === chat.id)) {
        const next = schedule.enabled ? nextRunUtc(new Date(), schedule.time_of_day, draft) : null;
        const { error: scheduleError } = await supabase.from("schedules")
          .update({ next_run_at: next?.toISOString() ?? null })
          .eq("id", schedule.id);
        if (scheduleError) throw new Error(scheduleError.message);
      }
      setTimezoneDrafts((current) => {
        const nextDrafts = { ...current };
        delete nextDrafts[chat.id];
        return nextDrafts;
      });
    }, "منطقه زمانی و گزارش‌های بعدی به‌روز شدند");
  };

  const toggleChatOpen = (chatId: string) => {
    setOpenChatIds((current) => {
      const open = current ?? [];
      return open.includes(chatId) ? open.filter((id) => id !== chatId) : [...open, chatId];
    });
  };

  const renderMarket = (chat: Chat, market: Market) => {
    const marketRows = rows
      .filter((row) => row.chat_id === chat.id && row.report_type === market)
      .sort((a, b) => a.time_of_day.localeCompare(b.time_of_day));
    const marketOn = normalizeEnabledMarkets(chat.enabled_markets).includes(market);
    const enabledRows = marketRows.filter((row) => row.enabled);
    const nextRuns = enabledRows
      .map((row) => ({ row, next: computedNextRun(row, chat.timezone) }))
      .filter((item): item is { row: Schedule; next: Date } => Boolean(item.next))
      .sort((a, b) => a.next.getTime() - b.next.getTime());
    const next = nextRuns[0];
    const lastRun = marketRows.map((row) => row.last_run_at).filter(Boolean).sort().at(-1) ?? null;
    const holidayNote = next ? holidayNoteForNextRun(market, next.next, chat.timezone) : null;
    const addKey = `${chat.id}:${market}`;
    const addDraft = addDrafts[addKey] ?? "";
    const addValidation = addDraft ? validateScheduleTime(rows, chat.id, market, addDraft) : null;

    return (
      <section key={market} className="rounded-xl border border-purple-900/60 bg-[#120b24] p-3 sm:p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-bold" style={{ color: MARKET_IDENTITY[market].hex }}>
              {MARKET_IDENTITY[market].square} {MARKET_LABELS[market].fa}
            </h3>
            <p className="mt-1 text-xs leading-6 text-purple-300">
              {marketOn ? "بازار برای این چت فعال است." : "بازار برای این چت خاموش است؛ ساعت روشن به‌تنهایی گزارش نمی‌فرستد."}
              {" "}{enabledRows.length.toLocaleString("fa-IR")} ساعت روشن از {marketRows.length.toLocaleString("fa-IR")} ساعت ثبت‌شده.
            </p>
          </div>
          <Badge className={marketOn
            ? "border border-emerald-600/40 bg-emerald-500/20 text-emerald-300"
            : "border border-amber-600/40 bg-amber-500/20 text-amber-200"}>
            {marketOn ? "بازار فعال" : "بازار خاموش"}
          </Badge>
        </div>

        <div className="mt-3 grid gap-2 text-xs leading-6 text-purple-300 sm:grid-cols-2">
          <p>
            <span className="text-purple-400">گزارش بعدی: </span>
            {!enabledRows.length
              ? "زمان‌بندی روشن ندارد"
              : !chat.is_active
                ? "چت خاموش است؛ ارسال نمی‌شود"
                : !marketOn
                  ? "بازار خاموش است؛ ارسال نمی‌شود"
                  : next
                    ? `${formatScheduleDateFa(next.next, chat.timezone)} (${chat.timezone})`
                    : "قابل محاسبه نیست؛ ساعت یا منطقه زمانی را بررسی کنید"}
          </p>
          <p>
            <span className="text-purple-400">آخرین گزارش زمان‌بندی‌شده موفق: </span>
            {lastRun ? `${formatScheduleDateFa(lastRun, chat.timezone)} (${chat.timezone})` : "هنوز ثبت نشده"}
          </p>
        </div>
        {holidayNote && (
          <p role="status" className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-6 text-amber-100">
            ⏸️ {holidayNote}
          </p>
        )}

        {marketRows.length ? (
          <div className="mt-3 divide-y divide-purple-900/50 rounded-lg border border-purple-900/50">
            {marketRows.map((schedule) => {
              const draft = timeDrafts[schedule.id] ?? schedule.time_of_day;
              const changed = draft !== schedule.time_of_day;
              const validation = changed
                ? validateScheduleTime(rows, chat.id, market, draft, schedule.id)
                : null;
              const state = scheduleDeliveryState(chat, market, schedule);
              const rowNext = computedNextRun(schedule, chat.timezone);
              return (
                <div key={schedule.id} className="space-y-3 px-3 py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex min-h-11 items-center gap-2">
                      <Switch
                        checked={schedule.enabled}
                        disabled={disabled}
                        aria-label={`ساعت ${formatTimeFa(schedule.time_of_day)} گزارش ${MARKET_LABELS[market].fa} برای ${chat.title}`}
                        onCheckedChange={(enabled) => void toggleSchedule(chat, market, schedule, enabled)}
                      />
                      <span className="text-sm font-semibold">{formatTimeFa(schedule.time_of_day)}</span>
                    </div>
                    <Badge className={state === "will-send"
                      ? "border border-emerald-600/40 bg-emerald-500/20 text-emerald-300"
                      : "border border-purple-700 bg-white/5 text-purple-300"}>
                      {SCHEDULE_STATE_LABELS[state]}
                    </Badge>
                    <span className="text-xs text-purple-400">
                      {schedule.enabled && rowNext
                        ? `بعدی: ${formatScheduleDateFa(rowNext, chat.timezone)}`
                        : schedule.last_run_at
                          ? `آخرین موفق: ${formatScheduleDateFa(schedule.last_run_at, chat.timezone)}`
                          : "هنوز گزارش موفقی ثبت نشده"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="text-xs text-purple-300">
                      ویرایش ساعت
                      <Input
                        type="time"
                        dir="ltr"
                        value={draft}
                        disabled={disabled}
                        aria-label={`ویرایش ساعت گزارش ${MARKET_LABELS[market].fa} برای ${chat.title}`}
                        onChange={(event) => setTimeDrafts((current) => ({ ...current, [schedule.id]: event.target.value }))}
                        className="mt-1 min-h-11 w-36 border-purple-800 bg-[#241546] text-left"
                      />
                    </label>
                    <Button
                      type="button"
                      size="sm"
                      disabled={disabled || !changed || Boolean(validation)}
                      onClick={() => saveScheduleTime(chat, market, schedule)}
                      className="min-h-11 bg-purple-600 hover:bg-purple-500"
                    >
                      ذخیره ساعت
                    </Button>
                    {changed && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => setTimeDrafts((current) => {
                          const nextDrafts = { ...current };
                          delete nextDrafts[schedule.id];
                          return nextDrafts;
                        })}
                        className="min-h-11 border-purple-700 text-purple-200"
                      >
                        برگشت
                      </Button>
                    )}
                  </div>
                  {validation && <p role="alert" className="text-xs text-red-300">{validation}</p>}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-3 rounded-lg border border-purple-900/50 bg-white/5 px-3 py-3 text-sm leading-7 text-purple-300">
            برای این بازار هنوز ساعتی ثبت نشده است. ساعت دلخواه اضافه کنید یا پیش‌فرض ۰۸:۰۰ و ۲۰:۰۰ را بسازید.
          </p>
        )}

        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs text-purple-300">
            ساعت تازه
            <Input
              type="time"
              dir="ltr"
              value={addDraft}
              disabled={disabled || marketRows.length >= MAX_SCHEDULES_PER_MARKET}
              aria-label={`ساعت تازه گزارش ${MARKET_LABELS[market].fa} برای ${chat.title}`}
              onChange={(event) => setAddDrafts((current) => ({ ...current, [addKey]: event.target.value }))}
              className="mt-1 min-h-11 w-36 border-purple-800 bg-[#241546] text-left"
            />
          </label>
          <Button
            type="button"
            size="sm"
            disabled={disabled || !addDraft || Boolean(addValidation)}
            onClick={() => addSchedule(chat, market)}
            className="min-h-11 bg-purple-600 hover:bg-purple-500"
          >
            <Plus className="me-1 h-4 w-4" aria-hidden="true" />
            افزودن و روشن‌کردن
          </Button>
          {!marketRows.length && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => void addDefaultSchedules(chat, market)}
              className="min-h-11 border-purple-700 text-purple-200"
            >
              افزودن ۰۸:۰۰ و ۲۰:۰۰
            </Button>
          )}
          {!marketOn && enabledRows.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => void enableMarket(chat, market)}
              className="min-h-11 border-amber-600/60 text-amber-100"
            >
              فعال‌کردن بازار
            </Button>
          )}
          {enabledRows.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => void disableMarketSchedules(chat, market)}
              className="min-h-11 border-red-700/60 text-red-200"
            >
              خاموش‌کردن همه ساعت‌های این بازار
            </Button>
          )}
        </div>
        {addValidation && <p role="alert" className="mt-2 text-xs text-red-300">{addValidation}</p>}
        {marketRows.length >= MAX_SCHEDULES_PER_MARKET && (
          <p className="mt-2 text-xs text-purple-400">
            سقف {MAX_SCHEDULES_PER_MARKET.toLocaleString("fa-IR")} ساعت برای این بازار پر شده است؛ ساعت موجود را ویرایش یا خاموش کنید.
          </p>
        )}
      </section>
    );
  };

  return (
    <div dir="rtl" lang="fa">
      <h1 className="mb-1 flex items-center gap-2 text-2xl font-bold">
        <CalendarClock className="h-6 w-6 text-purple-300" aria-hidden="true" />
        زمان‌بندی‌ها
      </h1>
      <p className="mb-4 text-sm leading-7 text-purple-300">
        ساعت گزارش روزانه هر گروه و کانال جداست و با منطقه زمانی همان چت محاسبه می‌شود.
        گزارش فقط وقتی ارسال می‌شود که چت فعال، بازار فعال و ساعت روشن باشد. تغییر یک چت روی چت‌های دیگر اثر نمی‌گذارد.
      </p>

      <Card className="mb-4 border-amber-500/30 bg-[#17102b]">
        <CardContent className="space-y-2 py-4 text-sm leading-7 text-purple-200">
          <p>
            هر ساعت را جداگانه روشن یا خاموش کنید؛ روشن‌کردن یک ساعت، بقیه ساعت‌های خاموش را خودکار روشن نمی‌کند.
            ویرایش ساعت فقط با دکمه «ذخیره ساعت» ثبت می‌شود.
          </p>
          <p className="text-xs leading-6 text-purple-400">
            زمان‌بندی روزانه است. در تعطیلی کریسمس و سال نوی میلادی، گزارش فارکس و طلا و نفت حذف نمی‌شود؛
            با برچسب «بازار تعطیل» و آخرین قیمت پیش از تعطیلی می‌آید. کریپتو از این تعطیلی اثر نمی‌گیرد.
            فعال یا خاموش‌کردن خود چت در{" "}
            <Link href="/dashboard/chats" className="font-semibold text-amber-200 underline">گروه‌ها و کانال‌ها</Link>
            {" "}انجام می‌شود.
          </p>
          {isReadOnlyPreview && <p className="text-amber-300">در پیش‌نمایش فقط‌خواندنی، تغییر زمان‌بندی غیرفعال است.</p>}
          {isDemoMode && <p className="text-amber-300">فضای نمایشی است؛ تغییرات فقط در همین مرورگر می‌ماند.</p>}
        </CardContent>
      </Card>

      {!loading && !loadError && chats.length > 0 && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ["چت فعال", summary.activeChats.toLocaleString("fa-IR")],
            ["ساعت روشن", summary.enabled.toLocaleString("fa-IR")],
            ["هم‌زمانی بازارها", summary.conflicts.toLocaleString("fa-IR")],
            ["نزدیک‌ترین گزارش", summary.next ? formatScheduleDateFa(summary.next, "Asia/Tehran") + " تهران" : "ندارد"],
          ].map(([label, value]) => (
            <Card key={label} className="border-purple-900/50 bg-[#1a1033]">
              <CardContent className="py-4">
                <div className="text-xs text-purple-400">{label}</div>
                <div className="mt-1 break-words text-lg font-bold text-purple-50">{value}</div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {loading && <p role="status" className="text-sm text-purple-300">در حال بارگذاری زمان‌بندی‌ها…</p>}
      {!loading && loadError && (
        <div role="alert" className="mb-4 rounded-lg border border-red-500/40 bg-red-950/50 px-4 py-3 text-sm text-red-100">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>زمان‌بندی‌ها بارگذاری نشدند.</span>
            <Button size="sm" variant="outline" className="min-h-11 border-red-400/50 text-red-100" onClick={() => void load()}>
              تلاش دوباره
            </Button>
          </div>
          <p className="mt-2 break-words text-xs text-red-300">{friendlyScheduleError(loadError)}</p>
        </div>
      )}

      {!loading && !loadError && chats.length === 0 && (
        <Card className="border-purple-900/50 bg-[#1a1033]">
          <CardContent className="space-y-4 py-8 text-center text-purple-300">
            <p>هنوز گروه یا کانالی به حساب شما وصل نشده است؛ پس زمان‌بندی‌ای برای تنظیم وجود ندارد.</p>
            <Button asChild className="min-h-11 bg-purple-600 hover:bg-purple-500">
              <Link href="/dashboard/chats">رفتن به گروه‌ها و کانال‌ها</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {!loading && !loadError && chats.length > 0 && (
        <Card className="mb-4 border-purple-900/50 bg-[#1a1033]">
          <CardContent className="space-y-3 py-4">
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-purple-400" aria-hidden="true" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="جست‌وجوی زمان‌بندی"
                placeholder="جست‌وجوی نام چت، بازار، ساعت یا منطقه زمانی…"
                className="min-h-11 border-purple-800 bg-[#241546] ps-10"
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} aria-label="فیلتر نوع چت"
                className="min-h-11 rounded-md border border-purple-800 bg-[#241546] px-3 text-sm text-purple-100">
                <option value="all">همه نوع‌ها</option>
                <option value="group">فقط گروه‌ها</option>
                <option value="channel">فقط کانال‌ها</option>
                <option value="private">فقط چت‌های خصوصی</option>
              </select>
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="فیلتر وضعیت زمان‌بندی"
                className="min-h-11 rounded-md border border-purple-800 bg-[#241546] px-3 text-sm text-purple-100">
                <option value="all">همه وضعیت‌ها</option>
                <option value="active">چت فعال</option>
                <option value="inactive">چت خاموش</option>
                <option value="scheduled">دارای ساعت روشن</option>
                <option value="unscheduled">بدون ساعت روشن</option>
                <option value="conflict">دارای گزارش هم‌زمان</option>
              </select>
              <select value={marketFilter} onChange={(event) => setMarketFilter(event.target.value)} aria-label="فیلتر بازار"
                className="min-h-11 rounded-md border border-purple-800 bg-[#241546] px-3 text-sm text-purple-100">
                <option value="all">همه بازارها</option>
                {MARKETS.map((market) => <option key={market} value={market}>{MARKET_LABELS[market].fa}</option>)}
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-purple-300">
              <span>{visibleChats.length.toLocaleString("fa-IR")} از {chats.length.toLocaleString("fa-IR")} چت نمایش داده می‌شود.</span>
              <span className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" className="min-h-11 border-purple-700 text-purple-200"
                  onClick={() => setOpenChatIds((current) => Array.from(new Set([...(current ?? []), ...visibleChats.map((chat) => chat.id)])))}>
                  باز کردن همه
                </Button>
                <Button type="button" size="sm" variant="outline" className="min-h-11 border-purple-700 text-purple-200"
                  onClick={() => setOpenChatIds((current) => (current ?? []).filter((id) => !visibleChats.some((chat) => chat.id === id)))}>
                  بستن همه
                </Button>
                {(query || typeFilter !== "all" || statusFilter !== "all" || marketFilter !== "all") && (
                  <Button type="button" size="sm" variant="outline" className="min-h-11 border-purple-700 text-purple-200"
                    onClick={() => { setQuery(""); setTypeFilter("all"); setStatusFilter("all"); setMarketFilter("all"); }}>
                    پاک کردن جست‌وجو و فیلترها
                  </Button>
                )}
              </span>
            </div>
          </CardContent>
        </Card>
      )}

      {!loading && !loadError && chats.length > 0 && visibleChats.length === 0 && (
        <Card className="mb-4 border-purple-900/50 bg-[#1a1033]">
          <CardContent className="space-y-3 py-8 text-center text-purple-300">
            <p>چتی با این جست‌وجو و فیلتر پیدا نشد.</p>
            <Button type="button" variant="outline" className="min-h-11 border-purple-700 text-purple-200"
              onClick={() => { setQuery(""); setTypeFilter("all"); setStatusFilter("all"); setMarketFilter("all"); }}>
              پاک کردن جست‌وجو و فیلترها
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="space-y-4">
        {visibleChats.map((chat) => {
          const chatRows = rows.filter((row) => row.chat_id === chat.id);
          const enabledRows = chatRows.filter((row) => row.enabled);
          const conflicts = sameTimeConflicts(rows, chat.id);
          const unknownRows = chatRows.filter((row) => !(MARKETS as readonly string[]).includes(row.report_type));
          const enabledMarkets = normalizeEnabledMarkets(chat.enabled_markets);
          const nextRuns = enabledRows
            .filter((row) => enabledMarkets.includes(row.report_type as Market))
            .map((row) => ({ row, next: computedNextRun(row, chat.timezone) }))
            .filter((item): item is { row: Schedule; next: Date } => Boolean(item.next))
            .sort((a, b) => a.next.getTime() - b.next.getTime());
          const next = nextRuns[0];
          const lastRun = chatRows.map((row) => row.last_run_at).filter(Boolean).sort().at(-1) ?? null;
          const isOpen = openChatIds?.includes(chat.id) ?? false;
          const detailsId = `schedule-settings-${chat.id}`;
          const toggleId = `schedule-toggle-${chat.id}`;
          const timezoneDraft = timezoneDrafts[chat.id] ?? chat.timezone;
          const visibleMarkets = marketFilter === "all" ? MARKETS : [marketFilter as Market];

          return (
            <Card key={chat.id} className="border-purple-900/50 bg-[#1a1033]">
              <CardHeader className="p-3 sm:p-4">
                <button
                  id={toggleId}
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={detailsId}
                  aria-label={`${isOpen ? "بستن" : "باز کردن"} زمان‌بندی‌های ${chat.title}`}
                  onClick={() => toggleChatOpen(chat.id)}
                  className="min-h-11 w-full rounded-lg px-2 py-1 text-start focus:outline-none focus:ring-2 focus:ring-purple-400"
                >
                  <span className="flex min-w-0 items-start gap-2">
                    <ChevronDown className={`mt-1 h-5 w-5 shrink-0 text-purple-300 transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span dir="auto" className="block break-words text-base font-bold leading-7">{chat.title}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-2 text-xs font-normal leading-6 text-purple-300">
                        <Badge className={chat.is_active
                          ? "border border-emerald-600/40 bg-emerald-500/20 text-emerald-300"
                          : "border border-red-600/40 bg-red-500/20 text-red-300"}>
                          {chat.is_active ? "چت فعال" : "چت خاموش"}
                        </Badge>
                        <span>{chatTypeLabelFa(chat.type)}</span>
                        <span aria-hidden="true">·</span>
                        <span dir="ltr">{chat.timezone}</span>
                        <span aria-hidden="true">·</span>
                        <span>{enabledRows.length.toLocaleString("fa-IR")} ساعت روشن</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {!chat.is_active
                            ? "گزارش خودکار ارسال نمی‌شود"
                            : next
                              ? `گزارش بعدی: ${MARKET_LABELS[next.row.report_type as Market].fa}، ${formatScheduleDateFa(next.next, chat.timezone)}`
                              : "گزارش بعدی ندارد"}
                        </span>
                        {conflicts.length > 0 && (
                          <Badge className="border border-amber-600/40 bg-amber-500/20 text-amber-200">
                            {conflicts.length.toLocaleString("fa-IR")} هم‌زمانی
                          </Badge>
                        )}
                      </span>
                    </span>
                  </span>
                </button>
              </CardHeader>

              {isOpen && (
                <CardContent id={detailsId} role="region" aria-labelledby={toggleId}
                  className="space-y-4 border-t border-purple-900/50 pt-5">
                  {!chat.is_active && (
                    <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm leading-7 text-amber-100">
                      این چت خاموش است؛ ساعت‌ها ذخیره می‌شوند، اما تا وقتی چت در گروه‌ها و کانال‌ها فعال نشود گزارش خودکار ارسال نمی‌شود.
                    </p>
                  )}
                  {conflicts.length > 0 && (
                    <div role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm leading-7 text-amber-100">
                      <strong>گزارش‌های هم‌زمان:</strong>{" "}
                      {conflicts.map((conflict) => `${formatTimeFa(conflict.timeOfDay)} (${conflict.markets.map((market) => MARKET_LABELS[market as Market]?.fa ?? market).join("، ")})`).join("؛ ")}
                      . این‌ها حذف نمی‌شوند و با فاصله کوتاه پشت سر هم ارسال می‌شوند؛ اگر شلوغ است ساعت یکی را جابه‌جا کنید.
                    </div>
                  )}
                  {unknownRows.length > 0 && (
                    <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm leading-7 text-red-100">
                      {unknownRows.length.toLocaleString("fa-IR")} زمان‌بندی با نوع بازار ناشناخته وجود دارد و در این صفحه تغییر داده نمی‌شود.
                    </p>
                  )}

                  <div className="flex flex-wrap items-end gap-2 rounded-xl border border-purple-900/60 bg-[#120b24] p-3 sm:p-4">
                    <label className="min-w-56 flex-1 text-xs text-purple-300">
                      منطقه زمانی این چت
                      <select
                        value={timezoneDraft}
                        disabled={disabled}
                        aria-label={`منطقه زمانی ${chat.title}`}
                        onChange={(event) => setTimezoneDrafts((current) => ({ ...current, [chat.id]: event.target.value }))}
                        className="mt-1 min-h-11 w-full rounded-md border border-purple-800 bg-[#241546] px-3 text-sm text-purple-100"
                        dir="ltr"
                      >
                        {timezoneOptions(chat.timezone).map((zone) => <option key={zone} value={zone}>{zone}</option>)}
                      </select>
                    </label>
                    <Button type="button" size="sm" disabled={disabled || timezoneDraft === chat.timezone}
                      onClick={() => saveTimezone(chat)} className="min-h-11 bg-purple-600 hover:bg-purple-500">
                      ذخیره منطقه زمانی
                    </Button>
                    <p className="w-full text-xs leading-6 text-purple-400">
                      آخرین گزارش زمان‌بندی‌شده موفق این چت:{" "}
                      {lastRun ? `${formatScheduleDateFa(lastRun, chat.timezone)} (${chat.timezone})` : "هنوز ثبت نشده"}.
                      تغییر منطقه زمانی، ساعت دیواری را نگه می‌دارد و زمان گزارش بعدی را دوباره محاسبه می‌کند.
                    </p>
                  </div>

                  <div className="grid gap-4 xl:grid-cols-2">
                    {visibleMarkets.filter((market) => PRIMARY_MARKETS.includes(market)).map((market) => renderMarket(chat, market))}
                  </div>
                  {visibleMarkets.some((market) => OTHER_MARKETS.includes(market)) && (
                    <details className="rounded-xl border border-purple-900/60 bg-[#120b24] p-4" open={marketFilter !== "all"}>
                      <summary className="min-h-11 cursor-pointer py-2 font-semibold text-purple-100 focus:outline-none focus:ring-2 focus:ring-purple-400">
                        بازارهای دیگر
                        <span className="ms-2 text-xs font-normal text-purple-400">سهام، بازار ایران و اقتصاد</span>
                      </summary>
                      <div className="mt-3 grid gap-4 xl:grid-cols-2">
                        {visibleMarkets.filter((market) => OTHER_MARKETS.includes(market)).map((market) => renderMarket(chat, market))}
                      </div>
                    </details>
                  )}
                </CardContent>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
