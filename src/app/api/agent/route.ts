import { NextResponse } from "next/server";
import { z } from "zod";

const requestSchema = z.object({ instruction:z.string().trim().min(3).max(2000), po_id:z.string().optional() });
const tier2 = new Set(["kirim_konfirmasi","tutup_po","buat_pesanan_pembelian","catat_barang_masuk"]);

export async function POST(request: Request) {
  let body: unknown;
  try {
    body=await request.json();
  } catch {
    return NextResponse.json({error:"Format JSON tidak valid."},{status:400});
  }
  const parsed=requestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({error:"Instruksi tidak valid."},{status:400});
  const text=parsed.data.instruction.toLowerCase();
  const actions:string[]=[];
  if (/rekap|pesanan/.test(text)) actions.push("rekap_pesanan");
  if (/bahan|beli|belanja|stok/.test(text)) actions.push("hitung_bahan","cek_stok_bahan");
  if (/jadwal|produksi/.test(text)) actions.push("susun_jadwal_produksi");
  if (/konfirmasi/.test(text)) actions.push("kirim_konfirmasi");
  if (!actions.length) actions.push("buat_rencana","baca_pesanan");
  const pending=tier2.has(actions[actions.length-1]);
  return NextResponse.json({
    plan:["Memahami instruksi","Memanggil tool yang diperlukan","Menyiapkan hasil untuk ditinjau"],
    actions:actions.map(name=>({name,tier:tier2.has(name)?2:1,status:tier2.has(name)?"menunggu_persetujuan":"berhasil"})),
    status:pending?"menunggu_persetujuan":"berhasil",
  });
}
