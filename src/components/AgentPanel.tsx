"use client";

import { Bot, Loader2 } from "lucide-react";
import { useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase";
import Link from "next/link";

type AgentResult = {
  status:string;
  result?:string;
  actions?:Array<{name:string;status:string}>;
};

export default function AgentPanel() {
  const [instruction,setInstruction]=useState("Rekap pesanan minggu ini dan hitung kebutuhan bahan.");
  const [chatText,setChatText]=useState("");
  const [sourceType,setSourceType]=useState<"chat"|"nota">("chat");
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [result,setResult]=useState<AgentResult|null>(null);
  const draftCreated=result?.actions?.some(action=>action.name==="simpan_draf_pesanan_chat"&&action.status==="berhasil")??false;

  async function runAgent() {
    if (!instruction.trim()) { setError("Instruksi tidak boleh kosong."); return; }
    setLoading(true); setError(""); setResult(null);
    try {
      const supabase=getBrowserSupabase();
      const {data:{session}}=supabase?await supabase.auth.getSession():{data:{session:null}};
      if(!session) throw new Error("Sesi penjual tidak ditemukan. Silakan masuk kembali.");
      const response=await fetch("/api/agent",{method:"POST",headers:{ "Content-Type":"application/json",Authorization:`Bearer ${session.access_token}` },body:JSON.stringify({instruction,chat_text:chatText||undefined,source_type:sourceType})});
      const data=await response.json();
      if (!response.ok) throw new Error(data.error||"Agen gagal dijalankan.");
      setResult(data);
    } catch (caught) {
      setError(caught instanceof Error?caught.message:"Agen gagal dijalankan.");
    } finally { setLoading(false); }
  }

  return (
    <section className="p-8">
      <div className="mb-6"><h2 className="text-lg font-bold">AI Agent</h2><p className="text-sm text-slate-500">Berikan instruksi tingkat tinggi dalam bahasa Indonesia.</p></div>
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <div className="rounded-xl border bg-white p-5">
          <label htmlFor="agent-instruction" className="text-sm font-bold">Instruksi untuk agen</label>
          <textarea id="agent-instruction" value={instruction} onChange={(event)=>setInstruction(event.target.value)} className="mt-2 h-28 w-full resize-none rounded-lg border p-3 text-sm" placeholder="Contoh: Rekap pesanan minggu ini"/>
          <label htmlFor="agent-source-type" className="mt-4 block text-sm font-bold">Jenis sumber (opsional)</label>
          <select id="agent-source-type" value={sourceType} onChange={event=>setSourceType(event.target.value==="nota"?"nota":"chat")} className="mt-2 w-full rounded-lg border p-2.5 text-sm"><option value="chat">Chat WhatsApp atau Instagram</option><option value="nota">Nota pembelian / barang masuk</option></select>
          <label htmlFor="agent-chat" className="mt-3 block text-sm font-bold">{sourceType==="nota"?"Teks nota":"Teks chat pembeli"} (opsional)</label>
          <textarea id="agent-chat" value={chatText} onChange={(event)=>setChatText(event.target.value)} className="mt-2 h-24 w-full resize-y rounded-lg border p-3 text-sm" placeholder={sourceType==="nota"?"Tempel rincian nota. Data yang tidak terbaca akan diminta untuk dikoreksi.":"Tempel pesan WhatsApp/Instagram. Agen akan membuat draf, bukan mengonfirmasi pesanan."}/>
          {error && <p className="mt-2 text-sm font-semibold text-red-600">{error}</p>}
          <button type="button" onClick={runAgent} disabled={loading} className="mt-3 inline-flex min-w-36 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-60">
            {loading ? <><Loader2 size={16} className="animate-spin"/> Menjalankan...</> : "Jalankan agen"}
          </button>
        </div>
        <div className="rounded-xl border bg-white p-5">
          <h3 className="mb-4 flex items-center gap-2 font-bold"><Bot size={18}/> Cara kerja agen</h3>
          <ol className="space-y-3 text-sm text-slate-600">
            <li className="rounded-lg border p-3">1. Membaca data usaha yang relevan</li>
            <li className="rounded-lg border p-3">2. Menghitung jumlah dengan logika aplikasi</li>
            <li className="rounded-lg border p-3">3. Meminta persetujuan sebelum perubahan status atau pesan ke pembeli</li>
            <li className="rounded-lg border p-3">4. Pesan WhatsApp dibuka untuk dikirim manual; hasilnya dicatat penjual, tidak dikirim otomatis oleh agen</li>
          </ol>
        </div>
      </div>
      {result && <div role="status" aria-live="polite" className="mt-5 rounded-xl border bg-white p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="font-bold">Ringkasan hasil</h3>
          <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${result.status==="menunggu_persetujuan"?"bg-amber-50 text-amber-700":result.status==="selesai"?"bg-emerald-50 text-emerald-700":"bg-slate-100 text-slate-700"}`}>
            {result.status==="menunggu_persetujuan"?"Menunggu persetujuan":result.status==="selesai"?"Selesai":result.status==="dipotong"?"Batas langkah tercapai":result.status}
          </span>
        </div>
        <p className="whitespace-pre-wrap text-sm leading-6 text-slate-700">{result.result || "Agen selesai memproses instruksi."}</p>
        {result.status==="menunggu_persetujuan"&&<Link href="/persetujuan" className="mt-4 inline-block text-sm font-bold text-blue-700 underline">Tinjau persetujuan</Link>}
        {draftCreated&&<Link href="/pesanan" className="mt-4 inline-block text-sm font-bold text-blue-700 underline">Tinjau draf pesanan</Link>}
      </div>}
    </section>
  );
}
