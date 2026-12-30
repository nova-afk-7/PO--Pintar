-- Run after schema.sql, public_orders.sql, and inventory.sql.
alter table public.public_orders
  add column if not exists seller_id uuid references public.penjual(id) on delete set null,
  add column if not exists source text not null default 'halaman',
  add column if not exists original_text text,
  add column if not exists po_id uuid references public.po_period(id);

alter table public.menu
  add column if not exists kode text,
  add column if not exists aktif boolean not null default true;

create unique index if not exists menu_seller_code_unique
  on public.menu(penjual_id, kode) where kode is not null;

create table if not exists public.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.penjual(id) on delete cascade,
  instruction text not null,
  plan jsonb not null default '[]'::jsonb,
  summary text,
  status text not null default 'berjalan'
    check (status in ('berjalan', 'menunggu_persetujuan', 'selesai', 'dipotong', 'gagal')),
  steps integer not null default 0 check (steps between 0 and 8),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workflow_actions (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.workflow_runs(id) on delete cascade,
  seller_id uuid not null references public.penjual(id) on delete cascade,
  name text not null,
  arguments jsonb not null default '{}'::jsonb,
  output jsonb,
  tier integer not null check (tier between 0 and 2),
  status text not null check (status in ('berhasil', 'menunggu_persetujuan', 'gagal', 'dipotong')),
  error text,
  step integer not null check (step between 1 and 8),
  created_at timestamptz not null default now()
);

