"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarDays } from "lucide-react";
import { getBrowserSupabase } from "@/lib/supabase";

type Period = {
  id: string;
  nama: string;
  tgl_mulai: string;
  tgl_tutup: string;
  kapasitas_harian: number | null;
  status: string;
};

function displayDate(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function todayInJakarta() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export default function POPeriodManager() {
  const [periods, setPeriods] = useState<Period[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [startDate, setStartDate] = useState(todayInJakarta);
  const today = todayInJakarta();

  const loadPeriods = useCallback(async () => {
    setError("");
    try {
      const supabase = getBrowserSupabase();
      const { data: { session } } = supabase
        ? await supabase.auth.getSession()
        : { data: { session: null } };
      if (!session) throw new Error("Sesi penjual tidak ditemukan. Silakan masuk kembali.");
      const response = await fetch("/api/workflow/periods", {
        cache: "no-store",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Periode PO tidak dapat dimuat.");
      setPeriods(data.periods ?? []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Periode PO tidak dapat dimuat.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadPeriods(), 0);
    return () => window.clearTimeout(timer);
  }, [loadPeriods]);

  async function createPeriod(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const form = new FormData(event.currentTarget);
      const supabase = getBrowserSupabase();
      const { data: { session } } = supabase
        ? await supabase.auth.getSession()
        : { data: { session: null } };
      if (!session) throw new Error("Sesi penjual tidak ditemukan. Silakan masuk kembali.");
      const response = await fetch("/api/workflow/periods", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          name: form.get("name"),
          starts_at: form.get("starts_at"),
          closes_at: form.get("closes_at"),
          daily_capacity: Number(form.get("daily_capacity")),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Periode PO tidak dapat disimpan.");
      formElement.reset();
      setStartDate(todayInJakarta());
      setNotice("Periode PO berhasil dibuat dan tampil di halaman pemesanan pembeli.");
      await loadPeriods();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Periode PO tidak dapat disimpan.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="p-8">
      <div className="mb-6">
        <h2 className="text-lg font-bold">Menu, Produk, dan Periode PO</h2>
        <p className="text-sm text-slate-500">Atur rentang tanggal pre-order dan kapasitas produksi harian. Periode dapat berjalan bersamaan untuk produk atau kegiatan PO yang berbeda.</p>
      </div>
      {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

      <form onSubmit={createPeriod} className="mb-6 rounded-xl border bg-white p-5">
        <h3 className="font-bold">Buat periode pre-order</h3>
        <p className="mt-1 text-sm text-slate-500">Tanggal mulai dan tutup membatasi tanggal pengambilan pembeli. Periode lain boleh memiliki rentang tanggal yang sama.</p>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <label className="text-sm font-semibold">Nama periode
            <input name="name" required minLength={2} maxLength={100} placeholder="Contoh: PO Tahun Baru" className="mt-1 w-full rounded-lg border p-2.5 font-normal" />
          </label>
          <label className="text-sm font-semibold">Tanggal mulai
            <input name="starts_at" type="date" required min={today} value={startDate} onChange={(event) => setStartDate(event.target.value)} className="mt-1 w-full rounded-lg border p-2.5 font-normal" />
          </label>
          <label className="text-sm font-semibold">Tanggal tutup
            <input name="closes_at" type="date" required min={startDate} className="mt-1 w-full rounded-lg border p-2.5 font-normal" />
          </label>
          <label className="text-sm font-semibold">Kapasitas produksi harian (unit)
            <input name="daily_capacity" type="number" required min="1" max="100000" defaultValue="100" className="mt-1 w-full rounded-lg border p-2.5 font-normal" />
          </label>
        </div>
        <button type="submit" disabled={saving} className="mt-4 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
          {saving ? "Menyimpan..." : "Simpan periode"}
        </button>
      </form>

      <div className="rounded-xl border bg-white">
        <div className="border-b p-5">
          <h3 className="font-bold">Periode yang pernah dibuat</h3>
        </div>
        {loading ? <p className="p-5 text-sm text-slate-500">Memuat periode...</p> :
          periods.length === 0 ? <p className="p-5 text-sm text-slate-500">Belum ada periode. Buat periode PO agar pembeli dapat memilih tanggal pengambilan.</p> :
          <ul className="divide-y">
            {periods.map((period) => (
              <li key={period.id} className="flex flex-wrap items-center justify-between gap-3 p-5">
                <div className="flex items-start gap-3">
                  <CalendarDays size={18} className="mt-0.5 text-amber-700" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">{period.nama}</p>
                    <p className="mt-1 text-sm text-slate-600">{displayDate(period.tgl_mulai)} – {displayDate(period.tgl_tutup)}</p>
                    <p className="mt-1 text-xs text-slate-500">Kapasitas {period.kapasitas_harian ?? "—"} unit per hari</p>
                  </div>
                </div>
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${period.status === "aktif" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
                  {period.status === "aktif" ? "Aktif" : period.status}
                </span>
              </li>
            ))}
          </ul>}
      </div>
    </section>
  );
}
