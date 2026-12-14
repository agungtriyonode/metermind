// Core types for MeterMind. Money is always tracked in atomic units (bigint-safe
// strings) AND in decimal USDC for display; prices are only ever read from a live
// 402 challenge, never assumed.

/** One entry of the `accepts` array in an x402 v2 payment-required challenge. */
export interface PaymentRequirement {
  scheme: string; // "exact"
  network: string; // CAIP-2, e.g. "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"
  amount: string; // atomic units of `asset`, e.g. "5000" = 0.005 USDC
  asset: string; // mint (Solana) or contract (EVM)
  payTo: string;
  maxTimeoutSeconds: number;
  extra?: Record<string, unknown>; // Solana: { feePayer } · EVM: { name, version }
}

/** Decoded `payment-required` header (x402 v2). */
export interface PaymentRequired {
  x402Version: number;
  resource: { url: string; description?: string; mimeType?: string };
  accepts: PaymentRequirement[];
  extensions?: Record<string, unknown>;
}

/** Decoded `payment-response` header returned after a settled payment. */
export interface PaymentReceipt {
  success: boolean;
  transaction: string; // on-chain transaction signature / hash
  network: string;
  payer: string;
  errorReason?: string | null;
}

export type LedgerStatus =
  | "pending" // row written BEFORE any signature exists
  | "paid" // settled; receipt captured from our own signed request
  | "denied" // policy engine refused; nothing signed
  | "failed" // signing/settlement failed after policy approval
  | "unpaid_200"; // server answered 200 without payment (CDN cache anomaly — see SPIKE.md)

export interface LedgerEntry {
  callId: string;
  briefId: string | null;
  endpoint: string; // logical name, e.g. "simple_price"
  url: string;
  params: Record<string, string>;
  /** Billing denomination of this call. "api_credits" = the core key path
   *  (CoinGecko Analyst/demo key; budget accounting in API credits).
   *  "usdc" = the opt-in x402 path. Absent on stage-1 rows (= "usdc"). */
  unit?: "usdc" | "api_credits";
  quotedCredits?: number | null; // key path: local credit cost quoted pre-call
  creditCost?: number | null; // key path: credits consumed once settled
  quotedAmountAtomic: string | null; // from the 402 challenge
  quotedUsdc: number | null;
  paidAmountAtomic: string | null;
  paidUsdc: number | null;
  network: string | null;
  asset: string | null;
  payTo: string | null;
  txSignature: string | null; // receipt — only from OUR OWN settled request
  payer: string | null;
  status: LedgerStatus;
  denyReason: string | null;
  snapshotPath: string | null;
  createdAt: string; // ISO
  settledAt: string | null; // ISO
}

export interface PolicyConfig {
  perCallCapUsdc: number;
  perBriefCapUsdc: number;
  dailyCapUsdc: number;
  allowedPayTo: string[];
  allowedMints: string[];
  allowedNetworks: string[];
}

export interface PolicyDecision {
  allowed: boolean;
  reasons: string[]; // every failed check, human-readable
}

/** A single observation claim in a brief. Claims are observations only —
 *  price/volume/liquidity/pool changes. Never a signal or a recommendation. */
export interface BriefClaim {
  text: string;
  callId: string; // citation: the purchased call this claim is grounded in
}

export interface Brief {
  briefId: string;
  title: string;
  generatedAt: string;
  claims: BriefClaim[];
  callIds: string[];
  totalCostUsdc: number;
  totalCredits: number; // API credits consumed (key path)
  partial: boolean; // true when a hard-stop truncated data collection
  partialReason: string | null;
}
