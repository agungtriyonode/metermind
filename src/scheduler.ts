import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildBriefFromSnapshots } from "./brief.js";
import { creditCostFor, KeyEndpoints } from "./keyclient.js";
import type { Ledger } from "./ledger.js";
import { buildAnchorArtifact, type AnchorArtifact } from "./memo.js";
import type { CreditPolicy } from "./policy.js";
import type { SnapshotStore } from "./snapshots.js";
import type { SolanaKeypair } from "./solana.js";
import type { Brief, LedgerEntry } from "./types.js";

/**
 * Deterministic watchlist scheduler — the agent loop.
 *
 * poll → diff → brief → anchor, on a fixed call plan, with NO language
 * model anywhere in the control flow: every decision below is an
 * arithmetic rule over the credit budget, and every decision (including
 * the calls NOT made) is written to the decision log with its reason.
 *
 * Failure behaviour: a failed call never kills the cycle. The brief
 * degrades to PARTIAL with the failure named, and the remaining calls
 * still run — the opposite of the stage-1 skeleton's hard-stop.
 */

export interface WatchToken {
  id: string; // CoinGecko coin id
  symbol: string;
  mint: string; // Solana mint address
}

/** ±5 long-tail Solana tokens (established DEX tokens outside the majors). */
export const DEFAULT_WATCHLIST: WatchToken[] = [
  { id: "bonk", symbol: "BONK", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
  { id: "jupiter-exchange-solana", symbol: "JUP", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
  { id: "dogwifcoin", symbol: "WIF", mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm" },
  { id: "popcat", symbol: "POPCAT", mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr" },
  { id: "orca", symbol: "ORCA", mint: "orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE" },
];

export interface MeterDataSource {
  fetchCall(args: {
    endpoint: string;
    path: string;
    params?: Record<string, string>;
    briefId?: string | null;
  }): Promise<{ callId: string; data: unknown; entry: LedgerEntry }>;
}

interface WatchState {
  at: string;
  prices: Record<string, number>;
}

export interface CycleResult {
  brief: Brief;
  decisions: string[];
  failures: string[];
  anchor: AnchorArtifact;
}

export class WatchlistScheduler {
  private readonly statePath: string;
  private readonly decisionsPath: string;
  private readonly anchorsDir: string;

  constructor(
    private readonly source: MeterDataSource,
    private readonly ledger: Ledger,
    private readonly snapshots: SnapshotStore,
    private readonly policy: CreditPolicy,
    private readonly dataDir: string,
    private readonly watchlist: WatchToken[] = DEFAULT_WATCHLIST,
    private readonly now: () => Date = () => new Date(),
    private readonly anchorKeypair: SolanaKeypair | null = null,
    private readonly anchorBlockhashProvider?: () => Promise<string>,
  ) {
    this.statePath = join(dataDir, "watch-state.json");
    this.decisionsPath = join(dataDir, "decisions.log");
    this.anchorsDir = join(dataDir, "anchors");
  }

  private async logDecisions(briefId: string, decisions: string[]): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    const lines = decisions.map(
      (d) => `${this.now().toISOString()} ${briefId} ${d}`,
    );
    await appendFile(this.decisionsPath, lines.join("\n") + "\n");
  }

  private async loadState(): Promise<WatchState | null> {
    try {
      return JSON.parse(await readFile(this.statePath, "utf8")) as WatchState;
    } catch {
      return null;
    }
  }

  async runCycle(briefId: string): Promise<CycleResult> {
    const decisions: string[] = [];
    const failures: string[] = [];
    const callIds: string[] = [];
    const entries = () => this.ledger.all();

    const corePlan: Array<{ endpoint: string; path: string; params: Record<string, string> }> = [
      {
        endpoint: "simple_price",
        path: KeyEndpoints.simplePrice({
          ids: this.watchlist.map((t) => t.id).join(","),
          vs_currencies: "usd",
          include_market_cap: "true",
          include_24hr_vol: "true",
          include_24hr_change: "true",
        }),
        params: { ids: this.watchlist.map((t) => t.id).join(",") },
      },
      {
        endpoint: "onchain_token_price",
        path: KeyEndpoints.onchainTokenPrice(
          "solana",
          this.watchlist.map((t) => t.mint).join(","),
        ),
        params: { network: "solana", addresses: this.watchlist.map((t) => t.mint).join(",") },
      },
    ];

    // --- spending decisions, made BEFORE any call -------------------------
    const caps = this.policy.caps;
    const usageBefore = this.policy.dailyUsage(entries(), this.now());
    const coreCost = corePlan.reduce((s, c) => s + creditCostFor(c.endpoint), 0);
    const optionalCost = creditCostFor("trending_pools");
    const projectedPct = Math.round(
      ((usageBefore + coreCost + optionalCost) / caps.dailyCapCredits) * 100,
    );
    let runTrending = true;
    if (projectedPct >= 80) {
      runTrending = false;
      decisions.push(
        `skip trending_pools: daily cap ${projectedPct}% used (projected, threshold 80%)`,
      );
    } else if (
      this.policy.briefUsage(entries(), briefId) + coreCost + optionalCost >
      caps.perBriefCapCredits
    ) {
      runTrending = false;
      decisions.push(
        `skip trending_pools: per-brief cap ${caps.perBriefCapCredits} credits would be exceeded`,
      );
    } else {
      decisions.push(
        `run trending_pools: daily cap ${projectedPct}% used (projected), within budget`,
      );
    }

    // --- poll -------------------------------------------------------------
    let priceData: any = null;
    let priceCallId: string | null = null;
    for (const call of corePlan) {
      try {
        const { callId, data } = await this.source.fetchCall({ ...call, briefId });
        callIds.push(callId);
        if (call.endpoint === "simple_price") {
          priceData = data;
          priceCallId = callId;
        }
      } catch (err) {
        failures.push(
          `${call.endpoint} failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    if (runTrending) {
      try {
        const { callId } = await this.source.fetchCall({
          endpoint: "trending_pools",
          path: KeyEndpoints.trendingPools("solana"),
          params: { network: "solana" },
          briefId,
        });
        callIds.push(callId);
      } catch (err) {
        failures.push(
          `trending_pools failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    // --- diff ---------------------------------------------------------------
    const diffClaims: Brief["claims"] = [];
    if (priceData && priceCallId) {
      const prev = await this.loadState();
      const prices: Record<string, number> = {};
      for (const t of this.watchlist) {
        const usd = priceData?.[t.id]?.usd;
        if (typeof usd === "number") prices[t.id] = usd;
      }
      if (prev) {
        for (const t of this.watchlist) {
          const before = prev.prices[t.id];
          const after = prices[t.id];
          if (before !== undefined && after !== undefined && before !== 0) {
            const pct = ((after - before) / before) * 100;
            diffClaims.push({
              callId: priceCallId,
              text: `${t.symbol}: price moved ${pct >= 0 ? "+" : ""}${pct.toFixed(2)}% since previous poll (${prev.at})`,
            });
          }
        }
      } else {
        decisions.push("no previous snapshot: baseline recorded, no diff claims this cycle");
      }
      await mkdir(this.dataDir, { recursive: true });
      const state: WatchState = { at: this.now().toISOString(), prices };
      await writeFile(this.statePath, JSON.stringify(state, null, 2));
    }

    // --- brief --------------------------------------------------------------
    const partialReasons = [
      ...failures,
      ...decisions.filter((d) => d.startsWith("skip ")),
    ];
    const brief = await buildBriefFromSnapshots({
      briefId,
      title: "MeterMind brief — Solana long-tail watchlist",
      callIds,
      ledger: entries(),
      snapshots: this.snapshots,
      partialReason: partialReasons.length ? partialReasons.join("; ") : null,
    });
    brief.claims.push(...diffClaims);
    brief.generatedAt = this.now().toISOString();

    // --- anchor (constructed, never broadcast) ------------------------------
    const blockhash =
      this.anchorKeypair && this.anchorBlockhashProvider
        ? await this.anchorBlockhashProvider()
        : undefined;
    const anchor = buildAnchorArtifact({
      brief,
      ledger: entries(),
      keypair: this.anchorKeypair,
      recentBlockhash: blockhash,
    });
    await mkdir(this.anchorsDir, { recursive: true });
    await writeFile(
      join(this.anchorsDir, `${briefId}.json`),
      JSON.stringify(anchor, null, 2),
    );
    decisions.push(
      anchor.transactionBase64
        ? `anchor memo constructed for ${briefId} (not broadcast)`
        : `anchor hashes computed for ${briefId} (no keypair configured — hashes only)`,
    );

    await this.logDecisions(briefId, decisions);
    return { brief, decisions, failures, anchor };
  }
}
