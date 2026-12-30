import AgentPanel from "@/components/AgentPanel";
import AuthGate from "@/components/AuthGate";
import SellerShell from "@/components/SellerShell";
import InventoryManager from "@/components/InventoryManager";
import ApprovalQueue from "@/components/ApprovalQueue";
import RecipeManager from "@/components/RecipeManager";
import SupplierManager from "@/components/SupplierManager";
import ProcurementManager from "@/components/ProcurementManager";
import WorkflowActivity from "@/components/WorkflowActivity";
import ProductionSchedule from "@/components/ProductionSchedule";
import MenuProductManager from "@/components/MenuProductManager";
import POPeriodManager from "@/components/POPeriodManager";
import BusinessSettings from "@/components/BusinessSettings";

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
    <SellerShell title={page.title}>
      {section === "ai-agent" ? <AgentPanel /> :
        section === "stok-bahan" ? <InventoryManager /> :
        section === "persetujuan" ? <ApprovalQueue /> :
        section === "resep-dan-bahan" ? <RecipeManager /> :
        section === "pemasok" ? <SupplierManager /> :
        section === "pengadaan-bahan" ? <ProcurementManager /> :
        section === "jadwal-produksi" ? <ProductionSchedule /> :
        section === "log-aktivitas" ? <WorkflowActivity /> :
        section === "menu-dan-produk" ? <><MenuProductManager /><POPeriodManager /></> :
        section === "pengaturan" ? <BusinessSettings /> : null}
    </SellerShell>
    </AuthGate>
  );
}

