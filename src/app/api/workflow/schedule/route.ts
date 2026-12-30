import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";
import { buildProductionSchedule, type ScheduleOrder, type SchedulePeriod } from "@/lib/production-schedule";

const dateSchema = z.iso.date();

function getSupabase(token: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

export async function GET(request: Request) {
  const match = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i);
  if (!match) return NextResponse.json({ error: "Anda harus masuk sebagai penjual." }, { status: 401 });
  const supabase = getSupabase(match[1]);
  if (!supabase) return NextResponse.json({ error: "Konfigurasi Supabase belum tersedia." }, { status: 503 });
  const { data: user, error: authError } = await supabase.auth.getUser(match[1]);
  if (authError || !user.user) return NextResponse.json({ error: "Sesi masuk tidak valid." }, { status: 401 });

  const url = new URL(request.url);
  const today = new Date();
  const defaultStart = today.toISOString().slice(0, 10);
  const defaultEndDate = new Date(today);
  defaultEndDate.setUTCDate(defaultEndDate.getUTCDate() + 14);
  const start = dateSchema.safeParse(url.searchParams.get("from") ?? defaultStart);
  const end = dateSchema.safeParse(url.searchParams.get("to") ?? defaultEndDate.toISOString().slice(0, 10));
  if (!start.success || !end.success || start.data > end.data) {
    return NextResponse.json({ error: "Rentang tanggal jadwal tidak valid." }, { status: 400 });
  }
  const range = (Date.parse(`${end.data}T00:00:00Z`) - Date.parse(`${start.data}T00:00:00Z`)) / 86_400_000;
  if (range > 30) return NextResponse.json({ error: "Rentang jadwal maksimal 31 hari." }, { status: 400 });

  const [{ data: orderRows, error: orderError }, { data: periodRows, error: periodError }] = await Promise.all([
    supabase.rpc("list_public_orders"),
    supabase.rpc("workflow_list_active_pos"),
  ]);
  if (orderError || periodError) return NextResponse.json({ error: "Pesanan atau periode PO belum dapat dibaca." }, { status: 500 });

  const orders: ScheduleOrder[] = (orderRows ?? []).map((row: Record<string, unknown>) => ({
    id: String(row.id),
    po_id: typeof row.po_id === "string" ? row.po_id : null,
    status: String(row.status),
    pickup_date: String(row.pickup_date),
    items: Array.isArray(row.items) ? row.items as ScheduleOrder["items"] : [],
  }));
  const periods: SchedulePeriod[] = (periodRows ?? []).map((row: Record<string, unknown>) => ({
    id: String(row.id),
    nama: String(row.nama),
    tgl_mulai: String(row.tgl_mulai),
    tgl_tutup: String(row.tgl_tutup),
    kapasitas_harian: typeof row.kapasitas_harian === "number" ? row.kapasitas_harian : null,
    status: String(row.status),
  }));

  return NextResponse.json({
    start_date: start.data,
    end_date: end.data,
    capacity_unit: "jumlah unit produk",
    schedule: buildProductionSchedule(orders, periods, start.data, end.data),
  });
}
