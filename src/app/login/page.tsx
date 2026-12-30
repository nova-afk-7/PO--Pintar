"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getBrowserSupabase } from "@/lib/supabase";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState<"google" | "email" | null>(null);
  const [error, setError] = useState("");
  const [emailSent, setEmailSent] = useState(false);

  useEffect(()=>{
    let active=true;
    async function existingSession(){
      const supabase=getBrowserSupabase();
      if (supabase) {
        const {data}=await supabase.auth.getSession();
        if (active && data.session) {
          const { error } = await supabase.rpc("inventory_owner_id", { p_create: true });
          if (!error) router.replace("/");
        }
      }
    }
    void existingSession();
    return () => {
      active = false;
    };
  }, [router]);

  async function loginWithGoogle() {
    const supabase = getBrowserSupabase();
    if (!supabase) {
      setError("Koneksi Google belum dikonfigurasi. Isi variabel Supabase pada .env.local.");
      return;
    }
    setLoading("google");
    setError("");
    setEmailSent(false);
    const { error: authError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    });
    if (authError) {
      setError(authError.message);
      setLoading(null);
    }
  }

  async function loginWithEmail(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supabase = getBrowserSupabase();
    if (!supabase) {
      setError("Koneksi Supabase belum dikonfigurasi. Isi variabel Supabase pada .env.local.");
      return;
    }
    setLoading("email");
    setError("");
    setEmailSent(false);
    const { error: authError } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    });
    if (authError) {
      setError(authError.message);
      setLoading(null);
      return;
    }
    setEmailSent(true);
    setLoading(null);
  }

  return (
    <main className="grid min-h-screen place-items-center bg-[#f7f7f6] px-5 py-10">
      <section className="w-full max-w-md rounded-[28px] border border-slate-200/80 bg-white p-7 shadow-lg shadow-slate-900/5 sm:p-9">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[#f4b83f] text-xl font-black text-[#101c2c]">P</div>
        <div className="mt-5 text-center">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Masuk ke PO-Pintar</h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">Kelola pesanan pre-order usaha Anda dengan mudah.</p>
        </div>

        <div className="relative mt-7">
          <button
            type="button"
            onClick={loginWithGoogle}
            disabled={loading !== null}
            className="flex h-12 w-full items-center justify-center gap-3 rounded-xl bg-[#f2f2f2] text-sm font-semibold text-slate-800 transition hover:bg-[#eaeaea] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span aria-hidden="true" className="text-lg font-bold text-[#4285f4]">G</span>
            {loading === "google" ? "Menghubungkan ke Google..." : "Lanjutkan dengan Google"}
          </button>
          <span className="absolute -top-3 right-0 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-500">
            Disarankan
          </span>
        </div>

        <div className="my-7 flex items-center gap-4" aria-hidden="true">
          <span className="h-px flex-1 bg-slate-200" />
          <span className="text-xs font-medium uppercase tracking-wide text-slate-400">atau</span>
          <span className="h-px flex-1 bg-slate-200" />
        </div>

        <form onSubmit={loginWithEmail} className="space-y-3">
          <label className="sr-only" htmlFor="login-email">Alamat email</label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            placeholder="Masukkan alamat email"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              setEmailSent(false);
            }}
            required
            disabled={loading !== null}
            className="h-12 w-full rounded-xl border border-transparent bg-[#f2f2f2] px-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-500 focus:border-slate-400 focus:bg-white disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={loading !== null || !email.trim()}
            className="h-12 w-full rounded-xl bg-[#171717] px-4 text-sm font-semibold text-white transition hover:bg-black disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading === "email" ? "Mengirim tautan masuk..." : "Lanjutkan dengan email"}
          </button>
        </form>

        {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {emailSent && (
          <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm leading-5 text-emerald-800">
            Tautan masuk telah dikirim ke <strong>{email.trim()}</strong>. Buka email Anda untuk melanjutkan.
          </p>
        )}
        <p className="mt-6 text-center text-xs leading-5 text-slate-500">
          Dengan melanjutkan, Anda menyetujui penggunaan email untuk autentikasi PO-Pintar.
        </p>
      </section>
    </main>
  );
}
