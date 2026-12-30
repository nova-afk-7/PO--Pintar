-- Run after workflow.sql. Messages use WhatsApp click-to-chat; this script does
-- not send messages through the WhatsApp Business API.

alter table public.public_orders
  add column if not exists whatsapp_opt_in boolean not null default false;

alter table public.workflow_order_drafts
  add column if not exists whatsapp_opt_in boolean not null default false;

alter table public.public_orders
  drop constraint if exists public_orders_status_check;

alter table public.public_orders
  add constraint public_orders_status_check
  check (status in (
    'draft', 'terkonfirmasi', 'sedang_diproduksi', 'siap_diambil',
    'selesai', 'ditolak', 'dibatalkan'
  ));

create table if not exists public.workflow_whatsapp_approvals (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.penjual(id) on delete cascade,
  run_id uuid references public.workflow_runs(id) on delete set null,
  action_id uuid references public.workflow_actions(id) on delete set null,
  order_id text not null references public.public_orders(id) on delete cascade,
  po_id uuid references public.po_period(id) on delete set null,
  kind text not null check (kind in ('order_status', 'status_notice', 'po_notice', 'pickup_change')),
  event_type text not null,
  event_key text not null,
  from_status text,
  to_status text,
  from_pickup_date date,
  new_pickup_date date,
  reason text,
  message text,
  skip_reason text,
  status text not null default 'menunggu_persetujuan'
    check (status in ('menunggu_persetujuan', 'disetujui', 'ditolak', 'dilewati', 'gagal')),
  decision_note text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create unique index if not exists workflow_whatsapp_approvals_event_idx
  on public.workflow_whatsapp_approvals(seller_id, event_key)
  where status <> 'ditolak';
create index if not exists workflow_whatsapp_approvals_pending_idx
  on public.workflow_whatsapp_approvals(seller_id, status, created_at desc);

create table if not exists public.workflow_whatsapp_outbox (
  id uuid primary key default gen_random_uuid(),
  approval_id uuid not null unique references public.workflow_whatsapp_approvals(id) on delete cascade,
  seller_id uuid not null references public.penjual(id) on delete cascade,
  order_id text not null references public.public_orders(id) on delete cascade,
  po_id uuid references public.po_period(id) on delete set null,
  event_type text not null,
  event_key text not null,
  to_status text,
  recipient_name text not null,
  recipient_phone text not null,
  message text not null,
  status text not null check (status in (
    'siap_dikirim', 'sedang_dikirim', 'terkirim_manual', 'gagal', 'dilewati'
  )),
  skip_reason text,
  last_error text,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  created_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  sent_at timestamptz,
  unique (seller_id, event_key)
);

create index if not exists workflow_whatsapp_outbox_seller_status_idx
  on public.workflow_whatsapp_outbox(seller_id, status, created_at desc);

create table if not exists public.workflow_whatsapp_attempts (
  id uuid primary key default gen_random_uuid(),
  outbox_id uuid not null references public.workflow_whatsapp_outbox(id) on delete cascade,
  seller_id uuid not null references public.penjual(id) on delete cascade,
  actor_user_id uuid,
  outcome text not null check (outcome in (
    'dibuka', 'terkirim_manual', 'gagal', 'kirim_ulang_disiapkan'
  )),
  note text,
  created_at timestamptz not null default now()
);

alter table public.workflow_whatsapp_approvals enable row level security;
alter table public.workflow_whatsapp_outbox enable row level security;
alter table public.workflow_whatsapp_attempts enable row level security;
revoke all on table public.workflow_whatsapp_approvals,
  public.workflow_whatsapp_outbox, public.workflow_whatsapp_attempts
  from public, anon, authenticated;

create or replace function public.workflow_valid_order_transition(p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_from
    when 'draft' then p_to in ('terkonfirmasi', 'ditolak', 'dibatalkan')
    when 'terkonfirmasi' then p_to in ('sedang_diproduksi', 'dibatalkan')
    when 'sedang_diproduksi' then p_to in ('siap_diambil', 'dibatalkan')
    when 'siap_diambil' then p_to = 'selesai'
    else false
  end;
$$;

create or replace function public.workflow_validate_order_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status
     and not public.workflow_valid_order_transition(old.status, new.status) then
    raise exception 'INVALID_ORDER_STATUS_TRANSITION' using errcode = 'P0001';
  end if;
  if new.status is distinct from old.status and exists (
    select 1 from public.workflow_whatsapp_outbox as outbox
    where outbox.seller_id = old.seller_id and outbox.order_id = old.id
      and outbox.to_status = old.status
      and outbox.status in ('siap_dikirim', 'sedang_dikirim')
  ) then
    raise exception 'PENDING_WHATSAPP_MESSAGE' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists workflow_validate_order_transition on public.public_orders;
create trigger workflow_validate_order_transition
before update of status on public.public_orders
for each row execute function public.workflow_validate_order_transition();

create or replace function public.workflow_whatsapp_message(
  p_event_type text,
  p_order_id text,
  p_to_status text default null,
  p_reason text default null,
  p_new_pickup_date date default null,
  p_po_id uuid default null
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_customer text;
  v_pickup_date date;
  v_items jsonb;
  v_seller_id uuid;
  v_shop_name text;
  v_po_name text;
  v_item_summary text;
  v_body text;
begin
  select order_row.customer_name, order_row.pickup_date, order_row.items,
         order_row.seller_id, seller.nama_usaha
  into v_customer, v_pickup_date, v_items, v_seller_id, v_shop_name
  from public.public_orders as order_row
  join public.penjual as seller on seller.id = order_row.seller_id
  where order_row.id = p_order_id;
  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  select string_agg(
    coalesce(product.nama, entry.value->>'menu_id') || ' x ' ||
      coalesce(entry.value->>'quantity', '?'),
    ', ' order by entry.ordinality
  )
  into v_item_summary
  from jsonb_array_elements(v_items) with ordinality as entry(value, ordinality)
  left join public.menu as product
    on product.penjual_id = v_seller_id
   and product.kode = entry.value->>'menu_id';

  if p_po_id is not null then
    select period.nama into v_po_name
    from public.po_period as period
    where period.id = p_po_id and period.penjual_id = v_seller_id;
  end if;

  if p_event_type = 'order_status' then
    v_body := case p_to_status
      when 'terkonfirmasi' then 'Pesanan Anda telah dikonfirmasi.'
      when 'sedang_diproduksi' then 'Pesanan Anda mulai diproduksi.'
      when 'siap_diambil' then 'Pesanan Anda siap diambil pada ' || to_char(v_pickup_date, 'DD-MM-YYYY') || '.'
      when 'selesai' then 'Pesanan Anda telah selesai. Terima kasih.'
      when 'ditolak' then 'Mohon maaf, pesanan Anda belum dapat diterima. Alasan: ' || coalesce(nullif(btrim(p_reason), ''), 'silakan hubungi penjual untuk informasi lebih lanjut') || '.'
      when 'dibatalkan' then 'Pesanan Anda dibatalkan. Alasan: ' || coalesce(nullif(btrim(p_reason), ''), 'silakan hubungi penjual untuk informasi lebih lanjut') || '.'
      else 'Status pesanan Anda diperbarui.'
    end;
    v_body := 'Halo ' || v_customer || ', ' || v_body ||
      ' Pesanan: ' || p_order_id || '.' ||
      case when coalesce(v_item_summary, '') <> '' then ' Menu: ' || v_item_summary || '.' else '' end ||
      ' Jadwal ambil: ' || to_char(v_pickup_date, 'DD-MM-YYYY') || '.';
  elsif p_event_type = 'jadwal_berubah' then
    v_body := 'Halo ' || v_customer || ', mohon maaf, jadwal pengambilan pesanan ' ||
      p_order_id || ' berubah menjadi ' || to_char(p_new_pickup_date, 'DD-MM-YYYY') ||
      '. Keterangan: ' || coalesce(nullif(btrim(p_reason), ''), 'silakan hubungi penjual') || '.';
  elsif p_event_type = 'bahan_kurang' then
    v_body := 'Halo ' || v_customer || ', mohon maaf, pesanan ' || p_order_id ||
      ' berpotensi terlambat karena kendala bahan. Keterangan: ' ||
      coalesce(nullif(btrim(p_reason), ''), 'penjual akan memberi kabar lanjutan') || '.';
  elsif p_event_type = 'po_ditutup' then
    v_body := 'Halo ' || v_customer || ', periode pre-order ' ||
      coalesce(v_po_name, 'yang Anda ikuti') || ' telah ditutup. Pesanan ' ||
      p_order_id || ' tetap tercatat dengan jadwal ambil ' ||
      to_char(v_pickup_date, 'DD-MM-YYYY') || '.';
  else
    raise exception 'INVALID_WHATSAPP_EVENT' using errcode = '22023';
  end if;

  return left(
    coalesce(nullif(btrim(v_shop_name), ''), 'PO-Pintar') || ': ' || v_body,
    2000
  );
end;
$$;

create or replace function public.workflow_prepare_order_status_change(
  p_run_id uuid,
  p_order_ids text[],
  p_target_status text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_order public.public_orders%rowtype;
  v_action_id uuid;
  v_approval_id uuid;
  v_approval_ids uuid[] := array[]::uuid[];
  v_results jsonb := '[]'::jsonb;
  v_skip_reason text;
  v_message text;
  v_event_key text;
  v_count integer := 0;
begin
  v_owner_id := public.workflow_owner_id();
  if p_order_ids is null or cardinality(p_order_ids) < 1
     or cardinality(p_order_ids) > 100
     or p_target_status is null
     or p_target_status not in (
       'terkonfirmasi', 'sedang_diproduksi', 'siap_diambil',
       'selesai', 'ditolak', 'dibatalkan'
     )
     or length(coalesce(p_reason, '')) > 500
     or (p_target_status in ('ditolak', 'dibatalkan') and length(btrim(coalesce(p_reason, ''))) = 0)
     or (select count(distinct requested.id) from unnest(p_order_ids) as requested(id))
        <> cardinality(p_order_ids) then
    raise exception 'INVALID_ORDER_STATUS_REQUEST' using errcode = '22023';
  end if;

  for v_order in
    select order_row.*
    from public.public_orders as order_row
    where order_row.seller_id = v_owner_id
      and order_row.id = any(p_order_ids)
    order by order_row.id
    for update
  loop
    v_count := v_count + 1;
    if not public.workflow_valid_order_transition(v_order.status, p_target_status) then
      raise exception 'ORDER_STATE_CHANGED:%', v_order.id using errcode = 'P0001';
    end if;
    v_event_key := 'order:' || v_order.id || ':' || v_order.status || ':' || p_target_status;
    if exists (
      select 1 from public.workflow_whatsapp_approvals as pending
      where pending.seller_id = v_owner_id
        and pending.order_id = v_order.id
        and pending.kind in ('order_status', 'status_notice', 'pickup_change')
        and pending.status = 'menunggu_persetujuan'
    ) then
      raise exception 'ORDER_STATUS_ALREADY_PENDING:%', v_order.id using errcode = 'P0001';
    end if;
    v_skip_reason := null;
    if not v_order.whatsapp_opt_in then
      v_skip_reason := 'Pembeli belum menyetujui kabar WhatsApp.';
    elsif v_order.whatsapp !~ '^08[0-9]{8,12}$' then
      v_skip_reason := 'Nomor WhatsApp tidak valid.';
    elsif exists (
      select 1 from public.workflow_whatsapp_outbox as outbox
      where outbox.seller_id = v_owner_id and outbox.event_key = v_event_key
    ) then
      v_skip_reason := 'Pesan sejenis sudah pernah disiapkan.';
    end if;

    v_message := public.workflow_whatsapp_message(
      'order_status', v_order.id, p_target_status, p_reason, null, v_order.po_id
    );
    insert into public.workflow_whatsapp_approvals (
      seller_id, run_id, order_id, po_id, kind, event_type, event_key,
      from_status, to_status, reason, message, skip_reason
    ) values (
      v_owner_id, p_run_id, v_order.id, v_order.po_id, 'order_status',
      'order_status', v_event_key, v_order.status, p_target_status,
      nullif(btrim(p_reason), ''), v_message, v_skip_reason
    )
    returning id into v_approval_id;
    v_approval_ids := array_append(v_approval_ids, v_approval_id);
    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'approval_id', v_approval_id,
      'order_id', v_order.id,
      'customer_name', v_order.customer_name,
      'from_status', v_order.status,
      'to_status', p_target_status,
      'message', v_message,
      'skip_reason', v_skip_reason
    ));
  end loop;

  if v_count <> cardinality(p_order_ids) then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_action_id := public.workflow_log_action(
    p_run_id, 'siapkan_perubahan_status',
    jsonb_build_object('order_ids', p_order_ids, 'target_status', p_target_status, 'reason', p_reason),
    jsonb_build_object('approval_count', v_count, 'target_status', p_target_status),
    2, 'menunggu_persetujuan', null
  );
  update public.workflow_whatsapp_approvals
  set action_id = v_action_id
  where id = any(v_approval_ids);
  update public.workflow_runs
  set status = 'menunggu_persetujuan', updated_at = now()
  where id = p_run_id and seller_id = v_owner_id;

  return jsonb_build_object(
    'approval_count', v_count,
    'target_status', p_target_status,
    'approvals', v_results
  );
end;
$$;

create or replace function public.workflow_prepare_po_notice(
  p_run_id uuid,
  p_po_id uuid,
  p_event_type text,
  p_reason text,
  p_new_pickup_date date default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_period public.po_period%rowtype;
  v_order public.public_orders%rowtype;
  v_approval_id uuid;
  v_approval_ids uuid[] := array[]::uuid[];
  v_action_id uuid;
  v_results jsonb := '[]'::jsonb;
  v_event_key text;
  v_message text;
  v_skip_reason text;
  v_pending integer := 0;
  v_count integer := 0;
  v_kind text;
  v_existing_approval public.workflow_whatsapp_approvals%rowtype;
begin
  v_owner_id := public.workflow_owner_id();
  if p_event_type not in ('jadwal_berubah', 'bahan_kurang')
     or length(btrim(coalesce(p_reason, ''))) < 3
     or length(p_reason) > 500
     or (p_event_type = 'jadwal_berubah' and p_new_pickup_date is null) then
    raise exception 'INVALID_PO_NOTICE' using errcode = '22023';
  end if;
  select * into v_period
  from public.po_period
  where id = p_po_id and penjual_id = v_owner_id;
  if not found then
    raise exception 'PO_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_event_type = 'jadwal_berubah'
     and p_new_pickup_date not between v_period.tgl_mulai and v_period.tgl_tutup then
    raise exception 'INVALID_PICKUP_DATE' using errcode = '22023';
  end if;
  v_kind := case when p_event_type = 'jadwal_berubah' then 'pickup_change' else 'po_notice' end;

  for v_order in
    select order_row.*
    from public.public_orders as order_row
    where order_row.seller_id = v_owner_id
      and order_row.po_id = p_po_id
      and order_row.status not in ('selesai', 'ditolak', 'dibatalkan')
    order by order_row.id
    for update
  loop
    v_count := v_count + 1;
    v_event_key := 'po:' || p_po_id::text || ':' || p_event_type || ':' ||
      v_order.id || case when p_new_pickup_date is null then '' else ':' || p_new_pickup_date::text end ||
      case when p_event_type = 'bahan_kurang' then ':' || md5(lower(btrim(p_reason))) else '' end;
    select * into v_existing_approval
    from public.workflow_whatsapp_approvals as pending
    where pending.seller_id = v_owner_id and pending.event_key = v_event_key
      and pending.status = 'menunggu_persetujuan'
    limit 1;
    if found then
      v_pending := v_pending + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'approval_id', v_existing_approval.id,
        'order_id', v_order.id,
        'customer_name', v_order.customer_name,
        'status', 'menunggu_persetujuan',
        'message', v_existing_approval.message,
        'skip_reason', v_existing_approval.skip_reason
      ));
      continue;
    end if;
    v_skip_reason := null;
    if not v_order.whatsapp_opt_in then
      v_skip_reason := 'Pembeli belum menyetujui kabar WhatsApp.';
    elsif v_order.whatsapp !~ '^08[0-9]{8,12}$' then
      v_skip_reason := 'Nomor WhatsApp tidak valid.';
    elsif exists (
      select 1 from public.workflow_whatsapp_outbox as outbox
      where outbox.seller_id = v_owner_id and outbox.event_key = v_event_key
    ) then
      v_skip_reason := 'Pesan sejenis sudah pernah disiapkan.';
    end if;
    v_message := public.workflow_whatsapp_message(
      p_event_type, v_order.id, null, p_reason, p_new_pickup_date, p_po_id
    );

    insert into public.workflow_whatsapp_approvals (
      seller_id, run_id, order_id, po_id, kind, event_type, event_key,
      from_status, to_status, from_pickup_date, new_pickup_date,
      reason, message, skip_reason, status
    ) values (
      v_owner_id, p_run_id, v_order.id, p_po_id, v_kind, p_event_type,
      v_event_key, v_order.status, v_order.status, v_order.pickup_date,
      p_new_pickup_date, btrim(p_reason), v_message, v_skip_reason,
      case when p_event_type = 'bahan_kurang' and v_skip_reason is not null
        then 'dilewati' else 'menunggu_persetujuan' end
    )
    returning id into v_approval_id;
    v_approval_ids := array_append(v_approval_ids, v_approval_id);
    if p_event_type = 'bahan_kurang' and v_skip_reason is not null then
      insert into public.workflow_whatsapp_outbox (
        approval_id, seller_id, order_id, po_id, event_type, event_key,
        to_status, recipient_name, recipient_phone, message, status, skip_reason
      ) values (
        v_approval_id, v_owner_id, v_order.id, p_po_id, p_event_type, v_event_key,
        v_order.status, v_order.customer_name, v_order.whatsapp,
        public.workflow_whatsapp_message(p_event_type, v_order.id, null, p_reason, null, p_po_id),
        'dilewati', v_skip_reason
      ) on conflict (seller_id, event_key) do nothing;
    else
      v_pending := v_pending + 1;
    end if;
    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'approval_id', v_approval_id,
      'order_id', v_order.id,
      'customer_name', v_order.customer_name,
      'status', case when p_event_type = 'bahan_kurang' and v_skip_reason is not null
        then 'dilewati' else 'menunggu_persetujuan' end,
      'message', v_message,
      'skip_reason', v_skip_reason
    ));
  end loop;

  if v_count = 0 then
    raise exception 'PO_HAS_NO_ACTIVE_ORDERS' using errcode = 'P0001';
  end if;
  v_action_id := public.workflow_log_action(
    p_run_id, 'siapkan_kabar_po',
    jsonb_build_object(
      'po_id', p_po_id, 'event_type', p_event_type,
      'reason', btrim(p_reason), 'new_pickup_date', p_new_pickup_date
    ),
    jsonb_build_object('recipient_count', v_count, 'pending_approval_count', v_pending),
    2,
    case when v_pending > 0 then 'menunggu_persetujuan' else 'berhasil' end,
    null
  );
  update public.workflow_whatsapp_approvals
  set action_id = v_action_id
  where id = any(v_approval_ids);
  if v_pending > 0 then
    update public.workflow_runs
    set status = 'menunggu_persetujuan', updated_at = now()
    where id = p_run_id and seller_id = v_owner_id;
  end if;
  return jsonb_build_object(
    'recipient_count', v_count,
    'pending_approval_count', v_pending,
    'approvals', v_results
  );
