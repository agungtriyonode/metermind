import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ledger } from "./ledger.js";
import { buildAnchorArtifact } from "./memo.js";
import { CreditPolicy } from "./policy.js";
import { WatchlistScheduler, type MeterDataSource } from "./scheduler.js";
import { SolanaSigner } from "./signer.js";
import { SnapshotStore } from "./snapshots.js";
import {
  base58Encode,
  ed25519Verify,
  getAssociatedTokenAddress,
  keypairFromSecretKey,
  parseVersionedTransaction,
  MEMO_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  type SolanaKeypair,
} from "./solana.js";
import type { LedgerEntry, PaymentRequirement } from "./types.js";

/**
 * Stage-2 offline selftest (`npm run verify`). Uses a THROWAWAY keypair
 * generated in the OS temp dir (never in the repo, never funded) and a
 * fixed blockhash: it validates payload CONSTRUCTION and FORMAT only.
 * Nothing is broadcast, nothing is sent anywhere, no funds exist.
 */

const FIXED_BLOCKHASH = base58Encode(Buffer.alloc(32, 7));

function assert(cond: unknown, label: string): void {
  if (!cond) throw new Error(`selftest FAILED: ${label}`);
  console.log(`  ok — ${label}`);
}

function throwawayKeypair(): SolanaKeypair {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" }) as Buffer;
  const spki = publicKey.export({ format: "der", type: "spki" }) as Buffer;
  const seed = pkcs8.subarray(pkcs8.length - 32);
  const pub = spki.subarray(spki.length - 32);
  return keypairFromSecretKey(Buffer.concat([seed, pub]));
}

const SPIKE_REQUIREMENT: PaymentRequirement = {
  scheme: "exact",
  network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
  amount: "5000",
  asset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  payTo: "8XhngTRitTcUJMiaDJ6azw8GRSiFPpwhnmV3HYQLHUpL",
  maxTimeoutSeconds: 60,
  extra: { feePayer: "D6ZhtNQ5nT9ZnTHUbqXZsTx5MH2rPFiBBggX4hY1WePM" },
};

async function testX402Signer(): Promise<void> {
  console.log("x402 SolanaSigner (throwaway keypair, offline):");
  const keypair = throwawayKeypair();
  const dir = await mkdtemp(join(tmpdir(), "metermind-selftest-"));
  const keyPath = join(dir, "throwaway-keypair.json");
  await writeFile(keyPath, JSON.stringify([...keypair.secretKey]));

  const signer = new SolanaSigner({
    keypairPath: keyPath,
    blockhashProvider: async () => FIXED_BLOCKHASH,
    memoNonce: () => "selftest-nonce",
  });
  const payload: any = await signer.signPayment(SPIKE_REQUIREMENT);
  assert(typeof payload.transaction === "string", "payload is { transaction: base64 }");

  const tx = parseVersionedTransaction(Buffer.from(payload.transaction, "base64"));
  assert(tx.staticAccountKeys[0] === SPIKE_REQUIREMENT.extra!.feePayer as string, "fee payer is static key 0");
  assert(tx.signatures.length === 2, "two signature slots (fee payer + payer)");
  assert(tx.signatures[0].every((b) => b === 0), "fee-payer slot left empty for the facilitator");
  const payerIndex = tx.staticAccountKeys.indexOf(keypair.address);
  assert(payerIndex === 1, "payer is the second signer");
  assert(
    ed25519Verify(keypair.publicKey, tx.messageBytes, tx.signatures[payerIndex]),
    "payer signature verifies over the message",
  );
  const transfer = tx.instructions.find((ix) => ix.programId === TOKEN_PROGRAM_ID);
  assert(!!transfer, "TransferChecked instruction present");
  assert(transfer!.data[0] === 12, "instruction discriminator is 12 (TransferChecked)");
  assert(transfer!.data.readBigUInt64LE(1) === 5000n, "amount is 5000 atomic USDC from the challenge");
  assert(transfer!.data[9] === 6, "decimals = 6");
  assert(
    transfer!.accounts[0] === getAssociatedTokenAddress(keypair.address, SPIKE_REQUIREMENT.asset),
    "source is the payer's USDC ATA",
  );
  assert(
    transfer!.accounts[2] === getAssociatedTokenAddress(SPIKE_REQUIREMENT.payTo, SPIKE_REQUIREMENT.asset),
    "destination is the payTo USDC ATA",
  );
  const memo = tx.instructions.find((ix) => ix.programId === MEMO_PROGRAM_ID);
  assert(memo?.data.toString("utf8") === "selftest-nonce", "memo instruction carries the nonce");
  console.log("  (no transaction was broadcast; the keypair is unfunded and disposable)");
}

