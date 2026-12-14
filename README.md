# MeterMind — Budget-Aware Evidence Agent

An autonomous monitoring agent for long-tail Solana tokens with a simple,
radical discipline: **every number it publishes is bought, budgeted, and
cited.** MeterMind's data comes from the CoinGecko API under a hard budget
policy the agent cannot exceed; every observation brief cites the exact
call that produced its data and states exactly what that data cost; and
every brief is hash-anchored to Solana via a Memo transaction so anyone
can verify the brief and its cost ledger were not altered after the fact.

Built for the **Superteam Earn Long Tail Hackathon** (CoinGecko × Superteam),
AI Agents track.

## Why this exists

Agents that "use data" usually hide two things: where each number came
from, and what obtaining it cost. MeterMind makes both the product:

- **Budget policy engine** — per-call, per-brief, and daily caps checked
  *before* any data call is made. A call that would break a cap is refused
  and recorded; the brief degrades to a clearly-marked partial instead of
  overspending. On the core path the budget unit is **API credits** (the
  Analyst plan's metered resource), not money.
- **Cost ledger** — every call is written to the ledger as `pending`
  *before* it is made, then settled with its outcome. The agent's data
  consumption is fully auditable, call by call.
- **Evidence briefs** — observation-only briefs (price deltas, volume,
  liquidity, pool changes) where every claim cites the call id that
  produced its data. No signals, no predictions, no recommendations —
  by design the brief renderer has no way to express them.
- **Memo anchor (Solana verification layer)** — each brief is hashed
  together with a root hash of the ledger; both hashes are placed in an
  SPL Memo (`metermind:anchor:v1:<briefHash>:<ledgerRoot>`). The anchor
  transaction is constructed and signed locally; broadcasting is a
  separate operator step (this codebase contains no send path).

## Data path (core): CoinGecko API key

MeterMind runs on a CoinGecko API key — **no wallet and no funding are
required for the product to run**:

- Primary: the free **Analyst key** claimed for this hackathon
  (`COINGECKO_ANALYST_API_KEY`, sent as `x-cg-pro-api-key`).
- Fallback: a free **demo key** (`COINGECKO_DEMO_API_KEY`).

| Endpoint | MeterMind uses it for |
|---|---|
| `GET /simple/price` | Batched spot prices, 24h change/volume, market cap for the watchlist |
| `GET /onchain/simple/networks/solana/token_price/{addresses}` | Onchain DEX prices of watchlist tokens by mint |
| `GET /onchain/networks/solana/trending_pools` | Discovery: which Solana pools are active right now (budget-gated, optional) |
| `GET /onchain/search/pools` | Resolving pool/token lookups during a brief |
| `GET /onchain/networks/solana/tokens/{address}` | Token data by address: price, FDV, reserves, top pools |

Every purchased response is stored raw in a snapshot store; brief claims
cite call ids, so any number in a brief can be traced to the exact
CoinGecko response behind it. Data by CoinGecko (attribution in every
rendered brief and ledger).

## The agent loop (scheduler)

`npm run watch` runs the deterministic scheduler over a ±5-token
long-tail Solana watchlist (BONK, JUP, WIF, POPCAT, ORCA):

```
poll (batched price + onchain price) → diff vs previous snapshot →
optional trending-pools call → brief with citations → Memo anchor
```

- **No LLM in the control flow.** Every decision is an arithmetic rule
  over the credit budget, and every decision — including calls NOT made —
  is written to `decisions.log` with its reason, e.g.
  `skip trending_pools: daily cap 84% used (projected, threshold 80%)`.
- **Failure-tolerant.** A failed call degrades the brief to PARTIAL with
  the failure named; the cycle never dies and never routes around the
  policy engine.

## x402 module (opt-in, verified-ready)

MeterMind also implements CoinGecko's **x402 pay-per-request** surface
(USDC micropayments on Solana, no API key) as an *optional* module for
operators who run a funded agent wallet. It is **not** required for the
product to run, and it is disabled by default (`NullSigner`).

- Stage 1 verified all five x402 endpoints live: identical Solana terms
  on every challenge — **5000 atomic USDC = $0.005 per request**, read
  from each challenge, never hardcoded ([SPIKE.md](SPIKE.md)).
- Stage 2 implemented the full Solana signer behind the `PaymentSigner`
  interface: it builds the reference x402 v2 `exact` transaction
  (compute-budget + `TransferChecked` + memo nonce, facilitator as fee
  payer), partially signs it with the agent keypair, and returns the
  `{ transaction }` payload for the `PAYMENT-SIGNATURE` header. The
  construction is verified offline in `npm run verify` with a throwaway
  keypair — no funds, nothing broadcast.
- Activation is explicit: `METERMIND_X402_LIVE=1` + key material in env.
  Settlement receipts (the facilitator's `payment-response` transaction
  signature) are recorded in the same ledger, denominated in USDC.

## Quick start

```bash
npm install
cp .env.example .env   # add COINGECKO_ANALYST_API_KEY (or a demo key)

npm run replay   # judges' mode: real captured data, no key, no wallet
npm run verify   # offline selftest: x402 signer + memo anchor + scheduler
npm run watch    # live scheduler cycle(s) on the key path
npm run brief    # one live brief
npm run probe    # re-run the x402 spike (free, unpaid 402 challenges)
```

## Architecture

```
src/
  keyclient.ts  CORE data path: CoinGecko key client, credit-budgeted
  scheduler.ts  deterministic loop: poll → diff → brief → anchor
  policy.ts     budget engines: API-credit caps (core) + USDC caps (x402)
  ledger.ts     cost ledger: pending row BEFORE the call, settled after
  snapshots.ts  raw response store — the evidence behind every citation
  brief.ts      observation briefs with per-claim citations + cost footer
  memo.ts       Solana Memo anchor: brief hash + ledger root, never broadcast
  solana.ts     minimal Solana primitives (base58, ed25519, PDA, v0 tx)
  client.ts     x402 client: request → 402 → policy → sign → resend → receipt
  signer.ts     PaymentSigner: NullSigner (default) / SolanaSigner (opt-in)
  x402.ts       x402 v2 challenge/receipt parsing, header building
  cli.ts        probe | replay | brief | watch | verify
data/replay/    real captured dataset for the no-key demo (see its README)
spike/raw/      raw stage-1 spike captures + decoded 402 challenges
```

## How CoinGecko API is used

CoinGecko is the product's only data source and the core of the budget
discipline. Every brief is built from CoinGecko API calls, and every
number in a brief cites the call id that produced it:

- `GET /simple/price` — batched spot prices, 24h change, volume and
  market cap for the 5-token Solana watchlist.
- `GET /onchain/simple/networks/solana/token_price/{addresses}` —
  onchain DEX prices by mint.
- `GET /onchain/networks/solana/trending_pools` — discovery of active
  Solana pools (budget-gated, skipped when the daily cap is ≥80% used).
- `GET /onchain/search/pools` and
  `GET /onchain/networks/solana/tokens/{address}` — pool/token lookups
  during a brief (price, FDV, reserves, top pools).
- Optionally, the x402 pay-per-request surface (5 endpoints, $0.005 per
  request in USDC on Solana) as an opt-in module — verified live in
  stage 1, disabled by default.

Each call is budgeted in API credits before it is made, written to the
cost ledger as `pending`, then settled with its outcome; denied calls
are logged and the brief degrades to PARTIAL instead of overspending.
Data by CoinGecko — attribution appears in every rendered brief and
ledger. Run it without a key via `npm run replay`, which uses real
captured CoinGecko responses.

## How Solana is used

Solana is the verification layer and the payment rail:

- **Onchain data:** all monitored tokens and pools are Solana-native
  (watchlist BONK, JUP, WIF, POPCAT, ORCA; pool discovery via
  `solana` network endpoints).
- **Memo anchor:** every brief's hash plus the ledger root hash are
  placed in an SPL Memo (`metermind:anchor:v1:<briefHash>:<ledgerRoot>`),
  constructed and signed locally — anyone can verify a brief and its
  cost ledger were not altered after publication. Broadcasting is a
  separate operator step; this codebase contains no send path.
- **x402 payments (opt-in):** when enabled, the agent pays for data
  per-request in USDC on Solana via the reference x402 v2 `exact`
  transaction (TransferChecked + memo nonce), with receipts recorded
  in the same ledger. Disabled by default; the product runs fully
  without a wallet.

## Status

Stage 2 is complete — see [STATUS.md](STATUS.md) for what is ready, what
was verified and how, and the single outstanding item (the Analyst key
claim, deadline 12 Dec 2026 23:59 UTC).

## License

MIT
