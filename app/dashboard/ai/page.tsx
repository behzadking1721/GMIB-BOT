"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  supabase, isDemoMode, isReadOnlyPreview, useAuth,
} from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import {
  AI_SETTING_KEYS, DEFAULT_AI_CONFIG, normalizeAiConfig,
} from "@/supabase/functions/_shared/ai/config";
import { CLOUDFLARE_AI_MODELS } from "@/supabase/functions/_shared/ai/providers/cloudflare";

interface AiUsageRow {
  id: string;
  day_utc: string;
  provider: string;
  model: string;
  task: string;
  status: string;
  estimated_units: number;
  input_tokens: number;
  output_tokens: number;
  error_code: string | null;
  created_at: string;
}

export default function AiPage() {
  const { toast } = useToast();
  const { role, loading: authLoading } = useAuth();
  const isMainAdmin = role === "main_admin";
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(DEFAULT_AI_CONFIG.enabled);
  const [model, setModel] = useState(DEFAULT_AI_CONFIG.model);
  const [dailyBudget, setDailyBudget] = useState(
    String(DEFAULT_AI_CONFIG.dailyUnitBudget),
  );
  const [perUserLimit, setPerUserLimit] = useState(
    String(DEFAULT_AI_CONFIG.perUserDailyLimit),
  );
  const [summaryEnabled, setSummaryEnabled] = useState(true);
  const [whyEnabled, setWhyEnabled] = useState(true);
  const [qaEnabled, setQaEnabled] = useState(true);
  const [usage, setUsage] = useState<AiUsageRow[]>([]);
  const [cacheCount, setCacheCount] = useState(0);

  const todayUtc = new Date().toISOString().slice(0, 10);
  const stats = useMemo(() => {
    const today = usage.filter((row) => row.day_utc === todayUtc);
    const generated = today.filter((row) =>
      ["claimed", "succeeded", "failed", "fallback"].includes(row.status));
    return {
      units: generated.reduce(
        (sum, row) => sum + Number(row.estimated_units || 0), 0),
      generated: generated.length,
      cacheHits: today.filter((row) => row.status === "cache_hit").length,
      fallbacks: today.filter((row) => row.status === "fallback").length,
    };
  }, [todayUtc, usage]);

  const load = useCallback(async () => {
    if (!isMainAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    const [settingsResult, usageResult, cacheResult] = await Promise.all([
      supabase.from("app_settings").select("key, value")
        .in("key", [...AI_SETTING_KEYS]),
      supabase.from("ai_usage_events")
        .select("id,day_utc,provider,model,task,status,estimated_units,input_tokens,output_tokens,error_code,created_at")
        .order("created_at", { ascending: false })
        .limit(1000),
      supabase.from("ai_cache").select("cache_key", { count: "exact", head: true }),
    ]);
    if (settingsResult.error) {
      setLoadError(settingsResult.error.message);
    } else {
      const config = normalizeAiConfig(settingsResult.data ?? []);
      setEnabled(config.enabled);
      setModel(config.model);
      setDailyBudget(String(config.dailyUnitBudget));
      setPerUserLimit(String(config.perUserDailyLimit));
      setSummaryEnabled(config.tasks.news_summary);
      setWhyEnabled(config.tasks.why_important);
      setQaEnabled(config.tasks.grounded_qa);
    }
    if (usageResult.error) {
      setUsage([]);
      setLoadError((current) => current ??
        `AI usage unavailable: ${usageResult.error.message}`);
    } else {
      setUsage((usageResult.data ?? []) as unknown as AiUsageRow[]);
    }
    setCacheCount(cacheResult.count ?? 0);
    setLoading(false);
  }, [isMainAdmin]);

  useEffect(() => {
    if (!authLoading) void load();
  }, [authLoading, load]);

  const save = async () => {
    if (isReadOnlyPreview || !isMainAdmin || saving) return;
    const budget = Number(dailyBudget);
    const userLimit = Number(perUserLimit);
    if (!Number.isInteger(budget) || budget < 0 || budget > 9500) {
      toast({
        title: "Invalid daily budget",
        description: "Use 0–9,500 Neurons. Cloudflare free allocation is 10,000/day.",
        variant: "destructive",
      });
      return;
    }
    if (!Number.isInteger(userLimit) || userLimit < 0 || userLimit > 100) {
      toast({
        title: "Invalid per-user limit",
        description: "Use 0–100 generated AI answers per Telegram user per UTC day.",
        variant: "destructive",
      });
      return;
    }
    if (!CLOUDFLARE_AI_MODELS.some((item) => item.id === model)) {
      toast({ title: "Model is not in the free-tier allowlist", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase.from("app_settings").upsert([
        { key: "ai_enabled", value: enabled },
        { key: "ai_provider", value: "cloudflare-workers-ai" },
        { key: "ai_model", value: model },
        { key: "ai_daily_unit_budget", value: budget },
        { key: "ai_per_user_daily_limit", value: userLimit },
        { key: "ai_news_summary_enabled", value: summaryEnabled },
        { key: "ai_why_important_enabled", value: whyEnabled },
        { key: "ai_grounded_qa_enabled", value: qaEnabled },
        { key: "ai_prompt_version", value: DEFAULT_AI_CONFIG.promptVersion },
      ], { onConflict: "key" });
      if (error) throw new Error(error.message);
      toast({
        title: "AI settings saved",
        description: enabled
          ? "Free Cloudflare AI is enabled within the configured daily budget."
          : "AI is disabled; reports and private chat use the no-AI fallback.",
      });
      await load();
    } catch (error) {
      toast({
        title: "Could not save AI settings",
        description: error instanceof Error ? error.message : "Unknown save error",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  if (authLoading || loading) {
    return <p className="text-sm text-purple-300">Loading AI settings…</p>;
  }
  if (!isMainAdmin) {
    return (
      <Card className="bg-[#1a1033] border-purple-900/50">
        <CardHeader><CardTitle>AI</CardTitle></CardHeader>
        <CardContent className="text-sm text-purple-300">
          Only the main admin can view AI usage and change provider settings.
        </CardContent>
      </Card>
    );
  }

  const disabled = isReadOnlyPreview || saving;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold mb-1">🤖 AI</h1>
        <p className="text-sm text-purple-400">
          Modular provider layer. Slice 9 uses only Cloudflare Workers AI free
          quota; BYOK/paid providers can be registered later without changing
          bot logic.
        </p>
      </div>

      {loadError && (
        <Card className="bg-red-950/50 border-red-900/60">
          <CardContent className="pt-6 text-sm text-red-200">{loadError}</CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-4">
        {[
          ["Neurons today (est.)", stats.units.toFixed(1)],
          ["Generated today", String(stats.generated)],
          ["Cache hits today", String(stats.cacheHits)],
          ["Cached outputs", String(cacheCount)],
        ].map(([label, value]) => (
          <Card key={label} className="bg-[#1a1033] border-purple-900/50">
            <CardHeader><CardTitle className="text-xs text-purple-400">{label}</CardTitle></CardHeader>
            <CardContent className="text-2xl font-bold">{value}</CardContent>
          </Card>
        ))}
      </div>

      <Card className="bg-[#1a1033] border-purple-900/50 max-w-2xl">
        <CardHeader><CardTitle className="text-sm">Provider & quota</CardTitle></CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label>Enable AI</Label>
              <p className="text-xs text-purple-400">
                Kill switch. When off or quota is exhausted, GMIB falls back
                to sourced headlines without AI.
              </p>
            </div>
            <Switch checked={enabled} onCheckedChange={setEnabled} disabled={disabled} />
          </div>

          <div className="space-y-2">
            <Label>Provider</Label>
            <Input value="Cloudflare Workers AI (free)" readOnly
              className="bg-[#241546] border-purple-800" />
            <p className="text-xs text-purple-400">
              Account ID and API token stay in Supabase secrets and are never
              shown here. Future BYOK keys will use a separate encrypted
              credential resolver, not app settings.
            </p>
          </div>

          <div className="space-y-2">
            <Label>Model</Label>
            <Select value={model} onValueChange={setModel} disabled={disabled}>
              <SelectTrigger className="bg-[#241546] border-purple-800">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-[#241546] border-purple-800">
                {CLOUDFLARE_AI_MODELS.map((item) => (
                  <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Daily budget (Neurons)</Label>
              <Input type="number" min={0} max={9500} value={dailyBudget}
                onChange={(event) => setDailyBudget(event.target.value)}
                disabled={disabled} className="bg-[#241546] border-purple-800" />
              <p className="text-xs text-purple-400">
                Default 8,000 of Cloudflare&apos;s 10,000 free Neurons/day.
              </p>
            </div>
            <div className="space-y-2">
              <Label>Per-user daily AI limit</Label>
              <Input type="number" min={0} max={100} value={perUserLimit}
                onChange={(event) => setPerUserLimit(event.target.value)}
                disabled={disabled} className="bg-[#241546] border-purple-800" />
              <p className="text-xs text-purple-400">
                Cache hits do not consume this limit.
              </p>
            </div>
          </div>

          {[
            ["Persian/English news summaries", summaryEnabled, setSummaryEnabled],
            ["“Why this matters” explanations", whyEnabled, setWhyEnabled],
            ["Grounded private-chat Q&A (/ask)", qaEnabled, setQaEnabled],
          ].map(([label, value, setter]) => (
            <div key={label as string} className="flex items-center justify-between gap-4">
              <Label>{label as string}</Label>
              <Switch checked={value as boolean}
                onCheckedChange={setter as (checked: boolean) => void}
                disabled={disabled} />
            </div>
          ))}

          <Button className="bg-purple-600 hover:bg-purple-700"
            onClick={save} disabled={disabled}>
            {saving ? "Saving..." : "Save AI settings"}
          </Button>
          {(isDemoMode || isReadOnlyPreview) && (
            <p className="text-xs text-amber-300">
              Preview/demo mode: production AI settings are not changed here.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="bg-[#1a1033] border-purple-900/50">
        <CardHeader><CardTitle className="text-sm">Recent AI usage</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {usage.length === 0 && (
            <p className="text-purple-400">No AI usage recorded yet.</p>
          )}
          {usage.slice(0, 20).map((row) => (
            <div key={row.id}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-purple-900/40 py-2">
              <span>{row.task} · {row.status}</span>
              <span className="text-purple-400">
                {Number(row.estimated_units || 0).toFixed(2)} Neurons
                {row.error_code ? ` · ${row.error_code}` : ""}
              </span>
              <span className="text-xs text-purple-500">
                {new Date(row.created_at).toLocaleString()}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
