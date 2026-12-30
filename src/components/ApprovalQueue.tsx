"use client";

import { useCallback, useEffect, useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase";

type Approval = {
  id:string;
  action:string;
  arguments:Record<string,unknown>;
  impact:Record<string,unknown>;
  status:string;
  created_at:string;
  instruction:string;
};
type WhatsAppApproval = {
  id:string;
  kind:string;
  event_type:string;
  order_id:string;
  customer_name:string;
  from_status:string|null;
  to_status:string|null;
  new_pickup_date:string|null;
  reason:string|null;
  message:string;
  skip_reason:string|null;
  created_at:string;
};
type WhatsAppOutbox = {
  id:string;
  order_id:string;
  event_type:string;
  recipient_name:string;
  recipient_phone:string;
  message:string;
  status:string;
  skip_reason:string|null;
  last_error:string|null;
  attempt_count:number;
  created_at:string;
};

const actionLabels:Record<string,string>={
  confirm_orders:"Konfirmasi pesanan",
  close_po:"Tutup periode pre-order",
  purchase_order:"Siapkan pesanan pembelian",
  receive_goods:"Catat barang masuk",
};

export default function ApprovalQueue() {
  const [approvals,setApprovals]=useState<Approval[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState("");
  const [notes,setNotes]=useState<Record<string,string>>({});
  const [edits,setEdits]=useState<Record<string,string>>({});
  const [editing,setEditing]=useState<Record<string,boolean>>({});
  const [whatsappApprovals,setWhatsappApprovals]=useState<WhatsAppApproval[]>([]);
  const [whatsappOutbox,setWhatsappOutbox]=useState<WhatsAppOutbox[]>([]);
  const [whatsappEvents,setWhatsappEvents]=useState<Array<Record<string,unknown>>>([]);
  const [whatsappError,setWhatsappError]=useState("");
  const [whatsappEdits,setWhatsappEdits]=useState<Record<string,string>>({});
  const [whatsappNotes,setWhatsappNotes]=useState<Record<string,string>>({});

  const load=useCallback(async()=>{
    try {
      const supabase=getBrowserSupabase();
      const {data:{session}}=supabase?await supabase.auth.getSession():{data:{session:null}};
      if(!session) throw new Error("Sesi penjual tidak ditemukan.");
      const response=await fetch("/api/workflow/approvals",{cache:"no-store",headers:{Authorization:`Bearer ${session.access_token}`}});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Antrean persetujuan tidak dapat dimuat.");
      setApprovals(data.approvals||[]);
      const whatsappResponse=await fetch("/api/workflow/whatsapp",{cache:"no-store",headers:{Authorization:`Bearer ${session.access_token}`}});
      const whatsappData=await whatsappResponse.json();
      if(!whatsappResponse.ok) {
        setWhatsappError(whatsappData.error||"Antrean WhatsApp tidak dapat dimuat.");
      } else {
        setWhatsappError("");
        setWhatsappApprovals(whatsappData.approvals||[]);
        setWhatsappOutbox(whatsappData.outbox||[]);
        setWhatsappEvents(whatsappData.events||[]);
      }
    } catch(caught) {
      setError(caught instanceof Error?caught.message:"Antrean persetujuan tidak dapat dimuat.");
    } finally {setLoading(false);}
  },[]);

  useEffect(()=>{const timer=window.setTimeout(()=>void load(),0);return()=>window.clearTimeout(timer);},[load]);

  async function decide(id:string,decision:"approve"|"reject") {
    setBusy(id);setError("");
    try {
      const supabase=getBrowserSupabase();
      const {data:{session}}=supabase?await supabase.auth.getSession():{data:{session:null}};
      if(!session) throw new Error("Sesi penjual tidak ditemukan.");
      const response=await fetch("/api/workflow/approvals",{method:"PATCH",headers:{"Content-Type":"application/json",Authorization:`Bearer ${session.access_token}`},body:JSON.stringify({mode:"decide",id,decision,note:notes[id]||undefined})});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Keputusan gagal diproses.");
      setApprovals(current=>current.filter(item=>item.id!==id));
    } catch(caught) {
      setError(caught instanceof Error?caught.message:"Keputusan gagal diproses.");
    } finally {setBusy("");}
  }

  async function saveEdit(item:Approval) {
    setBusy(item.id);setError("");
    try {
      let arguments_:unknown;
      try {arguments_=JSON.parse(edits[item.id]??JSON.stringify(item.arguments));}
      catch {throw new Error("Format JSON proposal tidak valid.");}
      if(typeof arguments_!=="object"||arguments_===null||Array.isArray(arguments_)) throw new Error("Proposal harus berupa objek JSON.");
      const supabase=getBrowserSupabase();
      const {data:{session}}=supabase?await supabase.auth.getSession():{data:{session:null}};
      if(!session) throw new Error("Sesi penjual tidak ditemukan.");
      const response=await fetch("/api/workflow/approvals",{method:"PATCH",headers:{"Content-Type":"application/json",Authorization:`Bearer ${session.access_token}`},body:JSON.stringify({mode:"edit",id:item.id,arguments:arguments_})});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Proposal tidak dapat diperbarui.");
      setApprovals(current=>current.map(row=>row.id===item.id?{...row,...data.approval}:row));
      setEditing(current=>({...current,[item.id]:false}));
      setEdits(current=>({...current,[item.id]:JSON.stringify(data.approval.arguments,null,2)}));
    } catch(caught) {
      setError(caught instanceof Error?caught.message:"Proposal tidak dapat diperbarui.");
    } finally {setBusy("");}
  }

  async function whatsappRequest(body:Record<string,unknown>) {
    const supabase=getBrowserSupabase();
    const {data:{session}}=supabase?await supabase.auth.getSession():{data:{session:null}};
    if(!session) throw new Error("Sesi penjual tidak ditemukan.");
    const response=await fetch("/api/workflow/whatsapp",{method:"PATCH",headers:{"Content-Type":"application/json",Authorization:`Bearer ${session.access_token}`},body:JSON.stringify(body)});
    const data=await response.json();
    if(!response.ok) throw new Error(data.error||"Tindakan WhatsApp gagal diproses.");
    return data;
  }

  async function decideWhatsApp(item:WhatsAppApproval,decision:"approve"|"reject") {
    setBusy(item.id);setWhatsappError("");
    try {
      await whatsappRequest({mode:"decide",id:item.id,decision,note:whatsappNotes[item.id]||undefined});
      setWhatsappApprovals(current=>current.filter(row=>row.id!==item.id));
      await load();
    } catch(caught) {
      setWhatsappError(caught instanceof Error?caught.message:"Keputusan WhatsApp gagal diproses.");
    } finally {setBusy("");}
  }

  async function saveWhatsAppMessage(item:WhatsAppApproval) {
    setBusy(item.id);setWhatsappError("");
    try {
      await whatsappRequest({mode:"edit_message",id:item.id,message:whatsappEdits[item.id]??item.message});
      setWhatsappApprovals(current=>current.map(row=>row.id===item.id?{...row,message:whatsappEdits[item.id]??row.message}:row));
      setWhatsappEdits(current=>({...current,[item.id]:whatsappEdits[item.id]??item.message}));
    } catch(caught) {
      setWhatsappError(caught instanceof Error?caught.message:"Pesan WhatsApp gagal diperbarui.");
    } finally {setBusy("");}
  }

  async function openWhatsApp(item:WhatsAppOutbox) {
    const popup=window.open("about:blank","_blank");
    if(!popup) {setWhatsappError("Izinkan pop-up untuk membuka WhatsApp, lalu coba lagi.");return;}
    popup.opener=null;
    setBusy(item.id);setWhatsappError("");
    try {
      const data=await whatsappRequest({mode:"open",id:item.id});
      if(typeof data.whatsapp_url!=="string") throw new Error(data.outbox?.reason||"Pesan tidak dapat dibuka.");
      popup.location.href=data.whatsapp_url;
      await load();
    } catch(caught) {
      popup.close();
      setWhatsappError(caught instanceof Error?caught.message:"WhatsApp tidak dapat dibuka.");
    } finally {setBusy("");}
  }

  async function recordWhatsApp(item:WhatsAppOutbox,result:"terkirim_manual"|"gagal") {
    setBusy(item.id);setWhatsappError("");
    try {
      await whatsappRequest({mode:"record_result",id:item.id,result,note:whatsappNotes[item.id]||undefined});
      await load();
    } catch(caught) {
      setWhatsappError(caught instanceof Error?caught.message:"Hasil kirim tidak dapat dicatat.");
    } finally {setBusy("");}
  }

  async function retryWhatsApp(item:WhatsAppOutbox) {
    setBusy(item.id);setWhatsappError("");
    try {
      await whatsappRequest({mode:"retry",id:item.id});
      await load();
    } catch(caught) {
      setWhatsappError(caught instanceof Error?caught.message:"Kirim ulang tidak dapat disiapkan.");
    } finally {setBusy("");}
  }

  return <section className="p-8">
    <div className="mb-6"><h2 className="text-lg font-bold">Antrean persetujuan</h2><p className="text-sm text-slate-500">Tinjau dampak tindakan. Data akan divalidasi ulang sebelum perubahan diterapkan.</p></div>
    {error&&<p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {whatsappError&&<p role="alert" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{whatsappError}</p>}
    {loading?<div className="rounded-xl border bg-white p-8 text-sm text-slate-500">Memuat persetujuan...</div>:
      approvals.length===0?<div className="rounded-xl border bg-white p-8 text-sm text-slate-500">Tidak ada tindakan yang menunggu persetujuan.</div>:
      <div className="space-y-4">{approvals.map(item=><article key={item.id} className="rounded-xl border bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold">{actionLabels[item.action]||item.action}</h3><p className="mt-1 text-sm text-slate-500">{item.instruction}</p></div><time className="text-xs text-slate-500">{new Date(item.created_at).toLocaleString("id-ID")}</time></div>
        <pre className="mt-4 max-h-80 overflow-auto rounded-lg bg-slate-50 p-4 text-xs leading-5">{JSON.stringify(item.impact,null,2)}</pre>
        <details open={editing[item.id]} className="mt-3 rounded-lg border p-3"><summary onClick={event=>{event.preventDefault();setEditing(current=>({...current,[item.id]:!current[item.id]}));setEdits(current=>current[item.id]?current:{...current,[item.id]:JSON.stringify(item.arguments,null,2)});}} className="cursor-pointer text-sm font-semibold">Edit proposal</summary><p className="mt-2 text-xs text-slate-500">Argumen akan divalidasi ulang dan dampak dihitung ulang oleh database sebelum persetujuan. Jangan mengubah format JSON.</p><textarea aria-label="Argumen proposal JSON" spellCheck={false} value={edits[item.id]??JSON.stringify(item.arguments,null,2)} onChange={event=>setEdits(current=>({...current,[item.id]:event.target.value}))} className="mt-3 h-48 w-full rounded-lg border p-3 font-mono text-xs"/><button disabled={busy===item.id} onClick={()=>void saveEdit(item)} className="mt-2 rounded-lg border px-3 py-1.5 text-xs font-bold disabled:opacity-50">Simpan perubahan</button></details>
        <label className="mt-4 block text-xs font-semibold">Catatan keputusan<input maxLength={500} value={notes[item.id]||""} onChange={event=>setNotes(current=>({...current,[item.id]:event.target.value}))} className="mt-1 w-full rounded-lg border p-2 text-sm" placeholder="Opsional"/></label>
        <div className="mt-4 flex gap-2"><button disabled={busy===item.id} onClick={()=>void decide(item.id,"approve")} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Setujui dan jalankan</button><button disabled={busy===item.id} onClick={()=>void decide(item.id,"reject")} className="rounded-lg border px-4 py-2 text-sm font-bold disabled:opacity-50">Tolak</button></div>
      </article>)}</div>}
    <div className="mt-10 mb-4"><h2 className="text-lg font-bold">Persetujuan perubahan status dan pesan</h2><p className="text-sm text-slate-500">Pesan WhatsApp hanya disiapkan setelah persetujuan; pengiriman dilakukan manual oleh penjual.</p></div>
    {whatsappApprovals.length===0?<div className="rounded-xl border bg-white p-6 text-sm text-slate-500">Tidak ada persetujuan pesan WhatsApp yang menunggu.</div>:
      <div className="space-y-4">{whatsappApprovals.map(item=><article key={item.id} className="rounded-xl border bg-white p-5">
        <div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-bold">{item.event_type==="order_status"?`Perubahan status ${item.order_id}`:item.event_type==="jadwal_berubah"?"Perubahan jadwal pengambilan":item.event_type==="bahan_kurang"?"Kabar kendala bahan":"Kabar periode pre-order ditutup"}</h3><p className="text-sm text-slate-500">{item.customer_name} · {item.order_id}{item.to_status?` · ${item.from_status} → ${item.to_status}`:""}</p></div><time className="text-xs text-slate-500">{new Date(item.created_at).toLocaleString("id-ID")}</time></div>
        {item.skip_reason&&<p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Pesan tidak memenuhi syarat kirim: {item.skip_reason}. Status hanya berubah jika Anda menyetujui perubahan.</p>}
        <label className="mt-3 block text-xs font-semibold">Pratinjau pesan<textarea maxLength={2000} value={whatsappEdits[item.id]??item.message} onChange={event=>setWhatsappEdits(current=>({...current,[item.id]:event.target.value}))} className="mt-1 h-28 w-full rounded-lg border p-3 text-sm font-normal"/></label>
        {!item.skip_reason&&<button disabled={busy===item.id} onClick={()=>void saveWhatsAppMessage(item)} className="mt-2 rounded-lg border px-3 py-1.5 text-xs font-bold disabled:opacity-50">Simpan pesan</button>}
        <label className="mt-3 block text-xs font-semibold">Catatan keputusan<input maxLength={500} value={whatsappNotes[item.id]||""} onChange={event=>setWhatsappNotes(current=>({...current,[item.id]:event.target.value}))} className="mt-1 w-full rounded-lg border p-2 text-sm" placeholder="Opsional"/></label>
        <div className="mt-4 flex gap-2"><button disabled={busy===item.id} onClick={()=>void decideWhatsApp(item,"approve")} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Setujui</button><button disabled={busy===item.id} onClick={()=>void decideWhatsApp(item,"reject")} className="rounded-lg border px-4 py-2 text-sm font-bold disabled:opacity-50">Tolak</button></div>
      </article>)}</div>}
    <div className="mt-10 mb-4"><h2 className="text-lg font-bold">Pengiriman manual WhatsApp</h2><p className="text-sm text-slate-500">Buka chat dengan pesan terisi, kirim sendiri di WhatsApp, lalu catat hasilnya di sini.</p></div>
    {whatsappOutbox.length===0?<div className="rounded-xl border bg-white p-6 text-sm text-slate-500">Belum ada pesan yang siap atau tercatat.</div>:
      <div className="space-y-3">{whatsappOutbox.map(item=><article key={item.id} className="rounded-xl border bg-white p-4">
        <div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-bold">{item.recipient_name} · {item.order_id}</h3><p className="text-xs text-slate-500">{item.event_type} · {item.recipient_phone} · {item.status} · {item.attempt_count} percobaan</p></div></div>
        <p className="mt-3 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm">{item.message}</p>
        {item.skip_reason&&<p className="mt-2 text-sm text-amber-800">{item.skip_reason}</p>}{item.last_error&&<p className="mt-2 text-sm text-red-700">{item.last_error}</p>}
        {item.status==="siap_dikirim"&&<button disabled={busy===item.id} onClick={()=>void openWhatsApp(item)} className="mt-3 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Buka WhatsApp</button>}
        {item.status==="sedang_dikirim"&&<><label className="mt-3 block text-xs font-semibold">Catatan hasil<input maxLength={500} value={whatsappNotes[item.id]||""} onChange={event=>setWhatsappNotes(current=>({...current,[item.id]:event.target.value}))} className="mt-1 w-full rounded-lg border p-2 text-sm" placeholder="Alasan jika gagal"/></label><div className="mt-3 flex gap-2"><button disabled={busy===item.id} onClick={()=>void recordWhatsApp(item,"terkirim_manual")} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Tandai terkirim</button><button disabled={busy===item.id||!(whatsappNotes[item.id]||"").trim()} onClick={()=>void recordWhatsApp(item,"gagal")} className="rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-50">Tandai gagal</button></div></>}
        {item.status==="gagal"&&<button disabled={busy===item.id} onClick={()=>void retryWhatsApp(item)} className="mt-3 rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-50">Siapkan kirim ulang</button>}
      </article>)}</div>}
    {whatsappEvents.length>0&&<details className="mt-8 rounded-xl border bg-white p-5"><summary className="cursor-pointer font-bold">Riwayat keputusan dan percobaan pesan ({whatsappEvents.length})</summary><div className="mt-3 divide-y">{whatsappEvents.slice(0,20).map((event,index)=><div key={String(event.id??index)} className="py-3 text-sm"><b>{String(event.customer_name??"Pembeli")} · {String(event.order_id??"")}</b><p className="text-xs text-slate-500">{String(event.event_type??"")} · {String(event.status??"")} · {String(event.outbox_status??"belum ada percobaan")}{event.decision_note?` · ${String(event.decision_note)}`:""}</p></div>)}</div></details>}
  </section>;
}
