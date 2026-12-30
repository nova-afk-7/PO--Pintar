"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase";

type Batch = {
  id: string;
  quantity: number;
  received_date: string;
  expiry_date: string | null;
  supplier_name: string | null;
};

type Mutation = {
  id: string;
  type: "masuk" | "keluar";
  quantity: number;
  reason: string;
  note: string | null;
  created_at: string;
};

type Ingredient = {
  id: string;
  nama: string;
  satuan: string;
  satuan_dasar?: "g" | "ml" | "pcs";
  satuan_tampilan?: string;
  faktor_kemas?: number;
  minimum_stok: number;
  jumlah_stok: number;
  jumlah_tersedia: number;
  diperbarui_pada: string | null;
  batches: Batch[];
  mutations: Mutation[];
};

type InventoryAction = {
  ingredientId: string;
  type: "receive" | "consume" | "edit";
};

function isBatch(value: unknown): value is Batch {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "quantity" in value &&
    typeof value.quantity === "number" &&
    "received_date" in value &&
    typeof value.received_date === "string" &&
    "expiry_date" in value &&
    (typeof value.expiry_date === "string" || value.expiry_date === null) &&
    "supplier_name" in value &&
    (typeof value.supplier_name === "string" || value.supplier_name === null)
  );
}

function isMutation(value: unknown): value is Mutation {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "type" in value &&
    (value.type === "masuk" || value.type === "keluar") &&
    "quantity" in value &&
    typeof value.quantity === "number" &&
    "reason" in value &&
    typeof value.reason === "string" &&
    "note" in value &&
    (typeof value.note === "string" || value.note === null) &&
    "created_at" in value &&
    typeof value.created_at === "string"
  );
}

function isIngredient(value: unknown): value is Ingredient {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "nama" in value &&
    typeof value.nama === "string" &&
    "satuan" in value &&
    typeof value.satuan === "string" &&
    "minimum_stok" in value &&
    typeof value.minimum_stok === "number" &&
    "jumlah_stok" in value &&
    typeof value.jumlah_stok === "number" &&
    "jumlah_tersedia" in value &&
    typeof value.jumlah_tersedia === "number" &&
    "diperbarui_pada" in value &&
    (typeof value.diperbarui_pada === "string" || value.diperbarui_pada === null) &&
    "batches" in value &&
    Array.isArray(value.batches) &&
    value.batches.every(isBatch) &&
    "mutations" in value &&
    Array.isArray(value.mutations) &&
    value.mutations.every(isMutation)
  );
}

function responseError(payload: unknown, fallback: string) {
  if (
    typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof payload.error === "string"
  ) {
    return payload.error;
  }
  return fallback;
}

function formatQuantity(value: number) {
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 6 }).format(value);
}

function baseUnit(ingredient: Ingredient) {
  if (ingredient.satuan_dasar) return ingredient.satuan_dasar;
  const unit = ingredient.satuan.toLowerCase();
  if (["kg", "kilogram", "g", "gram"].includes(unit)) return "g";
  if (["l", "liter", "lt", "ml", "mililiter"].includes(unit)) return "ml";
  return "pcs";
}

function displayUnit(ingredient: Ingredient) {
  return ingredient.satuan_tampilan || (
    baseUnit(ingredient) === "g" ? "g"
      : baseUnit(ingredient) === "ml" ? "ml"
        : "pcs"
  );
}

function unitOptions(ingredient: Ingredient) {
  const base = baseUnit(ingredient);
  if (base === "g") return ["g", "kg", "bungkus"];
  if (base === "ml") return ["ml", "l", "botol"];
  return ["pcs", "bungkus", "dus"];
}

function toBaseQuantity(ingredient: Ingredient, quantity: number, unit: string) {
  if (!Number.isFinite(quantity) || quantity < 0) return 0;
  if (unit === "kg") return quantity * 1000;
  if (unit === "l") return quantity * 1000;
  if (unit === "bungkus" || unit === "botol" || unit === "dus") {
    return quantity * (ingredient.faktor_kemas || 1);
  }
  return quantity;
}

