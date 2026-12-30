"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import AuthGate from "@/components/AuthGate";
import SellerShell from "@/components/SellerShell";
import { getBrowserSupabase } from "@/lib/supabase";

type Order = {
  id:string;
  customer_name:string;
  whatsapp:string;
  pickup_date:string;
  items:{menu_id:string;quantity:number}[];
  status:string;
  created_at:string;
  payment_proof_id:string|null;
  payment_proof_signed_url:string|null;
  payment_proof_ai_status:string|null;
  payment_proof_ai_note:string|null;
  payment_proof_review_status:"pending"|"verified"|"rejected"|null;
  payment_proof_review_note:string|null;
  payment_proof_uploaded_at:string|null;
};
type ChatDraft = {
  id:string;
  customer_name:string|null;
  whatsapp:string|null;
  pickup_date:string|null;
  items:{menu_id:string;quantity:number}[];
  note:string|null;
  whatsapp_opt_in:boolean;
  original_text:string;
  review_flags:string[];
};
type MenuProduct={code:string;name:string;active:boolean};

export default function OrdersPage() {
  const [orders,setOrders] = useState<Order[]>([]);
  const [drafts,setDrafts] = useState<ChatDraft[]>([]);
  const [products,setProducts] = useState<MenuProduct[]>([]);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [pendingApprovalIds,setPendingApprovalIds] = useState<string[]>([]);
  const [archivingIds,setArchivingIds] = useState<string[]>([]);
  const [reviewingProofIds,setReviewingProofIds] = useState<string[]>([]);
  const [proofNotes,setProofNotes] = useState<Record<string,string>>({});
  const [nextStatuses,setNextStatuses] = useState<Record<string,string>>({});
  const [reasons,setReasons] = useState<Record<string,string>>({});

  const loadOrders = useCallback(async () => {
    try {
      const supabase = getBrowserSupabase();
      const {data:{session}} = supabase ? await supabase.auth.getSession() : {data:{session:null}};
      if (!session) throw new Error("Sesi penjual tidak ditemukan. Silakan masuk kembali.");
      const headers={Authorization:`Bearer ${session.access_token}`};
      const [res,draftResponse,productResponse]=await Promise.all([
        fetch("/api/orders",{cache:"no-store",headers}),
        fetch("/api/workflow/drafts",{cache:"no-store",headers}),
        fetch("/api/workflow/products",{cache:"no-store",headers}),
      ]);
      const [data,draftData,productData]=await Promise.all([res.json(),draftResponse.json(),productResponse.json()]);
      if (!res.ok) throw new Error(data.error || "Pesanan tidak dapat dimuat.");
      setOrders(data.orders || []);
      if (!draftResponse.ok) throw new Error(draftData.error || "Draf chat tidak dapat dimuat.");
      setDrafts(draftData.drafts || []);
      if(!productResponse.ok) throw new Error(productData.error||"Daftar menu tidak dapat dimuat.");
      setProducts(productData.products||[]);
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

  function availableTransitions(status:string) {
    const transitions:Record<string,string[]> = {
      draft:["terkonfirmasi","ditolak","dibatalkan"],
      terkonfirmasi:["sedang_diproduksi","dibatalkan"],
      sedang_diproduksi:["siap_diambil","dibatalkan"],
      siap_diambil:["selesai"],
    };
    return transitions[status] ?? [];
  }

  async function prepareStatusChange(id:string) {
    setError(""); setNotice("");
    const targetStatus=nextStatuses[id];
    if(!targetStatus) {setError("Pilih status tujuan terlebih dahulu.");return;}
    if(["ditolak","dibatalkan"].includes(targetStatus)&&!(reasons[id]||"").trim()) {setError("Alasan wajib diisi untuk menolak atau membatalkan pesanan.");return;}
    setPendingApprovalIds(current=>[...new Set([...current,id])]);
    try {
      const supabase = getBrowserSupabase();
      const {data:{session}} = supabase ? await supabase.auth.getSession() : {data:{session:null}};
      if (!session) throw new Error("Sesi penjual tidak ditemukan. Silakan masuk kembali.");
      const res = await fetch("/api/workflow/whatsapp",{
        method:"POST",
        headers:{"Content-Type":"application/json",Authorization:`Bearer ${session.access_token}`},
        body:JSON.stringify({mode:"prepare_status",order_ids:[id],target_status:targetStatus,reason:reasons[id]||undefined}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Perubahan status tidak dapat disiapkan.");
      setNotice(`Perubahan status pesanan ${id} sudah masuk antrean persetujuan. Status belum berubah.`);
    } catch (confirmError) {
      setError(confirmError instanceof Error ? confirmError.message : "Pesanan tidak dapat dikonfirmasi.");
      setPendingApprovalIds(current=>current.filter(value=>value!==id));
    }
  }

  async function archiveOrder(id: string) {
    if (!window.confirm(`Sembunyikan pesanan ${id} dari daftar? Riwayatnya tetap tersimpan.`)) return;
    setError("");
    setNotice("");
    setArchivingIds((current) => [...new Set([...current, id])]);
    try {
      const supabase = getBrowserSupabase();
      const { data: { session } } = supabase
        ? await supabase.auth.getSession()
        : { data: { session: null } };
      if (!session) throw new Error("Sesi penjual tidak ditemukan. Silakan masuk kembali.");
      const response = await fetch("/api/orders", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Pesanan tidak dapat disembunyikan.");
      setOrders((current) => current.filter((order) => order.id !== id));
      setNotice(`Pesanan ${id} disembunyikan dari daftar. Riwayat tetap tersimpan.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Pesanan tidak dapat disembunyikan.");
    } finally {
      setArchivingIds((current) => current.filter((value) => value !== id));
    }
  }

  async function reviewPaymentProof(order: Order, decision: "verified"|"rejected") {
    setError("");
    setNotice("");
    if (!order.payment_proof_id) return;
    if (decision === "rejected" && !proofNotes[order.id]?.trim()) {
      setError("Catatan wajib diisi saat meminta pembeli mengunggah ulang bukti.");
      return;
    }
    setReviewingProofIds((current) => [...new Set([...current, order.id])]);
    try {
      const supabase = getBrowserSupabase();
      const { data: { session } } = supabase
        ? await supabase.auth.getSession()
        : { data: { session: null } };
      if (!session) throw new Error("Sesi penjual tidak ditemukan. Silakan masuk kembali.");
      const response = await fetch("/api/payment-proofs", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          order_id: order.id,
          proof_id: order.payment_proof_id,
          decision,
          note: proofNotes[order.id] ?? "",
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Keputusan bukti pembayaran belum dapat disimpan.");
      await loadOrders();
      setNotice(decision === "verified"
        ? `Bukti pembayaran pesanan ${order.id} ditandai sudah diperiksa.`
        : `Bukti pembayaran pesanan ${order.id} ditolak dan pembeli diminta mengunggah ulang.`);
      setProofNotes((current) => ({ ...current, [order.id]: "" }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Keputusan bukti pembayaran belum dapat disimpan.");
    } finally {
      setReviewingProofIds((current) => current.filter((value) => value !== order.id));
    }
  }

  return (
    <AuthGate>
    <SellerShell title="Pesanan">
        <section className="p-8">
          <div className="mb-6 flex items-end justify-between"><div><h2 className="text-lg font-bold">Pesanan Masuk</h2><p className="text-sm text-slate-500">Pesanan publik disimpan sebagai draf untuk ditinjau.</p></div><button disabled={loading} onClick={()=>{setLoading(true);void loadOrders();}} className="rounded-lg border bg-white px-3 py-2 text-sm disabled:opacity-50">{loading?"Memuat...":"Segarkan"}</button></div>
          {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {notice && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice} <Link className="font-bold underline" href="/persetujuan">Tinjau persetujuan</Link></p>}
          <div className="overflow-x-auto rounded-xl border bg-white">
            {loading ? <div className="p-8 text-sm text-slate-500">Memuat pesanan...</div> :
            orders.length === 0 ? <div className="p-10 text-center"><p className="font-semibold">Belum ada pesanan</p><p className="mt-1 text-sm text-slate-500">Pesanan dari halaman pembeli akan muncul di sini.</p></div> :
            <table className="w-full min-w-[1420px] text-left text-sm">
              <thead className="border-b text-xs text-slate-500">
                <tr>
                  <th className="px-5 py-3">Pesanan</th>
                  <th className="px-3 py-3">Pembeli</th>
                  <th className="px-3 py-3">Menu</th>
                  <th className="px-3 py-3">Tanggal ambil</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Bukti pembayaran</th>
                  <th className="px-3 py-3">Tindakan</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => {
                  const transitions = availableTransitions(order.status);
                  return (
                    <tr key={order.id} className="border-b last:border-0">
                      <td className="whitespace-nowrap px-5 py-4 font-semibold">{order.id}</td>
                      <td className="px-3 py-4">
                        <div className="font-semibold">{order.customer_name}</div>
                        <div className="whitespace-nowrap text-xs text-slate-500">{order.whatsapp}</div>
                      </td>
                      <td className="px-3 py-4">
                        {order.items.map((item) => `${products.find((product) => product.code === item.menu_id)?.name ?? item.menu_id} × ${item.quantity}`).join(", ")}
                      </td>
                      <td className="whitespace-nowrap px-3 py-4">
                        {new Date(order.pickup_date).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" })}
                      </td>
                      <td className="px-3 py-4">
                        <span className="whitespace-nowrap rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold">
                          {({ draft: "Draf", terkonfirmasi: "Terkonfirmasi", sedang_diproduksi: "Sedang diproduksi", siap_diambil: "Siap diambil", selesai: "Selesai", ditolak: "Ditolak", dibatalkan: "Dibatalkan" } as Record<string, string>)[order.status] ?? order.status}
                        </span>
                      </td>
                      <td className="px-3 py-4">
                        {!order.payment_proof_id ? (
                          <span className="text-xs text-slate-500">Belum diunggah</span>
                        ) : (
                          <div className="flex min-w-64 flex-col gap-2">
                            {order.payment_proof_signed_url && (
                              <a
                                href={order.payment_proof_signed_url}
                                target="_blank"
                                rel="noreferrer"
                                className="w-fit font-semibold text-blue-700 underline"
                              >
                                Lihat bukti
                              </a>
                            )}
                            <span className={`w-fit rounded-full px-2.5 py-1 text-xs font-semibold ${
                              order.payment_proof_review_status === "verified" ? "bg-emerald-50 text-emerald-800"
                                : order.payment_proof_review_status === "rejected" ? "bg-red-50 text-red-800"
                                  : "bg-amber-50 text-amber-800"
                            }`}>
                              {order.payment_proof_review_status === "verified" ? "Sudah diperiksa"
                                : order.payment_proof_review_status === "rejected" ? "Diminta unggah ulang"
                                  : "Menunggu pemeriksaan"}
                            </span>
                            {order.payment_proof_ai_note && (
                              <p className="max-w-sm text-xs leading-5 text-slate-600">
                                Pra-penyaringan AI: {order.payment_proof_ai_note} AI tidak memverifikasi transaksi.
                              </p>
                            )}
                            {order.payment_proof_review_status === "pending" && (
                              <>
                                <textarea
                                  maxLength={500}
                                  value={proofNotes[order.id] ?? ""}
                                  onChange={(event) => setProofNotes((current) => ({ ...current, [order.id]: event.target.value }))}
                                  className="rounded-lg border p-2 text-xs"
                                  placeholder="Catatan untuk pembeli jika bukti perlu diunggah ulang"
                                  aria-label={`Catatan bukti pembayaran ${order.id}`}
                                />
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    disabled={reviewingProofIds.includes(order.id)}
                                    onClick={() => void reviewPaymentProof(order, "verified")}
                                    className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                                  >
                                    Tandai diperiksa
                                  </button>
                                  <button
                                    type="button"
                                    disabled={reviewingProofIds.includes(order.id)}
                                    onClick={() => void reviewPaymentProof(order, "rejected")}
                                    className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-bold text-red-700 disabled:opacity-50"
                                  >
                                    Minta unggah ulang
                                  </button>
                                </div>
                              </>
                            )}
                            {order.payment_proof_review_note && (
                              <p className="text-xs text-slate-600">Catatan pemeriksaan: {order.payment_proof_review_note}</p>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-4">
                        <div className="flex min-w-64 flex-col gap-2">
                          {transitions.length > 0 && (
                            <>
                              <select
                                aria-label={`Status berikutnya untuk ${order.id}`}
                                value={nextStatuses[order.id] ?? ""}
                                onChange={(event) => setNextStatuses((current) => ({ ...current, [order.id]: event.target.value }))}
                                className="rounded-lg border p-2 text-xs"
                              >
                                <option value="">Pilih status berikutnya</option>
                                {transitions.map((status) => (
                                  <option key={status} value={status}>
                                    {({ terkonfirmasi: "Terkonfirmasi", sedang_diproduksi: "Sedang diproduksi", siap_diambil: "Siap diambil", selesai: "Selesai", ditolak: "Ditolak", dibatalkan: "Dibatalkan" } as Record<string, string>)[status]}
                                  </option>
                                ))}
                              </select>
                              {["ditolak", "dibatalkan"].includes(nextStatuses[order.id] ?? "") && (
                                <input
                                  maxLength={500}
                                  value={reasons[order.id] ?? ""}
                                  onChange={(event) => setReasons((current) => ({ ...current, [order.id]: event.target.value }))}
                                  className="rounded-lg border p-2 text-xs"
                                  placeholder="Alasan wajib"
                                />
                              )}
                              <button
                                disabled={pendingApprovalIds.includes(order.id)}
                                onClick={() => void prepareStatusChange(order.id)}
                                className="rounded-lg border px-3 py-1.5 text-xs font-bold disabled:opacity-50"
                              >
                                {pendingApprovalIds.includes(order.id) ? "Menunggu persetujuan" : "Siapkan perubahan"}
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={archivingIds.includes(order.id)}
                            onClick={() => void archiveOrder(order.id)}
                            className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-50"
                          >
                            {archivingIds.includes(order.id) ? "Menghapus..." : "Hapus pesanan"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>}
          </div>
          <div className="mt-8">
            <h2 className="mb-1 text-lg font-bold">Draf dari chat</h2>
            <p className="mb-4 text-sm text-slate-500">Periksa hasil pembacaan AI, lengkapi data yang ditandai, lalu simpan sebagai pesanan draf.</p>
            {drafts.length===0 ? <div className="rounded-xl border bg-white p-6 text-sm text-slate-500">Belum ada draf chat untuk ditinjau.</div> :
              <div className="space-y-4">{drafts.map((draft)=><ChatDraftCard key={draft.id} draft={draft} products={products} onComplete={async()=>{
                setLoading(true); await loadOrders();
              }}/>)}</div>}
          </div>
        </section>
    </SellerShell>
    </AuthGate>
  );
}

function ChatDraftCard({draft,products,onComplete}:{draft:ChatDraft;products:MenuProduct[];onComplete:()=>Promise<void>}) {
  const [name,setName]=useState(draft.customer_name??"");
  const [whatsapp,setWhatsapp]=useState(draft.whatsapp??"");
  const [pickupDate,setPickupDate]=useState(draft.pickup_date??"");
  const [note,setNote]=useState(draft.note??"");
  const [whatsappOptIn,setWhatsappOptIn]=useState(draft.whatsapp_opt_in??false);
  const [items,setItems]=useState(draft.items.map(item=>({...item})));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");

  async function submit(convert:boolean) {
    setBusy(true);setError("");setMessage("");
    try {
      const supabase=getBrowserSupabase();
      const {data:{session}}=supabase?await supabase.auth.getSession():{data:{session:null}};
      if(!session) throw new Error("Sesi penjual tidak ditemukan.");
      const headers={"Content-Type":"application/json",Authorization:`Bearer ${session.access_token}`};
      const saved=await fetch("/api/workflow/drafts",{method:"PATCH",headers,body:JSON.stringify({
        draft_id:draft.id,customer_name:name,whatsapp,pickup_date:pickupDate,note:note||null,items,whatsapp_opt_in:whatsappOptIn,
      })});
      const savedData=await saved.json();
      if(!saved.ok) throw new Error(savedData.error||"Draf tidak dapat disimpan.");
      if(convert) {
        const created=await fetch("/api/workflow/drafts",{method:"POST",headers,body:JSON.stringify({draft_id:draft.id})});
        const createdData=await created.json();
        if(!created.ok) throw new Error(createdData.error||"Pesanan belum dapat dibuat.");
        setMessage(`Draf berhasil disimpan sebagai pesanan ${createdData.order.id}.`);
        await onComplete();
      } else setMessage("Perubahan draf tersimpan.");
    } catch(caught) {
      setError(caught instanceof Error?caught.message:"Draf tidak dapat disimpan.");
    } finally {setBusy(false);}
  }

  return <article className="rounded-xl border bg-white p-5">
    <div className="mb-3 flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold">Draf chat • {draft.id.slice(0,8)}</h3><p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{draft.original_text}</p></div><span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800">Perlu ditinjau</span></div>
    {draft.review_flags.length>0&&<ul className="mb-4 list-inside list-disc rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{draft.review_flags.map((flag,index)=><li key={`${index}-${flag}`}>{flag}</li>)}</ul>}
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="text-xs font-semibold">Nama pembeli<input className="mt-1 w-full rounded-lg border p-2 text-sm" value={name} onChange={event=>setName(event.target.value)} /></label>
      <label className="text-xs font-semibold">WhatsApp<input className="mt-1 w-full rounded-lg border p-2 text-sm" value={whatsapp} onChange={event=>setWhatsapp(event.target.value)} placeholder="08..." /></label>
      <label className="text-xs font-semibold">Tanggal pengambilan<input type="date" className="mt-1 w-full rounded-lg border p-2 text-sm" value={pickupDate} onChange={event=>setPickupDate(event.target.value)} /></label>
    </div>
    <div className="mt-4 space-y-2">{items.map((item,index)=><div key={`${index}-${item.menu_id}`} className="flex gap-2">
      <select className="rounded-lg border p-2 text-sm" value={item.menu_id} onChange={event=>setItems(current=>current.map((row,i)=>i===index?{...row,menu_id:event.target.value}:row))}>{products.map(product=><option key={product.code} value={product.code}>{product.name}{product.active?"":" (nonaktif)"}</option>)}</select>
      <input aria-label="Jumlah" type="number" min="1" max="40" className="w-24 rounded-lg border p-2 text-sm" value={item.quantity} onChange={event=>setItems(current=>current.map((row,i)=>i===index?{...row,quantity:Number(event.target.value)}:row))} />
      <button type="button" className="rounded-lg border px-3 text-sm" onClick={()=>setItems(current=>current.filter((_,i)=>i!==index))}>Hapus</button>
    </div>)}</div>
      <button type="button" disabled={!products.length} onClick={()=>{const product=products[0];if(product)setItems(current=>[...current,{menu_id:product.code,quantity:1}]);}} className="mt-2 text-sm font-semibold text-slate-700 disabled:opacity-50">+ Tambah menu</button>
    <label className="mt-3 block text-xs font-semibold">Catatan<input className="mt-1 w-full rounded-lg border p-2 text-sm" value={note} onChange={event=>setNote(event.target.value)} /></label>
    <label className="mt-3 flex items-start gap-2 text-xs text-slate-600"><input type="checkbox" checked={whatsappOptIn} onChange={event=>setWhatsappOptIn(event.target.checked)} className="mt-0.5"/><span>Pembeli secara eksplisit menyetujui kabar pesanan melalui WhatsApp (pastikan persetujuan tercantum di chat).</span></label>
    {error&&<p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}{message&&<p role="status" className="mt-3 text-sm text-emerald-700">{message}</p>}
    <div className="mt-4 flex flex-wrap gap-2"><button disabled={busy} onClick={()=>void submit(false)} className="rounded-lg border px-4 py-2 text-sm font-semibold disabled:opacity-50">Simpan koreksi</button><button disabled={busy} onClick={()=>void submit(true)} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Simpan sebagai pesanan draf</button></div>
  </article>;
}
