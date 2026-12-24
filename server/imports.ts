import { randomUUID } from "node:crypto";
import { appendFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Entry, UploadHeader } from "../shared/files";
import { transferInto } from "./change-entries";
import type { RecordChange } from "./history";
import { describeEntry } from "./list-directory";
import { resolveBelow, resolveEntry } from "./paths";

const IDLE_MS = 10 * 60_000;

/**
 * Collects uploaded content outside the project, and puts it in place only when it is complete. So
 * a lost connection leaves nothing half written behind.
 */
export class Imports {
  private readonly active = new Map<string, { folder: string; idle: NodeJS.Timeout }>();

  async start(): Promise<string> {
    const id = randomUUID();
    const folder = await mkdtemp(path.join(tmpdir(), "files-plus-"));
    this.active.set(id, { folder, idle: this.expire(id) });
    return id;
  }

  async write({ id, path: entry, kind }: UploadHeader, content: Uint8Array): Promise<void> {
    const target = resolveEntry(this.folderOf(id), entry);
    if (kind === "directory") {
      await mkdir(target, { recursive: true });
    } else if (kind === "file") {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content, { flag: "wx" });
    } else {
      await appendFile(target, content);
    }
  }

  async finish(id: string, root: string, to: string, record: RecordChange): Promise<Entry[]> {
    const staging = this.folderOf(id);
    const folder = resolveBelow(root, to);
    try {
      const entries: Entry[] = [];
      for (const item of await readdir(staging)) {
        for (const name of await readdir(path.join(staging, item))) {
          const target = await transferInto(path.join(staging, item, name), folder, record);
          entries.push(await describeEntry(root, target));
        }
      }
      return entries;
    } finally {
      await this.stop(id);
    }
  }

  async stop(id: string): Promise<void> {
    const current = this.active.get(id);
    this.active.delete(id);
    if (!current) return;
    clearTimeout(current.idle);
    await rm(current.folder, { recursive: true, force: true });
  }

  async close(): Promise<void> {
    await Promise.all([...this.active.keys()].map((id) => this.stop(id)));
  }

  /** Each use puts off the end of an upload that nobody continues. */
  private folderOf(id: string): string {
    const current = this.active.get(id);
    if (!current) throw new Error("The upload has ended");
    clearTimeout(current.idle);
    current.idle = this.expire(id);
    return current.folder;
  }

  private expire(id: string): NodeJS.Timeout {
    return setTimeout(() => void this.stop(id).catch(() => {}), IDLE_MS).unref();
  }
}
