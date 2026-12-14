# SPIKE — CoinGecko x402 endpoints (tanpa dana, tanpa pembayaran)

Tanggal spike: 5 Des 2026 · Metode: request GET tanpa header pembayaran ke kelima endpoint x402 resmi, tangkap status + header `payment-required` (base64 JSON, x402 v2), decode, dan bandingkan antar-endpoint. **Tidak ada pembayaran, tanda tangan, atau wallet yang dibuat dalam spike ini.** Bukti mentah: `spike/raw/` (respons HTTP lengkap + JSON hasil decode per endpoint).

Base URL: `https://pro-api.coingecko.com/api/v3/x402/...` — sisipkan `/x402/` setelah `/v3/`, **tanpa API key** (docs: jangan kirim `x-cg-pro-api-key`).

## Hasil per endpoint

| # | Endpoint (path x402) | Status tanpa bayar | Hidup? |
|---|---|---|---|
| 1 | `/simple/price` | **402** + `payment-required` | ✅ |
| 2 | `/onchain/simple/networks/solana/token_price/{address}` | **402** + `payment-required` | ✅ |
| 3 | `/onchain/networks/solana/trending_pools` | **402** + `payment-required` | ✅ |
| 4 | `/onchain/search/pools` | **402** + `payment-required` | ✅ |
| 5 | `/onchain/networks/solana/tokens/{address}` | **402** pada cache-miss (lihat anomali di bawah) | ✅ |

Body respons 402: `{"error":"Payment required","message":"Payment is required to access this resource"}` — semua syarat bayar ada di header `payment-required`, bukan di body.

## Syarat bayar persis (dari respons 402 live, identik di semua endpoint)

Header terdecode: `x402Version: 2`, tiga opsi `accepts` (Base, **Solana**, Polygon), skema `exact` di semua opsi. Opsi Solana — satu-satunya yang relevan untuk MeterMind:

| Field | Nilai (live, 5 Des 2026) |
|---|---|
| `scheme` | `exact` |
| `network` | `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp` (Solana mainnet, CAIP-2) |
| `amount` | **`5000`** (satuan atomik USDC, 6 desimal = **$0,005 per request**) |
| `asset` | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` (mint USDC di Solana) |
| `payTo` | `8XhngTRitTcUJMiaDJ6azw8GRSiFPpwhnmV3HYQLHUpL` |
| `maxTimeoutSeconds` | `60` |
| `extra.feePayer` | `D6ZhtNQ5nT9ZnTHUbqXZsTx5MH2rPFiBBggX4hY1WePM` (fee payer fasilitator — transaksi ikut ditandatangani fasilitator) |

Opsi lain dalam `accepts` yang sama: Base (`eip155:8453`, USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`) dan Polygon (`eip155:137`, USDC `0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359`), keduanya `amount: 5000`, `payTo` EVM `0x110cdBba7FE6434Ec4CE3464CC523942ad6Fb784`. Setiap respons juga membawa ekstensi `bazaar` (skema input/output endpoint) — berguna untuk validasi parameter, tidak wajib untuk pembayaran.

### Soal harga: dokumen tidak konsisten, respons 402 yang benar

- Halaman docs resmi x402 CoinGecko saat ini: **$0,005** per request.
- Artikel CoinGecko Learn + blog Coinbase (lebih lama): **$0,01** per request. (Anchor Terminal mencatat harga turun $0,01 → $0,005 pada 26 Okt 2026.)
- **Respons 402 live hari ini: `amount: 5000` = $0,005** di ketiga network.
- Keputusan implementasi (sesuai brief): **harga tidak pernah di-hardcode** — klien selalu membaca `amount` dari respons 402 dan policy engine menilai angka itu terhadap cap. Bila CoinGecko mengubah harga, MeterMind menyesuaikan atau menolak, tidak pernah membayar buta.

## Anomali endpoint token data (penting, jujur dicatat)

Panggilan pertama ke `/onchain/networks/solana/tokens/{BONK}` mengembalikan **HTTP 200 tanpa kami membayar apa pun**, dengan header `cf-cache-status: STALE` dan sebuah header `payment-response` yang **bukan milik kami** (kami tidak pernah menandatangani/membayar apa pun). Interpretasi paling masuk akal: artefak cache CDN — respons basi milik pembayar lain sempat tersaji di edge. Panggilan ulang ke alamat token lain (cache-miss, `cf-cache-status: BYPASS`) mengembalikan **402 normal** dengan syarat identik tabel di atas.

Konsekuensi desain:
1. Klien memperlakukan 200-tanpa-bayar sebagai status ledger tersendiri (`unpaid_200`) dan **tidak pernah** mencatat receipt pihak ketiga sebagai receipt MeterMind.
2. Receipt hanya dicatat dari header `payment-response` pada respons atas request yang **kami tandatangani sendiri** dalam sesi yang sama.
3. Perlu verifikasi ulang di tahap live: seberapa sering jalur cache ini menyajikan data basi (data basi = brief basi; snapshot store menyimpan timestamp pengambilan untuk audit).

## Apakah flow-nya bisa ditandatangani programatik? — YA

Analisis dari syarat yang tertangkap + spesifikasi x402 v2:

1. Skema `exact` di Solana = klien menyusun transaksi transfer SPL (USDC) ke `payTo` sebesar `amount`, dengan `extra.feePayer` sebagai fee payer transaksi; klien menandatangani dengan keypair wallet agen, meng-encode payload ke header `PAYMENT-SIGNATURE` (base64 JSON: `x402Version`, `resource`, `accepted`, `payload`), lalu mengirim ulang request yang sama.
2. Fasilitator memverifikasi + ikut menandatangani sebagai fee payer + menyerahkan transaksi (pola CDP Facilitator); server membalas 200 + header `payment-response` berisi signature transaksi — itulah receipt yang masuk ledger.
3. Tidak ada langkah browser/OAuth/manusia di flow ini: keypair server-side + RPC Solana + HTTP murni. Implementasi referensi publik tersedia (repo `coinbase/x402`, paket klien x402 untuk Solana), dan arsitektur MeterMind mengisolasi langkah ini di satu interface `PaymentSigner` (lihat `src/signer.ts`) supaya bisa diganti/diuji tanpa menyentuh policy engine atau ledger.
4. Batas waktu: `maxTimeoutSeconds: 60` — susun + tanda tangani + kirim ulang harus selesai < 60 detik sejak challenge diterima; policy check lokal (tanpa network call) menjaga ini tetap aman.

## Catatan kestabilan

Endpoint-endpoint ini eksperimental dan tidak selalu konsisten antar-panggilan: dalam verifikasi lanjutan, `trending_pools` sempat menjawab **HTTP 502** satu kali (panggilan berikutnya normal 402). Klien wajib punya retry/backoff dan tidak boleh menganggap satu respons aneh sebagai perubahan syarat — syarat hanya dibaca dari challenge 402 yang valid.

## Yang TIDAK dilakukan spike ini

- Tidak ada wallet dibuat, tidak ada transaksi ditandatangani, tidak ada USDC berpindah. Spike berhenti tepat sebelum pembayaran live pertama, sesuai batas tahap 1.
- Harga yang dikutip selalu dari respons 402 pada saat call — bukan dari dokumen.

## Bukti

`spike/raw/01..06-*.txt` = respons HTTP mentah (header + body). `spike/raw/*-402.json` = header `payment-required` terdecode per endpoint. Spike bisa direproduksi kapan pun tanpa dana: `npm run probe`.
