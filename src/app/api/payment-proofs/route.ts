import { GoogleGenAI } from "@google/genai";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";

const bucketName = "payment-proofs";
const maxFileSize = 3 * 1024 * 1024;
const reviewSchema = z.object({
  order_id: z.string().min(1).max(80),
  proof_id: z.string().uuid(),
  decision: z.enum(["verified", "rejected"]),
  note: z.string().trim().max(500).optional(),
});

type AiAssessment = {
  status: "bukti_qris_terlihat" | "bukan_bukti_qris_jelas" | "perlu_tinjauan";
  note: string;
};

function getSupabase(accessToken?: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;

  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(accessToken ? { global: { headers: { Authorization: `Bearer ${accessToken}` } } } : {}),
  });
}

function detectImageType(bytes: Uint8Array) {
  if (bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return { mimeType: "image/png", extension: "png" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: "image/jpeg", extension: "jpg" };
  }
  if (bytes.length >= 12 &&
      String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") {
    return { mimeType: "image/webp", extension: "webp" };
  }
  return null;
}

async function assessProof(bytes: Uint8Array, mimeType: string): Promise<AiAssessment> {
  const unavailable: AiAssessment = {
    status: "perlu_tinjauan",
    note: "AI tidak dapat memeriksa gambar ini. Penjual perlu memeriksa bukti dan riwayat transaksi secara manual.",
  };
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return unavailable;

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
      contents: [{
        role: "user",
        parts: [
          {
            text: [
              "Periksa gambar ini hanya sebagai pra-penyaringan visual bukti pembayaran QRIS.",
              "Jangan menyatakan transaksi asli, berhasil, atau uang sudah diterima karena gambar saja tidak dapat memverifikasi mutasi bank.",
              "Klasifikasikan apakah gambar tampak seperti bukti pembayaran QRIS, bukan bukti transfer biasa atau apakah pembayarannya benar-benar terjadi.",
              "Jika gambar bukan bukti yang jelas atau tidak terbaca, pilih perlu_tinjauan.",
              "Kembalikan JSON saja dengan bentuk: {\"classification\":\"bukti_qris_terlihat|bukan_bukti_qris_jelas|perlu_tinjauan\",\"displayed_status\":\"string atau null\",\"amount\":\"string atau null\",\"concerns\":[\"string\"]}.",
              "Isi null jika informasi tidak terbaca. Jangan menebak nilai.",
            ].join(" "),
          },
          { inlineData: { mimeType, data: Buffer.from(bytes).toString("base64") } },
        ],
      }],
      config: { responseMimeType: "application/json" },
    });

    const parsed = z.object({
      classification: z.enum(["bukti_qris_terlihat", "bukan_bukti_qris_jelas", "perlu_tinjauan"]),
      displayed_status: z.string().max(100).nullable(),
      amount: z.string().max(50).nullable(),
      concerns: z.array(z.string().max(160)).max(4),
    }).safeParse(JSON.parse(response.text ?? ""));
    if (!parsed.success) return unavailable;

    const details = [
      parsed.data.displayed_status ? `Teks status yang terlihat: ${parsed.data.displayed_status}.` : "",
      parsed.data.amount ? `Nominal yang terlihat: ${parsed.data.amount}.` : "",
      parsed.data.concerns.length ? `Catatan AI: ${parsed.data.concerns.join("; ")}.` : "",
    ].filter(Boolean).join(" ");
    const classificationNote: Record<AiAssessment["status"], string> = {
      bukti_qris_terlihat: "AI menilai gambar tampak seperti bukti pembayaran QRIS, tetapi tidak dapat memverifikasi transaksi.",
      bukan_bukti_qris_jelas: "AI tidak melihat bukti pembayaran QRIS yang jelas pada gambar. Penjual perlu memeriksa manual.",
      perlu_tinjauan: "AI belum dapat menilai gambar dengan yakin. Penjual perlu memeriksa manual.",
    };
    return {
      status: parsed.data.classification,
      note: `${classificationNote[parsed.data.classification]} ${details}`.trim().slice(0, 1000),
    };
  } catch (error) {
    console.error("AI payment-proof screening failed:", error instanceof Error ? error.message : "Unknown error");
    return unavailable;
  }
}

