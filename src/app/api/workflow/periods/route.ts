import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";

const periodSchema = z.object({
  name: z.string().trim().min(2).max(100),
  starts_at: z.iso.date(),
  closes_at: z.iso.date(),
  daily_capacity: z.number().int().min(1).max(100_000),
}).refine((period) => period.starts_at <= period.closes_at, {
  message: "Tanggal tutup harus sama atau setelah tanggal mulai.",
});

function getSupabase(token: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

async function authenticated(request: Request) {
  const match = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i);
  if (!match) return { error: NextResponse.json({ error: "Anda harus masuk sebagai penjual." }, { status: 401 }) };
  const supabase = getSupabase(match[1]);
  if (!supabase) return { error: NextResponse.json({ error: "Konfigurasi Supabase belum tersedia." }, { status: 503 }) };
  const { data, error } = await supabase.auth.getUser(match[1]);
  if (error || !data.user) return { error: NextResponse.json({ error: "Sesi masuk tidak valid." }, { status: 401 }) };
  return { supabase };
}

export async function GET(request: Request) {
  const auth = await authenticated(request);
  if ("error" in auth) return auth.error;
  const { data, error } = await auth.supabase.rpc("workflow_list_pos");
  if (error) {
    const status = error.code === "PGRST202" ? 503 : 500;
    return NextResponse.json({
      error: status === 503
        ? "Database belum memiliki fitur periode PO. Jalankan supabase/workflow.sql."
        : "Periode PO tidak dapat dimuat.",
    }, { status });
  }
  return NextResponse.json({ periods: data ?? [] }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const auth = await authenticated(request);
  if ("error" in auth) return auth.error;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
  }

  const parsed = periodSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Data periode PO tidak valid." }, { status: 400 });
  const { data, error } = await auth.supabase.rpc("workflow_save_po_period", {
    p_name: parsed.data.name,
    p_start: parsed.data.starts_at,
    p_end: parsed.data.closes_at,
    p_daily_capacity: parsed.data.daily_capacity,
  });
  if (error) {
    if (error.message.includes("PO_PERIOD_OVERLAP")) {
      return NextResponse.json({ error: "Jalankan supabase/dashboard_improvements.sql agar periode dapat bertumpang tindih." }, { status: 409 });
    }
    if (error.code === "PGRST202") {
      return NextResponse.json({ error: "Database belum memiliki fitur periode PO. Jalankan supabase/workflow.sql." }, { status: 503 });
    }
    if (error.code === "22023") {
      return NextResponse.json({ error: "Tanggal harus mulai hari ini atau setelahnya, dan kapasitas harus lebih dari nol." }, { status: 400 });
    }
    return NextResponse.json({ error: "Periode PO tidak dapat disimpan." }, { status: 500 });
  }
  return NextResponse.json({ id: data }, { status: 201 });
}
