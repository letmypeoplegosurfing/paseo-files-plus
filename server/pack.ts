import { createReadStream } from "node:fs";
import {
  type FileHandle,
  lstat,
  mkdir,
  open,
  readdir,
  readlink,
  stat,
  symlink,
} from "node:fs/promises";
import path from "node:path";
import { encodeFrame, FrameReader } from "../shared/frames";
import { resolveEntry } from "./paths";

const READ_BYTES = 1024 * 1024;

/** Reads files and folders. Links inside folders stay links; the given paths are followed. */
export async function* pack(sources: string[]): AsyncGenerator<Buffer> {
  for (const [index, source] of sources.entries()) {
    yield* packItem(source, `${index}/${path.basename(source)}`, true);
  }
  yield Buffer.from(encodeFrame({ kind: "end", path: "" }));
}

async function* packItem(source: string, name: string, follow: boolean): AsyncGenerator<Buffer> {
  const stats = await (follow ? stat(source) : lstat(source));
  if (stats.isDirectory()) {
    yield Buffer.from(encodeFrame({ kind: "directory", path: name }));
    for (const child of (await readdir(source)).sort()) {
      yield* packItem(path.join(source, child), `${name}/${child}`, false);
    }
  } else if (stats.isSymbolicLink()) {
    const target = Buffer.from(await readlink(source));
    yield Buffer.from(encodeFrame({ kind: "link", path: name }, target));
  } else if (stats.isFile()) {
    const { mode, mtimeMs: modified } = stats;
    yield Buffer.from(encodeFrame({ kind: "file", path: name, mode, modified }));
    for await (const chunk of createReadStream(source, { highWaterMark: READ_BYTES })) {
      yield Buffer.from(encodeFrame({ kind: "more", path: name }, chunk as Buffer));
    }
  }
  // Sockets and pipes have no content.
}

const MEASURE_MS = 1500;
/** About what a frame without content takes. */
const HEADER_BYTES = 120;

/** About how much `pack` gives, to show the progress. Null if finding out takes too long. */
export async function sizeOf(sources: string[]): Promise<number | null> {
  const end = Date.now() + MEASURE_MS;
  const measure = async (source: string, follow: boolean): Promise<number> => {
    if (Date.now() > end) throw new Error("Too much to measure");
    const stats = await (follow ? stat(source) : lstat(source));
    if (!stats.isDirectory()) return HEADER_BYTES + stats.size;
    let total = HEADER_BYTES;
    for (const child of await readdir(source)) {
      total += await measure(path.join(source, child), false);
    }
    return total;
  };
  try {
    let total = 0;
    for (const source of sources) total += await measure(source, true);
    return total;
  } catch {
    return null;
  }
}

/** Writes what `pack` read into an empty folder. The content can come from another computer. */
export class Unpacker {
  private readonly frames = new FrameReader();
  private readonly links: { target: string; place: string }[] = [];
  private file: { name: string; handle: FileHandle; mode?: number; modified?: number } | null = null;
  /** Set by the last frame. */
  isComplete = false;

  constructor(private readonly folder: string) {}

  async write(piece: Uint8Array): Promise<void> {
    for (const { header, content } of this.frames.read(piece)) {
      const { kind, path: name, mode, modified } = header;
      if (kind === "more") {
        if (this.file?.name !== name) throw new Error("The content is damaged");
        await this.file.handle.writeFile(content);
        continue;
      }
      await this.closeFile();
      if (kind === "end") {
        this.isComplete = true;
        continue;
      }
      const place = resolveEntry(this.folder, name);
      await mkdir(kind === "directory" ? place : path.dirname(place), { recursive: true });
      if (kind === "link") {
        this.links.push({ target: Buffer.from(content).toString(), place });
      } else if (kind === "file") {
        this.file = { name, handle: await createFile(place), mode, modified };
      }
    }
  }

  /** Fails if anything is missing. */
  async finish(): Promise<void> {
    if (!this.isComplete) throw new Error("The transfer is not complete");
    // Not before, so that nothing was written through a link that leads out of the folder.
    for (const { target, place } of this.links) await symlink(target, place);
  }

  async stop(): Promise<void> {
    const { file } = this;
    this.file = null;
    await file?.handle.close().catch(() => {});
  }

  private async closeFile(): Promise<void> {
    const { file } = this;
    if (!file) return;
    if (file.modified) await file.handle.utimes(new Date(), new Date(file.modified));
    // The owner could not delete a copy without these rights.
    if (file.mode) await file.handle.chmod((file.mode & 0o777) | 0o600);
    this.file = null;
    await file.handle.close();
  }
}

/** On a disk that ignores case, `Readme` and `readme` from another computer get two names. */
async function createFile(place: string): Promise<FileHandle> {
  const { dir, name, ext } = path.parse(place);
  for (let copy = 0; ; copy += 1) {
    const free = copy === 0 ? place : path.join(dir, `${name} copy${copy === 1 ? "" : ` ${copy}`}${ext}`);
    try {
      return await open(free, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || copy === 99) throw error;
    }
  }
}
