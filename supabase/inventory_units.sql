-- Additive migration for unit conversion metadata.
-- Existing inventory quantities remain in the base unit.
alter table public.bahan
  add column if not exists satuan_dasar text,
  add column if not exists satuan_tampilan text,
  add column if not exists faktor_kemas numeric not null default 1;

update public.bahan
set satuan_dasar = case
      when lower(satuan) in ('kg','kilogram','g','gram') then 'g'
      when lower(satuan) in ('l','liter','lt','ml','mililiter') then 'ml'
      else 'pcs'
    end,
    satuan_tampilan = case
      when lower(satuan) in ('kg','kilogram') then 'kg'
      when lower(satuan) in ('l','liter','lt') then 'l'
      else lower(satuan)
    end
where satuan_dasar is null or satuan_tampilan is null;

alter table public.bahan
  alter column satuan_dasar set default 'pcs',
  alter column satuan_tampilan set default 'pcs';

alter table public.bahan
  drop constraint if exists bahan_faktor_kemas_positive;
alter table public.bahan
  add constraint bahan_faktor_kemas_positive
  check (coalesce(faktor_kemas, 1) > 0);

create or replace function public.get_inventory_units()
returns setof jsonb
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
  select jsonb_build_object(
    'id', ingredient.id,
    'satuan_dasar', coalesce(ingredient.satuan_dasar, 'pcs'),
    'satuan_tampilan', coalesce(ingredient.satuan_tampilan, ingredient.satuan),
    'faktor_kemas', coalesce(ingredient.faktor_kemas, 1)
  )
  from public.bahan as ingredient
  where ingredient.penjual_id = v_owner_id;
end;
$$;

create or replace function public.create_inventory_ingredient_v2(
  p_nama text,
  p_satuan_dasar text,
  p_satuan_tampilan text,
  p_faktor_kemas numeric,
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
     or p_satuan_dasar not in ('g','ml','pcs')
     or coalesce(p_satuan_tampilan, '') = ''
     or p_faktor_kemas is null or p_faktor_kemas <= 0
     or p_minimum_stok is null or p_minimum_stok < 0
     or p_minimum_stok > 1000000000 then
    raise exception 'INVALID_INGREDIENT' using errcode = '22023';
  end if;
  insert into public.bahan (
    penjual_id, nama, satuan, satuan_dasar, satuan_tampilan, faktor_kemas, minimum_stok
  ) values (
    v_owner_id, btrim(p_nama), p_satuan_dasar,
    p_satuan_dasar, btrim(p_satuan_tampilan), p_faktor_kemas, p_minimum_stok
  )
  returning id into v_ingredient_id;
  return v_ingredient_id;
end;
$$;

create or replace function public.update_inventory_ingredient_v2(
  p_id uuid,
  p_nama text,
  p_satuan_tampilan text,
  p_faktor_kemas numeric,
  p_minimum_stok numeric
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_existing text;
begin
  v_owner_id := public.inventory_owner_id(false);
  if v_owner_id is null then
    raise exception 'INGREDIENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  select satuan_dasar into v_existing
  from public.bahan
  where id = p_id and penjual_id = v_owner_id;
  if v_existing is null then
    raise exception 'INGREDIENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_nama is null or length(btrim(p_nama)) < 2 or length(p_nama) > 100
     or coalesce(p_satuan_tampilan, '') = ''
     or p_faktor_kemas is null or p_faktor_kemas <= 0
     or p_minimum_stok is null or p_minimum_stok < 0
     or p_minimum_stok > 1000000000 then
    raise exception 'INVALID_INGREDIENT' using errcode = '22023';
  end if;
  update public.bahan
  set nama = btrim(p_nama),
      satuan_tampilan = btrim(p_satuan_tampilan),
      faktor_kemas = p_faktor_kemas,
      minimum_stok = p_minimum_stok
  where id = p_id and penjual_id = v_owner_id;
  return p_id;
end;
$$;

revoke all on function public.get_inventory_units() from public, anon, authenticated;
revoke all on function public.create_inventory_ingredient_v2(text,text,text,numeric,numeric) from public, anon, authenticated;
revoke all on function public.update_inventory_ingredient_v2(uuid,text,text,numeric,numeric) from public, anon, authenticated;

grant execute on function public.get_inventory_units() to authenticated;
grant execute on function public.create_inventory_ingredient_v2(text,text,text,numeric,numeric) to authenticated;
grant execute on function public.update_inventory_ingredient_v2(uuid,text,text,numeric,numeric) to authenticated;
