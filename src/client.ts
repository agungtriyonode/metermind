import { Ledger, newCallId } from "./ledger.js";
import { PolicyEngine } from "./policy.js";
import type { PaymentSigner } from "./signer.js";
import { SnapshotStore } from "./snapshots.js";
import {
  atomicToUsdc,
  buildPaymentSignatureHeader,
  parsePaymentRequired,
  parsePaymentResponse,
  selectSolanaRequirement,
} from "./x402.js";
import type { LedgerEntry } from "./types.js";

export const X402_BASE = "https://pro-api.coingecko.com/api/v3/x402";

/** The five x402 endpoints verified live in the stage-1 spike (see SPIKE.md). */
export const Endpoints = {
  simplePrice: (params: Record<string, string>) =>
    `${X402_BASE}/simple/price?${new URLSearchParams(params)}`,
  onchainTokenPrice: (network: string, addresses: string) =>
    `${X402_BASE}/onchain/simple/networks/${network}/token_price/${addresses}`,
  trendingPools: (network: string) =>
    `${X402_BASE}/onchain/networks/${network}/trending_pools`,
  searchPools: (params: Record<string, string>) =>
    `${X402_BASE}/onchain/search/pools?${new URLSearchParams(params)}`,
  tokenData: (network: string, address: string) =>
    `${X402_BASE}/onchain/networks/${network}/tokens/${address}`,
};

export class PolicyDeniedError extends Error {
  constructor(public readonly reasons: string[]) {
    super(`policy denied: ${reasons.join("; ")}`);
  }
}

/**
 * The x402 client wrapper. One call =
 *   request → 402 challenge → ledger PENDING row → policy check →
 *   signer (pluggable) → resend with PAYMENT-SIGNATURE → receipt → ledger PAID
 * The price is always read from the challenge. Nothing here knows a price,
 * a key, or a chain library — those live in the signer and the policy config.
 */
export class MeterMindClient {
  constructor(
    private readonly ledger: Ledger,
    private readonly snapshots: SnapshotStore,
    private readonly policy: PolicyEngine,
    private readonly signer: PaymentSigner,
  ) {}

  async fetchPaid(args: {
    endpoint: string;
    url: string;
    params?: Record<string, string>;
    briefId?: string | null;
  }): Promise<{ callId: string; data: unknown; entry: LedgerEntry }> {
    const callId = newCallId(this.ledger.all().length + 1);
    const base: LedgerEntry = {
      callId,
      briefId: args.briefId ?? null,
      endpoint: args.endpoint,
      url: args.url,
      params: args.params ?? {},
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

    const first = await fetch(args.url, { headers: { accept: "application/json" } });

    // Anomaly path (observed live, see SPIKE.md): a 200 without payment —
    // typically a stale CDN cache entry. Record it as its own status and
    // NEVER treat any third-party receipt header on it as ours.
    if (first.status === 200) {
      const data = await first.json();
      const snapshotPath = await this.snapshots.save(callId, data);
      await this.ledger.add({ ...base, status: "unpaid_200", snapshotPath });
      return { callId, data, entry: this.ledger.get(callId)! };
    }
    if (first.status !== 402) {
      throw new Error(`unexpected status ${first.status} for ${args.url}`);
    }

    const challenge = parsePaymentRequired(first.headers);
    const requirement = selectSolanaRequirement(challenge);
    if (!requirement) {
      throw new Error("402 challenge offers no Solana payment option");
    }

    // Ledger discipline: the pending row exists BEFORE any signature.
    await this.ledger.add({
      ...base,
      quotedAmountAtomic: requirement.amount,
      quotedUsdc: atomicToUsdc(requirement.amount),
      network: requirement.network,
      asset: requirement.asset,
      payTo: requirement.payTo,
    });

    const decision = this.policy.check({
      requirement,
      briefId: args.briefId ?? null,
      ledger: this.ledger.all(),
    });
    if (!decision.allowed) {
      await this.ledger.update(callId, {
        status: "denied",
        denyReason: decision.reasons.join("; "),
      });
      throw new PolicyDeniedError(decision.reasons);
    }

    let data: unknown;
    try {
      const payload = await this.signer.signPayment(requirement);
      const header = buildPaymentSignatureHeader({
        challenge,
        accepted: requirement,
        payload,
      });
      const second = await fetch(args.url, {
        headers: { accept: "application/json", "PAYMENT-SIGNATURE": header },
      });
      if (second.status !== 200) {
        throw new Error(`paid resend returned status ${second.status}`);
      }
      const receipt = parsePaymentResponse(second.headers);
      data = await second.json();
      const snapshotPath = await this.snapshots.save(callId, data);
      await this.ledger.update(callId, {
        status: "paid",
        paidAmountAtomic: requirement.amount,
        paidUsdc: atomicToUsdc(requirement.amount),
        txSignature: receipt?.transaction ?? null,
        payer: receipt?.payer ?? this.signer.payerAddress(),
        snapshotPath,
        settledAt: new Date().toISOString(),
      });
    } catch (err) {
      if ((this.ledger.get(callId)?.status ?? "pending") === "pending") {
        await this.ledger.update(callId, { status: "failed" });
      }
      throw err;
    }
    return { callId, data, entry: this.ledger.get(callId)! };
  }
}
