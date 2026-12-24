import type { Entry, GitState } from "../shared/files";

export interface Listing {
  entries?: readonly Entry[];
  error?: string;
}

/** A name being typed in the tree. `parent` is the folder that gets the new entry. */
export type PendingEdit =
  { type: "create"; parent: string; kind: "file" | "directory" } | { type: "rename"; entry: Entry };

/** `folder` is shown behind the name of a search result, which stands without its parents. */
export type Row =
  | { type: "entry"; key: string; depth: number; entry: Entry; expanded: boolean; folder?: string }
  | { type: "edit"; key: string; depth: number; edit: PendingEdit }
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
  showHidden: boolean;
  edit: PendingEdit | null;
}): Row[] {
  const { listings, expanded, showHidden, edit } = input;
  const rows: Row[] = [];
  const visit = (directory: string, depth: number) => {
    const key = `note:${directory}`;
    const isCreating = edit?.type === "create" && edit.parent === directory;
    if (isCreating) rows.push({ type: "edit", key: "edit", depth, edit });
    const listing = listings.get(directory);
    if (listing?.error) return rows.push({ type: "error", key, depth, message: listing.error });
    if (!listing?.entries) return rows.push({ type: "loading", key, depth });
    const entries = listing.entries.filter((entry) => showHidden || !entry.name.startsWith("."));
    if (entries.length === 0 && !isCreating) {
      const type = listing.entries.length === 0 ? "noFiles" : "noVisibleFiles";
      return rows.push({ type, key, depth });
    }
    for (const entry of entries) {
      const isOpen = entry.kind === "directory" && expanded.has(entry.path);
      if (edit?.type === "rename" && edit.entry.path === entry.path) {
        rows.push({ type: "edit", key: "edit", depth, edit });
      } else {
        rows.push({ type: "entry", key: `entry:${entry.path}`, depth, entry, expanded: isOpen });
      }
      if (isOpen) visit(entry.path, depth + 1);
    }
  };
  visit("", 0);
  return rows;
}

/** Search results as a flat list. */
export function resultRows(found?: { entries: readonly Entry[]; truncated: boolean }): Row[] {
  const note = (type: "loading" | "noMatches" | "moreMatches"): Row => ({
    type,
    key: "note:search",
    depth: 0,
  });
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

export function isWithin(path: string, ancestor: string): boolean {
  return path === ancestor || path.startsWith(`${ancestor}/`);
}
