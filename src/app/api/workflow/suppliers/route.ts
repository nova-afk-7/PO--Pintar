import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";

const requestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save"),
    supplier_id: z.string().uuid().optional(),
    name: z.string().trim().min(2).max(100),
    contact: z.string().trim().max(100).nullable(),
  }),
  z.object({
    action: z.literal("assign"),
    ingredient_id: z.string().uuid(),
    supplier_id: z.string().uuid().nullable(),
  }),
  z.object({
    action: z.literal("delete"),
    supplier_id: z.string().uuid(),
  }),
]);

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
  const [{ data: context, error: contextError }, { data: inventory, error: inventoryError }] = await Promise.all([
    auth.supabase.rpc("workflow_get_procurement_context"),
    auth.supabase.rpc("get_inventory"),
  ]);
  if (contextError || inventoryError) return NextResponse.json({ error: "Data pemasok dan bahan tidak dapat dimuat." }, { status: 500 });
  return NextResponse.json({
    suppliers: context.suppliers ?? [],
    ingredients: (inventory ?? []).map((item: Record<string, unknown>) => ({
      id: item.id,
      name: item.nama,
      unit: item.satuan,
      supplier_id: context.ingredients?.find((row: Record<string, unknown>) => row.id === item.id)?.supplier_id ?? null,
    })),
  });
}

export async function POST(request: Request) {
  const auth = await authenticated(request);
  if ("error" in auth) return auth.error;
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Data pemasok tidak valid." }, { status: 400 });

  if (parsed.data.action === "save") {
    const { data, error } = parsed.data.supplier_id
      ? await auth.supabase.rpc("workflow_update_supplier", {
          p_supplier_id: parsed.data.supplier_id,
          p_name: parsed.data.name,
          p_contact: parsed.data.contact,
        })
      : await auth.supabase.rpc("workflow_save_supplier", {
          p_name: parsed.data.name,
          p_contact: parsed.data.contact,
        });
    if (error) return NextResponse.json({ error: "Pemasok tidak dapat disimpan." }, { status: 400 });
    return NextResponse.json({ supplier_id: data });
  }
  if (parsed.data.action === "delete") {
    const { error } = await auth.supabase.rpc("workflow_remove_supplier", {
      p_supplier_id: parsed.data.supplier_id,
    });
    if (error) return NextResponse.json({ error: "Pemasok tidak dapat dihapus." }, { status: 400 });
    return NextResponse.json({ supplier_id: parsed.data.supplier_id });
  }

  const { data, error } = await auth.supabase.rpc("workflow_assign_ingredient_supplier", {
    p_ingredient_id: parsed.data.ingredient_id,
    p_supplier_id: parsed.data.supplier_id,
  });
  if (error) return NextResponse.json({ error: "Pemasok tidak dapat dihubungkan ke bahan." }, { status: 400 });
  return NextResponse.json({ ingredient_id: data });
}
