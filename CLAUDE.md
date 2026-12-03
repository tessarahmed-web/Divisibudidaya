# CLAUDE.md — Sirtanio Divisi Budidaya

Catatan serah terima untuk Claude Code. Baca ini dulu sebelum mengubah apa pun.

## Konteks
- Repo milik atasan Lenno (`tessarahmed-web/Divisibudidaya`). Lenno collaborator. **Jangan push langsung ke `main`.** Kerjakan di branch `versi-sheets`, lalu buat PR.
- Aslinya dibuat di hosting OpenAI (Codex Sites) dengan backend Cloudflare Worker (D1 SQLite + R2) dan tidak bisa di-launch di tempat lain. Sudah dipindah ke **Google Sheets + Apps Script + Vercel** dengan tampilan dan fitur yang sama.
- Lenno lebih suka: jawaban singkat dan santai dalam Bahasa Indonesia, kode lengkap (bukan potongan), rencana didiskusikan dulu sebelum fitur baru dibangun, dan pushback jujur.

## Arsitektur
```
Browser (Vite + React, Vercel)
  app/gas-api.ts  -> membajak window.fetch untuk semua URL /api/...
                  -> POST text/plain ke GAS_URL: {action:"api", token, method, path, query, body | form}
                     (FormData + File dikirim jadi base64)
Apps Script (apps-script/Code.gs, doPost)
  -> route() -> handleRegistry / handleMonitoring / handleHarvestPayments
  -> balas {status, data}; gas-api.ts mengubahnya jadi Response biasa
Google Sheets = tabel; Google Drive = foto
```
Karena fetch dibajak, **komponen tampilan (`app/*.tsx`) masih memanggil `/api/...` seperti aslinya**. Endpoint dan bentuk JSON-nya sama persis dengan backend lama.

## File penting
- `apps-script/Code.gs`: seluruh backend. `TABLES` adalah skema (nama tab + kolom, `t` = teks, `n` = angka). Kelas `Db` adalah lapisan baca/tulis Sheets. Semua write dibungkus `LockService`.
- `app/gas-api.ts`: shim fetch, login, sesi (token di localStorage).
- `app/login-gate.tsx` + `app/login.css`: layar login ID + PIN. Gaya mengikuti token warna di `globals.css` (pine, green, lime).
- `app/config.ts`: `GAS_URL`, atau env `VITE_GAS_URL`.
- `README.md`: panduan pasang untuk manusia.

## Tab Sheets
Pengguna, Petani, Lahan, Musim Tanam, Pengamatan, Pinjaman Saprodi, Panen, Pembayaran Panen. Baris 1 berisi header kode (snake_case). Kolom teks diformat `@` supaya nomor HP, tanggal, dan jam tidak diubah Sheets. Tanggal disimpan sebagai teks `yyyy-MM-dd`.

## Aturan bisnis (wajib dijaga di Code.gs, dulunya trigger SQL)
- Pembayaran panen tidak bisa diedit atau dihapus, hanya dibatalkan (`voided_at` + `void_reason`).
- Panen yang punya pembayaran aktif: petak, berat, harga, rafaksi, karung, dan versi rafaksi terkunci. Panen yang punya riwayat pembayaran (termasuk yang sudah batal) tidak bisa dihapus.
- Pinjaman dengan riwayat potongan: petak, petani, dan jenis bayar terkunci, tidak bisa dihapus, dan saldo tidak boleh negatif.
- Hasil timbang wajib punya nomor nota + foto nota.
- Total bayar tidak boleh melebihi sisa; potongan tidak boleh melebihi sisa pinjaman; satu panen satu petani penerima.
- Rafaksi v2 (default untuk data baru): `bersih = kg - karung*1.5 - trunc((kg - karung*1.5) * q/100)`, dengan `q = max(0, hampa-6) + max(0, air-26) + cvl + hijau`. Nilai = bersih × harga. v1 hanya untuk data lama.

## Login
ID + PIN per orang, aksesnya sama semua (tidak ada beda peran). PIN polos di tab Pengguna di-hash otomatis (`h:` + sha256) saat login pertama. Token = payload base64 + HMAC (secret di Script Properties), berlaku 30 hari, dan dicek ulang ke tab Pengguna tiap request.

## Cara tes
GAS tidak bisa dijalankan lokal, jadi pakai mock Node yang menjalankan `Code.gs` dengan `vm`:
mock SpreadsheetApp/DriveApp/Utilities/LockService/PropertiesService, server yang melayani `dist/` + `POST /gas`, lalu tes Playwright lewat browser (login, CRUD, pembayaran, pembatalan, aturan penguncian). Versi sebelumnya lolos 38/38 cek.
Selalu jalankan `npx tsc --noEmit` dan `npm run build` sebelum push.

## Langkah pertama Claude Code (folder lokal belum jadi repo git)
Folder `Divisibudidaya` di laptop Lenno berisi file versi baru, tapi tanpa `.git`, dan masih ada 3 folder lama: `server/`, `scripts/`, `drizzle/`.
1. Hapus `server/`, `scripts/`, `drizzle/`. Itu backend lama yang sudah diganti `apps-script/Code.gs`.
2. Sambungkan ke GitHub tanpa menimpa file:
   ```
   git init -b main
   git remote add origin https://github.com/tessarahmed-web/Divisibudidaya.git
   git fetch origin
   git reset origin/main
   git checkout -b versi-sheets
   git add -A
   git commit -m "Pindah backend ke Google Sheets + Apps Script, tambah login ID+PIN"
   git push -u origin versi-sheets
   ```
3. `npm install`, `npx tsc --noEmit`, `npm run build` untuk memastikan semuanya lolos.
4. Tanya Lenno dulu sebelum membuat PR atau merge ke `main`.

## Status
- [x] Backend Apps Script, shim, login, build Vite standar, README.
- [ ] Langkah pertama di atas (hapus folder lama, git, push branch).
- [ ] Lenno: buat Sheets, tempel Code.gs, jalankan `setup`, deploy Web App, isi `app/config.ts`, deploy Vercel.
- [ ] Ganti PIN admin, tambah pengguna tim.
- [ ] Merge branch `versi-sheets` ke `main` setelah atasan setuju.
