"use client";

import { useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase";

type Day={
  date:string;confirmed_orders:number;draft_orders:number;confirmed_units:number;draft_units:number;
  confirmed_products:Record<string,number>;draft_products:Record<string,number>;
  period:{id:string;name:string}|null;capacity:number|null;over_capacity:boolean;capacity_note:string|null;
};
type MenuProduct={code:string;name:string};

function isMenuProduct(value:unknown):value is MenuProduct {
  return typeof value==="object"&&value!==null&&"code" in value&&typeof value.code==="string"&&"name" in value&&typeof value.name==="string";
}

function dayString(date:Date) { return date.toISOString().slice(0,10); }
function dayAfter(value:string,days:number) {
  const date=new Date(`${value}T00:00:00.000Z`);date.setUTCDate(date.getUTCDate()+days);return dayString(date);
}

export default function ProductionSchedule() {
  const today=dayString(new Date());
  const [from,setFrom]=useState(today);
  const [to,setTo]=useState(dayAfter(today,14));
  const [schedule,setSchedule]=useState<Day[]>([]);
  const [menuNames,setMenuNames]=useState<Record<string,string>>({});
  const [loading,setLoading]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const [error,setError]=useState("");

  async function load() {
    setLoading(true);setError("");
    try {
      const supabase=getBrowserSupabase();
      const {data:{session}}=supabase?await supabase.auth.getSession():{data:{session:null}};
      if(!session) throw new Error("Sesi penjual tidak ditemukan.");
      const query=new URLSearchParams({from,to});
      const headers={Authorization:`Bearer ${session.access_token}`};
      const [response,productsResponse]=await Promise.all([
        fetch(`/api/workflow/schedule?${query}`,{cache:"no-store",headers}),
        fetch("/api/workflow/products",{cache:"no-store",headers}),
      ]);
      const [data,productsData]=await Promise.all([response.json(),productsResponse.json()]);
      if(!response.ok) throw new Error(data.error||"Jadwal produksi tidak dapat dimuat.");
      if(!productsResponse.ok) throw new Error(productsData.error||"Nama menu tidak dapat dimuat.");
      if(!Array.isArray(productsData.products)||!productsData.products.every(isMenuProduct)) throw new Error("Format data menu dari server tidak valid.");
      const names:Record<string,string>={};
      for(const product of productsData.products) names[product.code]=product.name;
      setMenuNames(names);
      setSchedule(data.schedule||[]);setLoaded(true);
    } catch(caught) {
      setError(caught instanceof Error?caught.message:"Jadwal produksi tidak dapat dimuat.");
    } finally {setLoading(false);}
  }

  return <section className="p-8">
    <div className="mb-6"><h2 className="text-lg font-bold">Jadwal Produksi</h2><p className="text-sm text-slate-500">Rekap kuantitas berdasarkan tanggal pengambilan. Pesanan draf ditampilkan terpisah; kapasitas dihitung dari periode PO aktif.</p></div>
    <div className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border bg-white p-5">
      <label className="text-xs font-semibold">Dari<input type="date" value={from} onChange={event=>setFrom(event.target.value)} className="mt-1 block rounded-lg border p-2 text-sm" /></label>
      <label className="text-xs font-semibold">Sampai<input type="date" value={to} onChange={event=>setTo(event.target.value)} className="mt-1 block rounded-lg border p-2 text-sm" /></label>
      <button disabled={loading} onClick={()=>void load()} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{loading?"Menghitung...":"Susun jadwal"}</button>
    </div>
    {error&&<p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {loaded&&schedule.length===0?<p className="rounded-xl border bg-white p-6 text-sm text-slate-500">Tidak ada tanggal dalam rentang yang dipilih.</p>:
      loaded&&<div className="space-y-3">{schedule.map(day=>{
        const hasOrders=day.confirmed_orders+day.draft_orders>0;
        if(!hasOrders&&!day.capacity_note) return null;
        return <article key={`${day.date}-${day.period?.id ?? "unassigned"}`} className={`rounded-xl border bg-white p-5 ${day.over_capacity?"border-red-300":""}`}>
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold">{new Date(`${day.date}T12:00:00`).toLocaleDateString("id-ID",{weekday:"long",day:"numeric",month:"long",year:"numeric"})}</h3><p className="text-sm text-slate-500">{day.period?.name||"Periode PO belum terhubung"}</p></div><div className="text-right text-sm"><b>{day.confirmed_units} unit dikonfirmasi</b><p className="text-xs text-slate-500">{day.draft_units} unit masih draf</p></div></div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2"><p className="rounded-lg bg-slate-50 p-3 text-sm">Pesanan terkonfirmasi: {day.confirmed_orders} · Draf: {day.draft_orders}</p><p className={`rounded-lg p-3 text-sm ${day.over_capacity?"bg-red-50 text-red-800":"bg-slate-50"}`}>Kapasitas harian: {day.capacity??"belum diketahui"} unit</p></div>
          {Object.keys(day.confirmed_products).length>0&&<p className="mt-3 text-sm"><b>Menu terkonfirmasi:</b> {Object.entries(day.confirmed_products).map(([code,quantity])=>`${menuNames[code]||code} × ${quantity}`).join(", ")}</p>}
          {Object.keys(day.draft_products).length>0&&<p className="mt-1 text-sm text-slate-600"><b>Menu draf (provisional):</b> {Object.entries(day.draft_products).map(([code,quantity])=>`${menuNames[code]||code} × ${quantity}`).join(", ")}</p>}
          {day.capacity_note&&<p className="mt-3 text-sm text-amber-800">{day.capacity_note}</p>}
          {day.over_capacity&&<p role="alert" className="mt-3 text-sm font-bold text-red-700">Pesanan terkonfirmasi melebihi kapasitas yang tercatat.</p>}
        </article>;
      })}</div>}
    {!loaded&&!loading&&!error&&<p className="rounded-xl border bg-white p-6 text-sm text-slate-500">Pilih rentang tanggal lalu susun jadwal dari pesanan tersimpan.</p>}
  </section>;
}
