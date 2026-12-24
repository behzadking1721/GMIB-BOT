"use client";

import { useEffect, useState } from "react";
import { supabase, isReadOnlyPreview } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";

export default function DonationsPage() {
  const { toast } = useToast();
  const [fa, setFa] = useState("");
  const [en, setEn] = useState("");
  const [starsEnabled, setStarsEnabled] = useState(false);

  useEffect(() => {
    (async () => {
      const { data } = await supabase.from("app_settings").select("key, value");
      for (const row of data ?? []) {
        if (row.key === "donation_text_fa") setFa(String(row.value));
        if (row.key === "donation_text_en") setEn(String(row.value));
        if (row.key === "donation_stars_enabled") setStarsEnabled(Boolean(row.value));
      }
    })();
  }, []);

  const save = async () => {
    if (isReadOnlyPreview) return;
    const rows = [
      { key: "donation_text_fa", value: fa },
      { key: "donation_text_en", value: en },
      { key: "donation_stars_enabled", value: starsEnabled },
    ];
    for (const r of rows) {
      await supabase.from("app_settings").upsert(r, { onConflict: "key" });
    }
    toast({ title: "Donation settings saved" });
  };

  return (
    <div>
      <h1 className="text-2xl font-bold mb-1">Donations</h1>
      <p className="text-sm text-purple-400 mb-6">
        Voluntary only. Donations never unlock features and are never inserted into news or reports.
      </p>
      <div className="grid md:grid-cols-2 gap-4">
        <Card className="bg-[#1a1033] border-purple-900/50">
          <CardHeader><CardTitle className="text-sm">Persian message</CardTitle></CardHeader>
          <CardContent>
            <Textarea value={fa} disabled={isReadOnlyPreview} onChange={(e) => setFa(e.target.value)} dir="rtl" rows={4} className="bg-[#241546] border-purple-800" />
          </CardContent>
        </Card>
        <Card className="bg-[#1a1033] border-purple-900/50">
          <CardHeader><CardTitle className="text-sm">English message</CardTitle></CardHeader>
          <CardContent>
            <Textarea value={en} disabled={isReadOnlyPreview} onChange={(e) => setEn(e.target.value)} rows={4} className="bg-[#241546] border-purple-800" />
          </CardContent>
        </Card>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <input
          type="checkbox"
          checked={starsEnabled}
          disabled={isReadOnlyPreview}
          onChange={(e) => setStarsEnabled(e.target.checked)}
          className="w-4 h-4 accent-purple-600"
          id="stars"
        />
        <Label htmlFor="stars">Enable Telegram Stars support link</Label>
      </div>
      <Button className="mt-6 bg-purple-600 hover:bg-purple-700" onClick={save} disabled={isReadOnlyPreview}>Save</Button>
    </div>
  );
}
