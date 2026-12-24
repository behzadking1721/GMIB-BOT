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
  const [deliveries, setDeliveries] = useState<AlertDelivery[]>([]);
  const [calendarStatus, setCalendarStatus] = useState<CalendarStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [timezoneDrafts, setTimezoneDrafts] = useState<Record<string, string>>({});
  const [timeDrafts, setTimeDrafts] = useState<Record<string, string>>({});
  const [testMarket, setTestMarket] = useState<Record<string, string>>({});
  const [confirmChatId, setConfirmChatId] = useState<string | null>(null);
  const [sendingChatId, setSendingChatId] = useState<string | null>(null);
  const [previewResult, setPreviewResult] = useState<{ chatId: string; title: string; generatedAt: string; text: string } | null>(null);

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
      if (!row?.code || !row?.expires_at) throw new Error("The server did not return a claim code.");
      setClaimCode({ code: String(row.code), expiresAt: String(row.expires_at), purpose });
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
      await navigator.clipboard.writeText(
        claimCode.purpose === "channel"
          ? `/claimchannel ${claimCode.code} @yourchannel`
          : `/claim ${claimCode.code}`,
      );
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
    const [chatResult, scheduleResult, selectionResult, sourceResult, deliveryResult, calendarResult] = await Promise.all([
      supabase.from("chats").select("*").order("created_at", { ascending: false }),
      supabase.from("schedules").select("*").order("report_type"),
      supabase.from("chat_sources").select("chat_id,source_id,enabled"),
      supabase.from("news_sources").select("id,name,owner_id,active,kind"),
      // Slice 6 tables: optional until the migration is applied, so a
      // missing table must not break the whole settings page.
      supabase.from("news_deliveries")
        .select("id,chat_id,alert_kind,market,status,pin_status,telegram_message_id,last_error,created_at,payload")
        .order("created_at", { ascending: false }).limit(100),
      supabase.from("calendar_provider_status").select("*").eq("id", true).maybeSingle(),
    ]);
    const firstError = chatResult.error ?? scheduleResult.error ?? selectionResult.error ?? sourceResult.error;
    if (firstError) {
      toast({ title: "Could not load chat settings", description: firstError.message, variant: "destructive" });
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

  const alertSetting = (chat: Chat, key: string, fallback: unknown) =>
    chat.alert_settings && key in chat.alert_settings ? chat.alert_settings[key] : fallback;
  const updateAlertSettings = (chat: Chat, patch: Record<string, unknown>) =>
    updateChat(chat, { alert_settings: { ...(chat.alert_settings ?? {}), ...patch } }, "Alert settings saved");

  const saveSchedule = (
    chat: Chat,
    market: Market,
    enabled: boolean,
    timeOfDay: string,
    scheduleId?: string,
  ) =>
    runSave(`schedule:${chat.id}:${market}`, async () => {
      if (!isValidTimeOfDay(timeOfDay)) throw new Error("Time must be HH:MM (24-hour).");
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
    }, enabled ? "Daily reports scheduled" : "Schedule saved");

  const confirmOnboarding = (chat: Chat) =>
    runSave(`onboarding:${chat.id}`, async () => {
      const inferred = (chat.inferred_choices ?? []).filter(
        (choice): choice is OnboardingChoice =>
          ["crypto", "forex", "gold", "oil"].includes(choice),
      );
      const choices = inferred.length
        ? inferred
        : inferOnboardingChoices(chat.title).choices;
      if (!choices.length) throw new Error("Choose a market in Telegram or below first.");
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
    }, "Onboarding confirmed — reports at 08:00 and 20:00");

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
    }, "Reports turned off for this chat");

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
            <Link2 className="w-4 h-4" /> Connect a Telegram group or channel
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-purple-300">
            Groups: add GMIB, generate a group code, and send it in the group as an admin.
            Channels: add GMIB as a channel admin, generate a channel code, then send the
            private command to the bot — nothing is posted in the channel. Codes work once
            and expire after 15 minutes.
          </p>
          {isReadOnlyPreview && (
            <p className="text-sm text-amber-300">Claim codes are disabled in the read-only preview.</p>
          )}
          {isDemoMode && (
            <p className="text-sm text-amber-300">Claim codes are disabled in the isolated demo mode.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() => generateClaimCode("group")}
              disabled={isReadOnlyPreview || isDemoMode || generatingClaim}
              className="bg-[#14264a] hover:bg-[#1b3260] text-amber-100 border border-amber-400/40"
            >
              {generatingClaim ? "Generating..." : "Generate group code"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => generateClaimCode("channel")}
              disabled={isReadOnlyPreview || isDemoMode || generatingClaim}
              className="border-amber-400/50 text-amber-100"
            >
              Generate channel code
            </Button>
          </div>
          {claimError && <p role="alert" className="text-sm text-red-300">{claimError}</p>}
          {claimCode && (
            <div className="rounded-md border border-purple-800 bg-[#120b24] p-4 space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <code className="text-xl font-bold tracking-widest text-purple-100">
                  {claimCode.purpose === "channel"
                    ? `/claimchannel ${claimCode.code} @yourchannel`
                    : `/claim ${claimCode.code}`}
                </code>
                <Button size="sm" variant="outline" onClick={copyClaimCommand} disabled={claimExpired}
                  className="border-purple-700 text-purple-200">
                  <Copy className="w-4 h-4 mr-2" /> Copy
                </Button>
              </div>
              <p className="text-sm text-purple-300">
                {claimExpired
                  ? "This code has expired. Generate a new one."
                  : claimCode.purpose === "channel"
                    ? `Send this privately to the GMIB bot within ${Math.floor(claimSecondsLeft / 60)}:${String(claimSecondsLeft % 60).padStart(2, "0")}, replacing @yourchannel. Only a creator/admin of that exact channel can use it.`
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
            No chats connected to your account yet. Add the bot to a Telegram group or channel and connect it with a claim code above.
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
                {chat.onboarding_status && chat.onboarding_status !== "legacy" && (
                  <div className="rounded-md border border-amber-400/40 bg-[#14264a] p-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <Badge className="border border-amber-400/50 bg-amber-400/10 text-amber-200">
                        Onboarding: {chat.onboarding_status}
                      </Badge>
                      <span className="text-purple-200">
                        {choicesFromChat(chat.enabled_markets, chat.asset_preferences)
                          .map((choice) => `${ONBOARDING_CHOICE_LABELS[choice].square} ${ONBOARDING_CHOICE_LABELS[choice].en}`)
                          .join(", ") || "No priority market selected yet"}
                      </span>
                    </div>
                    {(chat.inferred_choices?.length ?? 0) > 0 && (
                      <p className="text-xs text-purple-300">
                        Suggested from the title: {chat.inferred_choices!
                          .filter((choice): choice is OnboardingChoice =>
                            ["crypto", "forex", "gold", "oil"].includes(choice))
                          .map((choice) => ONBOARDING_CHOICE_LABELS[choice].en)
                          .join(", ")}
                      </p>
                    )}
                    {chat.type === "channel" && (
                      <p className="text-xs text-purple-300">
                        Channel setup happens privately with the bot or here; GMIB does not post setup messages in the channel.
                      </p>
                    )}
                    {["pending", "inferred"].includes(chat.onboarding_status) && (
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" disabled={disabled} onClick={() => confirmOnboarding(chat)}
                          className="bg-amber-400 text-[#14264a] hover:bg-amber-300">
                          Confirm markets · 08:00 & 20:00
                        </Button>
                        <Button size="sm" variant="outline" disabled={disabled}
                          onClick={() => disableOnboarding(chat)}
                          className="border-purple-700 text-purple-200">
                          Keep reports off
                        </Button>
                      </div>
                    )}
                  </div>
                )}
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
                              checked={anyEnabled && marketOn}
                              disabled={disabled}
                              onCheckedChange={(v) => saveSchedule(chat, market, v, marketSchedules[0]?.time_of_day ?? "08:00")}
                            />
                            <span className="text-xs text-purple-300">Daily</span>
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
                                disabled={disabled}
                                onChange={(e) => setTimeDrafts((d) => ({ ...d, [draftKey]: e.target.value }))}
                                onBlur={() => {
                                  if (timeValue !== schedule.time_of_day) {
                                    void saveSchedule(chat, market, schedule.enabled, timeValue, schedule.id);
                                  }
                                }}
                                className="w-28 bg-[#241546] border-purple-800"
                              />
                            );
                          }) : (
                            <span className="text-xs text-purple-400">Default 08:00 & 20:00 when enabled</span>
                          )}
                          <span className="text-xs text-purple-400">
                            {anyEnabled && marketOn
                              ? chat.is_active
                                ? `Next: ${nextRun ?? "—"} (${chat.timezone})`
                                : "Chat inactive — will not send"
                              : anyEnabled && !marketOn
                                ? "Schedule on but market off — will not send"
                                : "Not scheduled"}
                            {lastRun ? ` · Last: ${new Date(lastRun).toLocaleString()}` : ""}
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
                  <div className="text-sm font-semibold text-purple-100">🔴 Alerts — breaking news, calendar, sharp moves</div>
                  <p className="text-xs text-purple-300">
                    Only genuinely important news alerts. Caps, cooldown and quiet hours prevent spam.
                    Pinning is off unless you enable it (bot needs pin permission; auto-unpin after 6 hours).
                  </p>
                  <div className={`rounded-md border p-2 text-xs ${calendarStatus?.active
                    ? "border-emerald-700/50 bg-emerald-500/10 text-emerald-200"
                    : "border-amber-700/50 bg-amber-500/10 text-amber-200"}`}>
                    📅 Economic calendar: {calendarStatus
                      ? `${calendarStatus.active ? "active" : "inactive"} · ${calendarStatus.provider} · ${calendarStatus.reason}`
                      : "status unavailable until the slice 6 migration is applied; calendar alerts stay safely inactive."}
                    {calendarStatus?.active && !calendarStatus.supports_actual
                      ? " Result alerts need a provider with actual values."
                      : ""}
                    {calendarStatus?.provider === "official" && (
                      <div className="mt-2 space-y-2">
                        <div>Official sources only · GMIB impact · no consensus forecast.</div>
                        {!!calendarStatus.source_status?.length && (
                          <ul className="space-y-1">
                            {calendarStatus.source_status.map((source) => (
                              <li key={source.source}>
                                <a className="underline" href={source.url} target="_blank" rel="noreferrer">{source.name}</a>
                                {` · schedule ${source.schedule} · result ${source.result} · ${source.detail}`}
                              </li>
                            ))}
                          </ul>
                        )}
                        {!!calendarStatus.next_events?.length && (
                          <div>
                            <div className="font-semibold">Next official events</div>
                            <ul className="space-y-1">
                              {calendarStatus.next_events.slice(0, 6).map((event, index) => (
                                <li key={event.id ?? index}>
                                  {new Date(event.starts_at).toLocaleString()} · {event.currency} · {event.impact} ·{" "}
                                  {event.url
                                    ? <a className="underline" href={event.url} target="_blank" rel="noreferrer">{event.source}</a>
                                    : event.source}
                                  {` · ${chat.language === "fa" && event.title_fa ? event.title_fa : event.title}`}
                                  {event.actual ? ` · actual ${event.actual}` : event.previous ? ` · previous ${event.previous}` : ""}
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
                      ["calendar_enabled", "Calendar warnings/results", true],
                      ["sharp_moves_enabled", "Sharp moves (BTC 3% · gold 1% · oil 2% / 1h)", true],
                      ["pin_important", "Pin critical alerts (opt-in)", false],
                      ["quiet_hours_enabled", "Quiet hours", true],
                      ["quiet_bypass_critical", "Critical alerts bypass quiet hours", true],
                    ] as Array<[string, string, boolean]>).map(([key, label, fallback]) => (
                      <div key={key} className="flex items-center gap-2">
                        <Switch
                          checked={Boolean(alertSetting(chat, key, fallback))}
                          disabled={disabled}
                          onCheckedChange={(v) => updateAlertSettings(chat, { [key]: v })}
                        />
                        <span className="text-sm">{label}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-end gap-3 text-xs text-purple-300">
                    <label>Quiet from
                      <Input type="time" className="mt-1 w-28 bg-[#241546] border-purple-800"
                        disabled={disabled}
                        defaultValue={String(alertSetting(chat, "quiet_start", "23:00"))}
                        onBlur={(e) => updateAlertSettings(chat, { quiet_start: e.target.value })} />
                    </label>
                    <label>Quiet until
                      <Input type="time" className="mt-1 w-28 bg-[#241546] border-purple-800"
                        disabled={disabled}
                        defaultValue={String(alertSetting(chat, "quiet_end", "07:00"))}
                        onBlur={(e) => updateAlertSettings(chat, { quiet_end: e.target.value })} />
                    </label>
                    {([
                      ["breaking_daily_cap", "Breaking / day", 3],
                      ["breaking_cooldown_minutes", "Breaking cooldown (min)", 60],
                      ["calendar_daily_cap", "Calendar / day", 6],
                      ["sharp_daily_cap", "Sharp / day", 3],
                      ["sharp_cooldown_minutes", "Sharp cooldown (min)", 240],
                    ] as Array<[string, string, number]>).map(([key, label, fallback]) => (
                      <label key={key}>{label}
                        <Input type="number" min={0} className="mt-1 w-24 bg-[#241546] border-purple-800"
                          disabled={disabled}
                          defaultValue={Number(alertSetting(chat, key, fallback))}
                          onBlur={(e) => updateAlertSettings(chat, { [key]: Number(e.target.value) })} />
                      </label>
                    ))}
                    <span>Times use {chat.timezone}. Oil sharp-move alerts need a licensed intraday feed; daily oil data is never treated as live.</span>
                  </div>
                  <div>
                    <div className="text-xs text-purple-400 mb-1">Recent alert deliveries</div>
                    {deliveries.filter((d) => d.chat_id === chat.id).slice(0, 5).length ? (
                      <ul className="space-y-1 text-xs text-purple-200">
                        {deliveries.filter((d) => d.chat_id === chat.id).slice(0, 5).map((d) => (
                          <li key={d.id}>
                            {new Date(d.created_at).toLocaleString()} · {d.alert_kind} · {d.status}
                            {d.pin_status !== "not_requested" ? ` · pin: ${d.pin_status}` : ""}
                            {d.payload?.title ? ` · ${d.payload.title}` : d.payload?.asset ? ` · ${d.payload.asset}` : ""}
                            {d.last_error ? ` · ${d.last_error}` : ""}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-purple-400">No alerts delivered or skipped yet.</p>
                    )}
                  </div>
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
