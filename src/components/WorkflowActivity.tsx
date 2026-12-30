"use client";

import { useCallback, useEffect, useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase";

type Action={name:string;status:string;error:string|null;step:number;created_at:string};
type Run={id:string;instruction:string;summary:string|null;status:string;steps:number;created_at:string;actions:Action[];approvals:Array<{action:string;status:string;decision_note:string|null;decided_at:string|null}>};

const statusNames:Record<string,string>={selesai:"Selesai",menunggu_persetujuan:"Menunggu persetujuan",dipotong:"Batas langkah tercapai",gagal:"Gagal",berhasil:"Berhasil",ditolak:"Ditolak"};
const actionNames:Record<string,string>={
  rekap_pesanan:"Rekap pesanan",
  cek_stok_bahan:"Periksa stok bahan",
  hitung_kebutuhan_bahan:"Hitung kebutuhan bahan",
  simpan_draf_pesanan_chat:"Simpan draf pesanan dari chat",
  siapkan_persetujuan_pesanan:"Siapkan persetujuan pesanan",
  siapkan_pesanan_pembelian:"Siapkan pengadaan bahan",
  catat_barang_masuk:"Siapkan pencatatan barang masuk",
  susun_jadwal_produksi:"Susun jadwal produksi",
  lihat_po_aktif:"Lihat periode PO aktif",
  siapkan_penutupan_po:"Siapkan penutupan PO",
  siapkan_perubahan_status_pesanan:"Siapkan perubahan status pesanan",
  siapkan_kabar_po:"Siapkan kabar periode PO",
};

export default function WorkflowActivity() {
  const [runs,setRuns]=useState<Run[]>([]);
  const [whatsappEvents,setWhatsappEvents]=useState<Array<Record<string,unknown>>>([]);
  const [whatsappLogAvailable,setWhatsappLogAvailable]=useState(true);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const load=useCallback(async()=>{
    try {
      const supabase=getBrowserSupabase();
      const {data:{session}}=supabase?await supabase.auth.getSession():{data:{session:null}};
      if(!session) throw new Error("Sesi penjual tidak ditemukan.");
      const response=await fetch("/api/workflow/activity",{cache:"no-store",headers:{Authorization:`Bearer ${session.access_token}`}});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Log aktivitas tidak dapat dimuat.");
      setRuns(data.runs||[]);
      setWhatsappEvents(data.whatsapp_events||[]);
      setWhatsappLogAvailable(data.whatsapp_log_available!==false);
    } catch(caught) {
      setError(caught instanceof Error?caught.message:"Log aktivitas tidak dapat dimuat.");
    } finally {setLoading(false);}
  },[]);
  useEffect(()=>{const timer=window.setTimeout(()=>void load(),0);return()=>window.clearTimeout(timer);},[load]);

  return <section className="p-8">
    <div className="mb-6"><h2 className="text-lg font-bold">Log Aktivitas AI</h2><p className="text-sm text-slate-500">Riwayat instruksi, langkah yang dijalankan, status, dan keputusan penjual.</p></div>
    {error&&<p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {loading?<div className="rounded-xl border bg-white p-8 text-sm text-slate-500">Memuat aktivitas...</div>:
      runs.length===0?<div className="rounded-xl border bg-white p-8 text-sm text-slate-500">Belum ada aktivitas agen.</div>:
      <div className="space-y-4">{runs.map(run=><article key={run.id} className="rounded-xl border bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold">{run.instruction}</h3><p className="mt-1 text-sm text-slate-500">{run.summary||"Belum ada ringkasan hasil."}</p></div><div className="text-right"><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">{statusNames[run.status]||run.status}</span><p className="mt-2 text-xs text-slate-500">{new Date(run.created_at).toLocaleString("id-ID")} · {run.steps}/8 langkah</p></div></div>
        {run.actions.length>0&&<div className="mt-4 divide-y rounded-lg border">{run.actions.map((action,index)=><details key={`${action.step}-${index}`} className="p-3"><summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-sm"><b>Langkah {action.step} · {actionNames[action.name]||action.name}</b><span>{statusNames[action.status]||action.status}</span></summary>{action.error&&<p className="mt-2 text-sm text-red-700">{action.error}</p>}</details>)}</div>}
        {run.approvals.length>0&&<div className="mt-3 text-xs text-slate-500">Keputusan: {run.approvals.map(item=>`${item.action} — ${statusNames[item.status]||item.status}${item.decision_note?` (${item.decision_note})`:""}`).join("; ")}</div>}
      </article>)}</div>}
    <div className="mt-10 mb-4"><h2 className="text-lg font-bold">Log pesan WhatsApp</h2><p className="text-sm text-slate-500">Riwayat persetujuan, hasil kirim manual, dan percobaan ulang.</p></div>
    {!whatsappLogAvailable?<div className="rounded-xl border bg-amber-50 p-5 text-sm text-amber-900">Log WhatsApp belum tersedia. Jalankan migrasi whatsapp_notifications.sql setelah workflow.sql.</div>:whatsappEvents.length===0?<div className="rounded-xl border bg-white p-6 text-sm text-slate-500">Belum ada pesan WhatsApp.</div>:<div className="space-y-3">{whatsappEvents.map((event,index)=><article key={String(event.id??index)} className="rounded-xl border bg-white p-4"><div className="flex flex-wrap justify-between gap-2"><b>{String(event.customer_name??"Pembeli")} · {String(event.order_id??"")}</b><span className="text-xs text-slate-500">{String(event.status??"")}{typeof event.outbox_status==="string"?` · ${event.outbox_status}`:""}</span></div><p className="mt-1 text-xs text-slate-500">{String(event.event_type??"")} · {new Date(String(event.created_at)).toLocaleString("id-ID")} · {Number(event.attempt_count??0)} percobaan</p>{typeof event.decision_note==="string"&&<p className="mt-2 text-sm text-slate-600">Catatan: {event.decision_note}</p>}{Array.isArray(event.attempts)&&event.attempts.length>0&&<p className="mt-2 text-xs text-slate-600">{(event.attempts as Array<Record<string,unknown>>).map(attempt=>`${String(attempt.outcome)}${attempt.note?`: ${String(attempt.note)}`:""}`).join(" · ")}</p>}{typeof event.last_error==="string"&&<p className="mt-2 text-sm text-red-700">{event.last_error}</p>}</article>)}</div>}
  </section>;
}
