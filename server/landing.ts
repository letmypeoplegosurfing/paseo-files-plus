import { lstat, realpath } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { execCommand } from "@getpaseo/plugin/server";
import { isInside } from "./paths";

const ATTEMPTS = 5;
const PAUSE_MS = 200;

/**
 * Finds the file that a browser created for a drop and is now loading from us. The browser keeps it
 * open meanwhile, and a Mac tells which files the programs of the same user have open. That needs
 * neither a permission nor Spotlight. Gives null if it is not certain, and on other systems, where
 * a dropped file first goes elsewhere.
 */
export async function findLanding(input: {
  programs: number[];
  fileName: string;
  /** Places of other drops that are still going on. */
  taken: ReadonlySet<string>;
}): Promise<string | null> {
  const { programs } = input;
  if (programs.length === 0) return null;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    if (attempt > 0) await new Promise((done) => setTimeout(done, PAUSE_MS));
    const found: string[] = [];
    for (const file of await writtenBy(programs)) {
      if (input.taken.has(file) || !isNameFor(path.basename(file), input.fileName)) continue;
      if (await isEmptyFile(file)) found.push(file);
    }
    if (found.length > 1) return null;
    if (found[0]) return found[0];
  }
  return null;
}

/**
 * The program that connected from this port of this computer, and the one that started it, which in
 * a browser writes the files.
 */
export async function programsAt(port: number): Promise<number[]> {
  if (process.platform !== "darwin") return [];
  const connected = await list([`-iTCP:${port}`, "-Fp"]);
  const programs = [...connected.matchAll(/^p(\d+)$/gm)]
    .map((match) => Number(match[1]))
    .filter((program) => program !== process.pid);
  if (programs.length === 0) return [];
  const { stdout } = await execCommand("/bin/ps", ["-o", "ppid=", "-p", programs.join()]);
  const parents = stdout.split(/\s+/).map(Number).filter((program) => program > 1);
  return [...new Set([...programs, ...parents])];
}

/** The files that these programs have open for writing. */
export async function writtenBy(programs: number[]): Promise<string[]> {
  const output = await list(["-p", programs.join(), "-Ftan"]);
  return output.split(/^f/m).flatMap((file) => {
    const isWritten = /^a[wu]/m.test(file) && /^tREG$/m.test(file);
    return (isWritten && /^n(\/.*)$/m.exec(file)?.[1]) || [];
  });
}

/** Lists open files and connections. Without more rights, only those of this user. */
async function list(args: string[]): Promise<string> {
  const { stdout } = await execCommand("/usr/sbin/lsof", ["-nPwa", ...args], {
    // Without a language, names that are not English come out in codes.
    env: { ...process.env, LC_ALL: "en_US.UTF-8" },
  }).catch(() => ({ stdout: "" }));
  return stdout;
}

/** The browser adds a number to a name that is taken. */
function isNameFor(actual: string, wanted: string): boolean {
  const { name, ext } = path.parse(wanted.normalize("NFC"));
  const given = actual.normalize("NFC");
  if (!given.startsWith(name) || !given.endsWith(ext)) return false;
  return /^(-\d+)?$/.test(given.slice(name.length, given.length - ext.length));
}

async function isEmptyFile(file: string): Promise<boolean> {
  const stats = await lstat(file).catch(() => null);
  return Boolean(stats?.isFile() && stats.size === 0);
}

/**
 * Whether a person sees this folder. Mail and chat apps take a drop into a place of their own and
 * go on with the one file they were promised, so nothing else may appear there.
 */
export async function isUserFolder(folder: string): Promise<boolean> {
  const real = await realpath(folder);
  const library = path.join(homedir(), "Library");
  const shown = ["Mobile Documents/com~apple~CloudDocs", "CloudStorage"].map((name) =>
    path.join(library, name),
  );
  if (shown.some((place) => isInside(place, real))) return true;
  const hidden = [library, path.join(homedir(), ".Trash"), await realpath(tmpdir()), "/private/var"];
  return !hidden.some((place) => isInside(place, real));
}
