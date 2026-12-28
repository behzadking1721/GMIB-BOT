"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase, useAuth, isDemoMode, isReadOnlyPreview } from "@/lib/auth";
import { MARKET_IDENTITY, MARKET_LABELS, type Market } from "@/lib/market-theme";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Activity, CalendarClock, Newspaper, Send, Users } from "lucide-react";

type StatKey = "chats" | "news" | "reports" | "sources";
type Stats = Record<StatKey, number | null>;

const MARKETS: Market[] = ["crypto", "forex", "stocks", "iranian", "economy", "commodities"];

function faNumber(value: number): string {
  return value.toLocaleString("fa-IR");
}

export default function OverviewPage() {
  const { role } = useAuth();
  const isMainAdmin = role === "main_admin";
  const [stats, setStats] = useState<Stats>({ chats: null, news: null, reports: null, sources: null });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadStats = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const [chats, news, reports, sources] = await Promise.all([
        supabase
          .from("chats")
          .select("id", { count: "exact", head: true })
          .eq("is_active", true)
          .in("type", ["group", "supergroup", "channel"]),
        isMainAdmin
          ? supabase
              .from("news_items")
              .select("id", { count: "exact", head: true })
              .gte("fetched_at", since)
          : supabase
              .from("schedules")
              .select("id", { count: "exact", head: true })
              .eq("enabled", true),
        supabase
          .from("reports")
          .select("id", { count: "exact", head: true })
          .not("telegram_message_id", "is", null),
        supabase
          .from("news_sources")
          .select("id", { count: "exact", head: true })
          .eq("active", true),
      ]);
      const errors = [chats.error, news.error, reports.error, sources.error].filter(Boolean);
      if (errors.length) setLoadError(errors[0]?.message ?? "Unknown error");
      setStats({
        chats: chats.error ? null : chats.count ?? 0,
        news: news.error ? null : news.count ?? 0,
        reports: reports.error ? null : reports.count ?? 0,
        sources: sources.error ? null : sources.count ?? 0,
      });
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Unknown error");
      setStats({ chats: null, news: null, reports: null, sources: null });
    } finally {
      setLoading(false);
    }
  }, [isMainAdmin]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const cards = [
    {
      key: "chats" as const,
      label: "گروه‌ها و کانال‌های فعال",
      sublabel: isMainAdmin ? "همهٔ حساب‌ها" : "فقط حساب شما",
      value: stats.chats,
      icon: Users,
      hex: "#38bdf8",
      href: "/dashboard/chats",
    },
    isMainAdmin
      ? {
          key: "news" as const,
          label: "خبرهای تازه",
          sublabel: "۲۴ ساعت گذشته",
          value: stats.news,
          icon: Newspaper,
          hex: "#c084fc",
          href: "/dashboard/sources",
        }
      : {
          key: "news" as const,
          label: "زمان‌بندی‌های فعال",
          sublabel: "گزارش‌های خودکار شما",
          value: stats.news,
          icon: CalendarClock,
          hex: "#c084fc",
          href: "/dashboard/schedules",
        },
    {
      key: "reports" as const,
      label: "گزارش‌های ارسال‌شده",
      sublabel: "از ابتدا",
      value: stats.reports,
      icon: Send,
      hex: "#4ade80",
      href: "/dashboard/chats",
    },
    {
      key: "sources" as const,
      label: "منابع خبری فعال",
      sublabel: isMainAdmin ? "همهٔ منابع" : "منابع عمومی و شخصی شما",
      value: stats.sources,
      icon: Activity,
      hex: "#fb923c",
      href: "/dashboard/sources",
    },
  ];

  const hasChats = !loading && (stats.chats ?? 0) > 0;

  return (
    <div dir="rtl" lang="fa">
      <h1 className="mb-1 text-2xl font-bold">
        نمای کلی <span className="text-base font-medium text-purple-400" dir="ltr">Overview</span>
      </h1>
      <p className="mb-6 text-sm leading-7 text-purple-300">
        {isMainAdmin
          ? "دسترسی کامل مدیریتی دارید؛ آمار همهٔ گروه‌ها و کانال‌ها اینجاست."
          : "آمار گروه‌ها، کانال‌ها و گزارش‌های خودتان را اینجا می‌بینید."}
      </p>

      {loadError && (
        <div role="alert" className="mb-4 rounded-lg border border-red-500/40 bg-red-950/50 px-4 py-3 text-sm text-red-100">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>بخشی از آمار بارگذاری نشد.</span>
            <button
              type="button"
              onClick={() => void loadStats()}
              className="min-h-11 rounded-lg border border-red-400/50 px-4 font-semibold hover:bg-red-900/50"
            >
              تلاش دوباره
            </button>
          </div>
          <p className="mt-2 break-words text-xs text-red-300" dir="ltr">{loadError}</p>
        </div>
      )}

      {!loading && !isDemoMode && !isReadOnlyPreview && stats.chats === 0 && (
        <Card className="mb-6 border-purple-700/60 bg-purple-950/60 shadow-lg">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-6">
            <div>
              <h2 className="font-bold text-purple-50">هنوز گروه یا کانالی وصل نشده است</h2>
              <p className="mt-1 text-sm leading-7 text-purple-300">
                GMIB را به گروه یا کانال اضافه کنید؛ بعد از اتصال، بازار و ساعت گزارش را انتخاب می‌کنید.
              </p>
            </div>
            <Link
              href="/dashboard/chats"
              className="inline-flex min-h-11 items-center rounded-lg bg-purple-600 px-4 font-semibold text-white hover:bg-purple-500"
            >
              وصل کردن گروه یا کانال
            </Link>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4" aria-busy={loading}>
        <span className="sr-only" role="status">
          {loading ? "در حال بارگذاری آمار…" : "آمار بارگذاری شد."}
        </span>
        {cards.map((card) => (
          <Link key={card.key} href={card.href} className="rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-400">
            <Card
              className="h-full border-purple-900/50 bg-[#1a1033]/90 shadow-lg transition-colors hover:bg-[#211543]"
              style={{ borderTop: `4px solid ${card.hex}` }}
            >
              <CardHeader className="p-4 pb-2 sm:p-6 sm:pb-2">
                <CardTitle className="flex items-start gap-2 text-[13px] font-medium leading-6 text-purple-200 sm:text-sm">
                  <card.icon className="mt-1 h-4 w-4 shrink-0" style={{ color: card.hex }} aria-hidden="true" />
                  <span>{card.label}</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
                <div className={`text-3xl font-bold tabular-nums ${loading ? "animate-pulse text-purple-500" : ""}`}>
                  {loading ? "…" : card.value === null ? "—" : faNumber(card.value)}
                </div>
                <p className="mt-1 text-xs leading-5 text-purple-400">{card.sublabel}</p>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      <Card className="mt-6 border-purple-900/50 bg-[#1a1033]/90 shadow-lg">
        <CardHeader className="p-4 pb-2 sm:p-6 sm:pb-2">
          <CardTitle className="text-sm text-purple-100">
            بخش‌های بازار <span className="font-normal text-purple-400" dir="ltr">Market sections</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4 pt-2 sm:p-6 sm:pt-2">
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {MARKETS.map((market) => {
              const identity = MARKET_IDENTITY[market];
              const label = MARKET_LABELS[market];
              return (
                <li
                  key={market}
                  className="flex items-center gap-2 rounded-lg border border-purple-900/50 bg-white/5 px-3 py-2"
                >
                  <span aria-hidden="true">{identity.square}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold" style={{ color: identity.hex }}>
                      {label.fa}
                    </span>
                    <span className="block truncate text-xs text-purple-400" dir="ltr">{label.en}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs leading-6 text-purple-400">
            رنگ هر بخش در داشبورد و گزارش‌های تلگرام یکسان است.
          </p>
        </CardContent>
      </Card>

      <Card className="mt-6 border-purple-900/50 bg-[#1a1033]">
        <CardHeader className="p-4 pb-2 sm:p-6 sm:pb-2">
          <CardTitle className="text-sm text-purple-100">
            {isDemoMode ? "فضای نمایشی" : isReadOnlyPreview ? "پیش‌نمایش فقط‌خواندنی" : hasChats ? "کارهای بعدی" : "شروع کار"}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 p-4 pt-2 text-sm leading-7 text-purple-200 sm:p-6 sm:pt-2">
          {isDemoMode ? (
            <>
              <p>این داده‌ها ساختگی‌اند و فقط در همین مرورگر ذخیره می‌شوند؛ به تلگرام و دادهٔ واقعی وصل نیستند.</p>
              <p>برای دیدن قالب گزارش، در بخش گروه‌ها و کانال‌ها «پیش‌نمایش گزارش» را امتحان کنید؛ چیزی ارسال نمی‌شود.</p>
            </>
          ) : isReadOnlyPreview ? (
            <p>دادهٔ زنده دیده می‌شود، اما تغییر تنظیمات و ارسال پیام تلگرام در این پیش‌نمایش غیرفعال است.</p>
          ) : hasChats ? (
            <div className="flex flex-wrap gap-2">
              <Link className="inline-flex min-h-11 items-center rounded-lg border border-purple-700 px-4 hover:bg-purple-800/40" href="/dashboard/chats">
                مدیریت گروه‌ها و کانال‌ها
              </Link>
              <Link className="inline-flex min-h-11 items-center rounded-lg border border-purple-700 px-4 hover:bg-purple-800/40" href="/dashboard/schedules">
                زمان‌بندی گزارش‌ها
              </Link>
              <Link className="inline-flex min-h-11 items-center rounded-lg border border-purple-700 px-4 hover:bg-purple-800/40" href="/dashboard/sources">
                منابع خبری
              </Link>
            </div>
          ) : (
            <ol className="list-decimal space-y-2 pr-5">
              <li>ربات GMIB را به گروه یا کانال تلگرام اضافه و مدیرش کنید.</li>
              <li>
                در بخش{" "}
                <Link href="/dashboard/chats" className="font-semibold text-purple-100 underline decoration-purple-500 underline-offset-4">
                  گروه‌ها و کانال‌ها
                </Link>{" "}
                کد اتصال بگیرید و در گروه بفرستید: <code dir="ltr">/claim CODE</code>
              </li>
              <li>زبان، منطقهٔ زمانی، بازارها و ساعت‌های گزارش را انتخاب کنید.</li>
              <li>اگر خواستید منبع خبری شخصی اضافه کنید؛ بعد یک گزارش آزمایشی بفرستید.</li>
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
