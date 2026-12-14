import { Ledger, newCallId } from "./ledger.js";
import { CreditPolicy } from "./policy.js";
import { SnapshotStore } from "./snapshots.js";
import { PolicyDeniedError } from "./client.js";
import type { LedgerEntry } from "./types.js";

/**
 * The CORE data path: CoinGecko API with a key.
 *
 * Primary: the free Analyst key from the Long Tail Hackathon claim
 * (header `x-cg-pro-api-key` against pro-api.coingecko.com).
 * Fallback: a free demo key (header `x-cg-demo-api-key` against
 * api.coingecko.com). Either way the budget discipline is identical —
 * the policy engine rations API CREDITS, and every call is written to
 * the ledger as `pending` BEFORE the request is made, then settled
 * with its snapshot. No wallet, no USDC, no payment of any kind.
 */

export const KeyEndpoints = {
  simplePrice: (params: Record<string, string>) =>
    `/simple/price?${new URLSearchParams(params)}`,
  onchainTokenPrice: (network: string, addresses: string) =>
    `/onchain/simple/networks/${network}/token_price/${addresses}`,
  trendingPools: (network: string) =>
    `/onchain/networks/${network}/trending_pools`,
  searchPools: (params: Record<string, string>) =>
    `/onchain/search/pools?${new URLSearchParams(params)}`,
  tokenData: (network: string, address: string) =>
    `/onchain/networks/${network}/tokens/${address}`,
};

/**
 * Local budget-accounting cost of one call, in API credits. CoinGecko's
 * plans meter usage in call credits; MeterMind accounts a flat 1 credit
 * per call by default and lets the operator override per endpoint via
 * METERMIND_CREDIT_COST_<ENDPOINT>. These are accounting units for the
 * agent's own budget policy — not a price list.
 */
export function creditCostFor(endpoint: string, env: NodeJS.ProcessEnv = process.env): number {
  const override = env[`METERMIND_CREDIT_COST_${endpoint.toUpperCase()}`];
  return override !== undefined ? Number(override) : 1;
}

export interface KeyClientConfig {
  apiKey: string;
  demo: boolean; // demo key → api.coingecko.com + x-cg-demo-api-key
}

export function keyConfigFromEnv(env: NodeJS.ProcessEnv = process.env): KeyClientConfig | null {
  const analyst = env.COINGECKO_ANALYST_API_KEY ?? env.COINGECKO_API_KEY;
  if (analyst) return { apiKey: analyst, demo: false };
  const demo = env.COINGECKO_DEMO_API_KEY;
  if (demo) return { apiKey: demo, demo: true };
  return null;
}

export class KeyClient {
  private readonly base: string;
  private readonly headerName: string;

  constructor(
    private readonly ledger: Ledger,
    private readonly snapshots: SnapshotStore,
    private readonly policy: CreditPolicy,
    private readonly config: KeyClientConfig,
  ) {
    this.base = config.demo
      ? "https://api.coingecko.com/api/v3"
      : "https://pro-api.coingecko.com/api/v3";
    this.headerName = config.demo ? "x-cg-demo-api-key" : "x-cg-pro-api-key";
  }

  async fetchCall(args: {
    endpoint: string;
    path: string;
    params?: Record<string, string>;
    briefId?: string | null;
  }): Promise<{ callId: string; data: unknown; entry: LedgerEntry }> {
    const callId = newCallId(this.ledger.all().length + 1);
    const cost = creditCostFor(args.endpoint);
    const url = `${this.base}${args.path}`;
    const base: LedgerEntry = {
      callId,
      briefId: args.briefId ?? null,
      endpoint: args.endpoint,
      url,
      params: args.params ?? {},
      unit: "api_credits",
      quotedCredits: cost,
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

    // Ledger discipline (same as x402 path): the pending row exists BEFORE
    // the call is made, and the policy verdict precedes any consumption.
    await this.ledger.add(base);
    const decision = this.policy.check({
      costCredits: cost,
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
      const res = await fetch(url, {
        headers: { accept: "application/json", [this.headerName]: this.config.apiKey },
      });
      if (res.status !== 200) {
        throw new Error(`CoinGecko key call ${args.endpoint} returned HTTP ${res.status}`);
      }
      data = await res.json();
      const snapshotPath = await this.snapshots.save(callId, data);
      await this.ledger.update(callId, {
        status: "paid",
        creditCost: cost,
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
