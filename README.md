# PO-Pintar

Aplikasi web untuk pengelolaan pesanan pre-order UMKM dengan agen AI dan persetujuan manusia.

## Menjalankan

```bash
npm install
cp .env.example .env.local
npm run dev
```

Jalankan berurutan `supabase/schema.sql`, `supabase/public_orders.sql`, `supabase/inventory.sql`, `supabase/workflow.sql`, `supabase/whatsapp_notifications.sql`, `supabase/dashboard_improvements.sql`, lalu `supabase/payment_proofs.sql` pada Supabase SQL Editor. Migrasi bukti pembayaran menambahkan penyimpanan privat, unggahan gambar melalui tautan token pesanan, dan pemeriksaan manual penjual. Pra-penyaringan Gemini hanya menilai tampilan gambar; AI tidak memverifikasi transaksi atau penerimaan dana. Migrasi WhatsApp menambahkan persetujuan opt-in, transisi status tervalidasi, antrean pesan, catatan hasil kirim manual, dan retry. Migrasi dashboard mendukung periode PO yang bertumpang tindih serta arsip lunak pesanan. Workflow menambahkan log agen, draf chat, resep, katalog produk, periode PO, serta antrean persetujuan. Penjual mengatur tanggal dan kapasitas PO pada Menu dan Produk; halaman pembeli menampilkan periode aktif, nama usaha, katalog, dan kuota yang sesuai dengan periode pilihan.

Isi `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, dan `GEMINI_API_KEY` pada `.env.local` untuk pengembangan lokal. `GEMINI_API_KEY` hanya digunakan server-side. Aplikasi tidak memerlukan service-role key. Untuk produksi, tambahkan variabel yang sama pada pengaturan Environment Variables Vercel.

## Alur agen dan persetujuan

1. Penjual bisa menempelkan chat di halaman AI Agent; agen menyimpan hasilnya sebagai draf, bukan pesanan terkonfirmasi.
2. Tinjau dan koreksi draf di halaman Pesanan. Draf baru menjadi pesanan publik setelah data lengkap dan kuota tersedia.
3. Konfirmasi pesanan, pengadaan, penerimaan barang, dan penutupan PO masuk ke halaman Persetujuan. Perubahan dijalankan oleh database hanya setelah disetujui dan statusnya divalidasi ulang.
4. Atur resep per menu di Resep dan Bahan serta saldo batch di Stok Bahan. Kebutuhan bahan dan kekurangan stok dihitung oleh kode aplikasi.
5. Persetujuan kabar WhatsApp harus diberikan pembeli. Pesan hanya dibuka melalui WhatsApp click-to-chat; penjual mengirimnya sendiri lalu mencatat hasilnya. Tidak ada WhatsApp Business API atau pengiriman otomatis.

## Login Google penjual

1. Isi `NEXT_PUBLIC_SUPABASE_URL` dan `NEXT_PUBLIC_SUPABASE_ANON_KEY` pada `.env.local`.
2. Aktifkan Google provider di Supabase Authentication > Providers. Login email mengirim tautan sekali pakai melalui provider Email Supabase.
3. Tambahkan URL callback berikut pada Supabase Authentication > URL Configuration > Redirect URLs:
   - `http://localhost:3000/auth/callback`
   - URL produksi: `https://domain-vercel-anda/auth/callback`
4. Untuk login Google, tambahkan URL callback Supabase pada konfigurasi OAuth Google.
5. Restart server pengembangan.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Penyimpanan pesanan

Pesanan publik disimpan permanen di Supabase; halaman status hanya menampilkan data untuk token yang benar. Dashboard penjual mengirim sesi terverifikasi untuk membaca pesanan. Konfirmasi tidak mengubah status secara langsung; tindakan tersebut harus melalui persetujuan penjual.

## Bukti pembayaran QRIS

Pembeli mengunggah bukti gambar dari halaman status pesanan menggunakan token privat. Gambar disimpan dalam bucket Supabase Storage privat; dashboard membuat tautan bertanda tangan yang berlaku 10 menit untuk penjual. Penjual harus memeriksa transaksi secara manual sebelum menandai bukti sudah diperiksa. Jika Gemini tidak tersedia, bukti tetap dapat dikirim dan berstatus perlu ditinjau manual. Atur `GEMINI_API_KEY` di environment server Vercel untuk mengaktifkan pra-penyaringan gambar; kunci API tidak boleh dikirim ke browser.
