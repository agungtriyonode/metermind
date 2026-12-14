# MeterMind — demo narration (English, v2)

Voice: Aria (American English, female) · Target total: ~170–179 s incl. holds
Arc: problem → budget shown → data plan → evidence brief → budget-refusal
moment → final ledger. All claims are from the real replay run of
2026-12-05 (brief_0001: 2 API credits spent, call_0003 denied, $0.000 USDC).

Actual segment timings in `metermind-demo-v2-en.mp4` (total 176.1 s):
S1 0:00.0–0:27.4 · S2 0:27.4–0:58.5 · S3 0:58.5–1:26.4 · S4 1:26.4–1:55.2 ·
S5 1:55.2–2:19.6 · S6 2:19.6–2:56.1 (narration starts 0.4 s into each
segment; the remainder of each segment is a reading hold).

## Segment 1 — Problem
Most AI agents that use market data hide two things: where their numbers
come from, and what those numbers cost. MeterMind makes both of those
things the product. Every figure it publishes carries a citation to the
exact data call behind it, and every data call carries a receipt. This is
MeterMind, a budget-aware evidence agent, built for the Long Tail
Hackathon.

## Segment 2 — Budget shown
Before the agent buys anything, it shows its budget. A policy engine sets
hard caps: per call, per brief, and per day, all in A P I credits,
enforced before each call, never after. Break the cap, and the call is
simply not placed, and the refusal goes on the record. An optional module
can pay per request in U S D C over the x402 protocol on Solana, but it
is off by default. The product runs with no wallet at all.

## Segment 3 — Data plan
Here is the plan for one brief. The agent watches five long-tail Solana
tokens: Bonk, Jupiter, Dogwifcoin, Popcat, and Orca. It decides which
CoinGecko calls are actually worth buying: one simple price call covering
the whole watchlist, and one trending pools call for the Solana
ecosystem. Each call is quoted at one credit, and each one is written
into the ledger before it is made.

## Segment 4 — Evidence brief
The result is an evidence brief. Every observation in it carries a
citation, pointing back to the first call for the prices, or the second
call for the trending pools. Prices, twenty-four-hour changes, volumes,
and market caps, each one traceable to the exact response that produced
it. And at the bottom, the brief prints its own receipt: exactly what
this brief cost. Data by CoinGecko.

## Segment 5 — Budget-refusal moment
Then the budget does its job. The agent wants a third call, deeper token
data, quoted at one more credit. But this brief has already spent two
credits, and the per-brief cap is two. So the call is denied, and the
denial is logged, not hidden. The brief is honestly labeled partial. It
shows exactly what was not bought, instead of inventing the numbers.

## Segment 6 — Final ledger
And finally, the ledger. Every call is recorded before it happens, then
settled with its result: two A P I credits spent, zero U S D C, zero
wallet funding. The hash of the brief, and the root hash of the ledger,
are anchored to Solana in a Memo transaction, so anyone can verify
neither was changed after publication. MeterMind: the budget-aware
evidence agent. Open source, runs from the README. Data by CoinGecko,
verified on Solana.
