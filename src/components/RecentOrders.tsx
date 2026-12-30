"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { getBrowserSupabase } from "@/lib/supabase";

type OrderItem = {
  menu_id: string;
  quantity: number;
};

type Order = {
  id: string;
  customer_name: string;
  pickup_date: string;
  po_id?: string | null;
  items: OrderItem[];
  status: "draft" | "terkonfirmasi";
  created_at: string;
};

type MenuProduct = { code: string; name: string };

function isMenuProduct(value: unknown): value is MenuProduct {
  return (
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    typeof value.code === "string" &&
    "name" in value &&
    typeof value.name === "string"
  );
}

function isOrderItem(value: unknown): value is OrderItem {
  return (
    typeof value === "object" &&
    value !== null &&
    "menu_id" in value &&
    typeof value.menu_id === "string" &&
    "quantity" in value &&
    typeof value.quantity === "number"
  );
}

function isOrder(value: unknown): value is Order {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "customer_name" in value &&
    typeof value.customer_name === "string" &&
    "pickup_date" in value &&
    typeof value.pickup_date === "string" &&
    "items" in value &&
    Array.isArray(value.items) &&
    value.items.every(isOrderItem) &&
    "status" in value &&
    (value.status === "draft" || value.status === "terkonfirmasi") &&
    "created_at" in value &&
    typeof value.created_at === "string"
  );
}

function getErrorMessage(payload: unknown, fallback: string) {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof payload.error === "string"
  ) {
    return payload.error;
  }
  return fallback;
}

function formatPickupDate(value: string) {
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? "Tanggal tidak valid"
    : date.toLocaleDateString("id-ID", { day: "numeric", month: "short" });
}

export default function RecentOrders({
  period,
}: {
  period: { id: string; starts_at: string; closes_at: string } | null;
}) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [menuNames, setMenuNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(0);
  const inFlight = useRef(false);

  const loadOrders = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setError("");
    setRefreshing(true);

    try {
      const supabase = getBrowserSupabase();
      if (!supabase) {
        throw new Error("Konfigurasi Supabase belum tersedia.");
      }

      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!session) {
        throw new Error("Sesi penjual tidak ditemukan. Silakan masuk kembali.");
      }

      const headers = { Authorization: `Bearer ${session.access_token}` };
      const [response, productsResponse] = await Promise.all([
        fetch("/api/orders", { cache: "no-store", headers }),
        fetch("/api/workflow/products", { cache: "no-store", headers }),
      ]);
      const [payload, productsPayload] = await Promise.all([
        response.json() as Promise<unknown>,
        productsResponse.json() as Promise<unknown>,
      ]);

      if (!response.ok) {
        throw new Error(getErrorMessage(payload, "Pesanan tidak dapat dimuat."));
      }
      if (
        typeof payload !== "object" ||
        payload === null ||
        !("orders" in payload) ||
        !Array.isArray(payload.orders) ||
        !payload.orders.every(isOrder)
      ) {
        throw new Error("Format data pesanan dari server tidak valid.");
      }

      if (!productsResponse.ok) {
        throw new Error(getErrorMessage(productsPayload, "Nama menu tidak dapat dimuat."));
      }
      if (
        typeof productsPayload !== "object" ||
        productsPayload === null ||
        !("products" in productsPayload) ||
        !Array.isArray(productsPayload.products) ||
        !productsPayload.products.every(isMenuProduct)
      ) {
        throw new Error("Format data menu dari server tidak valid.");
      }
      const menuNames: Record<string, string> = {};
      for (const product of productsPayload.products) {
        menuNames[product.code] = product.name;
      }

      setOrders(payload.orders);
      setMenuNames(menuNames);
      setNow(Date.now());
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Pesanan tidak dapat dimuat.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    const initialTimer = window.setTimeout(() => void loadOrders(), 0);
    const refreshTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadOrders();
    }, 30_000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(refreshTimer);
    };
  }, [loadOrders]);

  const cutoff = now - 24 * 60 * 60 * 1000;
  const recentOrders = orders
    .filter((order) => {
      const createdAt = new Date(order.created_at).getTime();
      if (!Number.isFinite(createdAt) || createdAt < cutoff) return false;
      if (!period) return false;
      if (order.po_id) return order.po_id === period.id;
      return order.pickup_date >= period.starts_at &&
        order.pickup_date <= period.closes_at;
    })
    .slice(0, 4);

  return (
    <div className="min-w-0 rounded-xl border bg-white p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h3 className="font-bold">Pesanan terbaru</h3>
          <p className="text-xs text-slate-500">Masuk dalam 24 jam terakhir</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void loadOrders()}
            disabled={refreshing}
            aria-label="Segarkan pesanan terbaru"
            className="rounded-lg border p-2 text-slate-600 disabled:opacity-50"
          >
            <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
          </button>
          <Link
            href="/pesanan"
            className="whitespace-nowrap text-sm font-semibold text-[#d29220]"
          >
            Lihat semua
          </Link>
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          {error}
        </p>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="border-b text-xs text-slate-500">
            <tr>
              <th className="pb-3">Pembeli</th>
              <th>Pesanan</th>
              <th>Tanggal ambil</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={4} className="py-6 text-center text-slate-500">
                  Memuat pesanan...
                </td>
              </tr>
            ) : recentOrders.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-6 text-center text-slate-500">
                  {error
                    ? "Pesanan terbaru belum dapat ditampilkan."
                    : "Belum ada pesanan dalam 24 jam terakhir."}
                </td>
              </tr>
            ) : (
              recentOrders.map((order) => (
                <tr key={order.id} className="border-b last:border-0">
                  <td className="py-3 font-semibold">
                    {order.customer_name}
                    <div className="text-xs text-slate-400">{order.id}</div>
                  </td>
                  <td>
                    {order.items
                      .map(
                        (item) =>
                          `${menuNames[item.menu_id] ?? item.menu_id} × ${item.quantity}`,
                      )
                      .join(", ")}
                  </td>
                  <td>{formatPickupDate(order.pickup_date)}</td>
                  <td>
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                        order.status === "terkonfirmasi"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      {order.status === "terkonfirmasi"
                        ? "Terkonfirmasi"
                        : "Draf"}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
