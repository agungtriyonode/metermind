import { createHash, createPrivateKey, createPublicKey, sign as edSign, verify as edVerify } from "node:crypto";
import { readFile } from "node:fs/promises";

/**
 * Minimal Solana primitives — just enough to construct and inspect the two
 * transaction shapes MeterMind needs (x402 exact payment, Memo anchor).
 * Implemented on node:crypto so the repo keeps zero runtime dependencies.
 * NOTHING in this module talks to a network or broadcasts anything.
 */

export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const ATA_PROGRAM_ID = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const COMPUTE_BUDGET_PROGRAM_ID = "ComputeBudget111111111111111111111111111111";

// ---------- base58 ----------

const B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const B58_MAP = new Map([...B58_ALPHABET].map((c, i) => [c, BigInt(i)]));

export function base58Encode(bytes: Uint8Array): string {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) {
    out = B58_ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  return "1".repeat(zeros) + out;
}

export function base58Decode(text: string): Buffer {
  let zeros = 0;
  while (zeros < text.length && text[zeros] === "1") zeros++;
  let n = 0n;
  for (const ch of text) {
    const v = B58_MAP.get(ch);
    if (v === undefined) throw new Error(`invalid base58 character: ${ch}`);
    n = n * 58n + v;
  }
  const body: number[] = [];
  while (n > 0n) {
    body.unshift(Number(n % 256n));
    n /= 256n;
  }
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(body)]);
}

// ---------- ed25519 keypairs (Solana format: 64 bytes = seed ‖ public key) ----------

export interface SolanaKeypair {
  secretKey: Buffer; // 64 bytes
  publicKey: Buffer; // 32 bytes
  address: string; // base58
}

function privateKeyFromSeed(seed: Buffer) {
  // PKCS#8 DER wrapper for an Ed25519 seed (RFC 8410).
  const der = Buffer.concat([
    Buffer.from("302e020100300506032b657004220420", "hex"),
    seed,
  ]);
  return createPrivateKey({ key: der, format: "der", type: "pkcs8" });
}

export function keypairFromSecretKey(secretKey: Uint8Array): SolanaKeypair {
  if (secretKey.length !== 64) {
    throw new Error(`Solana secret key must be 64 bytes, got ${secretKey.length}`);
  }
  const seed = Buffer.from(secretKey.subarray(0, 32));
  const pub = Buffer.from(secretKey.subarray(32, 64));
  const derived = publicKeyFromSeed(seed);
  if (!derived.equals(pub)) {
    throw new Error("secret key's public half does not match its seed");
  }
  return { secretKey: Buffer.from(secretKey), publicKey: pub, address: base58Encode(pub) };
}

export function publicKeyFromSeed(seed: Buffer): Buffer {
  const spki = createPublicKey(privateKeyFromSeed(seed)).export({
    format: "der",
    type: "spki",
  }) as Buffer;
  return Buffer.from(spki.subarray(spki.length - 32));
}

export function ed25519Sign(secretKey: Uint8Array, message: Uint8Array): Buffer {
  const seed = Buffer.from(secretKey.subarray(0, 32));
  return edSign(null, Buffer.from(message), privateKeyFromSeed(seed));
}

export function ed25519Verify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  const spki = Buffer.concat([
    Buffer.from("302a300506032b6570032100", "hex"),
    Buffer.from(publicKey),
  ]);
  const key = createPublicKey({ key: spki, format: "der", type: "spki" });
  return edVerify(null, Buffer.from(message), key, Buffer.from(signature));
}

/** Load a keypair from a Solana CLI-style JSON file (array of 64 numbers)
 *  or a file whose text content is the base58 secret key. The path is
 *  operator-supplied via env and must live OUTSIDE the repo (or in a
 *  git-ignored location) — this function only reads what it is given. */
export async function loadKeypairFile(path: string): Promise<SolanaKeypair> {
  const raw = (await readFile(path, "utf8")).trim();
  if (raw.startsWith("[")) {
    return keypairFromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]));
  }
  return keypairFromSecretKey(base58Decode(raw));
}

export function keypairFromBase58Secret(text: string): SolanaKeypair {
  return keypairFromSecretKey(base58Decode(text.trim()));
}

// ---------- program-derived addresses ----------

const ED25519_P = 2n ** 255n - 19n;
const ED25519_D =
  37095705934669439343138083508754565189542113879843219016388785533085940283555n;

function isOnEd25519Curve(pubkey: Uint8Array): boolean {
  const bytes = Buffer.from(pubkey);
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(bytes[i]);
  y &= (1n << 255n) - 1n; // clear the x-sign bit
  if (y >= ED25519_P) return false;
  const y2 = (y * y) % ED25519_P;
  const u = (y2 - 1n + ED25519_P) % ED25519_P;
  const v = (ED25519_D * y2 + 1n) % ED25519_P;
  // x² = u / v — on-curve iff x² is a quadratic residue (or zero)
  const x2 = (u * modPow(v, ED25519_P - 2n, ED25519_P)) % ED25519_P;
  if (x2 === 0n) return true;
  return modPow(x2, (ED25519_P - 1n) / 2n, ED25519_P) === 1n;
}

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

