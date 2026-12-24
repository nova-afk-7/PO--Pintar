"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { getBrowserSupabase } from "@/lib/supabase";

export default function AuthGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [allowed,setAllowed]=useState(false);

  useEffect(()=>{
    let active=true;
    async function check() {
      if (pathname.startsWith("/login") || pathname.startsWith("/auth") || pathname.startsWith("/pesan")) {
        if (active) setAllowed(true);
        return;
      }

      const demo=window.localStorage.getItem("po-pintar-demo");
      const supabase=getBrowserSupabase();
      if (demo === "true") {
        if (active) setAllowed(true);
        return;
      }
      if (supabase) {
        const { data }=await supabase.auth.getSession();
        if (data.session) {
          if (active) setAllowed(true);
          return;
        }
      }
      router.replace("/login");
    }
    void check();
    return ()=>{ active=false; };
  },[pathname,router]);

  if (!allowed) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#f4f6f8]">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-slate-200 border-t-slate-900"/>
      </main>
    );
  }
  return <>{children}</>;
}
