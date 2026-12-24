"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase, isReadOnlyPreview } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { MARKET_IDENTITY } from "@/lib/market-theme";
import { useToast } from "@/hooks/use-toast";
import {
  isValidTimeOfDay,
  MARKETS,
  MARKET_LABELS,
  nextRunUtc,
  normalizeEnabledMarkets,
  type Market,
} from "../../../supabase/functions/_shared/chat-settings";
import { buildDefaultScheduleRows } from "../../../supabase/functions/_shared/onboarding";

interface Chat {
  id: string;
  title: string;
  type: string;
  language: string;
  timezone: string;
  enabled_markets: string[];
  is_active: boolean;
  onboarding_status?: string;
  asset_preferences?: { commodities?: string[] };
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

/**
 * Overview of daily report schedules for the chats connected to this
 * account (RLS scopes rows to own chats; main admin sees all). Full chat
 * settings live on Groups & Channels; both pages write the same rows with
 * the same semantics: a report sends only when the chat is active and both
 * its market and schedule are enabled, at time_of_day in the chat timezone.
 */
export default function SchedulesPage() {
  const { toast } = useToast();
  const [chats, setChats] = useState<Chat[]>([]);
  const [rows, setRows] = useState<Schedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [timeDrafts, setTimeDrafts] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    const [chatResult, scheduleResult] = await Promise.all([
      supabase.from("chats")
        .select("id,title,type,language,timezone,enabled_markets,is_active,onboarding_status,asset_preferences")
        .order("created_at", { ascending: false }),
      supabase.from("schedules").select("*").order("report_type"),
    ]);
    const firstError = chatResult.error ?? scheduleResult.error;
    if (firstError) {
      toast({ title: "Could not load schedules", description: firstError.message, variant: "destructive" });
    }
    setChats((chatResult.data as Chat[]) ?? []);
    setRows((scheduleResult.data as Schedule[]) ?? []);
    setLoading(false);
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  const save = async (
    chat: Chat,
    market: Market,
    enabled: boolean,
    timeOfDay: string,
    scheduleId?: string,
  ) => {
    if (isReadOnlyPreview || busyKey) return;
    if (!isValidTimeOfDay(timeOfDay)) {
      toast({ title: "Invalid time", description: "Time must be HH:MM (24-hour).", variant: "destructive" });
      return;
    }
    setBusyKey(`${chat.id}:${market}`);
    try {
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
      const existing = rows.filter((row) => row.chat_id === chat.id && row.report_type === market);
      if (scheduleId) {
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
        const defaults = buildDefaultScheduleRows(chat.id, [market]).map((row) => ({
          ...row,
          next_run_at: nextRunUtc(new Date(), row.time_of_day, chat.timezone || "Asia/Tehran")?.toISOString() ?? null,
        }));
        const { error } = await supabase.from("schedules").upsert(defaults, {
          onConflict: "chat_id,report_type,time_of_day",
          ignoreDuplicates: true,
        });
        if (error) throw new Error(error.message);
      }
      toast({ title: enabled ? "Daily reports scheduled" : "Schedule saved" });
      await load();
    } catch (error) {
      toast({
        title: "Save failed",
        description: error instanceof Error ? error.message : "Unknown schedule error",
        variant: "destructive",
      });
      await load();
    } finally {
      setBusyKey(null);
    }
  };

  const nextRunText = (chat: Chat, schedule: Schedule | undefined, marketOn: boolean) => {
    if (!schedule?.enabled) return "Not scheduled";
    if (!marketOn) return "Schedule on but market off — will not send";
    if (!chat.is_active) return "Chat inactive — will not send";
    const next = nextRunUtc(new Date(), schedule.time_of_day, chat.timezone || "Asia/Tehran");
    if (!next) return "Next run unknown";
    try {
      return "Next: " + new Intl.DateTimeFormat(chat.language === "en" ? "en-GB" : "fa-IR", {
        timeZone: chat.timezone || "Asia/Tehran",
        weekday: "short", day: "numeric", month: "short",
        hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      }).format(next);
    } catch {
      return "Next: " + next.toISOString().slice(0, 16).replace("T", " ") + " UTC";
    }
  };

  return (
    <div>
      <h1 className="text-2xl font-bold mb-1">Publication Schedules</h1>
      <p className="text-sm text-purple-400 mb-6">
        Daily reports for your connected chats. Times are in each chat&apos;s timezone.
        A report is sent only when the chat is active and both its market and schedule are
        enabled. Full settings:{" "}
        <Link href="/dashboard/chats" className="text-purple-200 underline underline-offset-2">
          Groups &amp; Channels
        </Link>.
      </p>
      {isReadOnlyPreview && <p className="mb-4 text-sm text-amber-300">Read-only preview: schedule changes are disabled.</p>}
      {loading && <p className="text-purple-400 text-sm">Loading...</p>}
      {!loading && chats.length === 0 && (
        <Card className="bg-[#1a1033] border-purple-900/50">
          <CardContent className="py-8 text-center text-purple-300">
            No chats connected to your account yet. Connect a Telegram group from Groups &amp; Channels first.
          </CardContent>
        </Card>
      )}
      <div className="space-y-4">
        {chats.map((chat) => {
          const enabledMarkets = normalizeEnabledMarkets(chat.enabled_markets);
          return (
            <Card key={chat.id} className="bg-[#1a1033] border-purple-900/50">
              <CardHeader className="pb-2">
                <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                  <span>{chat.title}</span>
                  <Badge className={chat.is_active
                    ? "border border-emerald-600/40 bg-emerald-500/20 text-emerald-300"
                    : "border border-red-600/40 bg-red-500/20 text-red-300"}>
                    {chat.is_active ? "Active" : "Inactive"}
                  </Badge>
                  <span className="text-xs font-normal text-purple-400">
                    {chat.type} · {chat.timezone}
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="divide-y divide-purple-900/40">
                  {MARKETS.map((market) => {
                    const marketSchedules = rows
                      .filter((row) => row.chat_id === chat.id && row.report_type === market)
                      .sort((a, b) => a.time_of_day.localeCompare(b.time_of_day));
                    const marketOn = enabledMarkets.includes(market);
                    const anyEnabled = marketSchedules.some((schedule) => schedule.enabled);
                    const nextSchedule = marketSchedules
                      .filter((schedule) => schedule.enabled)
                      .map((schedule) => ({ schedule, next: nextRunUtc(new Date(), schedule.time_of_day, chat.timezone || "Asia/Tehran") }))
                      .filter((item) => item.next)
                      .sort((a, b) => a.next!.getTime() - b.next!.getTime())[0]?.schedule;
                    const lastRun = marketSchedules.map((schedule) => schedule.last_run_at).filter(Boolean).sort().at(-1);
                    return (
                      <div key={market} className="flex flex-wrap items-center gap-4 px-4 py-3">
                        <div className="flex-1 min-w-40">
                          <div className="text-sm font-semibold" style={{ color: MARKET_IDENTITY[market].hex }}>{MARKET_IDENTITY[market].square} {MARKET_LABELS[market].en}</div>
                          <div className="text-xs text-purple-400">
                            {marketOn ? "Market enabled" : "Market off"}
                            {lastRun ? ` · Last: ${new Date(lastRun).toLocaleString()}` : " · Never run"}
                          </div>
                        </div>
                        {marketSchedules.length ? marketSchedules.map((schedule) => {
                          const draftKey = `${chat.id}:${market}:${schedule.id}`;
                          const timeValue = timeDrafts[draftKey] ?? schedule.time_of_day;
                          return (
                            <Input
                              key={schedule.id}
                              type="time"
                              aria-label={`${MARKET_LABELS[market].en} report time`}
                              value={timeValue}
                              disabled={isReadOnlyPreview || busyKey !== null}
                              onChange={(e) => setTimeDrafts((d) => ({ ...d, [draftKey]: e.target.value }))}
                              onBlur={() => {
                                if (timeValue !== schedule.time_of_day) {
                                  void save(chat, market, schedule.enabled, timeValue, schedule.id);
                                }
                              }}
                              className="w-28 bg-[#241546] border-purple-800"
                            />
                          );
                        }) : <span className="text-xs text-purple-400">Default 08:00 & 20:00</span>}
                        <div className="text-xs text-purple-400 min-w-44">
                          {nextRunText(chat, nextSchedule, marketOn)}
                        </div>
                        <Switch
                          checked={anyEnabled && marketOn}
                          disabled={isReadOnlyPreview || busyKey !== null}
                          onCheckedChange={(v) => save(chat, market, v, marketSchedules[0]?.time_of_day ?? "08:00")}
                        />
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
