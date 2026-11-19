# 04 — Arsitektur dan Protokol Realtime

## Stack dan batas MVP
- Frontend: React + Vite + TypeScript; CSS ringan, tanpa game engine. Vite bind `0.0.0.0` untuk dev LAN.
- Backend: Bun + Elysia + TypeScript; WebSocket native Elysia bind `0.0.0.0` untuk dev LAN.
- WebSocket client default memakai `window.location.hostname` dan skema `ws`/`wss`; `VITE_WS_HOST`/`VITE_WS_PORT` dapat override.
- `packages/game`: tipe domain, pembentukan deck, evaluator aksi, dan transisi state murni yang diuji terpisah.
- State room/game in-memory dengan server sebagai otoritas tunggal. Restart server mengakhiri room aktif; state room tidak dipersistenkan.
- SQLite digunakan untuk menyimpan hasil ronde dan leaderboard per room.

## Struktur repository
- `apps/server`: HTTP/WebSocket, lifecycle room, scheduler giliran/timer, validasi aksi dan state per koneksi.
- `apps/web`: lobby, room UI, pengelolaan socket, state client dan rendering.
- `packages/game`: model dan aturan game yang tidak bergantung pada UI/socket.
- `apps/server` atau paket data server memiliki modul SQLite/migrasi untuk catatan hasil ronde dan leaderboard.

## Prinsip protokol
- Pesan JSON bertipe, misalnya `{ type, requestId, payload }`; validasi schema pada setiap pesan masuk.
- Aksi klien mengirim intent: `listRooms`, `createRoom`, `joinRoom` (kode room + nama; auto-seat), `renameRoom`, `updateRoomSettings`, `shuffleAndStartRound`, `playCards`, `pass`, `getRoomLeaderboard`, `reconnect`, `closeRoom`.
- Invite link adalah URL klien berbentuk `/?room=<joinCode>`; membuka link hanya mengisi konteks room, bukan mengirim join sebelum nama diisi dan tombol Masuk ditekan.
- Join memeriksa kapasitas dan status room secara atomik. Gunakan kode error `ROOM_FULL` atau `ROOM_UNAVAILABLE`; join gagal tidak membuat player atau mengikat seat.
- `updateRoomSettings` hanya untuk host dan mencakup deck (1–60), kursi (2–50), batas idle (default 10 detik), dan `loseOnLastCardTwo` (default aktif).
- Nama room dibuat dengan format `pokeran-###`; host dapat menggantinya.
- `shuffleAndStartRound` diizinkan untuk host pada ronde pertama; ronde berikutnya untuk pemain kalah. Jika pemain kalah offline, host baru yang dipilih acak mengambil alih.
- Event server mencakup `roomList`, `roomSnapshot`, `actionAccepted`, `actionRejected`, `roundStarted`, `roundEnded`, `inheritanceStarted`, `inheritanceExpired`, `turnTimeout`, `hostChanged`, `playerConnectionChanged`, `roomLeaderboard`, `roomClosed`.
- Saat ronde selesai, hasil dicatat ke SQLite; endpoint/event leaderboard hanya mengembalikan data yang terkait room tersebut.
- Semua aksi memvalidasi identitas/izin, room aktif, status pemain, giliran, kepemilikan kartu, bentuk/jumlah kombinasi, dan batas konfigurasi.
- Gunakan revision/sequence number dan `requestId` untuk menolak event usang serta membuat retry idempoten.

## Otoritas aturan
- Server menentukan shuffle, pembagian, pemilik 3♠, penguncian rank 3 di hand, giliran, timer, peringkat, dan hasil ronde.
- Kapasitas kursi (2–50) dihitung dari jumlah kartu sebelum kartu rank 3 dikunci. Jumlah deck 1–60; jumlah kartu tiap pemain boleh berbeda.
- Jika hand pemain hanya berisi kartu rank 3 terkunci, server mencatat pemenang otomatis dan pemain lain tetap melanjutkan ronde.
- Run normal minimal tiga rank harus berurutan dan satu suit. Respons normal harus memiliki bentuk dan jumlah sama dengan kombinasi aktif serta lebih tinggi; lead baru mengizinkan bentuk/jumlah baru; bom adalah pengecualian untuk membalas 2.
- Server menerapkan opsi kalah jika 2 dimainkan sebagai kartu terakhir; default aktif. Pembuangan rank 3 tidak memengaruhi ranking hasil.

## Pengiriman state dan keamanan
- Broadcast hanya public snapshot, log, jumlah kartu, giliran/deadline, status koneksi, dan hasil kepada anggota room termasuk spectator.
- Kirim tangan hanya kepada pemilik. Reconnect yang sah ketika ronde berjalan mengembalikan tangan sendiri dan state terkini, tanpa mengulang giliran yang sudah dilewati.
- Simpan reconnect token di server dan jangan masukkan ke broadcast/log.
- Serialisasi perubahan per room agar aksi bersamaan tidak lolos pada state yang sama.
- Batasi ukuran payload, validasi schema, tolak event tidak dikenal, dan periksa otorisasi host/pemain pengocok.
- Query leaderboard dibatasi menurut `roomId`; jangan mengekspos hasil room lain melalui permintaan room saat ini.

## Giliran, koneksi, dan timer
- Saat disconnect, tandai offline dan pertahankan kartu. Ketika giliran tiba, server melewati pemain offline.
- Saat host offline, transfer hak host kepada satu pemain online yang dipilih acak dan siarkan `hostChanged`.
- Idle timeout (default 10 detik) berjalan sejak pemain mendapat giliran dan belum bertindak. Server melewati giliran saat tenggat habis (dianggap skip/pass); countdown client hanya informasi.
- Disconnect saat giliran berjalan memperlakukan pemain sebagai skip/pass; kartu tetap miliknya sampai ronde selesai.
- Reconnect mengautentikasi identitas dan kursi lewat `playerId`+`reconnectToken`; pemain kembali mendapat kursi dan tangan tanpa memundurkan giliran yang telah dilewati.
- Timer warisan 5 detik dimulai saat pemain menghabiskan kartu. Jika tidak ada respons lebih tinggi, berikan lead ke pemain aktif berikutnya yang online. Respons lebih tinggi membatalkan timer warisan.
- Idle timeout dan timer warisan adalah state/timer berbeda dengan pemicu masing-masing.
- Penutupan oleh host langsung menutup room aktif, membatalkan timer, mengirim `roomClosed`, dan menutup koneksi. Riwayat leaderboard SQLite mengikuti retensi yang ditentukan kebijakan data.

## Persistensi
- State room/game aktif bersifat in-memory dan hilang saat server restart.
- SQLite menyimpan hasil ronde dan leaderboard per room, termasuk setelah room ditutup. Jangan menyimpan tangan/kartu privat sebagai bagian leaderboard.
