import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

const orderSchema = z.object({
  customer_name: z.string().trim().min(2).max(100),
  whatsapp: z.string().trim().regex(/^08\d{8,12}$/),
  pickup_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z.array(z.object({menu_id:z.enum(["brownies","lapis","nasi"]),quantity:z.number().int().positive().max(40)})).min(1),
});
const statusSchema = z.object({id:z.string().min(1),status:z.enum(["draft","terkonfirmasi"])});

function getSupabase(accessToken?: string) {
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if(!url||!anonKey) return null;
  return createClient(url,anonKey,{auth:{persistSession:false,autoRefreshToken:false},...(accessToken?{global:{headers:{Authorization:'Bearer '+accessToken}}}:{})});
}

async function getAuthenticatedSupabase(request:Request) {
  const match=request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i);
  if(!match) return {error:'Anda harus masuk sebagai penjual.',status:401 as const};
  const supabase=getSupabase(match[1]);
  if(!supabase) return {error:'Konfigurasi Supabase belum tersedia.',status:503 as const};
  const {data,error}=await supabase.auth.getUser(match[1]);
  if(error||!data.user) return {error:'Sesi masuk tidak valid. Silakan masuk kembali.',status:401 as const};
  return {supabase};
}

function mapDatabaseError(message:string,code?:string) {
  if(message.includes('QUOTA_EXCEEDED:')) {
    const menuId=message.split('QUOTA_EXCEEDED:')[1]?.trim();
    const names:Record<string,string>={brownies:'Brownies Cokelat',lapis:'Lapis Legit',nasi:'Nasi Kotak Komplit'};
    return {error:'Jumlah '+(names[menuId]??'menu')+' melebihi sisa kuota.',status:409};
  }
  if(code==='P0002'||message.includes('ORDER_NOT_FOUND')) return {error:'Pesanan tidak ditemukan.',status:404};
  return {error:'Tidak dapat memproses pesanan. Coba lagi.',status:500};
}

export async function POST(request:Request) {
  let body:unknown;
  try { body=await request.json(); } catch { return NextResponse.json({error:'Format JSON tidak valid.'},{status:400}); }
  const parsed=orderSchema.safeParse(body);
  if(!parsed.success) return NextResponse.json({error:'Data pesanan tidak valid.',details:parsed.error.flatten()},{status:400});
  const supabase=getSupabase();
  if(!supabase) return NextResponse.json({error:'Layanan pesanan belum dikonfigurasi.'},{status:503});
  const id='PO-'+randomBytes(3).toString('hex').toUpperCase();
  const statusToken=randomBytes(16).toString('hex');
  const {error}=await supabase.rpc('create_public_order',{p_id:id,p_customer_name:parsed.data.customer_name,p_whatsapp:parsed.data.whatsapp,p_pickup_date:parsed.data.pickup_date,p_items:parsed.data.items,p_status_token:statusToken});
  if(error) { const mapped=mapDatabaseError(error.message,error.code); return NextResponse.json({error:mapped.error},{status:mapped.status}); }
  return NextResponse.json({id,status:'draft',status_token:statusToken},{status:201});
}

export async function GET(request:Request) {
  const url=new URL(request.url);
  const token=url.searchParams.get('token');
  if(token!==null) {
    if(!/^[0-9a-f]{32}$/i.test(token)) return NextResponse.json({error:'Pesanan tidak ditemukan.'},{status:404});
    const supabase=getSupabase();
    if(!supabase) return NextResponse.json({error:'Layanan pesanan belum dikonfigurasi.'},{status:503});
    const {data,error}=await supabase.rpc('get_public_order_status',{p_token:token});
    if(error) return NextResponse.json({error:'Tidak dapat memeriksa status pesanan.'},{status:500});
    if(!data?.length) return NextResponse.json({error:'Pesanan tidak ditemukan.'},{status:404});
    return NextResponse.json(data[0]);
  }
  const auth=await getAuthenticatedSupabase(request);
  if('error' in auth) return NextResponse.json({error:auth.error},{status:auth.status});
  const {data,error}=await auth.supabase.rpc('list_public_orders');
  if(error) return NextResponse.json({error:'Tidak dapat memuat pesanan.'},{status:500});
  return NextResponse.json({orders:data??[]});
}

export async function PATCH(request:Request) {
  const auth=await getAuthenticatedSupabase(request);
  if('error' in auth) return NextResponse.json({error:auth.error},{status:auth.status});
  let body:unknown;
  try { body=await request.json(); } catch { return NextResponse.json({error:'Format JSON tidak valid.'},{status:400}); }
  const parsed=statusSchema.safeParse(body);
  if(!parsed.success) return NextResponse.json({error:'Data status tidak valid.'},{status:400});
  const {data,error}=await auth.supabase.rpc('update_public_order_status',{p_id:parsed.data.id,p_status:parsed.data.status});
  if(error) { const mapped=mapDatabaseError(error.message,error.code); return NextResponse.json({error:mapped.error},{status:mapped.status}); }
  return NextResponse.json(data[0]);
}
