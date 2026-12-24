"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase, useAuth, isDemoMode, isReadOnlyPreview } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { MARKET_IDENTITY, type Market } from "@/lib/market-theme";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Trash2, RefreshCw, FlaskConical, Plus } from "lucide-react";

interface Source {
  id: string;
  owner_id: string | null;
  name: string;
  category: string;
  language: string;
  kind: string;
  website: string | null;
  feed_url: string | null;
  status: string;
  reliability: number;
  active: boolean;
}
interface Chat { id: string; title: string; type: string; }
interface ChatSource { chat_id: string; source_id: string; enabled: boolean; }
interface Health { source_id: string; checked_at: string; ok: boolean; latency_ms: number | null; error: string | null; }

const STATUS_COLORS: Record<string, string> = {
  green: "bg-green-500/20 text-green-300 border-green-600/40",
  yellow: "bg-yellow-500/20 text-yellow-300 border-yellow-600/40",
  blue: "bg-blue-500/20 text-blue-300 border-blue-600/40",
  orange: "bg-orange-500/20 text-orange-300 border-orange-600/40",
  red: "bg-red-500/20 text-red-300 border-red-600/40",
};
const CATEGORIES = ["crypto", "forex", "stocks", "iranian", "economy", "commodities"];
const EMPTY = { name: "", category: "crypto", language: "en", feedUrl: "", scope: "own" };

