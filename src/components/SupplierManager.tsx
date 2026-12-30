"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { getBrowserSupabase } from "@/lib/supabase";

type Supplier={id:string;nama:string;kontak:string|null};
type Ingredient={id:string;name:string;unit:string;supplier_id:string|null};

export default function SupplierManager() {
  const [suppliers,setSuppliers]=useState<Supplier[]>([]);
  const [ingredients,setIngredients]=useState<Ingredient[]>([]);
  const [name,setName]=useState("");
  const [contact,setContact]=useState("");
  const [ingredientId,setIngredientId]=useState("");
  const [supplierId,setSupplierId]=useState("");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [editingSupplierId,setEditingSupplierId]=useState<string|null>(null);

  const token=useCallback(async()=>{
    const supabase=getBrowserSupabase();
    const {data:{session}}=supabase?await supabase.auth.getSession():{data:{session:null}};
    if(!session) throw new Error("Sesi penjual tidak ditemukan.");
    return session.access_token;
  },[]);
  const load=useCallback(async()=>{
    try {
      const accessToken=await token();
      const response=await fetch("/api/workflow/suppliers",{cache:"no-store",headers:{Authorization:`Bearer ${accessToken}`}});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Data pemasok tidak dapat dimuat.");
      setSuppliers(data.suppliers||[]);
      setIngredients(data.ingredients||[]);
      setIngredientId(current=>current||data.ingredients?.[0]?.id||"");
    } catch(caught) {
      setError(caught instanceof Error?caught.message:"Data pemasok tidak dapat dimuat.");
    } finally {setLoading(false);}
  },[token]);
  useEffect(()=>{const timer=window.setTimeout(()=>void load(),0);return()=>window.clearTimeout(timer);},[load]);

  async function saveSupplier(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();setBusy(true);setError("");setNotice("");
    try {
      const accessToken=await token();
      const response=await fetch("/api/workflow/suppliers",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${accessToken}`},body:JSON.stringify({action:"save",supplier_id:editingSupplierId||undefined,name,contact:contact||null})});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Pemasok tidak dapat disimpan.");
      setName("");setContact("");setEditingSupplierId(null);setNotice("Data pemasok tersimpan.");await load();
    } catch(caught) {setError(caught instanceof Error?caught.message:"Pemasok tidak dapat disimpan.");}
    finally {setBusy(false);}
  }

  async function assignSupplier(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();setBusy(true);setError("");setNotice("");
    try {
      const accessToken=await token();
      const response=await fetch("/api/workflow/suppliers",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${accessToken}`},body:JSON.stringify({action:"assign",ingredient_id:ingredientId,supplier_id:supplierId||null})});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Pemasok tidak dapat dihubungkan.");
      setIngredients(current=>current.map(item=>item.id===ingredientId?{...item,supplier_id:supplierId||null}:item));
      setNotice("Pemasok bahan diperbarui.");
    } catch(caught) {setError(caught instanceof Error?caught.message:"Pemasok tidak dapat dihubungkan.");}
    finally {setBusy(false);}
  }

  async function deleteSupplier(supplierId:string) {
    setBusy(true);setError("");setNotice("");
    try {
      const accessToken=await token();
      const response=await fetch("/api/workflow/suppliers",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${accessToken}`},body:JSON.stringify({action:"delete",supplier_id:supplierId})});
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Pemasok tidak dapat dihapus.");
      setSuppliers(current=>current.filter(item=>item.id!==supplierId));
      setNotice("Pemasok berhasil dihapus.");
    } catch(caught) {
      setError(caught instanceof Error?caught.message:"Pemasok tidak dapat dihapus.");
    } finally {setBusy(false);}
  }

  return <section className="p-8">
    <div className="mb-6"><h2 className="text-lg font-bold">Pemasok</h2><p className="text-sm text-slate-500">Hubungkan bahan ke pemasok agar daftar kekurangan bisa dikelompokkan untuk pengadaan.</p></div>
    {error&&<p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {notice&&<p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <div className="grid gap-5 lg:grid-cols-2">
      <form onSubmit={saveSupplier} className="rounded-xl border bg-white p-5">
        <div className="mb-4 flex items-center justify-between gap-3"><h3 className="font-bold">{editingSupplierId?"Ubah pemasok":"Tambah pemasok"}</h3>{editingSupplierId&&<button type="button" onClick={()=>{setEditingSupplierId(null);setName("");setContact("");}} className="text-xs font-semibold text-slate-600">Batal</button>}</div>
        <label className="mb-3 block text-xs font-semibold">Nama pemasok<input required minLength={2} maxLength={100} value={name} onChange={event=>setName(event.target.value)} className="mt-1 w-full rounded-lg border p-2 text-sm" /></label>
        <label className="mb-4 block text-xs font-semibold">Kontak / WhatsApp<input maxLength={100} value={contact} onChange={event=>setContact(event.target.value)} className="mt-1 w-full rounded-lg border p-2 text-sm" placeholder="Nomor WhatsApp pemasok (opsional)" /></label>
        <button disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Simpan pemasok</button>
      </form>
      <form onSubmit={assignSupplier} className="rounded-xl border bg-white p-5">
        <h3 className="mb-4 font-bold">Pemasok utama per bahan</h3>
        <label className="mb-3 block text-xs font-semibold">Bahan<select required value={ingredientId} onChange={event=>{const id=event.target.value;setIngredientId(id);setSupplierId(ingredients.find(item=>item.id===id)?.supplier_id||"");}} className="mt-1 w-full rounded-lg border p-2 text-sm"><option value="" disabled>Pilih bahan</option>{ingredients.map(item=><option key={item.id} value={item.id}>{item.name} ({item.unit})</option>)}</select></label>
        <label className="mb-4 block text-xs font-semibold">Pemasok<select value={supplierId} onChange={event=>setSupplierId(event.target.value)} className="mt-1 w-full rounded-lg border p-2 text-sm"><option value="">Belum ditentukan</option>{suppliers.map(supplier=><option key={supplier.id} value={supplier.id}>{supplier.nama}</option>)}</select></label>
        <button disabled={busy||loading||!ingredientId} className="rounded-lg border px-4 py-2 text-sm font-bold disabled:opacity-50">Hubungkan ke bahan</button>
      </form>
    </div>
    <div className="mt-5 rounded-xl border bg-white">
      <div className="border-b p-5"><h3 className="font-bold">Daftar pemasok</h3></div>
      {loading?<p className="p-5 text-sm text-slate-500">Memuat pemasok...</p>:suppliers.length===0?<p className="p-5 text-sm text-slate-500">Belum ada pemasok.</p>:<div className="divide-y">{suppliers.map(supplier=><div key={supplier.id} className="flex items-center justify-between gap-3 p-4"><div><b>{supplier.nama}</b><p className="text-sm text-slate-500">{supplier.kontak||"Kontak belum diisi"}</p></div><div className="flex gap-2"><button type="button" onClick={()=>{setEditingSupplierId(supplier.id);setName(supplier.nama);setContact(supplier.kontak||"");}} className="rounded-lg border px-3 py-1.5 text-xs font-semibold">Ubah</button><button type="button" disabled={busy} onClick={()=>void deleteSupplier(supplier.id)} className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-50">Hapus</button></div></div>)}</div>}
    </div>
  </section>;
}
