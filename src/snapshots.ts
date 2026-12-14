import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Snapshot store: the raw JSON of every purchased response, one file per
 * call. Briefs cite call ids; snapshots are the evidence behind the cites.
 * Replay mode renders briefs from these files alone — no wallet, no key,
 * no network.
 */
export class SnapshotStore {
  constructor(private readonly dir: string) {}

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
  }

  pathFor(callId: string): string {
    return join(this.dir, `${callId}.json`);
  }

  async save(callId: string, payload: unknown): Promise<string> {
    await this.init();
    const path = this.pathFor(callId);
    await writeFile(path, JSON.stringify(payload, null, 2));
    return path;
  }

  async load<T = any>(callId: string): Promise<T> {
    return JSON.parse(await readFile(this.pathFor(callId), "utf8")) as T;
  }
}
