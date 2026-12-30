create or replace function public.workflow_remove_supplier(p_supplier_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  update public.bahan
  set pemasok_id = null
  where penjual_id = v_owner_id
    and pemasok_id = p_supplier_id;
  delete from public.pemasok
  where id = p_supplier_id
    and penjual_id = v_owner_id;
  if not found then
    raise exception 'SUPPLIER_NOT_FOUND' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.workflow_remove_supplier(uuid) from public, anon, authenticated;
grant execute on function public.workflow_remove_supplier(uuid) to authenticated;

create or replace function public.workflow_update_supplier(
  p_supplier_id uuid,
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
begin
  v_owner_id := public.workflow_owner_id();
  if p_name is null or length(btrim(p_name)) < 2 or length(p_name) > 100
     or coalesce(length(p_contact), 0) > 100 then
    raise exception 'INVALID_SUPPLIER' using errcode = '22023';
  end if;
  update public.pemasok
  set nama = btrim(p_name),
      kontak = nullif(btrim(p_contact), '')
  where id = p_supplier_id
    and penjual_id = v_owner_id;
  if not found then
    raise exception 'SUPPLIER_NOT_FOUND' using errcode = 'P0002';
  end if;
  return p_supplier_id;
end;
$$;

revoke all on function public.workflow_update_supplier(uuid,text,text) from public, anon, authenticated;
grant execute on function public.workflow_update_supplier(uuid,text,text) to authenticated;
