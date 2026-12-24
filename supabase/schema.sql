create extension if not exists "pgcrypto";

create table if not exists penjual (
  id uuid primary key default gen_random_uuid(),
  nama_usaha text not null,
  nama_pemilik text,
  whatsapp text,
  batas_beli integer default 500000
);

create table if not exists po_period (
  id uuid primary key default gen_random_uuid(),
  penjual_id uuid references penjual(id) on delete cascade,
  nama text not null,
  tgl_mulai date not null,
  tgl_tutup date not null,
  status text not null default 'aktif',
  kapasitas_harian integer default 100
);

create table if not exists menu (
  id uuid primary key default gen_random_uuid(),
  penjual_id uuid references penjual(id) on delete cascade,
  nama text not null,
  jenis text not null default 'satuan',
  harga integer not null,
  kapasitas integer not null default 0,
  deskripsi text,
  gambar_url text
);

create table if not exists paket_komponen (
  paket_id uuid references menu(id) on delete cascade,
  menu_id uuid references menu(id) on delete cascade,
  jumlah numeric not null,
  primary key (paket_id, menu_id)
);

create table if not exists bahan (
  id uuid primary key default gen_random_uuid(),
  penjual_id uuid references penjual(id) on delete cascade,
  nama text not null,
  satuan text not null,
  pemasok_id uuid
);

create table if not exists resep (
  id uuid primary key default gen_random_uuid(),
  menu_id uuid references menu(id) on delete cascade,
  bahan_id uuid references bahan(id) on delete cascade,
  jumlah_per_satuan numeric not null
);

create table if not exists pemasok (
  id uuid primary key default gen_random_uuid(),
  penjual_id uuid references penjual(id) on delete cascade,
  nama text not null,
  kontak text
);

alter table bahan add constraint bahan_pemasok_fk foreign key (pemasok_id) references pemasok(id);

create table if not exists stok_batch (
  id uuid primary key default gen_random_uuid(),
  bahan_id uuid references bahan(id) on delete cascade,
  jumlah_sisa numeric not null,
  tanggal_masuk date not null,
  tanggal_kedaluwarsa date
);

create table if not exists pesanan (
  id uuid primary key default gen_random_uuid(),
  po_id uuid references po_period(id) on delete cascade,
  nama_pembeli text not null,
  whatsapp text not null,
  tanggal_ambil date not null,
  status text not null default 'draft',
  sumber text not null default 'publik',
  status_token text not null unique default encode(gen_random_bytes(24),'hex'),
  teks_asli text
);

create table if not exists pesanan_item (
  id uuid primary key default gen_random_uuid(),
  pesanan_id uuid references pesanan(id) on delete cascade,
  menu_id uuid references menu(id),
  jumlah numeric not null
);

create table if not exists approval (
  id uuid primary key default gen_random_uuid(),
  agent_run_id uuid,
  nama_tool text not null,
  argumen jsonb not null,
  status text not null default 'menunggu',
  keputusan text
);

create table if not exists agent_run (
  id uuid primary key default gen_random_uuid(),
  penjual_id uuid references penjual(id),
  instruksi text not null,
  rencana jsonb,
  status text not null default 'berjalan'
);

create table if not exists agent_action (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references agent_run(id) on delete cascade,
  nama_tool text not null,
  args jsonb,
  output jsonb,
  tingkat integer not null,
  status text not null
);

create table if not exists log_aktivitas (
  id uuid primary key default gen_random_uuid(),
  penjual_id uuid,
  aktor text not null,
  aksi text not null,
  detail jsonb,
  dibuat_pada timestamptz default now()
);