export function findProgramAddress(seeds: Uint8Array[], programId: string): string {
  const programBytes = base58Decode(programId);
  const marker = Buffer.from("ProgramDerivedAddress", "utf8");
  for (let bump = 255; bump >= 0; bump--) {
    const hash = createHash("sha256")
      .update(Buffer.concat([...seeds.map((s) => Buffer.from(s)), Buffer.from([bump]), programBytes, marker]))
      .digest();
    if (!isOnEd25519Curve(hash)) return base58Encode(hash);
  }
  throw new Error("no viable program-derived address bump");
}

export function getAssociatedTokenAddress(owner: string, mint: string): string {
  return findProgramAddress(
    [base58Decode(owner), base58Decode(TOKEN_PROGRAM_ID), base58Decode(mint)],
    ATA_PROGRAM_ID,
  );
}

// ---------- versioned (v0) transaction construction ----------

export interface AccountMeta {
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
}

export interface Instruction {
  programId: string;
  accounts: AccountMeta[];
  data: Buffer;
}

function shortvec(n: number): Buffer {
  const out: number[] = [];
  let v = n;
  for (;;) {
    const byte = v & 0x7f;
    v >>= 7;
    if (v === 0) {
      out.push(byte);
      break;
    }
    out.push(byte | 0x80);
  }
  return Buffer.from(out);
}

export interface CompiledMessage {
  messageBytes: Buffer;
  staticAccountKeys: string[];
  header: { numRequiredSignatures: number; numReadonlySignedAccounts: number; numReadonlyUnsignedAccounts: number };
}

/** Compile a v0 message. `feePayer` is always static key 0. Account
 *  privileges are merged across instructions, Solana-style. */
export function compileMessage(args: {
  feePayer: string;
  recentBlockhash: string;
  instructions: Instruction[];
}): CompiledMessage {
  const metas = new Map<string, { isSigner: boolean; isWritable: boolean }>();
  const add = (pubkey: string, isSigner: boolean, isWritable: boolean) => {
    const prev = metas.get(pubkey) ?? { isSigner: false, isWritable: false };
    metas.set(pubkey, {
      isSigner: prev.isSigner || isSigner,
      isWritable: prev.isWritable || isWritable,
    });
  };
  add(args.feePayer, true, true);
  for (const ix of args.instructions) {
    for (const a of ix.accounts) add(a.pubkey, a.isSigner, a.isWritable);
    add(ix.programId, false, false);
  }
  const entries = [...metas.entries()].map(([pubkey, m]) => ({ pubkey, ...m }));
  const writableSigners = entries.filter((e) => e.isSigner && e.isWritable);
  const readonlySigners = entries.filter((e) => e.isSigner && !e.isWritable);
  const writable = entries.filter((e) => !e.isSigner && e.isWritable);
  const readonly = entries.filter((e) => !e.isSigner && !e.isWritable);
  // feePayer first among writable signers
  writableSigners.sort((a, b) => (a.pubkey === args.feePayer ? -1 : b.pubkey === args.feePayer ? 1 : 0));
  const keys = [...writableSigners, ...readonlySigners, ...writable, ...readonly].map((e) => e.pubkey);
  const header = {
    numRequiredSignatures: writableSigners.length + readonlySigners.length,
    numReadonlySignedAccounts: readonlySigners.length,
    numReadonlyUnsignedAccounts: readonly.length,
  };
  const indexOf = new Map(keys.map((k, i) => [k, i]));
  const parts: Buffer[] = [
    Buffer.from([0x80, header.numRequiredSignatures, header.numReadonlySignedAccounts, header.numReadonlyUnsignedAccounts]),
    shortvec(keys.length),
    ...keys.map((k) => base58Decode(k)),
    base58Decode(args.recentBlockhash),
    shortvec(args.instructions.length),
  ];
  for (const ix of args.instructions) {
    parts.push(Buffer.from([indexOf.get(ix.programId)!]));
    parts.push(shortvec(ix.accounts.length));
    parts.push(Buffer.from(ix.accounts.map((a) => indexOf.get(a.pubkey)!)));
    parts.push(shortvec(ix.data.length));
    parts.push(ix.data);
  }
  parts.push(shortvec(0)); // no address lookup tables
  return { messageBytes: Buffer.concat(parts), staticAccountKeys: keys, header };
}

/** Build a serialized v0 transaction. `signers` maps address → secret key;
 *  required signers without a provided secret get an all-zero signature
 *  slot (partial signing — the x402 facilitator fills its own slot). */
