"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Bell, Check, LogOut, Menu, X } from "lucide-react";
import { getBrowserSupabase } from "@/lib/supabase";

const navigation = [
  ["Beranda", "/", "⌂"],
  ["Pesanan", "/pesanan", "▤"],
  ["Menu dan Produk", "/menu-dan-produk", "◫"],
  ["Resep dan Bahan", "/resep-dan-bahan", "⌘"],
  ["Stok Bahan", "/stok-bahan", "▦"],
  ["Pemasok", "/pemasok", "♙"],
  ["Pengadaan Bahan", "/pengadaan-bahan", "⇩"],
  ["Jadwal Produksi", "/jadwal-produksi", "◷"],
  ["AI Agent", "/ai-agent", "✦"],
  ["Persetujuan", "/persetujuan", "✓"],
  ["Log Aktivitas", "/log-aktivitas", "≡"],
  ["Pengaturan", "/pengaturan", "⚙"],
] as const;

function getAccountName(user: { email?: string; user_metadata?: Record<string, unknown> } | null) {
  const metadata = user?.user_metadata;
  for (const candidate of [
    metadata?.full_name,
    metadata?.name,
    metadata?.display_name,
    metadata?.preferred_username,
    metadata?.nickname,
  ]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return user?.email?.split("@")[0] || "Penjual";
}

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length > 1) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase("id-ID");
  return (parts[0]?.slice(0, 2) || "P").toLocaleUpperCase("id-ID");
}

