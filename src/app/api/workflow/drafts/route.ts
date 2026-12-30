import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";

const editSchema = z.object({
  draft_id: z.string().uuid(),
  customer_name: z.string().trim().min(2).max(100),
  whatsapp: z.string().trim().regex(/^08\d{8,12}$/),
  pickup_date: z.iso.date(),
  items: z.array(z.object({
    menu_id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60),
    quantity: z.number().int().min(1).max(40),
  })).min(1).max(30),
  note: z.string().trim().max(500).nullable(),
  whatsapp_opt_in: z.boolean().default(false),
});
const convertSchema = z.object({ draft_id: z.string().uuid() });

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
  const { data, error } = await auth.supabase.rpc("workflow_list_chat_drafts");
  if (error) return NextResponse.json({ error: "Draf chat tidak dapat dimuat." }, { status: 500 });
  return NextResponse.json({ drafts: data ?? [] });
}

export async function PATCH(request: Request) {
  const auth = await authenticated(request);
  if ("error" in auth) return auth.error;
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
  }
  const parsed = editSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Data draf belum lengkap atau tidak valid." }, { status: 400 });
  const { data, error } = await auth.supabase.rpc("workflow_update_chat_draft_with_consent", {
    p_draft_id: parsed.data.draft_id,
    p_customer_name: parsed.data.customer_name,
    p_whatsapp: parsed.data.whatsapp,
    p_pickup_date: parsed.data.pickup_date,
    p_items: parsed.data.items,
    p_note: parsed.data.note,
    p_review_flags: [],
    p_whatsapp_opt_in: parsed.data.whatsapp_opt_in,
  });
  if (error) return NextResponse.json({ error: "Draf tidak dapat disimpan. Periksa kembali isinya." }, { status: 400 });
  return NextResponse.json({ draft_id: data, status: "siap" });
}

export async function POST(request: Request) {
  const auth = await authenticated(request);
  if ("error" in auth) return auth.error;
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
  }
  const parsed = convertSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Draf tidak valid." }, { status: 400 });
  const orderId = `PO-${randomBytes(3).toString("hex").toUpperCase()}`;
  const statusToken = randomBytes(16).toString("hex");
  const { data, error } = await auth.supabase.rpc("workflow_convert_chat_draft_with_consent", {
    p_draft_id: parsed.data.draft_id,
    p_order_id: orderId,
    p_status_token: statusToken,
  });
  if (error) {
    const status = error.message.includes("QUOTA_EXCEEDED") ? 409 : error.code === "P0002" ? 404 : 400;
    return NextResponse.json({ error: "Draf belum dapat dijadikan pesanan. Periksa kuota dan data draf." }, { status });
  }
  return NextResponse.json({ order: data });
}
