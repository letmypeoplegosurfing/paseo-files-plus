import { type FSWatcher, watch as watchPath } from "node:fs";
import { resolveBelow } from "./paths";

const QUIET_MS = 300;

/** Calls `onChange` once per burst of changes directly in a folder. Returns the cleanup. */
export function watch(
  root: string,
  folders: string[],
  onChange: (folder: string) => void,
): () => void {
  const watchers: FSWatcher[] = [];
  const timers = new Map<string, NodeJS.Timeout>();
  for (const folder of folders) {
    try {
      const watcher = watchPath(resolveBelow(root, folder), () => {
        // Do not restart a running timer, or steady writes would hold the report back forever.
        if (timers.has(folder)) return;
        timers.set(
          folder,
          setTimeout(() => {
            timers.delete(folder);
            onChange(folder);
          }, QUIET_MS),
        );
      });
      // A folder that is deleted ends its watcher; its parent reports the change.
      watcher.on("error", () => watcher.close());
      watchers.push(watcher);
    } catch {
      // Some network folders cannot be watched. The refresh button still works there.
    }
  }
  return () => {
    watchers.forEach((watcher) => watcher.close());
    timers.forEach((timer) => clearTimeout(timer));
  };
}
