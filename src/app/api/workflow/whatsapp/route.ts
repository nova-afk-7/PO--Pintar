import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";

const orderStatusSchema = z.enum([
  "terkonfirmasi",
  "sedang_diproduksi",
  "siap_diambil",
  "selesai",
  "ditolak",
  "dibatalkan",
]);

const postSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("prepare_status"),
    order_ids: z.array(z.string().min(1).max(80)).min(1).max(100),
    target_status: orderStatusSchema,
    reason: z.string().trim().max(500).optional(),
  }),
  z.object({
    mode: z.literal("prepare_notice"),
    po_id: z.string().uuid(),
    event_type: z.enum(["jadwal_berubah", "bahan_kurang"]),
    reason: z.string().trim().min(3).max(500),
    new_pickup_date: z.iso.date().optional(),
  }),
]);

const patchSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("decide"),
    id: z.string().uuid(),
    decision: z.enum(["approve", "reject"]),
    note: z.string().trim().max(500).optional(),
  }),
  z.object({
    mode: z.literal("edit_message"),
    id: z.string().uuid(),
    message: z.string().trim().min(5).max(2000),
  }),
  z.object({
    mode: z.literal("open"),
    id: z.string().uuid(),
  }),
  z.object({
    mode: z.literal("record_result"),
    id: z.string().uuid(),
    result: z.enum(["terkirim_manual", "gagal"]),
    note: z.string().trim().max(500).optional(),
  }),
  z.object({
    mode: z.literal("retry"),
    id: z.string().uuid(),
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
  if (!match) {
    return { error: NextResponse.json({ error: "Anda harus masuk sebagai penjual." }, { status: 401 }) };
  }
  const supabase = getSupabase(match[1]);
  if (!supabase) {
    return { error: NextResponse.json({ error: "Konfigurasi Supabase belum tersedia." }, { status: 503 }) };
  }
  const { data, error } = await supabase.auth.getUser(match[1]);
  if (error || !data.user) {
    return { error: NextResponse.json({ error: "Sesi masuk tidak valid." }, { status: 401 }) };
  }
  return { supabase };
}

function databaseError(error: { code?: string; message?: string }) {
  const status = error.code === "P0002" ? 404
    : error.code === "P0001" ? 409
    : error.code === "22023" ? 400
    : 500;
  const message = error.message?.includes("PENDING_WHATSAPP_MESSAGE")
    ? "Selesaikan atau catat pesan WhatsApp sebelumnya sebelum mengubah status pesanan."
    : error.message?.includes("INVALID_ORDER_STATUS_TRANSITION")
      ? "Perubahan status tidak sesuai urutan yang diizinkan."
      : error.message?.includes("INVALID_PICKUP_DATE")
        ? "Tanggal pengambilan harus berada dalam periode PO."
        : "Permintaan gagal diproses. Muat ulang data dan periksa status terbaru.";
  return NextResponse.json({ error: message }, { status });
}

export async function GET(request: Request) {
  const auth = await authenticated(request);
  if ("error" in auth) return auth.error;
  const [approvals, outbox, events] = await Promise.all([
    auth.supabase.rpc("workflow_list_whatsapp_approvals"),
    auth.supabase.rpc("workflow_list_whatsapp_outbox"),
    auth.supabase.rpc("workflow_list_whatsapp_events"),
  ]);
  if (approvals.error || outbox.error || events.error) {
    return NextResponse.json({
      error: "Data WhatsApp belum dapat dimuat. Pastikan migrasi whatsapp_notifications.sql sudah dijalankan.",
    }, { status: 500 });
  }
  return NextResponse.json({
    approvals: approvals.data ?? [],
    outbox: outbox.data ?? [],
    events: events.data ?? [],
  });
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
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Data persiapan pesan tidak valid." }, { status: 400 });

  const instruction = parsed.data.mode === "prepare_status"
    ? `Siapkan perubahan status pesanan menjadi ${parsed.data.target_status}`
    : `Siapkan kabar ${parsed.data.event_type} untuk periode PO`;
  const { data: runId, error: runError } = await auth.supabase.rpc("workflow_create_run", {
    p_instruction: instruction,
  });
  if (runError || !runId) {
    return NextResponse.json({ error: "Workflow belum tersedia. Pastikan migrasi workflow.sql telah dijalankan." }, { status: 503 });
  }

  const prepared = parsed.data.mode === "prepare_status"
    ? await auth.supabase.rpc("workflow_prepare_order_status_change", {
        p_run_id: runId,
        p_order_ids: parsed.data.order_ids,
        p_target_status: parsed.data.target_status,
        p_reason: parsed.data.reason ?? null,
      })
    : await auth.supabase.rpc("workflow_prepare_po_notice", {
        p_run_id: runId,
        p_po_id: parsed.data.po_id,
        p_event_type: parsed.data.event_type,
        p_reason: parsed.data.reason,
        p_new_pickup_date: parsed.data.new_pickup_date ?? null,
      });

  if (prepared.error) {
    const { error: finishError } = await auth.supabase.rpc("workflow_finish_run", {
      p_run_id: runId,
      p_status: "gagal",
      p_summary: "Persiapan pesan gagal divalidasi.",
      p_plan: [instruction],
    });
    if (finishError) {
      return NextResponse.json({
        error: "Persiapan gagal dan status workflow tidak dapat dicatat. Periksa log aktivitas.",
      }, { status: 500 });
    }
    return databaseError(prepared.error);
  }

  const { error: finishError } = await auth.supabase.rpc("workflow_finish_run", {
    p_run_id: runId,
    p_status: "menunggu_persetujuan",
    p_summary: "Perubahan dan pesan disiapkan untuk ditinjau penjual.",
    p_plan: [instruction, "Menunggu keputusan penjual sebelum status atau pesan diproses."],
  });
  if (finishError) {
    return NextResponse.json({
      error: "Persiapan berhasil dibuat, tetapi ringkasan workflow gagal disimpan. Periksa antrean persetujuan.",
      prepared: prepared.data,
    }, { status: 500 });
  }
  return NextResponse.json({ run_id: runId, ...prepared.data });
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
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Permintaan WhatsApp tidak valid." }, { status: 400 });

  if (parsed.data.mode === "decide") {
    const { data, error } = await auth.supabase.rpc("workflow_decide_whatsapp_approval", {
      p_approval_id: parsed.data.id,
      p_decision: parsed.data.decision,
      p_note: parsed.data.note ?? null,
    });
    return error ? databaseError(error) : NextResponse.json({ approval: data });
  }
  if (parsed.data.mode === "edit_message") {
    const { data, error } = await auth.supabase.rpc("workflow_edit_whatsapp_approval", {
      p_approval_id: parsed.data.id,
      p_message: parsed.data.message,
    });
    return error ? databaseError(error) : NextResponse.json({ approval: data });
  }
  if (parsed.data.mode === "retry") {
    const { data, error } = await auth.supabase.rpc("workflow_retry_whatsapp", {
      p_outbox_id: parsed.data.id,
    });
    return error ? databaseError(error) : NextResponse.json({ outbox: data });
  }
  if (parsed.data.mode === "record_result") {
    const { data, error } = await auth.supabase.rpc("workflow_record_whatsapp_result", {
      p_outbox_id: parsed.data.id,
      p_result: parsed.data.result,
      p_note: parsed.data.note ?? null,
    });
    return error ? databaseError(error) : NextResponse.json({ outbox: data });
  }

  const { data: rows, error: listError } = await auth.supabase.rpc("workflow_list_whatsapp_outbox");
  if (listError) return databaseError(listError);
  const outbox = (rows ?? []).find((row: { id?: string }) => row.id === parsed.data.id);
  if (!outbox || typeof outbox.recipient_phone !== "string" || typeof outbox.message !== "string") {
    return NextResponse.json({ error: "Pesan tidak ditemukan." }, { status: 404 });
  }
  const phone = outbox.recipient_phone.replace(/\D/g, "").replace(/^0/, "62");
  if (!/^62\d{8,13}$/.test(phone)) {
    return NextResponse.json({ error: "Nomor WhatsApp tidak valid." }, { status: 400 });
  }
  const { data, error } = await auth.supabase.rpc("workflow_start_whatsapp_attempt", {
    p_outbox_id: parsed.data.id,
  });
  if (error) return databaseError(error);
  if (data?.status !== "sedang_dikirim") {
    return NextResponse.json({ outbox: data }, { status: 409 });
  }
  return NextResponse.json({
    outbox: data,
    whatsapp_url: `https://wa.me/${phone}?text=${encodeURIComponent(outbox.message)}`,
  });
}
