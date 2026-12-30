import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { buildProductionSchedule, type ScheduleOrder, type SchedulePeriod } from "@/lib/production-schedule";

type OrderRow = {
  id: string;
  po_id?: string | null;
  status: string;
  pickup_date: string;
  created_at: string;
  items: Array<{ menu_id: string; quantity: number }>;
};

type PeriodRow = {
  id: string;
  name: string;
  starts_at: string;
  closes_at: string;
  daily_capacity: number | null;
  status: string;
};

function getSupabase(token: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

function jakartaDate(value = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}

function shiftJakartaDate(base: string, days: number) {
  const date = new Date(`${base}T12:00:00+07:00`);
  date.setDate(date.getDate() + days);
  return jakartaDate(date);
}

export async function GET(request: Request) {
  const match = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return NextResponse.json({ error: "Anda harus masuk sebagai penjual." }, { status: 401 });
  }

  const supabase = getSupabase(match[1]);
  if (!supabase) {
    return NextResponse.json({ error: "Konfigurasi database belum tersedia." }, { status: 503 });
  }

  const { data: user, error: authError } = await supabase.auth.getUser(match[1]);
  if (authError || !user.user) {
    return NextResponse.json({ error: "Sesi masuk tidak valid." }, { status: 401 });
  }

  const url = new URL(request.url);
  const periodId = url.searchParams.get("period_id");
  const [
    { data: periodRows, error: periodError },
    { data: orderRows, error: orderError },
    { data: inventoryRows, error: inventoryError },
    { data: productRows, error: productError },
  ] =
    await Promise.all([
      supabase.rpc("workflow_list_pos"),
      supabase.rpc("list_public_orders"),
      supabase.rpc("get_inventory"),
      supabase.rpc("workflow_list_menu_products"),
    ]);

  if (periodError || orderError || inventoryError || productError) {
    return NextResponse.json(
      { error: "Ringkasan database tidak dapat dimuat." },
      { status: 500 },
    );
  }

  const periods: PeriodRow[] = (periodRows ?? []).map((row: Record<string, unknown>) => ({
    id: String(row.id),
    name: String(row.nama),
    starts_at: String(row.tgl_mulai),
    closes_at: String(row.tgl_tutup),
    daily_capacity: typeof row.kapasitas_harian === "number" ? row.kapasitas_harian : null,
    status: String(row.status),
  }));
  const selected = periods.find((period: PeriodRow) => period.id === periodId) ??
    periods.find((period: PeriodRow) => period.status === "aktif") ??
    periods[0] ??
    null;

  const orders = (orderRows ?? []).map((row: Record<string, unknown>) => ({
    id: String(row.id),
    po_id: typeof row.po_id === "string" ? row.po_id : null,
    status: String(row.status),
    pickup_date: String(row.pickup_date),
    created_at: String(row.created_at),
    items: Array.isArray(row.items)
      ? row.items as Array<{ menu_id: string; quantity: number }>
      : [],
  })) as OrderRow[];

  const periodOrders = selected
    ? orders.filter((order) => {
        if (order.po_id) return order.po_id === selected.id;
        const matchingPeriods = periods.filter((period) =>
          period.status === "aktif" &&
          order.pickup_date >= period.starts_at &&
          order.pickup_date <= period.closes_at,
        );
        return matchingPeriods.length === 1 && matchingPeriods[0].id === selected.id;
      })
    : [];

  const today = jakartaDate();
  const scheduleOrders: ScheduleOrder[] = periodOrders.map((order) => ({
    id: order.id,
    po_id: order.po_id,
    status: order.status,
    pickup_date: order.pickup_date,
    items: order.items,
  }));
  const schedulePeriods: SchedulePeriod[] = selected
    ? [{
        id: selected.id,
        nama: selected.name,
        tgl_mulai: selected.starts_at,
        tgl_tutup: selected.closes_at,
        kapasitas_harian: selected.daily_capacity,
        status: selected.status,
      }]
    : [];
  const scheduleEnd = new Date(`${today}T12:00:00+07:00`);
  scheduleEnd.setDate(scheduleEnd.getDate() + 30);
  const schedulePreview = selected
    ? buildProductionSchedule(scheduleOrders, schedulePeriods, today, jakartaDate(scheduleEnd))
        .filter((day) => day.confirmed_orders + day.draft_orders > 0)
        .slice(0, 3)
    : [];
  const menuNames = Object.fromEntries((productRows ?? []).map((row: Record<string, unknown>) => [
    String(row.code),
    String(row.name),
  ]));

  const yesterday = shiftJakartaDate(today, -1);
  const todayCount = periodOrders.filter((order) => jakartaDate(new Date(order.created_at)) === today).length;
  const yesterdayCount = periodOrders.filter((order) => jakartaDate(new Date(order.created_at)) === yesterday).length;
  const incomingDelta = todayCount - yesterdayCount;

  const year = today.slice(0, 4);
  const soldThisYear = orders
    .filter((order) =>
      order.status === "terkonfirmasi" &&
      jakartaDate(new Date(order.created_at)).startsWith(year)
    )
    .reduce(
      (total, order) =>
        total + order.items.reduce((sum, item) => sum + item.quantity, 0),
      0,
    );

  const lowStockCount = (inventoryRows ?? []).filter((ingredient: Record<string, unknown>) => {
    const minimum = typeof ingredient.minimum_stok === "number" ? ingredient.minimum_stok : 0;
    const available = typeof ingredient.jumlah_tersedia === "number" ? ingredient.jumlah_tersedia : 0;
    return minimum > 0 && available < minimum;
  }).length;

  const currentDateLabel = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date());

  return NextResponse.json({
    periods,
    selected_period: selected,
    date_label: currentDateLabel,
    today,
    incoming_count: periodOrders.length,
    pending_count: periodOrders.filter((order) => order.status === "draft").length,
    sold_this_year: soldThisYear,
    low_stock_count: lowStockCount,
    incoming_delta: incomingDelta,
    schedule_preview: schedulePreview,
    menu_names: menuNames,
  }, { headers: { "Cache-Control": "no-store" } });
}