export function buildVersionedTransaction(args: {
  feePayer: string;
  recentBlockhash: string;
  instructions: Instruction[];
  signers?: Map<string, Uint8Array>;
}): { transactionBytes: Buffer; transactionBase64: string; message: CompiledMessage } {
  const message = compileMessage(args);
  const numSigs = message.header.numRequiredSignatures;
  const signatures: Buffer[] = [];
  for (let i = 0; i < numSigs; i++) {
    const address = message.staticAccountKeys[i];
    const secret = args.signers?.get(address);
    signatures.push(secret ? ed25519Sign(secret, message.messageBytes) : Buffer.alloc(64));
  }
  const transactionBytes = Buffer.concat([
    shortvec(signatures.length),
    ...signatures,
    message.messageBytes,
  ]);
  return { transactionBytes, transactionBase64: transactionBytes.toString("base64"), message };
}

// ---------- transaction inspection (tests / verification) ----------

export interface ParsedInstruction {
  programId: string;
  accounts: string[];
  data: Buffer;
}

export interface ParsedTransaction {
  signatures: Buffer[];
  header: CompiledMessage["header"];
  staticAccountKeys: string[];
  recentBlockhash: string;
  instructions: ParsedInstruction[];
  messageBytes: Buffer;
}

export function parseVersionedTransaction(bytes: Buffer): ParsedTransaction {
  let offset = 0;
  const readShortvec = (): number => {
    let value = 0;
    let shift = 0;
    for (;;) {
      const byte = bytes[offset++];
      value |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) break;
      shift += 7;
    }
    return value;
  };
  const numSigs = readShortvec();
  const signatures: Buffer[] = [];
  for (let i = 0; i < numSigs; i++) {
    signatures.push(Buffer.from(bytes.subarray(offset, offset + 64)));
    offset += 64;
  }
  const messageStart = offset;
  if (bytes[offset++] !== 0x80) throw new Error("not a v0 transaction");
  const header = {
    numRequiredSignatures: bytes[offset++],
    numReadonlySignedAccounts: bytes[offset++],
    numReadonlyUnsignedAccounts: bytes[offset++],
  };
  const numKeys = readShortvec();
  const staticAccountKeys: string[] = [];
  for (let i = 0; i < numKeys; i++) {
    staticAccountKeys.push(base58Encode(bytes.subarray(offset, offset + 32)));
    offset += 32;
  }
  const recentBlockhash = base58Encode(bytes.subarray(offset, offset + 32));
  offset += 32;
  const numIx = readShortvec();
  const instructions: ParsedInstruction[] = [];
  for (let i = 0; i < numIx; i++) {
    const programId = staticAccountKeys[bytes[offset++]];
    const numAccounts = readShortvec();
    const accounts: string[] = [];
    for (let j = 0; j < numAccounts; j++) accounts.push(staticAccountKeys[bytes[offset++]]);
    const dataLen = readShortvec();
    const data = Buffer.from(bytes.subarray(offset, offset + dataLen));
    offset += dataLen;
    instructions.push({ programId, accounts, data });
  }
  return {
    signatures,
    header,
    staticAccountKeys,
    recentBlockhash,
    instructions,
    messageBytes: Buffer.from(bytes.subarray(messageStart)),
  };
}

// ---------- instruction builders ----------

export function setComputeUnitLimit(units: number): Instruction {
  const data = Buffer.alloc(5);
  data[0] = 2;
  data.writeUInt32LE(units, 1);
  return { programId: COMPUTE_BUDGET_PROGRAM_ID, accounts: [], data };
}

export function setComputeUnitPrice(microLamports: bigint): Instruction {
  const data = Buffer.alloc(9);
  data[0] = 3;
  data.writeBigUInt64LE(microLamports, 1);
  return { programId: COMPUTE_BUDGET_PROGRAM_ID, accounts: [], data };
}

/** SPL Token TransferChecked (discriminator 12): source, mint, destination, authority. */
export function transferChecked(args: {
  source: string;
  mint: string;
  destination: string;
  authority: string;
  amountAtomic: bigint;
  decimals: number;
}): Instruction {
  const data = Buffer.alloc(10);
  data[0] = 12;
  data.writeBigUInt64LE(args.amountAtomic, 1);
  data[9] = args.decimals;
  return {
    programId: TOKEN_PROGRAM_ID,
    accounts: [
      { pubkey: args.source, isSigner: false, isWritable: true },
      { pubkey: args.mint, isSigner: false, isWritable: false },
      { pubkey: args.destination, isSigner: false, isWritable: true },
      { pubkey: args.authority, isSigner: true, isWritable: false },
    ],
    data,
  };
}

export function memoInstruction(text: string): Instruction {
  return { programId: MEMO_PROGRAM_ID, accounts: [], data: Buffer.from(text, "utf8") };
}
