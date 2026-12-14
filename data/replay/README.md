# Replay dataset (stage 2)

This dataset powers `npm run replay` — the no-wallet, no-key demo mode.
Everything in it is real captured data; nothing is synthesized.

- **Snapshots are real API responses**, captured 2026-12-05 from
  CoinGecko's free public tier (the key path's no-key fallback surface):
  `call_0001` = `simple/price` for the 5-token watchlist,
  `call_0002` = Solana `trending_pools`. The ledger denominates them in
  **API credits** (1 credit per call, local budget accounting) — the
  core data path's unit since the stage-2 direction correction.
- **The denied third entry is a real policy-engine rule reproduced as
  data**: the per-brief credit cap hard-stops the brief, which is why
  the sample brief is partial. `onchain` token-price/token-data calls
  require a key (the public tier answers 401), so this dataset is
  refreshed from a live key-path run once the hackathon Analyst key
  lands (claim deadline 12 Dec 2026, 23:59 UTC).
- **The x402 evidence is real too**: `challenge-simple-price-402.json`
  is the genuine decoded `payment-required` challenge captured in the
  stage-1 spike (Solana option: 5000 atomic USDC = $0.005, identical
  terms on all five endpoints — see `../../SPIKE.md`). The x402 module
  is opt-in and not part of the replay brief's cost; the stage-1 sample
  ledger is preserved in git history (commit e9e367d).
