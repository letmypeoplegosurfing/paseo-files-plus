import type { Entry, GitState } from "../shared/files";

export interface Listing {
  entries?: readonly Entry[];
  error?: string;
}

/** A name being typed in the tree. `parent` is the folder that gets the new entry. */
export type PendingEdit =
  { type: "create"; parent: string; kind: "file" | "directory" } | { type: "rename"; entry: Entry };

export interface EntryRow {
  type: "entry";
  key: string;
  depth: number;
  entry: Entry;
  expanded: boolean;
  /** Shown behind the name of a search result, which stands without its parents. */
  folder?: string;
  /** Folders that share a row, from outer to inner. `entry` is the last one. */
  chain?: Entry[];
  /** The line of the first match in a file. */
  line?: number;
}

export type Row =
  | EntryRow
  | { type: "match"; key: string; depth: number; entry: Entry; line: number; text: string }
  /** `prefix` is what stays in front of the name, for folders that share a row. */
  | { type: "edit"; key: string; depth: number; edit: PendingEdit; prefix?: string }
  | {
      type: "loading" | "noFiles" | "noVisibleFiles" | "noMatches" | "moreMatches";
      key: string;
      depth: number;
    }
  | { type: "error"; key: string; depth: number; message: string };

/** Folders to load: the root, plus each expanded folder whose ancestors are expanded too. */
export function visibleDirectories(expanded: ReadonlySet<string>): string[] {
  const isShown = (path: string) => {
    for (let slash = path.indexOf("/"); slash !== -1; slash = path.indexOf("/", slash + 1)) {
      if (!expanded.has(path.slice(0, slash))) return false;
    }
    return true;
  };
  return ["", ...[...expanded].filter(isShown)];
}

export function flattenTree(input: {
  listings: ReadonlyMap<string, Listing>;
  expanded: ReadonlySet<string>;
  isShown(entry: Entry): boolean;
  edit: PendingEdit | null;
}): Row[] {
  const { listings, expanded, isShown, edit } = input;
  const edited = edit?.type === "rename" ? edit.entry.path : edit?.parent;
  const rows: Row[] = [];
  const visit = (directory: string, depth: number) => {
    const key = `note:${directory}`;
    const isCreating = edit?.type === "create" && edit.parent === directory;
    if (isCreating) rows.push({ type: "edit", key: "edit", depth, edit });
    const listing = listings.get(directory);
    if (listing?.error) return rows.push({ type: "error", key, depth, message: listing.error });
    if (!listing?.entries) return rows.push({ type: "loading", key, depth });
    const entries = listing.entries.filter(isShown);
    if (entries.length === 0 && !isCreating) {
      const type = listing.entries.length === 0 ? "noFiles" : "noVisibleFiles";
      return rows.push({ type, key, depth });
    }
    for (const listed of entries) {
      let chain = [listed, ...(listed.below ?? [])];
      const hidden = chain.findIndex((entry) => !isShown(entry));
      if (hidden !== -1) chain = chain.slice(0, hidden);
      // A new name goes between these folders, so they need rows of their own.
      if (chain.slice(0, -1).some(({ path }) => path === edited)) chain = [listed];
      const entry = chain[chain.length - 1];
      const isOpen = entry.kind === "directory" && expanded.has(entry.path);
      if (edit?.type === "rename" && edit.entry.path === entry.path) {
        const outer = chain.slice(0, -1).map(({ name }) => `${name}/`);
        rows.push({ type: "edit", key: "edit", depth, edit, prefix: outer.join("") });
      } else {
        rows.push({
          type: "entry",
          key: `entry:${entry.path}`,
          depth,
          entry,
          expanded: isOpen,
          chain: chain.length > 1 ? chain : undefined,
        });
      }
      if (isOpen) visit(entry.path, depth + 1);
    }
  };
  visit("", 0);
  return rows;
}

const note = (type: "loading" | "noMatches" | "moreMatches"): Row => ({
  type,
  key: "note:search",
  depth: 0,
});

/** Search results as a flat list. */
export function resultRows(found?: { entries: readonly Entry[]; truncated: boolean }): Row[] {
  if (!found) return [note("loading")];
  if (found.entries.length === 0) return [note("noMatches")];
  const rows = found.entries.map((entry): Row => ({
    type: "entry",
    key: `entry:${entry.path}`,
    depth: 0,
    entry,
    expanded: false,
    folder: parentOf(entry.path),
  }));
  return found.truncated ? [...rows, note("moreMatches")] : rows;
}

/** Files with the lines that match below them. */
export function contentRows(found?: {
  files: readonly { entry: Entry; matches: { line: number; text: string }[] }[];
  truncated: boolean;
}): Row[] {
  if (!found) return [note("loading")];
  if (found.files.length === 0) return [note(found.truncated ? "moreMatches" : "noMatches")];
  const rows = found.files.flatMap(({ entry, matches }): Row[] => [
    {
      type: "entry",
      key: `entry:${entry.path}`,
      depth: 0,
      entry,
      expanded: false,
      folder: parentOf(entry.path),
      line: matches[0]?.line,
    },
    ...matches.map(({ line, text }): Row => ({
      type: "match",
      key: `match:${line}:${entry.path}`,
      depth: 1,
      entry,
      line,
      text,
    })),
  ]);
  return found.truncated ? [...rows, note("moreMatches")] : rows;
}

/** The folders in the middle of shared rows. A change in one of them can split the row. */
export function sharedFolders(listings: ReadonlyMap<string, Listing>): string[] {
  return [...listings.values()].flatMap(({ entries = [] }) =>
    entries.flatMap((entry) => [entry, ...(entry.below ?? [])].slice(0, -1).map(({ path }) => path)),
  );
}

/** The entry's own state, or the one its whole folder has. */
export function gitStateOf(
  states: Readonly<Record<string, GitState>>,
  path: string,
): GitState | undefined {
  const parent = parentOf(path);
  return states[path] ?? states[parent ? `${parent}/*` : "*"];
}

/** Leaves out what is inside another of the paths, since that goes along with it. */
export function withoutNested(paths: readonly string[]): string[] {
  return paths.filter((path) => !paths.some((other) => other !== path && isWithin(path, other)));
}

export function parentOf(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf("/")));
}

/** `a/b/c` gives `a`, `a/b` and `a/b/c`. */
export function foldersOf(path: string): string[] {
  const parts = path.split("/");
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

export function isWithin(path: string, ancestor: string): boolean {
  return path === ancestor || path.startsWith(`${ancestor}/`);
}
