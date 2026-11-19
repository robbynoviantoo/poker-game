# 06 — Tahapan Implementasi dan Verifikasi

## Tujuan
Urutan implementasi mengikuti aturan final pada dokumen 01 dan alur pada dokumen 02. Dokumen 07 menjadi satu-satunya daftar pertanyaan yang belum mendapat keputusan.

## Tahap A — Kunci kontrak domain
- Pindahkan jawaban final dari dokumen 07 ke dokumen 01/02, lalu hapus pertanyaan yang sudah selesai dari 07.
- Pastikan batas deck, kartu rank 3 terkunci, kemenangan otomatis, room list/auto-seat, nama room, dan statistik leaderboard sudah ditentukan.
- Kriteria selesai: setiap aksi, timeout, disconnect/reconnect, pembagian, dan kondisi akhir memiliki transisi state pasti.

## Tahap B — Bootstrap workspace
- Siapkan Bun workspace: `apps/server`, `apps/web`, `packages/game`.
- Konfigurasikan TypeScript, Vite, Elysia, SQLite/migrasi, script dev/test/typecheck/build, dan README.
- Kriteria selesai: server/web berjalan lokal, dapat diakses melalui IPv4 LAN, WebSocket memakai host browser yang sama, dan koneksi SQLite/migrasi dasar teruji.

## Tahap C — Engine aturan murni
- Implementasikan 1–60 deck dengan satu deck sumber rank 3, shuffle, kapasitas 2–50 dihitung sebelum penguncian kartu 3, pembagian, pemilik 3♠, lalu lock rank 3 tanpa mengubah ranking.
- Implementasikan auto-win untuk pemain yang hand-nya hanya berisi kartu 3 terkunci; pemain lain tetap melanjutkan ronde.
- Implementasikan respons normal dengan bentuk/jumlah sama, run satu suit, dan rank lebih tinggi; lead baru boleh memilih bentuk baru; implementasikan bom terhadap 2.
- Implementasikan opsi host `loseOnLastCardTwo` (default aktif), hasil ronde, pass, dan giliran baru.
- Implementasikan giliran online/offline, idle timeout configurable (default 10 detik), reconnect, host failover acak, dan warisan 5 detik sebagai timer terpisah.
- Kriteria selesai: unit test deterministik mencakup aturan dan edge case domain.

## Tahap D — Backend room realtime dan leaderboard
- Implementasikan create/join dari room list dan invite link `/?room=<joinCode>`, nama wajib sebelum join, auto-seat berurutan, error room penuh/tidak tersedia, nama room unik `pokeran-###`, konfigurasi host, hak shuffle/start, host failover, reconnect/disconnect, snapshot privat/publik, timeout, warisan, dan close room.
- Buat skema/migrasi SQLite untuk hasil per ronde dan agregasi jumlah menang/kalah per pemain; sediakan pembacaan leaderboard yang terisolasi per room.
- Jangan menyimpan tangan/kartu privat atau state room aktif ke SQLite.
- Test integrasi multi-client, privasi tangan, batas kursi/deck, room list, invite link dengan nama wajib, room penuh/tidak tersedia, join bersamaan untuk kursi terakhir, link share host/non-host, aksi invalid/serentak, offline skip, reconnect, timer, host failover, leaderboard, serta penutupan room.
- Kriteria selesai: server otoritatif, data leaderboard persisten, dan setiap klien hanya menerima kartu miliknya sendiri.

## Tahap E — Frontend playable MVP
- Implementasikan lobby/configuration, join dengan nama pemain, kursi, meja, kartu, play/pass, hasil termasuk auto-win, countdown idle/warisan, spectator, reconnect, flow shuffle-start, host failover, leaderboard room, dan room close.
- Tampilkan validasi, error/loading, status koneksi, perubahan host, dan hasil leaderboard.
- Kriteria selesai: beberapa browser dapat menyelesaikan ronde, melanjutkan ronde berikutnya, melihat leaderboard room, dan host menutup room.

## Tahap F — Hardening
- Uji batas deck/kursi, distribusi tangan tidak rata, kartu 3 terkunci dan ranking, auto-win kartu 3-only, run satu suit, room list/auto-seat, input number kosong/default 0, respons jenis/jumlah sama, bom, 2 terakhir dengan toggle on/off, host offline, timer idle/warisan, reconnect, localStorage sesi, skip saat idle/offline, lead/response mode, sort tangan, minimum 2 pemain, leaderboard SQLite menang/kalah, dan close room.
- Jalankan seluruh test, typecheck, build, migrasi pada database kosong, serta pemeriksaan manual desktop/mobile dan akses dua perangkat pada jaringan LAN.
- Kriteria selesai: seluruh test lulus dan dokumen implementasi mengikuti keputusan final.

## Target berkas implementasi
- Workspace root: `package.json` dan konfigurasi tooling.
- `packages/game/src/types.ts`, `rules.ts`, dan test domain.
- `apps/server/src/index.ts`, `rooms.ts`, `protocol.ts`, modul SQLite/migrations, dan test WebSocket/room/data.
- `apps/web/src/App.tsx`, komponen, client WebSocket dan stylesheet.
- `README.md` dengan setup Bun, SQLite, alur room, dan batasan MVP.

## Verifikasi minimum
Unit test domain; integrasi WebSocket multi-klien; test isolasi private hand; simulasi clock untuk timer idle/warisan; test persistensi dan query leaderboard; typecheck, test workspace, build web/server; uji manual reconnect, host failover, auto-win, dan beberapa ronde.
