# Pokeran

Game kartu realtime berbasis React, Bun, Elysia, WebSocket, dan SQLite leaderboard.

## Menjalankan

```bash
bun install
bun run dev
```

Web berjalan di `http://localhost:5173` dan server WebSocket di port `3000`.

## Akses dari perangkat lain di jaringan lokal

1. Jalankan server dan web pada komputer host dengan `bun run dev`.
2. Cari IPv4 LAN host menggunakan `ipconfig` (contohnya `192.168.1.20`).
3. Dari perangkat lain pada jaringan yang sama, buka `http://<IP-LAN-HOST>:5173`.
4. WebSocket otomatis diarahkan ke `ws://<IP-LAN-HOST>:3000/ws`.

Vite dan Elysia dikonfigurasi bind ke `0.0.0.0`. Firewall host harus mengizinkan inbound TCP untuk port `5173` (Vite) dan `3000` (WebSocket); router/access point juga harus mengizinkan komunikasi antarklien. Jangan expose port ini ke internet publik.

Opsional: atur `VITE_WS_HOST` atau `VITE_WS_PORT` bila server WebSocket berjalan pada host/port berbeda. Nilai ini dipakai saat build frontend.

## Struktur

- `packages/game`: tipe kartu dan aturan game murni.
- `apps/server`: room realtime, validasi server, dan SQLite leaderboard.
- `apps/web`: lobby dan meja permainan React.
- `plans`: dokumen rancangan produk.

State room aktif disimpan di memori. Hasil ronde disimpan di `data/pokeran.sqlite`.