end;
$$;

create or replace function public.workflow_capture_order_status_notice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
  v_message text;
  v_skip text;
  v_approval_id uuid;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;
  if exists (
    select 1 from public.workflow_whatsapp_approvals as approval
    where approval.seller_id = new.seller_id
      and approval.order_id = new.id
      and approval.kind = 'order_status'
      and approval.from_status = old.status
      and approval.to_status = new.status
      and approval.status = 'menunggu_persetujuan'
  ) then
    return new;
  end if;

  v_key := 'order:' || new.id || ':' || old.status || ':' || new.status;
  if not new.whatsapp_opt_in then
    v_skip := 'Pembeli belum menyetujui kabar WhatsApp.';
  elsif new.whatsapp !~ '^08[0-9]{8,12}$' then
    v_skip := 'Nomor WhatsApp tidak valid.';
  elsif exists (
    select 1 from public.workflow_whatsapp_outbox as outbox
    where outbox.seller_id = new.seller_id and outbox.event_key = v_key
  ) then
    return new;
  end if;
  v_message := public.workflow_whatsapp_message(
    'order_status', new.id, new.status, null, null, new.po_id
  );

  insert into public.workflow_whatsapp_approvals (
    seller_id, order_id, po_id, kind, event_type, event_key,
    from_status, to_status, message, skip_reason, status
  ) values (
    new.seller_id, new.id, new.po_id, 'status_notice', 'order_status',
    v_key, old.status, new.status, v_message, v_skip,
    case when v_skip is null then 'menunggu_persetujuan' else 'dilewati' end
  )
  on conflict do nothing
  returning id into v_approval_id;

  if v_approval_id is not null and v_skip is not null then
    insert into public.workflow_whatsapp_outbox (
      approval_id, seller_id, order_id, po_id, event_type, event_key,
      to_status, recipient_name, recipient_phone, message, status, skip_reason
    ) values (
      v_approval_id, new.seller_id, new.id, new.po_id, 'order_status',
      v_key, new.status, new.customer_name, new.whatsapp, v_message,
      'dilewati', v_skip
    ) on conflict (seller_id, event_key) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists workflow_capture_order_status_notice on public.public_orders;
