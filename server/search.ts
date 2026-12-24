import { realpath } from "node:fs/promises";
import type { Entry } from "../shared/files";
import { listDirectory } from "./list-directory";
import { resolveBelow } from "./paths";

const MAX_RESULTS = 200;
const TIME_LIMIT_MS = 8_000;
const BATCH = 32;

/** Installed or generated folders that would drown everything else. The tree still shows them. */
const SKIPPED = new Set(["node_modules", ".venv", "venv", "__pycache__"]);

/** macOS may store Hangul and accents decomposed, unlike typed text. */
const normalize = (text: string) => text.normalize("NFC").toLowerCase();

/**
 * Finds entries whose name holds the last word of the query, and whose path holds all of them.
 * Goes level by level, so what is close to the root comes first.
 */
export async function search(
  root: string,
  input: { query: string; hidden: boolean },
): Promise<{ entries: Entry[]; truncated: boolean }> {
  const words = normalize(input.query).split(/\s+/).filter(Boolean);
  const last = words.at(-1);
  if (!last) return { entries: [], truncated: false };

  const deadline = Date.now() + TIME_LIMIT_MS;
  const entries: Entry[] = [];
  // Links can form loops or lead to a folder that is in the tree already.
  const visited = new Set<string>();
  let level = [""];
  while (level.length > 0) {
    const next: string[] = [];
    for (let start = 0; start < level.length; start += BATCH) {
      const listings = Promise.all(
        level.slice(start, start + BATCH).map(async (folder) => {
          try {
            const real = await realpath(resolveBelow(root, folder));
            if (visited.has(real)) return [];
            visited.add(real);
            return await listDirectory(root, folder);
          } catch {
            // No permission, or removed meanwhile.
            return [];
          }
        }),
      );
      const batch = await beforeDeadline(listings, deadline);
      if (!batch) return { entries, truncated: true };
      for (const entry of batch.flat()) {
        if (!input.hidden && entry.name.startsWith(".")) continue;
        const path = normalize(entry.path);
        if (normalize(entry.name).includes(last) && words.every((word) => path.includes(word))) {
          if (entries.length === MAX_RESULTS) return { entries, truncated: true };
          entries.push(entry);
        }
        if (entry.kind === "directory" && !SKIPPED.has(entry.name)) next.push(entry.path);
      }
    }
    level = next;
  }
  return { entries, truncated: false };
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