create table if not exists public.workflow_approvals (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.workflow_runs(id) on delete cascade,
  action_id uuid not null unique references public.workflow_actions(id) on delete cascade,
  seller_id uuid not null references public.penjual(id) on delete cascade,
  action text not null check (action in ('confirm_orders', 'close_po', 'purchase_order', 'receive_goods')),
  arguments jsonb not null,
  impact jsonb not null default '{}'::jsonb,
  status text not null default 'menunggu_persetujuan'
    check (status in ('menunggu_persetujuan', 'disetujui', 'ditolak', 'gagal')),
  decision_note text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create table if not exists public.workflow_order_drafts (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.workflow_runs(id) on delete cascade,
  seller_id uuid not null references public.penjual(id) on delete cascade,
  customer_name text,
  whatsapp text,
  pickup_date date,
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  note text,
  original_text text not null,
  review_flags jsonb not null default '[]'::jsonb check (jsonb_typeof(review_flags) = 'array'),
  status text not null default 'perlu_ditinjau'
    check (status in ('perlu_ditinjau', 'tersimpan', 'ditolak')),
  public_order_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workflow_recipes (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.penjual(id) on delete cascade,
  menu_code text not null check (menu_code in ('brownies', 'lapis', 'nasi')),
  ingredient_id uuid not null references public.bahan(id) on delete cascade,
  quantity_per_unit numeric not null check (quantity_per_unit > 0),
  unique (seller_id, menu_code, ingredient_id)
);
alter table public.workflow_recipes
  drop constraint if exists workflow_recipes_menu_code_check;

create table if not exists public.workflow_menu_components (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.penjual(id) on delete cascade,
  package_code text not null,
  component_code text not null check (component_code in ('brownies', 'lapis', 'nasi')),
  quantity numeric not null check (quantity > 0),
  unique (seller_id, package_code, component_code),
  check (package_code <> component_code)
);
alter table public.workflow_menu_components
  drop constraint if exists workflow_menu_components_component_code_check;

create table if not exists public.workflow_purchases (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.penjual(id) on delete cascade,
  approval_id uuid not null unique references public.workflow_approvals(id),
  supplier_id uuid not null references public.pemasok(id),
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  whatsapp_message text not null,
  status text not null default 'dipesan'
    check (status in ('dipesan', 'diterima', 'dibatalkan')),
  created_at timestamptz not null default now(),
  received_at timestamptz
);

create index if not exists workflow_runs_seller_created_idx
  on public.workflow_runs(seller_id, created_at desc);
create index if not exists workflow_approvals_seller_status_idx
  on public.workflow_approvals(seller_id, status, created_at desc);
create index if not exists workflow_drafts_seller_status_idx
  on public.workflow_order_drafts(seller_id, status, created_at desc);

-- Public orders do not carry a shop URL yet. Assign them only when this
-- installation has exactly one seller; never let an arbitrary user claim them.
do $$
begin
  if (select count(*) from public.penjual) = 1 then
    update public.public_orders
    set seller_id = (select id from public.penjual limit 1)
    where seller_id is null;
  end if;
end;
$$;

create or replace function public.workflow_assign_public_order_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seller_count integer;
  v_seller_id uuid;
begin
  if new.seller_id is not null then
    return new;
  end if;
  select count(*) into v_seller_count from public.penjual;
  if v_seller_count <> 1 then
    raise exception 'PUBLIC_SHOP_NOT_UNIQUE' using errcode = 'P0001';
  end if;
  select id into v_seller_id from public.penjual limit 1;
  new.seller_id := v_seller_id;
  return new;
end;
$$;

drop trigger if exists workflow_assign_public_order_owner on public.public_orders;
create trigger workflow_assign_public_order_owner
before insert on public.public_orders
for each row execute function public.workflow_assign_public_order_owner();

alter table public.workflow_runs enable row level security;
alter table public.workflow_actions enable row level security;
alter table public.workflow_approvals enable row level security;
alter table public.workflow_order_drafts enable row level security;
alter table public.workflow_recipes enable row level security;
alter table public.workflow_menu_components enable row level security;
alter table public.workflow_purchases enable row level security;

revoke all on table public.workflow_runs, public.workflow_actions,
  public.workflow_approvals, public.workflow_order_drafts,
  public.workflow_recipes, public.workflow_menu_components,
  public.workflow_purchases from public, anon, authenticated;

create or replace function public.workflow_owner_id()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  v_owner_id := public.inventory_owner_id(false);
  return v_owner_id;
end;
$$;

create or replace function public.workflow_create_run(p_instruction text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_run_id uuid;
begin
  if auth.uid() is null or p_instruction is null
     or length(btrim(p_instruction)) < 3 or length(p_instruction) > 2000 then
    raise exception 'INVALID_WORKFLOW_RUN' using errcode = '22023';
  end if;
  v_owner_id := public.inventory_owner_id(true);
  insert into public.workflow_runs (seller_id, instruction)
  values (v_owner_id, btrim(p_instruction))
  returning id into v_run_id;
  return v_run_id;
end;
$$;

create or replace function public.workflow_log_action(
  p_run_id uuid,
  p_name text,
  p_arguments jsonb,
  p_output jsonb,
  p_tier integer,
  p_status text,
  p_error text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_action_id uuid;
  v_step integer;
begin
  v_owner_id := public.workflow_owner_id();
  select run.steps + 1 into v_step
  from public.workflow_runs as run
  where run.id = p_run_id and run.seller_id = v_owner_id
  for update;
  if v_step is null or v_step > 8 then
    raise exception 'WORKFLOW_STEP_LIMIT' using errcode = '22023';
  end if;

  insert into public.workflow_actions (
    run_id, seller_id, name, arguments, output, tier, status, error, step
  ) values (
    p_run_id, v_owner_id, p_name, coalesce(p_arguments, '{}'::jsonb),
    p_output, p_tier, p_status, left(p_error, 500), v_step
  )
  returning id into v_action_id;

  update public.workflow_runs
  set steps = v_step, updated_at = now()
  where id = p_run_id and seller_id = v_owner_id;
  return v_action_id;
end;
$$;

create or replace function public.workflow_queue_approval(
  p_run_id uuid,
  p_action_id uuid,
  p_action text,
  p_arguments jsonb,
  p_impact jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_approval_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  if p_action not in ('confirm_orders', 'close_po', 'purchase_order', 'receive_goods')
     or not exists (
       select 1 from public.workflow_actions as action_row
       where action_row.id = p_action_id
         and action_row.run_id = p_run_id
         and action_row.seller_id = v_owner_id
         and action_row.tier = 2
         and action_row.status = 'menunggu_persetujuan'
     ) then
    raise exception 'INVALID_APPROVAL' using errcode = '22023';
  end if;
  insert into public.workflow_approvals (
    run_id, action_id, seller_id, action, arguments, impact
  ) values (
    p_run_id, p_action_id, v_owner_id, p_action,
    coalesce(p_arguments, '{}'::jsonb), coalesce(p_impact, '{}'::jsonb)
  )
  returning id into v_approval_id;
  update public.workflow_runs
  set status = 'menunggu_persetujuan', updated_at = now()
  where id = p_run_id and seller_id = v_owner_id;
  return v_approval_id;
end;
$$;

create or replace function public.workflow_finish_run(
  p_run_id uuid,
  p_status text,
  p_summary text,
  p_plan jsonb default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  if p_status not in ('menunggu_persetujuan', 'selesai', 'dipotong', 'gagal') then
    raise exception 'INVALID_WORKFLOW_STATUS' using errcode = '22023';
  end if;
  update public.workflow_runs
  set status = p_status,
      summary = left(p_summary, 5000),
      plan = coalesce(p_plan, plan),
      updated_at = now()
  where id = p_run_id and seller_id = v_owner_id;
  if not found then
    raise exception 'WORKFLOW_RUN_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.workflow_get_run_steps(p_run_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_steps integer;
begin
  select run.steps into v_steps
  from public.workflow_runs as run
  where run.id = p_run_id
    and run.seller_id = public.workflow_owner_id();
  if v_steps is null then
    raise exception 'WORKFLOW_RUN_NOT_FOUND' using errcode = 'P0002';
  end if;
  return v_steps;
end;
$$;

create or replace function public.workflow_save_chat_draft(
  p_run_id uuid,
  p_customer_name text,
  p_whatsapp text,
  p_pickup_date date,
  p_items jsonb,
  p_note text,
  p_original_text text,
  p_review_flags jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_draft_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  if not exists (
    select 1 from public.workflow_runs
    where id = p_run_id and seller_id = v_owner_id
  ) or p_original_text is null or length(p_original_text) > 4000
    or coalesce(length(p_customer_name), 0) > 100
    or coalesce(length(p_whatsapp), 0) > 20
    or coalesce(length(p_note), 0) > 500
    or jsonb_typeof(coalesce(p_items, '[]'::jsonb)) is distinct from 'array'
    or jsonb_typeof(coalesce(p_review_flags, '[]'::jsonb)) is distinct from 'array' then
    raise exception 'INVALID_CHAT_DRAFT' using errcode = '22023';
  end if;
  insert into public.workflow_order_drafts (
    run_id, seller_id, customer_name, whatsapp, pickup_date,
    items, note, original_text, review_flags
  ) values (
    p_run_id, v_owner_id, nullif(btrim(p_customer_name), ''),
    nullif(btrim(p_whatsapp), ''), p_pickup_date,
    coalesce(p_items, '[]'::jsonb), nullif(btrim(p_note), ''),
    p_original_text, coalesce(p_review_flags, '[]'::jsonb)
  )
  returning id into v_draft_id;
  return v_draft_id;
end;
$$;

create or replace function public.workflow_list_chat_drafts()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(draft_row)
  from public.workflow_order_drafts as draft_row
  where draft_row.seller_id = public.workflow_owner_id()
    and draft_row.status = 'perlu_ditinjau'
  order by draft_row.created_at desc;
$$;

create or replace function public.workflow_update_chat_draft(
  p_draft_id uuid,
  p_customer_name text,
  p_whatsapp text,
  p_pickup_date date,
  p_items jsonb,
  p_note text,
  p_review_flags jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  if p_customer_name is null or length(btrim(p_customer_name)) < 2
    or length(p_customer_name) > 100
    or p_whatsapp !~ '^08[0-9]{8,12}$'
    or p_pickup_date is null or p_pickup_date < current_date
    or p_items is null or p_review_flags is null then
    raise exception 'CHAT_DRAFT_NEEDS_REVIEW' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_typeof(p_review_flags) is distinct from 'array' then
    raise exception 'CHAT_DRAFT_NEEDS_REVIEW' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 30
    or jsonb_array_length(p_review_flags) <> 0 then
    raise exception 'CHAT_DRAFT_NEEDS_REVIEW' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as entry(item)
    where coalesce(entry.item->>'menu_id', '') !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      or coalesce(entry.item->>'quantity', '') !~ '^[0-9]{1,2}$'
      or not exists (
        select 1 from public.menu as product
        where product.penjual_id = v_owner_id
          and product.kode = entry.item->>'menu_id'
          and product.aktif
      )
  ) then
    raise exception 'INVALID_CHAT_DRAFT_ITEMS' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as entry(item)
    where (entry.item->>'quantity')::integer not between 1 and 40
  ) then
    raise exception 'INVALID_CHAT_DRAFT_ITEMS' using errcode = '22023';
  end if;
  update public.workflow_order_drafts
  set customer_name = btrim(p_customer_name),
      whatsapp = btrim(p_whatsapp),
      pickup_date = p_pickup_date,
      items = p_items,
      note = nullif(btrim(p_note), ''),
      review_flags = p_review_flags,
      updated_at = now()
  where id = p_draft_id and seller_id = v_owner_id
    and status = 'perlu_ditinjau';
  if not found then
    raise exception 'CHAT_DRAFT_NOT_FOUND' using errcode = 'P0002';
  end if;
  return p_draft_id;
end;
$$;

create or replace function public.workflow_convert_chat_draft(
  p_draft_id uuid,
  p_order_id text,
  p_status_token text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_draft public.workflow_order_drafts%rowtype;
  v_period_count integer;
  v_period_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  select * into v_draft
  from public.workflow_order_drafts
  where id = p_draft_id and seller_id = v_owner_id
    and status = 'perlu_ditinjau'
  for update;
  if not found then
    raise exception 'CHAT_DRAFT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_draft.customer_name is null or v_draft.whatsapp is null
     or v_draft.pickup_date is null
     or jsonb_array_length(v_draft.items) = 0
     or jsonb_array_length(v_draft.review_flags) <> 0 then
    raise exception 'CHAT_DRAFT_NEEDS_REVIEW' using errcode = '22023';
  end if;

  select count(*) into v_period_count
  from public.po_period as period
  where period.penjual_id = v_owner_id
    and period.status = 'aktif'
    and period.tgl_tutup >= current_date
    and v_draft.pickup_date between period.tgl_mulai and period.tgl_tutup;
  if v_period_count <> 1 then
    raise exception 'INVALID_PO_PERIOD' using errcode = '22023';
  end if;
  select period.id into v_period_id
  from public.po_period as period
  where period.penjual_id = v_owner_id
    and period.status = 'aktif'
    and period.tgl_tutup >= current_date
    and v_draft.pickup_date between period.tgl_mulai and period.tgl_tutup
  limit 1;

  perform public.create_public_order(
    p_order_id, v_draft.customer_name, v_draft.whatsapp,
    v_draft.pickup_date, v_draft.items, p_status_token, v_period_id
  );
  update public.public_orders
  set seller_id = v_owner_id, source = 'chat',
      original_text = v_draft.original_text
  where id = p_order_id;
  update public.workflow_order_drafts
  set status = 'tersimpan', public_order_id = p_order_id, updated_at = now()
  where id = p_draft_id;
  return jsonb_build_object('id', p_order_id, 'status', 'draft', 'status_token', p_status_token);
end;
$$;

create or replace function public.workflow_get_procurement_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  return jsonb_build_object(
    'ingredients', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', ingredient.id, 'name', ingredient.nama, 'unit', ingredient.satuan,
        'supplier_id', ingredient.pemasok_id, 'supplier_name', supplier.nama,
        'supplier_contact', supplier.kontak
      ) order by ingredient.nama)
      from public.bahan as ingredient
      left join public.pemasok as supplier on supplier.id = ingredient.pemasok_id
      where ingredient.penjual_id = v_owner_id
    ), '[]'::jsonb),
    'recipes', coalesce((
      select jsonb_agg(to_jsonb(recipe_row))
      from public.workflow_recipes as recipe_row
      where recipe_row.seller_id = v_owner_id
    ), '[]'::jsonb),
    'components', coalesce((
      select jsonb_agg(to_jsonb(component_row))
      from public.workflow_menu_components as component_row
      where component_row.seller_id = v_owner_id
    ), '[]'::jsonb),
    'menus', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', product.id, 'code', product.kode, 'name', product.nama,
        'description', product.deskripsi, 'price', product.harga,
        'capacity', product.kapasitas, 'type', product.jenis,
        'image_url', product.gambar_url, 'active', product.aktif
      ) order by product.nama)
      from public.menu as product
      where product.penjual_id = v_owner_id and product.kode is not null
    ), '[]'::jsonb),
    'suppliers', coalesce((
      select jsonb_agg(to_jsonb(supplier_row))
      from public.pemasok as supplier_row
      where supplier_row.penjual_id = v_owner_id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.workflow_list_menu_products()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', product.id,
    'code', product.kode,
    'name', product.nama,
    'description', product.deskripsi,
    'price', product.harga,
    'capacity', product.kapasitas,
    'type', product.jenis,
    'image_url', product.gambar_url,
    'active', product.aktif
  )
  from public.menu as product
  where product.penjual_id = public.workflow_owner_id()
    and product.kode is not null
  order by product.nama;
$$;

create or replace function public.workflow_save_menu_product(
  p_id uuid,
  p_code text,
  p_name text,
  p_description text,
  p_price integer,
  p_capacity integer,
  p_type text,
  p_image_url text,
  p_active boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_product_id uuid;
  v_existing_code text;
begin
  v_owner_id := public.workflow_owner_id();
  if p_code is null or length(p_code) > 60 or p_code !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    or p_name is null or length(btrim(p_name)) < 2 or length(p_name) > 100
    or coalesce(length(p_description), 0) > 500
    or p_price is null or p_price < 1 or p_price > 1000000000
    or p_capacity is null or p_capacity < 1 or p_capacity > 100000
    or p_type is null or p_type not in ('satuan', 'paket')
    or coalesce(length(p_image_url), 0) > 2000
    or (nullif(btrim(p_image_url), '') is not null and p_image_url !~* '^https?://')
    or p_active is null then
    raise exception 'INVALID_MENU_PRODUCT' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.menu (
      penjual_id, kode, nama, jenis, harga, kapasitas, deskripsi, gambar_url, aktif
    ) values (
      v_owner_id, p_code, btrim(p_name), p_type, p_price, p_capacity,
      nullif(btrim(p_description), ''), nullif(btrim(p_image_url), ''), p_active
    )
    returning id into v_product_id;
    return v_product_id;
  end if;

  select product.kode into v_existing_code
  from public.menu as product
  where product.id = p_id and product.penjual_id = v_owner_id
  for update;
  if not found then
    raise exception 'MENU_PRODUCT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_existing_code <> p_code then
    raise exception 'MENU_PRODUCT_CODE_IMMUTABLE' using errcode = '22023';
  end if;

  update public.menu
  set nama = btrim(p_name),
      jenis = p_type,
      harga = p_price,
      kapasitas = p_capacity,
      deskripsi = nullif(btrim(p_description), ''),
      gambar_url = nullif(btrim(p_image_url), ''),
      aktif = p_active
  where id = p_id and penjual_id = v_owner_id
  returning id into v_product_id;
  return v_product_id;
end;
$$;

create or replace function public.workflow_save_recipe(
  p_menu_code text,
  p_ingredient_id uuid,
  p_quantity_per_unit numeric
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  if p_menu_code is null or not exists (
       select 1 from public.menu
       where penjual_id = v_owner_id and kode = p_menu_code and jenis = 'satuan'
     )
     or p_quantity_per_unit is null or p_quantity_per_unit <= 0
     or p_quantity_per_unit > 1000000000
     or exists (
       select 1 from public.workflow_menu_components
       where seller_id = v_owner_id and package_code = p_menu_code
     )
     or not exists (
       select 1 from public.bahan
       where id = p_ingredient_id and penjual_id = v_owner_id
     ) then
    raise exception 'INVALID_RECIPE' using errcode = '22023';
  end if;
  insert into public.workflow_recipes (seller_id, menu_code, ingredient_id, quantity_per_unit)
  values (v_owner_id, p_menu_code, p_ingredient_id, p_quantity_per_unit)
  on conflict (seller_id, menu_code, ingredient_id)
  do update set quantity_per_unit = excluded.quantity_per_unit
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.workflow_remove_recipe(p_recipe_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.workflow_recipes
  where id = p_recipe_id and seller_id = public.workflow_owner_id();
  if not found then
    raise exception 'RECIPE_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.workflow_save_menu_component(
  p_package_code text,
  p_component_code text,
  p_quantity numeric
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  if p_package_code is null or p_component_code is null
     or not exists (
       select 1 from public.menu
       where penjual_id = v_owner_id and kode = p_package_code and jenis = 'paket'
     )
     or not exists (
       select 1 from public.menu
       where penjual_id = v_owner_id and kode = p_component_code
     )
     or p_package_code = p_component_code
     or p_quantity is null or p_quantity <= 0 or p_quantity > 1000000000 then
    raise exception 'INVALID_PACKAGE_COMPONENT' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.workflow_recipes
    where seller_id = v_owner_id and menu_code = p_package_code
  ) then
    raise exception 'MENU_ALREADY_HAS_RECIPE' using errcode = '22023';
  end if;

  if exists (
    with recursive descendants(menu_code) as (
      select component.component_code
      from public.workflow_menu_components as component
      where component.seller_id = v_owner_id
        and component.package_code = p_component_code
      union
      select component.component_code
      from public.workflow_menu_components as component
      join descendants on component.package_code = descendants.menu_code
      where component.seller_id = v_owner_id
    )
    select 1 from descendants where menu_code = p_package_code
  ) then
    raise exception 'PACKAGE_COMPONENT_CYCLE' using errcode = '22023';
  end if;

  insert into public.workflow_menu_components (seller_id, package_code, component_code, quantity)
  values (v_owner_id, p_package_code, p_component_code, p_quantity)
  on conflict (seller_id, package_code, component_code)
  do update set quantity = excluded.quantity
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.workflow_remove_menu_component(p_component_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.workflow_menu_components
  where id = p_component_id and seller_id = public.workflow_owner_id();
  if not found then
    raise exception 'PACKAGE_COMPONENT_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.workflow_list_approvals()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', approval.id,
    'run_id', approval.run_id,
    'action', approval.action,
    'arguments', approval.arguments,
    'impact', approval.impact,
    'status', approval.status,
    'decision_note', approval.decision_note,
    'created_at', approval.created_at,
    'instruction', run.instruction,
    'steps', run.steps
  )
  from public.workflow_approvals as approval
  join public.workflow_runs as run on run.id = approval.run_id
  where approval.seller_id = public.workflow_owner_id()
    and approval.status = 'menunggu_persetujuan'
  order by approval.created_at;
$$;

create or replace function public.workflow_list_active_pos()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(period)
  from public.po_period as period
  where period.penjual_id = public.workflow_owner_id()
    and period.status = 'aktif'
  order by period.tgl_tutup, period.nama;
$$;

create or replace function public.workflow_list_pos()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', period.id,
    'nama', period.nama,
    'tgl_mulai', period.tgl_mulai,
    'tgl_tutup', period.tgl_tutup,
    'kapasitas_harian', period.kapasitas_harian,
    'status', period.status
  )
  from public.po_period as period
  where period.penjual_id = public.workflow_owner_id()
  order by period.tgl_mulai desc, period.nama;
$$;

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
  if exists (
    select 1
    from public.po_period as period
    where period.penjual_id = v_owner_id
      and period.status = 'aktif'
      and period.tgl_tutup >= current_date
      and period.tgl_mulai <= p_end
      and period.tgl_tutup >= p_start
  ) then
    raise exception 'PO_PERIOD_OVERLAP' using errcode = 'P0001';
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

create or replace function public.workflow_get_seller_settings()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_settings jsonb;
begin
  v_owner_id := public.inventory_owner_id(true);
  select jsonb_build_object(
    'business_name', seller.nama_usaha,
    'whatsapp', seller.whatsapp,
    'purchase_limit', seller.batas_beli
  ) into v_settings
  from public.penjual as seller
  where seller.id = v_owner_id;
  return v_settings;
end;
$$;

create or replace function public.workflow_save_seller_settings(
  p_business_name text,
  p_whatsapp text,
  p_purchase_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  if p_business_name is null or length(btrim(p_business_name)) < 2
    or length(p_business_name) > 100
    or (nullif(btrim(p_whatsapp), '') is not null and p_whatsapp !~ '^08[0-9]{8,12}$')
    or p_purchase_limit is null or p_purchase_limit < 1 or p_purchase_limit > 1000000000 then
    raise exception 'INVALID_SELLER_SETTINGS' using errcode = '22023';
  end if;
  update public.penjual
  set nama_usaha = btrim(p_business_name),
      whatsapp = nullif(btrim(p_whatsapp), ''),
      batas_beli = p_purchase_limit
  where id = v_owner_id;
  return public.workflow_get_seller_settings();
end;
$$;

create or replace function public.list_public_menu_products(p_po_id uuid)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_seller_count integer;
  v_seller_id uuid;
begin
  select count(*) into v_seller_count from public.penjual;
  if v_seller_count <> 1 then
    return;
  end if;
  select seller.id into v_seller_id from public.penjual as seller limit 1;
  if not exists (
    select 1 from public.po_period as period
    where period.id = p_po_id
      and period.penjual_id = v_seller_id
      and period.status = 'aktif'
      and period.tgl_tutup >= current_date
  ) then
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
  v_seller_count integer;
  v_seller_id uuid;
  v_period_id uuid;
  v_item jsonb;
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
  ) then
    raise exception 'INVALID_ORDER_ITEMS' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as entry(item)
    where (entry.item->>'quantity')::integer < 1
      or (entry.item->>'quantity')::integer > 40
  ) then
    raise exception 'INVALID_ORDER_QUANTITY' using errcode = '22023';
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

create or replace function public.workflow_save_supplier(
  p_name text,
  p_contact text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_supplier_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  if p_name is null or length(btrim(p_name)) < 2 or length(p_name) > 100
     or coalesce(length(p_contact), 0) > 100 then
    raise exception 'INVALID_SUPPLIER' using errcode = '22023';
  end if;
  select id into v_supplier_id
  from public.pemasok
  where penjual_id = v_owner_id and lower(btrim(nama)) = lower(btrim(p_name))
  limit 1;
  if v_supplier_id is null then
    insert into public.pemasok (penjual_id, nama, kontak)
    values (v_owner_id, btrim(p_name), nullif(btrim(p_contact), ''))
    returning id into v_supplier_id;
  else
    update public.pemasok
    set nama = btrim(p_name), kontak = nullif(btrim(p_contact), '')
    where id = v_supplier_id and penjual_id = v_owner_id;
  end if;
  return v_supplier_id;
end;
$$;

create or replace function public.workflow_assign_ingredient_supplier(
  p_ingredient_id uuid,
  p_supplier_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  if p_supplier_id is not null and not exists (
    select 1 from public.pemasok
    where id = p_supplier_id and penjual_id = v_owner_id
  ) then
    raise exception 'SUPPLIER_NOT_FOUND' using errcode = 'P0002';
  end if;
  update public.bahan
  set pemasok_id = p_supplier_id
  where id = p_ingredient_id and penjual_id = v_owner_id;
  if not found then
    raise exception 'INGREDIENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  return p_ingredient_id;
end;
$$;

create or replace function public.workflow_list_purchases()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', purchase.id,
    'supplier_id', purchase.supplier_id,
    'supplier_name', supplier.nama,
    'supplier_contact', supplier.kontak,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'ingredient_id', entry.value->>'ingredient_id',
        'ingredient_name', ingredient.nama,
        'quantity', entry.value->'quantity',
        'unit', ingredient.satuan
      ) order by ingredient.nama)
      from jsonb_array_elements(purchase.items) as entry(value)
      left join public.bahan as ingredient
        on ingredient.id::text = entry.value->>'ingredient_id'
       and ingredient.penjual_id = purchase.seller_id
    ), '[]'::jsonb),
    'whatsapp_message', purchase.whatsapp_message,
    'status', purchase.status,
    'created_at', purchase.created_at,
    'received_at', purchase.received_at
  )
  from public.workflow_purchases as purchase
  join public.pemasok as supplier on supplier.id = purchase.supplier_id
  where purchase.seller_id = public.workflow_owner_id()
  order by purchase.created_at desc
  limit 100;
