create table if not exists public.public_orders (
  id text primary key,
  customer_name text not null,
  whatsapp text not null,
  pickup_date date not null,
  po_id uuid references public.po_period(id),
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  status text not null default 'draft' check (status in ('draft', 'terkonfirmasi')),
  status_token text not null unique,
  created_at timestamptz not null default now()
);

alter table public.public_orders
  add column if not exists po_id uuid references public.po_period(id);

alter table public.public_orders enable row level security;
revoke all on table public.public_orders from anon, authenticated;

drop function if exists public.create_public_order(text, text, text, date, jsonb, text);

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
  v_menu_id text;
  v_requested integer;
  v_quota integer;
  v_reserved integer;
  v_seller_count integer;
  v_seller_id uuid;
  v_period_id uuid;
begin
  if p_customer_name is null or length(trim(p_customer_name)) < 2
     or length(p_customer_name) > 100
     or p_whatsapp !~ '^08[0-9]{8,12}$'
     or p_pickup_date is null
     or p_status_token !~ '^[0-9a-f]{32}$'
     or p_items is null then
    raise exception 'INVALID_ORDER' using errcode = '22023';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'INVALID_ORDER_ITEMS' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 30 then
    raise exception 'INVALID_ORDER_ITEMS' using errcode = '22023';
  end if;

  select count(*) into v_seller_count from public.penjual;
  if v_seller_count <> 1 then
    raise exception 'PUBLIC_SHOP_NOT_UNIQUE' using errcode = 'P0001';
  end if;
  select seller.id into v_seller_id from public.penjual as seller limit 1;
  select period.id into v_period_id
  from public.po_period as period
  where period.id = p_po_id
    and period.penjual_id = v_seller_id
    and period.status = 'aktif'
    and period.tgl_tutup >= current_date
    and p_pickup_date between period.tgl_mulai and period.tgl_tutup
  for share;
  if v_period_id is null then
    raise exception 'INVALID_PO_PERIOD' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) as entries(item)
    where jsonb_typeof(entries.item) <> 'object'
       or coalesce(entries.item->>'menu_id', '') not in ('brownies', 'lapis', 'nasi')
       or coalesce(entries.item->>'quantity', '') !~ '^[0-9]{1,2}$'
  ) then
    raise exception 'INVALID_ORDER_ITEMS' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_items) as entries(item)
    where (entries.item->>'quantity')::integer < 1
       or (entries.item->>'quantity')::integer > 40
  ) then
    raise exception 'INVALID_ORDER_QUANTITY' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('po-pintar-public-order-quota'));

  for v_menu_id, v_requested in
    select entries.item->>'menu_id', sum((entries.item->>'quantity')::integer)::integer
    from jsonb_array_elements(p_items) as entries(item)
    group by entries.item->>'menu_id'
  loop
    v_quota := case v_menu_id
      when 'brownies' then 24
      when 'lapis' then 12
      when 'nasi' then 40
    end;

    select coalesce(sum((line.item->>'quantity')::integer), 0)::integer
    into v_reserved
    from public.public_orders as existing
    cross join lateral jsonb_array_elements(existing.items) as line(item)
    where existing.status in ('draft', 'terkonfirmasi')
      and existing.po_id = p_po_id
      and line.item->>'menu_id' = v_menu_id;

    if v_reserved + v_requested > v_quota then
      raise exception 'QUOTA_EXCEEDED:%', v_menu_id using errcode = 'P0001';
    end if;
  end loop;

  insert into public.public_orders (
    id, customer_name, whatsapp, pickup_date, po_id, items, status_token
  ) values (
    p_id, trim(p_customer_name), p_whatsapp, p_pickup_date, p_po_id, p_items, p_status_token
  );

  return query select p_id, 'draft'::text, p_status_token;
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
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_seller_count integer;
  v_seller_id uuid;
  v_shop_name text;
begin
  select count(*) into v_seller_count from public.penjual;
  if v_seller_count <> 1 then
    return;
  end if;
  select seller.id, seller.nama_usaha into v_seller_id, v_shop_name
  from public.penjual as seller
  limit 1;
  return query
  select v_shop_name, period.id, period.nama, period.tgl_mulai,
         period.tgl_tutup, period.kapasitas_harian
  from public.po_period as period
  where period.penjual_id = v_seller_id
    and period.status = 'aktif'
    and period.tgl_tutup >= current_date
  order by period.tgl_mulai, period.nama;
end;
$$;

create or replace function public.get_public_order_status(p_token text)
returns table (id text, status text, pickup_date date, items jsonb, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select order_row.id, order_row.status, order_row.pickup_date, order_row.items, order_row.created_at
  from public.public_orders as order_row
  where order_row.status_token = p_token;
$$;

create or replace function public.list_public_orders()
returns table (
  id text,
  customer_name text,
  whatsapp text,
  pickup_date date,
  items jsonb,
  status text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  return query
  select order_row.id, order_row.customer_name, order_row.whatsapp,
         order_row.pickup_date, order_row.items, order_row.status, order_row.created_at
  from public.public_orders as order_row
  order by order_row.created_at desc;
end;
$$;

create or replace function public.update_public_order_status(p_id text, p_status text)
returns table (id text, status text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  if p_status not in ('draft', 'terkonfirmasi') then
    raise exception 'INVALID_STATUS' using errcode = '22023';
  end if;

  return query
  update public.public_orders as order_row
  set status = p_status
  where order_row.id = p_id
  returning order_row.id, order_row.status;

  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.create_public_order(text, text, text, date, jsonb, text, uuid) from public;
revoke all on function public.list_public_po_periods() from public;
revoke all on function public.get_public_order_status(text) from public;
revoke all on function public.list_public_orders() from public;
revoke all on function public.update_public_order_status(text, text) from public;

grant execute on function public.create_public_order(text, text, text, date, jsonb, text, uuid) to anon, authenticated;
grant execute on function public.list_public_po_periods() to anon, authenticated;
grant execute on function public.get_public_order_status(text) to anon, authenticated;
grant execute on function public.list_public_orders() to authenticated;
grant execute on function public.update_public_order_status(text, text) to authenticated;
