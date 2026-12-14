import type { SnapshotStore } from "./snapshots.js";
import type { Brief, BriefClaim, LedgerEntry } from "./types.js";

/**
 * Brief construction + rendering.
 *
 * A brief is a set of OBSERVATIONS (price delta, volume, liquidity, pool
 * changes) where every claim cites the call that bought its data. There is
 * deliberately no claim type for signals, predictions, or recommendations —
 * the renderer cannot express them.
 */

export async function buildBriefFromSnapshots(args: {
  briefId: string;
  title: string;
  callIds: string[];
  ledger: LedgerEntry[];
  snapshots: SnapshotStore;
  partialReason?: string | null;
}): Promise<Brief> {
  const claims: BriefClaim[] = [];
  let totalCostUsdc = 0;
  let totalCredits = 0;

  for (const callId of args.callIds) {
    const entry = args.ledger.find((e) => e.callId === callId);
    if (!entry) continue;
    if (entry.status === "paid") {
      totalCostUsdc += entry.paidUsdc ?? 0;
      if (entry.unit === "api_credits") totalCredits += entry.creditCost ?? 0;
    }
    if (!entry.snapshotPath) continue;
    const data: any = await args.snapshots.load(callId);

    if (entry.endpoint === "simple_price") {
      for (const [coin, v] of Object.entries<any>(data)) {
        claims.push({
          callId,
          text:
            `${coin}: price $${v.usd}` +
            (v.usd_24h_change !== undefined
              ? `, 24h change ${Number(v.usd_24h_change).toFixed(2)}%`
              : "") +
            (v.usd_24h_vol !== undefined
              ? `, 24h volume $${Math.round(v.usd_24h_vol).toLocaleString("en-US")}`
              : "") +
            (v.usd_market_cap !== undefined
              ? `, market cap $${Math.round(v.usd_market_cap).toLocaleString("en-US")}`
              : ""),
        });
      }
    }

    if (entry.endpoint === "trending_pools") {
      const pools: any[] = data?.data ?? [];
      claims.push({
        callId,
        text: `Solana trending pools: ${pools.length} pools returned in this snapshot`,
      });
      for (const pool of pools.slice(0, 3)) {
        const a = pool.attributes ?? {};
        claims.push({
          callId,
          text:
            `pool ${a.name}: reserve $${Math.round(Number(a.reserve_in_usd ?? 0)).toLocaleString("en-US")}` +
            `, 24h volume $${Math.round(Number(a.volume_usd?.h24 ?? 0)).toLocaleString("en-US")}` +
            `, 24h price change ${a.price_change_percentage?.h24 ?? "?"}%`,
        });
      }
    }

    if (entry.endpoint === "onchain_token_price") {
      const attrs = data?.data?.attributes ?? {};
      const prices: Record<string, string> = attrs.token_prices ?? {};
      for (const [address, price] of Object.entries(prices)) {
        claims.push({
          callId,
          text: `onchain price ${address}: $${price}`,
        });
      }
    }
  }

  return {
    briefId: args.briefId,
    title: args.title,
    generatedAt: new Date().toISOString(),
    claims,
    callIds: args.callIds,
    totalCostUsdc,
    totalCredits,
    partial: Boolean(args.partialReason),
    partialReason: args.partialReason ?? null,
  };
}

export function renderBriefMarkdown(brief: Brief, ledger: LedgerEntry[]): string {
  const lines: string[] = [
    `# ${brief.title}`,
    ``,
    `Generated: ${brief.generatedAt} · Brief: ${brief.briefId}`,
  ];
  if (brief.partial) {
    lines.push(
      ``,
      `> ⚠️ PARTIAL BRIEF — data collection stopped early: ${brief.partialReason}`,
    );
  }
  lines.push(``, `## Observations`, ``);
  for (const claim of brief.claims) {
    lines.push(`- ${claim.text} [${claim.callId}]`);
  }
  lines.push(``, `## What this brief cost`, ``);
  for (const callId of brief.callIds) {
    const e = ledger.find((x) => x.callId === callId);
    if (!e) continue;
    if (e.status === "paid" && e.unit === "api_credits") {
      lines.push(
        `- ${e.callId} · ${e.endpoint} · ${e.creditCost ?? 0} API credits · CoinGecko key path`,
      );
    } else if (e.status === "paid") {
      const receipt = e.txSignature?.startsWith("FIXTURE")
        ? `${e.txSignature} (sample receipt — live captures replace fixtures in stage 2)`
        : e.txSignature
          ? `https://solscan.io/tx/${e.txSignature}`
          : "—";
      lines.push(
        `- ${e.callId} · ${e.endpoint} · paid $${(e.paidUsdc ?? 0).toFixed(3)} USDC · receipt: ${receipt}`,
      );
    } else {
      lines.push(
        `- ${e.callId} · ${e.endpoint} · ${e.status}${e.denyReason ? ` (${e.denyReason})` : ""}`,
      );
    }
  }
  lines.push(``, `**Total data cost of this brief: ` +
    (brief.totalCredits > 0
      ? `${brief.totalCredits} API credits`
      : `$${brief.totalCostUsdc.toFixed(3)} USDC`) +
    `**`, ``);
  lines.push(
    brief.totalCredits > 0
      ? `Data: CoinGecko API (Analyst/demo key) · Budget unit: API credits · Verification: Solana Memo anchor`
      : `Data: CoinGecko via x402 · Payments: USDC on Solana`,
  );
  return lines.join("\n");
}

export function renderLedgerMarkdown(entries: LedgerEntry[]): string {
  const lines: string[] = [
    `# MeterMind cost ledger`,
    ``,
    `| call | brief | endpoint | quoted | paid | status | tx / note |`,
    `|---|---|---|---|---|---|---|`,
  ];
  for (const e of entries) {
    const isCredits = e.unit === "api_credits";
    const note =
      e.status === "paid" && isCredits
        ? "CoinGecko key path"
        : e.status === "paid"
          ? (e.txSignature ?? "—")
          : e.status === "denied"
            ? (e.denyReason ?? "denied")
            : e.status;
    const quoted = isCredits
      ? e.quotedCredits != null
        ? `${e.quotedCredits} cr`
        : "—"
      : e.quotedUsdc !== null
        ? `$${e.quotedUsdc.toFixed(3)}`
        : "—";
    const paid = isCredits
      ? e.creditCost != null
        ? `${e.creditCost} cr`
        : "—"
      : e.paidUsdc !== null
        ? `$${e.paidUsdc.toFixed(3)}`
        : "—";
    lines.push(
      `| ${e.callId} | ${e.briefId ?? "—"} | ${e.endpoint} | ${quoted} | ${paid} | ${e.status} | ${note} |`,
    );
  }
  const totalUsdc = entries
    .filter((e) => e.status === "paid" && e.unit !== "api_credits")
    .reduce((s, e) => s + (e.paidUsdc ?? 0), 0);
  const totalCredits = entries
    .filter((e) => e.status === "paid" && e.unit === "api_credits")
    .reduce((s, e) => s + (e.creditCost ?? 0), 0);
  lines.push(
    ``,
    `**Total spent: ${totalCredits} API credits · $${totalUsdc.toFixed(3)} USDC**`,
  );
  return lines.join("\n");
}
