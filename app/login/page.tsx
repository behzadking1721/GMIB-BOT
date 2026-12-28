"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth, isDemoMode } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BarChart3 } from "lucide-react";

export default function LoginPage() {
  const { session, loading, signIn, signUp, signOut } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState(isDemoMode ? "demo@gmib.local" : "");
  const [password, setPassword] = useState(isDemoMode ? "demo123" : "");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const doSignIn = async () => {
    setBusy(true); setError(null); setNotice(null);
    const { error } = await signIn(email.trim(), password);
    setBusy(false);
    if (error) setError(error);
    else router.push("/dashboard/chats");
  };

  const doSignUp = async () => {
    setBusy(true); setError(null); setNotice(null);
    const { error, needsEmailConfirmation } = await signUp(email.trim(), password);
    setBusy(false);
    if (error) setError(error);
    else if (needsEmailConfirmation) {
      setNotice("حساب ساخته شد. ایمیل تأیید را باز کن، بعد با همان ایمیل و رمز وارد شو.");
    } else router.push("/dashboard/chats");
  };

  const doSwitchAccount = async () => {
    setBusy(true); setError(null); setNotice(null);
    const { error } = await signOut();
    setBusy(false);
    if (error) setError(error);
    else {
      setEmail("");
      setPassword("");
      setNotice("از حساب قبلی خارج شدی. حالا با ایمیل دوم وارد شو یا حساب تازه بساز.");
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#1a1033] via-[#2d1b4e] to-[#0f0a1f] p-4">
      <Card className="w-full max-w-md bg-white/5 backdrop-blur border-purple-800/40 text-white">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 w-12 h-12 rounded-xl bg-purple-600 flex items-center justify-center">
            <BarChart3 className="w-6 h-6 text-white" />
          </div>
          <CardTitle className="text-2xl font-bold">GMIB</CardTitle>
          <CardDescription className="text-purple-200">
            Global Market Intelligence Bot — Admin Dashboard
            <span className="mt-1 block text-purple-300" dir="rtl" lang="fa">
              ربات هوشمند بازارهای جهانی — پنل مدیریت
            </span>
            <span className="mt-3 flex items-center justify-center gap-1.5" aria-hidden="true">
              {["#fb923c", "#38bdf8", "#4ade80", "#2dd4bf", "#c084fc", "#facc15"].map((hex) => (
                <span key={hex} className="h-2 w-2 rounded-[3px]" style={{ backgroundColor: hex }} />
              ))}
            </span>
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="py-6 text-center text-sm text-purple-200" role="status">
              در حال بررسی حساب فعلی…
            </p>
          ) : session ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-purple-700/50 bg-purple-950/50 p-4 text-center">
                <div className="text-xs text-purple-300" dir="rtl" lang="fa">الان با این حساب وارد هستی</div>
                <div className="mt-1 break-all font-semibold text-white" dir="ltr">
                  {session.user?.email}
                </div>
              </div>
              <Button
                onClick={() => router.push("/dashboard/chats")}
                disabled={busy}
                className="w-full min-h-11 bg-purple-600 hover:bg-purple-500 text-white font-semibold"
              >
                رفتن به داشبورد
              </Button>
              <Button
                variant="outline"
                onClick={doSwitchAccount}
                disabled={busy}
                className="w-full min-h-11 border-purple-700 text-purple-100 hover:bg-purple-800/40"
              >
                {busy ? "در حال خروج…" : "خروج و ورود با حساب دیگر"}
              </Button>
            </div>
          ) : (
          <Tabs defaultValue="signin">
            <TabsList className={`grid ${isDemoMode ? "grid-cols-1" : "grid-cols-2"} w-full bg-purple-900/40`}>
              <TabsTrigger value="signin">ورود · Sign in</TabsTrigger>
              {!isDemoMode && <TabsTrigger value="signup">ساخت حساب · Sign up</TabsTrigger>}
            </TabsList>
            {isDemoMode && (
              <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-950/40 p-3 text-center text-xs text-amber-100">
                <div className="font-semibold">Isolated demo account</div>
                <div className="mt-1">demo@gmib.local / demo123</div>
                <div className="mt-1 text-amber-200/70">No real account is created. Sign-up is disabled.</div>
              </div>
            )}
            <TabsContent value="signin" className="space-y-4 mt-4">
              <div className="space-y-2">
                <Label htmlFor="email">ایمیل · Email</Label>
                <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="bg-white/10 border-purple-700/50" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">رمز عبور · Password</Label>
                <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && doSignIn()} className="bg-white/10 border-purple-700/50" />
              </div>
              <Button onClick={doSignIn} disabled={busy} className="w-full min-h-11 bg-purple-600 hover:bg-purple-500 text-white font-semibold">
                {busy ? "در حال ورود…" : "ورود به داشبورد"}
              </Button>
            </TabsContent>
            {!isDemoMode && <TabsContent value="signup" className="space-y-4 mt-4">
              <div className="space-y-2">
                <Label htmlFor="semail">ایمیل دوم · Email</Label>
                <Input id="semail" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="bg-white/10 border-purple-700/50" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="spassword">رمز عبور تازه (حداقل ۶ نویسه)</Label>
                <Input id="spassword" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && doSignUp()} className="bg-white/10 border-purple-700/50" />
              </div>
              <Button onClick={doSignUp} disabled={busy} className="w-full min-h-11 bg-purple-600 hover:bg-purple-500 text-white font-semibold">
                {busy ? "در حال ساخت حساب…" : "ساخت حساب تازه"}
              </Button>
              <p className="text-xs text-purple-300 text-center">
                حساب تازه نقش مدیر گروه می‌گیرد؛ مدیر اصلی همان حساب اول است.
              </p>
            </TabsContent>}
          </Tabs>
          )}
          {notice && <p role="status" className="mt-4 rounded-lg border border-emerald-500/40 bg-emerald-950/50 px-3 py-2 text-sm text-emerald-200 text-center" dir="rtl" lang="fa">{notice}</p>}
          {error && <p role="alert" className="mt-4 rounded-lg border border-red-500/40 bg-red-950/50 px-3 py-2 text-sm text-red-200 text-center">{error}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
