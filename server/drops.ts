import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DropEvent, DropFormat, DropTarget } from "../shared/drops";
import { transferInto } from "./change-entries";
import { hasClipboard, offerClipboardFiles } from "./clipboard";
import { openExport } from "./exports";
import { findLanding, isUserFolder, programsAt, writtenBy } from "./landing";
import { Unpacker } from "./pack";
import { isInside } from "./paths";

/** For a transfer that nobody continues. */
const IDLE_MS = 10 * 60_000;
/** A Mac may first ask the user whether Paseo may write to a folder such as the desktop. */
const PERMISSION_MS = 60_000;
/** For the browser to close the file it saved. */
const CLOSE_MS = 30_000;
/** For what the browser still does with a file after it closed it. */
const SETTLE_MS = 1000;

/** Where the content of a drop goes. */
interface Sink {
  start(size: number | null): void;
  write(piece: Uint8Array): Promise<void>;
  /** Takes items of this computer instead of `write`. */
  copy?(sources: string[]): Promise<void>;
  /** Returns the paths of separate items. */
  finish(): Promise<string[]>;
  /** Leaves nothing behind. Also runs after `finish`. */
  stop(): Promise<void>;
}

interface Drop {
  to: DropTarget;
  /** Full paths on this host, or null if the content comes from another one. */
  own: string[] | null;
  push(event: DropEvent): void;
  isTaken: boolean;
  /** Set once the content can come. */
  running: { sink: Sink; format: DropFormat } | null;
  idle: NodeJS.Timeout | undefined;
}

/**
 * Puts content where the user dropped it on this computer. The system lets a drag save only one
 * file, which it loads from an address. For one plain file that is all. For anything else, the
 * loaded file only shows where the drop was: the real files and folders go beside it, and then it
 * is removed. Only this computer can connect, and only once with the secret of a drag.
 */
export class Drops {
  private server: Promise<Server> | undefined;
  private readonly drops = new Map<string, Drop>();
  private readonly used = new Set<string>();
  /** The loaded files that show where drops were. */
  private readonly places = new Set<string>();

  async address(): Promise<string> {
    this.server ??= this.listen();
    const { port } = (await this.server).address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  /** Returns the cleanup, which also stops what is going on. */
  offer(
    { id, ...offer }: Pick<Drop, "to" | "own"> & { id: string },
    push: (event: DropEvent) => void,
  ): () => void {
    // Paseo subscribes again after a lost connection, but a drop does not go on.
    if (this.used.has(id)) throw new Error("The transfer has ended");
    this.used.add(id);
    const drop: Drop = { ...offer, push, isTaken: false, running: null, idle: undefined };
    this.drops.set(id, drop);
    const { to } = drop;
    if (to.type !== "drag") {
      drop.isTaken = true;
      const sink = to.type === "folder" ? openFolder(to.path) : openClipboard(to.text);
      void sink.then(
        (opened) => this.begin(id, drop, opened, "items"),
        (error) => this.fail(id, error),
      );
    }
    return () => void this.end(id);
  }

  start(id: string, size: number | null): void {
    this.sinkOf(id).sink.start(size);
  }

  async write(id: string, piece: Uint8Array): Promise<void> {
    const { sink } = this.sinkOf(id);
    await this.attempt(id, () => sink.write(piece));
  }

  async finish(id: string): Promise<void> {
    const { drop, sink, format } = this.sinkOf(id);
    // Moving a lot to another place can take longer than a pause between two pieces.
    clearTimeout(drop.idle);
    const paths = await this.attempt(id, () => sink.finish());
    drop.push({ type: "done", format, paths });
    await this.end(id);
  }

  async close(): Promise<void> {
    await Promise.all([...this.drops.keys()].map((id) => this.end(id)));
    const server = await this.server?.catch(() => undefined);
    server?.close();
    server?.closeAllConnections();
  }

  /** Each use puts off the end of a transfer that nobody continues. */
  private sinkOf(id: string) {
    const drop = this.drops.get(id);
    if (!drop?.running) throw new Error("The transfer has ended");
    clearTimeout(drop.idle);
    drop.idle = setTimeout(() => this.fail(id, new Error("The transfer stopped")), IDLE_MS).unref();
    return { drop, ...drop.running };
  }

  private async attempt<T>(id: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      this.fail(id, error);
      throw error;
    }
  }

  private fail(id: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.drops.get(id)?.push({ type: "failed", message });
    void this.end(id);
  }

  private async end(id: string): Promise<void> {
    const drop = this.drops.get(id);
    this.drops.delete(id);
    if (!drop) return;
    clearTimeout(drop.idle);
    await drop.running?.sink.stop().catch(() => {});
  }

  /** The place is known, so the content can come. */
  private begin(id: string, drop: Drop, sink: Sink, format: DropFormat): void {
    if (!this.drops.has(id)) return void sink.stop().catch(() => {});
    drop.running = { sink, format };
    drop.push({ type: "wanted", format });
    // Starts the clock.
    this.sinkOf(id);
    if (drop.own) void this.sendOwn(id, drop.own, format).catch((error) => this.fail(id, error));
  }

