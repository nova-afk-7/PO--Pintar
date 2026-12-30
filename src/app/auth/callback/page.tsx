"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getBrowserSupabase } from "@/lib/supabase";

export default function AuthCallbackPage() {
  const router=useRouter();
  const [error,setError]=useState("");
  useEffect(()=>{
    let active=true;
    async function complete(){
      const supabase=getBrowserSupabase();
      if (!supabase) { setError("Konfigurasi Supabase belum tersedia."); return; }
      const params = new URLSearchParams(window.location.search);
      const oauthError = params.get("error_description") ?? params.get("error");
      if (oauthError) { setError(oauthError); return; }

      const { data, error: sessionError } = await supabase.auth.getSession();
      if (!active) return;
      if (sessionError) { setError(sessionError.message); return; }
      if (data.session) { router.replace("/"); return; }

      const tokenHash = params.get("token_hash");
      if (tokenHash) {
        const type = params.get("type");
        if (type !== "email" && type !== "magiclink" && type !== "signup") {
          setError("Jenis tautan masuk tidak dikenali. Silakan minta tautan baru.");
          return;
        }
        const { error: verifyError } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type,
        });
        if (!active) return;
        if (verifyError) setError(verifyError.message);
        else router.replace("/");
        return;
      }

      const code = params.get("code");
      if (!code) {
        setError("Sesi login tidak ditemukan. Silakan kembali ke halaman masuk dan coba lagi.");
        return;
      }

      const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
      if (!active) return;
      if (exchangeError) setError(exchangeError.message);
      else router.replace("/");
    }
    void complete();
    return ()=>{active=false};
  },[router]);
  return (
    <main className="grid min-h-screen place-items-center bg-[#f4f6f8] px-5">
      {error ? <div className="rounded-xl border bg-white p-5 text-sm text-red-700">{error}</div> :
      <div className="text-center"><div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-slate-200 border-t-slate-900"/><p className="mt-3 text-sm text-slate-500">Memproses tautan masuk...</p></div>}
    </main>
  );
}
