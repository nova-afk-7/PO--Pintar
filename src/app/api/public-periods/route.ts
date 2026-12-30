import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return NextResponse.json({ error: "Layanan periode pre-order belum dikonfigurasi." }, { status: 503 });
  }

  const supabase = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.rpc("list_public_po_periods");
  if (error) {
    return NextResponse.json({ error: "Periode pre-order tidak dapat dimuat." }, { status: 500 });
  }

  return NextResponse.json({ periods: data ?? [] }, { headers: { "Cache-Control": "no-store" } });
}
