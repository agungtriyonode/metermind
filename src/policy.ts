import { atomicToUsdc } from "./x402.js";
import type {
  LedgerEntry,
  PaymentRequirement,
  PolicyConfig,
  PolicyDecision,
} from "./types.js";

/**
 * The budget policy engine — MeterMind's signature discipline.
 *
 * Every payment requirement quoted by a 402 challenge is checked BEFORE any
 * signature exists. All checks must pass; every failure is reported, and a
 * failure is final for that call (the caller degrades to a partial brief,
 * never retries around the policy).
 *
 * Checks: network allowlist · payTo allowlist · mint allowlist ·
 * per-call cap · per-brief cap (incl. the quoted call) · daily cap.
 * Prices come from the challenge itself — nothing is hardcoded here.
 */
export class PolicyEngine {
  constructor(private readonly config: PolicyConfig) {}

  check(args: {
    requirement: PaymentRequirement;
    briefId: string | null;
    ledger: LedgerEntry[]; // full ledger, for spend totals
    now?: Date;
  }): PolicyDecision {
    const { requirement, briefId, ledger } = args;
    const now = args.now ?? new Date();
    const reasons: string[] = [];
    const quotedUsdc = atomicToUsdc(requirement.amount);

    if (!this.config.allowedNetworks.includes(requirement.network)) {
      reasons.push(`network not allowlisted: ${requirement.network}`);
    }
    if (!this.config.allowedPayTo.includes(requirement.payTo)) {
      reasons.push(`payTo not allowlisted: ${requirement.payTo}`);
    }
    if (!this.config.allowedMints.includes(requirement.asset)) {
      reasons.push(`asset/mint not allowlisted: ${requirement.asset}`);
    }
    if (quotedUsdc > this.config.perCallCapUsdc) {
      reasons.push(
        `quoted $${quotedUsdc} exceeds per-call cap $${this.config.perCallCapUsdc}`,
      );
    }

    const settled = ledger.filter((e) => e.status === "paid");
    if (briefId) {
      const briefSpend = settled
        .filter((e) => e.briefId === briefId)
        .reduce((sum, e) => sum + (e.paidUsdc ?? 0), 0);
      if (briefSpend + quotedUsdc > this.config.perBriefCapUsdc) {
        reasons.push(
          `brief spend $${briefSpend} + quoted $${quotedUsdc} exceeds per-brief cap $${this.config.perBriefCapUsdc}`,
        );
      }
    }
    const dayStart = new Date(now);
    dayStart.setUTCHours(0, 0, 0, 0);
    const dailySpend = settled
      .filter((e) => new Date(e.createdAt) >= dayStart)
      .reduce((sum, e) => sum + (e.paidUsdc ?? 0), 0);
    if (dailySpend + quotedUsdc > this.config.dailyCapUsdc) {
      reasons.push(
        `daily spend $${dailySpend} + quoted $${quotedUsdc} exceeds daily cap $${this.config.dailyCapUsdc}`,
      );
    }

    return { allowed: reasons.length === 0, reasons };
  }
}

/**
 * Credit-denominated policy for the CORE data path (CoinGecko key).
 * Same discipline as the USDC engine — caps checked BEFORE the call is
 * made, every failure reported — but the budget unit is API credits:
 * the Analyst plan's call credits are the resource the agent must not
 * waste. Credit costs per endpoint are local accounting values (see
 * keyclient.ts creditCostFor), not numbers charged by anyone.
 */
export interface CreditPolicyConfig {
  perCallCapCredits: number;
  perBriefCapCredits: number;
  dailyCapCredits: number;
}

export class CreditPolicy {
  constructor(private readonly config: CreditPolicyConfig) {}

  get caps(): CreditPolicyConfig {
    return this.config;
  }

  /** Credits already consumed today (UTC) according to the ledger. */
  dailyUsage(ledger: LedgerEntry[], now = new Date()): number {
    const dayStart = new Date(now);
    dayStart.setUTCHours(0, 0, 0, 0);
    return ledger
      .filter(
        (e) =>
          e.unit === "api_credits" &&
          e.status === "paid" &&
          new Date(e.createdAt) >= dayStart,
      )
      .reduce((sum, e) => sum + (e.creditCost ?? 0), 0);
  }

  briefUsage(ledger: LedgerEntry[], briefId: string): number {
    return ledger
      .filter((e) => e.unit === "api_credits" && e.status === "paid" && e.briefId === briefId)
      .reduce((sum, e) => sum + (e.creditCost ?? 0), 0);
  }

  check(args: {
    costCredits: number;
    briefId: string | null;
    ledger: LedgerEntry[];
    now?: Date;
  }): PolicyDecision {
    const now = args.now ?? new Date();
    const reasons: string[] = [];
    if (args.costCredits > this.config.perCallCapCredits) {
      reasons.push(
        `call cost ${args.costCredits} credits exceeds per-call cap ${this.config.perCallCapCredits} credits`,
      );
    }
    if (args.briefId) {
      const briefSpend = this.briefUsage(args.ledger, args.briefId);
      if (briefSpend + args.costCredits > this.config.perBriefCapCredits) {
        reasons.push(
          `brief spend ${briefSpend} + quoted ${args.costCredits} credits exceeds per-brief cap ${this.config.perBriefCapCredits} credits`,
        );
      }
    }
    const dailySpend = this.dailyUsage(args.ledger, now);
    if (dailySpend + args.costCredits > this.config.dailyCapCredits) {
      reasons.push(
        `daily spend ${dailySpend} + quoted ${args.costCredits} credits exceeds daily cap ${this.config.dailyCapCredits} credits`,
      );
    }
    return { allowed: reasons.length === 0, reasons };
  }
}

export function defaultCreditPolicy(): CreditPolicyConfig {
  return {
    perCallCapCredits: Number(process.env.METERMIND_PER_CALL_CAP_CREDITS ?? 5),
    perBriefCapCredits: Number(process.env.METERMIND_PER_BRIEF_CAP_CREDITS ?? 20),
    dailyCapCredits: Number(process.env.METERMIND_DAILY_CAP_CREDITS ?? 1000),
  };
}

export function defaultPolicy(): PolicyConfig {
  return {
    perCallCapUsdc: Number(process.env.METERMIND_PER_CALL_CAP_USDC ?? 0.01),
    perBriefCapUsdc: Number(process.env.METERMIND_PER_BRIEF_CAP_USDC ?? 0.05),
    dailyCapUsdc: Number(process.env.METERMIND_DAILY_CAP_USDC ?? 0.25),
    allowedPayTo: (
      process.env.METERMIND_ALLOWED_PAYTO ??
      "8XhngTRitTcUJMiaDJ6azw8GRSiFPpwhnmV3HYQLHUpL"
    ).split(","),
    allowedMints: (
      process.env.METERMIND_ALLOWED_MINTS ??
      "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
    ).split(","),
    allowedNetworks: (
      process.env.METERMIND_ALLOWED_NETWORKS ??
      "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"
    ).split(","),
  };
}
