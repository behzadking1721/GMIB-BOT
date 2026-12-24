"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  reportPreviewText, type PreviewMarket,
} from "@/lib/report-preview";

interface NewsItem {
  id: string;
  title: string;
  url: string;
  market: string;
  topic: string | null;
  importance: number;
  is_breaking: boolean;
  published_at: string | null;
  source_id: string | null;
  news_sources: { name: string } | { name: string }[] | null;
}

export default function MarketsPage() {
  const [items, setItems] = useState<NewsItem[]>([]);
  const [filter, setFilter] = useState<string>("all");
  const [previewMarket, setPreviewMarket] = useState<PreviewMarket>("crypto");
  const [previewLang, setPreviewLang] = useState<"fa" | "en">("fa");

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("news_items")
      .select("*, news_sources(name)")
      .order("published_at", { ascending: false })
      .limit(100);
    setItems((data as NewsItem[]) ?? []);
  }, []);

  useEffect(() => { load(); }, [load]);

  const shown = filter === "all" ? items : items.filter((i) => i.market === filter);
  const srcName = (i: NewsItem) => {
    const s = Array.isArray(i.news_sources) ? i.news_sources[0] : i.news_sources;
    return s?.name ?? "—";
  };

  return (
    <div>
      <h1 className="text-2xl font-bold mb-1">Market Settings & News</h1>
      <p className="text-sm text-purple-400 mb-6">
        Collected news by market. Per-chat market toggles are on the Groups & Channels page.
      </p>
      <Card className="mb-6 overflow-hidden border-amber-500/30 bg-[#17102b]">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="text-base text-amber-100">
              Telegram report preview
            </CardTitle>
            <Badge className="border border-amber-500/40 bg-amber-500/15 text-amber-200">
              PREVIEW · fixture data, not live prices
            </Badge>
          </div>
          <p className="text-xs leading-5 text-purple-300">
            Design sample for crypto, forex, gold, and oil. Numbers and headlines are fixtures so the layout can be judged before activation.
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            {([
              ["crypto", "🟧 Crypto"], ["forex", "🟦 Forex"],
              ["gold", "🟨 Gold"], ["oil", "🟫 Oil"],
            ] as Array<[PreviewMarket, string]>).map(([market, label]) => (
              <button
                key={market}
                type="button"
                onClick={() => setPreviewMarket(market)}
                className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                  previewMarket === market
                    ? "border-amber-400 bg-amber-400/20 text-amber-100"
                    : "border-purple-800 text-purple-300 hover:bg-purple-900/40"
                }`}
              >
                {label}
              </button>
            ))}
            <span className="mx-1 hidden h-6 w-px bg-purple-800 sm:block" />
            {(["fa", "en"] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setPreviewLang(lang)}
                className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                  previewLang === lang
                    ? "border-purple-400 bg-purple-600 text-white"
                    : "border-purple-800 text-purple-300 hover:bg-purple-900/40"
                }`}
              >
                {lang === "fa" ? "فارسی" : "English"}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          <div className="mx-auto max-w-xl rounded-3xl border border-purple-800/70 bg-[#0e1621] p-4 shadow-xl">
            <div
              dir={previewLang === "fa" ? "rtl" : "ltr"}
              lang={previewLang}
              className="whitespace-pre-wrap break-words font-sans text-[13px] leading-7 text-slate-100 [&_a]:text-sky-300 [&_a]:underline [&_blockquote]:my-2 [&_blockquote]:rounded-xl [&_blockquote]:border-s-4 [&_blockquote]:border-amber-400/70 [&_blockquote]:bg-white/[0.04] [&_blockquote]:px-3 [&_blockquote]:py-2 [&_code]:rounded [&_code]:bg-white/10 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_i]:text-slate-400"
              // Fixture-only preview. reportPreviewText escapes all dynamic
              // fixture text before adding Telegram's structural tags.
              dangerouslySetInnerHTML={{
                __html: reportPreviewText(previewMarket, previewLang),
              }}
            />
            <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs text-sky-300">
              <span className="rounded-lg bg-white/5 px-2 py-2">🔎 {previewLang === "fa" ? "منبع" : "Source"}</span>
              <span className="rounded-lg bg-white/5 px-2 py-2">⚙️ {previewLang === "fa" ? "تنظیمات" : "Settings"}</span>
              <span className="rounded-lg bg-white/5 px-2 py-2">↗️ {previewLang === "fa" ? "اشتراک‌گذاری" : "Share"}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2 mb-4">
        {["all", "crypto", "forex", "stocks", "iranian", "economy", "commodities"].map((m) => (
          <button
            key={m}
            onClick={() => setFilter(m)}
            className={`px-3 py-1 rounded-full text-xs border transition-colors ${
              filter === m
                ? "bg-purple-600 border-purple-500 text-white"
                : "bg-transparent border-purple-800 text-purple-300 hover:bg-purple-900/40"
            }`}
          >
            {m}
          </button>
        ))}
      </div>
      <Card className="bg-[#1a1033] border-purple-900/50">
        <CardContent className="p-0">
          <div className="divide-y divide-purple-900/40">
            {shown.map((i) => (
              <div key={i.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <Badge variant="outline" className="border-purple-700 text-purple-300">{i.market}</Badge>
                  {i.topic && i.topic !== "general" && (
                    <Badge variant="outline" className="border-purple-700 text-purple-400">{i.topic}</Badge>
                  )}
                  {i.is_breaking && <Badge className="bg-red-500/20 text-red-300 border border-red-600/40">breaking</Badge>}
                  <span className="text-xs text-purple-400">{srcName(i)}</span>
                  <span className="text-xs text-purple-500">
                    {i.published_at?.slice(0, 16).replace("T", " ")}
                  </span>
                </div>
                <a
                  href={i.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm text-purple-100 hover:text-white hover:underline"
                >
                  {i.title}
                </a>
              </div>
            ))}
            {shown.length === 0 && (
              <div className="py-8 text-center text-purple-400 text-sm">
                No news collected yet. Use “Collect now” on the News Sources page.
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