create trigger workflow_capture_order_status_notice
after update of status on public.public_orders
for each row execute function public.workflow_capture_order_status_notice();

create or replace function public.workflow_capture_po_closed_notice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.public_orders%rowtype;
  v_approval_id uuid;
  v_action_id uuid;
  v_run_id uuid;
  v_key text;
  v_message text;
  v_skip text;
begin
  if old.status is not distinct from new.status or new.status <> 'ditutup' then
    return new;
  end if;
  select approval.run_id, approval.action_id
  into v_run_id, v_action_id
  from public.workflow_approvals as approval
  where approval.seller_id = new.penjual_id
    and approval.action = 'close_po'
    and approval.arguments->>'po_id' = new.id::text
    and approval.status = 'menunggu_persetujuan'
  order by approval.created_at desc
  limit 1;

  for v_order in
    select order_row.*
    from public.public_orders as order_row
    where order_row.seller_id = new.penjual_id
      and order_row.po_id = new.id
      and order_row.status not in ('selesai', 'ditolak', 'dibatalkan')
    order by order_row.id
  loop
    v_key := 'po:' || new.id::text || ':ditutup:' || v_order.id;
    v_skip := null;
    if not v_order.whatsapp_opt_in then
      v_skip := 'Pembeli belum menyetujui kabar WhatsApp.';
    elsif v_order.whatsapp !~ '^08[0-9]{8,12}$' then
      v_skip := 'Nomor WhatsApp tidak valid.';
    elsif exists (
      select 1 from public.workflow_whatsapp_outbox as outbox
      where outbox.seller_id = new.penjual_id and outbox.event_key = v_key
    ) then
      continue;
    end if;
    v_message := public.workflow_whatsapp_message(
      'po_ditutup', v_order.id, null, null, null, new.id
    );
    insert into public.workflow_whatsapp_approvals (
      seller_id, run_id, action_id, order_id, po_id, kind, event_type,
      event_key, from_status, to_status, message, skip_reason, status
    ) values (
      new.penjual_id, v_run_id, v_action_id, v_order.id, new.id,
      'po_notice', 'po_ditutup', v_key, v_order.status, v_order.status,
      v_message, v_skip,
      case when v_skip is null then 'menunggu_persetujuan' else 'dilewati' end
    )
    on conflict do nothing
    returning id into v_approval_id;
    if v_approval_id is not null and v_skip is not null then
      insert into public.workflow_whatsapp_outbox (
        approval_id, seller_id, order_id, po_id, event_type, event_key,
        to_status, recipient_name, recipient_phone, message, status, skip_reason
      ) values (
        v_approval_id, new.penjual_id, v_order.id, new.id, 'po_ditutup',
        v_key, v_order.status, v_order.customer_name, v_order.whatsapp,
        v_message, 'dilewati', v_skip
      ) on conflict (seller_id, event_key) do nothing;
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists workflow_capture_po_closed_notice on public.po_period;
create trigger workflow_capture_po_closed_notice
after update of status on public.po_period
for each row execute function public.workflow_capture_po_closed_notice();

