"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bell, ChevronDown } from "lucide-react";
import AuthGate from "@/components/AuthGate";
import { getBrowserSupabase } from "@/lib/supabase";

type Order = {
  id:string;
  customer_name:string;
  whatsapp:string;
  pickup_date:string;
  items:{menu_id:string;quantity:number}[];
  status:"draft"|"terkonfirmasi";
  created_at:string;
};

const menuNames: Record<string,string> = {
  brownies:"Brownies Cokelat",
  lapis:"Lapis Legit",
  nasi:"Nasi Kotak Komplit",
};

const nav = [
  ["Ringkasan","/"],["Pesanan","/pesanan"],["Menu dan Produk","/menu-dan-produk"],
  ["Resep dan Bahan","/resep-dan-bahan"],["Stok Bahan","/stok-bahan"],["Pemasok","/pemasok"],
  ["Pengadaan Bahan","/pengadaan-bahan"],["Jadwal Produksi","/jadwal-produksi"],["AI Agent","/ai-agent"],
  ["Persetujuan","/persetujuan"],["Log Aktivitas","/log-aktivitas"],["Pengaturan","/pengaturan"],
];

export default function OrdersPage() {
  const [orders,setOrders] = useState<Order[]>([]);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState("");

  const loadOrders = useCallback(async () => {
    try {
      const supabase = getBrowserSupabase();
      const {data:{session}} = supabase ? await supabase.auth.getSession() : {data:{session:null}};
      if (!session) throw new Error("Sesi penjual tidak ditemukan. Silakan masuk kembali.");
      const res = await fetch("/api/orders",{
        cache:"no-store",
        headers:{Authorization:"Bearer " + session.access_token},
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Pesanan tidak dapat dimuat.");
      setOrders(data.orders || []);
      setError("");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Pesanan tidak dapat dimuat.");
    } finally {
      setLoading(false);
    }
  },[]);

  useEffect(()=>{
    const timer=window.setTimeout(()=>{ void loadOrders(); },0);
    return ()=>window.clearTimeout(timer);
  },[loadOrders]);

  async function confirm(id:string) {
    setError("");
    try {
      const supabase = getBrowserSupabase();
      const {data:{session}} = supabase ? await supabase.auth.getSession() : {data:{session:null}};
      if (!session) throw new Error("Sesi penjual tidak ditemukan. Silakan masuk kembali.");
      const res = await fetch("/api/orders",{
        method:"PATCH",
        headers:{"Content-Type":"application/json",Authorization:"Bearer " + session.access_token},
        body:JSON.stringify({id,status:"terkonfirmasi"}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Pesanan tidak dapat dikonfirmasi.");
      setOrders(current=>current.map(order=>order.id===id?{...order,status:"terkonfirmasi"}:order));
    } catch (confirmError) {
      setError(confirmError instanceof Error ? confirmError.message : "Pesanan tidak dapat dikonfirmasi.");
    }
  }

  return (
    <AuthGate>
    <main className="min-h-screen bg-[#f4f6f8] text-slate-900">
      <aside className="fixed left-0 top-0 z-20 h-screen w-[248px] bg-[#101c2c] text-slate-300">
        <div className="flex h-[72px] items-center gap-3 px-6"><div className="grid h-9 w-9 place-items-center rounded-xl bg-[#f4b83f] text-[#101c2c] font-black">P</div><div><div className="font-bold text-white">PO-Pintar</div><div className="text-[11px] text-slate-400">Agen Pengelola PO</div></div></div>
        <nav className="px-3 pt-3">{nav.map(([label,href])=><Link key={label} href={href} className={'mb-1 flex h-10 items-center rounded-lg px-3 text-[13px] '+(href==='/pesanan'?'bg-[#1f3047] text-white':'hover:bg-white/5')}>{label}</Link>)}</nav>
      </aside>
      <div className="ml-[248px]">
        <header className="sticky top-0 z-10 flex h-[72px] items-center justify-between border-b bg-white px-8"><div><p className="text-xs text-slate-500">Dashboard Penjual</p><h1 className="text-xl font-bold">Pesanan</h1></div><div className="flex items-center gap-3"><Link href="/pesan" className="rounded-lg border px-4 py-2 text-sm font-semibold">Lihat halaman pembeli</Link><button className="relative grid h-10 w-10 place-items-center rounded-full border"><Bell size={18}/><span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-red-500"/></button></div></header>
        <section className="p-8">
          <div className="mb-6 flex items-end justify-between"><div><h2 className="text-lg font-bold">Pesanan Masuk</h2><p className="text-sm text-slate-500">Pesanan publik disimpan sebagai draf untuk ditinjau.</p></div><button onClick={()=>{setLoading(true);void loadOrders();}} className="flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm">Segarkan <ChevronDown size={15}/></button></div>
          {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          <div className="rounded-xl border bg-white">
            {loading ? <div className="p-8 text-sm text-slate-500">Memuat pesanan...</div> :
            orders.length === 0 ? <div className="p-10 text-center"><p className="font-semibold">Belum ada pesanan</p><p className="mt-1 text-sm text-slate-500">Pesanan dari halaman pembeli akan muncul di sini.</p></div> :
            <table className="w-full text-left text-sm"><thead className="border-b text-xs text-slate-500"><tr><th className="px-5 py-3">Pesanan</th><th>Pembeli</th><th>Menu</th><th>Tanggal ambil</th><th>Status</th><th></th></tr></thead><tbody>{orders.map(order=><tr key={order.id} className="border-b last:border-0"><td className="px-5 py-4 font-semibold">{order.id}</td><td><div className="font-semibold">{order.customer_name}</div><div className="text-xs text-slate-500">{order.whatsapp}</div></td><td>{order.items.map(item=>(menuNames[item.menu_id]||item.menu_id)+' × '+item.quantity).join(', ')}</td><td>{new Date(order.pickup_date).toLocaleDateString('id-ID',{day:'numeric',month:'short',year:'numeric'})}</td><td><span className={'rounded-full px-2.5 py-1 text-xs font-semibold '+(order.status==='terkonfirmasi'?'bg-emerald-50 text-emerald-700':'bg-amber-50 text-amber-700')}>{order.status==='terkonfirmasi'?'Terkonfirmasi':'Draf'}</span></td><td>{order.status==='draft' && <button onClick={()=>void confirm(order.id)} className="mr-5 rounded-lg border px-3 py-1.5 text-xs font-bold">Konfirmasi</button>}</td></tr>)}</tbody></table>}
          </div>
        </section>
      </div>
    </main>
    </AuthGate>
  );
}"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Bell, ChevronDown } from "lucide-react";
import AuthGate from "@/components/AuthGate";

type Order = {
  id:string;
  customer_name:string;
  whatsapp:string;
  pickup_date:string;
  items:{menu_id:string;quantity:number}[];
  status:"draft"|"terkonfirmasi";
  created_at:string;
};

const menuNames: Record<string,string> = {
  brownies:"Brownies Cokelat",
  lapis:"Lapis Legit",
  nasi:"Nasi Kotak Komplit",
};

const nav = [
  ["Ringkasan","/"],["Pesanan","/pesanan"],["Menu dan Produk","/menu-dan-produk"],
  ["Resep dan Bahan","/resep-dan-bahan"],["Stok Bahan","/stok-bahan"],["Pemasok","/pemasok"],
  ["Pengadaan Bahan","/pengadaan-bahan"],["Jadwal Produksi","/jadwal-produksi"],["AI Agent","/ai-agent"],
  ["Persetujuan","/persetujuan"],["Log Aktivitas","/log-aktivitas"],["Pengaturan","/pengaturan"],
];

export default function OrdersPage() {
  const [orders,setOrders] = useState<Order[]>([]);
  const [loading,setLoading] = useState(true);

  async function loadOrders() {
    const res = await fetch("/api/orders",{cache:"no-store"});
    if (res.ok) {
      const data = await res.json();
      setOrders(data.orders || []);
    }
    setLoading(false);
  }

  useEffect(()=>{ loadOrders(); },[]);

  async function confirm(id:string) {
    const res = await fetch("/api/orders",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,status:"terkonfirmasi"})});
    if (res.ok) setOrders(current=>current.map(order=>order.id===id?{...order,status:"terkonfirmasi"}:order));
  }

  return (
    <AuthGate>
    <main className="min-h-screen bg-[#f4f6f8] text-slate-900">
      <aside className="fixed left-0 top-0 z-20 h-screen w-[248px] bg-[#101c2c] text-slate-300">
        <div className="flex h-[72px] items-center gap-3 px-6"><div className="grid h-9 w-9 place-items-center rounded-xl bg-[#f4b83f] text-[#101c2c] font-black">P</div><div><div className="font-bold text-white">PO-Pintar</div><div className="text-[11px] text-slate-400">Agen Pengelola PO</div></div></div>
        <nav className="px-3 pt-3">{nav.map(([label,href])=><Link key={label} href={href} className={`mb-1 flex h-10 items-center rounded-lg px-3 text-[13px] ${href==="/pesanan"?"bg-[#1f3047] text-white":"hover:bg-white/5"}`}>{label}</Link>)}</nav>
      </aside>
      <div className="ml-[248px]">
        <header className="sticky top-0 z-10 flex h-[72px] items-center justify-between border-b bg-white px-8"><div><p className="text-xs text-slate-500">Dashboard Penjual</p><h1 className="text-xl font-bold">Pesanan</h1></div><div className="flex items-center gap-3"><Link href="/pesan" className="rounded-lg border px-4 py-2 text-sm font-semibold">Lihat halaman pembeli</Link><button className="relative grid h-10 w-10 place-items-center rounded-full border"><Bell size={18}/><span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-red-500"/></button></div></header>
        <section className="p-8">
          <div className="mb-6 flex items-end justify-between"><div><h2 className="text-lg font-bold">Pesanan Masuk</h2><p className="text-sm text-slate-500">Pesanan publik disimpan sebagai draf untuk ditinjau.</p></div><button onClick={loadOrders} className="flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm">Segarkan <ChevronDown size={15}/></button></div>
          <div className="rounded-xl border bg-white">
            {loading ? <div className="p-8 text-sm text-slate-500">Memuat pesanan...</div> :
            orders.length === 0 ? <div className="p-10 text-center"><p className="font-semibold">Belum ada pesanan</p><p className="mt-1 text-sm text-slate-500">Pesanan dari halaman pembeli akan muncul di sini.</p></div> :
            <table className="w-full text-left text-sm"><thead className="border-b text-xs text-slate-500"><tr><th className="px-5 py-3">Pesanan</th><th>Pembeli</th><th>Menu</th><th>Tanggal ambil</th><th>Status</th><th></th></tr></thead><tbody>{orders.map(order=><tr key={order.id} className="border-b last:border-0"><td className="px-5 py-4 font-semibold">{order.id}</td><td><div className="font-semibold">{order.customer_name}</div><div className="text-xs text-slate-500">{order.whatsapp}</div></td><td>{order.items.map(item=>`${menuNames[item.menu_id]} × ${item.quantity}`).join(", ")}</td><td>{new Date(order.pickup_date).toLocaleDateString("id-ID",{day:"numeric",month:"short",year:"numeric"})}</td><td><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${order.status==="terkonfirmasi"?"bg-emerald-50 text-emerald-700":"bg-amber-50 text-amber-700"}`}>{order.status==="terkonfirmasi"?"Terkonfirmasi":"Draf"}</span></td><td>{order.status==="draft" && <button onClick={()=>confirm(order.id)} className="mr-5 rounded-lg border px-3 py-1.5 text-xs font-bold">Konfirmasi</button>}</td></tr>)}</tbody></table>}
          </div>
        </section>
      </div>
    </main>
    </AuthGate>
  );
}
