"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

interface Log {
  id: string;
  level: string;
  scope: string;
  message: string;
  created_at: string;
}

const LEVEL_STYLE: Record<string, string> = {
  info: "bg-blue-500/20 text-blue-300 border-blue-600/40",
  warn: "bg-yellow-500/20 text-yellow-300 border-yellow-600/40",
  error: "bg-red-500/20 text-red-300 border-red-600/40",
};

export default function LogsPage() {
  const [logs, setLogs] = useState<Log[]>([]);

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("system_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200);
      setLogs((data as Log[]) ?? []);
    })();
  }, []);

  return (
    <div>
      <h1 className="text-2xl font-bold mb-1">System Logs</h1>
      <p className="text-sm text-purple-400 mb-6">Most recent 200 entries.</p>
      <Card className="bg-[#1a1033] border-purple-900/50">
        <CardContent className="p-0">
          <div className="divide-y divide-purple-900/40 font-mono text-xs">
            {logs.map((l) => (
              <div key={l.id} className="flex items-start gap-3 px-4 py-2">
                <Badge className={`border ${LEVEL_STYLE[l.level] ?? ""}`}>{l.level}</Badge>
                <span className="text-purple-400 shrink-0">{l.created_at.slice(0, 19).replace("T", " ")}</span>
                <span className="text-purple-300 shrink-0">[{l.scope}]</span>
                <span className="min-w-0 break-all">{l.message}</span>
              </div>
            ))}
            {logs.length === 0 && (
              <div className="py-8 text-center text-purple-400 text-sm font-sans">No logs yet.</div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
