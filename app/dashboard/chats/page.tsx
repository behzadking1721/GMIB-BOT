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
import { Copy, Link2, Send } from "lucide-react";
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
interface Source { id: string; name: string; owner_id: string | null; active: boolean; kind: string; }

const TIME_ZONES = listTimeZones();

function formatNextRun(chat: Chat, schedule: Schedule | undefined): string | null {
  if (!schedule?.enabled || !chat.is_active) return null;
  if (!normalizeEnabledMarkets(chat.enabled_markets).includes(schedule.report_type as Market)) return null;
  const next = nextRunUtc(new Date(), schedule.time_of_day, chat.timezone || "Asia/Tehran");
  if (!next) return null;
  try {
    return new Intl.DateTimeFormat(chat.language === "en" ? "en-GB" : "fa-IR", {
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
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [timezoneDrafts, setTimezoneDrafts] = useState<Record<string, string>>({});
  const [timeDrafts, setTimeDrafts] = useState<Record<string, string>>({});
  const [testMarket, setTestMarket] = useState<Record<string, string>>({});
  const [confirmChatId, setConfirmChatId] = useState<string | null>(null);
  const [sendingChatId, setSendingChatId] = useState<string | null>(null);
  const [previewResult, setPreviewResult] = useState<{ chatId: string; title: string; generatedAt: string; text: string } | null>(null);

  const [claimCode, setClaimCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [generatingClaim, setGeneratingClaim] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!claimCode) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [claimCode]);

  const generateClaimCode = async () => {
    if (isReadOnlyPreview || isDemoMode) return;
    setGeneratingClaim(true);
    setClaimError(null);
    try {
      const { data, error } = await supabase.rpc("create_chat_claim_code");
      if (error) throw new Error(error.message);
      const row = Array.isArray(data) ? data[0] : data;
      if (!row?.code || !row?.expires_at) throw new Error("The server did not return a claim code.");
      setClaimCode({ code: String(row.code), expiresAt: String(row.expires_at) });
      setNowMs(Date.now());
    } catch (error) {
      setClaimCode(null);
      setClaimError(error instanceof Error ? error.message : "Could not generate a claim code.");
    } finally {
      setGeneratingClaim(false);
    }
  };

  const copyClaimCommand = async () => {
    if (!claimCode) return;
    try {
      await navigator.clipboard.writeText(`/claim ${claimCode.code}`);
      toast({ title: "Claim command copied" });
    } catch {
      toast({ title: "Copy failed", description: "Copy the code manually.", variant: "destructive" });
    }
  };

  const claimSecondsLeft = claimCode
    ? Math.max(0, Math.floor((new Date(claimCode.expiresAt).getTime() - nowMs) / 1000))
    : 0;
  const claimExpired = claimCode !== null && claimSecondsLeft === 0;

  const load = useCallback(async () => {
    setLoading(true);
    const [chatResult, scheduleResult, selectionResult, sourceResult] = await Promise.all([
      supabase.from("chats").select("*").order("created_at", { ascending: false }),
      supabase.from("schedules").select("*").order("report_type"),
      supabase.from("chat_sources").select("chat_id,source_id,enabled"),
      supabase.from("news_sources").select("id,name,owner_id,active,kind"),
    ]);
    const firstError = chatResult.error ?? scheduleResult.error ?? selectionResult.error ?? sourceResult.error;
    if (firstError) {
      toast({ title: "Could not load chat settings", description: firstError.message, variant: "destructive" });
    }
    setChats((chatResult.data as Chat[]) ?? []);
    setSchedules((scheduleResult.data as Schedule[]) ?? []);
    setSelections((selectionResult.data as ChatSource[]) ?? []);
    setSources((sourceResult.data as Source[]) ?? []);
    setLoading(false);
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  const scheduleFor = useCallback(
    (chatId: string, market: Market) =>
      schedules.find((s) => s.chat_id === chatId && s.report_type === market),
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
        title: "Save failed",
        description: error instanceof Error ? error.message : "Unknown settings error",
        variant: "destructive",
      });
      await load();
    } finally {
      setBusyKey(null);
    }
  };

  const updateChat = (chat: Chat, patch: Partial<Chat>, title = "Chat settings saved") =>
    runSave(`chat:${chat.id}`, async () => {
      const { error } = await supabase.from("chats").update(patch).eq("id", chat.id);
      if (error) throw new Error(error.message);
    }, title);

  const saveSchedule = (chat: Chat, market: Market, enabled: boolean, timeOfDay: string) =>
    runSave(`schedule:${chat.id}:${market}`, async () => {
      if (!isValidTimeOfDay(timeOfDay)) throw new Error("Time must be HH:MM (24-hour).");
      // Enabling a schedule also enables its market, so the two switches
      // can never contradict each other.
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
    }, enabled ? "Daily report scheduled" : "Schedule saved");

  const toggleMarket = (chat: Chat, market: Market) => {
    const current = normalizeEnabledMarkets(chat.enabled_markets);
    const turningOff = current.includes(market);
    return runSave(`market:${chat.id}:${market}`, async () => {
      const next = turningOff ? current.filter((m) => m !== market) : [...current, market];
      const { error } = await supabase.from("chats").update({ enabled_markets: next }).eq("id", chat.id);
      if (error) throw new Error(error.message);
      // A disabled market never keeps an enabled schedule.
      if (turningOff) {
        const { error: scheduleError } = await supabase.from("schedules")
          .update({ enabled: false, next_run_at: null })
          .eq("chat_id", chat.id).eq("report_type", market);
        if (scheduleError) throw new Error(scheduleError.message);
      }
    }, turningOff ? "Market and its schedule disabled" : "Market enabled");
  };

  const saveTimezone = (chat: Chat) => {
    const value = (timezoneDrafts[chat.id] ?? chat.timezone).trim();
    if (!isValidTimeZone(value)) {
      toast({
        title: "Invalid timezone",
        description: "Pick an IANA timezone such as Asia/Tehran or Europe/London.",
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
    }, "Timezone saved");
  };

  const resetSources = (chat: Chat) =>
    runSave(`sources:${chat.id}`, async () => {
      const { error } = await supabase.from("chat_sources").delete().eq("chat_id", chat.id);
      if (error) throw new Error(error.message);
    }, "Sources reset to GMIB defaults");

  const sendTestReport = async (chat: Chat, market: Market) => {
    if (isReadOnlyPreview || sendingChatId) return;
    setSendingChatId(chat.id);
    try {
      if (isDemoMode) {
        const generatedAt = new Date().toISOString();
        const preview = `Sample ${market} report preview for ${chat.title}. This was not sent to Telegram.`;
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
        toast({ title: "Report preview created", description: "Saved only in this browser. Nothing was sent to Telegram." });
        return;
      }
      if (!session?.access_token) throw new Error("Sign in again to send a test report.");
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
        throw new Error(`Rate limited: wait about ${minutes} minute(s) before another test report to this chat.`);
      }
      if (!response.ok || payload.sent !== 1) {
        throw new Error(payload.message ?? payload.errors?.join(" | ") ?? `Test report failed (${response.status}).`);
      }
      toast({ title: "Test report sent", description: `${MARKET_LABELS[market].en} report delivered to ${chat.title}.` });
    } catch (error) {
      toast({
        title: "Test report failed",
        description: error instanceof Error ? error.message : "Unknown test report error",
        variant: "destructive",
      });
    } finally {
      setSendingChatId(null);
      setConfirmChatId(null);
    }
  };

  const sourceSummary = (chat: Chat) => {
    const chatSelections = selections.filter((s) => s.chat_id === chat.id);
    if (chatSelections.length === 0) {
      const defaults = sources.filter((s) => s.owner_id === null && s.active && s.kind === "rss").length;
      return { explicit: false, text: `Default GMIB sources (${defaults} active)` };
    }
    const enabledIds = new Set(chatSelections.filter((s) => s.enabled).map((s) => s.source_id));
    const activeSelected = sources.filter((s) => enabledIds.has(s.id) && s.active && s.kind === "rss");
    const names = activeSelected.slice(0, 3).map((s) => s.name).join(", ");
    return {
      explicit: true,
      text: `Explicit selection: ${activeSelected.length} active source(s)${names ? ` — ${names}${activeSelected.length > 3 ? ", …" : ""}` : ""}`,
    };
  };

  const disabled = isReadOnlyPreview || busyKey !== null;

  return (
    <div>
      <h1 className="text-2xl font-bold mb-1">Groups & Channels</h1>
      <p className="text-sm text-purple-400 mb-6">
        Each connected chat has fully independent settings. A daily report is sent only when the
        chat is active and both its market and schedule are enabled. Times use the chat timezone.
        Group admins see only their own chats.
      </p>

      <Card className="bg-[#1a1033] border-purple-900/50 mb-4">
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <Link2 className="w-4 h-4" /> Connect a Telegram group
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-purple-300">
            Add the GMIB bot to your group, generate a one-time code here, then send it in the
            group as a group admin. The code works once and expires after 15 minutes.
            Generating a new code cancels the previous one.
          </p>
          {isReadOnlyPreview && (
            <p className="text-sm text-amber-300">Claim codes are disabled in the read-only preview.</p>
          )}
          {isDemoMode && (
            <p className="text-sm text-amber-300">Claim codes are disabled in the isolated demo mode.</p>
          )}
          <Button
            size="sm"
            onClick={generateClaimCode}
            disabled={isReadOnlyPreview || isDemoMode || generatingClaim}
            className="bg-purple-600 hover:bg-purple-500 text-white"
          >
            {generatingClaim ? "Generating..." : claimCode ? "Generate a new code" : "Generate claim code"}
          </Button>
          {claimError && <p role="alert" className="text-sm text-red-300">{claimError}</p>}
          {claimCode && (
            <div className="rounded-md border border-purple-800 bg-[#120b24] p-4 space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <code className="text-xl font-bold tracking-widest text-purple-100">
                  /claim {claimCode.code}
                </code>
                <Button size="sm" variant="outline" onClick={copyClaimCommand} disabled={claimExpired}
                  className="border-purple-700 text-purple-200">
                  <Copy className="w-4 h-4 mr-2" /> Copy
                </Button>
              </div>
              <p className="text-sm text-purple-300">
                {claimExpired
                  ? "This code has expired. Generate a new one."
                  : `Send this in your Telegram group within ${Math.floor(claimSecondsLeft / 60)}:${String(claimSecondsLeft % 60).padStart(2, "0")} (expires ${new Date(claimCode.expiresAt).toLocaleTimeString()}). Only a group admin can use it.`}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {loading && <p className="text-purple-400 text-sm">Loading...</p>}
      {!loading && chats.length === 0 && (
        <Card className="bg-[#1a1033] border-purple-900/50">
          <CardContent className="py-8 text-center text-purple-300">
            No chats connected to your account yet. Add the bot to a Telegram group and connect it with a claim code above.
          </CardContent>
        </Card>
      )}

      <datalist id="gmib-timezones">
        {TIME_ZONES.map((zone) => <option key={zone} value={zone} />)}
      </datalist>

      <div className="space-y-4">
        {chats.map((chat) => {
          const enabledMarkets = normalizeEnabledMarkets(chat.enabled_markets);
          const summary = sourceSummary(chat);
          const chosenTestMarket = (testMarket[chat.id] && enabledMarkets.includes(testMarket[chat.id] as Market)
            ? testMarket[chat.id]
            : enabledMarkets[0]) as Market | undefined;
          return (
            <Card key={chat.id} className="bg-[#1a1033] border-purple-900/50">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center justify-between text-base">
                  <span>{chat.title}</span>
                  <span className="flex items-center gap-2 text-xs font-normal text-purple-400">
                    <Badge className={chat.is_active
                      ? "border border-emerald-600/40 bg-emerald-500/20 text-emerald-300"
                      : "border border-red-600/40 bg-red-500/20 text-red-300"}>
                      {chat.is_active ? "Active" : "Inactive"}
                    </Badge>
                    {chat.type} · {chat.chat_id}
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="flex flex-wrap items-end gap-6">
                  <div>
                    <div className="text-xs text-purple-400 mb-1">Report language</div>
                    <Select value={chat.language} onValueChange={(v) => updateChat(chat, { language: v })} disabled={disabled}>
                      <SelectTrigger className="w-32 bg-[#241546] border-purple-800"><SelectValue /></SelectTrigger>
                      <SelectContent className="bg-[#241546] border-purple-800">
                        <SelectItem value="fa">فارسی</SelectItem>
                        <SelectItem value="en">English</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <div className="text-xs text-purple-400 mb-1">Timezone (IANA)</div>
                    <div className="flex gap-2">
                      <Input
                        list="gmib-timezones"
                        value={timezoneDrafts[chat.id] ?? chat.timezone}
                        disabled={disabled}
                        onChange={(e) => setTimezoneDrafts((d) => ({ ...d, [chat.id]: e.target.value }))}
                        onKeyDown={(e) => { if (e.key === "Enter") saveTimezone(chat); }}
                        className="w-52 bg-[#241546] border-purple-800"
                        placeholder="Asia/Tehran"
                      />
                      <Button size="sm" variant="outline" className="border-purple-700 text-purple-200"
                        disabled={disabled || (timezoneDrafts[chat.id] ?? chat.timezone) === chat.timezone}
                        onClick={() => saveTimezone(chat)}>
                        Save
                      </Button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pb-2">
                    <Switch checked={chat.breaking_news_enabled} disabled={disabled}
                      onCheckedChange={(v) => updateChat(chat, { breaking_news_enabled: v })} />
                    <span className="text-sm">Breaking news</span>
                  </div>
                  <div className="flex items-center gap-2 pb-2">
                    <Switch checked={chat.donation_banner_enabled} disabled={disabled}
                      onCheckedChange={(v) => updateChat(chat, { donation_banner_enabled: v })} />
                    <span className="text-sm">Donation banner</span>
                  </div>
                  <div className="flex items-center gap-2 pb-2">
                    <Switch checked={chat.is_active} disabled={disabled}
                      onCheckedChange={(v) => updateChat(chat, { is_active: v }, v ? "Chat activated" : "Chat deactivated — no reports will be sent")} />
                    <span className="text-sm">Chat active</span>
                  </div>
                </div>

                <div>
                  <div className="text-xs text-purple-400 mb-2">
                    Markets & daily schedules — turning a market off also disables its schedule;
                    turning a schedule on also enables its market.
                  </div>
                  <div className="divide-y divide-purple-900/40">
                    {MARKETS.map((market) => {
                      const schedule = scheduleFor(chat.id, market);
                      const marketOn = enabledMarkets.includes(market);
                      const timeValue = timeDrafts[`${chat.id}:${market}`] ?? schedule?.time_of_day ?? "07:30";
                      const nextRun = formatNextRun(chat, schedule);
                      return (
                        <div key={market} className="flex flex-wrap items-center gap-3 py-2">
                          <button
                            disabled={disabled}
                            onClick={() => toggleMarket(chat, market)}
                            aria-pressed={marketOn}
                            style={marketChipStyle(market, marketOn)}
                            className="min-h-9 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors disabled:opacity-50"
                          >
                            {MARKET_IDENTITY[market].square} {marketOn ? "✓ " : ""}{MARKET_LABELS[market].en}
                          </button>
                          <div className="flex items-center gap-2">
                            <Switch
                              checked={!!schedule?.enabled && marketOn}
                              disabled={disabled}
                              onCheckedChange={(v) => saveSchedule(chat, market, v, timeValue)}
                            />
                            <span className="text-xs text-purple-300">Daily</span>
                          </div>
                          <Input
                            type="time"
                            value={timeValue}
                            disabled={disabled}
                            onChange={(e) => setTimeDrafts((d) => ({ ...d, [`${chat.id}:${market}`]: e.target.value }))}
                            onBlur={() => {
                              if (schedule && timeValue !== schedule.time_of_day) {
                                void saveSchedule(chat, market, schedule.enabled, timeValue);
                              }
                            }}
                            className="w-28 bg-[#241546] border-purple-800"
                          />
                          <span className="text-xs text-purple-400">
                            {schedule?.enabled && marketOn
                              ? chat.is_active
                                ? `Next: ${nextRun ?? "—"} (${chat.timezone})`
                                : "Chat inactive — will not send"
                              : schedule?.enabled && !marketOn
                                ? "Schedule on but market off — will not send"
                                : "Not scheduled"}
                            {schedule?.last_run_at
                              ? ` · Last: ${new Date(schedule.last_run_at).toLocaleString()}`
                              : ""}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <span className="text-purple-300">News sources: {summary.text}</span>
                  <Link href="/dashboard/sources" className="text-purple-200 underline underline-offset-2">
                    Manage sources
                  </Link>
                  {summary.explicit && (
                    <Button size="sm" variant="outline" className="border-purple-700 text-purple-200"
                      disabled={disabled} onClick={() => resetSources(chat)}>
                      Reset to defaults
                    </Button>
                  )}
                </div>

                <div className="rounded-md border border-purple-900/60 bg-[#120b24] p-3 space-y-3">
                  <div className="flex flex-wrap items-end gap-3">
                    <div>
                      <div className="text-xs text-purple-400 mb-1">Test report market</div>
                      <Select
                        value={chosenTestMarket ?? ""}
                        disabled={disabled || enabledMarkets.length === 0}
                        onValueChange={(v) => setTestMarket((d) => ({ ...d, [chat.id]: v }))}
                      >
                        <SelectTrigger className="w-44 bg-[#241546] border-purple-800">
                          <SelectValue placeholder="Enable a market first" />
                        </SelectTrigger>
                        <SelectContent className="bg-[#241546] border-purple-800">
                          {enabledMarkets.map((market) => (
                            <SelectItem key={market} value={market}>{MARKET_LABELS[market].en}</SelectItem>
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
                      {isDemoMode ? "Preview test report" : "Send test report"}
                    </Button>
                    <span className="text-xs text-purple-400">
                      {!chat.is_active
                        ? "Activate the chat to send a test report."
                        : "Limit: 1 per chat per 5 minutes, 10 per day."}
                    </span>
                  </div>
                  {confirmChatId === chat.id && chosenTestMarket && (
                    <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-700/50 bg-amber-500/10 p-3">
                      <span className="text-sm text-amber-200">
                        {isDemoMode
                          ? `Create a local ${MARKET_LABELS[chosenTestMarket].en} preview for “${chat.title}”? Nothing is sent to Telegram.`
                          : `Send one ${MARKET_LABELS[chosenTestMarket].en} report now to “${chat.title}” (${chat.type})?`}
                      </span>
                      <Button size="sm" className="bg-purple-600 hover:bg-purple-500 text-white"
                        disabled={sendingChatId === chat.id}
                        onClick={() => sendTestReport(chat, chosenTestMarket)}>
                        {sendingChatId === chat.id ? "Sending..." : "Confirm send"}
                      </Button>
                      <Button size="sm" variant="ghost" className="text-purple-200"
                        disabled={sendingChatId === chat.id}
                        onClick={() => setConfirmChatId(null)}>
                        Cancel
                      </Button>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {isDemoMode && previewResult && (
        <Card className="mt-6 bg-[#1a1033] border-emerald-700/60">
          <CardHeader>
            <CardTitle className="text-emerald-300 text-base">Demo preview created successfully</CardTitle>
            <p className="text-xs text-purple-300">
              {previewResult.title} · {new Date(previewResult.generatedAt).toLocaleString()}
            </p>
          </CardHeader>
          <CardContent>
            <div className="rounded-md border border-purple-800 bg-[#120b24] p-4 text-sm text-purple-100">
              {previewResult.text}
            </div>
            <p className="mt-3 text-xs text-emerald-300">
              Stored in this browser only. No Telegram message was sent and Production was not contacted.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
