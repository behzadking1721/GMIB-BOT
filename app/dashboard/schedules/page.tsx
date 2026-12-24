"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase, isReadOnlyPreview } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

interface Schedule {
  id: string;
  chat_id: string;
  report_type: string;
  enabled: boolean;
  time_of_day: string;
  last_run_at: string | null;
  chats: { title: string } | { title: string }[];
}

interface ChatRow { id: string; title: string; enabled_markets: string[] }

const TYPES = ["crypto", "forex", "stocks", "iranian", "economy", "commodities"];

export default function SchedulesPage() {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<Schedule[]>([]);
  const [chats, setChats] = useState<ChatRow[]>([]);
  const [sel, setSel] = useState("");
  const [type, setType] = useState("crypto");
  const [time, setTime] = useState("07:30");

  const load = useCallback(async () => {
    try {
      const { data: s, error: schedulesError } = await supabase
        .from("schedules")
        .select("*, chats(title)")
        .order("report_type");
      if (schedulesError) throw new Error(schedulesError.message);
      const { data: c, error: chatsError } = await supabase.from("chats").select("id, title, enabled_markets");
      if (chatsError) throw new Error(chatsError.message);
      setRows((s as Schedule[]) ?? []);
      const list = (c as ChatRow[]) ?? [];
      setChats(list);
      if (!sel && list.length > 0) setSel(list[0].id);
    } catch (error) {
      toast({ title: "Could not load schedules", description: error instanceof Error ? error.message : "Unknown loading error", variant: "destructive" });
    }
  }, [sel, toast]);

  useEffect(() => { load(); }, [load]);

  const add = async () => {
    if (isReadOnlyPreview || !sel || saving) return;
    setSaving(true);
    try {
      const { error } = await supabase.from("schedules").upsert(
        { chat_id: sel, report_type: type, time_of_day: time, enabled: true },
        { onConflict: "chat_id,report_type" }
      );
      if (error) throw new Error(error.message);
      toast({ title: "Schedule saved", description: "The schedule was saved successfully." });
      await load();
    } catch (error) {
      toast({ title: "Save failed", description: error instanceof Error ? error.message : "Unknown schedule error", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (s: Schedule) => {
    if (isReadOnlyPreview) return;
    try {
      const { error } = await supabase.from("schedules").update({ enabled: !s.enabled }).eq("id", s.id);
      if (error) throw new Error(error.message);
      toast({ title: "Schedule updated" });
      await load();
    } catch (error) {
      toast({ title: "Update failed", description: error instanceof Error ? error.message : "Unknown schedule error", variant: "destructive" });
    }
  };

  const setTimeOfDay = async (s: Schedule, time_of_day: string) => {
    if (isReadOnlyPreview) return;
    try {
      const { error } = await supabase.from("schedules").update({ time_of_day }).eq("id", s.id);
      if (error) throw new Error(error.message);
      toast({ title: "Schedule time saved" });
      await load();
    } catch (error) {
      toast({ title: "Time update failed", description: error instanceof Error ? error.message : "Unknown schedule error", variant: "destructive" });
    }
  };

  const title = (s: Schedule) => {
    const c = Array.isArray(s.chats) ? s.chats[0] : s.chats;
    return c?.title ?? "—";
  };

  return (
    <div>
      <h1 className="text-2xl font-bold mb-1">Publication Schedules</h1>
      <p className="text-sm text-purple-400 mb-6">
        Morning report default. Time is interpreted in UTC for now (per-chat timezones coming next).
      </p>

      <Card className="bg-[#1a1033] border-purple-900/50 mb-6">
        <CardHeader><CardTitle className="text-sm">Add schedule</CardTitle></CardHeader>
        <CardContent className="grid md:grid-cols-4 gap-3 items-end">
          <select
            value={sel}
            disabled={isReadOnlyPreview}
            onChange={(e) => setSel(e.target.value)}
            className="bg-[#241546] border border-purple-800 rounded-md px-3 py-2 text-sm"
          >
            {chats.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
          <select
            value={type}
            disabled={isReadOnlyPreview}
            onChange={(e) => setType(e.target.value)}
            className="bg-[#241546] border border-purple-800 rounded-md px-3 py-2 text-sm"
          >
            {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <Input type="time" value={time} disabled={isReadOnlyPreview} onChange={(e) => setTime(e.target.value)} className="bg-[#241546] border-purple-800" />
          <Button onClick={add} disabled={isReadOnlyPreview || saving || !sel} className="bg-purple-600 hover:bg-purple-700">
            {saving ? "Saving..." : "Save schedule"}
          </Button>
        </CardContent>
      </Card>

      <Card className="bg-[#1a1033] border-purple-900/50">
        <CardContent className="p-0">
          <div className="divide-y divide-purple-900/40">
            {rows.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center gap-4 px-4 py-3">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium">{title(s)}</div>
                  <div className="text-xs text-purple-400">{s.report_type}</div>
                </div>
                <Input
                  type="time"
                  value={s.time_of_day}
                  disabled={isReadOnlyPreview}
                  onChange={(e) => setTimeOfDay(s, e.target.value)}
                  className="w-28 bg-[#241546] border-purple-800"
                />
                <div className="text-xs text-purple-400">
                  {s.last_run_at ? `last: ${s.last_run_at.slice(0, 16).replace("T", " ")}` : "never run"}
                </div>
                <Switch checked={s.enabled} disabled={isReadOnlyPreview} onCheckedChange={() => toggle(s)} />
              </div>
            ))}
            {rows.length === 0 && (
              <div className="py-8 text-center text-purple-400 text-sm">No schedules yet.</div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
