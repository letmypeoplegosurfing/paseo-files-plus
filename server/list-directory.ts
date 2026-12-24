import { lstat, opendir, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { Entry, SortOrder } from "../shared/files";
import { isInside, resolveBelow } from "./paths";

const TIMEOUT_MS = 20_000;
const CHAIN_TIMEOUT_MS = 1_000;
const MAX_CHAIN = 30;

/** Never listed: data of version control and of the operating system. */
const EXCLUDED = new Set([".git", ".svn", ".hg", "CVS", ".DS_Store", "Thumbs.db"]);

/** The part of `Dirent` and `Stats` that says what an entry is, without following links. */
interface EntryType {
  isSymbolicLink(): boolean;
  isDirectory(): boolean;
}

/** With `compact`, folders come with the folders that alone fill them, see `Entry.below`. */
export async function listDirectory(
  root: string,
  relativePath: string,
  { sort = "name", compact = false }: { sort?: SortOrder; compact?: boolean } = {},
): Promise<Entry[]> {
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
  const listed = compact
    ? await Promise.all(entries.map((entry) => withBelow(entry, { realRoot, realDirectory })))
    : entries;
  if (sort !== "modified") return listed.sort(sort === "type" ? compareTypes : compareEntries);
  const times = new Map(
    await Promise.all(
      listed.map(async ({ name }): Promise<[string, number]> => {
        const stats = await stat(path.join(realDirectory, name)).catch(() => null);
        return [name, stats?.mtimeMs ?? 0];
      }),
    ),
  );
  return listed.sort(
    (left, right) =>
      foldersFirst(left, right) ||
      (times.get(right.name) ?? 0) - (times.get(left.name) ?? 0) ||
      compareEntries(left, right),
  );
}

async function withBelow(
  entry: Entry,
  { realRoot, realDirectory }: { realRoot: string; realDirectory: string },
): Promise<Entry> {
  if (entry.kind !== "directory" || entry.isLink) return entry;
  const below: Entry[] = [];
  const follow = async () => {
    let real = path.join(realDirectory, entry.name);
    let outer = entry;
    while (below.length < MAX_CHAIN) {
      const name = await onlyFolderIn(real);
      if (name === null) return;
      real = path.join(real, name);
      outer = {
        name,
        path: `${outer.path}/${name}`,
        kind: "directory",
        isLink: false,
        externalPath: isInside(realRoot, real) ? null : real,
      };
      below.push(outer);
    }
  };
  // A folder that cannot be read, or not in time, is shown as it is.
  const isKnown = await withTimeout(follow(), CHAIN_TIMEOUT_MS).then(
    () => true,
    () => false,
  );
  return isKnown && below.length > 0 ? { ...entry, below } : entry;
}

/** The name of the folder that is all there is in `directory`. Links do not count as folders. */
async function onlyFolderIn(directory: string): Promise<string | null> {
  let only: string | null = null;
  for await (const child of await opendir(directory)) {
    if (EXCLUDED.has(child.name)) continue;
    if (only !== null || !child.isDirectory()) return null;
    only = child.name;
  }
  return only;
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

function foldersFirst(left: Entry, right: Entry): number {
  return Number(right.kind === "directory") - Number(left.kind === "directory");
}

function compareEntries(left: Entry, right: Entry): number {
  return foldersFirst(left, right) || collator.compare(left.name, right.name);
}

function compareTypes(left: Entry, right: Entry): number {
  const typeOf = (entry: Entry) => (entry.kind === "directory" ? "" : path.extname(entry.name));
  return (
    foldersFirst(left, right) ||
    collator.compare(typeOf(left), typeOf(right)) ||
    compareEntries(left, right)
  );
}

/** Cloud-drive folders can stall while offline; fail visibly instead of loading forever. */
export async function withTimeout<T>(work: Promise<T>, limitMs = TIMEOUT_MS): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Timed out reading the folder")), limitMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
