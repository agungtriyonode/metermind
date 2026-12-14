# MeterMind — STATUS

Terakhir diperbarui: 5 Des 2026 (tahap 2 selesai).

## Koreksi arah (5 Des 2026 — keputusan Agung, mengikat)

**Tidak ada pendanaan wallet. Nol rupiah, titik.** Agung menyuruh mencari
duit, bukan minta duit: wallet-nya kosong dan jalur berbayar dilarang.
Konsekuensi yang sudah diterapkan di tahap 2:

1. **Jalur data INTI produk = key CoinGecko** — Analyst gratis hackathon
   (sedang diklaim), fallback demo key gratis. Policy engine + ledger
   jalan penuh, tetapi **denominasi anggarannya API credits, bukan USDC**.
   Brief, sitasi, scheduler, replay: semua tetap jalan tanpa wallet.
2. **x402 = modul opt-in terverifikasi-siap**, bukan syarat produk.
   Probe 402 live (tahap 1) + signer terkonstruksi & teruji offline
   (tahap 2) dipertahankan; README memposisikannya sebagai mode live
   bagi operator yang punya wallet terdanai sendiri.
3. **Anchor Memo = lapisan verifikasi utama di sisi Solana** (hash brief
   + root ledger), menggantikan peran "receipt on-chain" yang tadinya
   dibebankan ke pembayaran x402.
4. Rencana lama "tahap 2 menunggu pendanaan wallet agen (< $1 USDC+SOL)"
   **DIBATALKAN** — bukan lagi item yang menunggu apa pun.

## Yang siap (tahap 2)

- **KeyClient** (`src/keyclient.ts`): klien CoinGecko jalur key
  (Analyst `x-cg-pro-api-key` / demo `x-cg-demo-api-key`), ledger
  `pending` sebelum call, settle sesudahnya, snapshot per call.
- **CreditPolicy** (`src/policy.ts`): cap per-call / per-brief / harian
  dalam API credits, dicek sebelum call; pelanggaran = denied + tercatat.
- **Scheduler deterministik** (`src/scheduler.ts`): watchlist 5 token
  long-tail Solana (BONK, JUP, WIF, POPCAT, ORCA); siklus poll → diff →
  brief; tahan gagal (brief parsial, siklus tidak mati); log keputusan
  belanja termasuk alasan skip (contoh: daily cap ≥80% → trending_pools
  dilewati). LLM di luar control flow — semua keputusan aturan aritmetika.
- **Memo anchor** (`src/memo.ts` + `src/solana.ts`): hash brief kanonik +
  root hash ledger → teks Memo `metermind:anchor:v1:…`; transaksi v0
  terkonstruksi + tertandatangani lokal. **Tidak ada jalur broadcast di
  codebase ini.**
- **SolanaSigner x402** (`src/signer.ts`): transaksi `exact` v2 sesuai
  pola referensi coinbase/x402 (compute budget 20.000 CU / 1 µlamport,
  TransferChecked USDC ke ATA payTo, memo nonce, fee payer fasilitator,
  tanda tangan parsial agen) → payload `{ transaction }` untuk header
  `PAYMENT-SIGNATURE`. Default tetap NullSigner; aktif hanya bila
  `METERMIND_X402_LIVE=1` + material key di env operator.
- **Replay dataset v2**: snapshot ASLI (simple/price watchlist +
  trending_pools, ditangkap 5 Des 2026 dari free tier publik) + tantangan
  402 ASLI hasil spike (`data/replay/challenge-simple-price-402.json`).
- **Selftest offline** (`npm run verify`): keypair BUANGAN di direktori
  temp OS (di luar repo, tanpa dana) — validasi konstruksi + format
  payload x402 (discriminator 12, amount dari challenge, ATA benar,
  tanda tangan payer terverifikasi, slot fee payer kosong), konstruksi
  anchor Memo, dan dua siklus scheduler dengan sumber palsu (termasuk
  satu call gagal → brief parsial + klaim diff). **Semua lolos.**

## Verifikasi yang sudah dijalankan

- `npm run build` (tsc) — bersih.
- `npm run verify` — 26/26 pemeriksaan lolos.
- `npm run replay` — ledger + brief ter-render dari data asli; total
  brief sampel: 2 API credits, status parsial karena cap per-brief
  (perilaku policy yang memang didemonstrasikan dataset).

## Yang masih menunggu

- **Klaim key Analyst hackathon** — deadline **12 Des 2026, 23:59 UTC**.
  Sedang diproses di luar repo ini. Begitu key tiba: isi
  `COINGECKO_ANALYST_API_KEY` di `.env`, jalankan `npm run watch`, dan
  refresh dataset replay dari run key-path asli (endpoint onchain
  menjawab 401 tanpa key, jadi snapshot onchain di replay menunggu ini).
- Broadcast anchor Memo pertama: menunggu keputusan operator terpisah —
  kode tahap 2 sengaja tidak punya jalur kirim.

## Yang TIDAK menunggu apa pun lagi

- Pendanaan wallet: **dibatalkan permanen** oleh koreksi arah di atas.
  Produk jalan penuh tanpa wallet, tanpa USDC, tanpa SOL.
