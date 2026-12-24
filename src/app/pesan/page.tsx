"use client";

import { useState } from "react";
import { CalendarDays, Check, Minus, Plus, ShoppingBag } from "lucide-react";

const menus = [
  { id:"brownies", name:"Brownies Cokelat", desc:"Brownies lembut premium dengan topping cokelat", price:65000, quota:24, color:"from-amber-700 to-orange-400" },
  { id:"lapis", name:"Lapis Legit", desc:"Lapis legit 20 lapis, lembut dan harum rempah", price:120000, quota:12, color:"from-yellow-800 to-amber-400" },
  { id:"nasi", name:"Nasi Kotak Komplit", desc:"Ayam, sayur, kerupuk, buah, dan nasi hangat", price:35000, quota:40, color:"from-emerald-700 to-lime-400" },
];

export default function PublicOrderPage() {
  const [qty, setQty] = useState<Record<string,number>>({});
  const [created, setCreated] = useState<string|null>(null);
  const items = menus.filter(m => (qty[m.id]||0)>0);
  const total = items.reduce((s,m)=>s+m.price*(qty[m.id]||0),0);

  async function submit(e:React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!items.length) return alert("Pilih minimal satu menu.");
    const form = new FormData(e.currentTarget);
    const res = await fetch("/api/orders", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({
      customer_name:form.get("name"), whatsapp:form.get("whatsapp"), pickup_date:form.get("date"),
      items:items.map(m=>({menu_id:m.id, quantity:qty[m.id]}))
    })});
    const data = await res.json();
    if (!res.ok) return alert(data.error || "Pesanan gagal dibuat.");
    setCreated(data.status_token);
  }

  return (
    <main className="min-h-screen bg-[#f7f8fa]">
      <header className="border-b bg-white"><div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4"><div className="flex items-center gap-3"><div className="grid h-10 w-10 place-items-center rounded-xl bg-[#f4b83f] font-black">P</div><div><b>Dapur Rasa Ibu</b><p className="text-xs text-slate-500">Pre-Order 28–30 Desember 2026</p></div></div><a href="/pesan/status" className="text-sm font-semibold text-slate-700">Cek status pesanan</a></div></header>
      {created ? <div className="mx-auto max-w-lg px-6 py-24 text-center"><div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-emerald-100 text-emerald-700"><Check size={30}/></div><h1 className="mt-5 text-3xl font-bold">Pesanan diterima</h1><p className="mt-2 text-slate-500">Pesanan Anda masih berstatus draf menunggu penjual mengonfirmasi.</p><a className="mt-6 inline-block rounded-lg bg-slate-900 px-5 py-3 text-sm font-bold text-white" href={`/pesan/status?token=${created}`}>Lihat status pesanan</a></div> :
      <div className="mx-auto grid max-w-6xl gap-6 px-6 py-8 lg:grid-cols-[1fr_340px]">
        <section>
          <div className="mb-5 rounded-xl border bg-white p-5"><div className="flex items-center gap-3"><CalendarDays className="text-amber-600"/><div><p className="font-bold">Periode Pre-Order Aktif</p><p className="text-sm text-slate-500">Ambil pesanan pada 28–30 Desember 2026</p></div></div></div>
          <h1 className="mb-4 text-2xl font-bold">Pilih menu</h1>
          <div className="grid gap-4 md:grid-cols-2">
            {menus.map(m => <article key={m.id} className="overflow-hidden rounded-xl border bg-white"><div className={`h-36 bg-gradient-to-br ${m.color}`}><div className="grid h-full place-items-center text-5xl text-white/70">◉</div></div><div className="p-4"><div className="flex justify-between gap-3"><div><h2 className="font-bold">{m.name}</h2><p className="mt-1 min-h-10 text-sm text-slate-500">{m.desc}</p></div><span className="shrink-0 rounded-full bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-700">Sisa {m.quota-(qty[m.id]||0)}</span></div><div className="mt-4 flex items-center justify-between"><b>Rp{m.price.toLocaleString("id-ID")}</b><div className="flex items-center gap-2"><button type="button" onClick={()=>setQty(q=>({...q,[m.id]:Math.max(0,(q[m.id]||0)-1)}))} className="grid h-8 w-8 place-items-center rounded-lg border"><Minus size={14}/></button><span className="w-5 text-center font-bold">{qty[m.id]||0}</span><button type="button" disabled={(qty[m.id]||0)>=m.quota} onClick={()=>setQty(q=>({...q,[m.id]:Math.min(m.quota,(q[m.id]||0)+1)}))} className="grid h-8 w-8 place-items-center rounded-lg bg-slate-900 text-white disabled:opacity-40"><Plus size={14}/></button></div></div></div></article>)}
          </div>
        </section>
        <aside className="h-fit rounded-xl border bg-white p-5 lg:sticky lg:top-5"><h2 className="mb-4 flex items-center gap-2 font-bold"><ShoppingBag size={18}/> Ringkasan pesanan</h2><form onSubmit={submit}>
          <label className="mb-3 block text-sm font-semibold">Nama pembeli<input name="name" required className="mt-1 w-full rounded-lg border px-3 py-2.5 font-normal" placeholder="Nama lengkap"/></label>
          <label className="mb-3 block text-sm font-semibold">Nomor WhatsApp<input name="whatsapp" required className="mt-1 w-full rounded-lg border px-3 py-2.5 font-normal" placeholder="08xxxxxxxxxx"/></label>
          <label className="mb-4 block text-sm font-semibold">Tanggal pengambilan<input name="date" type="date" required min="2026-12-28" max="2026-12-30" className="mt-1 w-full rounded-lg border px-3 py-2.5 font-normal"/></label>
          <div className="border-t py-4">{items.length ? items.map(m=><div key={m.id} className="mb-2 flex justify-between text-sm"><span>{m.name} × {qty[m.id]}</span><b>Rp{(m.price*qty[m.id]).toLocaleString("id-ID")}</b></div>):<p className="text-sm text-slate-400">Belum ada menu dipilih</p>}</div>
          <div className="mb-4 flex justify-between border-t pt-4"><span>Total</span><b className="text-lg">Rp{total.toLocaleString("id-ID")}</b></div>
          <button className="w-full rounded-lg bg-[#f4b83f] py-3 font-bold text-slate-900">Buat pesanan</button>
        </form></aside>
      </div>}
    </main>
  );
}
