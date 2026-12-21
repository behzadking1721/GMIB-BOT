"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase, useAuth, isDemoMode, isReadOnlyPreview } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Send } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

interface Chat {
  id: string;
  chat_id: number;
  title: string;
  type: string;
  language: string;
  timezone: string;
  enabled_markets: string[];
  breaking_news_enabled: boolean;
  donation_banner_enabled: boolean;
  is_active: boolean;
}

const MARKETS = ["crypto", "forex", "stocks", "iranian", "economy", "commodities"];

export default function ChatsPage() {
  const { role, session } = useAuth();
  const { toast } = useToast();
  const [chats, setChats] = useState<Chat[]>([]);
  const [loading, setLoading] = useState(true);
  const [previewingChatId, setPreviewingChatId] = useState<string | null>(null);
  const [previewResult, setPreviewResult] = useState<{ chatId: string; title: string; generatedAt: string; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase.from("chats").select("*").order("created_at", { ascending: false });
    setChats((data as Chat[]) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const updateChat = async (id: string, patch: Partial<Chat>) => {
    if (isReadOnlyPreview) return;
    try {
      const { error } = await supabase.from("chats").update(patch).eq("id", id);
      if (error) throw new Error(error.message);
      await load();
      toast({ title: "Chat settings saved" });
    } catch (error) {
      toast({
        title: "Update failed",
        description: error instanceof Error ? error.message : "Unknown chat settings error",
        variant: "destructive",
      });
      await load();
    }
  };

  const sendTestReport = async (chat: Chat) => {
    if (isReadOnlyPreview) return;
    if (isDemoMode) {
      setPreviewingChatId(chat.id);
      setPreviewResult(null);
      const generatedAt = new Date().toISOString();
      const preview = "Sample report preview. This was not sent to Telegram.";

      try {
        const reportResult = await supabase.from("reports").insert({
          chat_id: chat.id,
          report_type: "demo-preview",
          language: chat.language,
          content: {
            demo: true,
            generated_at: generatedAt,
            text: preview,
          },
          data_quality: "delayed",
          telegram_message_id: null,
        });
        if (reportResult.error) throw new Error(reportResult.error.message);

        const logResult = await supabase.from("system_logs").insert({
          level: "info",
          scope: "demo",
          message: `Simulated report preview for ${chat.title}; no Telegram request was made.`,
        });
        if (logResult.error) throw new Error(logResult.error.message);

        setPreviewResult({ chatId: chat.id, title: chat.title, generatedAt, text: preview });
        toast({ title: "Report preview created", description: "Saved only in this browser. Nothing was sent to Telegram." });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown demo preview error";
        toast({ title: "Preview failed", description: message, variant: "destructive" });
      } finally {
        setPreviewingChatId(null);
      }
      return;
    }

    if (role !== "main_admin" || !session?.access_token) return;
    await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/worker-tick`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ chat_db_id: chat.id, manual: true }),
    });
  };

  return (
    <div>
      <h1 className="text-2xl font-bold mb-1">Groups & Channels</h1>
      <p className="text-sm text-purple-400 mb-6">
        Each chat has fully independent settings. Group admins see only their own chats.
      </p>
      {loading && <p className="text-purple-400 text-sm">Loading...</p>}
      {!loading && chats.length === 0 && (
        <Card className="bg-[#1a1033] border-purple-900/50">
          <CardContent className="py-8 text-center text-purple-300">
            No chats yet. Add the bot to a Telegram group or channel — it registers automatically.
          </CardContent>
        </Card>
      )}
      <div className="space-y-4">
        {chats.map((c) => (
          <Card key={c.id} className="bg-[#1a1033] border-purple-900/50">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between text-base">
                <span>{c.title}</span>
                <span className="text-xs font-normal text-purple-400">
                  {c.type} · {c.chat_id}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-6">
                <div>
                  <div className="text-xs text-purple-400 mb-1">Language</div>
                  <Select value={c.language} onValueChange={(v) => updateChat(c.id, { language: v })} disabled={isReadOnlyPreview}>
                    <SelectTrigger className="w-32 bg-[#241546] border-purple-800"><SelectValue /></SelectTrigger>
                    <SelectContent className="bg-[#241546] border-purple-800">
                      <SelectItem value="fa">فارسی</SelectItem>
                      <SelectItem value="en">English</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="text-xs text-purple-400">
                  <div className="mb-1">Timezone</div>
                  <div className="text-purple-100">{c.timezone}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={c.breaking_news_enabled}
                    disabled={isReadOnlyPreview}
                    onCheckedChange={(v) => updateChat(c.id, { breaking_news_enabled: v })}
                  />
                  <span className="text-sm">Breaking news</span>
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={c.donation_banner_enabled}
                    disabled={isReadOnlyPreview}
                    onCheckedChange={(v) => updateChat(c.id, { donation_banner_enabled: v })}
                  />
                  <span className="text-sm">Donation banner</span>
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={c.is_active}
                    disabled={isReadOnlyPreview}
                    onCheckedChange={(v) => updateChat(c.id, { is_active: v })}
                  />
                  <span className="text-sm">Active</span>
                </div>
              </div>

              <div>
                <div className="text-xs text-purple-400 mb-2">Enabled markets</div>
                <div className="flex flex-wrap gap-2">
                  {MARKETS.map((m) => {
                    const on = (c.enabled_markets ?? []).includes(m);
                    return (
                      <button
                        key={m}
                        disabled={isReadOnlyPreview}
                        onClick={() => {
                          const next = on
                            ? (c.enabled_markets ?? []).filter((x) => x !== m)
                            : [...(c.enabled_markets ?? []), m];
                          updateChat(c.id, { enabled_markets: next });
                        }}
                        className={`px-3 py-1 rounded-full text-xs border transition-colors ${
                          on
                            ? "bg-purple-600 border-purple-500 text-white"
                            : "bg-transparent border-purple-800 text-purple-300 hover:bg-purple-900/40"
                        }`}
                      >
                        {m}
                      </button>
                    );
                  })}
                </div>
              </div>

              <Button
                size="sm"
                variant="outline"
                className="border-purple-700 text-purple-200"
                onClick={() => sendTestReport(c)}
                disabled={isReadOnlyPreview || previewingChatId === c.id}
              >
                <Send className="w-4 h-4 mr-2" />
                {previewingChatId === c.id ? "Creating preview..." : isDemoMode ? "Preview report (no send)" : "Send report now"}
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      {isDemoMode && previewResult && (
        <Card className="mt-6 bg-[#1a1033] border-emerald-700/60">
          <CardHeader>
            <CardTitle className="text-emerald-300 text-base">Demo preview created successfully</CardTitle>
            <p className="text-xs text-purple-300">
              {previewResult.title} · {new Date(previewResult.generatedAt).toLocaleString()}
            </p>
          </CardHeader>
          <CardContent>
            <div className="rounded-md border border-purple-800 bg-[#120b24] p-4 text-sm text-purple-100">
              {previewResult.text}
            </div>
            <p className="mt-3 text-xs text-emerald-300">
              Stored in this browser only. No Telegram message was sent and Production was not contacted.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