create or replace function public.workflow_list_whatsapp_approvals()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', approval.id,
    'kind', approval.kind,
    'event_type', approval.event_type,
    'order_id', approval.order_id,
    'po_id', approval.po_id,
    'customer_name', order_row.customer_name,
    'whatsapp', order_row.whatsapp,
    'from_status', approval.from_status,
    'to_status', approval.to_status,
    'from_pickup_date', approval.from_pickup_date,
    'new_pickup_date', approval.new_pickup_date,
    'reason', approval.reason,
    'message', approval.message,
    'skip_reason', approval.skip_reason,
    'status', approval.status,
    'created_at', approval.created_at
  )
  from public.workflow_whatsapp_approvals as approval
  join public.public_orders as order_row
    on order_row.id = approval.order_id and order_row.seller_id = approval.seller_id
  where approval.seller_id = public.workflow_owner_id()
    and approval.status = 'menunggu_persetujuan'
  order by approval.created_at;
$$;

create or replace function public.workflow_list_whatsapp_outbox()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', outbox.id,
    'approval_id', outbox.approval_id,
    'order_id', outbox.order_id,
    'po_id', outbox.po_id,
    'event_type', outbox.event_type,
    'to_status', outbox.to_status,
    'recipient_name', outbox.recipient_name,
    'recipient_phone', outbox.recipient_phone,
    'message', outbox.message,
    'status', outbox.status,
    'skip_reason', outbox.skip_reason,
    'last_error', outbox.last_error,
    'attempt_count', outbox.attempt_count,
    'created_at', outbox.created_at,
    'last_attempt_at', outbox.last_attempt_at,
    'sent_at', outbox.sent_at
  )
  from public.workflow_whatsapp_outbox as outbox
  where outbox.seller_id = public.workflow_owner_id()
  order by outbox.created_at desc
  limit 100;
