-- Run after workflow.sql and whatsapp_notifications.sql.

alter table public.public_orders
  add column if not exists archived_at timestamptz;

create or replace function public.workflow_save_po_period(
  p_name text,
  p_start date,
  p_end date,
  p_daily_capacity integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_period_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  if p_name is null or length(btrim(p_name)) < 2 or length(p_name) > 100
    or p_start is null or p_end is null or p_start < current_date or p_end < p_start
    or p_daily_capacity is null or p_daily_capacity < 1 or p_daily_capacity > 100000 then
    raise exception 'INVALID_PO_PERIOD' using errcode = '22023';
  end if;

  insert into public.po_period (
    penjual_id, nama, tgl_mulai, tgl_tutup, kapasitas_harian, status
  ) values (
    v_owner_id, btrim(p_name), p_start, p_end, p_daily_capacity, 'aktif'
  )
  returning id into v_period_id;
  return v_period_id;
end;
$$;

create or replace function public.list_public_po_periods()
returns table (
  shop_name text,
  id uuid,
  name text,
  starts_at date,
  closes_at date,
  daily_capacity integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select seller.nama_usaha, period.id, period.nama, period.tgl_mulai,
         period.tgl_tutup, period.kapasitas_harian
  from public.po_period as period
  join public.penjual as seller on seller.id = period.penjual_id
  where period.status = 'aktif'
    and period.tgl_tutup >= current_date
  order by period.tgl_mulai, period.nama, seller.nama_usaha;
$$;

create or replace function public.list_public_menu_products(p_po_id uuid)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_seller_id uuid;
begin
  select period.penjual_id into v_seller_id
  from public.po_period as period
  where period.id = p_po_id
    and period.status = 'aktif'
    and period.tgl_tutup >= current_date;
  if v_seller_id is null then
    raise exception 'INVALID_PO_PERIOD' using errcode = '22023';
  end if;

  return query
  select jsonb_build_object(
    'code', product.kode,
    'name', product.nama,
    'description', product.deskripsi,
    'price', product.harga,
    'quota', greatest(0, product.kapasitas - coalesce(reserved.quantity, 0)),
    'type', product.jenis,
    'image_url', product.gambar_url
  )
  from public.menu as product
  left join lateral (
    select sum((line.item->>'quantity')::integer)::integer as quantity
    from public.public_orders as order_row
    cross join lateral jsonb_array_elements(order_row.items) as line(item)
    where order_row.po_id = p_po_id
      and order_row.archived_at is null
      and order_row.status in ('draft', 'terkonfirmasi')
      and line.item->>'menu_id' = product.kode
  ) as reserved on true
  where product.penjual_id = v_seller_id
    and product.aktif
    and product.kode is not null
  order by product.nama;
end;
$$;

create or replace function public.create_public_order(
  p_id text,
  p_customer_name text,
  p_whatsapp text,
  p_pickup_date date,
  p_items jsonb,
  p_status_token text,
  p_po_id uuid
)
returns table (id text, status text, status_token text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seller_id uuid;
  v_period_id uuid;
  v_menu_code text;
  v_requested integer;
  v_quota integer;
  v_reserved integer;
  v_daily_capacity integer;
  v_requested_daily bigint;
  v_reserved_daily bigint;
begin
  if p_id is null or length(p_id) > 40
    or p_customer_name is null or length(btrim(p_customer_name)) < 2 or length(p_customer_name) > 100
    or p_whatsapp is null or p_whatsapp !~ '^08[0-9]{8,12}$'
    or p_pickup_date is null
    or p_status_token is null or p_status_token !~ '^[0-9a-f]{32}$'
    or p_items is null then
    raise exception 'INVALID_ORDER' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'INVALID_ORDER_ITEMS' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 30 then
    raise exception 'INVALID_ORDER_ITEMS' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as entry(item)
    where jsonb_typeof(entry.item) is distinct from 'object'
      or coalesce(entry.item->>'menu_id', '') !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      or coalesce(entry.item->>'quantity', '') !~ '^[0-9]{1,2}$'
      or (entry.item->>'quantity')::integer not between 1 and 40
  ) then
    raise exception 'INVALID_ORDER_ITEMS' using errcode = '22023';
  end if;

  select period.id, period.penjual_id into v_period_id, v_seller_id
  from public.po_period as period
  where period.id = p_po_id
    and period.status = 'aktif'
    and period.tgl_tutup >= current_date
    and p_pickup_date between period.tgl_mulai and period.tgl_tutup
  for share;
  if v_period_id is null or v_seller_id is null then
    raise exception 'INVALID_PO_PERIOD' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_po_id::text));
  select period.kapasitas_harian into v_daily_capacity
  from public.po_period as period
  where period.id = v_period_id;
  select coalesce(sum((entry.item->>'quantity')::bigint), 0)
  into v_requested_daily
  from jsonb_array_elements(p_items) as entry(item);
  select coalesce(sum((line.item->>'quantity')::bigint), 0)
  into v_reserved_daily
  from public.public_orders as order_row
  cross join lateral jsonb_array_elements(order_row.items) as line(item)
  where order_row.po_id = p_po_id
    and order_row.pickup_date = p_pickup_date
    and order_row.archived_at is null
    and order_row.status in ('draft', 'terkonfirmasi');
  if v_daily_capacity is not null and v_reserved_daily + v_requested_daily > v_daily_capacity then
    raise exception 'DAILY_CAPACITY_EXCEEDED' using errcode = 'P0001';
  end if;

  for v_menu_code, v_requested in
    select entry.item->>'menu_id', sum((entry.item->>'quantity')::integer)::integer
    from jsonb_array_elements(p_items) as entry(item)
    group by entry.item->>'menu_id'
  loop
    select product.kapasitas into v_quota
    from public.menu as product
    where product.penjual_id = v_seller_id
      and product.kode = v_menu_code
      and product.aktif;
    if not found then
      raise exception 'MENU_PRODUCT_NOT_FOUND:%', v_menu_code using errcode = 'P0002';
    end if;
    select coalesce(sum((line.item->>'quantity')::integer), 0)::integer
    into v_reserved
    from public.public_orders as order_row
    cross join lateral jsonb_array_elements(order_row.items) as line(item)
    where order_row.po_id = p_po_id
      and order_row.archived_at is null
      and order_row.status in ('draft', 'terkonfirmasi')
      and line.item->>'menu_id' = v_menu_code;
    if v_reserved + v_requested > v_quota then
      raise exception 'QUOTA_EXCEEDED:%', v_menu_code using errcode = 'P0001';
    end if;
  end loop;

  insert into public.public_orders (
    id, seller_id, source, customer_name, whatsapp,
    pickup_date, po_id, items, status_token
  ) values (
    p_id, v_seller_id, 'halaman', btrim(p_customer_name), p_whatsapp,
    p_pickup_date, p_po_id, p_items, p_status_token
  );
  return query select p_id, 'draft'::text, p_status_token;
