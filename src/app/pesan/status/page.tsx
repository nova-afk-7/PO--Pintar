"use client";

import { Search, Upload } from "lucide-react";
import { type ChangeEvent, useEffect, useRef, useState } from "react";

type PublicOrder = {
  id: string;
  status: string;
  payment_proof_review_status: "not_uploaded" | "pending" | "verified" | "rejected";
  payment_proof_ai_status: "bukti_qris_terlihat" | "bukan_bukti_qris_jelas" | "perlu_tinjauan" | null;
  payment_proof_review_note: string | null;
};

const orderStatusLabels: Record<string, string> = {
  draft: "Menunggu konfirmasi penjual",
  terkonfirmasi: "Terkonfirmasi",
  sedang_diproduksi: "Sedang diproduksi",
  siap_diambil: "Siap diambil",
  selesai: "Selesai",
  ditolak: "Pesanan ditolak",
  dibatalkan: "Pesanan dibatalkan",
};

async function fetchStatus(token: string): Promise<PublicOrder> {
  const response = await fetch(`/api/orders?token=${encodeURIComponent(token.trim())}`, { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Token tidak ditemukan.");
  return data;
}

export default function StatusPage() {
  const [token,setToken]=useState("");
  const [status,setStatus]=useState<string|null>(null);
  const [order,setOrder]=useState<PublicOrder|null>(null);
  const [loading,setLoading]=useState(false);
  const [uploading,setUploading]=useState(false);
  const [file,setFile]=useState<File|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const fileInput=useRef<HTMLInputElement>(null);

  useEffect(()=>{
    const queryToken=new URLSearchParams(window.location.search).get("token")||"";
    if(!queryToken) return;
    void fetchStatus(queryToken).then(result=>{
      setToken(queryToken);
      setOrder(result);
      setStatus(orderStatusLabels[result.status]??"Status pesanan belum diketahui");
    }).catch((caught)=>{
      setToken(queryToken);
      setStatus(caught instanceof Error ? caught.message : "Tidak dapat terhubung. Periksa koneksi lalu coba lagi.");
    });
  },[]);

  async function checkStatus(value=token){
    if(!value.trim()) return;
    setLoading(true);
    setStatus(null);
    setOrder(null);
    setError("");
    setNotice("");
    try {
      const result=await fetchStatus(value);
      setOrder(result);
      setStatus(orderStatusLabels[result.status]??"Status pesanan belum diketahui");
    } catch (caught) {
      setStatus(caught instanceof Error ? caught.message : "Tidak dapat terhubung. Periksa koneksi lalu coba lagi.");
    } finally {
      setLoading(false);
    }
  }

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    setFile(event.target.files?.[0] ?? null);
    setError("");
    setNotice("");
  }

  async function uploadProof() {
    if (!file || !token.trim()) return;
    setUploading(true);
    setError("");
    setNotice("");
    try {
      const formData=new FormData();
      formData.set("token",token.trim());
      formData.set("file",file);
      const response=await fetch("/api/payment-proofs",{method:"POST",body:formData});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Bukti pembayaran belum dapat dikirim.");
      setNotice(data.message||"Bukti pembayaran dikirim untuk diperiksa.");
      setFile(null);
      if(fileInput.current) fileInput.current.value="";
      const refreshedOrder=await fetchStatus(token);
      setOrder(refreshedOrder);
      setStatus(orderStatusLabels[refreshedOrder.status]??"Status pesanan belum diketahui");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Bukti pembayaran belum dapat dikirim.");
    } finally {
      setUploading(false);
    }
  }

  const proofStatus=order?.payment_proof_review_status??"not_uploaded";
  const canUploadProof=order&&["not_uploaded","rejected"].includes(proofStatus)
    &&!["selesai","ditolak","dibatalkan"].includes(order.status);

  return (
    <main className="min-h-screen bg-[#f7f8fa]">
      <header className="border-b bg-white"><div className="mx-auto max-w-3xl px-6 py-4 font-bold">Dapur Rasa Ibu</div></header>
      <div className="mx-auto max-w-md px-6 py-20">
        <div className="rounded-xl border bg-white p-6">
          <h1 className="text-xl font-bold">Cek status pesanan</h1>
          <p className="mt-1 text-sm text-slate-500">Masukkan token pada tautan pesanan Anda.</p>
          <div className="mt-5 flex gap-2">
            <input
              value={token}
              onChange={event=>{
                setToken(event.target.value);
                setOrder(null);
                setStatus(null);
                setFile(null);
                if(fileInput.current) fileInput.current.value="";
                setError("");
                setNotice("");
              }}
              className="min-w-0 flex-1 rounded-lg border px-3 py-2.5"
              placeholder="Token pesanan"
            />
            <button onClick={()=>void checkStatus()} disabled={loading||!token.trim()} aria-label="Cari status pesanan" className="grid h-11 w-11 place-items-center rounded-lg bg-slate-900 text-white disabled:opacity-50"><Search size={18}/></button>
          </div>
          {loading && <p className="mt-4 text-sm text-slate-500">Memeriksa status pesanan...</p>}
          {status && <div className={`mt-5 rounded-lg p-4 ${["Terkonfirmasi","Sedang diproduksi","Siap diambil","Selesai"].includes(status)?"bg-emerald-50":status==="Menunggu konfirmasi penjual"?"bg-amber-50":"bg-red-50"}`}><span className="text-xs font-bold text-slate-600">STATUS</span><p className="mt-1 font-bold">{status}</p></div>}
          {order && (
            <section className="mt-5 border-t pt-5">
              <h2 className="text-lg font-bold">Unggah bukti pembayaran QRIS</h2>
              <p className="mt-1 text-sm leading-5 text-slate-600">
                Setelah membayar melalui QRIS yang diberikan penjual, unggah bukti pembayaran maksimal 3 MB (JPG, PNG, atau WebP).
              </p>
              {canUploadProof ? (
                <>
                  {proofStatus === "rejected" && (
                    <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                      Bukti perlu diunggah ulang.{order.payment_proof_review_note ? ` Catatan penjual: ${order.payment_proof_review_note}` : ""}
                    </p>
                  )}
                  <label htmlFor="payment-proof" className="mt-4 block text-sm font-semibold">File bukti pembayaran</label>
                  <input
                    ref={fileInput}
                    id="payment-proof"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={chooseFile}
                    className="mt-2 block w-full rounded-lg border p-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2"
                  />
                  <p className="mt-2 text-xs leading-5 text-slate-500">
                    AI hanya menilai tampilan gambar, bukan memastikan uang diterima. Penjual tetap memeriksa transaksi secara manual.
                  </p>
                  <button
                    type="button"
                    onClick={()=>void uploadProof()}
                    disabled={!file||uploading}
                    className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Upload size={16}/>
                    {uploading?"Mengirim bukti...":"Kirim bukti pembayaran"}
                  </button>
                </>
              ) : (
                <div className="mt-4 rounded-lg bg-slate-50 p-4">
                  <p className="font-semibold">
                    {proofStatus==="verified"?"Penjual sudah memeriksa bukti pembayaran."
                      :proofStatus==="pending"?"Bukti pembayaran menunggu pemeriksaan penjual."
                        :"Pesanan ini tidak dapat menerima unggahan bukti baru."}
                  </p>
                  {order.payment_proof_ai_status&&(
                    <p className="mt-2 text-sm text-slate-600">
                      Pra-penyaringan AI: {order.payment_proof_ai_status==="bukti_qris_terlihat"?"gambar tampak seperti bukti QRIS."
                        :order.payment_proof_ai_status==="bukan_bukti_qris_jelas"?"gambar tidak jelas sebagai bukti QRIS."
                          :"perlu diperiksa manual."} AI tidak memastikan transaksi berhasil.
                    </p>
                  )}
                </div>
              )}
              {notice&&<p role="status" className="mt-4 text-sm font-medium text-emerald-700">{notice}</p>}
              {error&&<p role="alert" className="mt-4 text-sm font-medium text-red-700">{error}</p>}
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
