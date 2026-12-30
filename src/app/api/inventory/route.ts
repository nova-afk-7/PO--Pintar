import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

const ingredientSchema = z.object({
  action: z.literal("create"),
  name: z.string().trim().min(2).max(100),
  unit: z.string().trim().min(1).max(20),
  package_factor: z.number().positive().max(1_000_000).optional(),
  minimum_stock: z.number().min(0).max(1_000_000_000),
});

const receiveSchema = z.object({
  action: z.literal("receive"),
  ingredient_id: z.string().uuid(),
  quantity: z.number().positive().max(1_000_000_000),
  supplier_name: z.string().trim().max(100).optional(),
  received_date: z.iso.date(),
  expiry_date: z.iso.date().nullable(),
  note: z.string().trim().max(250).optional(),
});

const consumeSchema = z.object({
  action: z.literal("consume"),
  ingredient_id: z.string().uuid(),
  quantity: z.number().positive().max(1_000_000_000),
  reason: z.enum(["produksi", "rusak", "penyesuaian"]),
  note: z.string().trim().max(250).optional(),
});

const createOrReceiveSchema = z.discriminatedUnion("action", [
  ingredientSchema,
  receiveSchema,
  consumeSchema,
]);

const updateSchema = z.object({
  ingredient_id: z.string().uuid(),
  name: z.string().trim().min(2).max(100),
  unit: z.string().trim().min(1).max(20),
  package_factor: z.number().positive().max(1_000_000).optional(),
  minimum_stock: z.number().min(0).max(1_000_000_000),
});

function getSupabase(accessToken: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;

  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

async function getAuthenticatedSupabase(request: Request) {
  const match = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return {
      error: NextResponse.json(
        { error: "Anda harus masuk sebagai penjual." },
        { status: 401 },
      ),
    };
  }

  const supabase = getSupabase(match[1]);
  if (!supabase) {
    return {
      error: NextResponse.json(
        { error: "Konfigurasi Supabase belum tersedia." },
        { status: 503 },
      ),
    };
  }

  const { data, error } = await supabase.auth.getUser(match[1]);
  if (error || !data.user) {
    return {
      error: NextResponse.json(
        { error: "Sesi masuk tidak valid. Silakan masuk kembali." },
        { status: 401 },
      ),
    };
  }

  return { supabase };
}

function databaseError(error: { code?: string; message: string }) {
  if (
    error.code === "PGRST202" ||
    error.message.includes("Could not find the function")
  ) {
    return NextResponse.json(
      { error: "Database stok belum disiapkan. Jalankan supabase/inventory.sql di Supabase SQL Editor." },
      { status: 503 },
    );
  }
  if (error.code === "P0002" || error.message.includes("INGREDIENT_NOT_FOUND")) {
    return NextResponse.json({ error: "Bahan tidak ditemukan." }, { status: 404 });
  }
  if (error.message.includes("INSUFFICIENT_STOCK")) {
    return NextResponse.json(
      { error: "Stok layak pakai tidak mencukupi untuk jumlah tersebut." },
      { status: 409 },
    );
  }
  if (error.code === "22023" || error.message.includes("INVALID_")) {
    return NextResponse.json(
      { error: "Data stok tidak valid. Periksa kembali isian Anda." },
      { status: 400 },
    );
  }
  if (error.code === "42501" || error.message.includes("AUTH_REQUIRED")) {
    return NextResponse.json(
      { error: "Sesi masuk tidak valid. Silakan masuk kembali." },
      { status: 401 },
    );
  }
  return NextResponse.json(
    { error: "Data stok tidak dapat diproses. Coba lagi." },
    { status: 500 },
  );
}

