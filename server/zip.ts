import { createReadStream } from "node:fs";
import { lstat, readdir, readlink, stat } from "node:fs/promises";
import path from "node:path";
import { createDeflateRaw } from "node:zlib";

// The original format has 32-bit sizes and 16-bit counts. Refuse more instead of writing a broken
// archive.
const MAX_BYTES = 0xffffffff;
const MAX_ENTRIES = 0xffff;

const DEFLATED = 8;
const STORED = 0;
/** Sizes and checksum follow the data, and names are UTF-8. */
const STREAMED = 0x0808;
const UTF8 = 0x0800;

interface Item {
  source: string;
  /** Folders end with a slash. */
  name: string;
  mode: number;
  modified: Date;
  /** The content of anything but a file: nothing for a folder, the target for a link. */
  content?: Buffer;
}

/** Packs files and folders. Links inside folders stay links; the given paths are followed. */
export async function* zip(sources: string[]): AsyncGenerator<Buffer> {
  const items: Item[] = [];
  let total = 0;
  const visit = async (source: string, name: string, follow: boolean): Promise<void> => {
    const stats = await (follow ? stat(source) : lstat(source));
    const item = { source, name, mode: stats.mode, modified: stats.mtime };
    if (stats.isDirectory()) {
      items.push({ ...item, name: `${name}/`, content: Buffer.alloc(0) });
      for (const child of (await readdir(source)).sort()) {
        await visit(path.join(source, child), `${name}/${child}`, false);
      }
    } else if (stats.isSymbolicLink()) {
      items.push({ ...item, content: Buffer.from(await readlink(source)) });
    } else if (stats.isFile()) {
      total += stats.size;
      items.push(item);
    }
    // Sockets and pipes have no content to pack.
    if (total > MAX_BYTES || items.length > MAX_ENTRIES) {
      throw new Error("Folders larger than 4 GB or with more than 65,535 items cannot be packed");
    }
  };
  for (const source of sources) await visit(source, path.basename(source), true);

  const directory: Buffer[] = [];
  let offset = 0;
  for (const item of items) {
    const name = Buffer.from(item.name);
    const start = offset;
    const sums = item.content
      ? { crc: crc32(item.content), packed: item.content.length, size: item.content.length }
      : { crc: 0, packed: 0, size: 0 };
    const method = item.content ? STORED : DEFLATED;
    const flags = item.content ? UTF8 : STREAMED;
    const header = Buffer.concat([common(0x04034b50, flags, method, item, sums, name), name]);
    yield header;
    offset += header.length;
    if (item.content) {
      yield item.content;
      offset += item.content.length;
    } else {
      const file = createReadStream(item.source);
      const deflate = createDeflateRaw({ level: 1 });
      file.on("data", (chunk) => {
        sums.crc = crc32(chunk as Buffer, sums.crc);
        sums.size += chunk.length;
      });
      file.on("error", (error) => deflate.destroy(error));
      try {
        for await (const chunk of file.pipe(deflate)) {
          sums.packed += chunk.length;
          yield chunk;
        }
      } finally {
        file.destroy();
        deflate.destroy();
      }
      const descriptor = Buffer.alloc(16);
      descriptor.writeUInt32LE(0x08074b50, 0);
      writeSums(descriptor, 4, sums);
      yield descriptor;
      offset += sums.packed + descriptor.length;
    }
    // A file can grow while it is read.
    if (offset > MAX_BYTES) throw new Error("The archive would be larger than 4 GB");
    directory.push(centralHeader({ item, name, flags, method, sums, start }));
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(items.length, 8);
  end.writeUInt16LE(items.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  yield Buffer.concat([central, end]);
}

interface Sums {
  crc: number;
  packed: number;
  size: number;
}

/** The header before an entry's data, without the name that follows it. */
function common(
  signature: number,
  flags: number,
  method: number,
  item: Item,
  sums: Sums,
  name: Buffer,
): Buffer {
  const header = Buffer.alloc(30);
  header.writeUInt32LE(signature, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(flags, 6);
  header.writeUInt16LE(method, 8);
  writeTime(header, 10, item.modified);
  writeSums(header, 14, sums);
  header.writeUInt16LE(name.length, 26);
  return header;
}

function centralHeader(input: {
  item: Item;
  name: Buffer;
  flags: number;
  method: number;
  sums: Sums;
  start: number;
}): Buffer {
  const { item, name, flags, method, sums, start } = input;
  const header = Buffer.alloc(46);
  header.writeUInt32LE(0x02014b50, 0);
  // Made on Unix, so that the file mode below counts.
  header.writeUInt16LE((3 << 8) | 20, 4);
  header.writeUInt16LE(20, 6);
  header.writeUInt16LE(flags, 8);
  header.writeUInt16LE(method, 10);
  writeTime(header, 12, item.modified);
  writeSums(header, 16, sums);
  header.writeUInt16LE(name.length, 28);
  header.writeUInt32LE(((item.mode << 16) | (item.name.endsWith("/") ? 0x10 : 0)) >>> 0, 38);
  header.writeUInt32LE(start, 42);
  return Buffer.concat([header, name]);
}

function writeSums(buffer: Buffer, at: number, { crc, packed, size }: Sums): void {
  buffer.writeUInt32LE(crc, at);
  buffer.writeUInt32LE(packed, at + 4);
  buffer.writeUInt32LE(size, at + 8);
}

function writeTime(buffer: Buffer, at: number, date: Date): void {
  // The format starts in 1980 and counts in steps of two seconds.
  const year = Math.max(0, date.getFullYear() - 1980);
  buffer.writeUInt16LE(
    (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    at,
  );
  buffer.writeUInt16LE((year << 9) | ((date.getMonth() + 1) << 5) | date.getDate(), at + 2);
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});

function crc32(bytes: Buffer, previous = 0): number {
  let crc = ~previous;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  }
  return ~crc >>> 0;
}
