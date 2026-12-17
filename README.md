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

## Deploy & Update via Kiri

### 1. Persiapan CLI & Daemon Kiri

```bash
export PATH="$PATH:$HOME/.kiri/bin"
kiri start
```

### 2. Update setelah `git pull` (Build Ulang Image)

Setiap kali ada perubahan baru dari repository:

```bash
git pull origin main
kiri build -t pokeran . && kiri rm -f pokeran && kiri run -d --name pokeran --restart unless-stopped -p 3000:3000 -v pokeran-data:/app/data pokeran
```

Volume `pokeran-data` mempertahankan database leaderboard & soundboard agar tidak hilang saat container dibuat ulang.

### 3. Verifikasi Container

```bash
kiri ps
curl -fsS http://localhost:3000/health
```

### 4. Bagikan ke Internet (`kiri share`)

```bash
# Login sekali saja jika belum
kiri share login

# Share dengan URL acak
kiri share 3000

# Atau ajukan custom subdomain *.runkiri.cloud
kiri share reserve pokeran
kiri share 3000 pokeran
```
