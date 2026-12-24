# Autentikasi, provisioning Super Admin, dan Activity Log

## Variabel lingkungan

Netlify Functions memerlukan `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_AUTHORIZED_PARTY`, dan `DATABASE_URL`, selain tiga variabel Google Sheets yang sudah dipakai aplikasi. Secret hanya disimpan di environment yang sesuai dan jangan dimasukkan ke repository.

## Provisioning Super Admin pertama

Dipilih skrip administratif lokal, bukan endpoint. Skrip memerlukan akses pemilik ke secret Clerk dan database Neon, meminta pemilik mengetik ulang Clerk User ID, memeriksa ID tersebut ke Clerk API (termasuk email utama dan status akun), kemudian menggunakan transaksi PostgreSQL dan advisory lock. Hanya bila belum ada Super Admin dan belum ada profil target, skrip membuat profil `super_admin` aktif. Unique partial index pada skema mencegah dua Super Admin. Retry untuk akun yang sama menjadi no-op; akun lain atau profil target yang sudah ada ditolak. Skrip tidak memakai `SUPER_ADMIN_CLERK_USER_ID`.

Metode ini menghindari jalur elevasi publik. Konsekuensinya, pemilik harus menjalankan perintah dari terminal tepercaya yang memiliki akses jaringan dan kredensial; skrip tidak boleh dijalankan di CI umum atau dibagikan kepada operator.

1. Review `netlify/functions/_shared/migrations/001_auth_and_activity.sql` lalu terapkan secara manual pada database yang dipilih. File tersebut masih draft dan **belum dijalankan** oleh implementasi ini. Terapkan pada database pengujian lebih dulu.
2. Buat file lokal `.env.bootstrap` (diabaikan Git) berisi `CLERK_SECRET_KEY` dan `DATABASE_URL`. Gunakan kredensial administratif yang sesuai dan hapus file setelah selesai.
3. Pastikan target Clerk User ID dari dashboard Clerk secara independen, lalu jalankan dari terminal interaktif:

   ```powershell
   node --env-file=.env.bootstrap scripts/provision-super-admin.js --clerk-user-id user_XXXXXXXX
   ```

   Ketik ulang ID saat diminta. Proses menolak terminal non-interaktif dan tidak menerima ID konfirmasi yang berbeda.
4. Verifikasi hasil dengan query baca saja:

   ```sql
   SELECT clerk_user_id, role, is_active FROM users WHERE clerk_user_id = 'user_XXXXXXXX';
   SELECT clerk_user_id, is_active FROM users WHERE role = 'super_admin';
   ```

5. Jika ID salah, hentikan penggunaan akun tersebut dan nonaktifkan profil dengan operasi terkontrol berikut setelah memastikan ID-nya:

   ```sql
   BEGIN;
   UPDATE users SET is_active = FALSE, updated_at = clock_timestamp()
   WHERE clerk_user_id = 'user_XXXXXXXX' AND role = 'super_admin';
   COMMIT;
   ```

   Tindakan ini tidak menghapus log dan tidak otomatis mengangkat pengganti. Setelah investigasi, pemilik dapat menurunkan role akun salah lalu menjalankan prosedur provisioning untuk target benar. Jangan mengedit role tanpa memeriksa constraint unik dan identitas target.

Public sign-up Clerk sebaiknya dimatikan dan akun diundang secara administratif. Skrip ini hanya memeriksa identitas yang diberikan; pemilik tetap bertanggung jawab memastikan ID yang diketik memang milik orang yang dimaksud.

## Activity Log

API `/.netlify/functions/activity-log` hanya menerima GET dengan permission `activity:read`, yang diberikan kepada Super Admin dan Admin. Log mengambil actor ID dan role dari middleware Clerk-verifikasi + profil aktif Neon. Browser tidak dapat menentukan actor atau role.

Perubahan Raw Data membuat record `pending` di Neon sebelum menyimpan ke Google Sheets. Jika insert audit gagal, perubahan Sheet tidak dilakukan. Setelah Sheet berhasil ditulis, record menjadi `succeeded`; jika finalisasi log gagal, API mengembalikan kegagalan dan record pending tetap terlihat untuk rekonsiliasi. Jika hasil penyimpanan Sheet tidak pasti, record ditandai `needs_review` dan pengulangan dengan key sama ditahan agar operator tidak menutupi hasil yang ambigu. Metadata hanya berisi nama kolom berubah dan nomor baris Sheet. Request menggunakan `Idempotency-Key`.

Login yang berhasil dicatat satu kali per Clerk session saat `/me` dimuat. Karena pencatatan login memerlukan Neon, `/me` mengembalikan 503 jika log gagal; autentikasi Clerk sendiri tetap tidak dibatalkan. Aktivitas lain dapat ditambahkan pada endpoint operasional berikutnya dengan pola audit yang sama.

## Pengembangan lokal

Gunakan Node.js 20.9 atau lebih baru. `.env` dan `.env.*` diabaikan Git kecuali `.env.example`. Jalankan `npm test` untuk pengujian mock; tidak memerlukan kredensial produksi. Pengujian ini tidak menjalankan migration atau mengubah layanan eksternal.