$$;

create or replace function public.workflow_list_whatsapp_events()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', approval.id,
    'order_id', approval.order_id,
    'customer_name', order_row.customer_name,
    'kind', approval.kind,
    'event_type', approval.event_type,
    'from_status', approval.from_status,
    'to_status', approval.to_status,
    'new_pickup_date', approval.new_pickup_date,
    'message', approval.message,
    'skip_reason', approval.skip_reason,
    'status', approval.status,
    'decision_note', approval.decision_note,
    'created_at', approval.created_at,
    'decided_at', approval.decided_at,
    'outbox_status', outbox.status,
    'attempt_count', outbox.attempt_count,
    'last_error', outbox.last_error,
    'attempts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'outcome', attempt.outcome, 'note', attempt.note, 'created_at', attempt.created_at
      ) order by attempt.created_at)
      from public.workflow_whatsapp_attempts as attempt
      where attempt.outbox_id = outbox.id and attempt.seller_id = approval.seller_id
    ), '[]'::jsonb)
  )
  from public.workflow_whatsapp_approvals as approval
  join public.public_orders as order_row
    on order_row.id = approval.order_id and order_row.seller_id = approval.seller_id
  left join public.workflow_whatsapp_outbox as outbox
    on outbox.approval_id = approval.id and outbox.seller_id = approval.seller_id
  where approval.seller_id = public.workflow_owner_id()
  order by approval.created_at desc
  limit 100;
$$;

