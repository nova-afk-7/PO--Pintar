"use client";

import { useCallback, useEffect, useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase";

type Product = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  price: number;
  capacity: number;
  type: "satuan" | "paket";
  image_url: string | null;
  active: boolean;
};

function productCode(name: string) {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
}

function formatPrice(value: number) {
  return `Rp${value.toLocaleString("id-ID")}`;
}

export default function MenuProductManager() {
  const [products, setProducts] = useState<Product[]>([]);
  const [editing, setEditing] = useState<Product | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [capacity, setCapacity] = useState("24");
  const [type, setType] = useState<"satuan" | "paket">("satuan");
  const [imageUrl, setImageUrl] = useState("");
  const [active, setActive] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const getToken = useCallback(async () => {
    const supabase = getBrowserSupabase();
    const { data: { session }, error: sessionError } = supabase
      ? await supabase.auth.getSession()
      : { data: { session: null }, error: null };
    if (sessionError) throw sessionError;
    if (!session) throw new Error("Sesi penjual tidak ditemukan. Silakan masuk kembali.");
    return session.access_token;
  }, []);

  const loadProducts = useCallback(async () => {
    setError("");
    try {
      const token = await getToken();
      const response = await fetch("/api/workflow/products", {
        cache: "no-store",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Menu tidak dapat dimuat.");
      setProducts(data.products ?? []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Menu tidak dapat dimuat.");
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadProducts(), 0);
    return () => window.clearTimeout(timer);
  }, [loadProducts]);

  function resetForm() {
    setEditing(null);
    setName("");
    setDescription("");
    setPrice("");
    setCapacity("24");
    setType("satuan");
    setImageUrl("");
    setActive(true);
  }

  function startEditing(product: Product) {
    setEditing(product);
    setName(product.name);
    setDescription(product.description ?? "");
    setPrice(String(product.price));
    setCapacity(String(product.capacity));
    setType(product.type);
    setImageUrl(product.image_url ?? "");
    setActive(product.active);
    setError("");
    setNotice("");
  }

  async function saveProduct(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const token = await getToken();
      const response = await fetch("/api/workflow/products", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          id: editing?.id ?? null,
          code: editing?.code ?? productCode(name),
          name,
          description: description.trim() || null,
          price: Number(price),
          capacity: Number(capacity),
          type,
          image_url: imageUrl.trim() || null,
          active,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Menu tidak dapat disimpan.");
      resetForm();
      setNotice(editing ? "Menu berhasil diperbarui." : "Menu berhasil ditambahkan.");
      await loadProducts();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Menu tidak dapat disimpan.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="p-8">
      <div className="mb-6">
        <h2 className="text-lg font-bold">Menu dan Produk</h2>
        <p className="text-sm text-slate-500">Produk aktif tampil di halaman pembeli. Kapasitas berlaku untuk setiap periode PO.</p>
      </div>
      {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

      <form onSubmit={saveProduct} className="mb-6 rounded-xl border bg-white p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div><h3 className="font-bold">{editing ? "Ubah menu" : "Tambah menu"}</h3>
            <p className="text-xs text-slate-500">{editing ? `Kode menu: ${editing.code} (tetap)` : "Kode menu dibuat otomatis dari nama."}</p>
          </div>
          {editing && <button type="button" onClick={resetForm} className="rounded-lg border px-3 py-1.5 text-sm">Batal ubah</button>}
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <label className="text-sm font-semibold">Nama menu
            <input required minLength={2} maxLength={100} value={name} onChange={(event) => setName(event.target.value)} className="mt-1 w-full rounded-lg border p-2.5 font-normal" placeholder="Contoh: Brownies Cokelat" />
          </label>
          <label className="text-sm font-semibold">Jenis
            <select value={type} onChange={(event) => setType(event.target.value as "satuan" | "paket")} className="mt-1 w-full rounded-lg border bg-white p-2.5 font-normal">
              <option value="satuan">Produk satuan</option><option value="paket">Paket</option>
            </select>
          </label>
          <label className="text-sm font-semibold">Harga (rupiah)
            <input required type="number" min="1" step="1" value={price} onChange={(event) => setPrice(event.target.value)} className="mt-1 w-full rounded-lg border p-2.5 font-normal" />
          </label>
          <label className="text-sm font-semibold">Kuota per periode (unit)
            <input required type="number" min="1" max="100000" step="1" value={capacity} onChange={(event) => setCapacity(event.target.value)} className="mt-1 w-full rounded-lg border p-2.5 font-normal" />
          </label>
          <label className="text-sm font-semibold md:col-span-2">Deskripsi
            <textarea maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} className="mt-1 min-h-20 w-full rounded-lg border p-2.5 font-normal" />
          </label>
          <label className="text-sm font-semibold md:col-span-2">Tautan gambar (opsional)
            <input type="url" value={imageUrl} onChange={(event) => setImageUrl(event.target.value)} className="mt-1 w-full rounded-lg border p-2.5 font-normal" placeholder="https://..." />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /> Tampilkan untuk pembeli</label>
          <button type="submit" disabled={saving} className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
            {saving ? "Menyimpan..." : editing ? "Simpan perubahan" : "Tambah menu"}
          </button>
        </div>
      </form>

      <div className="rounded-xl border bg-white">
        <div className="border-b p-5"><h3 className="font-bold">Daftar menu</h3></div>
        {loading ? <p className="p-5 text-sm text-slate-500">Memuat menu...</p> :
          products.length === 0 ? <p className="p-5 text-sm text-slate-500">Belum ada menu. Tambahkan produk untuk ditampilkan di halaman pembeli.</p> :
          <div className="divide-y">
            {products.map((product) => (
              <article key={product.id} className="flex flex-wrap items-center justify-between gap-4 p-5">
                <div>
                  <div className="flex flex-wrap items-center gap-2"><h4 className="font-semibold">{product.name}</h4>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${product.active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{product.active ? "Aktif" : "Disembunyikan"}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{product.type === "paket" ? "Paket" : "Satuan"}</span>
                  </div>
                  <p className="mt-1 text-sm text-slate-600">{product.description || "Tanpa deskripsi"} · {formatPrice(product.price)} · Kuota {product.capacity}</p>
                </div>
                <button type="button" onClick={() => startEditing(product)} className="rounded-lg border px-3 py-2 text-sm font-semibold">Ubah</button>
              </article>
            ))}
          </div>}
      </div>
    </section>
  );
}