export default function SourcesPage() {
  const { role, user, session } = useAuth();
  const isAdmin = role === "main_admin";
  const [sources, setSources] = useState<Source[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [selections, setSelections] = useState<ChatSource[]>([]);
  const [health, setHealth] = useState<Health[]>([]);
  const [selectedChatId, setSelectedChatId] = useState("");
  const [form, setForm] = useState({ ...EMPTY });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [sourceResult, chatResult, selectionResult, healthResult] = await Promise.all([
      supabase.from("news_sources").select("*").order("category, name"),
      supabase.from("chats").select("id,title,type").order("created_at", { ascending: false }),
      supabase.from("chat_sources").select("chat_id,source_id,enabled"),
      supabase.from("source_health").select("source_id,checked_at,ok,latency_ms,error").order("checked_at", { ascending: false }).limit(200),
    ]);
    const firstError = sourceResult.error ?? chatResult.error ?? selectionResult.error;
    if (firstError) setError(firstError.message);
    else setError(null);
    setSources((sourceResult.data as Source[]) ?? []);
    const nextChats = (chatResult.data as Chat[]) ?? [];
    setChats(nextChats);
    setSelectedChatId((current) => current || nextChats[0]?.id || "");
    setSelections((selectionResult.data as ChatSource[]) ?? []);
    // Health is optional for group admins before/without own sources; RLS
    // returns only own-source rows for them and all rows for main admin.
    setHealth(healthResult.error ? [] : ((healthResult.data as Health[]) ?? []));
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const ownSources = useMemo(
    () => sources.filter((s) => user && s.owner_id === user.id),
    [sources, user],
  );
  const defaultSources = useMemo(() => sources.filter((s) => s.owner_id === null), [sources]);
  const otherSources = useMemo(
    () => isAdmin ? sources.filter((s) => s.owner_id !== null && s.owner_id !== user?.id) : [],
    [sources, isAdmin, user],
  );
  const latestHealth = useMemo(() => {
    const map = new Map<string, Health>();
    for (const row of health) if (!map.has(row.source_id)) map.set(row.source_id, row);
    return map;
  }, [health]);

  const chatSelections = useMemo(
    () => selections.filter((s) => s.chat_id === selectedChatId),
    [selections, selectedChatId],
  );
  const explicitMode = chatSelections.length > 0;
  const effectiveIds = useMemo(() => {
    const activeRss = sources.filter((s) => s.active && s.kind === "rss");
    if (!explicitMode) return new Set(activeRss.filter((s) => s.owner_id === null).map((s) => s.id));
    const enabled = new Set(chatSelections.filter((s) => s.enabled).map((s) => s.source_id));
    return new Set(activeRss.filter((s) => enabled.has(s.id)).map((s) => s.id));
  }, [sources, chatSelections, explicitMode]);

  const callSourceFunction = async (action: "validate" | "create") => {
    if (isReadOnlyPreview || busy) return;
    if (!form.name.trim() || !form.feedUrl.trim()) {
      setError("Name and RSS URL are required.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (isDemoMode) {
        if (action === "validate") {
          setNotice("Demo mode: feed validation was simulated; no external feed was contacted.");
          return;
        }
        const { error: insertError } = await supabase.from("news_sources").insert({
          owner_id: form.scope === "global" ? null : user?.id ?? null,
          name: form.name.trim(),
          category: form.category,
          language: form.language,
          kind: "rss",
          website: form.feedUrl.trim(),
          feed_url: form.feedUrl.trim(),
          status: "green",
          reliability: 3,
          active: true,
        });
        if (insertError) throw new Error(insertError.message);
        setForm({ ...EMPTY });
        setNotice("Demo source added locally. No external feed was contacted.");
        await load();
        return;
      }
      if (!session?.access_token) throw new Error("Sign in again to add a source.");
      const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/source-validate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action,
          scope: isAdmin ? form.scope : "own",
          name: form.name.trim(),
          category: form.category,
          language: form.language,
          feed_url: form.feedUrl.trim(),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message ?? `Source request failed (${response.status}).`);
      const samples = Array.isArray(payload.sample_titles) && payload.sample_titles.length
        ? ` Latest: ${payload.sample_titles[0]}`
        : "";
      setNotice(action === "validate"
        ? `Feed works: ${payload.item_count} items found.${samples}`
        : `Source added and validated: ${payload.item_count} items found.${samples}`);
      if (action === "create") {
        setForm({ ...EMPTY });
        await load();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Source request failed.");
    } finally {
      setBusy(false);
    }
  };

  const canManage = (source: Source) => isAdmin || (user && source.owner_id === user.id);
  const removeSource = async (id: string) => {
    if (isReadOnlyPreview) return;
    const { error: e } = await supabase.from("news_sources").delete().eq("id", id);
    if (e) { setError(e.message); return; }
    await load();
  };
  const toggle = async (source: Source) => {
    if (isReadOnlyPreview || !canManage(source)) return;
    const { error: e } = await supabase.from("news_sources").update({ active: !source.active }).eq("id", source.id);
    if (e) { setError(e.message); return; }
    await load();
  };

  const saveSelection = async (source: Source, checked: boolean) => {
    if (isReadOnlyPreview || !selectedChatId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = new Set(effectiveIds);
      if (checked) next.add(source.id); else next.delete(source.id);
      const { error: deleteError } = await supabase.from("chat_sources").delete().eq("chat_id", selectedChatId);
      if (deleteError) throw new Error(deleteError.message);
      const rows = next.size
        ? Array.from(next).map((sourceId) => ({ chat_id: selectedChatId, source_id: sourceId, enabled: true }))
        // Preserve explicit "no sources" mode instead of falling back to defaults.
        : [{ chat_id: selectedChatId, source_id: source.id, enabled: false }];
      const { error: insertError } = await supabase.from("chat_sources").insert(rows);
      if (insertError) throw new Error(insertError.message);
      setNotice("Chat source selection saved. This chat now uses explicit sources.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save source selection.");
      await load();
    } finally {
      setBusy(false);
    }
  };

  const resetSelection = async () => {
    if (isReadOnlyPreview || !selectedChatId) return;
    const { error: e } = await supabase.from("chat_sources").delete().eq("chat_id", selectedChatId);
    if (e) { setError(e.message); return; }
    setNotice("Selection reset. This chat uses active default GMIB sources again.");
    await load();
  };

  const collectNow = async () => {
    if (isReadOnlyPreview || !isAdmin) return;
    if (isDemoMode) {
      setNotice("Demo mode: collection was simulated. No live collector or external feed was contacted.");
      return;
    }
    const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/news-collector`, {
      method: "POST",
      headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
    });
    if (!response.ok) setError(`Collector request failed (${response.status}).`);
    await load();
  };

  const renderSource = (source: Source) => {
    const h = latestHealth.get(source.id);
    return (
      <div key={source.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
        <Badge className={`border ${STATUS_COLORS[source.status] ?? ""}`}>{source.status}</Badge>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium truncate" dir="auto">
            {MARKET_IDENTITY[source.category as Market]
              ? <span aria-hidden="true">{MARKET_IDENTITY[source.category as Market].square} </span> : null}
            {source.name}
          </div>
          <div className="text-xs text-purple-400 truncate">
            {source.category} · {source.language ?? "en"} · {source.kind} · reliability {source.reliability}/5
            {h ? ` · last check ${h.ok ? "ok" : "failed"} ${new Date(h.checked_at).toLocaleString()}` : ""}
          </div>
          {(source.feed_url ?? source.website) && (
            <div className="text-xs text-purple-500 truncate">{source.feed_url ?? source.website}</div>
          )}
          {h && !h.ok && h.error && <div className="text-xs text-red-300 truncate">{h.error}</div>}
        </div>
        <Switch checked={source.active} onCheckedChange={() => toggle(source)} disabled={!canManage(source) || isReadOnlyPreview} />
        {canManage(source) && !isReadOnlyPreview && (
          <Button size="icon" variant="ghost" onClick={() => removeSource(source.id)} className="text-red-400 hover:text-red-300">
            <Trash2 className="w-4 h-4" />
          </Button>
        )}
      </div>
    );
  };

  const selectableSources = sources.filter((s) => s.kind === "rss" && (s.owner_id === null || s.owner_id === user?.id || isAdmin));

  return <div>
    <div className="flex items-center justify-between mb-1">
      <h1 className="text-2xl font-bold">News Sources</h1>
      {isAdmin && <Button variant="outline" size="sm" className="border-purple-700 text-purple-200" onClick={collectNow} disabled={isReadOnlyPreview}><RefreshCw className="w-4 h-4 mr-2" /> {isDemoMode ? "Simulate collection" : "Collect now"}</Button>}
    </div>
    <p className="text-sm text-purple-400 mb-6">Add your own public HTTPS RSS feed, test it before saving, then choose which sources each connected chat uses. Personal sources are private to your account.</p>
    {error && <p role="alert" className="mb-4 text-sm text-red-300">{error}</p>}
    {notice && <p className="mb-4 text-sm text-emerald-300">{notice}</p>}
    {isReadOnlyPreview && <p className="mb-4 text-sm text-purple-300">Read-only preview: source changes are disabled.</p>}

    {!isReadOnlyPreview && <Card className="bg-[#1a1033] border-purple-900/50 mb-6">
      <CardHeader><CardTitle className="text-sm">Add RSS source</CardTitle></CardHeader>
      <CardContent className="grid md:grid-cols-3 gap-3 items-end">
        <div className="space-y-1"><Label className="text-xs">Name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="bg-[#241546] border-purple-800" placeholder="My market feed" /></div>
        <div className="space-y-1 md:col-span-2"><Label className="text-xs">Public HTTPS RSS URL</Label><Input value={form.feedUrl} onChange={(e) => setForm({ ...form, feedUrl: e.target.value })} className="bg-[#241546] border-purple-800" placeholder="https://example.com/feed.xml" /></div>
        <div className="space-y-1"><Label className="text-xs">Category</Label><Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}><SelectTrigger className="bg-[#241546] border-purple-800"><SelectValue /></SelectTrigger><SelectContent className="bg-[#241546] border-purple-800">{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-1"><Label className="text-xs">Language</Label><Select value={form.language} onValueChange={(v) => setForm({ ...form, language: v })}><SelectTrigger className="bg-[#241546] border-purple-800"><SelectValue /></SelectTrigger><SelectContent className="bg-[#241546] border-purple-800"><SelectItem value="fa">فارسی</SelectItem><SelectItem value="en">English</SelectItem></SelectContent></Select></div>
        {isAdmin
          ? <div className="space-y-1"><Label className="text-xs">Scope</Label><Select value={form.scope} onValueChange={(v) => setForm({ ...form, scope: v })}><SelectTrigger className="bg-[#241546] border-purple-800"><SelectValue /></SelectTrigger><SelectContent className="bg-[#241546] border-purple-800"><SelectItem value="own">My source</SelectItem><SelectItem value="global">Default GMIB source</SelectItem></SelectContent></Select></div>
          : <div className="text-xs text-purple-400">Limit: 20 personal sources.</div>}
        <div className="flex gap-2 md:col-span-3">
          <Button variant="outline" className="border-purple-700 text-purple-200" onClick={() => callSourceFunction("validate")} disabled={busy}><FlaskConical className="w-4 h-4 mr-2" /> Test feed</Button>
          <Button className="bg-purple-600 hover:bg-purple-700" onClick={() => callSourceFunction("create")} disabled={busy}><Plus className="w-4 h-4 mr-2" /> Test &amp; add</Button>
        </div>
      </CardContent>
    </Card>}

    <Card className="bg-[#1a1033] border-purple-900/50 mb-6">
      <CardHeader><CardTitle className="text-sm">Sources for a chat</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {chats.length === 0
          ? <p className="text-sm text-purple-300">Connect a Telegram group first, then choose its sources here.</p>
          : <>
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1 min-w-56">
                <Label className="text-xs">Chat</Label>
                <Select value={selectedChatId} onValueChange={setSelectedChatId}>
                  <SelectTrigger className="bg-[#241546] border-purple-800"><SelectValue /></SelectTrigger>
                  <SelectContent className="bg-[#241546] border-purple-800">
                    {chats.map((chat) => <SelectItem key={chat.id} value={chat.id}>{chat.title} · {chat.type}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <Badge className="border border-purple-700 text-purple-200">{explicitMode ? "Explicit selection" : "Using defaults"}</Badge>
              {explicitMode && !isReadOnlyPreview && <Button size="sm" variant="outline" className="border-purple-700 text-purple-200" onClick={resetSelection}>Reset to defaults</Button>}
            </div>
            <p className="text-xs text-purple-400">
              {explicitMode
                ? "Only checked active sources feed this chat's reports, including breaking-news items."
                : "No explicit selection: this chat uses active default GMIB sources. Changing any checkbox switches it to explicit selection."}
            </p>
            <div className="divide-y divide-purple-900/40">
              {selectableSources.map((source) => (
                <label key={source.id} className="flex items-center gap-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={effectiveIds.has(source.id)}
                    disabled={isReadOnlyPreview || busy || !source.active}
                    onChange={(e) => saveSelection(source, e.target.checked)}
                    className="h-4 w-4 accent-purple-600"
                  />
                  <span className="flex-1">{source.name} <span className="text-purple-400">· {source.category} · {source.owner_id === null ? "default" : source.owner_id === user?.id ? "mine" : "user"}{source.active ? "" : " · inactive"}</span></span>
                </label>
              ))}
            </div>
          </>}
      </CardContent>
    </Card>

    {loading && <p className="text-purple-400 text-sm mb-4">Loading sources…</p>}
    <h2 className="text-lg font-semibold mb-2">My sources</h2>
    <Card className="bg-[#1a1033] border-purple-900/50 mb-6"><CardContent className="p-0"><div className="divide-y divide-purple-900/40">
      {ownSources.map(renderSource)}
      {!loading && ownSources.length === 0 && <div className="py-8 text-center text-purple-400 text-sm">No personal sources yet.</div>}
    </div></CardContent></Card>

    <h2 className="text-lg font-semibold mb-2">Default GMIB sources</h2>
    <Card className="bg-[#1a1033] border-purple-900/50 mb-6"><CardContent className="p-0"><div className="divide-y divide-purple-900/40">
      {defaultSources.map(renderSource)}
      {!loading && defaultSources.length === 0 && <div className="py-8 text-center text-purple-400 text-sm">No default sources configured.</div>}
    </div></CardContent></Card>

    {isAdmin && otherSources.length > 0 && <>
      <h2 className="text-lg font-semibold mb-2">User sources (main admin)</h2>
      <Card className="bg-[#1a1033] border-purple-900/50"><CardContent className="p-0"><div className="divide-y divide-purple-900/40">
        {otherSources.map(renderSource)}
      </div></CardContent></Card>
    </>}
  </div>;
}
