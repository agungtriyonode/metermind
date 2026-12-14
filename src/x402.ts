import type { PaymentReceipt, PaymentRequired, PaymentRequirement } from "./types.js";

/** USDC has 6 decimals on every network CoinGecko offers for x402. */
export const USDC_DECIMALS = 6;

export function atomicToUsdc(amountAtomic: string): number {
  return Number(amountAtomic) / 10 ** USDC_DECIMALS;
}

function b64decodeJson<T>(value: string): T {
  return JSON.parse(Buffer.from(value, "base64").toString("utf8")) as T;
}

function b64encodeJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64");
}

/** Parse the `payment-required` response header of an HTTP 402 (x402 v2). */
export function parsePaymentRequired(headers: Headers): PaymentRequired {
  const raw = headers.get("payment-required");
  if (!raw) throw new Error("402 response without a payment-required header");
  const parsed = b64decodeJson<PaymentRequired>(raw);
  if (!Array.isArray(parsed.accepts) || parsed.accepts.length === 0) {
    throw new Error("payment-required header carries no accepts[] options");
  }
  return parsed;
}

/** Parse the `payment-response` header of a settled request. Null when absent. */
export function parsePaymentResponse(headers: Headers): PaymentReceipt | null {
  const raw = headers.get("payment-response");
  if (!raw) return null;
  try {
    return b64decodeJson<PaymentReceipt>(raw);
  } catch {
    return null;
  }
}

/** Pick the Solana mainnet requirement from a challenge, if offered. */
export function selectSolanaRequirement(
  challenge: PaymentRequired,
): PaymentRequirement | null {
  return (
    challenge.accepts.find(
      (a) => a.scheme === "exact" && a.network.startsWith("solana:"),
    ) ?? null
  );
}

/**
 * Build the PAYMENT-SIGNATURE header value (x402 v2) around a signer-produced
 * payload. The signer owns everything chain-specific (building + signing the
 * transfer); this function only wraps it in the protocol envelope.
 */
export function buildPaymentSignatureHeader(args: {
  challenge: PaymentRequired;
  accepted: PaymentRequirement;
  payload: unknown;
}): string {
  return b64encodeJson({
    x402Version: args.challenge.x402Version,
    resource: args.challenge.resource,
    accepted: args.accepted,
    payload: args.payload,
  });
}
