"use client";

import { Search } from "lucide-react";
import { useEffect, useState } from "react";

async function fetchStatus(token:string) {
  const res=await fetch('/api/orders?token='+encodeURIComponent(token.trim()),{cache:'no-store'});
  const data=await res.json();
  if(!res.ok) return data.error||'Token tidak ditemukan';
  return data.status==='terkonfirmasi'?'Terkonfirmasi':'Menunggu konfirmasi penjual';
}

export default function StatusPage() {
  const [token,setToken]=useState('');
  const [status,setStatus]=useState<string|null>(null);
  const [loading,setLoading]=useState(false);
  useEffect(()=>{
    const queryToken=new URLSearchParams(window.location.search).get('token')||'';
    if(!queryToken) return;
    void fetchStatus(queryToken).then(result=>{
      setToken(queryToken);
      setStatus(result);
    }).catch(()=>{
      setToken(queryToken);
      setStatus('Tidak dapat terhubung. Periksa koneksi lalu coba lagi.');
    });
  },[]);
  async function checkStatus(value=token){
    if(!value.trim()) return;
    setLoading(true);
    setStatus(null);
    try {
      setStatus(await fetchStatus(value));
    } catch {
      setStatus('Tidak dapat terhubung. Periksa koneksi lalu coba lagi.');
    } finally {
      setLoading(false);
    }
  }
  return (
    <main className="min-h-screen bg-[#f7f8fa]">
      <header className="border-b bg-white"><div className="mx-auto max-w-3xl px-6 py-4 font-bold">Dapur Rasa Ibu</div></header>
      <div className="mx-auto max-w-md px-6 py-20">
        <div className="rounded-xl border bg-white p-6">
          <h1 className="text-xl font-bold">Cek status pesanan</h1>
          <p className="mt-1 text-sm text-slate-500">Masukkan token pada tautan pesanan Anda.</p>
          <div className="mt-5 flex gap-2">
            <input value={token} onChange={e=>setToken(e.target.value)} className="min-w-0 flex-1 rounded-lg border px-3 py-2.5" placeholder="Token pesanan"/>
            <button onClick={()=>void checkStatus()} disabled={loading||!token.trim()} aria-label="Cari status pesanan" className="grid h-11 w-11 place-items-center rounded-lg bg-slate-900 text-white disabled:opacity-50"><Search size={18}/></button>
          </div>
          {loading && <p className="mt-4 text-sm text-slate-500">Memeriksa status pesanan...</p>}
          {status && <div className={'mt-5 rounded-lg p-4 '+(status==='Terkonfirmasi'?'bg-emerald-50':status==='Menunggu konfirmasi penjual'?'bg-amber-50':'bg-red-50')}><span className="text-xs font-bold text-slate-600">STATUS</span><p className="mt-1 font-bold">{status}</p></div>}
        </div>
      </div>
    </main>
  );
}