export default function SellerShell({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [name, setName] = useState("Penjual");
  const [email, setEmail] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [profileOpen, setProfileOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [notifications, setNotifications] = useState<Array<{ id: string; title: string; detail: string; href: string }>>([]);
  const [readNotificationIds, setReadNotificationIds] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = JSON.parse(window.localStorage.getItem("po-pintar-read-notifications") || "[]");
      return Array.isArray(saved)
        ? saved.filter((id): id is string => typeof id === "string")
        : [];
    } catch {
      return [];
    }
  });
  const [notificationError, setNotificationError] = useState("");

  useEffect(() => {
    const applyTheme = () => {
      try {
        setTheme(window.localStorage.getItem("po-pintar-theme") === "dark" ? "dark" : "light");
      } catch {
        setTheme("light");
      }
    };
    applyTheme();
    window.addEventListener("po-pintar-theme-change", applyTheme);
    return () => window.removeEventListener("po-pintar-theme-change", applyTheme);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    let active = true;
    async function loadNotifications() {
      setNotificationError("");
      try {
        const supabase = getBrowserSupabase();
        if (!supabase) return;
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;
        const headers = { Authorization: `Bearer ${session.access_token}` };
        const [ordersResponse, inventoryResponse, approvalsResponse] = await Promise.all([
          fetch("/api/orders", { cache: "no-store", headers }),
          fetch("/api/inventory", { cache: "no-store", headers }),
          fetch("/api/workflow/approvals", { cache: "no-store", headers }),
        ]);
        const [ordersPayload, inventoryPayload, approvalsPayload] = await Promise.all([
          ordersResponse.json(),
          inventoryResponse.json(),
          approvalsResponse.json(),
        ]);
        if (!ordersResponse.ok || !inventoryResponse.ok || !approvalsResponse.ok) {
          throw new Error("Notifikasi tidak dapat dimuat.");
        }
        const orders = Array.isArray(ordersPayload.orders) ? ordersPayload.orders : [];
        const ingredients = Array.isArray(inventoryPayload.ingredients) ? inventoryPayload.ingredients : [];
        const approvals = Array.isArray(approvalsPayload.approvals) ? approvalsPayload.approvals : [];
        const items: Array<{ id: string; title: string; detail: string; href: string }> = [];
        const draftOrders = orders.filter((order: { status?: string }) => order.status === "draft");
        for (const order of draftOrders.slice(0, 5) as Array<{ id: string; customer_name?: string }>) {
          items.push({
            id: `pesanan-${order.id}`,
            title: "Pesanan baru menunggu konfirmasi",
            detail: `${order.customer_name || "Pembeli"} · ${order.id}`,
            href: "/pesanan",
          });
        }
        const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
        const lowStock = ingredients.filter((ingredient: {
          minimum_stok?: number;
          jumlah_tersedia?: number;
          batches?: Array<{ quantity?: number; expiry_date?: string | null }>;
        }) =>
          (typeof ingredient.minimum_stok === "number" && typeof ingredient.jumlah_tersedia === "number" &&
            ingredient.minimum_stok > 0 && ingredient.jumlah_tersedia <= ingredient.minimum_stok) ||
          (Array.isArray(ingredient.batches) && ingredient.batches.some((batch) =>
            typeof batch.quantity === "number" && batch.quantity > 0 &&
            typeof batch.expiry_date === "string" && batch.expiry_date < today
          ))
        );
        for (const ingredient of lowStock.slice(0, 5) as Array<{ id: string; nama?: string }>) {
          items.push({
            id: `stok-${ingredient.id}`,
            title: "Stok bahan perlu diperiksa",
            detail: ingredient.nama || "Bahan",
            href: "/stok-bahan",
          });
        }
        for (const approval of approvals.slice(0, 5) as Array<{ id: string; action?: string }>) {
          items.push({
            id: `persetujuan-${approval.id}`,
            title: "Persetujuan menunggu keputusan",
            detail: approval.action || "Aksi permanen",
            href: "/persetujuan",
          });
        }
        if (active) setNotifications(items);
      } catch (caught) {
        if (active) setNotificationError(caught instanceof Error ? caught.message : "Notifikasi tidak dapat dimuat.");
      }
    }
    void loadNotifications();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadNotifications();
    }, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  function markNotificationsRead() {
    const ids = notifications.map((notification) => notification.id);
    setReadNotificationIds(ids);
    window.localStorage.setItem("po-pintar-read-notifications", JSON.stringify(ids));
  }

  const markHrefRead = useCallback((href: string) => {
    const ids = notifications
      .filter((notification) => notification.href === href && !readNotificationIds.includes(notification.id))
      .map((notification) => notification.id);
    if (!ids.length) return;
    const updated = [...new Set([...readNotificationIds, ...ids])];
    setReadNotificationIds(updated);
    try {
      window.localStorage.setItem("po-pintar-read-notifications", JSON.stringify(updated));
    } catch {
      setNotificationError("Status notifikasi tidak dapat disimpan pada perangkat ini.");
    }
  }, [notifications, readNotificationIds]);

  useEffect(() => {
    const timer = window.setTimeout(() => markHrefRead(pathname), 0);
    return () => window.clearTimeout(timer);
  }, [markHrefRead, pathname]);

  useEffect(() => {
    const supabase = getBrowserSupabase();
    if (!supabase) return;
    let active = true;
    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return;
      if (sessionError) {
        setError("Profil akun tidak dapat dimuat.");
        return;
      }
      const user = data.session?.user;
      setName(getAccountName(user ?? null));
      setEmail(user?.email ?? "");
      const metadata = user?.user_metadata;
      setAvatarUrl(
        typeof metadata?.avatar_url === "string"
          ? metadata.avatar_url
          : typeof metadata?.picture === "string"
            ? metadata.picture
            : "",
      );
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setName(getAccountName(session?.user ?? null));
      setEmail(session?.user.email ?? "");
      const metadata = session?.user.user_metadata;
      setAvatarUrl(
        typeof metadata?.avatar_url === "string"
          ? metadata.avatar_url
          : typeof metadata?.picture === "string"
            ? metadata.picture
            : "",
      );
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  async function logout() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const supabase = getBrowserSupabase();
      if (supabase) {
        const { error: signOutError } = await supabase.auth.signOut();
        if (signOutError) throw signOutError;
      } else throw new Error("Koneksi akun tidak tersedia.");
      window.history.replaceState(null, "", "/login");
      window.location.replace("/login");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Tidak dapat keluar dari akun.");
      setBusy(false);
    }
  }

  const initials = getInitials(name);

  const unreadCount = notifications.filter((notification) => !readNotificationIds.includes(notification.id)).length;

  return (
    <div data-theme={theme} className="seller-theme min-h-screen bg-[#f4f6f8] text-slate-900">
      {mobileOpen && (
        <button type="button" aria-label="Tutup navigasi" onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-30 bg-slate-950/40 md:hidden" />
      )}
      <aside className={`fixed left-0 top-0 z-40 flex h-screen w-[248px] flex-col bg-[#101c2c] text-slate-300 transition-transform md:z-20 md:translate-x-0 ${mobileOpen ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex h-[72px] shrink-0 items-center gap-3 px-6">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-[#f4b83f] font-black text-[#101c2c]">P</div>
          <div className="min-w-0 flex-1"><div className="font-bold text-white">PO-Pintar</div><div className="text-[11px] text-slate-400">Agen Pengelola PO</div></div>
          <button type="button" aria-label="Tutup menu" onClick={() => setMobileOpen(false)} className="grid h-9 w-9 place-items-center rounded-lg md:hidden">
            <X size={18} />
          </button>
        </div>
        <nav className="flex-1 overflow-y-auto px-3 pt-3" aria-label="Navigasi utama">
          {navigation.map(([label, href, icon]) => (
            <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined} onClick={() => { markHrefRead(href); setMobileOpen(false); }}
              className={`mb-1 flex h-10 items-center gap-3 rounded-lg px-3 text-[13px] ${pathname === href ? "bg-[#1f3047] text-white" : "hover:bg-white/5"}`}>
              <span className="w-5 text-center text-base" aria-hidden="true">{icon}</span><span className="flex-1">{label}</span>
              {notifications.some((notification) => notification.href === href && !readNotificationIds.includes(notification.id)) &&
                <span aria-label="Notifikasi belum dibaca" className="h-2 w-2 rounded-full bg-red-500" />}
            </Link>
          ))}
        </nav>
        <div className="m-3 rounded-xl border border-white/10 p-3">
          <div className="flex min-w-0 items-center gap-2">
            {avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatarUrl} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
            ) : (
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-amber-100 text-xs font-bold text-slate-900">{initials}</div>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-white">{name}</div>
              <div className="truncate text-[11px] text-slate-400">{email || "Akun penjual"}</div>
            </div>
          </div>
          {error && <p role="alert" className="mt-2 text-xs text-red-300">{error}</p>}
          <button type="button" onClick={() => void logout()} disabled={busy}
            className="mt-3 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-white/10 disabled:opacity-50">
            <LogOut size={15} aria-hidden="true" />{busy ? "Keluar..." : "Keluar"}
          </button>
        </div>
      </aside>

      <div className="md:ml-[248px]">
        <header className="sticky top-0 z-10 flex h-[72px] items-center justify-between border-b bg-white px-4 md:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" aria-label="Buka menu" onClick={() => setMobileOpen(true)} className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border md:hidden">
              <Menu size={19} />
            </button>
            <div className="min-w-0"><p className="truncate text-xs text-slate-500">Halo, {name}</p><h1 className="truncate text-lg font-bold md:text-xl">{title}</h1></div>
          </div>
          <div className="flex shrink-0 items-center gap-2 md:gap-3">
            <Link href="/pesan" className="hidden rounded-lg border px-4 py-2 text-sm font-semibold lg:block">Lihat halaman pembeli</Link>
            <div className="relative">
              <button type="button" aria-label="Notifikasi" aria-expanded={notificationOpen}
                onClick={() => setNotificationOpen((open) => !open)}
                className="relative grid h-10 w-10 place-items-center rounded-full border hover:bg-slate-50">
                <Bell size={18} aria-hidden="true" />
                {unreadCount > 0 && <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-red-500" />}
              </button>
              {notificationOpen && (
                <div className="absolute right-0 top-12 z-30 w-[min(340px,calc(100vw-32px))] rounded-xl border bg-white shadow-lg">
                  <div className="flex items-center justify-between border-b px-4 py-3">
                    <p className="font-bold">Notifikasi</p>
                    {notifications.length > 0 && (
                      <button type="button" onClick={markNotificationsRead} className="flex items-center gap-1 text-xs font-semibold text-slate-600">
                        <Check size={14} /> Tandai dibaca
                      </button>
                    )}
                  </div>
                  <div className="max-h-96 overflow-y-auto p-2">
                    {notificationError ? (
                      <p role="alert" className="p-3 text-sm text-red-700">{notificationError}</p>
                    ) : notifications.length === 0 ? (
                      <p className="p-4 text-sm text-slate-500">Belum ada notifikasi baru.</p>
                    ) : notifications.map((notification) => (
                      <Link key={notification.id} href={notification.href} onClick={() => setNotificationOpen(false)}
                        className="flex items-start gap-3 rounded-lg px-3 py-3 hover:bg-slate-50">
                        <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${readNotificationIds.includes(notification.id) ? "bg-slate-300" : "bg-red-500"}`} />
                        <span className="min-w-0"><span className="block text-sm font-semibold">{notification.title}</span><span className="mt-0.5 block text-xs text-slate-500">{notification.detail}</span></span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="relative">
              <button type="button" aria-label={`Profil ${name}`} aria-expanded={profileOpen}
                onClick={() => setProfileOpen((open) => !open)}
                className="grid h-10 w-10 place-items-center overflow-hidden rounded-full bg-amber-100 text-sm font-bold">
                {avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={avatarUrl} alt="" className="h-10 w-10 object-cover" />
                ) : initials}
              </button>
              {profileOpen && (
                <div className="absolute right-0 top-12 z-30 w-56 rounded-xl border bg-white p-3 shadow-lg">
                  <p className="truncate text-sm font-semibold">{name}</p>
                  {email && <p className="truncate text-xs text-slate-500">{email}</p>}
                  <button type="button" onClick={() => void logout()} disabled={busy}
                    className="mt-3 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-slate-100 disabled:opacity-50">
                    <LogOut size={15} aria-hidden="true" />{busy ? "Keluar..." : "Keluar"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        {children}
      </div>
    </div>
  );
}
