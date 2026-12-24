"use client";

import { Search } from "lucide-react";
import { useEffect, useState } from "react";

export default function StatusPage() {
  const [token,setToken]=useState("");
  const [status,setStatus]=useState<string|null>(null);
  const [loading,setLoading]=useState(false);
  useEffect(()=>{ setToken(new URLSearchParams(window.location.search).get("token")||""); },[]);
  async function checkStatus(){
    if(!token.trim()) return;
    setLoading(true);
    const res=await fetch(`/api/orders?token=${encodeURIComponent(token.trim())}`);
    if(res.ok){const order=await res.json();setStatus(order.status==="terkonfirmasi"?"Terkonfirmasi":"Menunggu konfirmasi penjual");}
    else setStatus("Token tidak ditemukan");
    setLoading(false);
  }
  useEffect(()=>{ if(token) void checkStatus(); },[]);
  return (
    <main className="min-h-screen bg-[#f7f8fa]">
      <header className="border-b bg-white"><div className="mx-auto max-w-3xl px-6 py-4 font-bold">Dapur Rasa Ibu</div></header>
      <div className="mx-auto max-w-md px-6 py-20">
        <div className="rounded-xl border bg-white p-6">
          <h1 className="text-xl font-bold">Cek status pesanan</h1>
          <p className="mt-1 text-sm text-slate-500">Masukkan token pada tautan pesanan Anda.</p>
          <div className="mt-5 flex gap-2">
            <input value={token} onChange={e=>setToken(e.target.value)} className="min-w-0 flex-1 rounded-lg border px-3 py-2.5" placeholder="Token pesanan"/>
            <button onClick={checkStatus} disabled={loading} className="grid h-11 w-11 place-items-center rounded-lg bg-slate-900 text-white disabled:opacity-50"><Search size={18}/></button>
          </div>
          {status && <div className={`mt-5 rounded-lg p-4 ${status==="Terkonfirmasi"?"bg-emerald-50":"bg-amber-50"}`}><span className="text-xs font-bold text-slate-600">STATUS</span><p className="mt-1 font-bold">{loading?"Memeriksa...":status}</p></div>}
        </div>
      </div>
    </main>
  );
}
