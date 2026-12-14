import { randomUUID } from "node:crypto";
import type { PaymentRequirement } from "./types.js";
import {
  buildVersionedTransaction,
  getAssociatedTokenAddress,
  keypairFromBase58Secret,
  loadKeypairFile,
  memoInstruction,
  setComputeUnitLimit,
  setComputeUnitPrice,
  transferChecked,
  type SolanaKeypair,
} from "./solana.js";

/**
 * The pluggable signing step. Everything chain-specific lives behind this
 * interface: the policy engine, ledger, and client never touch a key.
 *
 * Default is ALWAYS the NullSigner. The real Solana signer activates only
 * when the operator explicitly opts in (METERMIND_X402_LIVE=1 + a keypair
 * path) — x402 live payment is an opt-in module, not a product requirement:
 * MeterMind's core data path is the CoinGecko Analyst key (see keyclient.ts).
 */
export interface PaymentSigner {
  /** Public address of the paying wallet, or null when no wallet is configured. */
  payerAddress(): string | null;
  /** Produce the x402 payload for one accepted payment requirement. */
  signPayment(requirement: PaymentRequirement): Promise<unknown>;
}

export class NullSigner implements PaymentSigner {
  payerAddress(): string | null {
    return null;
  }
  async signPayment(): Promise<unknown> {
    throw new Error(
      "No payment signer configured. Live x402 payment is an opt-in module and " +
        "stays disabled until an operator with a funded wallet enables it — see README.",
    );
  }
}

// Reference x402 SVM exact-scheme parameters (coinbase/x402 defaults).
export const X402_COMPUTE_UNIT_LIMIT = 20000;
export const X402_COMPUTE_UNIT_PRICE_MICROLAMPORTS = 1n;

export interface SolanaSignerOptions {
  keypair?: SolanaKeypair;
  keypairPath?: string;
  secretBase58?: string;
  rpcUrl?: string;
  /** Injectable for offline tests: returns a recent blockhash (base58). */
  blockhashProvider?: () => Promise<string>;
  /** Injectable memo nonce for deterministic tests. */
  memoNonce?: () => string;
}

/**
 * Solana keypair signer for the x402 `exact` scheme (v2).
 *
 * Builds the reference transaction shape —
 *   SetComputeUnitLimit · SetComputeUnitPrice · TransferChecked(USDC) · Memo(nonce)
 * — as a v0 transaction whose fee payer is the facilitator named in
 * `requirement.extra.feePayer`. The agent keypair signs as token authority;
 * the fee-payer signature slot is left empty for the facilitator to
 * complete. Returns the payload `{ transaction: <base64> }` for
 * buildPaymentSignatureHeader(). This module NEVER broadcasts: settlement
 * is the facilitator's job after the signed payload is resubmitted.
 */
export class SolanaSigner implements PaymentSigner {
  private keypair: SolanaKeypair | null;
  private readonly rpcUrl: string;
  private readonly blockhashProvider?: () => Promise<string>;
  private readonly memoNonce: () => string;

  constructor(private readonly options: SolanaSignerOptions = {}) {
    this.keypair = options.keypair ?? null;
    this.rpcUrl = options.rpcUrl ?? "https://api.mainnet-beta.solana.com";
    this.blockhashProvider = options.blockhashProvider;
    this.memoNonce = options.memoNonce ?? (() => randomUUID());
  }

  /** Lazy key load: file IO happens on first use, not at construction. */
  private async ensureKeypair(): Promise<SolanaKeypair> {
    if (this.keypair) return this.keypair;
    if (this.options.secretBase58) {
      this.keypair = keypairFromBase58Secret(this.options.secretBase58);
    } else if (this.options.keypairPath) {
      this.keypair = await loadKeypairFile(this.options.keypairPath);
    } else {
      throw new Error(
        "SolanaSigner has no key material: pass a keypair, a keypairPath, or a base58 secret.",
      );
    }
    return this.keypair;
  }

  payerAddress(): string | null {
    return this.keypair?.address ?? null;
  }

  /** Synchronous address once a keypair object was injected (tests, anchor). */
  async payerAddressResolved(): Promise<string> {
    return (await this.ensureKeypair()).address;
  }

  private async recentBlockhash(): Promise<string> {
    if (this.blockhashProvider) return this.blockhashProvider();
    const res = await fetch(this.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getLatestBlockhash",
        params: [{ commitment: "finalized" }],
      }),
    });
    if (!res.ok) throw new Error(`RPC getLatestBlockhash failed: HTTP ${res.status}`);
    const body: any = await res.json();
    const blockhash = body?.result?.value?.blockhash;
    if (!blockhash) throw new Error("RPC getLatestBlockhash returned no blockhash");
    return blockhash;
  }

  async signPayment(requirement: PaymentRequirement): Promise<unknown> {
    if (requirement.scheme !== "exact") {
      throw new Error(`unsupported x402 scheme: ${requirement.scheme}`);
    }
    if (!requirement.network.startsWith("solana:")) {
      throw new Error(`SolanaSigner cannot pay on network: ${requirement.network}`);
    }
    const feePayer = (requirement.extra as any)?.feePayer as string | undefined;
    if (!feePayer) {
      throw new Error("x402 requirement carries no extra.feePayer (facilitator) — refusing to self-pay fees");
    }
    const keypair = await this.ensureKeypair();
    const payer = keypair.address;
    const source = getAssociatedTokenAddress(payer, requirement.asset);
    const destination = getAssociatedTokenAddress(requirement.payTo, requirement.asset);
    const blockhash = await this.recentBlockhash();
    const { transactionBase64 } = buildVersionedTransaction({
      feePayer,
      recentBlockhash: blockhash,
      instructions: [
        setComputeUnitLimit(X402_COMPUTE_UNIT_LIMIT),
        setComputeUnitPrice(X402_COMPUTE_UNIT_PRICE_MICROLAMPORTS),
        transferChecked({
          source,
          mint: requirement.asset,
          destination,
          authority: payer,
          amountAtomic: BigInt(requirement.amount),
          decimals: 6,
        }),
        memoInstruction(this.memoNonce()),
      ],
      signers: new Map([[payer, keypair.secretKey]]),
    });
    return { transaction: transactionBase64 };
  }
}

/**
 * Signer selection. NullSigner unless the operator EXPLICITLY opts into the
 * x402 live module: METERMIND_X402_LIVE=1 AND key material configured
 * (METERMIND_WALLET_KEYPAIR_PATH — a file outside the repo or git-ignored —
 * or METERMIND_WALLET_SECRET_BASE58 from a git-ignored .env).
 */
export function createSignerFromEnv(env: NodeJS.ProcessEnv = process.env): PaymentSigner {
  if (env.METERMIND_X402_LIVE !== "1") return new NullSigner();
  if (!env.METERMIND_WALLET_KEYPAIR_PATH && !env.METERMIND_WALLET_SECRET_BASE58) {
    return new NullSigner();
  }
  return new SolanaSigner({
    keypairPath: env.METERMIND_WALLET_KEYPAIR_PATH,
    secretBase58: env.METERMIND_WALLET_SECRET_BASE58,
    rpcUrl: env.METERMIND_SOLANA_RPC_URL,
  });
}
