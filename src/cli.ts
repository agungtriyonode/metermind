import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  buildBriefFromSnapshots,
  renderBriefMarkdown,
  renderLedgerMarkdown,
} from "./brief.js";
import { Endpoints, MeterMindClient } from "./client.js";
import { KeyClient, keyConfigFromEnv } from "./keyclient.js";
import { Ledger } from "./ledger.js";
import { CreditPolicy, defaultCreditPolicy, defaultPolicy, PolicyEngine } from "./policy.js";
import { WatchlistScheduler } from "./scheduler.js";
import { createSignerFromEnv, NullSigner } from "./signer.js";
import { SnapshotStore } from "./snapshots.js";
import { loadKeypairFile } from "./solana.js";
import { parsePaymentRequired, selectSolanaRequirement } from "./x402.js";

/** Minimal .env loader (KEY=VALUE lines); real env vars win. .env is
 *  git-ignored — secrets (API key, wallet material) live there or outside
 *  the repo, never in code. */
function loadDotEnv(): void {
  const path = join(process.cwd(), ".env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
loadDotEnv();

const REPLAY_DIR = join(process.cwd(), "data", "replay");

/** probe — reproduce the spike any time, free: unpaid calls, decode challenges. */
async function probe(): Promise<void> {
  const targets: Array<[string, string]> = [
    ["simple_price", Endpoints.simplePrice({ ids: "solana,bitcoin", vs_currencies: "usd" })],
    ["onchain_token_price", Endpoints.onchainTokenPrice("solana", "So11111111111111111111111111111111111111112")],
    ["trending_pools", Endpoints.trendingPools("solana")],
    ["search_pools", Endpoints.searchPools({ query: "bonk", network: "solana" })],
    ["token_data", Endpoints.tokenData("solana", "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN")],
  ];
  for (const [name, url] of targets) {
    const res = await fetch(url, { headers: { accept: "application/json" } });
    if (res.status === 402) {
      const req = selectSolanaRequirement(parsePaymentRequired(res.headers));
      console.log(
        `${name}: 402 · solana amount=${req?.amount} asset=${req?.asset} payTo=${req?.payTo} timeout=${req?.maxTimeoutSeconds}s`,
      );
    } else {
      console.log(
        `${name}: HTTP ${res.status} (no challenge received this time — endpoints are experimental and occasionally answer 200-from-cache or 5xx; retry)`,
      );
    }
  }
  console.log("\nNo payment was made. Prices above are quoted live by the 402 challenges.");
}

/** replay — the judge mode: render ledger + brief from stored data only. */
async function replay(): Promise<void> {
  const ledger = await Ledger.fromFile(join(REPLAY_DIR, "ledger.json"));
  const snapshots = new SnapshotStore(join(REPLAY_DIR, "snapshots"));
  const entries = ledger.all();
  const briefId = "brief_0001";
  const briefEntries = entries.filter((e) => e.briefId === briefId);
  const denied = briefEntries.find((e) => e.status === "denied");
  const brief = await buildBriefFromSnapshots({
    briefId,
    title: "MeterMind brief — Solana long-tail observations (replay)",
    callIds: briefEntries.map((e) => e.callId),
    ledger: entries,
    snapshots,
    partialReason: denied
      ? `hard-stop: ${denied.denyReason} — remaining calls were not purchased`
      : null,
  });
  const outDir = join(process.cwd(), "out");
  await mkdir(outDir, { recursive: true });
  const ledgerMd = renderLedgerMarkdown(entries);
  const briefMd = renderBriefMarkdown(brief, entries);
  await writeFile(join(outDir, "ledger.md"), ledgerMd);
  await writeFile(join(outDir, "brief.md"), briefMd);
  console.log(ledgerMd);
  console.log("\n---\n");
  console.log(briefMd);
  console.log("\n(written to out/ledger.md and out/brief.md)");
}

async function buildScheduler(dataDir: string): Promise<WatchlistScheduler | null> {
  const keyConfig = keyConfigFromEnv();
  if (!keyConfig) return null;
  const ledger = await Ledger.open(dataDir);
  const snapshots = new SnapshotStore(join(dataDir, "snapshots"));
  await snapshots.init();
  const client = new KeyClient(
    ledger,
    snapshots,
    new CreditPolicy(defaultCreditPolicy()),
    keyConfig,
  );
  const anchorPath =
    process.env.METERMIND_ANCHOR_KEYPAIR_PATH ?? process.env.METERMIND_WALLET_KEYPAIR_PATH;
  const anchorKeypair = anchorPath ? await loadKeypairFile(anchorPath) : null;
  return new WatchlistScheduler(
    client,
    ledger,
    snapshots,
    new CreditPolicy(defaultCreditPolicy()),
    dataDir,
    undefined,
    undefined,
    anchorKeypair,
    anchorKeypair
      ? async () => {
          const rpc = process.env.METERMIND_SOLANA_RPC_URL ?? "https://api.mainnet-beta.solana.com";
          const res = await fetch(rpc, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "getLatestBlockhash",
              params: [{ commitment: "finalized" }],
            }),
          });
          const body: any = await res.json();
          return body.result.value.blockhash as string;
        }
      : undefined,
  );
}

