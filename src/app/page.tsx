import Link from "next/link";
import { Bell, Bot, ChevronDown, ClipboardCheck, Package, ShoppingBag, Users } from "lucide-react";
import AuthGate from "@/components/AuthGate";

const nav = [
  ["Ringkasan", "⌂"], ["Pesanan", "▤"], ["Menu dan Produk", "◫"], ["Resep dan Bahan", "⌘"],
  ["Stok Bahan", "▦"], ["Pemasok", "♙"], ["Pengadaan Bahan", "⇩"], ["Jadwal Produksi", "◷"],
  ["AI Agent", "✦"], ["Persetujuan", "✓"], ["Log Aktivitas", "≡"], ["Pengaturan", "⚙"],
];

export default function Dashboard() {
  return (
    <AuthGate>
    <main className="min-h-screen bg-[#f4f6f8] text-slate-900">
      <aside className="fixed left-0 top-0 z-20 h-screen w-[248px] bg-[#101c2c] text-slate-300">
        <div className="flex h-[72px] items-center gap-3 px-6">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-[#f4b83f] text-[#101c2c] font-black">P</div>
          <div><div className="font-bold text-white">PO-Pintar</div><div className="text-[11px] text-slate-400">Agen Pengelola PO</div></div>
        </div>
        <nav className="px-3 pt-3">
          {nav.map(([label, icon], i) => (
            <Link key={label} href={i === 0 ? "/" : `/${label.toLowerCase().replaceAll(" ", "-")}`} className={`mb-1 flex h-10 items-center gap-3 rounded-lg px-3 text-[13px] ${i === 0 ? "bg-[#1f3047] text-white" : "hover:bg-white/5"}`}>
              <span className="w-5 text-center text-base">{icon}</span>{label}
            </Link>
          ))}
        </nav>
        <div className="absolute bottom-5 left-3 right-3 rounded-xl border border-white/10 p-3">
          <div className="text-xs text-slate-400">Dapur Rasa Ibu</div><div className="mt-1 text-sm font-semibold text-white">Admin Penjual</div>
        </div>
      </aside>
      <div className="ml-[248px]">
        <header className="sticky top-0 z-10 flex h-[72px] items-center justify-between border-b bg-white px-8">
          <div><p className="text-xs text-slate-500">Ringkasan</p><h1 className="text-xl font-bold">Selamat pagi, Ibu Sari</h1></div>
          <div className="flex items-center gap-3">
            <Link href="/pesan" className="rounded-lg border px-4 py-2 text-sm font-semibold">Lihat halaman pembeli</Link>
            <button className="relative grid h-10 w-10 place-items-center rounded-full border"><Bell size={18}/><span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-red-500"/></button>
            <div className="grid h-10 w-10 place-items-center rounded-full bg-amber-100 text-sm font-bold">SI</div>
          </div>
        </header>
        <section className="p-8">
          <div className="mb-6 flex items-end justify-between">
            <div><h2 className="text-lg font-bold">Ringkasan Operasional</h2><p className="text-sm text-slate-500">Senin, 24 Desember 2026</p></div>
            <button className="flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm">Periode PO: 28–30 Des <ChevronDown size={15}/></button>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Stat title="Pesanan masuk" value="48" note="+12 dari kemarin" icon={<ShoppingBag/>}/>
            <Stat title="Menunggu konfirmasi" value="9" note="Perlu ditinjau" icon={<ClipboardCheck/>} warning/>
            <Stat title="Produk terjual" value="126" note="Tahun ini" icon={<Package/>}/>
            <Stat title="Stok bahan" value="82%" note="Dari kebutuhan PO" icon={<Users/>}/>
          </div>
          <div className="mt-5 grid gap-5 xl:grid-cols-[1.55fr_1fr]">
            <div className="rounded-xl border bg-white p-5">
              <div className="mb-4 flex items-center justify-between"><div><h3 className="font-bold">Pesanan terbaru</h3><p className="text-xs text-slate-500">Masuk dalam 24 jam terakhir</p></div><Link href="/pesanan" className="text-sm font-semibold text-[#d29220]">Lihat semua</Link></div>
              <table className="w-full text-left text-sm"><thead className="border-b text-xs text-slate-500"><tr><th className="pb-3">Pembeli</th><th>Pesanan</th><th>Tanggal ambil</th><th>Status</th></tr></thead><tbody>
                {[["Andi Pratama","Brownies 2 box","28 Des","Menunggu"],["Maya Sari","Lapis Legit 1 paket","29 Des","Terkonfirmasi"],["Rina Amelia","Nasi Kotak 15 pcs","30 Des","Draf"],["Dimas Wijaya","Brownies 3 box","29 Des","Menunggu"]].map(r => <tr key={r[0]} className="border-b last:border-0"><td className="py-3 font-semibold">{r[0]}<div className="text-xs text-slate-400">#{String(r[0].length*83).padStart(5,"0")}</div></td><td>{r[1]}</td><td>{r[2]}</td><td><Badge text={r[3]}/></td></tr>)}
              </tbody></table>
            </div>
            <div className="rounded-xl border bg-white p-5">
              <div className="mb-4 flex items-center justify-between"><h3 className="font-bold">Kebutuhan bahan</h3><span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-bold text-amber-700">3 hampir habis</span></div>
              {[["Tepung terigu","24 kg","72%", "good"],["Gula pasir","8 kg","38%","warn"],["Cokelat","5 kg","28%","warn"],["Telur","42 butir","61%","good"]].map(([n,q,p,c]) => <div key={n} className="mb-4"><div className="mb-2 flex justify-between text-sm"><span>{n}</span><b>{q}</b></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${c==="warn"?"bg-amber-400":"bg-emerald-500"}`} style={{width:p}}/></div></div>)}
            </div>
          </div>
          <div className="mt-5 grid gap-5 md:grid-cols-2">
            <div className="rounded-xl border bg-white p-5"><h3 className="mb-4 font-bold">Jadwal produksi terdekat</h3><div className="rounded-lg border-l-4 border-amber-400 bg-amber-50 p-4"><b>28 Desember • 08:00</b><p className="mt-1 text-sm text-slate-600">Brownies - 32 box • 4 jam</p></div></div>
            <div className="rounded-xl border bg-white p-5"><h3 className="mb-4 font-bold">Aktivitas AI Agent terbaru</h3><div className="flex gap-3"><div className="grid h-9 w-9 place-items-center rounded-lg bg-violet-100 text-violet-600"><Bot size={18}/></div><div><b className="text-sm">Rekap pesanan minggu ini</b><p className="text-xs text-slate-500">Selesai • 12 menit lalu</p></div></div></div>
          </div>
        </section>
      </div>
    </main>
    </AuthGate>
  );
}

function Stat({title,value,note,icon,warning=false}:{title:string,value:string,note:string,icon:React.ReactNode,warning?:boolean}) {
  return <div className="rounded-xl border bg-white p-5"><div className="flex items-start justify-between"><div><p className="text-sm text-slate-500">{title}</p><p className="mt-2 text-3xl font-bold">{value}</p></div><div className={`grid h-10 w-10 place-items-center rounded-lg ${warning?"bg-amber-50 text-amber-600":"bg-slate-100 text-slate-600"}`}>{icon}</div></div><p className={`mt-3 text-xs ${warning?"text-amber-600":"text-emerald-600"}`}>{note}</p></div>
}
function Badge({text}:{text:string}) {
  const cls=text==="Terkonfirmasi"?"bg-emerald-50 text-emerald-700":text==="Menunggu"?"bg-amber-50 text-amber-700":"bg-slate-100 text-slate-600";
  return <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${cls}`}>{text}</span>
}
