"use client";

import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import { useAuth, isDemoMode, isReadOnlyPreview } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import {
  LayoutDashboard, Users, LineChart, Newspaper, CalendarClock,
  Globe, HeartPulse, ScrollText, Heart, Settings, LogOut, BarChart3, Bot,
} from "lucide-react";

const NAV = [
  { href: "/dashboard", label: "نمای کلی", short: "نمای کلی", icon: LayoutDashboard },
  { href: "/dashboard/chats", label: "گروه‌ها و کانال‌ها", short: "گروه‌ها", icon: Users },
  { href: "/dashboard/markets", label: "تنظیم بازارها", short: "بازارها", icon: LineChart },
  { href: "/dashboard/sources", label: "منابع خبر", short: "منابع", icon: Newspaper },
  { href: "/dashboard/schedules", label: "زمان‌بندی‌ها", short: "ساعت‌ها", icon: CalendarClock },
  { href: "/dashboard/health", label: "سلامت منابع", short: "سلامت", icon: HeartPulse },
  { href: "/dashboard/logs", label: "گزارش‌های سیستم", short: "گزارش‌ها", icon: ScrollText },
  { href: "/dashboard/donations", label: "حمایت‌ها", short: "حمایت", icon: Heart },
  { href: "/dashboard/ai", label: "هوش مصنوعی", short: "هوش مصنوعی", icon: Bot },
  { href: "/dashboard/settings", label: "تنظیمات", short: "تنظیمات", icon: Settings },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { session, loading, role, signOut } = useAuth();
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!loading && !session) router.replace("/login");
  }, [loading, session, router]);

  const visibleNav = NAV.filter((item) =>
    !["/dashboard/logs", "/dashboard/donations", "/dashboard/ai", "/dashboard/settings"].includes(item.href) ||
      role === "main_admin");

  const handleSignOut = async () => {
    setSignOutError(null);
    const result = await signOut();
    if (result.error) {
      setSignOutError(result.error);
      return;
    }
    router.replace("/login");
  };

  if (loading || !session) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 text-purple-200" role="status" aria-live="polite">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-purple-700 border-t-purple-200" aria-hidden="true" />
        <p className="text-sm" dir="rtl" lang="fa">در حال بارگذاری داشبورد…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen text-purple-50 flex">
      <aside className="hidden md:flex flex-col w-64 shrink-0 border-r border-purple-900/50 bg-[#150d2b]">
        <div className="flex items-center gap-2 px-6 py-5 border-b border-purple-900/50">
          <div className="w-9 h-9 rounded-lg bg-purple-600 flex items-center justify-center">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <div className="font-bold">GMIB</div>
            <div className="text-xs text-purple-400" dir="rtl" lang="fa">اخبار بازار</div>
          </div>
        </div>
        <nav className="flex-1 px-3 py-4 space-y-1">
          {visibleNav.map((n) => {
            const active = n.href === "/dashboard"
              ? pathname === "/dashboard"
              : pathname?.startsWith(n.href);
            return (
              <Link
                key={n.href}
                href={n.href}
                prefetch
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors ${
                  active
                    ? "bg-purple-600/35 text-white font-semibold shadow-inner"
                    : "text-purple-200 hover:bg-purple-800/40 hover:text-white"
                }`}
              >
                <n.icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="px-3 py-4 border-t border-purple-900/50">
          <div className="text-xs text-purple-400 mb-2 truncate">{session.user?.email}</div>
          <div className="text-xs text-purple-300 mb-3">
            {role === "main_admin" ? "مدیر اصلی" : "مدیر گروه"}
          </div>
          <Button
            variant="outline"
            size="sm"
            className="w-full min-h-11 border-purple-700 text-purple-200 hover:bg-purple-800/40"
            onClick={handleSignOut}
          >
            <LogOut className="w-4 h-4 mr-2" /> خروج / تعویض حساب
          </Button>
          {signOutError && (
            <p role="alert" className="mt-2 text-xs text-red-300">{signOutError}</p>
          )}
        </div>
      </aside>

      <div className="flex-1 min-w-0">
        <div className="md:hidden border-b border-purple-900/50 bg-[#150d2b] px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs text-purple-400" dir="rtl" lang="fa">حساب فعلی</div>
              <div className="truncate text-sm font-semibold text-purple-50" dir="ltr">
                {session.user?.email}
              </div>
              <div className="text-xs text-purple-300">
                {role === "main_admin" ? "مدیر اصلی" : "مدیر گروه"}
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="min-h-11 shrink-0 border-purple-700 text-purple-100 hover:bg-purple-800/40"
              onClick={handleSignOut}
            >
              <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
              خروج / تعویض حساب
            </Button>
          </div>
          {signOutError && (
            <p role="alert" className="mt-2 text-xs text-red-300">{signOutError}</p>
          )}
        </div>
        <header className="md:hidden flex items-center gap-2 px-4 py-3 border-b border-purple-900/50 bg-[#150d2b] overflow-x-auto">
          {visibleNav.map((n) => {
            const active = n.href === "/dashboard"
              ? pathname === "/dashboard"
              : pathname?.startsWith(n.href);
            return (
              <Link
                key={n.href}
                href={n.href}
                prefetch
                aria-current={active ? "page" : undefined}
                className={`flex shrink-0 flex-col items-center gap-1 rounded-lg px-2.5 py-2 text-xs leading-tight ${
                  active ? "bg-purple-600/35 text-white font-semibold" : "text-purple-200 hover:bg-purple-800/40"
                }`}
              >
                <n.icon className="w-4 h-4" aria-hidden="true" />
                {n.short}
              </Link>
            );
          })}
        </header>

        {isReadOnlyPreview && (
          <div className="border-b border-sky-500/30 bg-sky-950/70 px-4 py-3 md:px-8">
            <div className="mx-auto max-w-6xl text-sm font-semibold text-sky-200">
              پیش‌نمایش فقط‌خواندنی — داده زنده دیده می‌شود، اما تغییر داشبورد و اقدام تلگرامی بسته است.
            </div>
          </div>
        )}

        {isDemoMode && (
          <div className="border-b border-amber-500/30 bg-amber-950/70 px-4 py-3 md:px-8">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-amber-200">حالت نمایشی — داده آزمایشی جدا</div>
                <p className="mt-1 text-xs text-amber-100/80">
                  تغییرها فقط در همین مرورگر می‌مانند و به داده واقعی یا تلگرام وصل نمی‌شوند.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="border-amber-500/50 text-amber-100 hover:bg-amber-900/50"
                onClick={async () => {
                  if (window.confirm("همه داده نمایشی این مرورگر به نمونه اولیه برگردد؟")) {
                    const { resetDemoDatabase } = await import("@/lib/demo-supabase");
                    if (!resetDemoDatabase()) {
                      window.alert("بازنشانی داده نمایشی ذخیره نشد؛ حافظه مرورگر را بررسی و دوباره تلاش کنید. صفحه تازه‌سازی نشد.");
                      return;
                    }
                    window.location.reload();
                  }
                }}
              >
                بازنشانی داده نمایشی
              </Button>
            </div>
          </div>
        )}

        <main className="p-4 md:p-8 max-w-6xl">{children}</main>
      </div>
    </div>
  );
}
