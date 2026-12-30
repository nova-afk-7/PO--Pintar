import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";

export async function GET(request: Request) {
  const periodId = z.string().uuid().safeParse(new URL(request.url).searchParams.get("period_id"));
  if (!periodId.success) return NextResponse.json({ error: "Periode PO tidak valid." }, { status: 400 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return NextResponse.json({ error: "Layanan menu belum dikonfigurasi." }, { status: 503 });
  }
  const supabase = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.rpc("list_public_menu_products", {
    p_po_id: periodId.data,
  });
  if (error) {
    return NextResponse.json({ error: "Menu untuk periode ini tidak dapat dimuat." }, { status: 500 });
  }
  return NextResponse.json({ products: data ?? [] }, { headers: { "Cache-Control": "no-store" } });
}
