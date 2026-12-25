"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase";

type SummaryIngredient = {
  id: string;
  nama: string;
  satuan: string;
  minimum_stok: number;
  jumlah_stok: number;
  jumlah_tersedia: number;
  batches: {
    quantity: number;
    expiry_date: string | null;
  }[];
};

function isSummaryIngredient(value: unknown): value is SummaryIngredient {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "nama" in value &&
    typeof value.nama === "string" &&
    "satuan" in value &&
    typeof value.satuan === "string" &&
    "minimum_stok" in value &&
    typeof value.minimum_stok === "number" &&
    "jumlah_stok" in value &&
    typeof value.jumlah_stok === "number" &&
    "jumlah_tersedia" in value &&
    typeof value.jumlah_tersedia === "number" &&
    "batches" in value &&
    Array.isArray(value.batches) &&
    value.batches.every(
      (batch) =>
        typeof batch === "object" &&
        batch !== null &&
        "quantity" in batch &&
        typeof batch.quantity === "number" &&
        "expiry_date" in batch &&
        (typeof batch.expiry_date === "string" || batch.expiry_date === null),
    )
  );
}

async function loadInventory() {
  const supabase = getBrowserSupabase();
  if (!supabase) throw new Error("Konfigurasi Supabase belum tersedia.");
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!session) throw new Error("Silakan masuk kembali sebagai penjual.");

  const response = await fetch("/api/inventory", {
    cache: "no-store",
    headers: { Authorization: `Bearer ${session.access_token}` },
  });
  const payload: unknown = await response.json();
  if (!response.ok) {
    const message =
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : "Ringkasan stok tidak dapat dimuat.";
    throw new Error(message);
  }
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("ingredients" in payload) ||
    !Array.isArray(payload.ingredients) ||
    !payload.ingredients.every(isSummaryIngredient)
  ) {
    throw new Error("Format ringkasan stok dari server tidak valid.");
  }
  return payload.ingredients;
}

function quantity(value: number) {
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(value);
}

export function InventoryQuickStat() {
  const [count, setCount] = useState<number | null>(null);
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    try {
      const ingredients = await loadInventory();
      const today = new Date().toISOString().slice(0, 10);
      setCount(
        ingredients.filter(
          (ingredient) =>
            (ingredient.minimum_stok > 0 &&
              ingredient.jumlah_tersedia <= ingredient.minimum_stok) ||
            ingredient.batches.some(
              (batch) =>
                batch.quantity > 0 &&
                batch.expiry_date !== null &&
                batch.expiry_date < today,
            ),
        ).length,
      );
      setMessage("");
    } catch (error) {
      setCount(null);
      setMessage(error instanceof Error ? error.message : "Stok tidak dapat dimuat.");
    }
  }, []);

  useEffect(() => {
    const initialTimer = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 30_000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
    };
  }, [refresh]);

  return (
    <div className="rounded-xl border bg-white p-5">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm text-slate-500">Bahan perlu dicek</p>
          <p className="mt-2 text-3xl font-bold">{count === null ? "—" : count}</p>
        </div>
        <div className="grid h-10 w-10 place-items-center rounded-lg bg-amber-50 text-amber-600">
          <span aria-hidden="true">▦</span>
        </div>
      </div>
      <p className="mt-3 text-xs text-amber-700" role={message ? "alert" : undefined}>
        {message || (count === null ? "Memuat stok..." : "Di bawah batas minimum")}
      </p>
    </div>
  );
}

export default function InventorySummary() {
  const [ingredients, setIngredients] = useState<SummaryIngredient[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [today, setToday] = useState("");

  const refresh = useCallback(async () => {
    try {
      const rows = await loadInventory();
      setIngredients(rows);
      setToday(new Date().toISOString().slice(0, 10));
      setError("");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Stok tidak dapat dimuat.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initialTimer = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 30_000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(timer);
    };
  }, [refresh]);

  const needsAttention = (ingredient: SummaryIngredient) =>
    (ingredient.minimum_stok > 0 &&
      ingredient.jumlah_tersedia <= ingredient.minimum_stok) ||
    ingredient.batches.some(
      (batch) =>
        batch.quantity > 0 &&
        batch.expiry_date !== null &&
        today !== "" &&
        batch.expiry_date < today,
    );

  const orderedIngredients = [...ingredients].sort((left, right) => {
    const attentionDifference =
      Number(needsAttention(right)) - Number(needsAttention(left));
    if (attentionDifference !== 0) return attentionDifference;
    return left.jumlah_tersedia - right.jumlah_tersedia;
  });
  const urgentCount = ingredients.filter(needsAttention).length;
  const visibleIngredients = orderedIngredients.slice(0, 4);

  return (
    <div className="rounded-xl border bg-white p-5">
      <div className="mb-4 flex items-center justify-between gap-2">
        <div>
          <h3 className="font-bold">Stok bahan</h3>
          <p className="text-xs text-slate-500">Jumlah layak pakai dibanding batas minimum</p>
        </div>
        <span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-bold text-amber-700">
          {loading ? "Memuat..." : `${urgentCount} perlu dicek`}
        </span>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>
      ) : loading ? (
        <p className="py-4 text-sm text-slate-500">Memuat stok bahan...</p>
      ) : ingredients.length === 0 ? (
        <div className="rounded-lg border border-dashed p-4 text-sm">
          <p className="text-slate-600">Belum ada data stok yang dicatat.</p>
          <Link href="/stok-bahan" className="mt-2 inline-block font-semibold text-amber-700">Catat stok bahan</Link>
        </div>
      ) : (
        <div className="space-y-4">
          {visibleIngredients.map((ingredient) => {
            const low =
              ingredient.minimum_stok > 0 &&
              ingredient.jumlah_tersedia <= ingredient.minimum_stok;
            const percentage =
              ingredient.minimum_stok > 0
                ? Math.min(100, (ingredient.jumlah_tersedia / ingredient.minimum_stok) * 100)
                : null;
            const expired = ingredient.batches.some(
              (batch) =>
                batch.quantity > 0 &&
                batch.expiry_date !== null &&
                today !== "" &&
                batch.expiry_date < today,
            );

            return (
              <div key={ingredient.id}>
                <div className="mb-2 flex items-start justify-between gap-3 text-sm">
                  <div>
                    <span>{ingredient.nama}</span>
                    {(low || expired) && (
                      <span className="ml-2 text-xs font-semibold text-amber-700">
                        {expired ? "Ada kedaluwarsa" : "Menipis"}
                      </span>
                    )}
                  </div>
                  <b className="whitespace-nowrap">
                    {quantity(ingredient.jumlah_tersedia)} {ingredient.satuan}
                  </b>
                </div>
                {percentage === null ? (
                  <p className="text-xs text-slate-500">Batas minimum belum diatur.</p>
                ) : (
                  <>
                    <div
                      className="h-2 overflow-hidden rounded-full bg-slate-100"
                      role="progressbar"
                      aria-label={`Stok ${ingredient.nama} dibanding batas minimum`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(percentage)}
                    >
                      <div
                        className={`h-full rounded-full ${low ? "bg-amber-400" : "bg-emerald-500"}`}
                        style={{ width: `${percentage}%` }}
                      />
                    </div>
                    <p className="mt-1 text-right text-xs text-slate-500">
                      Batas minimum {quantity(ingredient.minimum_stok)} {ingredient.satuan}
                    </p>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!loading && ingredients.length > 4 && (
        <Link href="/stok-bahan" className="mt-4 inline-block text-sm font-semibold text-amber-700">
          Lihat semua {ingredients.length} bahan
        </Link>
      )}
    </div>
  );
}
