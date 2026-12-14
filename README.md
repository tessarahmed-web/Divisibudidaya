# Sirtanio — Divisi Budidaya

Pendataan petani mitra, lahan, musim tanam, kondisi lahan, pinjaman saprodi, panen, dan pembayaran panen.

- **Tampilan:** Vite + React, di-deploy ke Vercel.
- **Data:** Google Sheets (satu tab per jenis data).
- **Foto:** Google Drive (folder `Sirtanio Budidaya - Foto`, otomatis dibuat).
- **Penghubung:** Google Apps Script (`apps-script/Code.gs`).
- **Login:** ID + PIN per orang, diatur di tab `Pengguna`.

## Pasang pertama kali

### 1. Google Sheets + Apps Script
1. Buat Google Sheets baru, misalnya `Sirtanio Budidaya - Data`.
2. Buka **Ekstensi > Apps Script**. Hapus isi `Code.gs`, lalu tempel seluruh isi `apps-script/Code.gs`.
3. Simpan. Pilih fungsi `setup` di toolbar lalu klik **Jalankan**, dan izinkan akses yang diminta.
   Ini membuat semua tab, folder foto di Drive, dan pengguna awal **ID `admin` / PIN `1234`**.
4. Klik **Deploy > Deployment baru > Aplikasi web**:
   - Jalankan sebagai: **Saya**
   - Yang memiliki akses: **Siapa saja**
5. Salin URL yang berakhiran `/exec`.

### 2. Tampilan di Vercel
1. Tempel URL tadi ke `app/config.ts` (ganti `TEMPEL_URL_APPS_SCRIPT_DI_SINI`), atau isi Environment Variable `VITE_GAS_URL` di Vercel.
2. Push ke GitHub, lalu import repo ke Vercel. Vercel otomatis mengenali Vite (build `npm run build`, output `dist`).

## Mengatur pengguna
Di tab `Pengguna`, satu baris untuk satu orang:

| id | nama | pin | aktif |
|---|---|---|---|
| budi | Budi Santoso | 4821 | ya |

- Ketik PIN biasa. Setelah orang itu login pertama kali, PIN otomatis berubah jadi kode acak (`h:...`) supaya tidak terbaca.
- Lupa PIN? Hapus kodenya, ketik PIN baru.
- Nonaktifkan seseorang dengan mengisi `aktif` = `tidak`. Sesinya langsung putus.
- **Segera ganti PIN `admin`.**

## Penting
- **Jangan beri akses edit ke file Sheets selain admin.** Aturan pengaman, misalnya pembayaran tidak bisa diedit dan hanya bisa dibatalkan, atau panen yang sudah dibayar tidak bisa dihapus, hanya berlaku lewat web. Siapa pun yang punya akses edit bisa mengubah sheet langsung.
- Jangan ubah nama tab atau judul kolom di baris pertama. Kolom tambahan di sebelah kanan boleh.
- Foto di Drive bisa dibuka oleh siapa pun yang punya link-nya, supaya bisa tampil di web.
- Kalau `Code.gs` diubah: **Deploy > Kelola deployment > edit (ikon pensil) > Versi baru**. Jangan bikin deployment baru, karena URL-nya akan berubah.

## Memperbarui sistem yang sudah berjalan

1. Cadangkan spreadsheet dan kode Apps Script aktif. Bandingkan perubahan lokal di editor dengan `apps-script/Code.gs` sebelum memperbaruinya.
2. Pasang kode integrasi di proyek Apps Script yang terikat ke spreadsheet lama. Pilih **Deploy > Kelola deployment > Edit > Versi baru > Deploy**. Pertahankan URL yang sama. Tidak perlu menjalankan setup ulang.
3. Buka URL `/exec` dan periksa bahwa respons berisi `"schemaVersion":2`. Kolom tambahan dibuat otomatis pada tab Musim Tanam, Pengamatan, dan Pinjaman Saprodi saat diakses.
4. Uji login dan pembacaan data di pratinjau sebelum merilis ke Vercel. Aplikasi baru menunggu monitoring versi 2 sebelum mengizinkan penyimpanan. Uji tulis menggunakan salinan data dan deployment terpisah.

Jalankan `node --test apps-script/integration.test.mjs` untuk menguji logika Apps Script dengan data simulasi.

## Jalankan di laptop
```
npm install
npm run dev
```
Isi `app/config.ts` dengan URL Apps Script dulu.