create or replace function public.workflow_edit_whatsapp_approval(
  p_approval_id uuid,
  p_message text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_approval public.workflow_whatsapp_approvals%rowtype;
  v_order public.public_orders%rowtype;
begin
  v_owner_id := public.workflow_owner_id();
  if p_message is null or length(btrim(p_message)) < 5 or length(p_message) > 2000 then
    raise exception 'INVALID_WHATSAPP_MESSAGE' using errcode = '22023';
  end if;
  select * into v_approval
  from public.workflow_whatsapp_approvals
  where id = p_approval_id and seller_id = v_owner_id
    and status = 'menunggu_persetujuan'
  for update;
  if not found then
    raise exception 'WHATSAPP_APPROVAL_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_approval.skip_reason is not null then
    raise exception 'WHATSAPP_NOT_ELIGIBLE' using errcode = 'P0001';
  end if;
  select * into v_order from public.public_orders
  where id = v_approval.order_id and seller_id = v_owner_id;
  if not found or not v_order.whatsapp_opt_in
     or v_order.whatsapp !~ '^08[0-9]{8,12}$' then
    raise exception 'WHATSAPP_NOT_ELIGIBLE' using errcode = 'P0001';
  end if;
  update public.workflow_whatsapp_approvals
  set message = btrim(p_message)
  where id = p_approval_id and seller_id = v_owner_id;
  return jsonb_build_object('id', p_approval_id, 'message', btrim(p_message));
end;
$$;

create or replace function public.workflow_decide_whatsapp_approval(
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
  v_approval public.workflow_whatsapp_approvals%rowtype;
  v_order public.public_orders%rowtype;
  v_outbox_status text;
  v_skip text;
  v_outbox_id uuid;
begin
  v_owner_id := public.workflow_owner_id();
  if p_decision not in ('approve', 'reject') or length(coalesce(p_note, '')) > 500 then
    raise exception 'INVALID_WHATSAPP_DECISION' using errcode = '22023';
  end if;
  select * into v_approval
  from public.workflow_whatsapp_approvals
  where id = p_approval_id and seller_id = v_owner_id
    and status = 'menunggu_persetujuan'
  for update;
  if not found then
    raise exception 'WHATSAPP_APPROVAL_NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_decision = 'reject' then
    update public.workflow_whatsapp_approvals
    set status = 'ditolak', decision_note = nullif(btrim(p_note), ''), decided_at = now()
    where id = p_approval_id;
    v_outbox_status := 'ditolak';
  else
    select * into v_order from public.public_orders
    where id = v_approval.order_id and seller_id = v_owner_id
    for update;
    if not found then
      update public.workflow_whatsapp_approvals
      set status = 'gagal', decision_note = 'Pesanan tidak ditemukan.', decided_at = now()
      where id = p_approval_id;
      return jsonb_build_object('id', p_approval_id, 'status', 'gagal', 'reason', 'Pesanan tidak ditemukan.');
    end if;

    if v_approval.kind = 'order_status' then
      if v_order.status is distinct from v_approval.from_status
         or not public.workflow_valid_order_transition(v_order.status, v_approval.to_status) then
        update public.workflow_whatsapp_approvals
        set status = 'gagal', decision_note = 'Status pesanan sudah berubah; siapkan persetujuan baru.', decided_at = now()
        where id = p_approval_id;
        return jsonb_build_object('id', p_approval_id, 'status', 'gagal', 'reason', 'Status pesanan sudah berubah.');
      end if;
      update public.public_orders
      set status = v_approval.to_status
      where id = v_order.id and seller_id = v_owner_id;
    elsif v_approval.kind = 'pickup_change' then
      if v_order.pickup_date is distinct from v_approval.from_pickup_date
         or v_approval.new_pickup_date is null
         or not exists (
           select 1 from public.po_period as period
           where period.id = v_approval.po_id and period.penjual_id = v_owner_id
             and v_approval.new_pickup_date between period.tgl_mulai and period.tgl_tutup
         ) then
        update public.workflow_whatsapp_approvals
        set status = 'gagal', decision_note = 'Jadwal atau periode PO sudah berubah.', decided_at = now()
        where id = p_approval_id;
        return jsonb_build_object('id', p_approval_id, 'status', 'gagal', 'reason', 'Jadwal atau periode PO sudah berubah.');
      end if;
      update public.public_orders
      set pickup_date = v_approval.new_pickup_date
      where id = v_order.id and seller_id = v_owner_id;
    elsif v_approval.kind = 'status_notice' then
      if v_order.status is distinct from v_approval.to_status then
        update public.workflow_whatsapp_approvals
        set status = 'gagal', decision_note = 'Status pesanan berubah sebelum pesan disetujui.', decided_at = now()
        where id = p_approval_id;
        return jsonb_build_object('id', p_approval_id, 'status', 'gagal', 'reason', 'Status pesanan sudah berubah.');
      end if;
    elsif v_approval.kind = 'po_notice' then
      if v_approval.event_type = 'po_ditutup' and not exists (
        select 1 from public.po_period as period
        where period.id = v_approval.po_id and period.penjual_id = v_owner_id
          and period.status = 'ditutup'
      ) then
        update public.workflow_whatsapp_approvals
        set status = 'gagal', decision_note = 'Periode PO tidak lagi berstatus ditutup.', decided_at = now()
        where id = p_approval_id;
        return jsonb_build_object('id', p_approval_id, 'status', 'gagal', 'reason', 'Status periode PO berubah.');
      end if;
    end if;

    v_skip := v_approval.skip_reason;
    if not v_order.whatsapp_opt_in then
      v_skip := 'Persetujuan WhatsApp pembeli tidak aktif.';
    elsif v_order.whatsapp !~ '^08[0-9]{8,12}$' then
      v_skip := 'Nomor WhatsApp tidak valid.';
    elsif exists (
      select 1 from public.workflow_whatsapp_outbox as outbox
      where outbox.seller_id = v_owner_id and outbox.event_key = v_approval.event_key
    ) then
      v_skip := 'Pesan sejenis sudah pernah disiapkan.';
    end if;

    v_outbox_status := case when v_skip is null then 'siap_dikirim' else 'dilewati' end;
    insert into public.workflow_whatsapp_outbox (
      approval_id, seller_id, order_id, po_id, event_type, event_key, to_status,
      recipient_name, recipient_phone, message, status, skip_reason
    ) values (
      p_approval_id, v_owner_id, v_order.id, v_approval.po_id,
      v_approval.event_type, v_approval.event_key, v_approval.to_status,
      v_order.customer_name, v_order.whatsapp, v_approval.message,
      v_outbox_status, v_skip
    )
    on conflict (seller_id, event_key) do nothing
    returning id into v_outbox_id;
    if v_outbox_id is null then
      v_outbox_status := 'dilewati';
      v_skip := 'Pesan sejenis sudah pernah disiapkan.';
    end if;
    update public.workflow_whatsapp_approvals
    set status = case when v_outbox_status = 'dilewati' and v_approval.kind <> 'order_status'
      then 'dilewati' else 'disetujui' end,
      skip_reason = coalesce(v_skip, skip_reason),
      decision_note = nullif(btrim(p_note), ''),
      decided_at = now()
    where id = p_approval_id;
  end if;

  if v_approval.action_id is not null then
    update public.workflow_actions as action_row
    set status = case
      when exists (
        select 1 from public.workflow_whatsapp_approvals as pending
        where pending.action_id = v_approval.action_id
          and pending.status = 'menunggu_persetujuan'
      ) then 'menunggu_persetujuan'
      when exists (
        select 1 from public.workflow_whatsapp_approvals as rejected
        where rejected.action_id = v_approval.action_id
          and rejected.status = 'ditolak'
      ) then 'gagal'
      else 'berhasil'
    end
    where action_row.id = v_approval.action_id and action_row.seller_id = v_owner_id;
  end if;
  if v_approval.run_id is not null then
    update public.workflow_runs as run
    set status = case when exists (
      select 1 from public.workflow_approvals as pending
      where pending.run_id = v_approval.run_id and pending.status = 'menunggu_persetujuan'
    ) or exists (
      select 1 from public.workflow_whatsapp_approvals as pending
      where pending.run_id = v_approval.run_id and pending.status = 'menunggu_persetujuan'
    ) then 'menunggu_persetujuan' else 'selesai' end,
    updated_at = now()
    where run.id = v_approval.run_id and run.seller_id = v_owner_id;
  end if;
  return jsonb_build_object(
    'id', p_approval_id,
    'status', case when p_decision = 'reject' then 'ditolak' else 'disetujui' end,
    'outbox_status', v_outbox_status,
    'skip_reason', v_skip
  );
end;
$$;

create or replace function public.workflow_start_whatsapp_attempt(p_outbox_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_outbox public.workflow_whatsapp_outbox%rowtype;
  v_order public.public_orders%rowtype;
begin
  v_owner_id := public.workflow_owner_id();
  select * into v_outbox from public.workflow_whatsapp_outbox
  where id = p_outbox_id and seller_id = v_owner_id for update;
  if not found or v_outbox.status <> 'siap_dikirim' then
    raise exception 'WHATSAPP_OUTBOX_NOT_READY' using errcode = 'P0001';
  end if;
  select * into v_order from public.public_orders
  where id = v_outbox.order_id and seller_id = v_owner_id;
  if not found or not v_order.whatsapp_opt_in
     or v_order.whatsapp !~ '^08[0-9]{8,12}$'
     or (v_outbox.to_status is not null and v_order.status <> v_outbox.to_status) then
    update public.workflow_whatsapp_outbox
    set status = 'dilewati', skip_reason = 'Persetujuan, kontak, atau status pesanan sudah berubah.'
    where id = p_outbox_id and seller_id = v_owner_id;
    return jsonb_build_object(
      'id', p_outbox_id, 'status', 'dilewati',
      'reason', 'Persetujuan, kontak, atau status pesanan sudah berubah.'
    );
  end if;
  update public.workflow_whatsapp_outbox
  set status = 'sedang_dikirim', last_attempt_at = now(),
      attempt_count = attempt_count + 1
  where id = p_outbox_id and seller_id = v_owner_id;
  insert into public.workflow_whatsapp_attempts (
    outbox_id, seller_id, actor_user_id, outcome
  ) values (p_outbox_id, v_owner_id, auth.uid(), 'dibuka');
  return jsonb_build_object('id', p_outbox_id, 'status', 'sedang_dikirim');
end;
$$;

create or replace function public.workflow_record_whatsapp_result(
  p_outbox_id uuid,
  p_result text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_outbox public.workflow_whatsapp_outbox%rowtype;
begin
  v_owner_id := public.workflow_owner_id();
  if p_result not in ('terkirim_manual', 'gagal')
     or length(coalesce(p_note, '')) > 500
     or (p_result = 'gagal' and length(btrim(coalesce(p_note, ''))) = 0) then
    raise exception 'INVALID_WHATSAPP_RESULT' using errcode = '22023';
  end if;
  select * into v_outbox from public.workflow_whatsapp_outbox
  where id = p_outbox_id and seller_id = v_owner_id for update;
  if not found or v_outbox.status <> 'sedang_dikirim' then
    raise exception 'WHATSAPP_ATTEMPT_NOT_OPEN' using errcode = 'P0001';
  end if;
  update public.workflow_whatsapp_outbox
  set status = p_result,
      last_error = case when p_result = 'gagal' then btrim(p_note) else null end,
      sent_at = case when p_result = 'terkirim_manual' then now() else null end
  where id = p_outbox_id and seller_id = v_owner_id;
  insert into public.workflow_whatsapp_attempts (
    outbox_id, seller_id, actor_user_id, outcome, note
  ) values (p_outbox_id, v_owner_id, auth.uid(), p_result, nullif(btrim(p_note), ''));
  return jsonb_build_object('id', p_outbox_id, 'status', p_result);
end;
$$;

create or replace function public.workflow_retry_whatsapp(p_outbox_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_outbox public.workflow_whatsapp_outbox%rowtype;
  v_order public.public_orders%rowtype;
begin
  v_owner_id := public.workflow_owner_id();
  select * into v_outbox from public.workflow_whatsapp_outbox
  where id = p_outbox_id and seller_id = v_owner_id for update;
  if not found or v_outbox.status <> 'gagal' then
    raise exception 'WHATSAPP_RETRY_NOT_AVAILABLE' using errcode = 'P0001';
  end if;
  select * into v_order from public.public_orders
  where id = v_outbox.order_id and seller_id = v_owner_id;
  if not found or not v_order.whatsapp_opt_in
     or v_order.whatsapp !~ '^08[0-9]{8,12}$'
     or (v_outbox.to_status is not null and v_order.status <> v_outbox.to_status) then
    update public.workflow_whatsapp_outbox
    set status = 'dilewati', skip_reason = 'Persetujuan, kontak, atau status pesanan sudah berubah.'
    where id = p_outbox_id and seller_id = v_owner_id;
    return jsonb_build_object(
      'id', p_outbox_id, 'status', 'dilewati',
      'reason', 'Persetujuan, kontak, atau status pesanan sudah berubah.'
    );
  end if;
  update public.workflow_whatsapp_outbox
  set status = 'siap_dikirim', last_error = null, sent_at = null
  where id = p_outbox_id and seller_id = v_owner_id;
  insert into public.workflow_whatsapp_attempts (
    outbox_id, seller_id, actor_user_id, outcome
  ) values (p_outbox_id, v_owner_id, auth.uid(), 'kirim_ulang_disiapkan');
  return jsonb_build_object('id', p_outbox_id, 'status', 'siap_dikirim');
end;
$$;

create or replace function public.workflow_update_chat_draft_with_consent(
  p_draft_id uuid,
  p_customer_name text,
  p_whatsapp text,
  p_pickup_date date,
  p_items jsonb,
  p_note text,
  p_review_flags jsonb,
  p_whatsapp_opt_in boolean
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
  perform public.workflow_update_chat_draft(
    p_draft_id, p_customer_name, p_whatsapp, p_pickup_date,
    p_items, p_note, p_review_flags
  );
  update public.workflow_order_drafts
  set whatsapp_opt_in = coalesce(p_whatsapp_opt_in, false)
  where id = p_draft_id and seller_id = v_owner_id and status = 'perlu_ditinjau';
  return p_draft_id;
end;
$$;

create or replace function public.workflow_convert_chat_draft_with_consent(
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
  v_opt_in boolean;
  v_result jsonb;
begin
  v_owner_id := public.workflow_owner_id();
  select draft.whatsapp_opt_in into v_opt_in
  from public.workflow_order_drafts as draft
  where draft.id = p_draft_id and draft.seller_id = v_owner_id
    and draft.status = 'perlu_ditinjau'
  for update;
  if not found then
    raise exception 'CHAT_DRAFT_NOT_FOUND' using errcode = 'P0002';
  end if;
  v_result := public.workflow_convert_chat_draft(p_draft_id, p_order_id, p_status_token);
  update public.public_orders
  set whatsapp_opt_in = coalesce(v_opt_in, false)
  where id = p_order_id and status_token = p_status_token and seller_id = v_owner_id;
  if not found then
    raise exception 'CREATED_ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;
  return v_result;
end;
$$;

create or replace function public.create_public_order(
  p_id text,
  p_customer_name text,
  p_whatsapp text,
  p_pickup_date date,
  p_items jsonb,
  p_status_token text,
  p_po_id uuid,
  p_whatsapp_opt_in boolean
)
returns table (id text, status text, status_token text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query select * from public.create_public_order(
    p_id, p_customer_name, p_whatsapp, p_pickup_date,
    p_items, p_status_token, p_po_id
  );
  update public.public_orders
  set whatsapp_opt_in = coalesce(p_whatsapp_opt_in, false)
  where public_orders.id = p_id and public_orders.status_token = p_status_token;
  if not found then
    raise exception 'CREATED_ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;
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
  if exists (
    select 1 from public.public_orders as order_row
    where order_row.id = p_id and order_row.seller_id = v_owner_id
      and order_row.status = p_status
  ) then
    return query
    select order_row.id, order_row.status
    from public.public_orders as order_row
    where order_row.id = p_id and order_row.seller_id = v_owner_id;
    return;
  end if;
  raise exception 'APPROVAL_REQUIRED' using errcode = '42501';
end;
$$;

revoke all on function public.workflow_valid_order_transition(text, text) from public, anon, authenticated;
revoke all on function public.workflow_validate_order_transition() from public, anon, authenticated;
revoke all on function public.workflow_whatsapp_message(text, text, text, text, date, uuid) from public, anon, authenticated;
revoke all on function public.workflow_prepare_order_status_change(uuid, text[], text, text) from public, anon, authenticated;
revoke all on function public.workflow_prepare_po_notice(uuid, uuid, text, text, date) from public, anon, authenticated;
revoke all on function public.workflow_capture_order_status_notice() from public, anon, authenticated;
revoke all on function public.workflow_capture_po_closed_notice() from public, anon, authenticated;
revoke all on function public.workflow_list_whatsapp_approvals() from public, anon, authenticated;
revoke all on function public.workflow_list_whatsapp_outbox() from public, anon, authenticated;
revoke all on function public.workflow_list_whatsapp_events() from public, anon, authenticated;
revoke all on function public.workflow_edit_whatsapp_approval(uuid, text) from public, anon, authenticated;
revoke all on function public.workflow_decide_whatsapp_approval(uuid, text, text) from public, anon, authenticated;
revoke all on function public.workflow_start_whatsapp_attempt(uuid) from public, anon, authenticated;
revoke all on function public.workflow_record_whatsapp_result(uuid, text, text) from public, anon, authenticated;
revoke all on function public.workflow_retry_whatsapp(uuid) from public, anon, authenticated;
revoke all on function public.workflow_update_chat_draft_with_consent(uuid, text, text, date, jsonb, text, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.workflow_convert_chat_draft_with_consent(uuid, text, text) from public, anon, authenticated;
revoke all on function public.create_public_order(text, text, text, date, jsonb, text, uuid, boolean) from public, anon, authenticated;

grant execute on function public.workflow_prepare_order_status_change(uuid, text[], text, text) to authenticated;
grant execute on function public.workflow_prepare_po_notice(uuid, uuid, text, text, date) to authenticated;
grant execute on function public.workflow_list_whatsapp_approvals() to authenticated;
grant execute on function public.workflow_list_whatsapp_outbox() to authenticated;
grant execute on function public.workflow_list_whatsapp_events() to authenticated;
grant execute on function public.workflow_edit_whatsapp_approval(uuid, text) to authenticated;
grant execute on function public.workflow_decide_whatsapp_approval(uuid, text, text) to authenticated;
grant execute on function public.workflow_start_whatsapp_attempt(uuid) to authenticated;
grant execute on function public.workflow_record_whatsapp_result(uuid, text, text) to authenticated;
grant execute on function public.workflow_retry_whatsapp(uuid) to authenticated;
grant execute on function public.workflow_update_chat_draft_with_consent(uuid, text, text, date, jsonb, text, jsonb, boolean) to authenticated;
grant execute on function public.workflow_convert_chat_draft_with_consent(uuid, text, text) to authenticated;
grant execute on function public.create_public_order(text, text, text, date, jsonb, text, uuid, boolean) to anon, authenticated;
