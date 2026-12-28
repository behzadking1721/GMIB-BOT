"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, RotateCcw, Search } from "lucide-react";
import { isDemoMode, isReadOnlyPreview, supabase, useAuth } from "@/lib/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { MARKET_IDENTITY, marketChipStyle } from "@/lib/market-theme";
import {
  DEFAULT_MARKET_ASSETS,
  MARKET_ASSET_LABELS,
  MAX_SELECTED_ASSETS,
  SUPPORTED_MARKET_ASSETS,
  hasCustomMarketAssets,
  mergeCommodityAssets,
  resetMarketAssets,
  selectedMarketAssets,
  toggleMarketAsset,
  type AssetMarket,
} from "@/lib/market-settings";
import { reportPreviewText, type PreviewMarket } from "@/lib/report-preview";
import {
  MARKETS,
  MARKET_LABELS,
  normalizeEnabledMarkets,
  type Market,
} from "../../../supabase/functions/_shared/chat-settings";
import {
  ONBOARDING_CHOICE_LABELS,
  choicesFromChat,
  toggleOnboardingChoice,
  type OnboardingChoice,
} from "../../../supabase/functions/_shared/onboarding";

interface Chat {
  id: string;
  title: string;
  type: string;
  timezone: string;
  enabled_markets: string[];
  asset_preferences?: Record<string, unknown> | null;
  is_active: boolean;
}

interface Schedule {
  id: string;
  chat_id: string;
  report_type: string;
  enabled: boolean;
  time_of_day: string;
}

interface NewsItem {
  id: string;
  title: string;
  url: string;
  market: string;
  topic: string | null;
  is_breaking: boolean;
  published_at: string | null;
  news_sources: { name: string } | { name: string }[] | null;
}

const OPEN_CHATS_STORAGE_KEY = "gmib-market-settings-open-chats-v1";
const OTHER_MARKETS: Market[] = ["stocks", "iranian", "economy"];
const NEWS_FILTERS = [
  ["all", "همه"],
  ["crypto", "کریپتو"],
  ["forex", "فارکس"],
  ["stocks", "سهام"],
  ["iranian", "بازار ایران"],
  ["economy", "اقتصاد"],
  ["commodities", "طلا و نفت"],
] as const;

function chatTypeLabel(type: string): string {
  return type === "channel" ? "کانال" : type === "private" ? "چت خصوصی" : "گروه";
}

function normalizeSearch(value: string): string {
  return value
    .toLocaleLowerCase("fa-IR")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .trim();
}

