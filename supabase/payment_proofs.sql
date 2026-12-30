-- Run after workflow.sql and dashboard_improvements.sql.
insert into storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
) values (
  'payment-proofs', 'payment-proofs', false, 3145728,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.payment_proofs (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.public_orders(id) on delete cascade,
  storage_path text not null unique,
  ai_status text not null check (ai_status in ('bukti_qris_terlihat', 'bukan_bukti_qris_jelas', 'perlu_tinjauan')),
  ai_note text not null,
  review_status text not null default 'pending'
    check (review_status in ('pending', 'verified', 'rejected')),
  review_note text,
  uploaded_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create index if not exists payment_proofs_order_uploaded_idx
  on public.payment_proofs(order_id, uploaded_at desc);

alter table public.payment_proofs enable row level security;
revoke all on table public.payment_proofs from public, anon, authenticated;

create or replace function public.payment_proof_upload_allowed(p_token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.public_orders as order_row
    where order_row.status_token = p_token
      and order_row.status not in ('selesai', 'ditolak', 'dibatalkan')
      and not exists (
        select 1
        from public.payment_proofs as proof
        where proof.order_id = order_row.id
          and proof.review_status in ('pending', 'verified')
      )
  );
$$;

create or replace function public.payment_proof_owner_can_view(p_token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.public_orders as order_row
    where order_row.status_token = p_token
      and order_row.seller_id = public.workflow_owner_id()
  );
$$;

revoke all on function public.payment_proof_upload_allowed(text) from public;
revoke all on function public.payment_proof_owner_can_view(text) from public, anon;
grant execute on function public.payment_proof_upload_allowed(text) to anon, authenticated;
grant execute on function public.payment_proof_owner_can_view(text) to authenticated;

drop policy if exists payment_proofs_customer_upload on storage.objects;
create policy payment_proofs_customer_upload
on storage.objects for insert to anon, authenticated
with check (
  bucket_id = 'payment-proofs'
  and (storage.foldername(name))[1] ~ '^[0-9a-f]{32}$'
  and public.payment_proof_upload_allowed((storage.foldername(name))[1])
);

drop policy if exists payment_proofs_seller_read on storage.objects;
create policy payment_proofs_seller_read
on storage.objects for select to authenticated
using (
  bucket_id = 'payment-proofs'
  and (storage.foldername(name))[1] ~ '^[0-9a-f]{32}$'
  and public.payment_proof_owner_can_view((storage.foldername(name))[1])
);

create or replace function public.submit_public_payment_proof(
  p_token text,
  p_storage_path text,
  p_ai_status text,
  p_ai_note text
)
returns table (id uuid, review_status text, ai_status text, uploaded_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.public_orders%rowtype;
  v_proof_id uuid;
begin
  if p_token is null
     or p_storage_path is null
     or p_ai_status is null
     or p_token !~ '^[0-9a-f]{32}$'
     or p_storage_path !~ ('^' || p_token || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$')
     or p_ai_status not in ('bukti_qris_terlihat', 'bukan_bukti_qris_jelas', 'perlu_tinjauan')
     or p_ai_note is null or length(p_ai_note) > 1000 then
    raise exception 'INVALID_PAYMENT_PROOF' using errcode = '22023';
  end if;
  if not exists (
    select 1
    from storage.objects
    where bucket_id = 'payment-proofs'
      and name = p_storage_path
  ) then
    raise exception 'PAYMENT_PROOF_FILE_NOT_FOUND' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_token));
  select * into v_order
  from public.public_orders
  where status_token = p_token
  for update;
  if not found or v_order.status in ('selesai', 'ditolak', 'dibatalkan') then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.payment_proofs as proof
    where proof.order_id = v_order.id
      and proof.review_status in ('pending', 'verified')
  ) then
    raise exception 'PAYMENT_PROOF_ALREADY_SUBMITTED' using errcode = 'P0001';
  end if;

  insert into public.payment_proofs (order_id, storage_path, ai_status, ai_note)
  values (v_order.id, p_storage_path, p_ai_status, p_ai_note)
  returning payment_proofs.id into v_proof_id;

  return query
  select v_proof_id, 'pending'::text, p_ai_status, now();
end;
$$;

create or replace function public.review_public_payment_proof(
  p_order_id text,
  p_proof_id uuid,
  p_decision text,
  p_note text
)
returns table (id uuid, review_status text, reviewed_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  if auth.uid() is null
     or p_decision is null
     or p_decision not in ('verified', 'rejected')
     or length(coalesce(p_note, '')) > 500
     or (p_decision = 'rejected' and length(btrim(coalesce(p_note, ''))) = 0) then
    raise exception 'INVALID_PAYMENT_PROOF_REVIEW' using errcode = '22023';
  end if;

  v_owner_id := public.workflow_owner_id();
  return query
  update public.payment_proofs as proof
  set review_status = p_decision,
      review_note = nullif(btrim(p_note), ''),
      reviewed_at = now()
  from public.public_orders as order_row
  where proof.id = p_proof_id
    and proof.order_id = p_order_id
    and proof.review_status = 'pending'
    and order_row.id = proof.order_id
    and order_row.seller_id = v_owner_id
  returning proof.id, proof.review_status, proof.reviewed_at;

  if not found then
    raise exception 'PAYMENT_PROOF_NOT_FOUND_OR_REVIEWED' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.submit_public_payment_proof(text, text, text, text) from public;
revoke all on function public.review_public_payment_proof(text, uuid, text, text) from public;
grant execute on function public.submit_public_payment_proof(text, text, text, text) to anon, authenticated;
grant execute on function public.review_public_payment_proof(text, uuid, text, text) to authenticated;

drop function if exists public.get_public_order_status(text);
create function public.get_public_order_status(p_token text)
returns table (
  id text,
  status text,
  pickup_date date,
  items jsonb,
  created_at timestamptz,
  payment_proof_review_status text,
  payment_proof_ai_status text,
  payment_proof_review_note text
)
language sql
stable
security definer
set search_path = ''
as $$
  select order_row.id, order_row.status, order_row.pickup_date,
         order_row.items, order_row.created_at,
         coalesce(proof.review_status, 'not_uploaded'),
         proof.ai_status, proof.review_note
  from public.public_orders as order_row
  left join lateral (
    select candidate.review_status, candidate.ai_status, candidate.review_note
    from public.payment_proofs as candidate
    where candidate.order_id = order_row.id
    order by candidate.uploaded_at desc
    limit 1
  ) as proof on true
  where order_row.status_token = p_token;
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
  created_at timestamptz,
  payment_proof_id uuid,
  payment_proof_path text,
  payment_proof_ai_status text,
  payment_proof_ai_note text,
  payment_proof_review_status text,
  payment_proof_review_note text,
  payment_proof_uploaded_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  if v_owner_id is null then
    return;
  end if;

  return query
  select order_row.id, order_row.customer_name, order_row.whatsapp,
         order_row.pickup_date, order_row.po_id, order_row.items,
         order_row.status, order_row.created_at,
         proof.id, proof.storage_path, proof.ai_status, proof.ai_note,
         proof.review_status, proof.review_note, proof.uploaded_at
  from public.public_orders as order_row
  left join lateral (
    select candidate.id, candidate.storage_path, candidate.ai_status,
           candidate.ai_note, candidate.review_status, candidate.review_note,
           candidate.uploaded_at
    from public.payment_proofs as candidate
    where candidate.order_id = order_row.id
    order by candidate.uploaded_at desc
    limit 1
  ) as proof on true
  where order_row.seller_id = v_owner_id
    and order_row.archived_at is null
  order by order_row.created_at desc;
end;
$$;

revoke all on function public.get_public_order_status(text) from public;
revoke all on function public.list_public_orders() from public, anon, authenticated;
grant execute on function public.get_public_order_status(text) to anon, authenticated;
grant execute on function public.list_public_orders() to authenticated;

notify pgrst, 'reload schema';
