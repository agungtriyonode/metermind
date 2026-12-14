import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { LedgerEntry } from "./types.js";

/**
 * The cost ledger — MeterMind's public book of what its own thinking cost.
 *
 * JSON-file store (no native dependencies; swapped for SQLite behind this
 * same class if volume ever demands it). Discipline: a `pending` row is
 * written BEFORE a payment is signed, then updated in place to its final
 * status. A crash between signing and settlement therefore still leaves an
 * auditable trail instead of an invisible spend.
 */
export class Ledger {
  private entries: LedgerEntry[] = [];

  constructor(private readonly filePath: string) {}

  static async open(dir: string): Promise<Ledger> {
    const ledger = new Ledger(join(dir, "ledger.json"));
    await mkdir(dir, { recursive: true });
    try {
      ledger.entries = JSON.parse(
        await readFile(ledger.filePath, "utf8"),
      ) as LedgerEntry[];
    } catch {
      ledger.entries = [];
      await ledger.flush();
    }
    return ledger;
  }

  /** Load a read-only ledger from an explicit file (replay mode). */
  static async fromFile(filePath: string): Promise<Ledger> {
    const ledger = new Ledger(filePath);
    ledger.entries = JSON.parse(
      await readFile(filePath, "utf8"),
    ) as LedgerEntry[];
    return ledger;
  }

  all(): LedgerEntry[] {
    return this.entries;
  }

  get(callId: string): LedgerEntry | undefined {
    return this.entries.find((e) => e.callId === callId);
  }

  async add(entry: LedgerEntry): Promise<void> {
    this.entries.push(entry);
    await this.flush();
  }

  async update(callId: string, patch: Partial<LedgerEntry>): Promise<void> {
    const entry = this.get(callId);
    if (!entry) throw new Error(`ledger entry not found: ${callId}`);
    Object.assign(entry, patch);
    await this.flush();
  }

  totalPaidUsdc(): number {
    return this.entries
      .filter((e) => e.status === "paid")
      .reduce((sum, e) => sum + (e.paidUsdc ?? 0), 0);
  }

  private async flush(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(this.entries, null, 2));
  }
}

export function newCallId(sequence: number): string {
  return `call_${String(sequence).padStart(4, "0")}`;
}
