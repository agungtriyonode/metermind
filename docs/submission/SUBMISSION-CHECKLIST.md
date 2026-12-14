# MeterMind — submission checklist (Long Tail Hackathon, track AI Agents)

Diperbarui: 5 Des 2026, 11:29 WIB — video demo v3 (narasi ElevenLabs) selesai + QC file final.

## Sudah siap (terverifikasi 5 Des 09:54 WIB)
- [x] `npm run build` (tsc) bersih
- [x] `npm run verify` — selftest 26/26 lolos (x402 signer + Memo anchor + scheduler)
- [x] `npm run replay` — brief + ledger ter-render dari data CoinGecko asli yang ditangkap 5 Des; total 2 API credits, $0.000 USDC, $0 pendanaan wallet
- [x] README berisi seksi wajib hackathon: "How CoinGecko API is used" + "How Solana is used" (ditambahkan 5 Des), quick start, `.env.example`
- [x] Screenshot 1: `docs/submission/shot-1-brief.png` — brief + sitasi + bon biaya (1100×967)
- [x] Screenshot 2: `docs/submission/shot-2-ledger-policy.png` — ledger + policy engine + Memo anchor (1100×535)
- [x] Naskah demo ≤ 3 menit: `docs/submission/DEMO-SCRIPT.md` (rekaman layar terminal, tanpa generate video)

## Masih kurang — butuh langkah di luar repo lokal
- [ ] **Repo GitHub publik** — repo masih lokal saja (`git remote` kosong). Push ke `github.com/agungtriyonode/metermind` akan memunculkan kartu persetujuan — menurut aturan Agung, kabari dia dulu sebelum kartu muncul, jangan push diam-diam.
- [x] Video demo ≤ 3 menit — **`docs/submission/metermind-demo-v3-elevenlabs.mp4` (v3, MENGGANTIKAN v2)**, **167 detik, 1280×720, H.264 yuv420p + AAC 48 kHz, 5,8 MB**, selesai 5 Des. v3 = slide & konten asli yang sama dengan v2 (frame dari output `npm run replay` ASLI + 2 screenshot submission asli), tetapi audionya diganti **narasi ElevenLabs (suara Rachel, satu take utuh 164,7 detik)** menggantikan TTS Aria v2 yang terdengar sintetis. Timing 6 segmen + 30 caption dibakar ulang mengikuti timing kata Whisper atas audio ElevenLabs (batas segmen di video: S1 0:00 · S2 0:25 · S3 0:56 · S4 1:23 · S5 1:49 · S6 2:13). Naskah narasi tidak berubah: `docs/submission/DEMO-NARRATION-EN.md`. QC file final: ffprobe (167,3 dtk, stream H.264 yuv420p + AAC) ✓, contact sheet 12 titik di semua segmen DILIHAT — caption sinkron dengan narasi pada timestamp-nya ✓, frame terakhir full-size bersih ✓, loudness −16,4 LUFS / TP −1,5 ✓, spot-check Whisper atas audio file final cocok dengan naskah (offset +0,4 dtk sesuai desain) ✓.
- [x] ~~Video demo v2 — `docs/submission/metermind-demo-v2-en.mp4`, 176 detik, narasi TTS Aria + caption Inggris~~ — **superseded oleh v3** (narasi TTS terdengar sintetis; diganti suara ElevenLabs).
- [x] ~~Video demo v1 — `docs/submission/metermind-demo-3min.mp4`, 179 detik, bisu, caption Indonesia~~ — **superseded oleh v2** (disimpan hanya sebagai arsip).
- [ ] **Akun Superteam Earn + tautan profil** — pendaftaran mentok verifikasi manusia Cloudflare di dua jalur browser (19 ronde, 5 Des 02:28 WIB). Hanya bisa lahir dari jaringan yang diterima Cloudflare (mis. HP Agung). Keputusan di tangan Agung; Eba sudah bilang tidak akan mengulang-ulang minta.
- [ ] **Klaim key Analyst CoinGecko gratis** — formulir tutup **12 Des 2026, 23:59 UTC**; butuh tautan profil Earn. Key ini upgrade saja: produk tetap jalan penuh pakai key demo / replay tanpa key.
- [ ] **Submit di Earn** — deadline **15 Des 2026, 23:59 UTC (16 Des 06:59 WIB)**. Hadiah track AI Agents: juara 1 $3.000, juara 2 $2.000, juara 3 $1.250 USDC. Saingan track: 121 entri (per 5 Des 01:00 WIB).

## Yang TIDAK lagi menunggu apa pun
- Pendanaan wallet: DIBATALKAN permanen oleh Agung (5 Des 01:06 WIB) — produk jalan nol rupiah; x402 hanya modul opt-in.
- Video generate AI: tidak dibutuhkan untuk demo ini (rekaman layar).
