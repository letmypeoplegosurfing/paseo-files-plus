import { randomUUID } from "node:crypto";
import type { Stats } from "node:fs";
import { lstat, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { ActionKind, UndoProblem } from "../shared/files";
import { isSameFile, moveTo, statIfPresent } from "./change-entries";
import { isInside } from "./paths";
import { canTrash, moveToTrash, type Trashed } from "./trash";

/** Something that was done to files, by full paths. */
export type Change =
  | { type: "added"; path: string }
  | { type: "moved"; from: string; to: string }
  | { type: "trashed"; path: string; trashed: Trashed };

export type RecordChange = (change: Change) => Promise<void>;

interface Step {
  change: Change;
  /** What was there right after the change. */
  stats: Stats;
  at: number;
}

interface Action {
  id: string;
  kind: ActionKind;
  /** One action of the user can take several calls, which share this. */
  group: string | null;
  steps: Step[];
}

interface Past {
  actions: Action[];
  /** The change time that each item has from an action or from undoing one, by `idOf`. */
  own: Map<string, number>;
}

interface Undone {
  problem: UndoProblem | null;
  /** The item with the problem, or else the first one that was undone. */
  name: string;
  /** Where an item is back, if that is in the project folder. */
  path: string | null;
}

const MAX_ACTIONS = 50;
const CHECK_LIMIT_MS = 20_000;

/**
 * Remembers what was changed through the tree, per project folder, until the daemon stops. Undoing
 * looks at the files first: it never overwrites anything, and leaves alone what is not the same
 * item any more.
 */
export class History {
  private readonly pasts = new Map<string, Past>();
  private running: Promise<unknown> = Promise.resolve();

  recorder(root: string, kind: ActionKind, group: string | null = null): RecordChange {
    return async (change) => {
      const place = placeOf(change);
      // The change is done. Failing now would report it as failed.
      const stats = await lstat(place).catch(() => null);
      if (!stats) return;
      const past: Past = this.pasts.get(root) ?? { actions: [], own: new Map() };
      this.pasts.set(root, past);
      const { actions } = past;
      let action = actions.at(-1);
      if (!action || group === null || action.group !== group) {
        action = { id: randomUUID(), kind, group, steps: [] };
        actions.push(action);
        if (actions.length > MAX_ACTIONS) actions.shift();
      }
      // The clock of a network disk can be ahead.
      action.steps.push({ change, stats, at: Math.max(Date.now(), Math.floor(stats.ctimeMs)) });
      await noteOwn(past, change);
    };
  }

  last(root: string): { id: string; kind: ActionKind } | null {
    const action = this.pasts.get(root)?.actions.at(-1);
    return action ? { id: action.id, kind: action.kind } : null;
  }

  /** Undoes the last action, if it is still the one that the user was shown. */
  undo(root: string, id: string): Promise<Undone> {
    const work = this.running.then(() => this.undoNow(root, id));
    // Two at once would both find the same action.
    this.running = work.catch(() => {});
    return work;
  }

  private async undoNow(root: string, id: string): Promise<Undone> {
    const past = this.pasts.get(root);
    const action = past?.actions.at(-1);
    if (!past || !action || action.id !== id) return { problem: "newer", name: "", path: null };
    const drop = () => void past.actions.splice(past.actions.indexOf(action), 1);

    // Look at everything first, so that nothing is half undone.
    for (const step of action.steps) {
      const problem = await problemWith(step, past);
      if (!problem) continue;
      // What the user can clear away may be tried again. The rest would block what came before.
      if (problem !== "taken" && problem !== "noFolder") drop();
      return { problem, name: path.basename(nameOf(step.change)), path: null };
    }
    const name = path.basename(nameOf(action.steps[0].change));
    let last = "";
    while (action.steps.length > 0) {
      const { change } = action.steps[action.steps.length - 1];
      last = await revert(change);
      action.steps.pop();
      await noteOwn(past, change);
    }
    drop();
    const isShown = last !== "" && isInside(root, last);
    return {
      problem: null,
      name,
      path: isShown ? path.relative(root, last).split(path.sep).join("/") : null,
    };
  }
}

function placeOf(change: Change): string {
  if (change.type === "added") return change.path;
  return change.type === "moved" ? change.to : change.trashed.location;
}

/** The path that a message about the change should name. */
function nameOf(change: Change): string {
  return change.type === "moved" ? change.from : change.path;
}

async function problemWith(
  { change, stats, at }: Step,
  { own }: Past,
): Promise<UndoProblem | null> {
  const place = placeOf(change);
  const current = await statIfPresent(place);
  if (!current || !isSameFile(current, stats)) return "missing";
  if (change.type === "added") {
    // Somebody may have worked on it since.
    const isSame =
      (current.ctimeMs === stats.ctimeMs || isOwnChange(current, own, stats.mtimeMs)) &&
      (await isUnchangedSince(place, current, { at, own, deadline: Date.now() + CHECK_LIMIT_MS }));
    if (!isSame) return "changed";
    return (await canTrash([place]))[0] ? null : "noTrash";
  }
  const home = nameOf(change);
  const folder = await stat(path.dirname(home)).catch(() => null);
  if (!folder?.isDirectory()) return "noFolder";
  const occupant = await statIfPresent(home);
  // On a disk that ignores case, `readme` is in the way of `README` only by being the same file.
  const isItself =
    occupant && isSameFile(occupant, current) && home.toLowerCase() === place.toLowerCase();
  return occupant && !isItself ? "taken" : null;
}

/** Undoes one change and returns where the item is now, or an empty text if it is gone. */
async function revert(change: Change): Promise<string> {
  if (change.type === "added") {
    const [result] = await moveToTrash([change.path]);
    if (result instanceof Error) throw result;
    return "";
  }
  await moveTo(placeOf(change), nameOf(change));
  if (change.type === "trashed" && change.trashed.note) {
    await rm(change.trashed.note, { force: true });
  }
  return nameOf(change);
}

/**
 * Actions change the times of folders and of what they move. Without knowing that, undoing the
 * creation of a folder would be refused because a file had been created in it and undone.
 */
async function noteOwn({ own }: Past, change: Change): Promise<void> {
  const places = change.type === "moved" ? [change.from, change.to] : [change.path];
  for (const place of places.flatMap((item) => [item, path.dirname(item)])) {
    const stats = await lstat(place).catch(() => null);
    if (stats) own.set(idOf(stats), stats.ctimeMs);
  }
}

const idOf = ({ dev, ino }: Stats) => `${dev}:${ino}`;

/** Whether an action was the last to touch an item, and a file was not written before that. */
function isOwnChange(stats: Stats, own: Past["own"], written: number): boolean {
  if (own.get(idOf(stats)) !== stats.ctimeMs) return false;
  return stats.isDirectory() || Math.floor(stats.mtimeMs) <= written;
}

/** Writing, adding, renaming and removing all set the change time, which programs cannot set. */
async function isUnchangedSince(
  place: string,
  stats: Stats,
  limits: { at: number; own: Past["own"]; deadline: number },
): Promise<boolean> {
  // File times are finer than the clock.
  if (Math.floor(stats.ctimeMs) > limits.at && !isOwnChange(stats, limits.own, limits.at)) {
    return false;
  }
  if (!stats.isDirectory()) return true;
  if (Date.now() > limits.deadline) {
    throw new Error("There are too many files to check for changes");
  }
  for (const name of await readdir(place)) {
    const child = path.join(place, name);
    if (!(await isUnchangedSince(child, await lstat(child), limits))) return false;
  }
  return true;
}
