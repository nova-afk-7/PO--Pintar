"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarDays, Check, Minus, Plus, ShoppingBag } from "lucide-react";
import Link from "next/link";

type Period = {
  id: string;
  name: string;
  starts_at: string;
  closes_at: string;
  daily_capacity: number;
  shop_name: string;
};
type Product = {
  code: string;
  name: string;
  description: string | null;
  price: number;
  quota: number;
  type: string;
  image_url: string | null;
};

function displayDate(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function safeImageUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

export default function PublicOrderPage() {
  const idempotencyKey = useRef("");
  const [qty, setQty] = useState<Record<string,number>>({});
  const [created, setCreated] = useState<string|null>(null);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [periodId, setPeriodId] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [pickupDate, setPickupDate] = useState("");
  const [whatsappOptIn, setWhatsappOptIn] = useState(false);
  const [loadingPeriods, setLoadingPeriods] = useState(true);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const selectedPeriod = periods.find((period) => period.id === periodId) ?? null;
  const items = products.filter(product => (qty[product.code]||0)>0);
  const total = items.reduce((sum,product)=>sum+product.price*(qty[product.code]||0),0);

  useEffect(() => {
    let active = true;
    async function loadPeriods() {
      try {
        const response = await fetch("/api/public-periods", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Periode pre-order tidak dapat dimuat.");
        const loaded: Period[] = Array.isArray(data.periods)
          ? data.periods.filter((period: unknown): period is Period =>
              typeof period === "object" && period !== null &&
              "id" in period && typeof period.id === "string" &&
              "name" in period && typeof period.name === "string" &&
              "starts_at" in period && typeof period.starts_at === "string" &&
              "closes_at" in period && typeof period.closes_at === "string" &&
              "daily_capacity" in period && typeof period.daily_capacity === "number" &&
              "shop_name" in period && typeof period.shop_name === "string")
          : [];
        if (!active) return;
        setPeriods(loaded);
        const existing = loaded.find((period) => period.id === periodId);
        const chosen = existing ?? loaded[0];
        if (!existing) {
          setQty({});
          setProducts([]);
          setPeriodId(chosen?.id ?? "");
          setPickupDate(chosen?.starts_at ?? "");
        }
        setError(loaded.length ? "" : "Belum ada periode pre-order aktif. Silakan hubungi penjual.");
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : "Periode pre-order tidak dapat dimuat.");
      } finally {
        if (active) setLoadingPeriods(false);
      }
    }
    void loadPeriods();
    const refreshPeriods = () => {
      if (document.visibilityState === "visible") void loadPeriods();
    };
    window.addEventListener("focus", refreshPeriods);
    const refreshTimer = window.setInterval(refreshPeriods, 30_000);
    return () => {
      active = false;
      window.removeEventListener("focus", refreshPeriods);
      window.clearInterval(refreshTimer);
    };
  }, [periodId]);

  useEffect(() => {
    if (!periodId) return;
    let active = true;
    async function loadProducts() {
      setLoadingProducts(true);
      setError("");
      try {
        const response = await fetch(`/api/public-products?period_id=${encodeURIComponent(periodId)}`, { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Menu tidak dapat dimuat.");
        const loaded = Array.isArray(data.products)
          ? data.products.filter((product: unknown): product is Product =>
              typeof product === "object" && product !== null &&
              "code" in product && typeof product.code === "string" &&
              "name" in product && typeof product.name === "string" &&
              "price" in product && typeof product.price === "number" &&
              "quota" in product && typeof product.quota === "number" &&
              "type" in product && typeof product.type === "string" &&
              "description" in product && (typeof product.description === "string" || product.description === null) &&
              "image_url" in product && (typeof product.image_url === "string" || product.image_url === null))
          : [];
        if (active) setProducts(loaded);
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : "Menu tidak dapat dimuat.");
      } finally {
        if (active) setLoadingProducts(false);
      }
    }
    void loadProducts();
    const refreshProducts = () => {
      if (document.visibilityState === "visible") void loadProducts();
    };
    window.addEventListener("focus", refreshProducts);
    const refreshTimer = window.setInterval(refreshProducts, 30_000);
    return () => {
      active = false;
      window.removeEventListener("focus", refreshProducts);
      window.clearInterval(refreshTimer);
    };
  }, [periodId]);

  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    if (!items.length) { setError("Pilih minimal satu menu."); return; }
    if (!selectedPeriod) { setError("Belum ada periode pre-order aktif."); return; }
    const form = new FormData(e.currentTarget);
    setSubmitting(true);
    try {
      if (!idempotencyKey.current) {
        idempotencyKey.current = crypto.randomUUID();
      }
      const res = await fetch("/api/orders", { method:"POST", headers:{
        "Content-Type":"application/json",
        "Idempotency-Key": idempotencyKey.current,
      }, body:JSON.stringify({
        customer_name:form.get("name"), whatsapp:form.get("whatsapp"), pickup_date:pickupDate,
        whatsapp_opt_in:whatsappOptIn,
        po_id:selectedPeriod.id, items:items.map(product=>({menu_id:product.code, quantity:qty[product.code]}))
      })});
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Pesanan gagal dibuat.");
      setCreated(data.status_token);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Pesanan gagal dibuat.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#f7f8fa]">
      <header className="border-b bg-white"><div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4"><div className="flex items-center gap-3"><div className="grid h-10 w-10 place-items-center rounded-xl bg-[#f4b83f] font-black">P</div><div><b>{selectedPeriod?.shop_name ?? "Pre-order"}</b><p className="text-xs text-slate-500">{selectedPeriod?`${selectedPeriod.name} · ${displayDate(selectedPeriod.starts_at)} – ${displayDate(selectedPeriod.closes_at)}`:"Periode pre-order belum tersedia"}</p></div></div><Link href="/pesan/status" className="text-sm font-semibold text-slate-700">Cek status pesanan</Link></div></header>
      {created ? <div className="mx-auto max-w-lg px-6 py-24 text-center"><div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-emerald-100 text-emerald-700"><Check size={30}/></div><h1 className="mt-5 text-3xl font-bold">Pesanan diterima</h1><p className="mt-2 text-slate-500">Pesanan Anda masih berstatus draf menunggu penjual mengonfirmasi.</p><Link className="mt-6 inline-block rounded-lg bg-slate-900 px-5 py-3 text-sm font-bold text-white" href={`/pesan/status?token=${created}`}>Lihat status pesanan</Link></div> :
      <div className="mx-auto grid max-w-6xl gap-6 px-6 py-8 lg:grid-cols-[1fr_340px]">
        <section>
          <div className="mb-5 rounded-xl border bg-white p-5"><div className="flex items-center gap-3"><CalendarDays className="text-amber-600"/><div className="min-w-0 flex-1"><p className="font-bold">Periode Pre-Order Aktif</p>{loadingPeriods?<p className="text-sm text-slate-500">Memuat periode...</p>:periods.length===0?<p className="text-sm text-amber-800">Pemesanan belum dibuka.</p>:periods.length===1&&selectedPeriod?<p className="text-sm text-slate-500">{selectedPeriod.name}: {displayDate(selectedPeriod.starts_at)} – {displayDate(selectedPeriod.closes_at)} · kapasitas {selectedPeriod.daily_capacity} unit per hari</p>:<><label htmlFor="po-period" className="sr-only">Pilih periode pre-order</label><select id="po-period" value={periodId} onChange={(event)=>{const nextPeriod=periods.find(period=>period.id===event.target.value);setQty({});setProducts([]);setPeriodId(event.target.value);if(nextPeriod)setPickupDate(nextPeriod.starts_at);}} className="mt-1 w-full rounded-lg border p-2 text-sm">{periods.map(period=><option key={period.id} value={period.id}>{period.name} · {displayDate(period.starts_at)} – {displayDate(period.closes_at)}</option>)}</select>{selectedPeriod&&<p className="mt-1 text-xs text-slate-500">Kapasitas {selectedPeriod.daily_capacity} unit per hari.</p>}</>}</div></div></div>
          <h1 className="mb-4 text-2xl font-bold">Pilih menu</h1>
          {loadingProducts?<p className="rounded-xl border bg-white p-5 text-sm text-slate-500">Memuat menu...</p>:products.length===0?<p className="rounded-xl border bg-white p-5 text-sm text-slate-500">{selectedPeriod?"Belum ada menu aktif untuk periode ini.":"Pilih periode pre-order yang tersedia."}</p>:
          <div className="grid gap-4 md:grid-cols-2">
            {products.map(product => {
              const imageUrl = safeImageUrl(product.image_url);
              return <article key={product.code} className="overflow-hidden rounded-xl border bg-white">
                <div
                  className="grid h-36 place-items-center bg-gradient-to-br from-amber-700 to-orange-300 bg-cover bg-center text-5xl text-white/70"
                  style={{ backgroundImage: imageUrl ? `url(${JSON.stringify(imageUrl)})` : undefined }}
                  role={imageUrl ? "img" : undefined}
                  aria-label={imageUrl ? product.name : undefined}
                  aria-hidden={imageUrl ? undefined : true}
                >{imageUrl ? null : "◉"}</div>
                <div className="p-4"><div className="flex justify-between gap-3"><div><h2 className="font-bold">{product.name}</h2><p className="mt-1 min-h-10 text-sm text-slate-500">{product.description||"Menu pre-order"}</p></div><span className="shrink-0 rounded-full bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-700">Sisa {Math.max(0,product.quota-(qty[product.code]||0))}</span></div><div className="mt-4 flex items-center justify-between"><b>Rp{product.price.toLocaleString("id-ID")}</b><div className="flex items-center gap-2"><button type="button" aria-label={`Kurangi ${product.name}`} onClick={()=>setQty(current=>({...current,[product.code]:Math.max(0,(current[product.code]||0)-1)}))} className="grid h-8 w-8 place-items-center rounded-lg border"><Minus size={14}/></button><span className="w-5 text-center font-bold">{qty[product.code]||0}</span><button type="button" aria-label={`Tambah ${product.name}`} disabled={(qty[product.code]||0)>=product.quota} onClick={()=>setQty(current=>({...current,[product.code]:Math.min(product.quota,(current[product.code]||0)+1)}))} className="grid h-8 w-8 place-items-center rounded-lg bg-slate-900 text-white disabled:opacity-40"><Plus size={14}/></button></div></div></div>
              </article>;
            })}
          </div>}
        </section>
        <aside className="h-fit rounded-xl border bg-white p-5 lg:sticky lg:top-5"><h2 className="mb-4 flex items-center gap-2 font-bold"><ShoppingBag size={18}/> Ringkasan pesanan</h2><form onSubmit={submit}>
          <label className="mb-3 block text-sm font-semibold">Nama pembeli<input name="name" required className="mt-1 w-full rounded-lg border px-3 py-2.5 font-normal" placeholder="Nama lengkap"/></label>
          <label className="mb-3 block text-sm font-semibold">Nomor WhatsApp<input name="whatsapp" required className="mt-1 w-full rounded-lg border px-3 py-2.5 font-normal" placeholder="08xxxxxxxxxx"/></label>
          <label className="mb-4 flex items-start gap-2 text-xs font-normal text-slate-600"><input type="checkbox" checked={whatsappOptIn} onChange={event=>setWhatsappOptIn(event.target.checked)} className="mt-0.5"/><span>Saya setuju menerima kabar terkait pesanan ini melalui WhatsApp. Persetujuan ini opsional dan dapat ditolak.</span></label>
          <label className="mb-4 block text-sm font-semibold">Tanggal pengambilan<input name="date" type="date" required value={pickupDate} min={selectedPeriod?.starts_at} max={selectedPeriod?.closes_at} disabled={!selectedPeriod} onChange={(event)=>setPickupDate(event.target.value)} className="mt-1 w-full rounded-lg border px-3 py-2.5 font-normal disabled:bg-slate-100"/></label>
          {error&&<p role="alert" className="mb-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
          <div className="border-t py-4">{items.length ? items.map(product=><div key={product.code} className="mb-2 flex justify-between text-sm"><span>{product.name} × {qty[product.code]}</span><b>Rp{(product.price*qty[product.code]).toLocaleString("id-ID")}</b></div>):<p className="text-sm text-slate-400">Belum ada menu dipilih</p>}</div>
          <div className="mb-4 flex justify-between border-t pt-4"><span>Total</span><b className="text-lg">Rp{total.toLocaleString("id-ID")}</b></div>
          <button disabled={submitting||loadingPeriods||loadingProducts||!selectedPeriod} className="w-full rounded-lg bg-[#f4b83f] py-3 font-bold text-slate-900 disabled:cursor-not-allowed disabled:opacity-50">{submitting?"Mengirim...":"Buat pesanan"}</button>
        </form></aside>
      </div>}
    </main>
  );
}
