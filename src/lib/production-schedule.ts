export type ScheduleOrder = {
  id: string;
  po_id?: string | null;
  status: string;
  pickup_date: string;
  items: Array<{ menu_id: string; quantity: number }>;
};

export type SchedulePeriod = {
  id: string;
  nama: string;
  tgl_mulai: string;
  tgl_tutup: string;
  kapasitas_harian: number | null;
  status: string;
};

export function buildProductionSchedule(
  orders: ScheduleOrder[],
  periods: SchedulePeriod[],
  startDate: string,
  endDate: string,
) {
  const byDate = new Map<string, {
    confirmedOrders: Set<string>;
    draftOrders: Set<string>;
    confirmedUnits: number;
    draftUnits: number;
    confirmedMenus: Map<string, number>;
    draftMenus: Map<string, number>;
  }>();

  for (const order of orders) {
    if (order.pickup_date < startDate || order.pickup_date > endDate) continue;
    if (order.status !== "terkonfirmasi" && order.status !== "draft") continue;
    const matchingPeriods = periods.filter((period) =>
      period.status === "aktif" && period.tgl_mulai <= order.pickup_date && period.tgl_tutup >= order.pickup_date,
    );
    const assignedPeriod = order.po_id
      ? matchingPeriods.find((period) => period.id === order.po_id) ?? null
      : matchingPeriods.length === 1 ? matchingPeriods[0] : null;
    const key = `${order.pickup_date}:${assignedPeriod?.id ?? "unassigned"}`;
    const day = byDate.get(key) ?? {
      confirmedOrders: new Set<string>(),
      draftOrders: new Set<string>(),
      confirmedUnits: 0,
      draftUnits: 0,
      confirmedMenus: new Map<string, number>(),
      draftMenus: new Map<string, number>(),
    };
    const confirmed = order.status === "terkonfirmasi";
    (confirmed ? day.confirmedOrders : day.draftOrders).add(order.id);
    for (const item of order.items) {
      if (!Number.isFinite(item.quantity) || item.quantity <= 0) continue;
      if (confirmed) {
        day.confirmedUnits += item.quantity;
        day.confirmedMenus.set(item.menu_id, (day.confirmedMenus.get(item.menu_id) ?? 0) + item.quantity);
      } else {
        day.draftUnits += item.quantity;
        day.draftMenus.set(item.menu_id, (day.draftMenus.get(item.menu_id) ?? 0) + item.quantity);
      }
    }
    byDate.set(key, day);
  }

  const schedule = [];
  const cursor = new Date(`${startDate}T00:00:00.000Z`);
  const lastDate = new Date(`${endDate}T00:00:00.000Z`);
  while (cursor <= lastDate) {
    const date = cursor.toISOString().slice(0, 10);
    const matchingPeriods = periods.filter((period) =>
      period.status === "aktif" && period.tgl_mulai <= date && period.tgl_tutup >= date,
    );
    const periodRows: Array<SchedulePeriod | null> = matchingPeriods.length ? [...matchingPeriods] : [null];
    if (matchingPeriods.length && byDate.has(`${date}:unassigned`)) periodRows.push(null);
    for (const period of periodRows) {
      const day = byDate.get(`${date}:${period?.id ?? "unassigned"}`);
      const confirmedUnits = day?.confirmedUnits ?? 0;
      const hasDemand = confirmedUnits + (day?.draftUnits ?? 0) > 0;
      schedule.push({
        date,
        confirmed_orders: day?.confirmedOrders.size ?? 0,
        draft_orders: day?.draftOrders.size ?? 0,
        confirmed_units: confirmedUnits,
        draft_units: day?.draftUnits ?? 0,
        confirmed_products: Object.fromEntries(day?.confirmedMenus ?? []),
        draft_products: Object.fromEntries(day?.draftMenus ?? []),
        period: period ? { id: period.id, name: period.nama } : null,
        capacity: period?.kapasitas_harian ?? null,
        over_capacity: period?.kapasitas_harian != null && confirmedUnits > period.kapasitas_harian,
        capacity_note: !period && hasDemand
          ? matchingPeriods.length > 1
            ? "Periode PO pesanan belum dapat dipastikan; periksa penetapan periodenya."
            : "Tidak ada periode PO yang cocok dengan pesanan; kapasitas tidak dihitung."
          : null,
      });
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return schedule;
}