function fromBaseQuantity(ingredient: Ingredient, quantity: number, unit: string) {
  if (unit === "kg") return quantity / 1000;
  if (unit === "l") return quantity / 1000;
  if (unit === "bungkus" || unit === "botol" || unit === "dus") {
    return quantity / (ingredient.faktor_kemas || 1);
  }
  return quantity;
}

function formatDate(value: string) {
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? "Tanggal tidak valid"
    : date.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

async function getAccessToken() {
  const supabase = getBrowserSupabase();
  if (!supabase) throw new Error("Konfigurasi Supabase belum tersedia.");
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!session) throw new Error("Silakan masuk kembali sebagai penjual.");
  return session.access_token;
}

export default function InventoryManager() {
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [showNewIngredient, setShowNewIngredient] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [action, setAction] = useState<InventoryAction | null>(null);
  const [today, setToday] = useState("");

  const loadInventory = useCallback(async () => {
    setError("");
    setRefreshing(true);
    try {
      const accessToken = await getAccessToken();
      const response = await fetch("/api/inventory", {
        cache: "no-store",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        throw new Error(responseError(payload, "Stok bahan tidak dapat dimuat."));
      }
      if (
        typeof payload !== "object" ||
        payload === null ||
        !("ingredients" in payload) ||
        !Array.isArray(payload.ingredients) ||
        !payload.ingredients.every(isIngredient)
      ) {
        throw new Error("Format data stok dari server tidak valid.");
      }

      setIngredients(payload.ingredients);
      setToday(new Date().toISOString().slice(0, 10));
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Stok bahan tidak dapat dimuat.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const initialTimer = window.setTimeout(() => void loadInventory(), 0);
    const refreshTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadInventory();
    }, 30_000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(refreshTimer);
    };
  }, [loadInventory]);

  async function submit(
    event: FormEvent<HTMLFormElement>,
    payload: Record<string, string | number | null>,
    method: "POST" | "PATCH" = "POST",
    successMessage: string,
  ) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setError("");
    setSuccess("");
    setSaving(true);
    try {
      const accessToken = await getAccessToken();
      const response = await fetch("/api/inventory", {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(payload),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        throw new Error(responseError(result, "Perubahan stok tidak dapat disimpan."));
      }

      setSuccess(successMessage);
      setAction(null);
      setShowNewIngredient(false);
      formElement.reset();
      await loadInventory();
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "Perubahan stok tidak dapat disimpan.",
      );
    } finally {
      setSaving(false);
    }
  }

  const lowStock = ingredients.filter(
    (ingredient) =>
      ingredient.minimum_stok > 0 &&
      ingredient.jumlah_tersedia <= ingredient.minimum_stok,
  );
  const expiredIngredients = ingredients.filter((ingredient) =>
    ingredient.batches.some(
      (batch) =>
        batch.quantity > 0 &&
        batch.expiry_date !== null &&
        today !== "" &&
        batch.expiry_date < today,
    ),
  );
  const needsAttention = new Set([
    ...lowStock.map((ingredient) => ingredient.id),
    ...expiredIngredients.map((ingredient) => ingredient.id),
  ]).size;
  const latestUpdate = ingredients
    .map((ingredient) => ingredient.diperbarui_pada)
    .filter((value): value is string => value !== null)
    .sort((left, right) => right.localeCompare(left))[0];

  return (
    <section className="p-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Stok Bahan</h2>
          <p className="text-sm text-slate-500">
            Catat penerimaan per batch, pemasok, pemakaian, dan tanggal kedaluwarsa.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadInventory()}
          disabled={refreshing}
          className="rounded-lg border bg-white px-3 py-2 text-sm disabled:opacity-50"
        >
          {refreshing ? "Memuat..." : "Segarkan"}
        </button>
      </div>

      {error && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <p>{error}</p>
          <button type="button" onClick={() => void loadInventory()} className="rounded-md border border-red-300 bg-white px-3 py-1.5 font-semibold">Coba lagi</button>
        </div>
      )}
      {success && (
        <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {success}
        </p>
      )}

      <div className="mb-5 grid gap-4 md:grid-cols-3">
        <SummaryCard title="Jenis bahan" value={loading ? "…" : String(ingredients.length)} />
        <SummaryCard title="Perlu tindak lanjut" value={loading ? "…" : String(needsAttention)} warning={needsAttention > 0} />
        <SummaryCard
          title="Pembaruan terakhir"
          value={loading ? "…" : latestUpdate ? new Date(latestUpdate).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" }) : "Belum ada"}
        />
      </div>

      <div className="mb-5 rounded-xl border bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-bold">Daftar bahan</h3>
            <p className="mt-1 text-sm text-slate-500">
              Stok baru dimulai dari nol. Catat stok awal lewat penerimaan batch.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setShowNewIngredient((current) => !current);
              setAction(null);
            }}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
          >
            {showNewIngredient ? "Tutup" : "Tambah bahan"}
          </button>
        </div>

        {showNewIngredient && (
          <form
            className="mt-5 grid gap-3 rounded-lg bg-slate-50 p-4 md:grid-cols-4"
            onSubmit={(event) => {
              const form = new FormData(event.currentTarget);
              const unit = String(form.get("unit") ?? "pcs");
              const minimumInput = Number(form.get("minimum_stock"));
              const minimumBase =
                unit === "kg" ? minimumInput * 1000
                  : unit === "l" ? minimumInput * 1000
                    : unit === "bungkus" || unit === "botol" || unit === "dus"
                      ? minimumInput
                      : minimumInput;
              void submit(event, {
                action: "create",
                name: String(form.get("name") ?? ""),
                unit,
                package_factor: Number(form.get("package_factor")) || 1,
                minimum_stock: minimumBase,
              }, "POST", "Bahan berhasil ditambahkan. Catat batch untuk memasukkan jumlah stok.");
            }}
          >
            <label className="text-sm">
              Nama bahan
              <input name="name" required minLength={2} maxLength={100} placeholder="Contoh: Tepung terigu" className="mt-1 w-full rounded-md border bg-white p-2" />
            </label>
            <label className="text-sm">
              Satuan dasar
              <select name="unit" required className="mt-1 w-full rounded-md border bg-white p-2">
                <option value="g">Gram (g)</option>
                <option value="kg">Kilogram (kg)</option>
                <option value="ml">Mililiter (ml)</option>
                <option value="l">Liter (l)</option>
                <option value="pcs">Pcs/butir</option>
                <option value="bungkus">Bungkus</option>
                <option value="dus">Dus</option>
              </select>
            </label>
            <label className="text-sm">
              Batas stok minimum (ikuti satuan yang dipilih)
              <input name="minimum_stock" type="number" min="0" step="any" required defaultValue="0" className="mt-1 w-full rounded-md border bg-white p-2" />
            </label>
            <label className="text-sm">
              Isi 1 kemasan (opsional)
              <input name="package_factor" type="number" min="0.000001" step="any" defaultValue="1" className="mt-1 w-full rounded-md border bg-white p-2" />
            </label>
            <div className="flex items-end">
              <button type="submit" disabled={saving} className="w-full rounded-md bg-emerald-700 px-3 py-2 font-semibold text-white disabled:opacity-50">
                {saving ? "Menyimpan..." : "Simpan bahan"}
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border bg-white">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="border-b bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-5 py-3">Bahan</th>
              <th className="py-3">Stok layak pakai</th>
              <th className="py-3">Status</th>
              <th className="py-3">Batch</th>
              <th className="py-3">Tindakan</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5} className="p-8 text-center text-slate-500">Memuat data stok...</td></tr>
            ) : ingredients.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-8 text-center">
                  <p className="font-semibold">Belum ada bahan tercatat</p>
                  <p className="mt-1 text-sm text-slate-500">Tambahkan bahan, lalu catat penerimaan atau stok awalnya.</p>
                </td>
              </tr>
            ) : ingredients.map((ingredient) => {
              const expired = ingredient.batches.some(
                (batch) =>
                  batch.quantity > 0 &&
                  batch.expiry_date !== null &&
                  today !== "" &&
                  batch.expiry_date < today,
              );
              const low =
                ingredient.minimum_stok > 0 &&
                ingredient.jumlah_tersedia <= ingredient.minimum_stok;
              const status = expired
                ? "Ada batch kedaluwarsa"
                : low
                  ? "Stok menipis"
                  : ingredient.minimum_stok === 0
                    ? "Atur batas minimum"
                    : "Aman";
              const selectedAction = action?.ingredientId === ingredient.id ? action.type : null;

              return (
                <InventoryRows
                  key={ingredient.id}
                  ingredient={ingredient}
                  status={status}
                  expanded={expandedId === ingredient.id}
                  action={selectedAction}
                  saving={saving}
                  today={today}
                  onToggle={() => {
                    setExpandedId((current) => current === ingredient.id ? null : ingredient.id);
                    setAction(null);
                  }}
                  onAction={(type) => {
                    setExpandedId(ingredient.id);
                    setAction({ ingredientId: ingredient.id, type });
                  }}
                  onSubmit={submit}
                  onCloseAction={() => setAction(null)}
                />
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function InventoryRows({
  ingredient,
  status,
  expanded,
  action,
  saving,
  today,
  onToggle,
  onAction,
  onSubmit,
  onCloseAction,
}: {
  ingredient: Ingredient;
  status: string;
  expanded: boolean;
  action: InventoryAction["type"] | null;
  saving: boolean;
  today: string;
  onToggle: () => void;
  onAction: (type: InventoryAction["type"]) => void;
  onSubmit: (
    event: FormEvent<HTMLFormElement>,
    payload: Record<string, string | number | null>,
    method: "POST" | "PATCH" | undefined,
    successMessage: string,
  ) => void;
  onCloseAction: () => void;
}) {
  const viewUnit = displayUnit(ingredient);
  return (
    <>
      <tr className="border-b">
        <td className="px-5 py-4">
          <div className="font-semibold">{ingredient.nama}</div>
          <div className="mt-1 text-xs text-slate-500">
            Batas minimum: {formatQuantity(fromBaseQuantity(ingredient, ingredient.minimum_stok, viewUnit))} {viewUnit}
          </div>
        </td>
        <td className="py-4">
          <b>{formatQuantity(fromBaseQuantity(ingredient, ingredient.jumlah_tersedia, viewUnit))} {viewUnit}</b>
          {ingredient.jumlah_stok > ingredient.jumlah_tersedia && (
            <div className="text-xs text-red-600">
              Termasuk kedaluwarsa: {formatQuantity(fromBaseQuantity(ingredient, ingredient.jumlah_stok - ingredient.jumlah_tersedia, viewUnit))} {viewUnit}
            </div>
          )}
        </td>
        <td className="py-4">
          <StatusBadge status={status} />
        </td>
        <td className="py-4">{ingredient.batches.length}</td>
        <td className="py-4 pr-5">
          <div className="flex gap-2">
            <button type="button" onClick={() => onAction("receive")} className="rounded-md border px-2 py-1 text-xs font-semibold">
              Terima stok
            </button>
            <button type="button" onClick={() => onToggle()} className="rounded-md border px-2 py-1 text-xs">
              {expanded ? "Tutup" : "Detail"}
            </button>
          </div>
        </td>
      </tr>
      {expanded && (
        <tr className="border-b bg-slate-50">
          <td colSpan={5} className="px-5 py-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-semibold">Batch dan tindakan stok</h4>
              <div className="flex gap-2">
                <button type="button" onClick={() => onAction("edit")} className="rounded-md border bg-white px-3 py-1.5 text-xs font-semibold">Ubah bahan</button>
                <button type="button" onClick={() => onAction("consume")} className="rounded-md border bg-white px-3 py-1.5 text-xs font-semibold">Catat stok keluar</button>
              </div>
            </div>

            {ingredient.batches.length === 0 ? (
              <p className="mb-3 text-sm text-slate-500">Belum ada batch. Gunakan “Terima stok” untuk mencatat stok awal atau barang masuk.</p>
            ) : (
              <div className="mb-4 grid gap-2 md:grid-cols-2">
                {ingredient.batches.map((batch) => (
                  <div key={batch.id} className="rounded-md border bg-white p-3 text-sm">
                    <div className="flex justify-between gap-2">
                      <b>{formatQuantity(fromBaseQuantity(ingredient, batch.quantity, viewUnit))} {viewUnit}</b>
                      <span className="text-slate-500">Masuk {formatDate(batch.received_date)}</span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      Pemasok: {batch.supplier_name || "Tidak dicatat"}
                      {" · "}Kedaluwarsa: {batch.expiry_date ? formatDate(batch.expiry_date) : "Tidak dicatat"}
                    </div>
                    {batch.expiry_date && today && batch.expiry_date < today && batch.quantity > 0 && (
                      <p className="mt-1 text-xs font-semibold text-red-700">Jangan digunakan untuk produksi; catat sebagai stok rusak/kedaluwarsa.</p>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="mb-4">
              <h5 className="mb-2 text-sm font-semibold">Riwayat mutasi terakhir</h5>
              {ingredient.mutations.length === 0 ? (
                <p className="text-sm text-slate-500">Belum ada pergerakan stok.</p>
              ) : (
                <ul className="space-y-2">
                  {ingredient.mutations.map((mutation) => (
                    <li key={mutation.id} className="flex flex-wrap justify-between gap-2 rounded-md border bg-white p-2 text-sm">
                      <span>
                        <b className={mutation.type === "masuk" ? "text-emerald-700" : "text-amber-800"}>
                          {mutation.type === "masuk" ? "Masuk" : "Keluar"} {formatQuantity(fromBaseQuantity(ingredient, mutation.quantity, viewUnit))} {viewUnit}
                        </b>
                        {" · "}{mutation.reason}
                        {mutation.note ? ` · ${mutation.note}` : ""}
                      </span>
                      <time className="text-xs text-slate-500" dateTime={mutation.created_at}>
                        {new Date(mutation.created_at).toLocaleString("id-ID", { dateStyle: "short", timeStyle: "short" })}
                      </time>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {action === "receive" && (
              <ReceiveForm ingredient={ingredient} saving={saving} onSubmit={onSubmit} onClose={onCloseAction} />
            )}
            {action === "consume" && (
              <ConsumeForm ingredient={ingredient} saving={saving} onSubmit={onSubmit} onClose={onCloseAction} />
            )}
            {action === "edit" && (
              <EditForm ingredient={ingredient} saving={saving} onSubmit={onSubmit} onClose={onCloseAction} />
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function ReceiveForm({
  ingredient,
  saving,
  onSubmit,
  onClose,
}: {
  ingredient: Ingredient;
  saving: boolean;
  onSubmit: InventoryRowsProps["onSubmit"];
  onClose: () => void;
}) {
  return (
    <form
      className="grid gap-3 rounded-lg border bg-white p-4 md:grid-cols-3"
      onSubmit={(event) => {
        const form = new FormData(event.currentTarget);
        const expiryDate = String(form.get("expiry_date") ?? "");
        const inputUnit = String(form.get("unit") ?? displayUnit(ingredient));
        const inputQuantity = Number(form.get("quantity"));
        const baseQuantity = toBaseQuantity(ingredient, inputQuantity, inputUnit);
        void onSubmit(event, {
          action: "receive",
          ingredient_id: ingredient.id,
          quantity: baseQuantity,
          supplier_name: String(form.get("supplier_name") ?? ""),
          received_date: String(form.get("received_date") ?? ""),
          expiry_date: expiryDate || null,
          note: String(form.get("note") ?? ""),
        }, "POST", "Penerimaan batch berhasil dicatat.");
      }}
    >
      <h5 className="font-semibold md:col-span-3">Catat barang masuk: {ingredient.nama}</h5>
      <label className="text-sm">
        Jumlah
        <div className="mt-1 flex gap-2">
          <input name="quantity" type="number" min="0.000001" step="any" required className="min-w-0 flex-1 rounded-md border p-2" />
          <select name="unit" defaultValue={displayUnit(ingredient)} className="rounded-md border bg-white p-2">
            {unitOptions(ingredient).map((unit) => <option key={unit} value={unit}>{unit}</option>)}
          </select>
        </div>
      </label>
      <label className="text-sm">Pemasok (opsional)<input name="supplier_name" maxLength={100} className="mt-1 w-full rounded-md border p-2" /></label>
      <label className="text-sm">Tanggal diterima<input name="received_date" type="date" required className="mt-1 w-full rounded-md border p-2" /></label>
      <label className="text-sm">Tanggal kedaluwarsa (opsional)<input name="expiry_date" type="date" className="mt-1 w-full rounded-md border p-2" /></label>
      <label className="text-sm md:col-span-2">Catatan (opsional)<input name="note" maxLength={250} placeholder="Contoh: stok awal atau nomor nota" className="mt-1 w-full rounded-md border p-2" /></label>
      <div className="flex items-end gap-2 md:col-span-3">
        <button type="submit" disabled={saving} className="rounded-md bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-50">{saving ? "Menyimpan..." : "Simpan penerimaan"}</button>
        <button type="button" onClick={onClose} className="rounded-md border px-4 py-2">Batal</button>
      </div>
    </form>
  );
}

function ConsumeForm({
  ingredient,
  saving,
  onSubmit,
  onClose,
}: {
  ingredient: Ingredient;
  saving: boolean;
  onSubmit: InventoryRowsProps["onSubmit"];
  onClose: () => void;
}) {
  return (
    <form
      className="grid gap-3 rounded-lg border bg-white p-4 md:grid-cols-3"
      onSubmit={(event) => {
        const form = new FormData(event.currentTarget);
        const inputUnit = String(form.get("unit") ?? displayUnit(ingredient));
        const baseQuantity = toBaseQuantity(ingredient, Number(form.get("quantity")), inputUnit);
        void onSubmit(event, {
          action: "consume",
          ingredient_id: ingredient.id,
          quantity: baseQuantity,
          reason: String(form.get("reason") ?? "produksi"),
          note: String(form.get("note") ?? ""),
        }, "POST", "Stok keluar berhasil dicatat.");
      }}
    >
      <h5 className="font-semibold md:col-span-3">Catat stok keluar: {ingredient.nama}</h5>
      <label className="text-sm">
        Jumlah
        <div className="mt-1 flex gap-2">
          <input name="quantity" type="number" min="0.000001" step="any" required className="min-w-0 flex-1 rounded-md border p-2" />
          <select name="unit" defaultValue={displayUnit(ingredient)} className="rounded-md border bg-white p-2">
            {unitOptions(ingredient).map((unit) => <option key={unit} value={unit}>{unit}</option>)}
          </select>
        </div>
      </label>
      <label className="text-sm">Alasan
        <select name="reason" className="mt-1 w-full rounded-md border bg-white p-2">
          <option value="produksi">Pemakaian produksi</option>
          <option value="rusak">Rusak/kedaluwarsa</option>
          <option value="penyesuaian">Penyesuaian stok opname</option>
        </select>
      </label>
      <label className="text-sm">Catatan (opsional)<input name="note" maxLength={250} className="mt-1 w-full rounded-md border p-2" /></label>
      <p className="text-xs text-slate-500 md:col-span-3">Pemakaian produksi mengambil batch yang paling dekat kedaluwarsa lebih dahulu dan menolak stok kedaluwarsa.</p>
      <div className="flex gap-2 md:col-span-3">
        <button type="submit" disabled={saving} className="rounded-md bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-50">{saving ? "Menyimpan..." : "Simpan stok keluar"}</button>
        <button type="button" onClick={onClose} className="rounded-md border px-4 py-2">Batal</button>
      </div>
    </form>
  );
}

function EditForm({
  ingredient,
  saving,
  onSubmit,
  onClose,
}: {
  ingredient: Ingredient;
  saving: boolean;
  onSubmit: InventoryRowsProps["onSubmit"];
  onClose: () => void;
}) {
  const hasStock = ingredient.jumlah_stok > 0;
  const viewUnit = displayUnit(ingredient);
  return (
    <form
      className="grid gap-3 rounded-lg border bg-white p-4 md:grid-cols-4"
      onSubmit={(event) => {
        const form = new FormData(event.currentTarget);
        const unit = String(form.get("unit") ?? viewUnit);
        const minimumBase = toBaseQuantity(ingredient, Number(form.get("minimum_stock")), unit);
        void onSubmit(event, {
          ingredient_id: ingredient.id,
          name: String(form.get("name") ?? ""),
          unit,
          package_factor: Number(form.get("package_factor")) || ingredient.faktor_kemas || 1,
          minimum_stock: minimumBase,
        }, "PATCH", "Informasi bahan berhasil diperbarui.");
      }}
    >
      <h5 className="font-semibold md:col-span-4">Ubah informasi bahan</h5>
      <label className="text-sm">Nama<input name="name" required minLength={2} maxLength={100} defaultValue={ingredient.nama} className="mt-1 w-full rounded-md border p-2" /></label>
      <label className="text-sm">Satuan
        <select name="unit" required defaultValue={viewUnit} disabled={hasStock} className="mt-1 w-full rounded-md border bg-white p-2 disabled:bg-slate-100">
          {unitOptions(ingredient).map((unit) => <option key={unit} value={unit}>{unit}</option>)}
        </select>
      </label>
      <label className="text-sm">Batas minimum ({viewUnit})<input name="minimum_stock" type="number" min="0" step="any" required defaultValue={fromBaseQuantity(ingredient, ingredient.minimum_stok, viewUnit)} className="mt-1 w-full rounded-md border p-2" /></label>
      <label className="text-sm">Isi 1 kemasan
        <input name="package_factor" type="number" min="0.000001" step="any" defaultValue={ingredient.faktor_kemas || 1} className="mt-1 w-full rounded-md border p-2" />
      </label>
      <div className="flex items-end gap-2">
        <button type="submit" disabled={saving} className="rounded-md bg-slate-900 px-3 py-2 font-semibold text-white disabled:opacity-50">{saving ? "Menyimpan..." : "Simpan"}</button>
        <button type="button" onClick={onClose} className="rounded-md border px-3 py-2">Batal</button>
      </div>
      {hasStock && <p className="text-xs text-slate-500 md:col-span-4">Satuan tidak dapat diganti selama bahan masih memiliki stok agar catatan batch tetap konsisten.</p>}
    </form>
  );
}

type InventoryRowsProps = {
  onSubmit: (
    event: FormEvent<HTMLFormElement>,
    payload: Record<string, string | number | null>,
    method: "POST" | "PATCH" | undefined,
    successMessage: string,
  ) => void;
};

function SummaryCard({ title, value, warning = false }: { title: string; value: string; warning?: boolean }) {
  return (
    <div className="rounded-xl border bg-white p-5">
      <p className="text-sm text-slate-500">{title}</p>
      <p className={`mt-2 text-2xl font-bold ${warning ? "text-amber-700" : ""}`}>{value}</p>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const styles =
    status === "Aman"
      ? "bg-emerald-50 text-emerald-700"
      : status === "Stok menipis"
        ? "bg-amber-50 text-amber-800"
        : status === "Atur batas minimum"
          ? "bg-slate-100 text-slate-700"
          : "bg-red-50 text-red-700";
  return <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${styles}`}>{status}</span>;
}
