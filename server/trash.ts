import { access, constants, lstat, mkdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { execCommand } from "@getpaseo/plugin/server";

// A Mac moves items to its Trash itself. Other systems follow the FreeDesktop.org rules, which need
// no program, so servers without a desktop have a trash too. Windows has no way to get an item back
// that works from here, so nothing goes to the trash there.

export interface Trashed {
  /** Where the item is now. */
  location: string;
  /** The note about its origin that goes with it. */
  note: string | null;
}

/** Whether each item can go to the trash. Network and system disks often have none. */
export async function canTrash(paths: string[]): Promise<boolean[]> {
  if (process.platform === "darwin") return askMac<boolean>(CHECK, paths);
  if (process.platform === "win32") return paths.map(() => false);
  return Promise.all(paths.map(async (item) => (await trashFor(item)) !== null));
}

/** Moves items to the trash. An item that could not be moved gives an error and stays. */
export async function moveToTrash(paths: string[]): Promise<(Trashed | Error)[]> {
  if (process.platform === "darwin") {
    const results = await askMac<{ location?: string; error?: string }>(TRASH, paths);
    return results.map(({ location, error }) =>
      location ? { location, note: null } : new Error(error ?? "The item was not moved"),
    );
  }
  const results: (Trashed | Error)[] = [];
  for (const item of paths) results.push(await fileAway(item).catch((error: Error) => error));
  return results;
}

// `$()` and not `Ref()` for what comes back: with `Ref()`, osascript crashes.
const CHECK = `ObjC.import("Foundation");
function run(paths) {
  const trash = 102, user = 1;
  return JSON.stringify(paths.map((path) =>
    !$.NSFileManager.defaultManager.URLForDirectoryInDomainAppropriateForURLCreateError(
      trash, user, $.NSURL.fileURLWithPath(path), false, $()).isNil()));
}`;

const TRASH = `ObjC.import("Foundation");
function run(paths) {
  return JSON.stringify(paths.map((path) => {
    const location = $(), error = $();
    const done = $.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(
      $.NSURL.fileURLWithPath(path), location, error);
    return done ? { location: location.path.js } : { error: error.localizedDescription.js };
  }));
}`;

/** A command line has a limited length. */
const PATHS_PER_CALL = 200;

async function askMac<T>(script: string, paths: string[]): Promise<T[]> {
  const results: T[] = [];
  for (let start = 0; start < paths.length; start += PATHS_PER_CALL) {
    const part = paths.slice(start, start + PATHS_PER_CALL);
    const { stdout } = await execCommand("osascript", ["-l", "JavaScript", "-e", script, ...part]);
    results.push(...(JSON.parse(stdout) as T[]));
  }
  return results;
}

/** The trash on the disk of the item, and the folder that its notes count paths from. */
async function trashFor(item: string): Promise<{ trash: string; top: string | null } | null> {
  const parent = await realpath(path.dirname(item));
  const disk = (await stat(parent)).dev;
  const itself = await lstat(item);
  // Another disk is mounted here, which cannot be moved.
  if (itself.isDirectory() && itself.dev !== disk) return null;

  const { XDG_DATA_HOME: data } = process.env;
  const home = path.join(
    data && path.isAbsolute(data) ? data : path.join(homedir(), ".local", "share"),
    "Trash",
  );
  if (await isWritableOn(home, disk)) return { trash: home, top: null };

  let top = parent;
  while (top !== path.dirname(top) && (await stat(path.dirname(top))).dev === disk) {
    top = path.dirname(top);
  }
  const trash = path.join(top, `.Trash-${process.getuid?.() ?? 0}`);
  return (await isWritableOn(trash, disk)) ? { trash, top } : null;
}

/** Whether a folder is on the disk and can be written, or could be created there. */
async function isWritableOn(folder: string, disk: number): Promise<boolean> {
  try {
    // A link could lead what is deleted to another user.
    if (!(await lstat(folder)).isDirectory()) return false;
    await access(folder, constants.W_OK);
    return (await stat(folder)).dev === disk;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
    const parent = path.dirname(folder);
    return parent !== folder && isWritableOn(await realpath(parent).catch(() => parent), disk);
  }
}

async function fileAway(item: string): Promise<Trashed> {
  const place = await trashFor(item);
  if (!place) throw new Error("There is no trash on this disk");
  const { trash, top } = place;
  await mkdir(path.join(trash, "files"), { recursive: true, mode: 0o700 });
  await mkdir(path.join(trash, "info"), { recursive: true, mode: 0o700 });
  const origin = path.join(await realpath(path.dirname(item)), path.basename(item));
  const written = (top ? path.relative(top, origin) : origin)
    .split(path.sep)
    .map(encodeURIComponent)
    .join("/");
  const now = new Date();
  const date = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString();
  const text = `[Trash Info]\nPath=${written}\nDeletionDate=${date.slice(0, 19)}\n`;
  const name = path.basename(item);
  for (let count = 1; ; count += 1) {
    const free = count === 1 ? name : `${name}.${count}`;
    const note = path.join(trash, "info", `${free}.trashinfo`);
    try {
      // Whoever creates the note owns the name.
      await writeFile(note, text, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    const location = path.join(trash, "files", free);
    try {
      // A file without a note, which a move would overwrite.
      if (!(await isPresent(location))) {
        await rename(item, location);
        return { location, note };
      }
    } catch (error) {
      await rm(note, { force: true });
      throw error;
    }
    await rm(note, { force: true });
  }
}

async function isPresent(location: string): Promise<boolean> {
  return lstat(location).then(
    () => true,
    () => false,
  );
}
