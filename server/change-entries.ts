import type { Stats } from "node:fs";
import {
  access,
  constants,
  cp,
  lstat,
  mkdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import type { Entry } from "../shared/files";
import { git, repositoryOf } from "./git";
import type { RecordChange } from "./history";
import { describeEntry } from "./list-directory";
import { isInside, resolveBelow, resolveEntry } from "./paths";
import { moveToTrash } from "./trash";

// These follow the rules of Paseo's own Files tab: never overwrite, act on a link and not on its
// target, and keep Git's index in step on rename. Each reports what it did to `record`, for undoing.

export async function createEntry(
  root: string,
  input: { path: string; name: string; kind: "file" | "directory" },
  record: RecordChange,
): Promise<Entry> {
  const target = path.join(resolveBelow(root, input.path), validName(input.name));
  if (await statIfPresent(target)) throw alreadyExists(target);
  if (input.kind === "directory") await mkdir(target);
  else await writeFile(target, "", { flag: "wx" });
  await record({ type: "added", path: target });
  return describeEntry(root, target);
}

export async function renameEntry(
  root: string,
  input: { path: string; name: string },
  record: RecordChange,
): Promise<Entry> {
  const source = resolveEntry(root, input.path);
  const target = path.join(path.dirname(source), validName(input.name));
  const [sourceStats, targetStats] = await Promise.all([lstat(source), statIfPresent(target)]);
  if (targetStats && !isCaseChange({ source, target, sourceStats, targetStats })) {
    throw alreadyExists(target);
  }
  if (source !== target) {
    if (await isTracked(source)) {
      await git(path.dirname(source), ["mv", "--", path.basename(source), path.basename(target)]);
    } else {
      await rename(source, target);
    }
    await record({ type: "moved", from: source, to: target });
  }
  return describeEntry(root, target);
}

export async function duplicateEntry(
  root: string,
  relativePath: string,
  record: RecordChange,
): Promise<Entry> {
  const source = resolveEntry(root, relativePath);
  return describeEntry(root, await copyInto(source, path.dirname(source), record));
}

export async function transferEntry(
  root: string,
  input: { path: string; to: string; mode: "move" | "copy" },
  record: RecordChange,
): Promise<Entry> {
  return placeEntry(root, { ...input, source: resolveEntry(root, input.path) }, record);
}

/** Brings in an entry from anywhere on this computer, given by its full path. */
export async function importEntry(
  root: string,
  input: { source: string; to: string; mode: "move" | "copy" },
  record: RecordChange,
): Promise<Entry> {
  if (!path.isAbsolute(input.source)) throw new Error("A full path is needed");
  const source = path.resolve(input.source);
  // What lies on a read-only disk, such as a disk image, can only be copied.
  const isMovable = await access(path.dirname(source), constants.W_OK).then(
    () => true,
    () => false,
  );
  return placeEntry(root, { ...input, source, mode: isMovable ? input.mode : "copy" }, record);
}

async function placeEntry(
  root: string,
  input: { source: string; to: string; mode: "move" | "copy" },
  record: RecordChange,
): Promise<Entry> {
  const { source } = input;
  const folder = resolveBelow(root, input.to);
  if (!(await stat(folder)).isDirectory()) throw new Error("The destination is not a folder");
  // Compare real paths: a link can lead back into the folder that is being moved.
  const isFolder = (await lstat(source)).isDirectory();
  if (isFolder && isInside(await realpath(source), await realpath(folder))) {
    throw new Error(`"${path.basename(source)}" cannot go into itself`);
  }
  if (input.mode === "copy") {
    return describeEntry(root, await copyInto(source, folder, record));
  }

  const target = path.join(folder, path.basename(source));
  if ((await realpath(path.dirname(source))) === (await realpath(folder))) {
    return describeEntry(root, path.join(folder, path.basename(source)));
  }
  if (await statIfPresent(target)) throw alreadyExists(target);
  await moveTo(source, target);
  await record({ type: "moved", from: source, to: target });
  return describeEntry(root, target);
}

/** The target must be free. */
export async function moveTo(source: string, target: string): Promise<void> {
  if (await isTracked(source)) {
    const [from, to] = await Promise.all(
      [source, target].map((p) => repositoryOf(path.dirname(p))),
    );
    if (from && from === to) {
      // Git resolves links itself, so give it the real folder of the target.
      const realTarget = path.join(await realpath(path.dirname(target)), path.basename(target));
      await git(path.dirname(source), ["mv", "--", path.basename(source), realTarget]);
      return;
    }
  }
  try {
    await rename(source, target);
  } catch (error) {
    // A linked folder can be on another disk. Remove the original only after a complete copy.
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    await copyAs(source, target);
    await rm(source, { recursive: (await lstat(source)).isDirectory() });
  }
}

/** Copies under a free name, such as `report copy.md`, and returns the new path. */
async function copyInto(source: string, folder: string, record: RecordChange): Promise<string> {
  const target = await freeTarget(source, folder);
  await copyAs(source, target);
  await record({ type: "added", path: target });
  return target;
}

/** Like `copyInto`, but the source is not kept. */
export async function transferInto(
  source: string,
  folder: string,
  record: RecordChange,
): Promise<string> {
  const target = await freeTarget(source, folder);
  await moveTo(source, target);
  await record({ type: "added", path: target });
  return target;
}

async function freeTarget(source: string, folder: string): Promise<string> {
  const name = path.basename(source);
  const extension = (await lstat(source)).isDirectory() ? "" : path.extname(name);
  const base = name.slice(0, name.length - extension.length);
  let target = path.join(folder, name);
  for (let copy = 1; await statIfPresent(target); copy += 1) {
    target = path.join(folder, `${base} copy${copy === 1 ? "" : ` ${copy}`}${extension}`);
  }
  return target;
}

async function copyAs(source: string, target: string): Promise<void> {
  await cp(source, target, {
    recursive: (await lstat(source)).isDirectory(),
    errorOnExist: true,
    force: false,
    preserveTimestamps: true,
    verbatimSymlinks: true,
  });
}

/** Deletes entries, to the trash where `trash` says so. Of links, only the link goes. */
export async function deleteEntries(
  root: string,
  items: { path: string; trash: boolean }[],
  record: RecordChange,
): Promise<void> {
  const [toTrash, forGood] = [true, false].map((trash) =>
    items.filter((item) => item.trash === trash).map((item) => resolveEntry(root, item.path)),
  );
  const results = await moveToTrash(toTrash);
  for (const [index, result] of results.entries()) {
    if (!(result instanceof Error)) {
      await record({ type: "trashed", path: toTrash[index], trashed: result });
    }
  }
  // Never delete for good instead: the user was told that these go to the trash.
  const failure = results.find((result) => result instanceof Error);
  if (failure) throw failure;
  for (const target of forGood) {
    // `lstat` does not follow links, so deleting a linked folder removes the link only.
    await rm(target, { recursive: (await lstat(target)).isDirectory() });
  }
}

function validName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") throw new Error("Invalid name");
  if (/[\\/]/.test(trimmed)) throw new Error("Name cannot contain path separators");
  return trimmed;
}

function alreadyExists(target: string): Error {
  return new Error(`"${path.basename(target)}" already exists`);
}

export async function statIfPresent(target: string): Promise<Stats | null> {
  try {
    return await lstat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** On a case-insensitive disk, `readme` and `README` are the same file and may be swapped. */
function isCaseChange(input: {
  source: string;
  target: string;
  sourceStats: Stats;
  targetStats: Stats;
}): boolean {
  const { source, target, sourceStats, targetStats } = input;
  return (
    source.toLowerCase() === target.toLowerCase() && isSameFile(sourceStats, targetStats)
  );
}

export function isSameFile(left: Stats, right: Stats): boolean {
  return (
    left.dev === right.dev && left.ino === right.ino && left.isDirectory() === right.isDirectory()
  );
}

async function isTracked(source: string): Promise<boolean> {
  try {
    const name = `:(literal)${path.basename(source)}`;
    return (await git(path.dirname(source), ["ls-files", "-z", "--", name])) !== "";
  } catch {
    // Not a repository, or Git is not installed.
    return false;
  }
}
