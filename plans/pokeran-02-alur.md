# 02 — Alur Pemain dan Room

## Tujuan
Mendefinisikan urutan interaksi room dan pemain sesuai aturan pada dokumen 01.

## Membuat dan memasuki room
1. Host membuat room, menjadi pemain, lalu menetapkan jumlah kursi (2–50), jumlah deck (1–60), batas idle pemain (default 10 detik), dan apakah memainkan 2 sebagai kartu terakhir menyebabkan kalah (default aktif).
2. Server membuat kode room serta nama dengan format `pokeran-` diikuti tiga angka acak. Host dapat mengganti nama room.
3. Pemain memasukkan nama saat bergabung dari daftar room online. Server memilih kode pemain/kursi kosong secara otomatis dan berurutan (`01`, `02`, ...).
4. Jumlah kursi tidak boleh melebihi 50 atau kapasitas kartu. Minimal 2 pemain online diperlukan untuk memulai ronde.
5. Tautan undangan memakai URL dengan kode room. Saat dibuka, pemain mengisi nama lalu menekan Masuk; server mengalokasikan kursi otomatis jika tersedia.
6. Jika room penuh, server menolak join dan UI menampilkan pesan room penuh. Jika room ditutup atau tidak ditemukan, UI menampilkan pesan room tidak tersedia; pemain tetap di halaman join.
7. Host maupun pemain yang sudah berada di room dapat membagikan tautan undangan tersebut.
8. Host dan pemain menunggu di lobby sampai ronde dimulai.

## Memulai ronde dan membagikan kartu
1. Pada ronde pertama, host melakukan shuffle dan memulai ronde.
2. Pada ronde berikutnya, pemain yang kalah pada ronde sebelumnya melakukan shuffle lalu menekan mulai.
3. Jika pemain yang kalah sedang offline, hak host dialihkan ke pemain online yang dipilih acak; pemain tersebut mengambil alih shuffle dan memulai ronde.
4. Pemain offline saat pembagian dilewati dan tidak menerima kartu pada ronde itu.
5. Server membentuk deck sesuai jumlah deck terpilih, dengan kartu rank 3 hanya berasal dari satu deck; mengocok dan membagikan seluruh kartu kepada pemain eligible tanpa mensyaratkan jumlah tangan sama; menentukan pemilik 3♠; lalu menandai kartu rank 3 sebagai terkunci.
6. Kartu rank 3 tetap dikirim dan ditampilkan di tangan pemilik, tetapi tidak dapat dipilih atau dimainkan. Pemilik 3♠ menjadi pemain pertama. Tangan privat hanya dikirim kepada pemilik; state publik dikirim kepada seluruh room.

## Giliran normal
1. Server mengirim state giliran terkini dan permainan yang harus direspons.
2. Pemain aktif boleh mengeluarkan respons yang lebih tinggi dengan bentuk dan jumlah yang sama: single→single, double→double, triple→triple, run→run dengan panjang sama dan satu suit. Bom mengikuti aturan khusus untuk 2.
3. Server memvalidasi giliran, status online, kepemilikan kartu, bentuk/jumlah kombinasi, dan kekuatan respons sebelum mengubah state.
4. Setelah aksi valid, server memperbarui state secara atomik dan mengirim pembaruan publik serta tangan privat pemilik.
5. Pemain yang habis kartu dicatat dalam urutan selesai dan menjadi spectator sampai ronde berakhir.
6. Jika seluruh pemain aktif lain pass, pemain yang mengeluarkan kartu terakhir mendapat lead baru dan bebas memilih bentuk/jumlah kombinasi berikutnya.
7. Jika 2 tidak dibom, pemain yang mengeluarkannya mendapat lead setelah respons selesai. Jika 2 dibom, pemain yang mengeluarkannya kalah dan ditempatkan paling akhir.
8. Jika pengaturan host aktif dan pemain mengeluarkan 2 sebagai kartu terakhir, pemain tersebut langsung dianggap kalah tanpa menunggu bom.

## Batas idle dan warisan
- Idle timeout ditetapkan host (default 10 detik), berjalan ketika pemain memiliki giliran dan belum beraksi. Jika habis, server menganggap pemain tersebut pass/skip dan giliran berpindah ke pemain berikutnya; giliran yang dilewati tidak diputar ulang.
- Warisan 5 detik dimulai setelah pemain menghabiskan kartu dengan kombinasi terakhir yang masih dapat direspons.
- Jika tidak ada respons lebih tinggi selama 5 detik, lead diberikan kepada pemain aktif berikutnya yang online menurut urutan giliran.
- Jika ada respons lebih tinggi, timer warisan dibatalkan dan permainan berjalan normal dari pemain yang merespons. Idle timeout dan timer warisan adalah kondisi terpisah.

## Disconnect dan reconnect
- Disconnect mengubah status pemain menjadi offline; kursi dan kartu ronde berjalan tetap dimiliki pemain tersebut.
- Saat giliran pemain offline tiba, server melewatinya dan melanjutkan ke pemain berikutnya.
- Reconnect saat ronde masih berlangsung dan masih ada lebih dari satu pemain aktif memulihkan identitas, kursi, tangan milik pemain, dan state permainan terkini. Pemain dapat bermain jika sesuai giliran saat ini; giliran yang telah dilewati tidak diputar ulang.
- Jika host disconnect, hak host dialihkan kepada pemain online yang dipilih acak.
- Pemain yang sudah habis kartu tetap menjadi spectator sampai ronde selesai.

## Akhir ronde dan room
1. Pemain yang tangannya kosong setelah discard kartu 3 langsung dicatat menang. Perlakuan pemain lain setelah kemenangan otomatis mengikuti aturan akhir ronde yang ditetapkan.
2. Ronde berakhir ketika tersisa satu pemain aktif dengan kartu; pemain itu kalah dan menjadi paling akhir dalam urutan hasil.
3. Pemain yang dibom dengan 2 atau kalah karena mengeluarkan 2 sebagai kartu terakhir (bila pengaturan aktif) ditempatkan paling akhir.
4. Room memasuki jeda antar ronde. Pemain kalah online melakukan shuffle lalu memulai ronde; jika ia offline, pemain online yang dipilih sebagai host mengambil alih.
5. Setiap hasil ronde disimpan untuk leaderboard room di SQLite.
6. Siklus ronde berulang sampai host menutup room.
7. Penutupan room oleh host langsung mengakhiri sesi, membatalkan timer, memberi tahu seluruh koneksi, dan menutup room.
