"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { createClient, SupabaseClient, Session, User } from "@supabase/supabase-js";
import { createDemoSupabaseClient } from "@/lib/demo-supabase";

export const isDemoMode = process.env.NEXT_PUBLIC_GMIB_DEMO_MODE === "true";
export const isReadOnlyPreview = process.env.NEXT_PUBLIC_GMIB_READ_ONLY_PREVIEW === "true";

let supabaseClient: SupabaseClient | null = null;

function getSupabaseClient(): SupabaseClient {
  if (supabaseClient) return supabaseClient;

  if (isDemoMode) {
    supabaseClient = createDemoSupabaseClient();
    return supabaseClient;
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.');
  }
  supabaseClient = createClient(supabaseUrl, supabaseAnonKey);
  return supabaseClient;
}

// Demo builds use a browser-local mock client. Preview builds can enforce read-only
// access centrally so an overlooked dashboard handler cannot write through Supabase.
export const supabase: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, property) {
    const client = getSupabaseClient();
    const value = Reflect.get(client, property, client);

    if (isReadOnlyPreview && property === "from" && typeof value === "function") {
      return (...args: unknown[]) => {
        const query = (value as (...args: unknown[]) => any).apply(client, args);
        return new Proxy(query, {
          get(builder, method) {
            if (["insert", "upsert", "update", "delete"].includes(String(method))) {
              return () => {
                throw new Error("This GMIB Preview is read-only. Supabase changes are disabled.");
              };
            }
            const member = Reflect.get(builder, method, builder);
            return typeof member === "function" ? member.bind(builder) : member;
          },
        });
      };
    }

    if (isReadOnlyPreview && property === "rpc" && typeof value === "function") {
      return async () => ({
        data: null,
        error: { message: "This GMIB Preview is read-only. Supabase RPC calls are disabled." },
      });
    }

    return typeof value === "function" ? value.bind(client) : value;
  },
});

interface AuthCtx {
  session: Session | null;
  user: User | null;
  role: string | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (email: string, password: string) => Promise<{ error: string | null; needsEmailConfirmation: boolean }>;
  signOut: () => Promise<{ error: string | null }>;
}

const Ctx = createContext<AuthCtx>({
  session: null, user: null, role: null, loading: true,
  signIn: async () => ({ error: "Authentication provider is not ready." }),
  signUp: async () => ({ error: "Authentication provider is not ready.", needsEmailConfirmation: false }),
  signOut: async () => ({ error: null }),
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      setLoading(false);
    });
    supabase.auth.getSession()
      .then(({ data, error }) => {
        if (!mounted) return;
        if (error) console.error("Unable to restore session:", error.message);
        setSession(data.session ?? null);
      })
      .catch((error: unknown) => { if (mounted) console.error("Unable to restore session:", error); })
      .finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; sub.subscription.unsubscribe(); };
  }, []);

  const sessionUserId = session?.user?.id ?? null;
  useEffect(() => {
    let mounted = true;
    if (!sessionUserId) {
      setRole(null);
      return () => { mounted = false; };
    }
    // Reuse the last verified role for this same account so tab changes do
    // not wait for another profiles query; it is refreshed below anyway.
    try {
      const cached = window.sessionStorage.getItem(`gmib-role:${sessionUserId}`);
      if (cached === "main_admin" || cached === "group_admin") setRole(cached);
      else setRole(null);
    } catch { setRole(null); }

    if (isDemoMode) {
      setRole("main_admin");
      return () => { mounted = false; };
    }

    void (async () => {
      try {
        const { data, error } = await supabase.from("profiles").select("role").eq("id", sessionUserId).maybeSingle();
        if (!mounted) return;
        if (error) console.error("Unable to load account role:", error.message);
        const nextRole = data?.role ?? "group_admin";
        setRole(nextRole);
        try { window.sessionStorage.setItem(`gmib-role:${sessionUserId}`, nextRole); } catch { /* optional */ }
      } catch (error) {
        if (mounted) { console.error("Unable to load account role:", error); setRole("group_admin"); }
      }
    })();
    return () => { mounted = false; };
  }, [sessionUserId]);

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error ? error.message : null };
  };

  const signUp = async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signUp({ email, password });
    return {
      error: error ? error.message : null,
      needsEmailConfirmation: !error && !data.session,
    };
  };

  const signOut = async () => {
    const { error } = await supabase.auth.signOut();
    return { error: error ? error.message : null };
  };

  return (
    <Ctx.Provider value={{ session, user: session?.user ?? null, role, loading, signIn, signUp, signOut }}>
      {children}
    </Ctx.Provider>
  );
}

export const useAuth = () => useContext(Ctx);
