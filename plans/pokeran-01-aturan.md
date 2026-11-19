# 01 — Ruang Lingkup dan Aturan Permainan

## Tujuan
Dokumen ini menjadi sumber kebenaran aturan domain. Dokumen alur, skema, arsitektur, dan UI mengikuti aturan di sini.

## Komponen kartu dan rank
- Kartu poker standar tanpa joker: rank 2–10, J, Q, K, A; suit sekop, hati, wajik, keriting.
- Urutan kekuatan rank: `2 > A > K > Q > J > 10 > 9 > ... > 3`.
- Suit tidak menjadi pemecah seri.
- Room menggunakan 1 sampai 60 set deck. Kartu rank 3 hanya diambil dari satu deck sehingga tetap ada satu 3♠ untuk menentukan pembuka; deck tambahan tidak menyertakan kartu rank 3.

## Pembagian, kartu 3, dan pembuka
- Minimum pemain yang online untuk memulai ronde adalah 2; maksimum 50.
- Setelah seluruh kartu dibagikan, semua kartu rank 3 ditandai sebagai kartu terkunci/tidak playable dan ditampilkan tetap di tangan pemain.
- Pemilik 3♠ menentukan pemain yang mendapat giliran pertama. Kartu 3 tidak memengaruhi urutan hasil dan tidak dapat dipilih atau dimainkan.
- Semua kartu dibagikan kepada pemain yang mengikuti ronde sampai deck habis; jumlah kartu antar-pemain boleh berbeda.
- Pemain yang tangannya menjadi kosong karena semua kartu yang dibagikan kepadanya adalah kartu 3 langsung dianggap menang.

## Kombinasi dan respons
- Pemain dapat mengeluarkan single, double, triple dengan rank sama, atau run sedikitnya tiga rank berurutan dan satu pola, misalnya 5♠-6♠-7♠.
- Run menggunakan urutan rank alami, tidak melewati K, dan seluruh kartu run wajib memiliki suit yang sama.
- Respons harus sama bentuk dan jumlahnya dengan kombinasi aktif: single dengan single, double dengan double, triple dengan triple, dan run dengan run yang memiliki jumlah kartu sama. Nilainya harus lebih tinggi menurut rank tertinggi dalam kombinasi.
- Setelah seluruh lawan pass dan pemain terakhir mendapat lead baru, pemain tersebut bebas menentukan bentuk dan jumlah kombinasi baru.

## Bom terhadap 2
Bom hanya dapat digunakan untuk membalas 2:
- Empat kartu rank sama dengan empat suit berbeda; atau
- Empat rank berturutan dengan suit yang sama.

Pemain yang memainkan 2 lalu dibom kalah dan ditempatkan paling akhir dalam urutan hasil ronde. Jika tidak ada bom, pemain yang memainkan 2 mendapat hak menentukan lead berikutnya setelah respons/pass selesai.

## Giliran, pass, dan lead
- Pemain boleh pass.
- Jika semua pemain aktif lain pass, pemain yang mengeluarkan kartu terakhir berhak menentukan permainan baru, termasuk memilih single, double, triple, atau run.
- Pemain yang memainkan 2 tanpa bom juga berhak menentukan lead berikutnya setelah seluruh respons selesai.
- Pemain offline saat gilirannya tiba dianggap skip/pass; kartu tetap menjadi miliknya sampai ronde selesai.
- Jika pemain aktif tidak melakukan aktivitas dalam batas idle yang ditentukan host (default 10 detik), acara idle dianggap pass/skip dan giliran berpindah ke pemain berikutnya.
- Ketika seluruh lawan pemain yang memegang lead sudah skip (termasuk karena idle/offline), trick dianggap ditutup dan lead kembali ke pemain yang mengeluarkan kartu terakhir.

## 2 sebagai kartu terakhir
- Host mengatur apakah pemain yang mengeluarkan 2 sebagai kartu terakhirnya langsung dianggap kalah; default pengaturan ini aktif.
- Jika pengaturan aktif, pemain tersebut ditempatkan paling akhir dalam urutan hasil ronde tanpa menunggu bom.

## Warisan
- Jika pemain aktif menghabiskan kartunya dengan memainkan kombinasi terakhir yang masih dapat direspons, mulai timer warisan 5 detik.
- Jika tidak ada respons lebih tinggi sampai timer habis, hak menentukan lead diberikan kepada pemain aktif berikutnya yang online menurut urutan giliran.
- Jika ada pemain mengeluarkan kartu lebih tinggi selama timer, permainan berlanjut normal dari pemain tersebut dan timer warisan tidak lagi memberikan lead otomatis.
- Timer idle berlaku saat pemain mendapat giliran dan belum bertindak; timer warisan dimulai setelah pemain kehabisan kartu. Keduanya kondisi terpisah.

## Pemain, hasil ronde, dan room
- Pemain yang kehabisan kartu lebih awal tetap menyaksikan sisa permainan ronde sebagai spectator.
- Ronde berlanjut sampai hanya satu pemain aktif yang masih memiliki kartu. Pemain terakhir itu kalah dan ditempatkan paling akhir.
- Pemain yang dibom dengan 2 juga ditempatkan paling akhir. Jika kondisi menyisakan satu pemain aktif, pemain tersebut kalah dan ditempatkan paling akhir.
- Pemain yang kalah tidak dikeluarkan dari room. Room berlanjut ke ronde berikutnya sampai host menutup room.
- Host melakukan shuffle ronde pertama. Pada ronde berikutnya, pemain yang kalah melakukan shuffle lalu menekan mulai. Jika pemain kalah offline, hak host dialihkan ke pemain yang dipilih acak dari pemain online; host baru mengambil alih shuffle/start.
- Pemain yang offline saat pembagian ronde berikutnya dilewati dan tidak menerima kartu pada ronde itu.
- Pemain yang reconnect ketika ronde masih berlangsung dan masih ada lebih dari satu pemain dapat melanjutkan permainan sesuai state giliran terkini. Giliran yang sudah terlewati tidak diulang; kartu tetap terkait dengan pemiliknya.
- Host dapat menutup room kapan saja. Penutupan langsung mengakhiri permainan dan sesi room untuk semua pemain.
