# Pokeran — Indeks Dokumen Perencanaan

Rencana dipecah agar setiap bagian dapat ditinjau dan diperbarui terpisah sebelum implementasi.

## Dokumen
1. [01 — Ruang lingkup dan aturan permainan](./pokeran-01-aturan.md) — aturan kartu, kombinasi, bom, giliran, warisan, dan hasil ronde.
2. [02 — Alur pemain dan room](./pokeran-02-alur.md) — membuat room, kursi, ronde, aksi, koneksi, undangan melalui link, dan penutupan room.
3. [03 — Skema data dan state](./pokeran-03-skema.md) — entitas room/pemain/kartu/ronde serta state publik-pribadi.
4. [04 — Arsitektur dan protokol realtime](./pokeran-04-arsitektur-realtime.md) — struktur aplikasi, event WebSocket, validasi, privasi, dan timer.
5. [05 — Rancangan UI/UX](./pokeran-05-ui-ux.md) — layar, komponen, perilaku desktop/mobile, undangan room, aksesibilitas, dan performa.
6. [06 — Tahapan implementasi dan verifikasi](./pokeran-06-eksekusi.md) — urutan pengerjaan, target berkas, test, dan kriteria selesai.
7. [07 — Pertanyaan yang belum terjawab](./pokeran-07-keputusan-terbuka.md) — satu-satunya tempat mencatat pertanyaan yang masih menunggu jawaban.

## Cara memperbarui rencana
- Aturan dan alur final dicatat di `01` dan `02` tanpa menyimpan jejak Q&A.
- Semua pertanyaan yang belum dijawab dicatat hanya di `07`.
- Setelah jawaban baru diberikan, pindahkan keputusan final ke `01`/`02`, selaraskan `03`–`06`, lalu hapus pertanyaan tersebut dari `07`.

## Konteks teknis
Rekomendasi stack: React + Vite, Bun + Elysia, WebSocket, dan paket bersama untuk model/aturan game. Room MVP disimpan in-memory; server menjadi sumber kebenaran. Persistensi, akun, chat, dan histori lintas-room berada di luar MVP.