function formatNewsDate(value: string | null): string {
  if (!value) return "زمان نامشخص";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "زمان نامشخص";
  return new Intl.DateTimeFormat("fa-IR", {
    timeZone: "Asia/Tehran",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

export default function MarketsPage() {
  const { role } = useAuth();
  const { toast } = useToast();
  const [chats, setChats] = useState<Chat[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [items, setItems] = useState<NewsItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [newsError, setNewsError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [openChatIds, setOpenChatIds] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [newsFilter, setNewsFilter] = useState<string>("all");
  const [previewMarket, setPreviewMarket] = useState<PreviewMarket>("crypto");
  const [previewLang, setPreviewLang] = useState<"fa" | "en">("fa");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setNewsError(null);
    const [chatResult, scheduleResult, newsResult] = await Promise.all([
      supabase
        .from("chats")
        .select("id,title,type,timezone,enabled_markets,asset_preferences,is_active")
        .order("created_at", { ascending: false }),
      supabase
        .from("schedules")
        .select("id,chat_id,report_type,enabled,time_of_day")
        .order("time_of_day"),
      supabase
        .from("news_items")
        .select("id,title,url,market,topic,is_breaking,published_at,news_sources(name)")
        .order("published_at", { ascending: false })
        .limit(100),
    ]);
    const firstError = chatResult.error ?? scheduleResult.error;
    if (firstError) setLoadError(firstError.message);
    if (newsResult.error) setNewsError(newsResult.error.message);
    setChats((chatResult.data as Chat[]) ?? []);
    setSchedules((scheduleResult.data as Schedule[]) ?? []);
    setItems((newsResult.data as NewsItem[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (loading || openChatIds !== null) return;
    let stored: string[] | null = null;
    try {
      const parsed = JSON.parse(window.localStorage.getItem(OPEN_CHATS_STORAGE_KEY) ?? "null");
      if (Array.isArray(parsed)) {
        stored = parsed.filter((id): id is string => typeof id === "string");
      }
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
      // The accordion still works when browser storage is unavailable.
    }
  }, [openChatIds]);

  const visibleChats = useMemo(() => {
    const normalized = normalizeSearch(query);
    return chats.filter((chat) => {
      if (typeFilter === "group" && !["group", "supergroup"].includes(chat.type)) return false;
      if (typeFilter === "channel" && chat.type !== "channel") return false;
      if (typeFilter === "private" && chat.type !== "private") return false;
      if (statusFilter === "active" && !chat.is_active) return false;
      if (statusFilter === "inactive" && chat.is_active) return false;
      if (!normalized) return true;
      const markets = choicesFromChat(chat.enabled_markets, chat.asset_preferences)
        .map((choice) => ONBOARDING_CHOICE_LABELS[choice].fa)
        .join(" ");
      return normalizeSearch(`${chat.title} ${chatTypeLabel(chat.type)} ${markets}`).includes(normalized);
    });
  }, [chats, query, statusFilter, typeFilter]);

  const shownNews = newsFilter === "all"
    ? items
    : items.filter((item) => item.market === newsFilter);
  const disabled = isReadOnlyPreview || busyKey !== null;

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
        description: error instanceof Error ? error.message : "خطای نامشخص در تنظیم بازار",
        variant: "destructive",
      });
      await load();
    } finally {
      setBusyKey(null);
    }
  };

  const disableSchedules = async (chatId: string, reportType: Market) => {
    const { error } = await supabase
      .from("schedules")
      .update({ enabled: false, next_run_at: null })
      .eq("chat_id", chatId)
      .eq("report_type", reportType);
    if (error) throw new Error(error.message);
  };

  const toggleChoice = (chat: Chat, choice: OnboardingChoice) => {
    const wasEnabled = choicesFromChat(chat.enabled_markets, chat.asset_preferences).includes(choice);
    const settings = toggleOnboardingChoice(
      chat.enabled_markets,
      chat.asset_preferences,
      choice,
    );
    void runSave(`choice:${chat.id}:${choice}`, async () => {
      const { error } = await supabase.from("chats").update({
        enabled_markets: settings.enabledMarkets,
        asset_preferences: mergeCommodityAssets(
          chat.asset_preferences,
          settings.assetPreferences.commodities,
        ),
      }).eq("id", chat.id);
      if (error) throw new Error(error.message);
      if (wasEnabled && (choice === "crypto" || choice === "forex")) {
        await disableSchedules(chat.id, choice);
      }
      if (wasEnabled && !settings.enabledMarkets.includes("commodities")) {
        await disableSchedules(chat.id, "commodities");
      }
    }, wasEnabled
      ? `${ONBOARDING_CHOICE_LABELS[choice].fa} برای این چت خاموش شد`
      : `${ONBOARDING_CHOICE_LABELS[choice].fa} برای این چت فعال شد`);
  };

  const toggleOtherMarket = (chat: Chat, market: Market) => {
    const current = normalizeEnabledMarkets(chat.enabled_markets);
    const wasEnabled = current.includes(market);
    const next = wasEnabled
      ? current.filter((item) => item !== market)
      : MARKETS.filter((item) => item === market || current.includes(item));
    void runSave(`market:${chat.id}:${market}`, async () => {
      const { error } = await supabase.from("chats")
        .update({ enabled_markets: next })
        .eq("id", chat.id);
      if (error) throw new Error(error.message);
      if (wasEnabled) await disableSchedules(chat.id, market);
    }, wasEnabled
      ? `${MARKET_LABELS[market].fa} برای این چت خاموش شد`
      : `${MARKET_LABELS[market].fa} برای این چت فعال شد`);
  };

  const saveAssetPreferences = (
    chat: Chat,
    market: AssetMarket,
    preferences: Record<string, unknown>,
    title: string,
  ) => {
    void runSave(`assets:${chat.id}:${market}`, async () => {
      const { error } = await supabase.from("chats")
        .update({ asset_preferences: preferences })
        .eq("id", chat.id);
      if (error) throw new Error(error.message);
    }, title);
  };

  const toggleAsset = (chat: Chat, market: AssetMarket, asset: string) => {
    const next = toggleMarketAsset(chat.asset_preferences, market, asset);
    if (!next) {
      toast({
        title: "این انتخاب ممکن نیست",
        description: `دست‌کم یک دارایی باید بماند و حداکثر ${MAX_SELECTED_ASSETS.toLocaleString("fa-IR")} دارایی انتخاب می‌شود.`,
        variant: "destructive",
      });
      return;
    }
    saveAssetPreferences(chat, market, next, "دارایی‌های این چت ذخیره شد");
  };

  const scheduleSummary = (chat: Chat, reportType: Market): string => {
    const enabled = schedules.filter(
      (schedule) => schedule.chat_id === chat.id
        && schedule.report_type === reportType
        && schedule.enabled,
    );
    if (!chat.is_active) return "چت خاموش است؛ گزارش خودکار ارسال نمی‌شود.";
    if (!enabled.length) return "زمان‌بندی فعال ندارد؛ ساعت گزارش را در گروه‌ها و کانال‌ها تنظیم کنید.";
    return `گزارش روزانه: ${enabled.map((schedule) => schedule.time_of_day).join(" و ")} (${chat.timezone || "Asia/Tehran"})`;
  };

  const toggleChatOpen = (chatId: string) => {
    setOpenChatIds((current) => {
      const open = current ?? [];
      return open.includes(chatId)
        ? open.filter((id) => id !== chatId)
        : [...open, chatId];
    });
  };

  const renderAssetPicker = (chat: Chat, market: AssetMarket, marketEnabled: boolean) => {
    const selected = selectedMarketAssets(chat.asset_preferences, market);
    const custom = hasCustomMarketAssets(chat.asset_preferences, market);
    return (
      <div className="mt-4 border-t border-purple-900/50 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-purple-100">
            دارایی‌های گزارش
            <span className="ms-2 text-xs font-normal text-purple-400">
              {custom ? "انتخاب اختصاصی این چت" : "پیش‌فرض GMIB"}
            </span>
          </p>
          {custom && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled || !marketEnabled}
              className="min-h-11 border-purple-700 text-purple-200"
              onClick={() => saveAssetPreferences(
                chat,
                market,
                resetMarketAssets(chat.asset_preferences, market),
                "دارایی‌ها به پیش‌فرض GMIB برگشت",
              )}
            >
              <RotateCcw className="ms-2 h-4 w-4" aria-hidden="true" />
              برگشت به پیش‌فرض
            </Button>
          )}
        </div>
        <p className="mt-1 text-xs leading-6 text-purple-400">
          {selected.length.toLocaleString("fa-IR")} از حداکثر {MAX_SELECTED_ASSETS.toLocaleString("fa-IR")} دارایی انتخاب شده است.
          پیش‌فرض: <span dir="ltr">{DEFAULT_MARKET_ASSETS[market].join(", ")}</span>
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {SUPPORTED_MARKET_ASSETS[market].map((asset) => {
            const isSelected = selected.includes(asset);
            return (
              <button
                key={asset}
                type="button"
                aria-pressed={isSelected}
                aria-label={`${isSelected ? "حذف" : "افزودن"} ${MARKET_ASSET_LABELS[asset]} ${asset} برای ${chat.title}`}
                disabled={disabled || !marketEnabled}
                onClick={() => toggleAsset(chat, market, asset)}
                className={`min-h-11 rounded-full border px-3 py-2 text-xs transition-colors focus:outline-none focus:ring-2 focus:ring-purple-400 disabled:cursor-not-allowed disabled:opacity-50 ${
                  isSelected
                    ? "border-amber-400/70 bg-amber-400/15 text-amber-100"
                    : "border-purple-800 text-purple-300 hover:bg-purple-900/40"
                }`}
              >
                {MARKET_ASSET_LABELS[asset]} <span dir="ltr" className="font-semibold">{asset}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const renderChoiceCard = (chat: Chat, choice: OnboardingChoice) => {
    const enabled = choicesFromChat(chat.enabled_markets, chat.asset_preferences).includes(choice);
    const reportType: Market = choice === "gold" || choice === "oil" ? "commodities" : choice;
    const identity = MARKET_IDENTITY[reportType];
    const description = choice === "crypto"
      ? "قیمت و خبر رمزارزهای انتخابی همین چت"
      : choice === "forex"
        ? "جفت‌ارزها و شاخص دلار انتخابی همین چت"
        : choice === "gold"
          ? "طلای جهانی XAU/USD"
          : "نفت برنت و WTI";
    return (
      <section
        key={choice}
        aria-label={`تنظیم ${ONBOARDING_CHOICE_LABELS[choice].fa} برای ${chat.title}`}
        className="rounded-xl border border-purple-900/60 bg-[#120b24] p-4"
        style={{ borderTopColor: identity.hex, borderTopWidth: 3 }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-bold text-purple-50">
              {ONBOARDING_CHOICE_LABELS[choice].square} {ONBOARDING_CHOICE_LABELS[choice].icon}{" "}
              {ONBOARDING_CHOICE_LABELS[choice].fa}
            </h3>
            <p className="mt-1 text-xs leading-6 text-purple-400">{description}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="text-xs font-semibold text-purple-300">{enabled ? "روشن" : "خاموش"}</span>
            <Switch
              checked={enabled}
              disabled={disabled}
              aria-label={`${ONBOARDING_CHOICE_LABELS[choice].fa} برای ${chat.title}`}
              onCheckedChange={() => toggleChoice(chat, choice)}
            />
          </div>
        </div>
        <p className="mt-3 text-xs leading-6 text-purple-400">
          {enabled ? scheduleSummary(chat, reportType) : "برای این چت گزارشی از این بازار ساخته نمی‌شود."}
        </p>
        {(choice === "crypto" || choice === "forex") && renderAssetPicker(chat, choice, enabled)}
      </section>
    );
  };

  return (
    <div dir="rtl" lang="fa">
      <h1 className="mb-1 text-2xl font-bold">
        تنظیم بازارها{" "}
        <span className="text-base font-medium text-purple-400" dir="ltr">Market Settings</span>
      </h1>
      <p className="mb-4 text-sm leading-7 text-purple-300">
        بازار و دارایی هر گروه یا کانال جدا تنظیم می‌شود؛ اینجا تنظیم سراسری وجود ندارد و تغییر یک چت، چت‌های دیگر را عوض نمی‌کند.
        {role === "main_admin"
          ? " به‌عنوان مدیر اصلی همهٔ چت‌ها را می‌بینید."
          : " فقط چت‌های حساب خودتان نمایش داده می‌شوند."}
      </p>

      <Card className="mb-4 border-amber-500/30 bg-[#17102b]">
        <CardContent className="space-y-2 py-4 text-sm leading-7 text-purple-200">
          <p>
            <strong className="text-amber-100">پیش‌فرض GMIB</strong> فقط وقتی استفاده می‌شود که برای چت دارایی اختصاصی انتخاب نکرده باشید:
            کریپتو <span dir="ltr">BTC, ETH, SOL, XRP, BNB</span> و فارکس{" "}
            <span dir="ltr">EURUSD, GBPUSD, USDJPY, DXY</span>.
          </p>
          <p className="text-xs text-purple-400">
            روشن‌کردن بازار به‌تنهایی ساعت گزارش نمی‌سازد. فعال بودن چت و ساعت‌های ۰۸:۰۰ و ۲۰:۰۰ یا ساعت دلخواه در{" "}
            <Link href="/dashboard/chats" className="font-semibold text-amber-200 underline">
              گروه‌ها و کانال‌ها
            </Link>{" "}
            مدیریت می‌شود. خاموش‌کردن بازار، زمان‌بندی همان بازار را هم خاموش می‌کند.
          </p>
          {isReadOnlyPreview && <p className="text-amber-300">در پیش‌نمایش فقط‌خواندنی، تغییر تنظیم بازار غیرفعال است.</p>}
          {isDemoMode && <p className="text-amber-300">فضای نمایشی است؛ تغییرات فقط در همین مرورگر می‌ماند.</p>}
        </CardContent>
      </Card>

      {loading && <p role="status" className="text-sm text-purple-300">در حال بارگذاری تنظیم بازارها…</p>}
      {!loading && loadError && (
        <div role="alert" className="mb-4 rounded-lg border border-red-500/40 bg-red-950/50 px-4 py-3 text-sm text-red-100">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>تنظیم بازارها بارگذاری نشد.</span>
            <Button size="sm" variant="outline" className="min-h-11 border-red-400/50 text-red-100" onClick={() => void load()}>
              تلاش دوباره
            </Button>
          </div>
          <p className="mt-2 break-words text-xs text-red-300" dir="ltr">{loadError}</p>
        </div>
      )}

      {!loading && !loadError && chats.length === 0 && (
        <Card className="border-purple-900/50 bg-[#1a1033]">
          <CardContent className="space-y-4 py-8 text-center text-purple-300">
            <p>هنوز گروه یا کانالی به حساب شما وصل نشده است؛ پس بازار اختصاصی‌ای برای تنظیم وجود ندارد.</p>
            <Button asChild className="min-h-11 bg-purple-600 hover:bg-purple-500">
              <Link href="/dashboard/chats">رفتن به گروه‌ها و کانال‌ها</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {!loading && !loadError && chats.length > 1 && (
        <Card className="mb-4 border-purple-900/50 bg-[#1a1033]">
          <CardContent className="space-y-3 py-4">
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-purple-400" aria-hidden="true" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="جست‌وجوی گروه یا کانال"
                placeholder="جست‌وجوی نام گروه، کانال یا بازار…"
                className="min-h-11 border-purple-800 bg-[#241546] ps-10"
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <select
                value={typeFilter}
                onChange={(event) => setTypeFilter(event.target.value)}
                aria-label="فیلتر نوع چت"
                className="min-h-11 rounded-md border border-purple-800 bg-[#241546] px-3 text-sm text-purple-100"
              >
                <option value="all">همه نوع‌ها</option>
                <option value="group">فقط گروه‌ها</option>
                <option value="channel">فقط کانال‌ها</option>
                <option value="private">فقط چت‌های خصوصی</option>
              </select>
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
                aria-label="فیلتر وضعیت چت"
                className="min-h-11 rounded-md border border-purple-800 bg-[#241546] px-3 text-sm text-purple-100"
              >
                <option value="all">فعال و خاموش</option>
                <option value="active">فقط فعال</option>
                <option value="inactive">فقط خاموش</option>
              </select>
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
              onClick={() => { setQuery(""); setTypeFilter("all"); setStatusFilter("all"); }}>
              پاک کردن جست‌وجو و فیلترها
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="space-y-4">
        {visibleChats.map((chat) => {
          const choices = choicesFromChat(chat.enabled_markets, chat.asset_preferences);
          const enabledMarkets = normalizeEnabledMarkets(chat.enabled_markets);
          const isOpen = openChatIds?.includes(chat.id) ?? false;
          const settingsId = `market-settings-${chat.id}`;
          const toggleId = `market-toggle-${chat.id}`;
          return (
            <Card key={chat.id} className="border-purple-900/50 bg-[#1a1033]">
              <CardHeader className="p-3 sm:p-4">
                <button
                  id={toggleId}
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={settingsId}
                  aria-label={`${isOpen ? "بستن" : "باز کردن"} تنظیم بازارهای ${chat.title}`}
                  onClick={() => toggleChatOpen(chat.id)}
                  className="min-h-11 w-full rounded-lg px-2 py-1 text-start focus:outline-none focus:ring-2 focus:ring-purple-400"
                >
                  <span className="flex min-w-0 items-start gap-2">
                    <ChevronDown className={`mt-1 h-5 w-5 shrink-0 text-purple-300 transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span dir="auto" className="block break-words text-base font-bold leading-7">{chat.title}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-2 text-xs font-normal text-purple-300">
                        <Badge className={chat.is_active
                          ? "border border-emerald-600/40 bg-emerald-500/20 text-emerald-300"
                          : "border border-red-600/40 bg-red-500/20 text-red-300"}>
                          {chat.is_active ? "چت فعال" : "چت خاموش"}
                        </Badge>
                        <span>{chatTypeLabel(chat.type)}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {choices.length
                            ? choices.map((choice) => ONBOARDING_CHOICE_LABELS[choice].fa).join("، ")
                            : "بازار اصلی انتخاب نشده"}
                        </span>
                      </span>
                    </span>
                  </span>
                </button>
              </CardHeader>
              {isOpen && (
                <CardContent
                  id={settingsId}
                  role="region"
                  aria-labelledby={toggleId}
                  className="space-y-4 border-t border-purple-900/50 pt-5"
                >
                  {!chat.is_active && (
                    <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm leading-7 text-amber-100">
                      این چت خاموش است؛ تنظیم بازار ذخیره می‌شود، اما تا وقتی در گروه‌ها و کانال‌ها فعالش نکنید گزارش خودکار ارسال نمی‌شود.
                    </p>
                  )}
                  {choices.length === 0 && (
                    <p role="status" className="rounded-lg border border-purple-800 bg-white/5 px-3 py-2 text-sm leading-7 text-purple-200">
                      هنوز بازار اصلی انتخاب نشده است. دست‌کم یکی از کریپتو، فارکس، طلا یا نفت را روشن کنید.
                    </p>
                  )}
                  <div className="grid gap-4 lg:grid-cols-2">
                    {(["crypto", "forex", "gold", "oil"] as OnboardingChoice[])
                      .map((choice) => renderChoiceCard(chat, choice))}
                  </div>

                  <details className="rounded-xl border border-purple-900/60 bg-[#120b24] p-4">
                    <summary className="min-h-11 cursor-pointer py-2 font-semibold text-purple-100 focus:outline-none focus:ring-2 focus:ring-purple-400">
                      بازارهای دیگر
                      <span className="ms-2 text-xs font-normal text-purple-400">
                        سهام، بازار ایران و اقتصاد؛ جدا از چهار بازار اصلی
                      </span>
                    </summary>
                    <div className="mt-3 grid gap-3 sm:grid-cols-3">
                      {OTHER_MARKETS.map((market) => {
                        const enabled = enabledMarkets.includes(market);
                        return (
                          <section key={market} className="rounded-lg border border-purple-900/60 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <h3 className="text-sm font-bold">
                                <span
                                  className="me-1 inline-block rounded border px-1.5 py-0.5 text-xs"
                                  style={marketChipStyle(market, enabled)}
                                >
                                  {MARKET_IDENTITY[market].square}
                                </span>
                                {MARKET_LABELS[market].fa}
                              </h3>
                              <Switch
                                checked={enabled}
                                disabled={disabled}
                                aria-label={`${MARKET_LABELS[market].fa} برای ${chat.title}`}
                                onCheckedChange={() => toggleOtherMarket(chat, market)}
                              />
                            </div>
                            <p className="mt-2 text-xs leading-6 text-purple-400">
                              {enabled ? scheduleSummary(chat, market) : "برای این چت خاموش است."}
                            </p>
                          </section>
                        );
                      })}
                    </div>
                  </details>
                </CardContent>
              )}
            </Card>
          );
        })}
      </div>

      <details className="mt-6 rounded-xl border border-amber-500/30 bg-[#17102b] p-4">
        <summary className="min-h-11 cursor-pointer py-2 font-bold text-amber-100 focus:outline-none focus:ring-2 focus:ring-amber-400">
          پیش‌نمایش قالب گزارش تلگرام
          <span className="ms-2 text-xs font-normal text-purple-300">
            داده نمونه است؛ قیمت یا خبر زنده نیست و چیزی ارسال نمی‌شود.
          </span>
        </summary>
        <div className="mt-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label="انتخاب بازار پیش‌نمایش">
            {([
              ["crypto", "🟧 کریپتو"], ["forex", "🟦 فارکس"],
              ["gold", "🟨 طلا"], ["oil", "🟫 نفت"],
            ] as Array<[PreviewMarket, string]>).map(([market, label]) => (
              <button
                key={market}
                type="button"
                aria-pressed={previewMarket === market}
                onClick={() => setPreviewMarket(market)}
                className={`min-h-11 rounded-full border px-3 py-2 text-xs transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400 ${
                  previewMarket === market
                    ? "border-amber-400 bg-amber-400/20 text-amber-100"
                    : "border-purple-800 text-purple-300 hover:bg-purple-900/40"
                }`}
              >
                {label}
              </button>
            ))}
            <span className="mx-1 hidden h-8 w-px bg-purple-800 sm:block" aria-hidden="true" />
            {(["fa", "en"] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                aria-pressed={previewLang === lang}
                onClick={() => setPreviewLang(lang)}
                className={`min-h-11 rounded-full border px-3 py-2 text-xs transition-colors focus:outline-none focus:ring-2 focus:ring-purple-400 ${
                  previewLang === lang
                    ? "border-purple-400 bg-purple-600 text-white"
                    : "border-purple-800 text-purple-300 hover:bg-purple-900/40"
                }`}
              >
                {lang === "fa" ? "فارسی" : "English"}
              </button>
            ))}
          </div>
          <div className="mx-auto mt-4 max-w-xl rounded-3xl border border-purple-800/70 bg-[#0e1621] p-4 shadow-xl">
            <div
              dir={previewLang === "fa" ? "rtl" : "ltr"}
              lang={previewLang}
              className="whitespace-pre-wrap break-words font-sans text-[12px] leading-6 text-slate-100 [&_a]:text-sky-300 [&_a]:underline [&_blockquote]:my-2 [&_blockquote]:rounded-xl [&_blockquote]:border-s-4 [&_blockquote]:border-amber-400/70 [&_blockquote]:bg-white/[0.04] [&_blockquote]:px-3 [&_blockquote]:py-2 [&_code]:rounded [&_code]:bg-white/10 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono"
              // Fixture-only preview. reportPreviewText escapes dynamic text.
              dangerouslySetInnerHTML={{ __html: reportPreviewText(previewMarket, previewLang) }}
            />
            <div className="mt-4 grid grid-cols-2 gap-2 text-center text-xs text-sky-300">
              <span className="rounded-lg bg-white/5 px-2 py-3">↗️ {previewLang === "fa" ? "اشتراک‌گذاری" : "Share"}</span>
              <span className="rounded-lg bg-white/5 px-2 py-3">⭐ {previewLang === "fa" ? "حمایت با استارز" : "Support with Stars"}</span>
            </div>
          </div>
        </div>
      </details>

      <details className="mt-4 rounded-xl border border-purple-900/50 bg-[#1a1033] p-4">
        <summary className="min-h-11 cursor-pointer py-2 font-bold text-purple-50 focus:outline-none focus:ring-2 focus:ring-purple-400">
          خبرهای جمع‌آوری‌شده
          <span className="ms-2 text-xs font-normal text-purple-400">
            نمای عمومی خبرها؛ انتخاب بازار هر چت در کارت‌های بالا انجام می‌شود.
          </span>
        </summary>
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="فیلتر بازار خبرها">
          {NEWS_FILTERS.map(([market, label]) => (
            <button
              key={market}
              type="button"
              aria-pressed={newsFilter === market}
              onClick={() => setNewsFilter(market)}
              className={`min-h-11 rounded-full border px-3 py-2 text-xs transition-colors focus:outline-none focus:ring-2 focus:ring-purple-400 ${
                newsFilter === market
                  ? "border-purple-500 bg-purple-600 text-white"
                  : "border-purple-800 text-purple-300 hover:bg-purple-900/40"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {newsError && (
          <div role="alert" className="mt-4 rounded-lg border border-red-500/40 bg-red-950/50 px-4 py-3 text-sm text-red-100">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>خبرها بارگذاری نشدند؛ تنظیم بازارها همچنان در دسترس است.</span>
              <Button size="sm" variant="outline" className="min-h-11 border-red-400/50 text-red-100" onClick={() => void load()}>
                تلاش دوباره
              </Button>
            </div>
            <p className="mt-2 break-words text-xs text-red-300" dir="ltr">{newsError}</p>
          </div>
        )}
        <div className="mt-4 divide-y divide-purple-900/40 rounded-lg border border-purple-900/50">
          {shownNews.map((item) => {
            const source = Array.isArray(item.news_sources)
              ? item.news_sources[0]
              : item.news_sources;
            const marketLabel = NEWS_FILTERS.find(([market]) => market === item.market)?.[1]
              ?? item.market;
            return (
              <article key={item.id} className="px-4 py-3">
                <div className="mb-1 flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="border-purple-700 text-purple-300">{marketLabel}</Badge>
                  {item.is_breaking && (
                    <Badge className="border border-red-600/40 bg-red-500/20 text-red-300">خبر فوری</Badge>
                  )}
                  <span dir="auto" className="text-xs text-purple-400">{source?.name ?? "منبع نامشخص"}</span>
                  <time className="text-xs text-purple-500">{formatNewsDate(item.published_at)}</time>
                </div>
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  dir="auto"
                  className="text-sm leading-7 text-purple-100 hover:text-white hover:underline focus:outline-none focus:ring-2 focus:ring-purple-400"
                >
                  {item.title}
                </a>
              </article>
            );
          })}
          {!newsError && shownNews.length === 0 && (
            <p className="px-4 py-8 text-center text-sm leading-7 text-purple-400">
              برای این بازار هنوز خبری جمع‌آوری نشده است. منابع خبر در تب بعدی مدیریت می‌شوند.
            </p>
          )}
        </div>
      </details>
    </div>
  );
}