export async function POST(request: Request) {
  const supabase = getSupabase();
  if (!supabase) return NextResponse.json({ error: "Layanan bukti pembayaran belum dikonfigurasi." }, { status: 503 });

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Formulir unggah tidak valid." }, { status: 400 });
  }

  const token = formData.get("token");
  const file = formData.get("file");
  if (typeof token !== "string" || !/^[0-9a-f]{32}$/i.test(token)) {
    return NextResponse.json({ error: "Tautan status pesanan tidak valid." }, { status: 400 });
  }
  if (!(file instanceof File) || file.size < 1 || file.size > maxFileSize) {
    return NextResponse.json({ error: "Pilih gambar bukti pembayaran berukuran maksimal 3 MB." }, { status: 400 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const imageType = detectImageType(bytes);
  if (!imageType || (file.type && file.type !== imageType.mimeType)) {
    return NextResponse.json({ error: "File harus berupa gambar JPG, PNG, atau WebP yang valid." }, { status: 400 });
  }

  const { data: uploadAllowed, error: eligibilityError } = await supabase.rpc(
    "payment_proof_upload_allowed",
    { p_token: token.toLowerCase() },
  );
  if (eligibilityError) {
    return NextResponse.json({ error: "Status unggah bukti belum dapat diperiksa. Coba lagi." }, { status: 503 });
  }
  if (!uploadAllowed) {
    return NextResponse.json({ error: "Pesanan tidak ditemukan atau bukti sebelumnya masih menunggu pemeriksaan." }, { status: 409 });
  }

  const assessment = await assessProof(bytes, imageType.mimeType);
  const path = `${token.toLowerCase()}/${randomUUID()}.${imageType.extension}`;
  const { error: uploadError } = await supabase.storage
    .from(bucketName)
    .upload(path, bytes, { contentType: imageType.mimeType, upsert: false, cacheControl: "3600" });
  if (uploadError) {
    console.error("Payment proof storage upload failed:", uploadError.message);
    return NextResponse.json({ error: "Bukti pembayaran belum dapat disimpan. Coba lagi." }, { status: 503 });
  }

  const { data, error } = await supabase.rpc("submit_public_payment_proof", {
    p_token: token.toLowerCase(),
    p_storage_path: path,
    p_ai_status: assessment.status,
    p_ai_note: assessment.note,
  });
  if (error || !data?.length) {
    console.error("Payment proof record failed:", error?.message ?? "No record returned");
    return NextResponse.json({
      error: error?.message.includes("PAYMENT_PROOF_ALREADY_SUBMITTED")
        ? "Bukti pembayaran sebelumnya masih menunggu pemeriksaan penjual."
        : "Bukti pembayaran tersimpan sementara tetapi belum dapat dikaitkan ke pesanan. Hubungi penjual.",
    }, { status: error?.message.includes("PAYMENT_PROOF_ALREADY_SUBMITTED") ? 409 : 503 });
  }

  return NextResponse.json({
    review_status: data[0].review_status,
    message: "Bukti berhasil dikirim dan menunggu pemeriksaan penjual.",
  }, { status: 201 });
}

export async function PATCH(request: Request) {
  const authorization = request.headers.get("authorization");
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  if (!match) return NextResponse.json({ error: "Anda harus masuk sebagai penjual." }, { status: 401 });

  const supabase = getSupabase(match[1]);
  if (!supabase) return NextResponse.json({ error: "Konfigurasi Supabase belum tersedia." }, { status: 503 });
  const { data: userData, error: authError } = await supabase.auth.getUser(match[1]);
  if (authError || !userData.user) return NextResponse.json({ error: "Sesi masuk tidak valid." }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Format JSON tidak valid." }, { status: 400 });
  }
  const parsed = reviewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Keputusan atau catatan pemeriksaan tidak valid." }, { status: 400 });
  }
  if (parsed.data.decision === "rejected" && !parsed.data.note?.trim()) {
    return NextResponse.json({ error: "Keputusan atau catatan pemeriksaan tidak valid." }, { status: 400 });
  }

  const { data, error } = await supabase.rpc("review_public_payment_proof", {
    p_order_id: parsed.data.order_id,
    p_proof_id: parsed.data.proof_id,
    p_decision: parsed.data.decision,
    p_note: parsed.data.note ?? null,
  });
  if (error || !data?.length) {
    return NextResponse.json({ error: "Bukti tidak dapat diperbarui. Mungkin sudah diperiksa atau pesanan tidak ditemukan." }, { status: 409 });
  }
  return NextResponse.json({ proof: data[0] });
}
