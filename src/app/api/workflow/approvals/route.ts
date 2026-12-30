import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";

const approvalRequestSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("decide"),
    id: z.string().uuid(),
    decision: z.enum(["approve", "reject"]),
    note: z.string().trim().max(500).optional(),
  }),
  z.object({
    mode: z.literal("edit"),
    id: z.string().uuid(),
    arguments: z.record(z.string(), z.unknown()),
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
  const { data, error } = await auth.supabase.rpc("workflow_list_approvals");
  if (error) return NextResponse.json({ error: "Antrean persetujuan tidak dapat dimuat." }, { status: 500 });
  return NextResponse.json({ approvals: data ?? [] });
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
  const parsed = approvalRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Permintaan persetujuan tidak valid." }, { status: 400 });

  if (parsed.data.mode === "edit") {
    const { data, error } = await auth.supabase.rpc("workflow_edit_approval", {
      p_approval_id: parsed.data.id,
      p_arguments: parsed.data.arguments,
    });
    if (error) {
      const status = error.code === "P0002" ? 404 : error.code === "P0001" ? 409 : 400;
      return NextResponse.json({ error: "Perubahan proposal ditolak. Periksa data dan status terkini." }, { status });
    }
    return NextResponse.json({ approval: data });
  }

  const { data, error } = await auth.supabase.rpc("workflow_decide_approval", {
    p_approval_id: parsed.data.id,
    p_decision: parsed.data.decision,
    p_note: parsed.data.note ?? null,
  });
  if (error) {
    const status = error.code === "P0002" ? 404 : error.code === "P0001" ? 409 : 400;
    return NextResponse.json({ error: "Persetujuan gagal diproses. Muat ulang antrean dan periksa status terbaru." }, { status });
  }
  return NextResponse.json({ approval: data });
}
