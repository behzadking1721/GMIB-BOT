"use client";

import { useEffect, useState } from "react";
import { supabase, useAuth, isDemoMode } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Users, Newspaper, Activity, Send } from "lucide-react";

export default function OverviewPage() {
  const { role } = useAuth();
  const [stats, setStats] = useState({ chats: 0, news: 0, reports: 0, sources: 0 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const [chats, news, reports, sources] = await Promise.all([
        supabase.from("chats").select("id", { count: "exact", head: true }),
        supabase.from("news_items").select("id", { count: "exact", head: true }),
        supabase.from("reports").select("id", { count: "exact", head: true }),
        supabase.from("news_sources").select("id", { count: "exact", head: true }),
      ]);
      const firstError = chats.error ?? reports.error ?? sources.error;
      if (firstError) setLoadError(firstError.message);
      setStats({
        chats: chats.count ?? 0,
        news: news.count ?? 0,
        reports: reports.count ?? 0,
        sources: sources.count ?? 0,
      });
      setLoading(false);
    })();
  }, []);

  const cards = [
    { label: "Telegram Chats", value: stats.chats, icon: Users, hex: "#38bdf8" },
    { label: "News Items", value: stats.news, icon: Newspaper, hex: "#c084fc" },
    { label: "Reports Sent", value: stats.reports, icon: Send, hex: "#4ade80" },
    { label: "Active Sources", value: stats.sources, icon: Activity, hex: "#fb923c" },
  ];
  const markets = [
    { square: "🟧", label: "Crypto · رمزارز", hex: "#fb923c" },
    { square: "🟦", label: "Forex · فارکس", hex: "#38bdf8" },
    { square: "🟩", label: "Stocks · سهام", hex: "#4ade80" },
    { square: "🟩", label: "Iranian · بازار ایران", hex: "#2dd4bf" },
    { square: "🟪", label: "Economy · اقتصاد", hex: "#c084fc" },
    { square: "🟨", label: "Commodities · طلا و کالاها", hex: "#facc15" },
  ];

  return (
    <div>
      <h1 className="text-2xl font-bold mb-1">Overview</h1>
      <p className="text-sm text-purple-400 mb-6">
        {role === "main_admin" ? "You have full administrative control." : "You manage your own groups and channels."}
      </p>
      {loadError && (
        <p role="alert" className="mb-4 rounded-lg border border-red-500/40 bg-red-950/50 px-4 py-3 text-sm text-red-200">
          Some statistics could not be loaded: {loadError}
        </p>
      )}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-busy={loading}>
        {cards.map((c) => (
          <Card key={c.label} className="bg-[#1a1033]/90 border-purple-900/50 border-t-4 shadow-lg" style={{ borderTopColor: c.hex }}>
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-medium text-purple-300 flex items-center gap-2">
                <c.icon className="w-4 h-4" style={{ color: c.hex }} aria-hidden="true" /> {c.label}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold tabular-nums">{loading ? "…" : c.value}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="mt-6 bg-[#1a1033]/90 border-purple-900/50 shadow-lg">
        <CardHeader>
          <CardTitle className="text-sm text-purple-200">Market sections · بخش‌های بازار</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {markets.map((m) => (
              <li key={m.label} className="flex items-center gap-2 rounded-lg border border-purple-900/50 bg-white/5 px-3 py-2 text-sm">
                <span aria-hidden="true">{m.square}</span>
                <span style={{ color: m.hex }} className="font-medium">{m.label}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-purple-400">
            The same color identity is used in the dashboard and in Telegram reports.
          </p>
        </CardContent>
      </Card>

      <Card className="mt-6 bg-[#1a1033] border-purple-900/50">
        <CardHeader>
          <CardTitle className="text-sm text-purple-300">{isDemoMode ? "Demo workspace" : "Getting started"}</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-purple-200 space-y-2">
          {isDemoMode ? (
            <>
              <p>1. Explore every section using the sample channel, sources, news, schedules, and logs.</p>
              <p>2. Change settings and try adding or editing records. Changes are saved only in this browser.</p>
              <p>3. Use “Preview report (no send)” to test the report workflow without contacting Telegram.</p>
              <p>4. Use “Reset demo data” in the yellow banner to restore the original sample workspace.</p>
              <p className="pt-2 text-amber-200">Live Telegram delivery, news collection, and Supabase writes are disabled in this demo.</p>
            </>
          ) : (
            <>
              <p>1. Add the GMIB bot to your Telegram group and make it an administrator.</p>
              <p>2. In Groups &amp; Channels, generate a connect code and send <code>/claim CODE</code> in the group.</p>
              <p>3. Choose language, timezone, markets and daily report times for that chat.</p>
              <p>4. Optionally add your own news sources, then send a manual test report.</p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
