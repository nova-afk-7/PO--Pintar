"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getBrowserSupabase, isSupabaseConfigured } from "@/lib/supabase";

export default function LoginPage() {
  const router=useRouter();
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");

  useEffect(()=>{
    let active=true;
    async function existingSession(){
      if (window.localStorage.getItem("po-pintar-demo")==="true") {
        router.replace("/");
        return;
      }
      const supabase=getBrowserSupabase();
      if (supabase) {
        const {data}=await supabase.auth.getSession();
        if (active && data.session) router.replace("/");
      }
    }
    void existingSession();
    return ()=>{active=false};
  },[router]);

  async function loginWithGoogle(){
    const supabase=getBrowserSupabase();
    if (!supabase) {
      setError("Koneksi Google belum dikonfigurasi. Isi variabel Supabase pada .env.local.");
      return;
    }
    setLoading(true); setError("");
    const {error:authError}=await supabase.auth.signInWithOAuth({
      provider:"google",
      options:{ redirectTo:`${window.location.origin}/auth/callback` },
    });
    if (authError) { setError(authError.message); setLoading(false); }
  }

  function loginDemo(){
    window.localStorage.setItem("po-pintar-demo","true");
    router.replace("/");
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#f4f6f8] px-5">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-xl shadow-slate-200/50">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-[#f4b83f] text-xl font-black text-[#101c2c]">P</div>
        <div className="mt-5 text-center">
          <h1 className="text-2xl font-bold text-slate-900">Masuk ke PO-Pintar</h1>
          <p className="mt-2 text-sm text-slate-500">Kelola pesanan pre-order dengan aman menggunakan akun Google.</p>
        </div>
        <button type="button" onClick={loginWithGoogle} disabled={loading} className="mt-7 flex h-12 w-full items-center justify-center gap-3 rounded-lg border border-slate-300 bg-white text-sm font-bold text-slate-800 shadow-sm hover:bg-slate-50 disabled:opacity-60">
          <span className="grid h-5 w-5 place-items-center rounded-full text-xs font-bold text-blue-600">G</span>
          {loading?"Menghubungkan ke Google...":"Masuk dengan Google"}
        </button>
        {error && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {!isSupabaseConfigured() && <button type="button" onClick={loginDemo} className="mt-3 h-11 w-full rounded-lg bg-slate-900 text-sm font-bold text-white">Masuk sebagai demo</button>}
        <p className="mt-6 text-center text-xs text-slate-400">Dengan masuk, Anda menyetujui penggunaan akun untuk mengelola usaha.</p>
      </section>
    </main>
  );
}
