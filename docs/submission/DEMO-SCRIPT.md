# MeterMind — demo video script (≤ 3 menit, rekaman layar, tanpa generate video)

Format: screen recording terminal + file brief/ledger. Tidak butuh
generator video AI (yang sedang keblokir 403) — cukup rekam layar saat
`npm run replay` jalan. Narasi Indonesia, satu take per segmen.

## 0:00–0:20 — Masalah (30 detik)
Tampilkan README bagian "Why this exists" di layar.
Narasi: "Agen AI yang pakai data biasanya menyembunyikan dua hal: angka
itu dari mana, dan berapa biayanya. MeterMind menjadikan keduanya
produk: tiap angka ada sitasi ke panggilan datanya, tiap panggilan ada
bon biayanya."

## 0:20–1:10 — Produk jalan (50 detik)
Jalankan di terminal (rekam langsung):
```
npm run replay
```
Tampilkan output: brief terbit, 2 API credits, call_0003 DENIED karena
cap per-brief. Buka `out/brief.md` — tunjuk sitasi [call_0001],
[call_0002] di tiap klaim, dan footer "Total data cost: 2 API credits".
Narasi: "Agen memantau 5 token long-tail Solana. Begitu cap anggaran
kena, panggilan ketiga ditolak dan dicatat — brief-nya jujur bilang
PARTIAL, bukan ngarang angka."

## 1:10–2:00 — Ledger + verifikasi Solana (50 detik)
Buka `out/ledger.md` dan screenshot `docs/submission/shot-2-ledger-policy.png`.
Narasi: "Semua panggilan tercatat sebelum dibuat, lalu diselesaikan
hasilnya. Hash brief + hash ledger dijangkar ke Solana lewat Memo —
siapa pun bisa cek brief ini tidak diubah setelah terbit."

## 2:00–2:40 — Jalur x402 (40 detik)
Buka `SPIKE.md` ringkas / `src/signer.ts`.
Narasi: "Modul opsional: agen bisa bayar datanya sendiri per-request,
$0,005 USDC di Solana lewat x402 — sudah terverifikasi live di 5
endpoint. Default-nya mati; produk jalan penuh tanpa wallet, nol rupiah."

## 2:40–3:00 — Penutup (20 detik)
Tampilkan README + `npm run verify` (26/26 lolos).
Narasi: "MeterMind — agen bukti yang sadar anggaran. Repo publik,
jalan dari README, data oleh CoinGecko, verifikasi di Solana."

## Checklist rekaman
- [ ] Terminal bersih, font cukup besar (minimal 16pt)
- [ ] `npm run replay` direkam utuh tanpa potongan di tengah output
- [ ] Nama file akhir: `metermind-demo-3min.mp4` (≤ 3 menit, per syarat)
- [ ] Teks "Data by CoinGecko" terlihat di brief saat direkam
