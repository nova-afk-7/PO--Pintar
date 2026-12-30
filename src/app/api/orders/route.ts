import { NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

const orderSchema = z.object({
  customer_name: z.string().trim().min(2).max(100),
  whatsapp: z.string().trim().regex(/^08\d{8,12}$/),
  whatsapp_opt_in: z.boolean().default(false),
  pickup_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  po_id: z.string().uuid(),
  items: z.array(z.object({
    menu_id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60),
    quantity: z.number().int().positive().max(40),
  })).min(1).max(30),
});

const statusSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["draft", "terkonfirmasi"]),
});
const archiveSchema = z.object({ id: z.string().min(1).max(80) });

function getSupabase(accessToken?: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;

  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(accessToken ? { global: { headers: { Authorization: `Bearer ${accessToken}` } } } : {}),
  });
}

async function getAuthenticatedSupabase(request: Request) {
  const authorization = request.headers.get("authorization");
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  if (!match) return { error: "Anda harus masuk sebagai penjual.", status: 401 as const };

  const supabase = getSupabase(match[1]);
  if (!supabase) return { error: "Konfigurasi Supabase belum tersedia.", status: 503 as const };

  const { data, error } = await supabase.auth.getUser(match[1]);
  if (error || !data.user) return { error: "Sesi masuk tidak valid. Silakan masuk kembali.", status: 401 as const };

  return { supabase, user: data.user };
}

function mapDatabaseError(message: string, code?: string) {
  if (message.includes("QUOTA_EXCEEDED:")) {
    return { error: "Jumlah salah satu menu melebihi sisa kuota.", status: 409 };
  }
  if (message.includes("DAILY_CAPACITY_EXCEEDED")) {
    return { error: "Kapasitas produksi untuk tanggal pengambilan tersebut sudah penuh.", status: 409 };
  }
  if (message.includes("INVALID_PO_PERIOD")) {
    return { error: "Tanggal pengambilan harus berada dalam periode pre-order yang masih aktif.", status: 400 };
  }
  if (message.includes("PUBLIC_SHOP_NOT_UNIQUE")) {
    return { error: "Halaman pembeli belum dapat menentukan usaha yang menerima pesanan.", status: 503 };
  }
  if (code === "P0002" || message.includes("ORDER_NOT_FOUND")) {
    return { error: "Pesanan tidak ditemukan.", status: 404 };
  }
  if (message.includes("ORDER_APPROVAL_PENDING")) {
    return { error: "Pesanan masih memiliki persetujuan yang menunggu keputusan.", status: 409 };
  }
  return { error: "Tidak dapat memproses pesanan. Coba lagi.", status: 500 };
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
  }

  const parsed = orderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Data pesanan tidak valid.", details: parsed.error.flatten() }, { status: 400 });
  }

  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "Layanan pesanan belum dikonfigurasi." }, { status: 503 });

  const idempotencyKey = request.headers.get("idempotency-key")?.trim();
  const id = idempotencyKey
    ? `PO-${createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 12).toUpperCase()}`
    : `PO-${randomBytes(3).toString("hex").toUpperCase()}`;
  const statusToken = idempotencyKey
    ? createHash("sha256").update(`token:${idempotencyKey}`).digest("hex").slice(0, 32)
    : randomBytes(16).toString("hex");
  const { error } = await supabase.rpc("create_public_order", {
    p_id: id,
    p_customer_name: parsed.data.customer_name,
    p_whatsapp: parsed.data.whatsapp,
    p_pickup_date: parsed.data.pickup_date,
    p_items: parsed.data.items,
    p_status_token: statusToken,
    p_po_id: parsed.data.po_id,
    p_whatsapp_opt_in: parsed.data.whatsapp_opt_in,
  });

  if (error) {
    if (error.code === "23505" && idempotencyKey) {
      return NextResponse.json({ id, status: "draft", status_token: statusToken }, { status: 200 });
    }
    const mapped = mapDatabaseError(error.message, error.code);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  return NextResponse.json({ id, status: "draft", status_token: statusToken }, { status: 201 });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token");

  if (token !== null) {
    if (!/^[0-9a-f]{32}$/i.test(token)) {
      return NextResponse.json({ error: "Pesanan tidak ditemukan." }, { status: 404 });
    }

    const supabase = getSupabase();
    if (!supabase) return NextResponse.json({ error: "Layanan pesanan belum dikonfigurasi." }, { status: 503 });
    const { data, error } = await supabase.rpc("get_public_order_status", { p_token: token });
    if (error) {
      return NextResponse.json({ error: "Tidak dapat memeriksa status pesanan." }, { status: 500 });
    }
    if (!data?.length) return NextResponse.json({ error: "Pesanan tidak ditemukan." }, { status: 404 });
    return NextResponse.json(data[0]);
  }

  const auth = await getAuthenticatedSupabase(request);
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const { data, error } = await auth.supabase.rpc("list_public_orders");
  if (error) return NextResponse.json({ error: "Tidak dapat memuat pesanan." }, { status: 500 });
  const orders = [];
  for (const order of data ?? []) {
    let payment_proof_signed_url: string | null = null;
    if (order.payment_proof_path) {
      const { data: signedData, error: signedError } = await auth.supabase.storage
        .from("payment-proofs")
        .createSignedUrl(order.payment_proof_path, 600);
      if (signedError || !signedData?.signedUrl) {
        console.error("Payment proof signed URL creation failed:", signedError?.message ?? "No URL returned");
        return NextResponse.json({ error: "Bukti pembayaran belum dapat dibuka." }, { status: 503 });
      }
      payment_proof_signed_url = signedData.signedUrl;
    }
    orders.push({ ...order, payment_proof_signed_url });
  }
  return NextResponse.json({ orders });
}

