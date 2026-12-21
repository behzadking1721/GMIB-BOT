"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase, useAuth, isDemoMode, isReadOnlyPreview } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Trash2, RefreshCw } from "lucide-react";

interface Source { id: string; name: string; category: string; kind: string; website: string | null; docs_url: string | null; status: string; free: boolean; api_key_required: boolean; reliability: number; active: boolean; }
const STATUS_COLORS: Record<string, string> = {
  green: "bg-green-500/20 text-green-300 border-green-600/40", yellow: "bg-yellow-500/20 text-yellow-300 border-yellow-600/40",
  blue: "bg-blue-500/20 text-blue-300 border-blue-600/40", orange: "bg-orange-500/20 text-orange-300 border-orange-600/40", red: "bg-red-500/20 text-red-300 border-red-600/40",
};
const EMPTY = { name: "", category: "crypto", kind: "rss", website: "", status: "green", reliability: 3 };

export default function SourcesPage() {
  const { role } = useAuth();
  const isAdmin = role === "main_admin";
  const [sources, setSources] = useState<Source[]>([]);
  const [form, setForm] = useState({ ...EMPTY });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error: loadError } = await supabase.from("news_sources").select("*").order("category, name");
    if (loadError) setError(loadError.message);
    else { setSources((data as Source[]) ?? []); setError(null); }
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const addSource = async () => {
    if (isReadOnlyPreview || !form.name.trim() || !form.website.trim()) return;
    const { error: e } = await supabase.from("news_sources").insert({ name: form.name.trim(), category: form.category, kind: form.kind, website: form.website.trim(), status: form.status, reliability: form.reliability });
    if (e) { setError(e.message); return; }
    setForm({ ...EMPTY }); await load();
  };
  const removeSource = async (id: string) => {
    if (isReadOnlyPreview) return;
    const { error: e } = await supabase.from("news_sources").delete().eq("id", id);
    if (e) { setError(e.message); return; } await load();
  };
  const toggle = async (source: Source) => {
    if (isReadOnlyPreview) return;
    const { error: e } = await supabase.from("news_sources").update({ active: !source.active }).eq("id", source.id);
    if (e) { setError(e.message); return; } await load();
  };
  const collectNow = async () => {
    if (isReadOnlyPreview) return;
    if (isDemoMode) {
      const { error: logError } = await supabase.from("system_logs").insert({
        level: "info",
        scope: "demo",
        message: "News collection action simulated; no live collector or external feed was contacted.",
      });
      if (logError) {
        setError(`Demo collection simulation could not be recorded: ${logError.message}`);
        return;
      }
      await load();
      setError("Demo mode: collection was simulated. No live collector or external feed was contacted.");
      return;
    }

    const { data: { session } } = await supabase.auth.getSession();
    const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/news-collector`, { method: "POST", headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {} });
    if (!response.ok) setError(`Collector request failed (${response.status}).`);
    await load();
  };

  return <div>
    <div className="flex items-center justify-between mb-1"><h1 className="text-2xl font-bold">News Sources</h1><Button variant="outline" size="sm" className="border-purple-700 text-purple-200" onClick={collectNow} disabled={isReadOnlyPreview}><RefreshCw className="w-4 h-4 mr-2" /> {isDemoMode ? "Simulate collection" : "Collect now"}</Button></div>
    <p className="text-sm text-purple-400 mb-6">Extensible registry. GREEN = free & working, YELLOW = limited, BLUE = needs key, ORANGE = delayed, RED = unsuitable.</p>
    {error && <p role="alert" className="mb-4 text-sm text-red-300">{error}</p>}
    {isAdmin && !isReadOnlyPreview && <Card className="bg-[#1a1033] border-purple-900/50 mb-6"><CardHeader><CardTitle className="text-sm">Add source</CardTitle></CardHeader><CardContent className="grid md:grid-cols-5 gap-3 items-end">
      <div className="space-y-1"><Label className="text-xs">Name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="bg-[#241546] border-purple-800" /></div>
      <div className="space-y-1"><Label className="text-xs">Feed / API URL</Label><Input value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} className="bg-[#241546] border-purple-800" /></div>
      <div className="space-y-1"><Label className="text-xs">Category</Label><Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}><SelectTrigger className="bg-[#241546] border-purple-800"><SelectValue /></SelectTrigger><SelectContent className="bg-[#241546] border-purple-800">{["crypto", "forex", "stocks", "iranian", "economy", "commodities"].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
      <div className="space-y-1"><Label className="text-xs">Status</Label><Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}><SelectTrigger className="bg-[#241546] border-purple-800"><SelectValue /></SelectTrigger><SelectContent className="bg-[#241546] border-purple-800">{["green", "yellow", "blue", "orange", "red"].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
      <Button className="bg-purple-600 hover:bg-purple-700" onClick={addSource}>Add</Button>
    </CardContent></Card>}
    <Card className="bg-[#1a1033] border-purple-900/50"><CardContent className="p-0"><div className="divide-y divide-purple-900/40">
      {sources.map((source) => <div key={source.id} className="flex flex-wrap items-center gap-3 px-4 py-3"><Badge className={`border ${STATUS_COLORS[source.status] ?? ""}`}>{source.status}</Badge><div className="min-w-0 flex-1"><div className="text-sm font-medium truncate">{source.name}</div><div className="text-xs text-purple-400 truncate">{source.category} · {source.kind} · reliability {source.reliability}/5</div></div><Switch checked={source.active} onCheckedChange={() => toggle(source)} disabled={!isAdmin || isReadOnlyPreview} />}{isAdmin && !isReadOnlyPreview && <Button size="icon" variant="ghost" onClick={() => removeSource(source.id)} className="text-red-400 hover:text-red-300"><Trash2 className="w-4 h-4" /></Button>}</div>)}
      {loading && <div className="py-8 text-center text-purple-400 text-sm">Loading sources…</div>}
      {!loading && sources.length === 0 && <div className="py-8 text-center text-purple-400 text-sm">No sources configured.</div>}
    </div></CardContent></Card>
  </div>;
}
