import { GoogleGenAI, type Content, type FunctionDeclaration } from "@google/genai";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  calculateMaterialNeeds,
  type MenuComponent,
  type OrderSummary,
  type Recipe,
  type StockIngredient,
} from "@/lib/procurement";
import { buildProductionSchedule, type ScheduleOrder, type SchedulePeriod } from "@/lib/production-schedule";

const requestSchema = z.object({
  instruction: z.string().trim().min(3).max(2000),
  chat_text: z.string().max(4000).optional(),
  source_type: z.enum(["chat", "nota"]).default("chat"),
});

const schemas = {
  recap: z.object({ period: z.enum(["semua", "minggu_ini"]).default("semua") }),
  stock: z.object({}),
  materials: z.object({ production_date: z.iso.date() }),
  chatDraft: z.object({
    customer_name: z.string().trim().max(100).nullable(),
    whatsapp: z.string().trim().max(20).nullable(),
    pickup_date: z.iso.date().nullable(),
    items: z.array(z.object({
      menu_id: z.string().trim().min(1).max(60),
      quantity: z.number().int().positive().max(40).nullable(),
    })).max(30),
    note: z.string().trim().max(500).nullable(),
    review_flags: z.array(z.string().trim().min(1).max(200)).max(20),
    original_text: z.string().trim().min(1).max(4000),
  }),
  confirm: z.object({ order_ids: z.array(z.string().min(1).max(80)).min(1).max(100) }),
  purchase: z.object({ production_date: z.iso.date() }),
  receive: z.object({
    items: z.array(z.object({
      ingredient_id: z.string().uuid(),
      quantity: z.number().positive().max(1_000_000_000),
      supplier_name: z.string().trim().max(100),
      received_date: z.iso.date(),
      expiry_date: z.iso.date().nullable(),
      note: z.string().trim().max(250).nullable(),
    })).min(1).max(50),
    purchase_id: z.string().uuid().nullable().optional(),
  }),
  closePo: z.object({ po_id: z.string().uuid() }),
  orderStatus: z.object({
    order_ids: z.array(z.string().min(1).max(80)).min(1).max(100),
    target_status: z.enum(["terkonfirmasi", "sedang_diproduksi", "siap_diambil", "selesai", "ditolak", "dibatalkan"]),
    reason: z.string().trim().max(500).optional(),
  }),
  poNotice: z.object({
    po_id: z.string().uuid(),
    event_type: z.enum(["jadwal_berubah", "bahan_kurang"]),
    reason: z.string().trim().min(3).max(500),
    new_pickup_date: z.iso.date().optional(),
  }),
  activePos: z.object({}),
  schedule: z.object({
    start_date: z.iso.date().optional(),
    end_date: z.iso.date().optional(),
  }),
};

