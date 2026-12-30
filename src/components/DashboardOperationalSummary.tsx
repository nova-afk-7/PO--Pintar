"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bot, ClipboardCheck, Package, RefreshCw, ShoppingBag } from "lucide-react";
import { getBrowserSupabase } from "@/lib/supabase";

type Period = {
  id: string;
  name: string;
  starts_at: string;
  closes_at: string;
  daily_capacity: number | null;
  status: string;
};

type Summary = {
  periods: Period[];
  selected_period: Period | null;
  date_label: string;
  incoming_count: number;
  pending_count: number;
  sold_this_year: number;
  low_stock_count: number;
  incoming_delta: number;
  schedule_preview: Array<{
    date: string;
    confirmed_orders: number;
    draft_orders: number;
    confirmed_units: number;
    draft_units: number;
    confirmed_products: Record<string, number>;
    draft_products: Record<string, number>;
    capacity: number | null;
  }>;
  menu_names: Record<string, string>;
};

type Run = {
  id: string;
  instruction: string;
  summary: string | null;
  status: string;
  created_at: string;
};

function getError(payload: unknown, fallback: string) {
  return typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof payload.error === "string"
    ? payload.error
    : fallback;
}

export default function DashboardOperationalSummary({
  onPeriodChange,
}: {
  onPeriodChange: (period: Period | null) => void;
}) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [periodId, setPeriodId] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [latestRun, setLatestRun] = useState<Run | null>(null);

  const load = useCallback(async (selectedId = periodId) => {
    setError("");
    setRefreshing(true);
    try {
      const supabase = getBrowserSupabase();
      const { data: { session }, error: sessionError } = supabase
        ? await supabase.auth.getSession()
        : { data: { session: null }, error: null };
      if (sessionError) throw sessionError;
      if (!session) throw new Error("Sesi penjual tidak ditemukan.");

      const headers = { Authorization: `Bearer ${session.access_token}` };
      const query = selectedId ? `?period_id=${encodeURIComponent(selectedId)}` : "";
      const [summaryResponse, activityResponse] = await Promise.all([
        fetch(`/api/dashboard/summary${query}`, { cache: "no-store", headers }),
        fetch("/api/workflow/activity", { cache: "no-store", headers }),
      ]);
      const [summaryPayload, activityPayload] = await Promise.all([
        summaryResponse.json(),
        activityResponse.json(),
      ]);
      if (!summaryResponse.ok) {
        throw new Error(getError(summaryPayload, "Ringkasan database tidak dapat dimuat."));
      }
      if (!activityResponse.ok) {
        throw new Error(getError(activityPayload, "Aktivitas AI tidak dapat dimuat."));
      }

      setSummary(summaryPayload as Summary);
      setLatestRun(
        Array.isArray(activityPayload.runs) && activityPayload.runs.length
          ? activityPayload.runs[0] as Run
          : null,
      );

      const selected = (summaryPayload as Summary).selected_period;
      if (!selectedId && selected) setPeriodId(selected.id);
      onPeriodChange(selected);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Ringkasan tidak dapat dimuat.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [onPeriodChange, periodId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function choosePeriod(id: string) {
    setPeriodId(id);
    const selected = summary?.periods.find((period) => period.id === id) ?? null;
    onPeriodChange(selected);
    void load(id);
  }

  const periodLabel = summary?.selected_period
    ? `Periode PO: ${summary.selected_period.name}`
    : "Periode PO";

  const delta = summary?.incoming_delta ?? 0;
  const deltaLabel = delta === 0
    ? "0 dari kemarin"
    : `${delta > 0 ? "+" : ""}${delta} dari kemarin`;

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm font-semibold text-slate-600">
          {summary?.date_label || "Memuat tanggal..."}
        </p>
        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold text-slate-600">
            Periode PO
            <select
              value={periodId}
              onChange={(event) => choosePeriod(event.target.value)}
              disabled={loading || !summary?.periods.length}
              className="ml-2 max-w-[240px] rounded-lg border bg-white px-3 py-2 text-sm font-normal"
            >
              {!summary?.periods.length && <option value="">Belum ada periode</option>}
              {summary?.periods.map((period) => (
                <option key={period.id} value={period.id}>
                  {period.name} · {period.starts_at} s/d {period.closes_at}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            aria-label="Segarkan ringkasan"
            onClick={() => void load(periodId)}
            disabled={refreshing}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border bg-white disabled:opacity-50"
          >
            <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <p>{error}</p>
          <button type="button" onClick={() => void load(periodId)} className="rounded-md border border-red-300 bg-white px-3 py-1.5 font-semibold">
            Coba lagi
          </button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Pesanan masuk"
          value={loading ? "…" : String(summary?.incoming_count ?? 0)}
          note={deltaLabel}
          icon={<ShoppingBag size={18} />}
        />
        <StatCard
          label="Menunggu konfirmasi"
          value={loading ? "…" : String(summary?.pending_count ?? 0)}
          note={summary?.selected_period ? periodLabel : "Belum ada periode PO"}
          icon={<ClipboardCheck size={18} />}
        />
        <StatCard
          label="Produk terjual"
          value={loading ? "…" : String(summary?.sold_this_year ?? 0)}
          note="Unit terkonfirmasi tahun ini"
          icon={<Package size={18} />}
        />
        <StatCard
          label="Bahan perlu dicek"
          value={loading ? "…" : String(summary?.low_stock_count ?? 0)}
          note={loading ? "Memuat stok..." : "Di bawah batas minimum"}
          icon={<Package size={18} />}
          warning
        />
      </div>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <div className="min-w-0 rounded-xl border bg-white p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h3 className="font-bold">Jadwal produksi terdekat</h3>
            <Link href="/jadwal-produksi" className="shrink-0 text-sm font-semibold text-amber-700">Lihat jadwal</Link>
          </div>
          {!summary?.schedule_preview.length ? (
            <p className="text-sm text-slate-500">Belum ada pesanan pada jadwal periode ini.</p>
          ) : (
            <ul className="space-y-3">
              {summary.schedule_preview.map((day) => {
                const productTotals = new Map<string, number>();
                for (const [code, quantity] of [
                  ...Object.entries(day.confirmed_products),
                  ...Object.entries(day.draft_products),
                ]) {
                  productTotals.set(code, (productTotals.get(code) ?? 0) + quantity);
                }
                const products = [...productTotals.entries()];
                return (
                  <li key={day.date} className="rounded-lg border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-bold">
                        {new Date(`${day.date}T12:00:00`).toLocaleDateString("id-ID", {
                          weekday: "long", day: "numeric", month: "long",
                        })}
                      </p>
                      <span className="text-xs text-slate-500">
                        {day.confirmed_orders + day.draft_orders} pesanan · {day.confirmed_units + day.draft_units} unit
                        {day.capacity !== null ? ` / ${day.capacity} unit` : ""}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      {products.length
                        ? products.map(([code, quantity]) => `${summary.menu_names[code] ?? code} × ${quantity}`).join(", ")
                        : "Belum ada rincian menu"}
                    </p>
                    {day.draft_orders > 0 && (
                      <p className="mt-1 text-xs font-medium text-amber-700">{day.draft_orders} pesanan menunggu konfirmasi</p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="min-w-0 rounded-xl border bg-white p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h3 className="font-bold">Aktivitas AI Agent terbaru</h3>
            <Link href="/log-aktivitas" className="shrink-0 text-sm font-semibold text-amber-700">Buka log</Link>
          </div>
          {latestRun ? (
            <div className="flex min-w-0 gap-3">
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-violet-100 text-violet-700">
                <Bot size={18} />
              </div>
              <div className="min-w-0">
                <b className="block break-words text-sm">{latestRun.instruction}</b>
                <p className="mt-1 text-xs text-slate-500">
                  {latestRun.summary || latestRun.status} · {new Date(latestRun.created_at).toLocaleString("id-ID")}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-500">{loading ? "Memuat aktivitas..." : "Belum ada aktivitas agen."}</p>
          )}
        </div>
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  note,
  icon,
  warning = false,
}: {
  label: string;
  value: string;
  note: string;
  icon: React.ReactNode;
  warning?: boolean;
}) {
  return (
    <div className="min-w-0 rounded-xl border bg-white p-5">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-slate-500">{label}</p>
          <p className="mt-2 text-3xl font-bold">{value}</p>
        </div>
        <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${warning ? "bg-amber-50 text-amber-700" : "bg-slate-100"}`}>
          {icon}
        </div>
      </div>
      <p className="mt-3 break-words text-xs text-slate-500">{note}</p>
    </div>
  );
}
