"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { HeartPulse } from "lucide-react";

interface Health {
  id: string;
  source_id: string;
  checked_at: string;
  ok: boolean;
  latency_ms: number | null;
  error: string | null;
  news_sources: { name: string } | { name: string }[] | null;
}

export default function HealthPage() {
  const [rows, setRows] = useState<Health[]>([]);

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("source_health")
        .select("*, news_sources(name)")
        .order("checked_at", { ascending: false })
        .limit(100);
      setRows((data as Health[]) ?? []);
    })();
  }, []);

  const name = (h: Health) => {
    const s = Array.isArray(h.news_sources) ? h.news_sources[0] : h.news_sources;
    return s?.name ?? "unknown";
  };

  return (
    <div>
      <h1 className="text-2xl font-bold mb-1">Source Health</h1>
      <p className="text-sm text-purple-400 mb-6">Latest 100 connectivity checks.</p>
      <Card className="bg-[#1a1033] border-purple-900/50">
        <CardContent className="p-0">
          <div className="divide-y divide-purple-900/40">
            {rows.map((h) => (
              <div key={h.id} className="flex items-center gap-3 px-4 py-3">
                <HeartPulse className={`w-4 h-4 ${h.ok ? "text-green-400" : "text-red-400"}`} />
                <div className="flex-1 min-w-0">
                  <div className="text-sm">{name(h)}</div>
                  {h.error && <div className="text-xs text-red-300 truncate">{h.error}</div>}
                </div>
                <Badge variant="outline" className="border-purple-700 text-purple-300">
                  {h.checked_at.slice(0, 16).replace("T", " ")}
                </Badge>
              </div>
            ))}
            {rows.length === 0 && (
              <div className="py-8 text-center text-purple-400 text-sm">No health checks recorded yet.</div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