  private async sendOwn(id: string, sources: string[], format: DropFormat): Promise<void> {
    if (format === "items") {
      const { drop, sink } = this.sinkOf(id);
      // This can take long, but does not wait for anybody.
      clearTimeout(drop.idle);
      sink.start(null);
      await sink.copy?.(sources);
    } else {
      const { size, chunks } = await openExport(sources);
      this.start(id, size);
      for await (const chunk of chunks) await this.write(id, chunk);
    }
    await this.finish(id);
  }

  private listen(): Promise<Server> {
    return new Promise((resolve, reject) => {
      const server = createServer((request, response) => {
        this.serve(request, response).catch(() => {
          if (response.headersSent) response.destroy();
          else response.writeHead(404).end();
        });
      });
      server.once("error", (error) => {
        this.server = undefined;
        reject(error);
      });
      server.listen(0, "127.0.0.1", () => resolve(server));
      server.unref();
    });
  }

  private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { port } = request.socket.address() as AddressInfo;
    const id = request.url?.slice(1) ?? "";
    const drop = this.drops.get(id);
    // The host check keeps out web pages whose domain was pointed at this computer.
    if (
      !drop ||
      drop.isTaken ||
      drop.to.type !== "drag" ||
      request.method !== "GET" ||
      request.headers.host !== `127.0.0.1:${port}`
    ) {
      response.writeHead(404).end();
      return;
    }
    drop.isTaken = true;
    const { fileName, format, isOneFile } = drop.to;
    const answer = new ResponseSink(response);
    // The browser gave up, or the user stopped it there.
    response.once("close", () => {
      if (!answer.isFinished) this.fail(id, new Error("The download was stopped"));
    });
    const items =
      format === "items"
        ? await this.attempt(id, () =>
            this.openPlace(request.socket.remotePort ?? 0, fileName, drop.own, answer),
          )
        : null;
    this.begin(id, drop, items ?? answer, items ? "items" : isOneFile ? "file" : "zip");
  }

  /** Gives null if the place of the drop is unknown, or not one to write to. */
  private async openPlace(
    port: number,
    fileName: string,
    own: string[] | null,
    answer: ResponseSink,
  ): Promise<Sink | null> {
    const programs = await programsAt(port);
    const place = await findLanding({ programs, fileName, taken: this.places });
    if (!place) return null;
    const folder = path.dirname(place);
    for (const source of own ?? []) {
      if (isInside(await realpath(source), await realpath(folder))) {
        throw new Error(`"${path.basename(source)}" cannot go into itself`);
      }
    }
    if (!(await isUserFolder(folder))) return null;
    const { ino } = await lstat(place);
    const staging = await withPermission(mkdtemp(path.join(folder, ".files-plus-")));
    if (!staging) return null;
    const marker = Buffer.from(
      `Files+ put the dropped items beside this file, which can be deleted.\n${randomUUID()}\n`,
    );
    this.places.add(place);
    let isDone = false;
    return new ItemSink(staging, folder, {
      start: () => answer.start(marker.length),
      finish: async () => {
        await answer.write(marker);
        await answer.finish();
        isDone = true;
        // It stays if anything about it is not as expected.
        void removeMarker({ place, ino, marker, programs })
          .catch(() => {})
          .finally(() => this.places.delete(place));
      },
      stop: async () => {
        // After the end, it is still needed for the file that is removed.
        if (!isDone) this.places.delete(place);
        await answer.stop();
      },
    });
  }
}

/** Sends the content as the file that the browser saves. */
class ResponseSink implements Sink {
  isFinished = false;
  private done = 0;
  private size: number | null = null;

  constructor(private readonly response: ServerResponse) {}

  start(size: number | null): void {
    this.size = size;
    // Without a date or tag, the browser cannot resume it, and deletes an incomplete file.
    this.response.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": "attachment",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Cache-Control": "no-store",
      ...(size === null ? {} : { "Content-Length": size }),
    });
    this.response.flushHeaders();
  }

  write(piece: Uint8Array): Promise<void> {
    this.done += piece.length;
    return new Promise((resolve, reject) => {
      if (this.size !== null && this.done > this.size) throw new Error("The file has changed");
      this.response.write(piece, (error) => (error ? reject(error) : resolve()));
    });
  }

  async finish(): Promise<string[]> {
    if (this.size !== null && this.done < this.size) throw new Error("The file has changed");
    if (this.response.destroyed) throw new Error("The download was stopped");
    await new Promise<void>((resolve, reject) => {
      this.response.once("close", () => reject(new Error("The download was stopped")));
      this.isFinished = true;
      this.response.end(resolve);
    });
    return [];
  }

  async stop(): Promise<void> {
    if (this.isFinished) return;
    if (this.response.headersSent) this.response.socket?.resetAndDestroy();
    else this.response.writeHead(404).end();
  }
}

