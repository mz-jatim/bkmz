# BKMZ Jakarta — Badan Kerjasama Majelis Zikir
Yayasan Abdul Khalik Fajduani. Beranda, Al-Qur'an EQuran.id (teks, latin, terjemahan, tafsir, murotal), doa, sebaran & mikroweb MZ, dashboard TV tiap MZ (`#/mz/<id>/tv`) seperti TV masjid, MZ terdekat + petunjuk arah dari titik koordinat, jadwal wirid/itikaf/pelatihan, jadwal shalat GPS, 7 NDY. Bisa diinstal sebagai PWA di HP dan dibuka di TV Android.

## Upload ke GitHub Pages
1. Upload SEMUA isi folder ini ke repository `bkmz` (termasuk folder `.github`).
2. Settings -> Pages -> Source: **GitHub Actions**.
3. Tab Actions hijau -> tayang di `https://mz-jatim.github.io/bkmz/`.
Link dashboard tiap MZ: `https://mz-jatim.github.io/bkmz/#/mz/1/tv` (angka = id MZ).
Mode pengelola: tambahkan `?admin=1` sebelum tanda `#`, contoh `.../bkmz/?admin=1#/`.

## Pilih backend (public/config.js)
Isi salah satu, lalu commit. Kosong semua = data hanya di browser masing-masing.

### A. Google Apps Script (Spreadsheet + Drive)
1. script.google.com -> proyek baru -> tempel isi `gas/Code.gs`.
2. Project Settings -> Script Properties: `ADMIN_TOKEN` = kata sandi pengelola.
3. Deploy -> Web app, Execute as **Me**, akses **Anyone**. Salin URL `/exec`.
4. Di `public/config.js` isi `GAS_URL` dan `GAS_ADMIN_TOKEN` (sama dengan langkah 2).
Spreadsheet "BKMZ Database" dan folder Drive "BKMZ Foto MZ" dibuat otomatis.
Foto MZ tersimpan di Drive dan tampil dari sana.

### B. Supabase
1. supabase.com -> proyek baru -> SQL Editor -> jalankan `supabase/schema.sql`.
2. Settings -> API: salin Project URL dan anon key.
3. Di `public/config.js` isi `SUPABASE_URL` dan `SUPABASE_ANON_KEY`.
Foto tersimpan di Storage bucket `mz-photos`.

## Catatan
Identitas pemilik MZ memakai kunci acak di browser pendaftar (owner_key).
Pendaftaran dari browser lain dianggap MZ baru. Untuk login sungguhan,
tahap berikutnya memakai Supabase Auth atau Google Sign-In.
Lokal: `npm install` lalu `npm run dev`.