function nextBriefId(ledgerEntries: { briefId: string | null }[]): string {
  const n = new Set(ledgerEntries.map((e) => e.briefId).filter(Boolean)).size;
  return `brief_${String(n + 1).padStart(4, "0")}`;
}

/** watch — the deterministic scheduler loop on the CORE key path.
 *  Cycles: METERMIND_WATCH_CYCLES (default 1); interval:
 *  METERMIND_WATCH_INTERVAL_MS (default 0). */
async function watch(): Promise<void> {
  const dataDir = process.env.METERMIND_DATA_DIR ?? "./data/live";
  const scheduler = await buildScheduler(dataDir);
  if (!scheduler) {
    console.error(
      "No CoinGecko key configured. Set COINGECKO_ANALYST_API_KEY (hackathon Analyst key) " +
        "or COINGECKO_DEMO_API_KEY (free demo fallback) in .env — the key path is MeterMind's core data path.",
    );
    process.exit(1);
  }
  const cycles = Number(process.env.METERMIND_WATCH_CYCLES ?? 1);
  const intervalMs = Number(process.env.METERMIND_WATCH_INTERVAL_MS ?? 0);
  const ledger = await Ledger.open(dataDir);
  for (let i = 0; i < cycles; i++) {
    const briefId = nextBriefId((await Ledger.open(dataDir)).all());
    const { brief, decisions, anchor } = await scheduler.runCycle(briefId);
    console.log(renderBriefMarkdown(brief, (await Ledger.open(dataDir)).all()));
    console.log("\nDecisions:");
    for (const d of decisions) console.log(`- ${d}`);
    console.log(
      `\nAnchor: ${anchor.memoText.slice(0, 80)}… · broadcast: ${anchor.broadcast}`,
    );
    if (i < cycles - 1 && intervalMs > 0) {
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }
  void ledger;
}

/** brief — one live cycle. Core path = key scheduler; without a key it
 *  falls back to the x402 skeleton (signer opt-in; default NullSigner
 *  refuses, which is the guard chain working as designed). */
async function liveBrief(): Promise<void> {
  const dataDir = process.env.METERMIND_DATA_DIR ?? "./data/live";
  if (keyConfigFromEnv()) {
    const scheduler = await buildScheduler(dataDir);
    const briefId = nextBriefId((await Ledger.open(dataDir)).all());
    const { brief, decisions } = await scheduler!.runCycle(briefId);
    console.log(renderBriefMarkdown(brief, (await Ledger.open(dataDir)).all()));
    console.log("\nDecisions:");
    for (const d of decisions) console.log(`- ${d}`);
    return;
  }
  const ledger = await Ledger.open(dataDir);
  const snapshots = new SnapshotStore(join(dataDir, "snapshots"));
  await snapshots.init();
  const client = new MeterMindClient(
    ledger,
    snapshots,
    new PolicyEngine(defaultPolicy()),
    createSignerFromEnv(),
  );
  const briefId = nextBriefId(ledger.all());
  const callIds: string[] = [];
  let stopReason: string | null = null;
  const attempts: Array<[string, string]> = [
    ["trending_pools", Endpoints.trendingPools("solana")],
    ["simple_price", Endpoints.simplePrice({ ids: "solana,bonk", vs_currencies: "usd", include_24hr_change: "true" })],
  ];
  for (const [endpoint, url] of attempts) {
    try {
      const { callId } = await client.fetchPaid({ endpoint, url, briefId });
      callIds.push(callId);
    } catch (err) {
      stopReason = err instanceof Error ? err.message : String(err);
      break;
    }
  }
  const brief = await buildBriefFromSnapshots({
    briefId,
    title: "MeterMind brief — live run (x402 opt-in path)",
    callIds,
    ledger: ledger.all(),
    snapshots,
    partialReason: stopReason,
  });
  console.log(renderBriefMarkdown(brief, ledger.all()));
  void new NullSigner();
}

const cmd = process.argv[2] ?? "replay";
if (cmd === "probe") await probe();
else if (cmd === "replay") await replay();
else if (cmd === "brief") await liveBrief();
else if (cmd === "watch") await watch();
else if (cmd === "verify") {
  const { runSelftest } = await import("./selftest.js");
  await runSelftest();
} else {
  console.error(`unknown command: ${cmd} (use probe | replay | brief | watch | verify)`);
  process.exit(1);
}