const tools: FunctionDeclaration[] = [
  {
    name: "rekap_pesanan",
    description: "Baca dan rekap pesanan milik penjual yang sedang masuk.",
    parametersJsonSchema: { type: "object", properties: { period: { type: "string", enum: ["semua", "minggu_ini"] } }, additionalProperties: false },
  },
  {
    name: "cek_stok_bahan",
    description: "Baca stok bahan dan batch yang masih berlaku.",
    parametersJsonSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "hitung_kebutuhan_bahan",
    description: "Hitung bahan berdasarkan pesanan, resep, paket, dan stok. Hasil dihitung kode, bukan AI.",
    parametersJsonSchema: { type: "object", properties: { production_date: { type: "string", description: "Tanggal produksi YYYY-MM-DD" } }, required: ["production_date"], additionalProperties: false },
  },
  {
    name: "simpan_draf_pesanan_chat",
    description: "Simpan hasil ekstraksi chat penjual sebagai draf. Isi null/flags untuk data yang tidak jelas; jangan menebak.",
    parametersJsonSchema: {
      type: "object", properties: {
        customer_name: { type: ["string", "null"] }, whatsapp: { type: ["string", "null"] },
        pickup_date: { type: ["string", "null"], description: "YYYY-MM-DD jika jelas" },
        items: { type: "array", items: { type: "object", properties: { menu_id: { type: "string" }, quantity: { type: ["integer", "null"] } }, required: ["menu_id", "quantity"], additionalProperties: false } },
        note: { type: ["string", "null"] }, review_flags: { type: "array", items: { type: "string" } },
        original_text: { type: "string" },
      }, required: ["customer_name", "whatsapp", "pickup_date", "items", "note", "review_flags", "original_text"], additionalProperties: false,
    },
  },
  {
    name: "siapkan_persetujuan_pesanan",
    description: "Siapkan konfirmasi draf pesanan; tidak mengirim pesan dan tidak mengubah status sebelum disetujui.",
    parametersJsonSchema: { type: "object", properties: { order_ids: { type: "array", items: { type: "string" } } }, required: ["order_ids"], additionalProperties: false },
  },
  {
    name: "siapkan_pesanan_pembelian",
    description: "Hitung kekurangan bahan dan buat proposal pembelian terkelompok menurut pemasok untuk persetujuan.",
    parametersJsonSchema: { type: "object", properties: { production_date: { type: "string" } }, required: ["production_date"], additionalProperties: false },
  },
  {
    name: "catat_barang_masuk",
    description: "Siapkan catatan penerimaan barang untuk persetujuan; gunakan hanya data nota yang diberikan penjual.",
    parametersJsonSchema: {
      type: "object", properties: { items: { type: "array", items: { type: "object", properties: {
        ingredient_id: { type: "string" }, quantity: { type: "number" }, supplier_name: { type: "string" },
        received_date: { type: "string" }, expiry_date: { type: ["string", "null"] }, note: { type: ["string", "null"] },
      }, required: ["ingredient_id", "quantity", "supplier_name", "received_date", "expiry_date", "note"], additionalProperties: false } },
        purchase_id: { type: ["string", "null"], description: "ID pembelian yang diterima, jika berasal dari daftar pengadaan." },
      },
      required: ["items"], additionalProperties: false,
    },
  },
  {
    name: "susun_jadwal_produksi",
    description: "Susun rekap kerja harian dari pesanan dan kapasitas PO; pesanan draf ditandai sebagai provisional.",
    parametersJsonSchema: {
      type: "object",
      properties: { start_date: { type: "string", description: "Tanggal mulai YYYY-MM-DD, opsional" }, end_date: { type: "string", description: "Tanggal akhir YYYY-MM-DD, opsional" } },
      additionalProperties: false,
    },
  },
  {
    name: "lihat_po_aktif",
    description: "Daftar periode pre-order aktif milik penjual, termasuk tanggal tutup.",
    parametersJsonSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "siapkan_penutupan_po",
    description: "Siapkan proposal penutupan periode PO; penutupan hanya setelah persetujuan.",
    parametersJsonSchema: { type: "object", properties: { po_id: { type: "string" } }, required: ["po_id"], additionalProperties: false },
  },
  {
    name: "siapkan_perubahan_status_pesanan",
    description: "Siapkan perubahan status pesanan untuk ditinjau penjual. Status divalidasi berurutan; alasan wajib untuk menolak atau membatalkan.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        order_ids: { type: "array", items: { type: "string" } },
        target_status: { type: "string", enum: ["terkonfirmasi", "sedang_diproduksi", "siap_diambil", "selesai", "ditolak", "dibatalkan"] },
        reason: { type: "string" },
      },
      required: ["order_ids", "target_status"],
      additionalProperties: false,
    },
  },
  {
    name: "siapkan_kabar_po",
    description: "Siapkan draf kabar WhatsApp perubahan jadwal atau kendala bahan untuk pembeli di periode PO. Pesan hanya dikirim manual setelah disetujui.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        po_id: { type: "string" },
        event_type: { type: "string", enum: ["jadwal_berubah", "bahan_kurang"] },
        reason: { type: "string" },
        new_pickup_date: { type: "string", description: "YYYY-MM-DD jika jadwal berubah" },
      },
      required: ["po_id", "event_type", "reason"],
      additionalProperties: false,
    },
  },
];

const toolTiers: Record<string, number> = {
  rekap_pesanan: 0,
  cek_stok_bahan: 0,
  hitung_kebutuhan_bahan: 0,
  simpan_draf_pesanan_chat: 1,
  siapkan_persetujuan_pesanan: 2,
  siapkan_pesanan_pembelian: 2,
  catat_barang_masuk: 2,
  siapkan_penutupan_po: 2,
  lihat_po_aktif: 0,
  susun_jadwal_produksi: 0,
  siapkan_perubahan_status_pesanan: 2,
  siapkan_kabar_po: 2,
};

function getSupabase(token: string): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

function dateOnly(value: Date) {
  return value.toISOString().slice(0, 10);
}

