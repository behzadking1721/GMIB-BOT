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
  const { signIn, signUp } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState(isDemoMode ? "demo@gmib.local" : "");
  const [password, setPassword] = useState(isDemoMode ? "demo123" : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const doSignIn = async () => {
    setBusy(true); setError(null);
    const { error } = await signIn(email, password);
    setBusy(false);
    if (error) setError(error);
    else router.push("/dashboard");
  };

  const doSignUp = async () => {
    setBusy(true); setError(null);
    const { error } = await signUp(email, password);
    setBusy(false);
    if (error) setError(error);
    else router.push("/dashboard");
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
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="signin">
            <TabsList className="grid grid-cols-2 w-full bg-purple-900/40">
              <TabsTrigger value="signin">Sign in</TabsTrigger>
              <TabsTrigger value="signup">Sign up</TabsTrigger>
            </TabsList>
            <TabsContent value="signin" className="space-y-4 mt-4">
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="bg-white/10 border-purple-700/50" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && doSignIn()} className="bg-white/10 border-purple-700/50" />
              </div>
              <Button onClick={doSignIn} disabled={busy} className="w-full bg-purple-600 hover:bg-purple-700">
                {busy ? "Signing in..." : "Sign in"}
              </Button>
            </TabsContent>
            {!isDemoMode && <TabsContent value="signup" className="space-y-4 mt-4">
              <div className="space-y-2">
                <Label htmlFor="semail">Email</Label>
                <Input id="semail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="bg-white/10 border-purple-700/50" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="spassword">Password (min 6 chars)</Label>
                <Input id="spassword" type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && doSignUp()} className="bg-white/10 border-purple-700/50" />
              </div>
              <Button onClick={doSignUp} disabled={busy} className="w-full bg-purple-600 hover:bg-purple-700">
                {busy ? "Creating account..." : "Create account"}
              </Button>
              <p className="text-xs text-purple-300 text-center">
                The first account created becomes the main administrator.
              </p>
            </TabsContent>
          </Tabs>
          {error && <p className="mt-4 text-sm text-red-300 text-center">{error}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
