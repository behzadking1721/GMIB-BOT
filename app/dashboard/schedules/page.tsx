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

interface Chat {
  id: string;
  title: string;
  type: string;
  language: string;
  timezone: string;
  enabled_markets: string[];
  is_active: boolean;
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
        .select("id,title,type,language,timezone,enabled_markets,is_active")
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

  const save = async (chat: Chat, market: Market, enabled: boolean, timeOfDay: string) => {
    if (isReadOnlyPreview || busyKey) return;
    if (!isValidTimeOfDay(timeOfDay)) {
      toast({ title: "Invalid time", description: "Time must be HH:MM (24-hour).", variant: "destructive" });
      return;
    }
    setBusyKey(`${chat.id}:${market}`);
    try {
      if (enabled && !normalizeEnabledMarkets(chat.enabled_markets).includes(market)) {
        const { error } = await supabase.from("chats")
          .update({ enabled_markets: [...normalizeEnabledMarkets(chat.enabled_markets), market] })
          .eq("id", chat.id);
        if (error) throw new Error(error.message);
      }
      const next = enabled ? nextRunUtc(new Date(), timeOfDay, chat.timezone || "Asia/Tehran") : null;
      const { error } = await supabase.from("schedules").upsert(
        {
          chat_id: chat.id, report_type: market, enabled, time_of_day: timeOfDay,
          next_run_at: next?.toISOString() ?? null,
        },
        { onConflict: "chat_id,report_type" },
      );
      if (error) throw new Error(error.message);
      toast({ title: enabled ? "Daily report scheduled" : "Schedule saved" });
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
                    const schedule = rows.find((s) => s.chat_id === chat.id && s.report_type === market);
                    const marketOn = enabledMarkets.includes(market);
                    const timeValue = timeDrafts[`${chat.id}:${market}`] ?? schedule?.time_of_day ?? "07:30";
                    return (
                      <div key={market} className="flex flex-wrap items-center gap-4 px-4 py-3">
                        <div className="flex-1 min-w-40">
                          <div className="text-sm font-semibold" style={{ color: MARKET_IDENTITY[market].hex }}>{MARKET_IDENTITY[market].square} {MARKET_LABELS[market].en}</div>
                          <div className="text-xs text-purple-400">
                            {marketOn ? "Market enabled" : "Market off"}
                            {schedule?.last_run_at
                              ? ` · Last: ${new Date(schedule.last_run_at).toLocaleString()}`
                              : " · Never run"}
                          </div>
                        </div>
                        <Input
                          type="time"
                          value={timeValue}
                          disabled={isReadOnlyPreview || busyKey !== null}
                          onChange={(e) => setTimeDrafts((d) => ({ ...d, [`${chat.id}:${market}`]: e.target.value }))}
                          onBlur={() => {
                            if (schedule && timeValue !== schedule.time_of_day) {
                              void save(chat, market, schedule.enabled, timeValue);
                            }
                          }}
                          className="w-28 bg-[#241546] border-purple-800"
                        />
                        <div className="text-xs text-purple-400 min-w-44">
                          {nextRunText(chat, schedule, marketOn)}
                        </div>
                        <Switch
                          checked={!!schedule?.enabled && marketOn}
                          disabled={isReadOnlyPreview || busyKey !== null}
                          onCheckedChange={(v) => save(chat, market, v, timeValue)}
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
