-- Run after schema.sql. Inventory ownership is linked to the signed-in seller.
alter table public.penjual
  add column if not exists auth_user_id uuid references auth.users(id) on delete cascade;

create unique index if not exists penjual_auth_user_id_unique
  on public.penjual(auth_user_id);

alter table public.bahan
  add column if not exists minimum_stok numeric not null default 0
    check (minimum_stok >= 0);

alter table public.stok_batch
  add column if not exists pemasok_id uuid references public.pemasok(id) on delete set null;

create table if not exists public.stok_mutasi (
  id uuid primary key default gen_random_uuid(),
  penjual_id uuid not null references public.penjual(id) on delete cascade,
  bahan_id uuid not null references public.bahan(id) on delete restrict,
  stok_batch_id uuid references public.stok_batch(id) on delete set null,
  jenis text not null check (jenis in ('masuk', 'keluar')),
  jumlah numeric not null check (jumlah > 0),
  alasan text not null,
  catatan text,
  dibuat_pada timestamptz not null default now()
);

alter table public.bahan enable row level security;
alter table public.stok_batch enable row level security;
alter table public.pemasok enable row level security;
alter table public.stok_mutasi enable row level security;

revoke all on table public.bahan, public.stok_batch, public.pemasok, public.stok_mutasi
  from public, anon, authenticated;

