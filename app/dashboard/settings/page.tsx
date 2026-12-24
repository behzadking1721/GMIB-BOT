"use client";

import { useEffect, useState } from "react";
import { supabase, useAuth, isDemoMode, isReadOnlyPreview } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";

export default function SettingsPage() {
  const { toast } = useToast();
  const { role } = useAuth();
  const [defaultLang, setDefaultLang] = useState("fa");
  const [webhookUrl, setWebhookUrl] = useState("");

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase.from("app_settings").select("key, value").eq("key", "default_language").maybeSingle();
      if (error) {
        toast({ title: "Could not load settings", description: error.message, variant: "destructive" });
        return;
      }
      if (data?.value) setDefaultLang(String(data.value));
      setWebhookUrl(isReadOnlyPreview ? "Disabled in read-only Preview" : isDemoMode ? "Disabled in isolated demo mode" : `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/telegram-webhook`);
    })();
  }, []);

  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (isReadOnlyPreview) return;
    setSaving(true);
    try {
      const { error } = await supabase.from("app_settings").upsert(
        { key: "default_language", value: defaultLang },
        { onConflict: "key" }
      );
      if (error) throw new Error(error.message);
      toast({ title: "Saved", description: "Default language was saved successfully." });
    } catch (error) {
      toast({ title: "Save failed", description: error instanceof Error ? error.message : "Unknown settings error", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <h1 className="text-2xl font-bold mb-1">General Configuration</h1>
      <p className="text-sm text-purple-400 mb-6">Platform-wide defaults. Only the main admin can change these.</p>

      <Card className="bg-[#1a1033] border-purple-900/50 max-w-xl">
        <CardHeader><CardTitle className="text-sm">Defaults</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Default language</Label>
            <Select value={defaultLang} onValueChange={setDefaultLang} disabled={isReadOnlyPreview || role !== "main_admin"}>
              <SelectTrigger className="bg-[#241546] border-purple-800 w-48"><SelectValue /></SelectTrigger>
              <SelectContent className="bg-[#241546] border-purple-800">
                <SelectItem value="fa">فارسی (Persian, default)</SelectItem>
                <SelectItem value="en">English</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Telegram webhook URL (set in BotFather)</Label>
            <Input readOnly value={webhookUrl} className="bg-[#241546] border-purple-800 text-xs" />
          </div>
          {role === "main_admin" && (
            <Button className="bg-purple-600 hover:bg-purple-700" onClick={save} disabled={isReadOnlyPreview || saving}>{saving ? "Saving..." : "Save"}</Button>
          )}
        </CardContent>
      </Card>

      <Card className="bg-[#1a1033] border-purple-900/50 max-w-xl mt-4">
        <CardHeader><CardTitle className="text-sm">Telegram bot token</CardTitle></CardHeader>
        <CardContent className="text-sm text-purple-200 space-y-2">
          <p>
            The bot token is stored as a secret on the server (TELEGRAM_BOT_TOKEN) and is never exposed
            to the dashboard or this browser.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
