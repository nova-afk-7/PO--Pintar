import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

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
  const { data, error } = await supabase.rpc("workflow_list_activity");
  if (error) return NextResponse.json({ error: "Log workflow belum dapat dimuat. Pastikan migrasi workflow telah dijalankan." }, { status: 500 });
  const { data: whatsappEvents, error: whatsappError } = await supabase.rpc("workflow_list_whatsapp_events");
  return NextResponse.json({
    runs: data ?? [],
    whatsapp_events: whatsappError ? [] : whatsappEvents ?? [],
    whatsapp_log_available: !whatsappError,
  });
}
