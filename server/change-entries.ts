import type { Stats } from "node:fs";
import {
  cp,
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import type { Entry } from "../shared/files";
import { git, repositoryOf } from "./git";
import { describeEntry } from "./list-directory";
import { isInside, resolveBelow, resolveEntry } from "./paths";

// These follow the rules of Paseo's own Files tab: never overwrite, act on a link and not on its
// target, and keep Git's index in step on rename.

const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;

export async function createEntry(
  root: string,
  input: { path: string; name: string; kind: "file" | "directory" },
): Promise<Entry> {
  const target = path.join(resolveBelow(root, input.path), validName(input.name));
  if (await statIfPresent(target)) throw alreadyExists(target);
  if (input.kind === "directory") await mkdir(target);
  else await writeFile(target, "", { flag: "wx" });
  return describeEntry(root, target);
}

export async function renameEntry(
  root: string,
  input: { path: string; name: string },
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
  }
  return describeEntry(root, target);
}

export async function duplicateEntry(root: string, relativePath: string): Promise<Entry> {
  const source = resolveEntry(root, relativePath);
  return describeEntry(root, await copyInto(source, path.dirname(source)));
}

export async function transferEntry(
  root: string,
  input: { path: string; to: string; mode: "move" | "copy" },
): Promise<Entry> {
  const source = resolveEntry(root, input.path);
  const folder = resolveBelow(root, input.to);
  if (!(await stat(folder)).isDirectory()) throw new Error("The destination is not a folder");
  // Compare real paths: a link can lead back into the folder that is being moved.
  const isFolder = (await lstat(source)).isDirectory();
  if (isFolder && isInside(await realpath(source), await realpath(folder))) {
    throw new Error(`"${path.basename(source)}" cannot go into itself`);
  }
  if (input.mode === "copy") return describeEntry(root, await copyInto(source, folder));

  const target = path.join(folder, path.basename(source));
  if ((await realpath(path.dirname(source))) === (await realpath(folder))) {
    return describeEntry(root, source);
  }
  if (await statIfPresent(target)) throw alreadyExists(target);
  await moveTo(source, target);
  return describeEntry(root, target);
}

async function moveTo(source: string, target: string): Promise<void> {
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
async function copyInto(source: string, folder: string): Promise<string> {
  const name = path.basename(source);
  const extension = (await lstat(source)).isDirectory() ? "" : path.extname(name);
  const base = name.slice(0, name.length - extension.length);
  let target = path.join(folder, name);
  for (let copy = 1; await statIfPresent(target); copy += 1) {
    target = path.join(folder, `${base} copy${copy === 1 ? "" : ` ${copy}`}${extension}`);
  }
  await copyAs(source, target);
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

export async function deleteEntry(root: string, relativePath: string): Promise<void> {
  const target = resolveEntry(root, relativePath);
  // `lstat` does not follow links, so deleting a linked folder removes the link only.
  await rm(target, { recursive: (await lstat(target)).isDirectory() });
}

export async function readForDownload(root: string, relativePath: string): Promise<Uint8Array> {
  const source = resolveEntry(root, relativePath);
  const stats = await stat(source);
  if (!stats.isFile()) throw new Error("Only files can be downloaded");
  if (stats.size > MAX_DOWNLOAD_BYTES) {
    throw new Error(`"${path.basename(source)}" is larger than 64 MB`);
  }
  return readFile(source);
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

async function statIfPresent(target: string): Promise<Stats | null> {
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
    source.toLowerCase() === target.toLowerCase() &&
    sourceStats.dev === targetStats.dev &&
    sourceStats.ino === targetStats.ino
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
