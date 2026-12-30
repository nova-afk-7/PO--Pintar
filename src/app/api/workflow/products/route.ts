import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";

const productSchema = z.object({
  id: z.string().uuid().nullable(),
  code: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).nullable(),
  price: z.number().int().min(1).max(1_000_000_000),
  capacity: z.number().int().min(1).max(100_000),
  type: z.enum(["satuan", "paket"]),
  image_url: z.union([z.url(), z.literal("")]).nullable()
    .refine((value) => value === null || value === "" || /^https?:\/\//i.test(value)),
  active: z.boolean(),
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
  const { data, error } = await auth.supabase.rpc("workflow_list_menu_products");
  if (error) {
    return NextResponse.json({ error: "Menu belum dapat dimuat. Pastikan migrasi supabase/workflow.sql sudah dijalankan." }, { status: 503 });
  }
  return NextResponse.json({ products: data ?? [] }, { headers: { "Cache-Control": "no-store" } });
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
  const parsed = productSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Data menu tidak valid." }, { status: 400 });
  const { data, error } = await auth.supabase.rpc("workflow_save_menu_product", {
    p_id: parsed.data.id,
    p_code: parsed.data.code,
    p_name: parsed.data.name,
    p_description: parsed.data.description,
    p_price: parsed.data.price,
    p_capacity: parsed.data.capacity,
    p_type: parsed.data.type,
    p_image_url: parsed.data.image_url,
    p_active: parsed.data.active,
  });
  if (error) {
    if (error.code === "23505") return NextResponse.json({ error: "Kode menu sudah dipakai. Gunakan nama yang berbeda." }, { status: 409 });
    if (error.code === "P0002") return NextResponse.json({ error: "Menu tidak ditemukan." }, { status: 404 });
    if (error.code === "22023") return NextResponse.json({ error: "Data menu atau kode menu tidak valid." }, { status: 400 });
    return NextResponse.json({ error: "Menu tidak dapat disimpan." }, { status: 500 });
  }
  return NextResponse.json({ id: data }, { status: parsed.data.id ? 200 : 201 });
}