async function testMemoAnchor(): Promise<void> {
  console.log("Memo anchor construction (offline):");
  const keypair = throwawayKeypair();
  const artifact = buildAnchorArtifact({
    brief: {
      briefId: "brief_selftest",
      title: "selftest",
      generatedAt: "2026-12-05T00:00:00.000Z",
      claims: [],
      callIds: [],
      totalCostUsdc: 0,
      totalCredits: 0,
      partial: false,
      partialReason: null,
    },
    ledger: [],
    keypair,
    recentBlockhash: FIXED_BLOCKHASH,
  });
  assert(artifact.broadcast === false, "artifact is marked never-broadcast");
  assert(!!artifact.transactionBase64, "anchor transaction constructed");
  const tx = parseVersionedTransaction(Buffer.from(artifact.transactionBase64!, "base64"));
  assert(tx.instructions.length === 1 && tx.instructions[0].programId === MEMO_PROGRAM_ID, "single Memo instruction");
  assert(tx.instructions[0].data.toString("utf8") === artifact.memoText, "memo text = brief hash + ledger root");
  assert(
    ed25519Verify(keypair.publicKey, tx.messageBytes, tx.signatures[0]),
    "anchor signature verifies",
  );
}

class FakeSource implements MeterDataSource {
  private n = 0;
  constructor(
    private readonly ledger: Ledger,
    private readonly snapshots: SnapshotStore,
    private readonly failEndpoints: Set<string>,
    private readonly priceShift: number,
  ) {}
  async fetchCall(args: {
    endpoint: string;
    path: string;
    params?: Record<string, string>;
    briefId?: string | null;
  }): Promise<{ callId: string; data: unknown; entry: LedgerEntry }> {
    this.n++;
    const callId = `call_${String(this.ledger.all().length + 1).padStart(4, "0")}`;
    const entry: LedgerEntry = {
      callId,
      briefId: args.briefId ?? null,
      endpoint: args.endpoint,
      url: `fake://${args.path}`,
      params: args.params ?? {},
      unit: "api_credits",
      quotedCredits: 1,
      creditCost: null,
      quotedAmountAtomic: null,
      quotedUsdc: null,
      paidAmountAtomic: null,
      paidUsdc: null,
      network: null,
      asset: null,
      payTo: null,
      txSignature: null,
      payer: null,
      status: "pending",
      denyReason: null,
      snapshotPath: null,
      createdAt: new Date().toISOString(),
      settledAt: null,
    };
    await this.ledger.add(entry);
    if (this.failEndpoints.has(args.endpoint)) {
      await this.ledger.update(callId, { status: "failed" });
      throw new Error("simulated upstream failure");
    }
    let data: unknown = {};
    if (args.endpoint === "simple_price") {
      const ids = (args.params?.ids ?? "").split(",");
      data = Object.fromEntries(
        ids.map((id, i) => [
          id,
          { usd: (100 + i) * (1 + this.priceShift), usd_24h_change: 1.5, usd_24h_vol: 1000, usd_market_cap: 100000 },
        ]),
      );
    } else if (args.endpoint === "onchain_token_price") {
      data = { data: { attributes: { token_prices: { X: "1.23" } } } };
    } else if (args.endpoint === "trending_pools") {
      data = { data: [] };
    }
    const snapshotPath = await this.snapshots.save(callId, data);
    await this.ledger.update(callId, { status: "paid", creditCost: 1, snapshotPath, settledAt: new Date().toISOString() });
    return { callId, data, entry: this.ledger.get(callId)! };
  }
}

async function testScheduler(): Promise<void> {
  console.log("Scheduler (fake source, deterministic):");
  const dir = await mkdtemp(join(tmpdir(), "metermind-sched-"));
  const ledger = await Ledger.open(dir);
  const snapshots = new SnapshotStore(join(dir, "snapshots"));
  await snapshots.init();
  const policy = new CreditPolicy({ perCallCapCredits: 5, perBriefCapCredits: 20, dailyCapCredits: 1000 });
  const clock = () => new Date("2026-12-05T02:00:00.000Z");

  const s1 = new WatchlistScheduler(new FakeSource(ledger, snapshots, new Set(), 0), ledger, snapshots, policy, dir, undefined, clock);
  const r1 = await s1.runCycle("brief_0001");
  assert(r1.failures.length === 0, "cycle 1: no failures");
  assert(r1.brief.claims.length > 0, "cycle 1: brief has claims");
  assert(r1.brief.totalCredits === 3, "cycle 1: 3 API credits accounted");

  const s2 = new WatchlistScheduler(
    new FakeSource(ledger, snapshots, new Set(["onchain_token_price"]), 0.05),
    ledger, snapshots, policy, dir, undefined, clock,
  );
  const r2 = await s2.runCycle("brief_0002");
  assert(r2.failures.length === 1, "cycle 2: one failed call tolerated");
  assert(r2.brief.partial, "cycle 2: brief degraded to partial, not killed");
  assert(
    r2.brief.claims.some((c) => c.text.includes("moved +5.00%")),
    "cycle 2: diff claim computed from snapshot delta",
  );
  const decisionsLog = await readFile(join(dir, "decisions.log"), "utf8");
  assert(decisionsLog.includes("run trending_pools"), "decision log records the optional-call decision");
  const anchorFile = JSON.parse(await readFile(join(dir, "anchors", "brief_0002.json"), "utf8"));
  assert(anchorFile.broadcast === false && anchorFile.memoText.startsWith("metermind:anchor:v1:"), "anchor artifact written per cycle");
}

export async function runSelftest(): Promise<void> {
  await testX402Signer();
  await testMemoAnchor();
  await testScheduler();
  console.log("\nSELFTEST PASSED — construction + format only; nothing broadcast, no funds involved.");
}
