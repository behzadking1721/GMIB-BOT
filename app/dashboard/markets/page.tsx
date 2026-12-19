"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";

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
