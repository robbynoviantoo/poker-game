# 03 — Skema Data dan State

## Tujuan
Menjabarkan data minimum sesuai aturan final pada dokumen 01 dan alur pada dokumen 02.

## Entitas inti

### Room
- `id`, `joinCode`, `displayName` (default `pokeran-` + tiga angka acak)
- `hostPlayerId`, `status` (`lobby | inRound | betweenRounds | closed`)
- `settings`: `deckCount` (1–60), `seatCount` (2–50), `idleTimeoutSeconds` (default 10), `loseOnLastCardTwo` (default true)
- `seats`: nomor kursi stabil dan pemiliknya
- `round`: state ronde aktif atau null
- `createdAt`, `closedAt`

### Player/Seat
- `playerId`, `seatCode` (`01`–`50`), `displayName` (diisi saat join)
- `connectionStatus` (`online | offline`)
- `roundStatus` (`waiting | active | finished | lost | spectator | skipped | autoWinner`)
- `reconnectToken` (rahasia; tidak pernah disiarkan)
- `hand` (server-private; kosong jika pemain tidak menerima kartu ronde itu)
- Hak host direferensikan lewat `hostPlayerId`; saat host offline dipindahkan acak ke pemain online.

### Card
- `cardId`, `deckIndex`, `rank`, `suit`
- Kartu rank 3 hanya dibuat dari satu deck; deck tambahan tidak menambahkan kartu rank 3.
- Kartu rank 3 tetap berada di hand dengan `playable: false` setelah penentuan pemilik 3♠. Kartu tersebut tidak memengaruhi hasil ronde dan tidak dapat dimainkan.

### Round
- `roundNumber`, `phase` (`dealing | playing | inheritance | complete`)
- `handsByPlayerId` (server-only)
- `activePlayerId`, `openingPlayerId`, `leadPlayerId` (pemain yang memegang lead saat ini), `turnMode` (`lead | respond | null`), `shuffleOwnerId`
- `lastPlay`: pemain, kartu, bentuk, nilai kekuatan, timestamp
- `passedPlayerIds`, `finishedOrder`, `autoWinnerIds`, `loserPlayerId`, `bombedPlayerIds`
- `discardedCards` tidak memuat kartu rank 3; kartu tersebut tetap berada di hand dengan `playable: false`.
- `turnDeadline`, `inheritanceDeadline` (waktu absolut; timer hanya di server)
- `eventLog` (aksi publik tanpa tangan tersembunyi)

### Room leaderboard
- SQLite menyimpan hasil ronde dan agregat per pemain dalam room, terpisah dari state room yang tetap in-memory.
- Data minimum konseptual: `roomId`, `playerId`, `roundNumber`, `placement`, `resultReason`, `recordedAt`.
- Leaderboard hanya mengagregasi jumlah menang dan kalah per pemain dalam room.

## Hasil dan status pemain
- Pemain yang seluruh hand-nya berupa kartu rank 3 terkunci langsung dicatat sebagai pemenang otomatis (`autoWinnerIds`); pemain lain tetap melanjutkan ronde.
- Pemain yang habis kartu selama permainan masuk `finishedOrder` dan menjadi spectator sampai ronde selesai.
- Pemain yang memainkan 2 lalu dibom ditandai kalah dan ditempatkan paling akhir.
- Jika `loseOnLastCardTwo` aktif, pemain yang mengeluarkan 2 sebagai kartu terakhir langsung kalah dan ditempatkan paling akhir.
- Jika hanya satu pemain aktif tersisa dengan kartu, pemain itu juga kalah dan ditempatkan paling akhir.
- `loserPlayerId` adalah pemain yang melakukan shuffle/start ronde berikutnya jika online; jika offline, hak host diberikan secara acak kepada pemain online.

## State publik dan privat
- Publik: kode/nama room, pengaturan relevan, seat code, nama/status koneksi, jumlah kartu tersisa, giliran/deadline, permainan terakhir, pass, urutan hasil, discard publik, status warisan, dan log aksi.
- Privat per pemain: tangan pemain tersebut dan credential reconnect. Kartu/token pemain lain tidak masuk payload publik.
- Bentuk snapshot per koneksi dengan fungsi seperti `toClientState(room, playerId)`. Reconnect saat ronde berjalan mengembalikan tangan pemilik dan state terkini tanpa memundurkan giliran.

## Status koneksi, giliran, dan pembagian
- Pisahkan status koneksi (`online/offline`) dari status ronde. Reconnect tidak menghapus hasil atau mengulang giliran yang telah dilewati.
- Pemain offline dilewati saat gilirannya; kartu tetap dimiliki hingga ronde selesai.
- Pemain yang kembali ketika masih ada lebih dari satu pemain aktif dapat bermain sesuai giliran terkini.
- Kursi maksimum 50; minimum 2 pemain online diperlukan untuk memulai ronde; kapasitas deck dihitung dari total kartu sebelum kartu rank 3 dikunci.
- Jumlah deck 1–60; satu deck saja menyumbang rank 3. Semua kartu dibagikan kepada pemain eligible dan tangan boleh berbeda jumlah.
- Pemain dengan seluruh hand berupa kartu rank 3 terkunci diberi status `autoWinner`; pemain lain tetap melanjutkan ronde.

## Timeout dan warisan
- `idleTimeoutSeconds` ditetapkan host dengan nilai default 10 detik. Timer ini berlaku saat pemain memiliki giliran dan belum bertindak; expiry memicu skip/pass pemain tersebut.
- Giliran offline saat giliran tiba dianggap skip/pass; kartu tetap miliknya. Bila seluruh pemain lain yang giliran respons telah skip, lead kembali ke pemain yang memegang lead.
- Sesi lokal disimpan di `localStorage` (`room`, `playerId`, `playerName`, `reconnectToken`); reconnect mengembalikan kursi dan state room bila room masih ada dan sesi valid. Room penuh tidak menghalangi reconnect sesi yang sudah terdaftar.
- Kartu di tangan diurutkan berdasarkan rank (urutan kekuatan) lalu suit saat ditampilkan ke pemain.
- Warisan adalah timer terpisah 5 detik yang dimulai setelah pemain menghabiskan kartu dengan play terakhir yang masih dapat direspons.
- Jika tidak ada respons lebih tinggi selama warisan, lead berpindah ke pemain aktif berikutnya yang online. Respons lebih tinggi membatalkan timer warisan.
- Timer terikat pada `roomId` dan `roundNumber`; penutupan room/ronde membatalkan timer terkait.

## Persistensi
- State room/game in-memory dan tidak dipersistenkan.
- Hasil ronde/leaderboard room disimpan di SQLite dan dapat dibaca selama/antar ronde sesuai room tersebut.

## Invariant server
- Host adalah pemain room. Saat host offline, hak host berpindah acak ke pemain online.
- Setiap kursi dimiliki satu identitas; nomor kursi berada pada rentang `01`–`50` dan stabil selama room.
- Kartu hanya dimainkan pemiliknya; satu `cardId` hanya berada di satu lokasi state.
- Hanya satu deck menyumbang rank 3; seluruh rank 3 tetap terlihat di hand sebagai kartu terkunci dan tidak memengaruhi ranking.
- Run minimal tiga rank harus berurutan dan satu suit. Respons normal harus sama bentuk dan jumlah; lead baru mengizinkan pemilihan kombinasi baru. Bom adalah pengecualian khusus untuk 2.
- Room berstatus `closed` tidak menerima aksi; seluruh koneksi dan timer ditutup/dibatalkan.
