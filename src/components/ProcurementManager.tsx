"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase";

type PurchaseItem={ingredient_id:string;ingredient_name:string|null;quantity:number;unit:string|null};
type Purchase={id:string;supplier_name:string;supplier_contact:string|null;items:PurchaseItem[];whatsapp_message:string;status:"dipesan"|"diterima"|"dibatalkan";created_at:string;received_at:string|null};

export default function ProcurementManager() {
  const [purchases,setPurchases]=useState<Purchase[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const load=useCallback(async()=>{
    try {
      const supabase=getBrowserSupabase();
      const {data:{session}}=supabase?await supabase.auth.getSession():{data:{session:null}};
      if(!session) throw new Error("Sesi penjual tidak ditemukan.");
      const response=await fetch("/api/workflow/purchases",{cache:"no-store",headers:{Authorization:`Bearer ${session.access_token}`}});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Pengadaan tidak dapat dimuat.");
      setPurchases(data.purchases||[]);
    } catch(caught) {
      setError(caught instanceof Error?caught.message:"Pengadaan tidak dapat dimuat.");
    } finally {setLoading(false);}
  },[]);
  useEffect(()=>{const timer=window.setTimeout(()=>void load(),0);return()=>window.clearTimeout(timer);},[load]);

  return <section className="p-8">
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-bold">Pengadaan Bahan</h2><p className="text-sm text-slate-500">Pesanan pembelian tercatat setelah persetujuan. Sistem tidak mengirim pesan ke pemasok otomatis.</p></div><Link href="/ai-agent" className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white">Buka AI Agent</Link></div>
    {error&&<p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {loading?<div className="rounded-xl border bg-white p-8 text-sm text-slate-500">Memuat daftar pengadaan...</div>:
      purchases.length===0?<div className="rounded-xl border bg-white p-8 text-sm text-slate-500">Belum ada pesanan pembelian. Pastikan resep, stok, pemasok, dan hubungan pemasok-bahan sudah diatur sebelum meminta agen menyiapkan daftar belanja.</div>:
      <div className="space-y-4">{purchases.map(purchase=><article key={purchase.id} className="rounded-xl border bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold">{purchase.supplier_name}</h3><p className="text-sm text-slate-500">{purchase.supplier_contact||"Kontak pemasok belum tersedia"} · {new Date(purchase.created_at).toLocaleString("id-ID")}</p></div><span className={`rounded-full px-3 py-1 text-xs font-bold ${purchase.status==="dipesan"?"bg-amber-50 text-amber-800":purchase.status==="diterima"?"bg-emerald-50 text-emerald-800":"bg-slate-100 text-slate-700"}`}>{purchase.status==="dipesan"?"Disetujui · Menunggu barang":purchase.status==="diterima"?"Barang diterima":"Dibatalkan"}</span></div>
        <ul className="mt-4 space-y-1 text-sm">{purchase.items.map((item,index)=><li key={`${item.ingredient_id}-${index}`}>{item.ingredient_name||"Bahan tidak ditemukan"} — {item.quantity} {item.unit||""}</li>)}</ul>
        <details className="mt-4"><summary className="cursor-pointer text-sm font-semibold">Tampilkan draf pesan pemasok</summary><pre className="mt-2 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm">{purchase.whatsapp_message}</pre></details>
        {purchase.status==="dipesan"&&<p className="mt-4 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">Saat barang tiba, buka AI Agent dan tempel data nota. Sertakan ID pengadaan <code>{purchase.id}</code> agar status pembelian ikut diperbarui setelah persetujuan penerimaan.</p>}
      </article>)}</div>}
  </section>;
}