export async function PATCH(request: Request) {
  const auth = await getAuthenticatedSupabase(request);
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
  }

  const parsed = statusSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Data status tidak valid." }, { status: 400 });

  if (parsed.data.status === "terkonfirmasi") {
    const { data: orders, error: listError } = await auth.supabase.rpc("list_public_orders");
    if (listError) return NextResponse.json({ error: "Pesanan tidak dapat diperiksa." }, { status: 500 });
    const order = (orders ?? []).find((row: { id: string; status: string }) =>
      row.id === parsed.data.id && row.status === "draft"
    );
    if (!order) return NextResponse.json({ error: "Pesanan tidak ditemukan atau sudah berubah status." }, { status: 409 });

    const { data: runId, error: runError } = await auth.supabase.rpc("workflow_create_run", {
      p_instruction: `Siapkan persetujuan untuk mengonfirmasi pesanan ${parsed.data.id}`,
    });
    if (runError || !runId) return NextResponse.json({ error: "Persetujuan belum dapat disiapkan." }, { status: 503 });
    const { data: actionId, error: actionError } = await auth.supabase.rpc("workflow_log_action", {
      p_run_id: runId,
      p_name: "siapkan_persetujuan_pesanan",
      p_arguments: { order_ids: [parsed.data.id] },
      p_output: { status: "menunggu_persetujuan" },
      p_tier: 2,
      p_status: "menunggu_persetujuan",
      p_error: null,
    });
    if (actionError || !actionId) return NextResponse.json({ error: "Persetujuan belum dapat disiapkan." }, { status: 503 });
    const { data: approvalId, error: approvalError } = await auth.supabase.rpc("workflow_queue_approval", {
      p_run_id: runId,
      p_action_id: actionId,
      p_action: "confirm_orders",
      p_arguments: { order_ids: [parsed.data.id] },
      p_impact: {
        order_count: 1,
        customer_name: order.customer_name,
        note: "Status pesanan berubah setelah disetujui. Pesan WhatsApp tidak dikirim otomatis.",
      },
    });
    if (approvalError || !approvalId) return NextResponse.json({ error: "Persetujuan belum dapat disiapkan." }, { status: 503 });
    const { error: finishError } = await auth.supabase.rpc("workflow_finish_run", {
      p_run_id: runId,
      p_status: "menunggu_persetujuan",
      p_summary: "Menunggu persetujuan konfirmasi pesanan.",
      p_plan: ["Konfirmasi pesanan disiapkan untuk ditinjau penjual."],
    });
    if (finishError) return NextResponse.json({ error: "Persetujuan dibuat, tetapi status workflow belum diperbarui." }, { status: 500 });
    return NextResponse.json({ id: parsed.data.id, status: "menunggu_persetujuan", approval_id: approvalId });
  }

  const { data, error } = await auth.supabase.rpc("update_public_order_status", {
    p_id: parsed.data.id,
    p_status: parsed.data.status,
  });
  if (error) {
    const mapped = mapDatabaseError(error.message, error.code);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }
  return NextResponse.json(data[0]);
}

export async function DELETE(request: Request) {
  const auth = await getAuthenticatedSupabase(request);
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
  }

  const parsed = archiveSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "ID pesanan tidak valid." }, { status: 400 });

  const { data, error } = await auth.supabase.rpc("workflow_archive_public_order", {
    p_id: parsed.data.id,
  });
  if (error) {
    const mapped = mapDatabaseError(error.message, error.code);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }
  return NextResponse.json(data);
}