/** Collects files and folders in a hidden folder at their destination, and then shows them all. */
class ItemSink implements Sink {
  private readonly unpacker: Unpacker;
  private isStopped = false;
  /** What is being written. It has to end before the hidden folder can go. */
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private readonly staging: string,
    private readonly folder: string,
    private readonly answer?: {
      start(): void;
      finish(): Promise<void>;
      stop(): Promise<void>;
    },
  ) {
    this.unpacker = new Unpacker(staging);
  }

  start(): void {
    this.answer?.start();
  }

  write(piece: Uint8Array): Promise<void> {
    this.writing = this.unpacker.write(piece);
    return this.writing;
  }

  copy(sources: string[]): Promise<void> {
    this.writing = this.copyAll(sources);
    return this.writing;
  }

  private async copyAll(sources: string[]): Promise<void> {
    for (const [index, source] of sources.entries()) {
      if (this.isStopped) throw new Error("The transfer has ended");
      const parent = path.join(this.staging, String(index));
      await mkdir(parent);
      const real = await realpath(source);
      await cp(real, path.join(parent, path.basename(source)), {
        recursive: true,
        // Takes no time and space on disks that can share the content of files.
        mode: constants.COPYFILE_FICLONE,
        preserveTimestamps: true,
        verbatimSymlinks: true,
        filter: async (entry) => {
          const stats = await lstat(entry);
          // Sockets and pipes have no content.
          const isCopied = stats.isFile() || stats.isDirectory() || stats.isSymbolicLink();
          return isCopied && !this.isStopped;
        },
      });
    }
    this.unpacker.isComplete = true;
  }

  async finish(): Promise<string[]> {
    await this.unpacker.finish();
    const placed: string[] = [];
    try {
      const parents = (await readdir(this.staging)).sort((a, b) => Number(a) - Number(b));
      for (const parent of parents) {
        for (const name of await readdir(path.join(this.staging, parent))) {
          if (this.isStopped) throw new Error("The transfer has ended");
          const source = path.join(this.staging, parent, name);
          placed.push(await transferInto(source, this.folder, async () => {}));
        }
      }
      await this.answer?.finish();
    } catch (error) {
      for (const target of placed) await rm(target, { recursive: true, force: true });
      throw error;
    }
    return placed;
  }

  async stop(): Promise<void> {
    this.isStopped = true;
    await this.answer?.stop();
    await this.writing.catch(() => {});
    await this.unpacker.stop();
    await rm(this.staging, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function openFolder(folder: string): Promise<Sink> {
  if (!path.isAbsolute(folder) || !(await stat(folder)).isDirectory()) {
    throw new Error("The destination is not a folder");
  }
  const staging = await withPermission(mkdtemp(path.join(folder, ".files-plus-")));
  if (!staging) throw new Error("The folder cannot be written to");
  return new ItemSink(staging, folder);
}

const CLIPBOARD_PREFIX = "files-plus-clipboard-";

/** Copies for the clipboard stay until the next ones, or until the system empties the folder. */
async function openClipboard(text: string): Promise<Sink> {
  if (!hasClipboard) throw new Error("Only possible on a Mac");
  for (const name of await readdir(tmpdir())) {
    if (name.startsWith(CLIPBOARD_PREFIX)) {
      await rm(path.join(tmpdir(), name), { recursive: true, force: true });
    }
  }
  const folder = await mkdtemp(path.join(tmpdir(), CLIPBOARD_PREFIX));
  const items = new ItemSink(await mkdtemp(path.join(folder, ".files-plus-")), folder);
  let isOffered = false;
  return {
    start: () => {},
    write: (piece) => items.write(piece),
    finish: async () => {
      const paths = await items.finish();
      isOffered = await offerClipboardFiles(paths, text);
      return isOffered ? paths : [];
    },
    stop: async () => {
      await items.stop();
      if (!isOffered) await rm(folder, { recursive: true, force: true });
    },
  };
}

/** Gives null if the folder cannot be written to, or if the user does not answer. */
async function withPermission(creating: Promise<string>): Promise<string | null> {
  let isLate = false;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      isLate = true;
      resolve(null);
    }, PERMISSION_MS);
  });
  const created = creating.then(
    async (folder) => {
      if (isLate) await rm(folder, { recursive: true, force: true });
      return folder;
    },
    () => null,
  );
  try {
    return await Promise.race([created, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Removes the loaded file, but only if it is certainly the one that was just sent. */
async function removeMarker(input: {
  place: string;
  ino: number;
  marker: Buffer;
  programs: number[];
}): Promise<void> {
  const { place, ino, marker, programs } = input;
  const isMarker = async () => {
    const stats = await lstat(place);
    if (!stats.isFile() || stats.ino !== ino || stats.size !== marker.length) return false;
    return (await readFile(place)).equals(marker);
  };
  for (const end = Date.now() + CLOSE_MS; Date.now() < end; ) {
    await new Promise((done) => setTimeout(done, SETTLE_MS));
    if (!(await isMarker()) || (await writtenBy(programs)).includes(place)) continue;
    await new Promise((done) => setTimeout(done, SETTLE_MS));
    if (await isMarker()) await rm(place);
    return;
  }
}
