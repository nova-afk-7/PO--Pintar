import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";

const orderSchema = z.object({
  customer_name: z.string().trim().min(2).max(100),
  whatsapp: z.string().trim().regex(/^08\d{8,12}$/),
  pickup_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z.array(z.object({ menu_id: z.enum(["brownies","lapis","nasi"]), quantity: z.number().int().positive().max(40) })).min(1),
});

const quotas: Record<string,number> = { brownies:24, lapis:12, nasi:40 };
const menuNames: Record<string,string> = { brownies:"Brownies Cokelat", lapis:"Lapis Legit", nasi:"Nasi Kotak Komplit" };

type StoredOrder = {
  id:string;
  customer_name:string;
  whatsapp:string;
  pickup_date:string;
  items:{menu_id:string;quantity:number}[];
  status:"draft"|"terkonfirmasi";
  status_token:string;
  created_at:string;
};

const memoryStore = globalThis as typeof globalThis & { __po_orders?: StoredOrder[] };
if (!memoryStore.__po_orders) memoryStore.__po_orders = [];

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error:"Format JSON tidak valid." }, { status:400 });
  }
  const parsed = orderSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Data pesanan tidak valid.", details: parsed.error.flatten() }, { status:400 });
  for (const item of parsed.data.items) {
    const alreadyOrdered = memoryStore.__po_orders!
      .flatMap(order => order.items)
      .filter(existing => existing.menu_id === item.menu_id)
      .reduce((sum, existing) => sum + existing.quantity, 0);
    if (alreadyOrdered + item.quantity > quotas[item.menu_id]) {
      return NextResponse.json({ error: `Jumlah ${menuNames[item.menu_id]} melebihi sisa kuota.` }, { status:409 });
    }
  }
  const order: StoredOrder = {
    id: `PO-${randomBytes(3).toString("hex").toUpperCase()}`,
    customer_name: parsed.data.customer_name,
    whatsapp: parsed.data.whatsapp,
    pickup_date: parsed.data.pickup_date,
    items: parsed.data.items,
    status:"draft",
    status_token:randomBytes(16).toString("hex"),
    created_at:new Date().toISOString(),
  };
  memoryStore.__po_orders!.unshift(order);
  return NextResponse.json(order, { status:201 });
}

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  if (token) {
    const order = memoryStore.__po_orders!.find(item => item.status_token === token);
    if (!order) return NextResponse.json({ error:"Pesanan tidak ditemukan." }, { status:404 });
    return NextResponse.json(order);
  }
  return NextResponse.json({ orders: memoryStore.__po_orders });
}

export async function PATCH(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error:"Format JSON tidak valid." }, { status:400 });
  }
  const parsed = z.object({
    id: z.string(),
    status: z.enum(["draft","terkonfirmasi"]),
  }).safeParse(body);
  if (!parsed.success) return NextResponse.json({ error:"Data status tidak valid." }, { status:400 });
  const order = memoryStore.__po_orders!.find(item => item.id === parsed.data.id);
  if (!order) return NextResponse.json({ error:"Pesanan tidak ditemukan." }, { status:404 });
  order.status = parsed.data.status;
  return NextResponse.json(order);
}
