"use client";

import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useEffect } from "react";
import { BarChart3 } from "lucide-react";

export default function Home() {
  const { session, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading) router.replace(session ? "/dashboard" : "/login");
  }, [loading, session, router]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#0f0a1f] text-purple-300">
      <div className="flex items-center gap-3">
        <BarChart3 className="w-8 h-8 text-purple-500" />
        <span className="text-2xl font-bold">GMIB</span>
      </div>
    </div>
  );
}
