"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { getBrowserSupabase } from "@/lib/supabase";

type Settings = {
  business_name: string;
  whatsapp: string | null;
  purchase_limit: number;
};

type Theme = "light" | "dark";

function readTheme(): Theme {
  try {
    return window.localStorage.getItem("po-pintar-theme") === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

function subscribeToTheme(callback: () => void) {
  window.addEventListener("po-pintar-theme-change", callback);
  return () => window.removeEventListener("po-pintar-theme-change", callback);
}

export default function BusinessSettings() {
  const theme = useSyncExternalStore(subscribeToTheme, readTheme, () => "light");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [businessName, setBusinessName] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [purchaseLimit, setPurchaseLimit] = useState("500000");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const token = useCallback(async () => {
    const supabase = getBrowserSupabase();
    const { data: { session }, error: sessionError } = supabase
      ? await supabase.auth.getSession()
      : { data: { session: null }, error: null };
    if (sessionError) throw sessionError;
    if (!session) throw new Error("Sesi penjual tidak ditemukan. Silakan masuk kembali.");
    return session.access_token;
  }, []);

  const load = useCallback(async () => {
    setError("");
    try {
      const accessToken = await token();
      const response = await fetch("/api/workflow/settings", {
        cache: "no-store",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Pengaturan tidak dapat dimuat.");
      const values = data.settings as Settings | null;
      if (!values) throw new Error("Profil usaha tidak ditemukan.");
      setSettings(values);
      setBusinessName(values.business_name);
      setWhatsapp(values.whatsapp ?? "");
      setPurchaseLimit(String(values.purchase_limit ?? 500000));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Pengaturan tidak dapat dimuat.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function changeTheme(value: Theme) {
    setError("");
    try {
      window.localStorage.setItem("po-pintar-theme", value);
      window.dispatchEvent(new Event("po-pintar-theme-change"));
    } catch {
      setError("Preferensi tema tidak dapat disimpan pada perangkat ini.");
    }
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const accessToken = await token();
      const response = await fetch("/api/workflow/settings", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          business_name: businessName,
          whatsapp,
          purchase_limit: Number(purchaseLimit),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Pengaturan tidak dapat disimpan.");
      const values = data.settings as Settings;
      setSettings(values);
      setBusinessName(values.business_name);
      setWhatsapp(values.whatsapp ?? "");
      setPurchaseLimit(String(values.purchase_limit));
      setNotice("Pengaturan usaha berhasil diperbarui.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Pengaturan tidak dapat disimpan.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="p-8">
      <div className="mb-6">
        <h2 className="text-lg font-bold">Pengaturan Usaha</h2>
        <p className="text-sm text-slate-500">Informasi ini ditampilkan kepada pembeli dan dipakai sebagai batas operasional.</p>
      </div>
      {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
      <div className="mb-4 max-w-3xl rounded-xl border bg-white p-5">
        <h3 className="font-bold">Tampilan aplikasi</h3>
        <p className="mt-1 text-sm text-slate-500">Pilih tema yang nyaman digunakan. Pilihan ini disimpan di perangkat ini.</p>
        <div className="mt-3 flex gap-2" role="group" aria-label="Pilih tema">
          <button type="button" aria-pressed={theme === "light"} onClick={() => changeTheme("light")}
            className={`rounded-lg border px-4 py-2 text-sm font-semibold ${theme === "light" ? "border-amber-500 bg-amber-50" : ""}`}>
            Mode cerah
          </button>
          <button type="button" aria-pressed={theme === "dark"} onClick={() => changeTheme("dark")}
            className={`rounded-lg border px-4 py-2 text-sm font-semibold ${theme === "dark" ? "border-amber-500 bg-amber-50" : ""}`}>
            Mode gelap
          </button>
        </div>
      </div>
      <form onSubmit={save} className="max-w-3xl rounded-xl border bg-white p-5">
        <label className="block text-sm font-semibold">Nama usaha
          <input required minLength={2} maxLength={100} disabled={loading} value={businessName} onChange={(event) => setBusinessName(event.target.value)} className="mt-1 w-full rounded-lg border p-2.5 font-normal disabled:bg-slate-100" />
        </label>
        <label className="mt-4 block text-sm font-semibold">WhatsApp usaha (opsional)
          <input disabled={loading} value={whatsapp} onChange={(event) => setWhatsapp(event.target.value)} placeholder="08xxxxxxxxxx" className="mt-1 w-full rounded-lg border p-2.5 font-normal disabled:bg-slate-100" />
        </label>
        <label className="mt-4 block text-sm font-semibold">Batas pembelian operasional (rupiah)
          <input required type="number" min="1" max="1000000000" step="1" disabled={loading} value={purchaseLimit} onChange={(event) => setPurchaseLimit(event.target.value)} className="mt-1 w-full rounded-lg border p-2.5 font-normal disabled:bg-slate-100" />
        </label>
        <button type="submit" disabled={loading || saving || !settings} className="mt-5 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
          {loading ? "Memuat..." : saving ? "Menyimpan..." : "Simpan pengaturan"}
        </button>
      </form>
    </section>
  );
}