create or replace function public.inventory_owner_id(p_create boolean default false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  select seller.id into v_owner_id
  from public.penjual as seller
  where seller.auth_user_id = auth.uid();

  if v_owner_id is null and p_create then
    insert into public.penjual (nama_usaha, auth_user_id)
    values ('Usaha Saya', auth.uid())
    on conflict (auth_user_id) do update
      set auth_user_id = excluded.auth_user_id
    returning id into v_owner_id;
  end if;

  return v_owner_id;
end;
$$;

create or replace function public.get_inventory()
returns table (
  id uuid,
  nama text,
  satuan text,
  minimum_stok numeric,
  jumlah_stok numeric,
  jumlah_tersedia numeric,
  diperbarui_pada timestamptz,
  batches jsonb,
  mutations jsonb
)
language plpgsql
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
  select ingredient.id,
         ingredient.nama,
         ingredient.satuan,
         ingredient.minimum_stok,
         stock.jumlah_stok,
         stock.jumlah_tersedia,
         activity.diperbarui_pada,
         stock.batches,
         activity.mutations
  from public.bahan as ingredient
  cross join lateral (
    select coalesce(sum(batch.jumlah_sisa), 0)::numeric as jumlah_stok,
           coalesce(sum(
             case
               when batch.tanggal_kedaluwarsa is null
                 or batch.tanggal_kedaluwarsa >= current_date
               then batch.jumlah_sisa
               else 0
             end
           ), 0)::numeric as jumlah_tersedia,
           coalesce(
             jsonb_agg(
               jsonb_build_object(
                 'id', batch.id,
                 'quantity', batch.jumlah_sisa,
                 'received_date', batch.tanggal_masuk,
                 'expiry_date', batch.tanggal_kedaluwarsa,
                 'supplier_name', supplier.nama
               )
               order by batch.tanggal_kedaluwarsa nulls last,
                        batch.tanggal_masuk,
                        batch.id
             ) filter (where batch.id is not null),
             '[]'::jsonb
           ) as batches
    from public.stok_batch as batch
    left join public.pemasok as supplier on supplier.id = batch.pemasok_id
    where batch.bahan_id = ingredient.id
  ) as stock
  cross join lateral (
    select max(movement.dibuat_pada) as diperbarui_pada,
           coalesce(
             (
               select jsonb_agg(
                 jsonb_build_object(
                   'id', recent.id,
                   'type', recent.jenis,
                   'quantity', recent.jumlah,
                   'reason', recent.alasan,
                   'note', recent.catatan,
                   'created_at', recent.dibuat_pada
                 )
                 order by recent.dibuat_pada desc
               )
               from (
                 select movement.id, movement.jenis, movement.jumlah,
                        movement.alasan, movement.catatan, movement.dibuat_pada
                 from public.stok_mutasi as movement
                 where movement.bahan_id = ingredient.id
                 order by movement.dibuat_pada desc
                 limit 5
               ) as recent
             ),
             '[]'::jsonb
           ) as mutations
    from public.stok_mutasi as movement
    where movement.bahan_id = ingredient.id
  ) as activity
  where ingredient.penjual_id = v_owner_id
  order by ingredient.nama;
end;
$$;

create or replace function public.create_inventory_ingredient(
  p_nama text,
  p_satuan text,
  p_minimum_stok numeric
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_ingredient_id uuid;
begin
  v_owner_id := public.inventory_owner_id(true);
  if p_nama is null or length(btrim(p_nama)) < 2 or length(p_nama) > 100
     or p_satuan is null or length(btrim(p_satuan)) < 1 or length(p_satuan) > 20
     or p_minimum_stok is null or p_minimum_stok < 0 or p_minimum_stok > 1000000000
     or p_minimum_stok::text = 'NaN' then
    raise exception 'INVALID_INGREDIENT' using errcode = '22023';
  end if;

  insert into public.bahan (penjual_id, nama, satuan, minimum_stok)
  values (v_owner_id, btrim(p_nama), btrim(p_satuan), p_minimum_stok)
  returning id into v_ingredient_id;

  return v_ingredient_id;
end;
$$;

create or replace function public.update_inventory_ingredient(
  p_id uuid,
  p_nama text,
  p_satuan text,
  p_minimum_stok numeric
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_updated_id uuid;
begin
  v_owner_id := public.inventory_owner_id(false);
  if v_owner_id is null then
    raise exception 'INGREDIENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_nama is null or length(btrim(p_nama)) < 2 or length(p_nama) > 100
     or p_satuan is null or length(btrim(p_satuan)) < 1 or length(p_satuan) > 20
     or p_minimum_stok is null or p_minimum_stok < 0 or p_minimum_stok > 1000000000
     or p_minimum_stok::text = 'NaN' then
    raise exception 'INVALID_INGREDIENT' using errcode = '22023';
  end if;

  update public.bahan as ingredient
  set nama = btrim(p_nama),
      satuan = btrim(p_satuan),
      minimum_stok = p_minimum_stok
  where ingredient.id = p_id
    and ingredient.penjual_id = v_owner_id
  returning ingredient.id into v_updated_id;

  if v_updated_id is null then
    raise exception 'INGREDIENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  return v_updated_id;
end;
$$;

create or replace function public.receive_inventory_batch(
  p_bahan_id uuid,
  p_jumlah numeric,
  p_nama_pemasok text,
  p_tanggal_masuk date,
  p_tanggal_kedaluwarsa date,
  p_catatan text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_supplier_id uuid;
  v_batch_id uuid;
begin
  v_owner_id := public.inventory_owner_id(true);
  if p_jumlah is null or p_jumlah <= 0 or p_jumlah > 1000000000
     or p_jumlah::text = 'NaN'
     or p_tanggal_masuk is null
     or p_tanggal_masuk > current_date
     or (p_tanggal_kedaluwarsa is not null
         and p_tanggal_kedaluwarsa < p_tanggal_masuk)
     or length(coalesce(p_nama_pemasok, '')) > 100
     or length(coalesce(p_catatan, '')) > 250 then
    raise exception 'INVALID_BATCH' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.bahan as ingredient
    where ingredient.id = p_bahan_id
      and ingredient.penjual_id = v_owner_id
  ) then
    raise exception 'INGREDIENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if nullif(btrim(p_nama_pemasok), '') is not null then
    select supplier.id into v_supplier_id
    from public.pemasok as supplier
    where supplier.penjual_id = v_owner_id
      and lower(btrim(supplier.nama)) = lower(btrim(p_nama_pemasok))
    limit 1;

    if v_supplier_id is null then
      insert into public.pemasok (penjual_id, nama)
      values (v_owner_id, btrim(p_nama_pemasok))
      returning id into v_supplier_id;
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtext(p_bahan_id::text));

  insert into public.stok_batch (
    bahan_id, jumlah_sisa, tanggal_masuk, tanggal_kedaluwarsa, pemasok_id
  ) values (
    p_bahan_id, p_jumlah, p_tanggal_masuk, p_tanggal_kedaluwarsa, v_supplier_id
  )
  returning id into v_batch_id;

  insert into public.stok_mutasi (
    penjual_id, bahan_id, stok_batch_id, jenis, jumlah, alasan, catatan
  ) values (
    v_owner_id, p_bahan_id, v_batch_id, 'masuk', p_jumlah, 'Penerimaan stok',
    nullif(btrim(p_catatan), '')
  );

  return v_batch_id;
end;
$$;

create or replace function public.consume_inventory_stock(
  p_bahan_id uuid,
  p_jumlah numeric,
  p_alasan text,
  p_catatan text
)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_available numeric;
  v_remaining numeric;
  v_take numeric;
  v_batch record;
begin
  v_owner_id := public.inventory_owner_id(false);
  if v_owner_id is null or not exists (
    select 1 from public.bahan as ingredient
    where ingredient.id = p_bahan_id
      and ingredient.penjual_id = v_owner_id
  ) then
    raise exception 'INGREDIENT_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_jumlah is null or p_jumlah <= 0 or p_jumlah > 1000000000
     or p_jumlah::text = 'NaN'
     or p_alasan is null
     or p_alasan not in ('produksi', 'rusak', 'penyesuaian')
     or length(coalesce(p_catatan, '')) > 250 then
    raise exception 'INVALID_STOCK_OUT' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_bahan_id::text));

  select coalesce(sum(batch.jumlah_sisa), 0)
  into v_available
  from public.stok_batch as batch
  where batch.bahan_id = p_bahan_id
    and (p_alasan <> 'produksi'
         or batch.tanggal_kedaluwarsa is null
         or batch.tanggal_kedaluwarsa >= current_date);

  if v_available < p_jumlah then
    raise exception 'INSUFFICIENT_STOCK' using errcode = 'P0001';
  end if;

  v_remaining := p_jumlah;
  for v_batch in
    select batch.id, batch.jumlah_sisa
    from public.stok_batch as batch
    where batch.bahan_id = p_bahan_id
      and batch.jumlah_sisa > 0
      and (p_alasan <> 'produksi'
           or batch.tanggal_kedaluwarsa is null
           or batch.tanggal_kedaluwarsa >= current_date)
    order by batch.tanggal_kedaluwarsa nulls last,
             batch.tanggal_masuk,
             batch.id
    for update
  loop
    v_take := least(v_batch.jumlah_sisa, v_remaining);

    update public.stok_batch as batch
    set jumlah_sisa = batch.jumlah_sisa - v_take
    where batch.id = v_batch.id;

    insert into public.stok_mutasi (
      penjual_id, bahan_id, stok_batch_id, jenis, jumlah, alasan, catatan
    ) values (
      v_owner_id, p_bahan_id, v_batch.id, 'keluar', v_take, p_alasan,
      nullif(btrim(p_catatan), '')
    );

    v_remaining := v_remaining - v_take;
    exit when v_remaining <= 0;
  end loop;

  if v_remaining > 0 then
    raise exception 'INSUFFICIENT_STOCK' using errcode = 'P0001';
  end if;

  return v_available - p_jumlah;
end;
$$;

revoke all on function public.inventory_owner_id(boolean) from public, anon, authenticated;
revoke all on function public.get_inventory() from public, anon, authenticated;
revoke all on function public.create_inventory_ingredient(text, text, numeric) from public, anon, authenticated;
revoke all on function public.update_inventory_ingredient(uuid, text, text, numeric) from public, anon, authenticated;
revoke all on function public.receive_inventory_batch(uuid, numeric, text, date, date, text) from public, anon, authenticated;
revoke all on function public.consume_inventory_stock(uuid, numeric, text, text) from public, anon, authenticated;

grant execute on function public.get_inventory() to authenticated;
grant execute on function public.inventory_owner_id(boolean) to authenticated;
grant execute on function public.create_inventory_ingredient(text, text, numeric) to authenticated;
grant execute on function public.update_inventory_ingredient(uuid, text, text, numeric) to authenticated;
grant execute on function public.receive_inventory_batch(uuid, numeric, text, date, date, text) to authenticated;
grant execute on function public.consume_inventory_stock(uuid, numeric, text, text) to authenticated;