async function getOrders(supabase: SupabaseClient): Promise<OrderSummary[]> {
  const { data, error } = await supabase.rpc("list_public_orders");
  if (error) throw new Error("Pesanan tidak dapat dibaca.");
  return (data ?? []).map((order: Record<string, unknown>) => ({
    id: String(order.id),
    status: String(order.status),
    items: Array.isArray(order.items) ? order.items as OrderSummary["items"] : [],
  }));
}

async function getProcurementData(supabase: SupabaseClient) {
  const [{ data: contextData, error: contextError }, { data: inventoryData, error: inventoryError }] =
    await Promise.all([
      supabase.rpc("workflow_get_procurement_context"),
      supabase.rpc("get_inventory"),
    ]);
  if (contextError || inventoryError) throw new Error("Data resep atau stok belum dapat dibaca.");

  const context = contextData as {
    ingredients?: Array<Record<string, unknown>>;
    recipes?: Recipe[];
    components?: MenuComponent[];
    menus?: Array<{ code: string; name: string }>;
  };
  const inventoryRows = (inventoryData ?? []) as Array<Record<string, unknown>>;
  const ingredientInfo = new Map((context.ingredients ?? []).map((row) => [String(row.id), row]));
  const inventory: StockIngredient[] = inventoryRows.map((row) => {
    const info = ingredientInfo.get(String(row.id));
    const rawBatches = Array.isArray(row.batches) ? row.batches as Array<Record<string, unknown>> : [];
    return {
      id: String(row.id),
      nama: String(row.nama),
      satuan: String(row.satuan),
      batches: rawBatches.map((batch) => ({
        quantity: Number(batch.quantity),
        expiry_date: typeof batch.expiry_date === "string" ? batch.expiry_date : null,
      })),
      supplier_id: typeof info?.supplier_id === "string" ? info.supplier_id : null,
      supplier_name: typeof info?.supplier_name === "string" ? info.supplier_name : null,
      supplier_contact: typeof info?.supplier_contact === "string" ? info.supplier_contact : null,
    };
  });
  return {
    inventory,
    recipes: context.recipes ?? [],
    components: context.components ?? [],
  };
}

