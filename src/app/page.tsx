"use client";

import { useState } from "react";
import AuthGate from "@/components/AuthGate";
import SellerShell from "@/components/SellerShell";
import RecentOrders from "@/components/RecentOrders";
import InventorySummary from "@/components/InventorySummary";
import DashboardOperationalSummary from "@/components/DashboardOperationalSummary";

export default function Dashboard() {
  const [selectedPeriod, setSelectedPeriod] = useState<{
    id: string;
    name: string;
    starts_at: string;
    closes_at: string;
  } | null>(null);
  return (
    <AuthGate>
    <SellerShell title="Beranda">
        <section className="min-w-0 p-4 sm:p-8">
          <DashboardOperationalSummary onPeriodChange={setSelectedPeriod} />
          <div className="mt-5 grid gap-5 xl:grid-cols-[1.55fr_1fr]">
            <RecentOrders period={selectedPeriod} />
            <InventorySummary />
          </div>
        </section>
    </SellerShell>
    </AuthGate>
  );
}
