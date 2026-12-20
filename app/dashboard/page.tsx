"use client";

import { useEffect, useState } from "react";
import { supabase, useAuth, isDemoMode } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Users, Newspaper, Activity, Send } from "lucide-react";

export default function OverviewPage() {
  const { role } = useAuth();
  const [stats, setStats] = useState({ chats: 0, news: 0, reports: 0, sources: 0 });

  useEffect(() => {
    (async () => {
      const [chats, news, reports, sources] = await Promise.all([
        supabase.from("chats").select("id", { count: "exact", head: true }),
        supabase.from("news_items").select("id", { count: "exact", head: true }),
        supabase.from("reports").select("id", { count: "exact", head: true }),
        supabase.from("news_sources").select("id", { count: "exact", head: true }),
      ]);
      setStats({
        chats: chats.count ?? 0,
        news: news.count ?? 0,
        reports: reports.count ?? 0,
        sources: sources.count ?? 0,
      });
    })();
  }, []);

  const cards = [
    { label: "Telegram Chats", value: stats.chats, icon: Users },
    { label: "News Items", value: stats.news, icon: Newspaper },
    { label: "Reports Sent", value: stats.reports, icon: Send },
    { label: "Active Sources", value: stats.sources, icon: Activity },
  ];

  return (
    <div>
      <h1 className="text-2xl font-bold mb-1">Overview</h1>
      <p className="text-sm text-purple-400 mb-6">
        {role === "main_admin" ? "You have full administrative control." : "You manage your own groups and channels."}
      </p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((c) => (
          <Card key={c.label} className="bg-[#1a1033] border-purple-900/50">
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-medium text-purple-400 flex items-center gap-2">
                <c.icon className="w-4 h-4" /> {c.label}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold">{c.value}</div>
            </CardContent>
          </Card>
        ))}
      </div>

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
              <p>1. Set your bot token in the edge function secrets (TELEGRAM_BOT_TOKEN).</p>
              <p>2. Point the Telegram webhook to the telegram-webhook function URL.</p>
              <p>3. Add the bot to a group or channel and run /settings there.</p>
              <p>4. Enable markets and schedules for that chat from this dashboard.</p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
