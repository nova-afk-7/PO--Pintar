import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";

const createSchema = z.object({
  menu_code: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60),
  ingredient_id: z.string().uuid(),
  quantity_per_unit: z.number().positive().max(1_000_000_000),
});
const componentSchema = z.object({
  package_code: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60),
  component_code: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60),
  quantity: z.number().positive().max(1_000_000_000),
}).refine((value) => value.package_code !== value.component_code, "Paket dan komponen harus berbeda.");
const deleteSchema = z.union([
  z.object({ recipe_id: z.string().uuid() }),
  z.object({ component_id: z.string().uuid() }),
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
  if (contextError || inventoryError) return NextResponse.json({ error: "Resep dan daftar bahan belum dapat dimuat." }, { status: 500 });
  return NextResponse.json({
    recipes: context.recipes ?? [],
    components: context.components ?? [],
    ingredients: (inventory ?? []).map((item: Record<string, unknown>) => ({
      id: item.id, name: item.nama, unit: item.satuan,
    })),
    menus: (context.menus ?? []).map((menu: Record<string, unknown>) => ({
      code: String(menu.code),
      name: String(menu.name),
      type: String(menu.type),
      active: Boolean(menu.active),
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
  if (typeof body === "object" && body !== null && "package_code" in body) {
    const parsedComponent = componentSchema.safeParse(body);
    if (!parsedComponent.success) return NextResponse.json({ error: "Komposisi paket tidak valid." }, { status: 400 });
    const { data, error } = await auth.supabase.rpc("workflow_save_menu_component", {
      p_package_code: parsedComponent.data.package_code,
      p_component_code: parsedComponent.data.component_code,
      p_quantity: parsedComponent.data.quantity,
    });
    if (error) return NextResponse.json({ error: "Komponen paket tidak dapat disimpan. Periksa resep paket dan susunan paket." }, { status: 400 });
    return NextResponse.json({ component_id: data });
  }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Komposisi resep tidak valid." }, { status: 400 });
  const { data, error } = await auth.supabase.rpc("workflow_save_recipe", {
    p_menu_code: parsed.data.menu_code,
    p_ingredient_id: parsed.data.ingredient_id,
    p_quantity_per_unit: parsed.data.quantity_per_unit,
  });
  if (error) return NextResponse.json({ error: "Resep tidak dapat disimpan. Pastikan bahan terdaftar." }, { status: 400 });
  return NextResponse.json({ recipe_id: data });
}

export async function DELETE(request: Request) {
  const auth = await authenticated(request);
  if ("error" in auth) return auth.error;
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
  }
  const parsed = deleteSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Resep tidak valid." }, { status: 400 });
  const { error } = "component_id" in parsed.data
    ? await auth.supabase.rpc("workflow_remove_menu_component", { p_component_id: parsed.data.component_id })
    : await auth.supabase.rpc("workflow_remove_recipe", { p_recipe_id: parsed.data.recipe_id });
  if (error) return NextResponse.json({ error: "Resep tidak dapat dihapus." }, { status: 404 });
  return NextResponse.json({ deleted: true });
}
