import { lstat, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { Entry } from "../shared/files";
import { git, repositoryOf } from "./git";
import { listDirectory } from "./list-directory";
import { resolveBelow } from "./paths";

const MAX_RESULTS = 200;
const MAX_MATCHES_PER_FILE = 20;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const TIME_LIMIT_MS = 8_000;
const BATCH = 32;
const PREVIEW_LENGTH = 160;

/** Installed or generated folders that would drown everything else. The tree still shows them. */
const SKIPPED = new Set(["node_modules", ".venv", "venv", "__pycache__"]);

/** macOS may store Hangul and accents decomposed, unlike typed text. */
const normalize = (text: string) => text.normalize("NFC").toLowerCase();

export interface SearchInput {
  query: string;
  folder: string;
  hidden: boolean;
  ignored: boolean;
}

/** Finds entries whose name holds the last word of the query, and whose path holds all of them. */
export async function search(
  root: string,
  input: SearchInput,
): Promise<{ entries: Entry[]; truncated: boolean }> {
  const words = normalize(input.query).split(/\s+/).filter(Boolean);
  const last = words.at(-1);
  if (!last) return { entries: [], truncated: false };

  const entries: Entry[] = [];
  for await (const batch of walk(root, input, Date.now() + TIME_LIMIT_MS)) {
    if (!batch) return { entries, truncated: true };
    for (const entry of batch) {
      const path = normalize(entry.path);
      if (!normalize(entry.name).includes(last) || !words.every((word) => path.includes(word))) {
        continue;
      }
      if (entries.length === MAX_RESULTS) return { entries, truncated: true };
      entries.push(entry);
    }
  }
  return { entries, truncated: false };
}

export interface FileMatches {
  entry: Entry;
  matches: { line: number; text: string }[];
}

/** Finds the lines of text files that hold the query as it is, in any case. */
export async function searchContents(
  root: string,
  input: SearchInput,
): Promise<{ files: FileMatches[]; truncated: boolean }> {
  const wanted = normalize(input.query.trim());
  const files: FileMatches[] = [];
  if (!wanted) return { files, truncated: false };

  const deadline = Date.now() + TIME_LIMIT_MS;
  let count = 0;
  for await (const batch of walk(root, input, deadline)) {
    if (!batch) return { files, truncated: true };
    // A link to a file in the project would show that file twice.
    const candidates = batch.filter(
      ({ kind, isLink, externalPath }) => kind === "file" && (!isLink || externalPath !== null),
    );
    for (let start = 0; start < candidates.length; start += BATCH) {
      const searched = await beforeDeadline(
        Promise.all(
          candidates.slice(start, start + BATCH).map(async (entry) => ({
            entry,
            matches: await matchesIn(resolveBelow(root, entry.path), wanted).catch(() => []),
          })),
        ),
        deadline,
      );
      if (!searched) return { files, truncated: true };
      for (const { entry, matches } of searched) {
        if (matches.length === 0) continue;
        if (count === MAX_RESULTS) return { files, truncated: true };
        const shown = matches.slice(0, MAX_RESULTS - count);
        count += shown.length;
        files.push({ entry, matches: shown });
        if (shown.length < matches.length) return { files, truncated: true };
      }
    }
  }
  return { files, truncated: false };
}

async function matchesIn(file: string, wanted: string): Promise<FileMatches["matches"]> {
  const stats = await stat(file);
  // Reading a pipe would wait forever.
  if (!stats.isFile() || stats.size > MAX_FILE_BYTES) return [];
  // The content is still in the cloud, and reading would download it.
  if (process.platform === "darwin" && stats.size > 0 && stats.blocks === 0) return [];
  const content = await readFile(file);
  if (content.subarray(0, 8_000).includes(0)) return [];
  const text = content.toString("utf8");
  if (!normalize(text).includes(wanted)) return [];
  const matches: FileMatches["matches"] = [];
  for (const [index, line] of text.split(/\r\n|\n|\r/).entries()) {
    const position = normalize(line).indexOf(wanted);
    if (position === -1) continue;
    const start = position > PREVIEW_LENGTH / 2 ? position - PREVIEW_LENGTH / 4 : 0;
    const part = line.slice(start, start + PREVIEW_LENGTH).trim();
    matches.push({ line: index + 1, text: start > 0 ? `…${part}` : part });
    if (matches.length === MAX_MATCHES_PER_FILE) break;
  }
  return matches;
}

/**
 * Lists what is in a folder and below it, level by level, so what is close comes first. Gives null
 * and ends when the time is up.
 */
async function* walk(
  root: string,
  input: { folder: string; hidden: boolean; ignored: boolean },
  deadline: number,
): AsyncGenerator<Entry[] | null> {
  const ignoredIn = ignoreLists();
  // Links can form loops or lead to a folder that is in the tree already.
  const visited = new Set<string>();
  /** `repository` is the one that the folder above is in, or null to look for it. */
  let level: { folder: string; repository: string | null }[] = [
    { folder: input.folder, repository: null },
  ];
  while (level.length > 0) {
    const next: typeof level = [];
    for (let start = 0; start < level.length; start += BATCH) {
      const listings = Promise.all(
        level.slice(start, start + BATCH).map(async ({ folder, repository: above }) => {
          try {
            const real = await realpath(resolveBelow(root, folder));
            if (visited.has(real)) return [];
            visited.add(real);
            const entries = await listDirectory(root, folder);
            if (input.ignored) return entries.map((entry) => ({ entry, repository: null }));
            const isTop = await lstat(path.join(real, ".git")).catch(() => null);
            const repository = isTop ? real : (above ?? (await repositoryOf(real)) ?? "");
            const ignored = await ignoredIn(repository);
            return entries
              .filter(({ name }) => !ignored.has(path.join(real, name).normalize("NFC")))
              .map((entry) => ({ entry, repository: entry.isLink ? null : repository }));
          } catch {
            // No permission, or removed meanwhile.
            return [];
          }
        }),
      );
      const batch = await beforeDeadline(listings, deadline);
      if (!batch) return yield null;
      const shown = batch
        .flat()
        .filter(({ entry }) => input.hidden || !entry.name.startsWith("."));
      yield shown.map(({ entry }) => entry);
      for (const { entry, repository } of shown) {
        if (entry.kind === "directory" && !SKIPPED.has(entry.name)) {
          next.push({ folder: entry.path, repository });
        }
      }
    }
    level = next;
  }
}

/** The topmost ignored files and folders of a repository, by full path. Asks Git once for each. */
function ignoreLists(): (repository: string) => Promise<Set<string>> {
  const lists = new Map<string, Promise<Set<string>>>([["", Promise.resolve(new Set())]]);
  const load = async (repository: string) => {
    const args = ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"];
    const output = await git(repository, args).catch(() => "");
    return new Set(
      output
        .split("\0")
        .filter(Boolean)
        .map((file) => path.join(repository, file.replace(/\/$/, "")).normalize("NFC")),
    );
  };
  return (repository) => {
    const list = lists.get(repository) ?? load(repository);
    lists.set(repository, list);
    return list;
  };
}

/** A cloud folder that does not answer must not hold back what was found. */
async function beforeDeadline<T>(work: Promise<T>, deadline: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), Math.max(0, deadline - Date.now()));
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
