import Link from "next/link";
import {
  Bell,
  Bot,
  ChevronDown,
  ClipboardCheck,
  Package,
  ShoppingBag,
  Users,
} from "lucide-react";
import AgentPanel from "@/components/AgentPanel";
import AuthGate from "@/components/AuthGate";
import InventoryManager from "@/components/InventoryManager";

export const instant = false;

const sections: Record<string, { title: string; description: string }> = {
  pesanan: { title: "Pesanan", description: "Kelola pesanan masuk dan status konfirmasi pembeli." },
  "menu-dan-produk": { title: "Menu dan Produk", description: "Atur menu, harga, gambar, dan kuota pre-order." },
  "resep-dan-bahan": { title: "Resep dan Bahan", description: "Kelola komposisi bahan untuk setiap menu dan paket." },
  "stok-bahan": { title: "Stok Bahan", description: "Pantau stok per batch, kedaluwarsa, dan kebutuhan produksi." },
  pemasok: { title: "Pemasok", description: "Kelola data pemasok dan kontak pengadaan bahan." },
  "pengadaan-bahan": { title: "Pengadaan Bahan", description: "Susun daftar belanja dan pesanan pembelian bahan." },
  "jadwal-produksi": { title: "Jadwal Produksi", description: "Susun jadwal harian berdasarkan kapasitas produksi." },
  "ai-agent": { title: "AI Agent", description: "Berikan instruksi untuk rekap, hitung bahan, dan susun jadwal." },
  persetujuan: { title: "Persetujuan", description: "Tinjau aksi permanen sebelum disetujui atau ditolak." },
  "log-aktivitas": { title: "Log Aktivitas", description: "Telusuri rencana, pemanggilan tool, dan keputusan penjual." },
  pengaturan: { title: "Pengaturan", description: "Atur profil usaha, batas pembelian, dan preferensi." },
};

const nav = [
  ["Ringkasan", "⌂", "/"],
  ["Pesanan", "▤", "/pesanan"],
  ["Menu dan Produk", "◫", "/menu-dan-produk"],
  ["Resep dan Bahan", "⌘", "/resep-dan-bahan"],
  ["Stok Bahan", "▦", "/stok-bahan"],
  ["Pemasok", "♙", "/pemasok"],
  ["Pengadaan Bahan", "⇩", "/pengadaan-bahan"],
  ["Jadwal Produksi", "◷", "/jadwal-produksi"],
  ["AI Agent", "✦", "/ai-agent"],
  ["Persetujuan", "✓", "/persetujuan"],
  ["Log Aktivitas", "≡", "/log-aktivitas"],
  ["Pengaturan", "⚙", "/pengaturan"],
] as const;

export default async function SectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  const page = sections[section];
  if (!page) return null;

  return (
    <AuthGate>
    <main className="min-h-screen bg-[#f4f6f8] text-slate-900">
      <aside className="fixed left-0 top-0 z-20 h-screen w-[248px] bg-[#101c2c] text-slate-300">
        <div className="flex h-[72px] items-center gap-3 px-6">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-[#f4b83f] text-[#101c2c] font-black">P</div>
          <div><div className="font-bold text-white">PO-Pintar</div><div className="text-[11px] text-slate-400">Agen Pengelola PO</div></div>
        </div>
        <nav className="px-3 pt-3">
          {nav.map(([label, icon, href]) => (
            <Link key={label} href={href} className={`mb-1 flex h-10 items-center gap-3 rounded-lg px-3 text-[13px] ${href === `/${section}` ? "bg-[#1f3047] text-white" : "hover:bg-white/5"}`}>
              <span className="w-5 text-center text-base">{icon}</span>{label}
            </Link>
          ))}
        </nav>
        <div className="absolute bottom-5 left-3 right-3 rounded-xl border border-white/10 p-3">
          <div className="text-xs text-slate-400">Dapur Rasa Ibu</div>
          <div className="mt-1 text-sm font-semibold text-white">Admin Penjual</div>
        </div>
      </aside>

      <div className="ml-[248px]">
        <header className="sticky top-0 z-10 flex h-[72px] items-center justify-between border-b bg-white px-8">
          <div><p className="text-xs text-slate-500">Dashboard Penjual</p><h1 className="text-xl font-bold">{page.title}</h1></div>
          <div className="flex items-center gap-3">
            <Link href="/pesan" className="rounded-lg border px-4 py-2 text-sm font-semibold">Lihat halaman pembeli</Link>
            <button className="relative grid h-10 w-10 place-items-center rounded-full border"><Bell size={18}/><span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-red-500"/></button>
            <div className="grid h-10 w-10 place-items-center rounded-full bg-amber-100 text-sm font-bold">SI</div>
          </div>
        </header>

        {section === "ai-agent" ? <AgentPanel /> : section === "stok-bahan" ? <InventoryManager /> : <SectionContent section={section} title={page.title} description={page.description} />}
      </div>
    </main>
    </AuthGate>
  );
}

function SectionContent({ section, title, description }: { section: string; title: string; description: string }) {
  const cards = section === "pesanan"
    ? [
        { name: "Andi Pratama", detail: "Brownies 2 box", status: "Menunggu", date: "28 Des" },
        { name: "Maya Sari", detail: "Lapis Legit 1 paket", status: "Terkonfirmasi", date: "29 Des" },
        { name: "Rina Amelia", detail: "Nasi Kotak 15 pcs", status: "Draf", date: "30 Des" },
      ]
    : [
        { name: "Data terbaru", detail: description, status: "Aktif", date: "Hari ini" },
        { name: "Perlu ditinjau", detail: "Item yang membutuhkan perhatian penjual.", status: "Menunggu", date: "Segera" },
      ];

  return (
    <section className="p-8">
      <div className="mb-6"><h2 className="text-lg font-bold">{title}</h2><p className="text-sm text-slate-500">{description}</p></div>
      <div className="mb-5 grid gap-4 md:grid-cols-3">
        <MiniStat title="Total item" value={section === "pesanan" ? "48" : "12"} icon={<Package/>}/>
        <MiniStat title="Perlu tindak lanjut" value={section === "pesanan" ? "9" : "3"} icon={<ClipboardCheck/>} warning/>
        <MiniStat title="Diperbarui" value="Hari ini" icon={<ShoppingBag/>}/>
      </div>
      <div className="rounded-xl border bg-white">
        <div className="flex items-center justify-between border-b p-5">
          <h3 className="font-bold">Daftar {title}</h3>
          <button className="flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">Tambah baru <ChevronDown size={14}/></button>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="border-b text-xs text-slate-500"><tr><th className="px-5 py-3">Nama</th><th>Detail</th><th>Tanggal</th><th>Status</th></tr></thead>
          <tbody>{cards.map((card) => (
            <tr key={card.name} className="border-b last:border-0">
              <td className="px-5 py-4 font-semibold">{card.name}</td><td>{card.detail}</td><td>{card.date}</td>
              <td><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${card.status === "Aktif" || card.status === "Terkonfirmasi" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{card.status}</span></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}

function MiniStat({ title, value, icon, warning=false }: { title: string; value: string; icon: React.ReactNode; warning?: boolean }) {
  return (
    <div className="rounded-xl border bg-white p-5">
      <div className="flex items-start justify-between"><div><p className="text-sm text-slate-500">{title}</p><p className="mt-2 text-2xl font-bold">{value}</p></div><div className={`grid h-10 w-10 place-items-center rounded-lg ${warning ? "bg-amber-50 text-amber-600" : "bg-slate-100 text-slate-600"}`}>{icon}</div></div>
    </div>
  );
}