end;
$$;

drop function if exists public.list_public_orders();
create function public.list_public_orders()
returns table (
  id text,
  customer_name text,
  whatsapp text,
  pickup_date date,
  po_id uuid,
  items jsonb,
  status text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  v_owner_id := public.inventory_owner_id(false);
  if v_owner_id is null then
    return;
  end if;
  return query
  select order_row.id, order_row.customer_name, order_row.whatsapp,
         order_row.pickup_date, order_row.po_id, order_row.items,
         order_row.status, order_row.created_at
  from public.public_orders as order_row
  where order_row.seller_id = v_owner_id
    and order_row.archived_at is null
  order by order_row.created_at desc;
end;
$$;

create or replace function public.workflow_archive_public_order(p_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_order public.public_orders%rowtype;
begin
  v_owner_id := public.workflow_owner_id();
  select * into v_order
  from public.public_orders
  where id = p_id and seller_id = v_owner_id and archived_at is null
  for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.workflow_approvals as approval
    where approval.seller_id = v_owner_id
      and approval.status = 'menunggu_persetujuan'
      and approval.action = 'confirm_orders'
      and approval.arguments->'order_ids' ? p_id
  ) or exists (
    select 1 from public.workflow_whatsapp_approvals as approval
    where approval.seller_id = v_owner_id
      and approval.order_id = p_id
      and approval.status = 'menunggu_persetujuan'
  ) then
    raise exception 'ORDER_APPROVAL_PENDING' using errcode = 'P0001';
  end if;
  update public.public_orders
  set archived_at = now()
  where id = p_id and seller_id = v_owner_id;
  return jsonb_build_object('id', p_id, 'archived', true);
end;
$$;

revoke all on function public.workflow_save_po_period(text, date, date, integer) from public, anon;
revoke all on function public.list_public_po_periods() from public;
revoke all on function public.list_public_menu_products(uuid) from public;
revoke all on function public.create_public_order(text, text, text, date, jsonb, text, uuid) from public;
revoke all on function public.list_public_orders() from public;
revoke all on function public.workflow_archive_public_order(text) from public, anon;

grant execute on function public.workflow_save_po_period(text, date, date, integer) to authenticated;
grant execute on function public.list_public_po_periods() to anon, authenticated;
grant execute on function public.list_public_menu_products(uuid) to anon, authenticated;
grant execute on function public.create_public_order(text, text, text, date, jsonb, text, uuid) to anon, authenticated;
grant execute on function public.list_public_orders() to authenticated;
grant execute on function public.workflow_archive_public_order(text) to authenticated;
