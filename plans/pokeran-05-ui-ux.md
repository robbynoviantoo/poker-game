# 05 — Rancangan UI/UX

## Sasaran
UI kartu realtime yang ringan, responsif, dan menyampaikan giliran/koneksi dengan jelas. Gunakan React dan CSS biasa; animasi kartu opsional serta singkat.

## Layar dan komponen
1. **Beranda** — buat room atau masukkan kode room.
2. **Konfigurasi room (host)** — jumlah deck 1–60, jumlah kursi 2–50 (kapasitas dihitung sebelum kartu 3 dikunci), nama room default unik `pokeran-###` yang dapat diedit, batas idle (default 10 detik), serta opsi kalah bila 2 dimainkan sebagai kartu terakhir (default aktif).
3. **Room online** — tampilkan daftar room aktif, jumlah pemain online/kapasitas, deck, dan tombol `Masuk`; pemain hanya memasukkan nama dan server menetapkan kode kursi otomatis.
4. **Undangan room** — link `/?room=<joinCode>` membuka halaman dengan nama pemain wajib diisi dan tombol Masuk. Link bisa dibagikan oleh host maupun semua pemain room.
5. **Room penuh/tidak tersedia** — tampilkan pesan sesuai kondisi dan jangan pindahkan pemain ke view room jika join gagal.
6. **Lobby room** — kode room, tombol bagikan link untuk semua anggota, kursi `01`–`50` beserta status kosong/online/offline; indikator host; kontrol mulai ronde, tutup room, dan lihat leaderboard.
7. **Meja** — kombinasi terakhir, giliran aktif dengan mode `lead | respond`, nama pemain yang harus giliran dan statusnya (online/offline), jumlah kartu per kursi, status online, daftar aksi/pass, urutan hasil sementara, timer warisan, serta deadline idle.
8. **Tangan** — kartu privat sendiri diurutkan berdasarkan rank (urutan kekuatan) lalu suit saat ditampilkan, pemilihan kartu, tombol main/pass. Respons normal dibatasi pada bentuk dan jumlah yang sama; bom tersedia sebagai respons khusus untuk 2.
9. **Spectator** — state meja publik tanpa kontrol bermain, untuk pemain yang habis kartu atau tidak lagi aktif.
10. **Jeda/hasil ronde** — urutan pemain selesai/kalah/menang otomatis, alasan hasil, pemain pengacak berikutnya, kontrol shuffle lalu mulai, serta leaderboard room yang diperbarui.
11. **Room ditutup/koneksi** — pesan room ditutup dan navigasi kembali; tombol reconnect jika jaringan terputus.

## Alur yang terlihat
- Setelah pembagian, tampilkan kartu rank 3 tetap di hand dengan visual terkunci/disabled; sorot pemilik 3♠ sebagai pembuka. Jika hand pemain hanya berisi kartu 3 terkunci, tampilkan pemenang otomatis.
- Pemain offline ditandai dan gilirannya dilewati. Reconnect di tengah ronde memulihkan tangan privat dan state terkini; giliran yang telah lewat tidak diputar ulang.
- Saat host offline, tampilkan perpindahan indikator host kepada pemain online yang dipilih server secara acak.
- Countdown idle berjalan saat pemain memiliki giliran belum bertindak (default 10 detik). Timer warisan 5 detik dimulai setelah pemain menghabiskan kartu; tampilkan sebagai kondisi yang terpisah.
- Setelah ronde, pemain kalah online melakukan shuffle dan menekan mulai. Jika pemain kalah offline, host baru mengambil alih.
- Leaderboard menampilkan jumlah menang dan kalah per pemain dalam room dari SQLite.
- Host dapat menutup room kapan saja; penutupan mengakhiri room aktif langsung. Konfirmasi UI dapat mencegah klik tidak sengaja.

## Performa, aksesibilitas, dan layar kecil
- Komponen React ringan dan state terstruktur; hindari engine, aset berat, serta animasi panjang.
- Hormati `prefers-reduced-motion`; pastikan rank/suit memiliki label teks bagi screen reader, fokus keyboard, dan kontras memadai.
- Status giliran/offline/finished/lost/host/auto-winner dibedakan dengan label dan ikon/teks, bukan warna saja.
- Layout mobile mengutamakan tangan dan tombol aksi; meja dapat digulir atau ditata ulang tanpa mengecilkan kartu berlebihan.
- Perubahan kartu menunggu pengesahan server agar UI tidak melenceng dari state otoritatif.

## Sketsa kasar
```text
[Room name] [code] [connection] [host] [leaderboard] [close]
Seat 01 · 3 cards · YOUR TURN     Seat 02 · OFFLINE
          [last play / table] [inheritance 0:04]
Seat 03 · AUTO WIN                 Seat 04 · 7 cards
[Your hand: selectable cards]
[Play] [Pass]       [Action log / idle 0:09]
```
