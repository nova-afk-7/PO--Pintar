"use client";

import { Bot, CheckCircle2, Loader2 } from "lucide-react";
import { useState } from "react";

type AgentAction = { name:string; tier:number; status:string };
type AgentResult = { plan:string[]; actions:AgentAction[]; status:string; result?:Record<string,unknown> };

export default function AgentPanel() {
  const [instruction,setInstruction]=useState("Rekap pesanan minggu ini dan hitung kebutuhan bahan.");
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [result,setResult]=useState<AgentResult|null>(null);

  async function runAgent() {
    if (!instruction.trim()) { setError("Instruksi tidak boleh kosong."); return; }
    setLoading(true); setError(""); setResult(null);
    try {
      const response=await fetch("/api/agent",{method:"POST",headers:{ "Content-Type":"application/json" },body:JSON.stringify({instruction})});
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
          {error && <p className="mt-2 text-sm font-semibold text-red-600">{error}</p>}
          <button type="button" onClick={runAgent} disabled={loading} className="mt-3 inline-flex min-w-36 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-60">
            {loading ? <><Loader2 size={16} className="animate-spin"/> Menjalankan...</> : "Jalankan agen"}
          </button>
        </div>
        <div className="rounded-xl border bg-white p-5">
          <h3 className="mb-4 flex items-center gap-2 font-bold"><Bot size={18}/> Rencana agen</h3>
          {result ? <ol className="space-y-3 text-sm text-slate-600">{result.plan.map((step,index)=><li key={step} className="flex items-start gap-2 rounded-lg border p-3"><CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-600"/><span>{index+1}. {step}</span></li>)}</ol> :
          <ol className="space-y-3 text-sm text-slate-600"><li className="rounded-lg border p-3">1. Membaca pesanan periode aktif</li><li className="rounded-lg border p-3">2. Menghitung kebutuhan berdasarkan resep</li><li className="rounded-lg border p-3">3. Membandingkan hasil dengan stok batch</li></ol>}
        </div>
      </div>
      {result && <div className="mt-5 rounded-xl border bg-white p-5"><div className="mb-4 flex items-center justify-between"><h3 className="font-bold">Hasil eksekusi</h3><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${result.status==="menunggu_persetujuan"?"bg-amber-50 text-amber-700":"bg-emerald-50 text-emerald-700"}`}>{result.status==="menunggu_persetujuan"?"Menunggu persetujuan":"Berhasil"}</span></div><div className="grid gap-3 md:grid-cols-2">{result.actions.map((action)=><div key={action.name} className="flex items-center justify-between rounded-lg border p-3 text-sm"><div><b>{action.name}</b><p className="text-xs text-slate-500">Tingkat {action.tier}</p></div><span className="text-xs font-semibold text-slate-600">{action.status}</span></div>)}</div>{result.result && <pre className="mt-4 overflow-auto rounded-lg bg-slate-950 p-4 text-xs text-slate-100">{JSON.stringify(result.result,null,2)}</pre>}</div>}
    </section>
  );
}