export async function GET(request: Request) {
  const auth = await getAuthenticatedSupabase(request);
  if ("error" in auth) return auth.error;

  const [{ data, error }, { data: unitData, error: unitError }] = await Promise.all([
    auth.supabase.rpc("get_inventory"),
    auth.supabase.rpc("get_inventory_units"),
  ]);
  if (error) return databaseError(error);
  if (unitError) {
    return NextResponse.json(
      { error: "Metadata satuan bahan belum tersedia. Jalankan migrasi satuan stok." },
      { status: 503 },
    );
  }
  const units = Array.isArray(unitData)
    ? new Map(unitData.map((row: Record<string, unknown>) => [String(row.id), row]))
    : new Map();
  const ingredients = (data ?? []).map((ingredient: Record<string, unknown>) => ({
    ...ingredient,
    ...Object.fromEntries(
      Object.entries(units.get(String(ingredient.id)) ?? {}).filter(([key]) => key !== "id"),
    ),
  }));
  return NextResponse.json({ ingredients });
}

export async function POST(request: Request) {
  const auth = await getAuthenticatedSupabase(request);
  if ("error" in auth) return auth.error;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
  }

  const parsed = createOrReceiveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Data stok tidak valid.", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  if (parsed.data.action === "create") {
    const unit = parsed.data.unit.trim().toLowerCase();
    const family = ["kg", "kilogram", "g", "gram", "gram(g)"].includes(unit)
      ? "g"
      : ["l", "liter", "lt", "ml", "mililiter"].includes(unit)
        ? "ml"
        : "pcs";
    const displayUnit = ["kg", "kilogram"].includes(unit)
      ? "kg"
      : ["l", "liter", "lt"].includes(unit)
        ? "l"
        : unit;
    const factor = parsed.data.package_factor ?? (
      family === "g" && displayUnit === "kg"
      ? 1000
      : family === "ml" && displayUnit === "l"
        ? 1000
        : family === "pcs"
          ? 1
          : 1
    );
    const { data, error } = await auth.supabase.rpc(
      "create_inventory_ingredient_v2",
      {
        p_nama: parsed.data.name,
        p_satuan_dasar: family,
        p_satuan_tampilan: displayUnit,
        p_faktor_kemas: factor,
        p_minimum_stok: parsed.data.minimum_stock,
      },
    );
    if (error) return databaseError(error);
    return NextResponse.json({ id: data }, { status: 201 });
  }

  if (parsed.data.action === "receive") {
    const { data, error } = await auth.supabase.rpc("receive_inventory_batch", {
      p_bahan_id: parsed.data.ingredient_id,
      p_jumlah: parsed.data.quantity,
      p_nama_pemasok: parsed.data.supplier_name ?? "",
      p_tanggal_masuk: parsed.data.received_date,
      p_tanggal_kedaluwarsa: parsed.data.expiry_date,
      p_catatan: parsed.data.note ?? "",
    });
    if (error) return databaseError(error);
    return NextResponse.json({ batch_id: data }, { status: 201 });
  }

  const { data, error } = await auth.supabase.rpc("consume_inventory_stock", {
    p_bahan_id: parsed.data.ingredient_id,
    p_jumlah: parsed.data.quantity,
    p_alasan: parsed.data.reason,
    p_catatan: parsed.data.note ?? "",
  });
  if (error) return databaseError(error);
  return NextResponse.json({ quantity_remaining: data });
}

export async function PATCH(request: Request) {
  const auth = await getAuthenticatedSupabase(request);
  if ("error" in auth) return auth.error;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
  }

  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Data bahan tidak valid.", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const unit = parsed.data.unit.trim().toLowerCase();
  const displayUnit = ["kg", "kilogram"].includes(unit)
    ? "kg"
    : ["l", "liter", "lt"].includes(unit)
      ? "l"
      : unit;
  const factor = parsed.data.package_factor ?? (
    ["kg", "kilogram"].includes(unit)
      ? 1000
      : ["l", "liter", "lt"].includes(unit)
        ? 1000
        : 1
  );
  const { data, error } = await auth.supabase.rpc(
    "update_inventory_ingredient_v2",
    {
      p_id: parsed.data.ingredient_id,
      p_nama: parsed.data.name,
      p_satuan_tampilan: displayUnit,
      p_faktor_kemas: factor,
      p_minimum_stok: parsed.data.minimum_stock,
    },
  );
  if (error) return databaseError(error);
  return NextResponse.json({ id: data });
}