$$;

create or replace function public.workflow_list_activity()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', run.id,
    'instruction', run.instruction,
    'summary', run.summary,
    'status', run.status,
    'steps', run.steps,
    'created_at', run.created_at,
    'actions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', action_row.name,
        'tier', action_row.tier,
        'status', action_row.status,
        'output', action_row.output,
        'error', action_row.error,
        'step', action_row.step,
        'created_at', action_row.created_at
      ) order by action_row.step)
      from public.workflow_actions as action_row
      where action_row.run_id = run.id and action_row.seller_id = run.seller_id
    ), '[]'::jsonb),
    'approvals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'action', approval.action,
        'status', approval.status,
        'decision_note', approval.decision_note,
        'decided_at', approval.decided_at
      ) order by approval.created_at)
      from public.workflow_approvals as approval
      where approval.run_id = run.id and approval.seller_id = run.seller_id
    ), '[]'::jsonb)
  )
  from public.workflow_runs as run
  where run.seller_id = public.workflow_owner_id()
  order by run.created_at desc
  limit 50;
$$;

create or replace function public.workflow_edit_approval(
  p_approval_id uuid,
  p_arguments jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_approval public.workflow_approvals%rowtype;
  v_impact jsonb;
  v_ids jsonb;
  v_item jsonb;
  v_supplier_id uuid;
  v_purchase_id uuid;
  v_supplier_name text;
  v_supplier_contact text;
  v_ingredient_name text;
  v_unit text;
  v_quantity numeric;
  v_items jsonb := '[]'::jsonb;
  v_item_names jsonb := '[]'::jsonb;
  v_message text;
  v_po public.po_period%rowtype;
begin
  v_owner_id := public.workflow_owner_id();
  if p_arguments is null or jsonb_typeof(p_arguments) is distinct from 'object' then
    raise exception 'INVALID_APPROVAL_ARGUMENTS' using errcode = '22023';
  end if;

  select * into v_approval
  from public.workflow_approvals
  where id = p_approval_id and seller_id = v_owner_id
  for update;
  if not found then
    raise exception 'APPROVAL_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_approval.status <> 'menunggu_persetujuan' then
    raise exception 'APPROVAL_ALREADY_DECIDED' using errcode = 'P0001';
  end if;

  if v_approval.action = 'confirm_orders' then
    v_ids := p_arguments->'order_ids';
    if jsonb_typeof(v_ids) is distinct from 'array' then
      raise exception 'INVALID_APPROVAL_ORDERS' using errcode = '22023';
    end if;
    if jsonb_array_length(v_ids) = 0 or jsonb_array_length(v_ids) > 100 then
      raise exception 'INVALID_APPROVAL_ORDERS' using errcode = '22023';
    end if;
    if exists (
      select 1
      from jsonb_array_elements_text(v_ids) as requested(id)
      left join public.public_orders as order_row
        on order_row.id = requested.id
       and order_row.seller_id = v_owner_id
       and order_row.status = 'draft'
      where order_row.id is null
    ) or (select count(distinct value) from jsonb_array_elements_text(v_ids)) <> jsonb_array_length(v_ids) then
      raise exception 'ORDER_STATE_CHANGED' using errcode = 'P0001';
    end if;
    select jsonb_build_object(
      'order_count', count(*),
      'customer_names', jsonb_agg(order_row.customer_name order by order_row.created_at),
      'note', 'Status berubah setelah disetujui; pesan WhatsApp tidak dikirim otomatis.'
    ) into v_impact
    from public.public_orders as order_row
    where order_row.seller_id = v_owner_id
      and order_row.status = 'draft'
      and order_row.id in (select jsonb_array_elements_text(v_ids));
  elsif v_approval.action = 'close_po' then
    select * into v_po
    from public.po_period
    where id = (p_arguments->>'po_id')::uuid
      and penjual_id = v_owner_id
      and status = 'aktif'
    for update;
    if not found then
      raise exception 'PO_STATE_CHANGED' using errcode = 'P0001';
    end if;
    v_impact := jsonb_build_object(
      'po_id', v_po.id, 'name', v_po.nama, 'starts_at', v_po.tgl_mulai,
      'closes_at', v_po.tgl_tutup, 'current_status', v_po.status
    );
  elsif v_approval.action = 'purchase_order' then
    v_supplier_id := (p_arguments->>'supplier_id')::uuid;
    select nama, kontak into v_supplier_name, v_supplier_contact
    from public.pemasok
    where id = v_supplier_id and penjual_id = v_owner_id;
    if v_supplier_name is null or jsonb_typeof(p_arguments->'items') is distinct from 'array' then
      raise exception 'INVALID_PURCHASE_ORDER' using errcode = '22023';
    end if;
    if jsonb_array_length(p_arguments->'items') = 0
      or jsonb_array_length(p_arguments->'items') > 50 then
      raise exception 'INVALID_PURCHASE_ORDER' using errcode = '22023';
    end if;
    for v_item in select value from jsonb_array_elements(p_arguments->'items')
    loop
      if coalesce(v_item->>'quantity', '') !~ '^[0-9]+([.][0-9]+)?$' then
        raise exception 'INVALID_PURCHASE_ORDER_ITEM' using errcode = '22023';
      end if;
      v_quantity := (v_item->>'quantity')::numeric;
      select nama, satuan into v_ingredient_name, v_unit
      from public.bahan
      where id = (v_item->>'ingredient_id')::uuid and penjual_id = v_owner_id;
      if v_ingredient_name is null or v_quantity <= 0 or v_quantity > 1000000000 then
        raise exception 'INVALID_PURCHASE_ORDER_ITEM' using errcode = '22023';
      end if;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'ingredient_id', v_item->>'ingredient_id', 'quantity', v_quantity
      ));
      v_item_names := v_item_names || jsonb_build_array(jsonb_build_object(
        'ingredient_id', v_item->>'ingredient_id', 'ingredient_name', v_ingredient_name,
        'quantity', v_quantity, 'unit', v_unit
      ));
    end loop;
    v_message := 'Halo ' || v_supplier_name || ', kami ingin memesan:' || E'\n' ||
      (select string_agg(
        '- ' || (row.value->>'ingredient_name') || ': ' ||
        (row.value->>'quantity') || ' ' || coalesce(row.value->>'unit', ''),
        E'\n' order by row.value->>'ingredient_name'
      ) from jsonb_array_elements(v_item_names) as row(value)) ||
      E'\nMohon konfirmasi ketersediaan dan harga.';
    p_arguments := jsonb_build_object(
      'supplier_id', v_supplier_id, 'items', v_items, 'whatsapp_message', v_message
    );
    v_impact := jsonb_build_object(
      'supplier', v_supplier_name, 'contact', v_supplier_contact,
      'items', v_item_names, 'whatsapp_message', v_message
    );
  elsif v_approval.action = 'receive_goods' then
    if jsonb_typeof(p_arguments->'items') is distinct from 'array' then
      raise exception 'INVALID_RECEIPT' using errcode = '22023';
    end if;
    if jsonb_array_length(p_arguments->'items') = 0
      or jsonb_array_length(p_arguments->'items') > 50 then
      raise exception 'INVALID_RECEIPT' using errcode = '22023';
    end if;
    for v_item in select value from jsonb_array_elements(p_arguments->'items')
    loop
      if coalesce(v_item->>'quantity', '') !~ '^[0-9]+([.][0-9]+)?$'
        or coalesce(v_item->>'received_date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception 'INVALID_RECEIPT_ITEM' using errcode = '22023';
      end if;
      v_quantity := (v_item->>'quantity')::numeric;
      select nama, satuan into v_ingredient_name, v_unit
      from public.bahan
      where id = (v_item->>'ingredient_id')::uuid and penjual_id = v_owner_id;
      if v_ingredient_name is null or v_quantity <= 0 or v_quantity > 1000000000
        or (v_item->>'received_date')::date > current_date
        or (nullif(v_item->>'expiry_date', '') is not null
          and (v_item->>'expiry_date')::date < (v_item->>'received_date')::date)
        or length(coalesce(v_item->>'supplier_name', '')) > 100
        or length(coalesce(v_item->>'note', '')) > 250 then
        raise exception 'INVALID_RECEIPT_ITEM' using errcode = '22023';
      end if;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'ingredient_id', v_item->>'ingredient_id', 'quantity', v_quantity,
        'supplier_name', coalesce(v_item->>'supplier_name', ''),
        'received_date', v_item->>'received_date',
        'expiry_date', nullif(v_item->>'expiry_date', ''),
        'note', coalesce(v_item->>'note', '')
      ));
      v_item_names := v_item_names || jsonb_build_array(jsonb_build_object(
        'ingredient_name', v_ingredient_name, 'quantity', v_quantity, 'unit', v_unit,
        'supplier_name', coalesce(v_item->>'supplier_name', ''),
        'received_date', v_item->>'received_date',
        'expiry_date', nullif(v_item->>'expiry_date', '')
      ));
    end loop;
    if nullif(p_arguments->>'purchase_id', '') is not null then
      if coalesce(p_arguments->>'purchase_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'INVALID_PURCHASE_REFERENCE' using errcode = '22023';
      end if;
      select purchase.id into v_purchase_id
      from public.workflow_purchases as purchase
      where purchase.id = (p_arguments->>'purchase_id')::uuid
        and purchase.seller_id = v_owner_id
        and purchase.status = 'dipesan'
      for update;
      if v_purchase_id is null then
        raise exception 'PURCHASE_STATE_CHANGED' using errcode = 'P0001';
      end if;
    end if;
    p_arguments := jsonb_build_object(
      'items', v_items, 'purchase_id', nullif(p_arguments->>'purchase_id', '')
    );
    v_impact := jsonb_build_object(
      'purchase_id', v_purchase_id,
      'item_count', jsonb_array_length(v_items),
      'items', v_item_names
    );
  else
    raise exception 'UNSUPPORTED_APPROVAL_EDIT' using errcode = '22023';
  end if;

  update public.workflow_approvals
  set arguments = p_arguments, impact = v_impact
  where id = p_approval_id and seller_id = v_owner_id
    and status = 'menunggu_persetujuan';
  return jsonb_build_object('id', p_approval_id, 'arguments', p_arguments, 'impact', v_impact);
end;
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
declare
  v_owner_id uuid;
begin
  v_owner_id := public.inventory_owner_id(false);
  if v_owner_id is null then
    return;
  end if;
  return query
  select order_row.id, order_row.customer_name, order_row.whatsapp,
         order_row.pickup_date, order_row.items, order_row.status, order_row.created_at
  from public.public_orders as order_row
  where order_row.seller_id = v_owner_id
  order by order_row.created_at desc;
end;
$$;

create or replace function public.update_public_order_status(p_id text, p_status text)
returns table (id text, status text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  v_owner_id := public.inventory_owner_id(false);
  if v_owner_id is null then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_status not in ('draft', 'terkonfirmasi') then
    raise exception 'INVALID_STATUS' using errcode = '22023';
  end if;
  if p_status = 'terkonfirmasi' then
    raise exception 'APPROVAL_REQUIRED' using errcode = '42501';
  end if;
  return query
  update public.public_orders as order_row
  set status = p_status
  where order_row.id = p_id and order_row.seller_id = v_owner_id
  returning order_row.id, order_row.status;
  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.workflow_decide_approval(
  p_approval_id uuid,
  p_decision text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_approval public.workflow_approvals%rowtype;
  v_order_id text;
  v_order_ids jsonb;
  v_item jsonb;
  v_purchase_id uuid;
  v_supplier_id uuid;
  v_quantity numeric;
begin
  v_owner_id := public.workflow_owner_id();
  if p_decision is null or p_decision not in ('approve', 'reject')
     or length(coalesce(p_note, '')) > 500 then
    raise exception 'INVALID_APPROVAL_DECISION' using errcode = '22023';
  end if;

  select * into v_approval
  from public.workflow_approvals
  where id = p_approval_id and seller_id = v_owner_id
  for update;
  if not found then
    raise exception 'APPROVAL_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_approval.status <> 'menunggu_persetujuan' then
    raise exception 'APPROVAL_ALREADY_DECIDED' using errcode = 'P0001';
  end if;

  if p_decision = 'reject' then
    update public.workflow_approvals
    set status = 'ditolak', decision_note = nullif(btrim(p_note), ''), decided_at = now()
    where id = p_approval_id;
    update public.workflow_actions
    set status = 'gagal', output = jsonb_build_object('status', 'ditolak')
    where id = v_approval.action_id and seller_id = v_owner_id;
    update public.workflow_runs
    set status = case when exists (
      select 1 from public.workflow_approvals
      where run_id = v_approval.run_id
        and status = 'menunggu_persetujuan'
        and id <> p_approval_id
    ) then 'menunggu_persetujuan' else 'selesai' end,
    updated_at = now()
    where id = v_approval.run_id and seller_id = v_owner_id;
    return jsonb_build_object('id', p_approval_id, 'status', 'ditolak');
  end if;

  if v_approval.action = 'confirm_orders' then
    v_order_ids := v_approval.arguments->'order_ids';
    if jsonb_typeof(v_order_ids) is distinct from 'array' then
      raise exception 'INVALID_APPROVAL_ARGUMENTS' using errcode = '22023';
    end if;
    if jsonb_array_length(v_order_ids) = 0 or jsonb_array_length(v_order_ids) > 100 then
      raise exception 'INVALID_APPROVAL_ARGUMENTS' using errcode = '22023';
    end if;
    if exists (
      select 1
      from jsonb_array_elements_text(v_order_ids) as requested(id)
      left join public.public_orders as order_row
        on order_row.id = requested.id
       and order_row.seller_id = v_owner_id
       and order_row.status = 'draft'
      where order_row.id is null
    ) then
      raise exception 'ORDER_STATE_CHANGED' using errcode = 'P0001';
    end if;
    update public.public_orders as order_row
    set status = 'terkonfirmasi'
    where order_row.seller_id = v_owner_id
      and order_row.status = 'draft'
      and order_row.id in (
        select jsonb_array_elements_text(v_order_ids)
      );
  elsif v_approval.action = 'close_po' then
    update public.po_period as period
    set status = 'ditutup'
    where period.id = (v_approval.arguments->>'po_id')::uuid
      and period.penjual_id = v_owner_id
      and period.status = 'aktif';
    if not found then
      raise exception 'PO_STATE_CHANGED' using errcode = 'P0001';
    end if;
  elsif v_approval.action = 'purchase_order' then
    v_supplier_id := (v_approval.arguments->>'supplier_id')::uuid;
    if not exists (
      select 1 from public.pemasok
      where id = v_supplier_id and penjual_id = v_owner_id
    ) or jsonb_typeof(v_approval.arguments->'items') is distinct from 'array' then
      raise exception 'INVALID_PURCHASE_ORDER' using errcode = '22023';
    end if;
    if jsonb_array_length(v_approval.arguments->'items') = 0
      or jsonb_array_length(v_approval.arguments->'items') > 50 then
      raise exception 'INVALID_PURCHASE_ORDER' using errcode = '22023';
    end if;
    for v_item in select value from jsonb_array_elements(v_approval.arguments->'items')
    loop
      if coalesce(v_item->>'quantity', '') !~ '^[0-9]+([.][0-9]+)?$'
        or coalesce(v_item->>'ingredient_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'INVALID_PURCHASE_ORDER_ITEM' using errcode = '22023';
      end if;
      v_quantity := (v_item->>'quantity')::numeric;
      if v_quantity <= 0 or v_quantity > 1000000000
        or not exists (
          select 1 from public.bahan
          where id = (v_item->>'ingredient_id')::uuid and penjual_id = v_owner_id
        ) then
        raise exception 'INVALID_PURCHASE_ORDER_ITEM' using errcode = '22023';
      end if;
    end loop;
    insert into public.workflow_purchases (
      seller_id, approval_id, supplier_id, items, whatsapp_message
    ) values (
      v_owner_id, p_approval_id, v_supplier_id,
      v_approval.arguments->'items',
      coalesce(v_approval.arguments->>'whatsapp_message', '')
    )
    returning id into v_purchase_id;
  elsif v_approval.action = 'receive_goods' then
    if jsonb_typeof(v_approval.arguments->'items') is distinct from 'array' then
      raise exception 'INVALID_RECEIPT' using errcode = '22023';
    end if;
    if jsonb_array_length(v_approval.arguments->'items') = 0
      or jsonb_array_length(v_approval.arguments->'items') > 50 then
      raise exception 'INVALID_RECEIPT' using errcode = '22023';
    end if;
    if nullif(v_approval.arguments->>'purchase_id', '') is not null then
      select purchase.id into v_purchase_id
      from public.workflow_purchases as purchase
      where purchase.id = (v_approval.arguments->>'purchase_id')::uuid
        and purchase.seller_id = v_owner_id
        and purchase.status = 'dipesan'
      for update;
      if v_purchase_id is null then
        raise exception 'PURCHASE_STATE_CHANGED' using errcode = 'P0001';
      end if;
    end if;
    for v_item in select value from jsonb_array_elements(v_approval.arguments->'items')
    loop
      perform public.receive_inventory_batch(
        (v_item->>'ingredient_id')::uuid,
        (v_item->>'quantity')::numeric,
        coalesce(v_item->>'supplier_name', ''),
        (v_item->>'received_date')::date,
        nullif(v_item->>'expiry_date', '')::date,
        coalesce(v_item->>'note', 'Penerimaan barang dari catatan nota')
      );
    end loop;
    if v_purchase_id is not null then
      update public.workflow_purchases
      set status = 'diterima', received_at = now()
      where id = v_purchase_id
        and seller_id = v_owner_id and status = 'dipesan';
      if not found then
        raise exception 'PURCHASE_STATE_CHANGED' using errcode = 'P0001';
      end if;
    end if;
  end if;

  update public.workflow_approvals
  set status = 'disetujui', decision_note = nullif(btrim(p_note), ''), decided_at = now()
  where id = p_approval_id;
  update public.workflow_actions
  set status = 'berhasil',
      output = jsonb_build_object('status', 'disetujui', 'purchase_id', v_purchase_id)
  where id = v_approval.action_id and seller_id = v_owner_id;
  update public.workflow_runs
  set status = case when exists (
    select 1 from public.workflow_approvals
    where run_id = v_approval.run_id
      and status = 'menunggu_persetujuan'
      and id <> p_approval_id
  ) then 'menunggu_persetujuan' else 'selesai' end,
  updated_at = now()
  where id = v_approval.run_id and seller_id = v_owner_id;
  return jsonb_build_object('id', p_approval_id, 'status', 'disetujui', 'purchase_id', v_purchase_id);
end;
$$;

revoke all on function public.workflow_owner_id() from public, anon, authenticated;
revoke all on function public.workflow_create_run(text) from public, anon, authenticated;
revoke all on function public.workflow_log_action(uuid, text, jsonb, jsonb, integer, text, text) from public, anon, authenticated;
revoke all on function public.workflow_queue_approval(uuid, uuid, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.workflow_finish_run(uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.workflow_get_run_steps(uuid) from public, anon, authenticated;
revoke all on function public.workflow_save_chat_draft(uuid, text, text, date, jsonb, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.workflow_list_chat_drafts() from public, anon, authenticated;
revoke all on function public.workflow_update_chat_draft(uuid, text, text, date, jsonb, text, jsonb) from public, anon, authenticated;
revoke all on function public.workflow_convert_chat_draft(uuid, text, text) from public, anon, authenticated;
revoke all on function public.workflow_get_procurement_context() from public, anon, authenticated;
revoke all on function public.workflow_list_menu_products() from public, anon, authenticated;
revoke all on function public.workflow_save_menu_product(uuid, text, text, text, integer, integer, text, text, boolean) from public, anon, authenticated;
revoke all on function public.workflow_save_recipe(text, uuid, numeric) from public, anon, authenticated;
revoke all on function public.workflow_remove_recipe(uuid) from public, anon, authenticated;
revoke all on function public.workflow_save_menu_component(text, text, numeric) from public, anon, authenticated;
revoke all on function public.workflow_remove_menu_component(uuid) from public, anon, authenticated;
revoke all on function public.workflow_list_approvals() from public, anon, authenticated;
revoke all on function public.workflow_list_active_pos() from public, anon, authenticated;
revoke all on function public.workflow_list_pos() from public, anon, authenticated;
revoke all on function public.workflow_save_po_period(text, date, date, integer) from public, anon, authenticated;
revoke all on function public.workflow_get_seller_settings() from public, anon, authenticated;
revoke all on function public.workflow_save_seller_settings(text, text, integer) from public, anon, authenticated;
revoke all on function public.list_public_menu_products(uuid) from public, anon, authenticated;
revoke all on function public.workflow_save_supplier(text, text) from public, anon, authenticated;
revoke all on function public.workflow_assign_ingredient_supplier(uuid, uuid) from public, anon, authenticated;
revoke all on function public.workflow_list_purchases() from public, anon, authenticated;
revoke all on function public.workflow_list_activity() from public, anon, authenticated;
revoke all on function public.workflow_edit_approval(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.workflow_decide_approval(uuid, text, text) from public, anon, authenticated;
revoke all on function public.workflow_assign_public_order_owner() from public, anon, authenticated;
revoke all on function public.list_public_orders() from public, anon, authenticated;
revoke all on function public.update_public_order_status(text, text) from public, anon, authenticated;

grant execute on function public.workflow_create_run(text) to authenticated;
grant execute on function public.workflow_log_action(uuid, text, jsonb, jsonb, integer, text, text) to authenticated;
grant execute on function public.workflow_queue_approval(uuid, uuid, text, jsonb, jsonb) to authenticated;
grant execute on function public.workflow_finish_run(uuid, text, text, jsonb) to authenticated;
grant execute on function public.workflow_get_run_steps(uuid) to authenticated;
grant execute on function public.workflow_save_chat_draft(uuid, text, text, date, jsonb, text, text, jsonb) to authenticated;
grant execute on function public.workflow_list_chat_drafts() to authenticated;
grant execute on function public.workflow_update_chat_draft(uuid, text, text, date, jsonb, text, jsonb) to authenticated;
grant execute on function public.workflow_convert_chat_draft(uuid, text, text) to authenticated;
grant execute on function public.workflow_get_procurement_context() to authenticated;
grant execute on function public.workflow_list_menu_products() to authenticated;
grant execute on function public.workflow_save_menu_product(uuid, text, text, text, integer, integer, text, text, boolean) to authenticated;
grant execute on function public.workflow_save_recipe(text, uuid, numeric) to authenticated;
grant execute on function public.workflow_remove_recipe(uuid) to authenticated;
grant execute on function public.workflow_save_menu_component(text, text, numeric) to authenticated;
grant execute on function public.workflow_remove_menu_component(uuid) to authenticated;
grant execute on function public.workflow_list_approvals() to authenticated;
grant execute on function public.workflow_list_active_pos() to authenticated;
grant execute on function public.workflow_list_pos() to authenticated;
grant execute on function public.workflow_save_po_period(text, date, date, integer) to authenticated;
grant execute on function public.workflow_get_seller_settings() to authenticated;
grant execute on function public.workflow_save_seller_settings(text, text, integer) to authenticated;
grant execute on function public.list_public_menu_products(uuid) to anon, authenticated;
grant execute on function public.workflow_save_supplier(text, text) to authenticated;
grant execute on function public.workflow_assign_ingredient_supplier(uuid, uuid) to authenticated;
grant execute on function public.workflow_list_purchases() to authenticated;
grant execute on function public.workflow_list_activity() to authenticated;
grant execute on function public.workflow_edit_approval(uuid, jsonb) to authenticated;
grant execute on function public.workflow_decide_approval(uuid, text, text) to authenticated;
grant execute on function public.list_public_orders() to authenticated;
grant execute on function public.update_public_order_status(text, text) to authenticated;