async function callRpc<T>(
  supabase: SupabaseClient,
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

function summarizeAgentActions(
  actions: Array<{ name: string; status: string; output?: unknown }>,
  menuNames: Record<string, string>,
) {
  const summaries = actions.map((action) => {
    const output = typeof action.output === "object" && action.output !== null
      ? action.output as Record<string, unknown>
      : {};
    if (action.status === "gagal") {
      const error = typeof output.error === "string" ? `: ${output.error}` : ".";
      return `Tidak berhasil menjalankan ${action.name}${error}`;
    }

    if (action.name === "rekap_pesanan") {
      const orders = Array.isArray(output.orders) ? output.orders : [];
      const products = typeof output.products === "object" && output.products !== null
        ? Object.entries(output.products as Record<string, unknown>)
        : [];
      const productSummary = products.length
        ? products.map(([code, quantity]) => `${menuNames[code] ?? code} ${String(quantity)} unit`).join(", ")
        : "belum ada produk";
      return `Rekap ${String(output.order_count ?? orders.length)} pesanan: ${productSummary}.`;
    }

    if (action.name === "hitung_kebutuhan_bahan") {
      const needs = Array.isArray(output.needs) ? output.needs as Array<Record<string, unknown>> : [];
      const shortages = needs.filter((need) => Number(need.shortage) > 0);
      const summary = shortages.length
        ? shortages.map((need) => `${String(need.name)} kurang ${String(need.shortage)} ${String(need.unit)}`).join(", ")
        : "stok layak pakai mencukupi untuk bahan yang memiliki resep";
      const missing = Array.isArray(output.missing_recipes) && output.missing_recipes.length
        ? ` Resep perlu dilengkapi: ${output.missing_recipes.join(", ")}.`
        : "";
      return `Kebutuhan bahan untuk ${String(output.production_date ?? "tanggal produksi yang dipilih")}: ${summary}.${missing}`;
    }

    if (action.name === "cek_stok_bahan" && Array.isArray(action.output)) {
      const ingredients = action.output as Array<Record<string, unknown>>;
      return `Stok berhasil diperiksa untuk ${ingredients.length} jenis bahan.`;
    }

    if (action.name === "siapkan_persetujuan_pesanan" ||
      action.name === "siapkan_pesanan_pembelian" ||
      action.name === "catat_barang_masuk" ||
      action.name === "siapkan_penutupan_po") {
      return "Tindakan disiapkan dan menunggu persetujuan penjual. Belum ada perubahan permanen.";
    }

    if (action.name === "simpan_draf_pesanan_chat") {
      const flags = Array.isArray(output.review_flags) ? output.review_flags : [];
      return flags.length
        ? `Draf chat disimpan untuk ditinjau. Mohon periksa: ${flags.join("; ")}.`
        : "Draf chat disimpan dan menunggu pemeriksaan penjual.";
    }

    return `Data berhasil diproses dengan ${action.name}.`;
  });
  return summaries.join("\n");
}

export async function POST(request: Request) {
  const match = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i);
  if (!match) return NextResponse.json({ error: "Anda harus masuk sebagai penjual." }, { status: 401 });
  const supabase = getSupabase(match[1]);
  if (!supabase) return NextResponse.json({ error: "Konfigurasi Supabase belum tersedia." }, { status: 503 });
  const { data: authData, error: authError } = await supabase.auth.getUser(match[1]);
  if (authError || !authData.user) return NextResponse.json({ error: "Sesi masuk tidak valid." }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Instruksi tidak valid." }, { status: 400 });
  if (!process.env.GEMINI_API_KEY) return NextResponse.json({ error: "GEMINI_API_KEY belum dikonfigurasi di server." }, { status: 503 });

  let runId: string;
  try {
    runId = await callRpc<string>(supabase, "workflow_create_run", { p_instruction: parsed.data.instruction });
  } catch {
    return NextResponse.json({ error: "Workflow belum tersedia. Jalankan supabase/workflow.sql." }, { status: 503 });
  }

  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const contents: Content[] = [{
    role: "user",
    parts: [{ text: parsed.data.chat_text
      ? `${parsed.data.instruction}\n\n${parsed.data.source_type === "nota" ? "Teks nota sumber untuk diproses. Jangan menebak data yang tidak terbaca:" : "Teks chat sumber untuk diproses menjadi draf. Jangan menebak data yang tidak disebutkan:"}\n${parsed.data.chat_text}`
      : parsed.data.instruction }],
  }];
  const actions: Array<{ name: string; tier: number; status: string; output?: unknown }> = [];
  let step = 0;
  let pendingApproval = false;
  let stoppedAtLimit = false;
  let finalText = "";
  const plan: string[] = [];
  let menuCatalog: Array<{ code: string; name: string }> = [];

  try {
    const { data: catalog, error: catalogError } = await supabase.rpc("workflow_get_procurement_context");
    if (catalogError) throw new Error("Daftar menu usaha tidak dapat dibaca.");
    menuCatalog = Array.isArray(catalog?.menus)
      ? catalog.menus.filter((menu: unknown): menu is { code: string; name: string } =>
          typeof menu === "object" && menu !== null &&
          "code" in menu && typeof menu.code === "string" &&
          "name" in menu && typeof menu.name === "string")
      : [];
    while (step < 8) {
      const response = await ai.models.generateContent({
        model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
        contents,
        config: {
          systemInstruction: [
            "Kamu adalah agen operasional PO-Pintar untuk penjual UMKM.",
            "Jawab hanya berdasarkan data tool atau instruksi pengguna; jangan mengarang nilai atau mengklaim tindakan belum disetujui.",
            "Gunakan tool saat diperlukan. Tindakan tingkat 2 hanya membuat antrean persetujuan dan agen harus berhenti menunggu keputusan manusia.",
            "Untuk chat order, simpan teks sumber apa adanya, gunakan null dan review_flags jika ada informasi tidak jelas.",
            "Untuk nota, catat barang hanya jika bahan, jumlah, pemasok, dan tanggal yang dibutuhkan dapat dibaca jelas; tandai data yang tidak ada dan minta penjual mengoreksi. Jangan mengarang persetujuan WhatsApp.",
            "Perubahan status dan pesan ke pembeli hanya boleh disiapkan untuk persetujuan manusia. Jangan mengklaim WhatsApp terkirim; penjual yang mengirim manual dan mencatat hasilnya.",
            "Untuk menolak atau membatalkan pesanan, gunakan alasan hanya bila dinyatakan penjual; jika tidak ada, minta klarifikasi dan jangan menjalankan tool.",
            `Menu yang terdaftar: ${menuCatalog.map((menu) => `${menu.name} (kode ${menu.code})`).join(", ") || "belum ada"}. Gunakan kode yang tepat, jangan mengarang menu.`,
            "Ringkas hasil dalam bahasa Indonesia.",
          ].join(" "),
          tools: [{ functionDeclarations: tools }],
          automaticFunctionCalling: { disable: true },
        },
      });
      const candidate = response.candidates?.[0]?.content;
      const calls = response.functionCalls ?? [];
      if (!candidate || calls.length === 0) {
        finalText = response.text ?? finalText;
        break;
      }
      contents.push(candidate);

      const responses: NonNullable<Content["parts"]> = [];
      for (const call of calls) {
        const persistedSteps = await callRpc<number>(supabase, "workflow_get_run_steps", { p_run_id: runId });
        if (step >= 8 || persistedSteps >= 8) {
          stoppedAtLimit = true;
          break;
        }
        step += 1;
        const name = call.name ?? "";
        const tier = toolTiers[name];
        let output: unknown;
        let actionStatus = "berhasil";
        let errorMessage: string | null = null;
        let preloggedActionId: string | null = null;
        try {
          if (tier === undefined) throw new Error("Tool tidak diizinkan.");
          const args = call.args ?? {};
          if (name === "rekap_pesanan") {
            const input = schemas.recap.parse(args);
            let orders = await getOrders(supabase);
            if (input.period === "minggu_ini") {
              const now = new Date();
              const dateParts = new Intl.DateTimeFormat("en-US", {
                timeZone: "Asia/Jakarta",
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
              }).formatToParts(now);
              const datePart = (type: string) => dateParts.find((part) => part.type === type)?.value;
              const jakartaDate = `${datePart("year")}-${datePart("month")}-${datePart("day")}`;
              const weekday = new Intl.DateTimeFormat("en-US", {
                timeZone: "Asia/Jakarta",
                weekday: "short",
              }).format(now);
              const daysFromMonday: Record<string, number> = {
                Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6,
              };
              const since = new Date(`${jakartaDate}T00:00:00+07:00`);
              since.setUTCDate(since.getUTCDate() - (daysFromMonday[weekday] ?? 0));
              const { data, error } = await supabase.rpc("list_public_orders");
              if (error) throw new Error("Pesanan tidak dapat dibaca.");
              orders = (data ?? [])
                .filter((order: Record<string, unknown>) => Date.parse(String(order.created_at)) >= since.getTime())
                .map((order: Record<string, unknown>) => ({
                  id: String(order.id), status: String(order.status),
                  items: Array.isArray(order.items) ? order.items as OrderSummary["items"] : [],
                }));
            }
            const totals = new Map<string, number>();
            for (const order of orders) {
              for (const item of order.items) totals.set(item.menu_id, (totals.get(item.menu_id) ?? 0) + item.quantity);
            }
            output = { order_count: orders.length, products: Object.fromEntries(totals), orders };
          } else if (name === "cek_stok_bahan") {
            schemas.stock.parse(args);
            const { inventory } = await getProcurementData(supabase);
            output = inventory.map(({ batches, ...ingredient }) => ({
              ...ingredient,
              available: batches.filter((batch) => !batch.expiry_date || batch.expiry_date >= dateOnly(new Date()))
                .reduce((sum, batch) => sum + batch.quantity, 0),
            }));
          } else if (name === "hitung_kebutuhan_bahan") {
            const input = schemas.materials.parse(args);
            const [orders, data] = await Promise.all([getOrders(supabase), getProcurementData(supabase)]);
            output = calculateMaterialNeeds(orders, data.recipes, data.components, data.inventory, input.production_date);
          } else if (name === "simpan_draf_pesanan_chat") {
            const input = schemas.chatDraft.parse(args);
            const menuCodes = new Set(menuCatalog.map((menu) => menu.code));
            const reviewFlags = [...input.review_flags];
            const items = input.items.flatMap((item) => {
              if (!menuCodes.has(item.menu_id)) {
                reviewFlags.push(`Menu "${item.menu_id}" tidak dikenali; periksa dan pilih menu yang benar.`);
                return [];
              }
              if (!item.quantity || item.quantity > 40) {
                reviewFlags.push(`Jumlah menu ${item.menu_id} belum jelas atau tidak valid.`);
                return [];
              }
              return [{ menu_id: item.menu_id, quantity: item.quantity }];
            });
            if (!input.customer_name) reviewFlags.push("Nama pembeli belum ditemukan.");
            if (!input.pickup_date) reviewFlags.push("Tanggal pengambilan belum ditemukan.");
            const draftId = await callRpc<string>(supabase, "workflow_save_chat_draft", {
              p_run_id: runId,
              p_customer_name: input.customer_name,
              p_whatsapp: input.whatsapp,
              p_pickup_date: input.pickup_date,
              p_items: items,
              p_note: input.note,
              p_original_text: parsed.data.chat_text ?? input.original_text,
              p_review_flags: [...new Set(reviewFlags)],
            });
            output = { draft_id: draftId, status: "perlu_ditinjau", review_flags: [...new Set(reviewFlags)] };
          } else if (name === "siapkan_persetujuan_pesanan") {
            const input = schemas.confirm.parse(args);
            const { data, error } = await supabase.rpc("list_public_orders");
            if (error) throw new Error("Pesanan tidak dapat dibaca.");
            const selected = (data ?? []).filter((order: Record<string, unknown>) => input.order_ids.includes(String(order.id)) && order.status === "draft");
            if (selected.length !== new Set(input.order_ids).size) throw new Error("Sebagian pesanan tidak ditemukan atau bukan draf.");
            const impact = {
              order_count: selected.length,
              customer_names: selected.map((order: Record<string, unknown>) => order.customer_name),
              note: "Status pesanan berubah setelah disetujui. Pesan WhatsApp tidak dikirim otomatis.",
            };
            const approval = await queueApproval(supabase, runId, name, "confirm_orders", { order_ids: input.order_ids }, impact);
            preloggedActionId = approval.actionId;
            output = { approval_id: approval.approvalId, ...impact, status: "menunggu_persetujuan" };
            actionStatus = "menunggu_persetujuan";
            pendingApproval = true;
          } else if (name === "siapkan_pesanan_pembelian") {
            const input = schemas.purchase.parse(args);
            const [orders, data, contextResult] = await Promise.all([
              getOrders(supabase), getProcurementData(supabase),
              supabase.rpc("workflow_get_procurement_context"),
            ]);
            if (contextResult.error) throw new Error("Data pemasok tidak dapat dibaca.");
            const calculation = calculateMaterialNeeds(orders, data.recipes, data.components, data.inventory, input.production_date);
            const suppliers = new Map((contextResult.data.suppliers ?? []).map((supplier: Record<string, unknown>) => [String(supplier.id), supplier]));
            const grouped = new Map<string, Array<{ ingredient_id: string; name: string; quantity: number; unit: string }>>();
            const unassigned: string[] = [];
            for (const need of calculation.needs.filter((item) => item.shortage > 0)) {
              if (!need.supplier_id || !suppliers.has(need.supplier_id)) {
                unassigned.push(need.name);
                continue;
              }
              const rows = grouped.get(need.supplier_id) ?? [];
              rows.push({ ingredient_id: need.ingredient_id, name: need.name, quantity: need.shortage, unit: need.unit });
              grouped.set(need.supplier_id, rows);
            }
            const stepsUsed = await callRpc<number>(supabase, "workflow_get_run_steps", { p_run_id: runId });
            const groups = [...grouped.entries()];
            const capacity = Math.max(0, 8 - stepsUsed);
            if (capacity === 0 && groups.length > 0) throw new Error("Batas delapan langkah workflow tercapai sebelum semua pemasok disiapkan.");
            const proposals = [];
            for (const [supplierId, rows] of groups.slice(0, capacity)) {
              const supplier = suppliers.get(supplierId) as Record<string, unknown>;
              const message = `Halo ${String(supplier.nama)}, kami ingin memesan:\n${rows.map((row) => `- ${row.name}: ${row.quantity} ${row.unit}`).join("\n")}\nMohon konfirmasi ketersediaan dan harga.`;
              const approval = await queueApproval(supabase, runId, name, "purchase_order", {
                supplier_id: supplierId,
                items: rows.map(({ ingredient_id, quantity }) => ({ ingredient_id, quantity })),
                whatsapp_message: message,
              }, { supplier: supplier.nama, contact: supplier.kontak, items: rows });
              preloggedActionId = approval.actionId;
              proposals.push({ approval_id: approval.approvalId, supplier: supplier.nama, contact: supplier.kontak, items: rows });
            }
            output = {
              production_date: input.production_date,
              proposals,
              unassigned_supplier: unassigned,
              not_prepared_supplier_count: Math.max(0, groups.length - proposals.length),
              missing_recipes: calculation.missing_recipes,
            };
            actionStatus = proposals.length ? "menunggu_persetujuan" : "berhasil";
            pendingApproval = proposals.length > 0;
          } else if (name === "catat_barang_masuk") {
            const input = schemas.receive.parse(args);
            const { inventory } = await getProcurementData(supabase);
            const validIds = new Set(inventory.map((ingredient) => ingredient.id));
            if (input.items.some((item) => !validIds.has(item.ingredient_id))) throw new Error("Bahan pada nota tidak dikenali.");
            if (input.purchase_id) {
              const purchases = await callRpc<unknown[]>(supabase, "workflow_list_purchases", {});
              const purchase = purchases.map((row) => row as Record<string, unknown>)
                .find((row) => row.id === input.purchase_id && row.status === "dipesan");
              if (!purchase) throw new Error("Pengadaan tidak ditemukan atau sudah dicatat diterima.");
            }
            const approval = await queueApproval(supabase, runId, name, "receive_goods", {
              items: input.items,
              ...(input.purchase_id ? { purchase_id: input.purchase_id } : {}),
            }, {
              purchase_id: input.purchase_id ?? null,
              item_count: input.items.length,
              items: input.items.map((item) => ({ ...item, ingredient_name: inventory.find((ingredient) => ingredient.id === item.ingredient_id)?.nama })),
            });
            preloggedActionId = approval.actionId;
            output = { approval_id: approval.approvalId, item_count: input.items.length, status: "menunggu_persetujuan" };
            actionStatus = "menunggu_persetujuan";
            pendingApproval = true;
          } else if (name === "lihat_po_aktif") {
            schemas.activePos.parse(args);
            const pos = await callRpc<unknown[]>(supabase, "workflow_list_active_pos", {});
            output = pos.map((row) => {
              const po = row as Record<string, unknown>;
              return { id: po.id, name: po.nama, starts_at: po.tgl_mulai, closes_at: po.tgl_tutup, status: po.status };
            });
          } else if (name === "susun_jadwal_produksi") {
            const input = schemas.schedule.parse(args);
            const startDate = input.start_date ?? dateOnly(new Date());
            const defaultEnd = new Date(`${startDate}T00:00:00.000Z`);
            defaultEnd.setUTCDate(defaultEnd.getUTCDate() + 14);
            const endDate = input.end_date ?? dateOnly(defaultEnd);
            if (startDate > endDate || (Date.parse(`${endDate}T00:00:00.000Z`) - Date.parse(`${startDate}T00:00:00.000Z`)) / 86_400_000 > 30) {
              throw new Error("Rentang jadwal maksimal 31 hari dan tanggal akhir harus setelah tanggal mulai.");
            }
            const [{ data: orderRows, error: orderError }, pos] = await Promise.all([
              supabase.rpc("list_public_orders"),
              callRpc<unknown[]>(supabase, "workflow_list_active_pos", {}),
            ]);
            if (orderError) throw new Error("Pesanan tidak dapat dibaca untuk menyusun jadwal.");
            const scheduleOrders: ScheduleOrder[] = (orderRows ?? []).map((row: Record<string, unknown>) => ({
              id: String(row.id),
              status: String(row.status),
              pickup_date: String(row.pickup_date),
              items: Array.isArray(row.items) ? row.items as ScheduleOrder["items"] : [],
            }));
            const periods: SchedulePeriod[] = pos.map((row) => {
              const period = row as Record<string, unknown>;
              return {
                id: String(period.id),
                nama: String(period.nama),
                tgl_mulai: String(period.tgl_mulai),
                tgl_tutup: String(period.tgl_tutup),
                kapasitas_harian: typeof period.kapasitas_harian === "number" ? period.kapasitas_harian : null,
                status: String(period.status),
              };
            });
            output = {
              start_date: startDate,
              end_date: endDate,
              capacity_unit: "jumlah unit produk",
              schedule: buildProductionSchedule(scheduleOrders, periods, startDate, endDate),
            };
          } else if (name === "siapkan_penutupan_po") {
            const input = schemas.closePo.parse(args);
            const pos = await callRpc<unknown[]>(supabase, "workflow_list_active_pos", {});
            const po = pos.map((row) => row as Record<string, unknown>).find((row) => row.id === input.po_id);
            if (!po) throw new Error("Periode tidak ditemukan atau sudah tidak aktif.");
            const approval = await queueApproval(supabase, runId, name, "close_po", { po_id: input.po_id }, {
              po_id: input.po_id,
              name: po.nama,
              starts_at: po.tgl_mulai,
              closes_at: po.tgl_tutup,
              current_status: po.status,
              note: "Status periode akan diperiksa ulang saat persetujuan. Tidak ada perubahan sekarang.",
            });
            preloggedActionId = approval.actionId;
            output = { approval_id: approval.approvalId, status: "menunggu_persetujuan" };
            actionStatus = "menunggu_persetujuan";
            pendingApproval = true;
          } else if (name === "siapkan_perubahan_status_pesanan") {
            const input = schemas.orderStatus.parse(args);
            const data = await callRpc<Record<string, unknown>>(supabase, "workflow_prepare_order_status_change", {
              p_run_id: runId,
              p_order_ids: input.order_ids,
              p_target_status: input.target_status,
              p_reason: input.reason ?? null,
            });
            output = data;
            actionStatus = "menunggu_persetujuan";
            pendingApproval = true;
          } else if (name === "siapkan_kabar_po") {
            const input = schemas.poNotice.parse(args);
            const data = await callRpc<Record<string, unknown>>(supabase, "workflow_prepare_po_notice", {
              p_run_id: runId,
              p_po_id: input.po_id,
              p_event_type: input.event_type,
              p_reason: input.reason,
              p_new_pickup_date: input.new_pickup_date ?? null,
            });
            output = data;
            actionStatus = Number(data.pending_approval_count ?? 0) > 0
              ? "menunggu_persetujuan" : "berhasil";
            pendingApproval = actionStatus === "menunggu_persetujuan";
          }
        } catch (caught) {
          actionStatus = "gagal";
          errorMessage = caught instanceof Error ? caught.message : "Tool gagal.";
          output = { error: errorMessage };
        }
        await (preloggedActionId ? Promise.resolve(preloggedActionId) : callRpc<string>(supabase, "workflow_log_action", {
          p_run_id: runId,
          p_name: name || "tool_tidak_dikenal",
          p_arguments: call.args ?? {},
          p_output: output ?? null,
          p_tier: tier ?? 0,
          p_status: actionStatus,
          p_error: errorMessage,
        }));
        actions.push({ name, tier: tier ?? 0, status: actionStatus, output });
        plan.push(`${name}: ${actionStatus}`);
        responses.push({
          functionResponse: {
            name,
            response: output && typeof output === "object" ? output as Record<string, unknown> : { result: output },
          },
        });
        if (pendingApproval) break;
      }
      if (pendingApproval || stoppedAtLimit) break;
      contents.push({ role: "user", parts: responses });
    }
    if (step >= 8) stoppedAtLimit = true;
    const status = pendingApproval ? "menunggu_persetujuan" : stoppedAtLimit ? "dipotong" : "selesai";
    await callRpc(supabase, "workflow_finish_run", {
      p_run_id: runId, p_status: status, p_summary: finalText || "Workflow selesai.", p_plan: plan,
    });
    return NextResponse.json({
      run_id: runId,
      plan,
      actions,
      status,
      result: finalText.trim() || summarizeAgentActions(actions, Object.fromEntries(menuCatalog.map((menu) => [menu.code, menu.name]))),
      truncated: stoppedAtLimit,
    });
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : "Agen gagal dijalankan.";
    let finalizationFailed = false;
    try {
      await callRpc(supabase, "workflow_finish_run", {
        p_run_id: runId, p_status: "gagal", p_summary: message, p_plan: plan,
      });
    } catch {
      finalizationFailed = true;
    }
    return NextResponse.json({
      error: message,
      run_id: runId,
      actions,
      workflow_status_saved: !finalizationFailed,
    }, { status: 502 });
  }
}

async function queueApproval(
  supabase: SupabaseClient,
  runId: string,
  toolName: string,
  action: string,
  arguments_: Record<string, unknown>,
  impact: Record<string, unknown>,
) : Promise<{ approvalId: string; actionId: string }> {
  const actionId = await callRpc<string>(supabase, "workflow_log_action", {
    p_run_id: runId,
    p_name: toolName,
    p_arguments: arguments_,
    p_output: { status: "menunggu_persetujuan" },
    p_tier: 2,
    p_status: "menunggu_persetujuan",
    p_error: null,
  });
  const approvalId = await callRpc<string>(supabase, "workflow_queue_approval", {
    p_run_id: runId,
    p_action_id: actionId,
    p_action: action,
    p_arguments: arguments_,
    p_impact: impact,
  });
  return { approvalId, actionId };
}
