import { createHash } from "node:crypto";
import type { Brief, LedgerEntry } from "./types.js";
import {
  buildVersionedTransaction,
  memoInstruction,
  type SolanaKeypair,
} from "./solana.js";

/**
 * Memo anchor — MeterMind's primary Solana-side verification layer.
 *
 * Every brief gets a content hash; the whole cost ledger gets a root hash.
 * Both go into one SPL Memo text: `metermind:anchor:v1:<briefHash>:<ledgerRoot>`.
 * Anyone can later recompute the two hashes from the published brief +
 * ledger and check them against the memo carried by the anchor transaction.
 *
 * Stage 2 constructs the signed anchor transaction but NEVER broadcasts it —
 * this module contains no send path at all. Broadcasting is a separate,
 * explicit operator step once an agent wallet exists.
 */

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, v]) => [k, canonicalize(v)]),
    );
  }
  return value;
}

export function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function hashBrief(brief: Brief): string {
  return sha256Hex(JSON.stringify(canonicalize(brief)));
}

/** Root hash over the ledger: sha256 of the concatenated per-entry hashes
 *  (entries sorted by callId, so the root is order-stable). */
export function ledgerRoot(entries: LedgerEntry[]): string {
  const leaves = [...entries]
    .sort((a, b) => (a.callId < b.callId ? -1 : 1))
    .map((e) => Buffer.from(sha256Hex(JSON.stringify(canonicalize(e))), "hex"));
  return sha256Hex(Buffer.concat(leaves));
}

export function anchorMemoText(briefHash: string, root: string): string {
  return `metermind:anchor:v1:${briefHash}:${root}`;
}

export interface AnchorArtifact {
  briefId: string;
  briefHash: string;
  ledgerRoot: string;
  memoText: string;
  /** Base64 of the constructed (signed) anchor transaction, or null when no
   *  agent keypair is configured. NEVER broadcast by this codebase. */
  transactionBase64: string | null;
  feePayer: string | null;
  broadcast: false;
  note: string;
}

export function buildAnchorArtifact(args: {
  brief: Brief;
  ledger: LedgerEntry[];
  keypair?: SolanaKeypair | null;
  recentBlockhash?: string;
}): AnchorArtifact {
  const briefHash = hashBrief(args.brief);
  const root = ledgerRoot(args.ledger);
  const memoText = anchorMemoText(briefHash, root);
  if (!args.keypair || !args.recentBlockhash) {
    return {
      briefId: args.brief.briefId,
      briefHash,
      ledgerRoot: root,
      memoText,
      transactionBase64: null,
      feePayer: null,
      broadcast: false,
      note: "hashes computed; anchor transaction construction needs an agent keypair + blockhash (verified offline in the stage-2 selftest)",
    };
  }
  const { transactionBase64 } = buildVersionedTransaction({
    feePayer: args.keypair.address,
    recentBlockhash: args.recentBlockhash,
    instructions: [memoInstruction(memoText)],
    signers: new Map([[args.keypair.address, args.keypair.secretKey]]),
  });
  return {
    briefId: args.brief.briefId,
    briefHash,
    ledgerRoot: root,
    memoText,
    transactionBase64,
    feePayer: args.keypair.address,
    broadcast: false,
    note: "anchor transaction constructed and signed locally; NOT broadcast (no send path exists in this codebase)",
  };
}
