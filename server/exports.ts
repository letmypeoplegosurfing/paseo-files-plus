import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { CHUNK_BYTES } from "../shared/files";
import { pack, sizeOf } from "./pack";
import { zip } from "./zip";

const IDLE_MS = 5 * 60_000;

interface Export {
  /** Unknown for an archive, which is packed while it is sent. */
  size: number | null;
  chunks: AsyncIterable<Buffer>;
}

/** One file as it is, or a folder or several entries as an archive. */
export async function openExport(sources: string[]): Promise<Export> {
  const [source] = sources;
  if (!source) throw new Error("Nothing to download");
  if (sources.length === 1) {
    const stats = await stat(source);
    if (stats.isFile()) return { size: stats.size, chunks: createReadStream(source) };
  }
  return { size: null, chunks: zip(sources) };
}

/** Hands out content piece by piece to clients that can only reach this host through Paseo. */
export class Exports {
  private readonly active = new Map<
    string,
    { iterator: AsyncIterator<Buffer>; rest: Buffer; idle: NodeJS.Timeout }
  >();

  /** With `asFrames`, separate files and folders for an `Unpacker` instead of an archive. */
  async start(
    sources: string[],
    asFrames: boolean,
  ): Promise<{ id: string; size: number | null }> {
    const { size, chunks } = asFrames
      ? { size: await sizeOf(sources), chunks: pack(sources) }
      : await openExport(sources);
    const id = randomUUID();
    this.active.set(id, {
      iterator: chunks[Symbol.asyncIterator](),
      rest: Buffer.alloc(0),
      idle: this.expire(id),
    });
    return { id, size };
  }

  /** The next piece. An empty one is the end. */
  async next(id: string): Promise<Buffer> {
    const current = this.active.get(id);
    if (!current) throw new Error("The download has ended");
    clearTimeout(current.idle);
    const parts = [current.rest];
    let length = current.rest.length;
    try {
      while (length < CHUNK_BYTES) {
        const { done, value } = await current.iterator.next();
        if (done) break;
        parts.push(value);
        length += value.length;
      }
    } catch (error) {
      this.active.delete(id);
      throw error;
    }
    const all = Buffer.concat(parts);
    current.rest = all.subarray(CHUNK_BYTES);
    current.idle = this.expire(id);
    // It may have been stopped during the read.
    if (all.length === 0 || !this.active.has(id)) this.stop(id);
    return all.subarray(0, CHUNK_BYTES);
  }

  stop(id: string): void {
    const current = this.active.get(id);
    this.active.delete(id);
    if (!current) return;
    clearTimeout(current.idle);
    void current.iterator.return?.().catch(() => {});
  }

  close(): void {
    [...this.active.keys()].forEach((id) => this.stop(id));
  }

  private expire(id: string): NodeJS.Timeout {
    return setTimeout(() => this.stop(id), IDLE_MS).unref();
  }
}
