import { lstat, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { Entry } from "../shared/files";
import { isInside, resolveBelow } from "./paths";

const TIMEOUT_MS = 20_000;

/** Never listed: data of version control and of the operating system. */
const EXCLUDED = new Set([".git", ".svn", ".hg", "CVS", ".DS_Store", "Thumbs.db"]);

/** The part of `Dirent` and `Stats` that says what an entry is, without following links. */
interface EntryType {
  isSymbolicLink(): boolean;
  isDirectory(): boolean;
}

export async function listDirectory(root: string, relativePath: string): Promise<Entry[]> {
  const requested = resolveBelow(root, relativePath);
  const [realRoot, realDirectory] = await Promise.all([realpath(root), realpath(requested)]);
  const dirents = await readdir(realDirectory, { withFileTypes: true });
  const entries = await Promise.all(
    dirents
      .filter(({ name }) => !EXCLUDED.has(name))
      .map((dirent) =>
        toEntry({ type: dirent, name: dirent.name, realRoot, realDirectory, relativePath }),
      ),
  );
  return entries.sort(compareEntries);
}

/** Describes the entry at an absolute path below `root`. */
export async function describeEntry(root: string, entryPath: string): Promise<Entry> {
  const directory = path.dirname(entryPath);
  const [type, realRoot, realDirectory] = await Promise.all([
    lstat(entryPath),
    realpath(root),
    realpath(directory),
  ]);
  const relativePath = path.relative(root, directory).split(path.sep).join("/");
  return toEntry({ type, name: path.basename(entryPath), realRoot, realDirectory, relativePath });
}

async function toEntry(input: {
  type: EntryType;
  name: string;
  realRoot: string;
  realDirectory: string;
  relativePath: string;
}): Promise<Entry> {
  const { type, name, realRoot, realDirectory, relativePath } = input;
  const base = {
    name,
    path: relativePath ? `${relativePath}/${name}` : name,
    isLink: type.isSymbolicLink(),
  };
  let target = path.join(realDirectory, name);
  let isDirectory = type.isDirectory();
  if (base.isLink) {
    try {
      target = await realpath(target);
      isDirectory = (await stat(target)).isDirectory();
    } catch {
      return { ...base, kind: "broken", externalPath: null };
    }
  }
  return {
    ...base,
    kind: isDirectory ? "directory" : "file",
    externalPath: isInside(realRoot, target) ? null : target,
  };
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function compareEntries(left: Entry, right: Entry): number {
  const byKind = Number(right.kind === "directory") - Number(left.kind === "directory");
  return byKind || collator.compare(left.name, right.name);
}

/** Cloud-drive folders can stall while offline; fail visibly instead of loading forever. */
export async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Timed out reading the folder")), TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
