import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";

const settingsSchema = z.object({
  business_name: z.string().trim().min(2).max(100),
  whatsapp: z.union([z.string().trim().regex(/^08\d{8,12}$/), z.literal("")]),
  purchase_limit: z.number().int().min(1).max(1_000_000_000),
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
  const { data, error } = await auth.supabase.rpc("workflow_get_seller_settings");
  if (error) return NextResponse.json({ error: "Pengaturan usaha tidak dapat dimuat." }, { status: 500 });
  return NextResponse.json({ settings: data });
}

export async function PATCH(request: Request) {
  const auth = await authenticated(request);
  if ("error" in auth) return auth.error;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
  }
  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Data pengaturan tidak valid." }, { status: 400 });
  const { data, error } = await auth.supabase.rpc("workflow_save_seller_settings", {
    p_business_name: parsed.data.business_name,
    p_whatsapp: parsed.data.whatsapp,
    p_purchase_limit: parsed.data.purchase_limit,
  });
  if (error) return NextResponse.json({ error: "Pengaturan usaha tidak dapat disimpan." }, { status: 400 });
  return NextResponse.json({ settings: data });
}
