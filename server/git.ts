import { realpath } from "node:fs/promises";
import path from "node:path";
import { execCommand } from "@getpaseo/plugin/server";
import type { GitState } from "../shared/files";
import { isInside, resolveBelow } from "./paths";

/** The first state wins when a folder holds several. */
const PRIORITY: GitState[] = ["conflict", "modified", "renamed", "added", "untracked", "ignored"];

export async function git(cwd: string, args: string[]): Promise<string> {
  // A folder can hold more tracked files than the default output limit allows.
  const { stdout } = await execCommand("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

/** The top folder of the repository that holds `directory`, or null outside of one. */
export async function repositoryOf(directory: string): Promise<string | null> {
  try {
    const top = await git(directory, ["rev-parse", "--show-toplevel"]);
    return await realpath(top.replace(/\r?\n$/, ""));
  } catch {
    return null;
  }
}

/**
 * The states of the entries in `folders`, by tree path. Each folder counts for the repository it is
 * really in, so nested repositories and linked ones work too.
 */
export async function gitStates(
  root: string,
  folders: string[],
): Promise<Record<string, GitState>> {
  const byRepository = new Map<string, { folder: string; real: string }[]>();
  await Promise.all(
    folders.map(async (folder) => {
      const real = await realpath(resolveBelow(root, folder)).catch(() => null);
      const top = real && (await repositoryOf(real));
      if (!top) return;
      byRepository.set(top, [...(byRepository.get(top) ?? []), { folder, real }]);
    }),
  );
  const states: Record<string, GitState> = {};
  await Promise.all(
    [...byRepository].map(async ([top, shown]) => {
      // Without the locks, this cannot get in the way of an agent that commits.
      const output = await git(top, [
        "--no-optional-locks",
        "status",
        "--porcelain=v1",
        "-z",
        "--ignored=traditional",
      ]);
      for (const { file, state } of parseStatus(output)) {
        const changed = path.join(top, file);
        for (const { folder, real } of shown) {
          if (isInside(real, changed) && changed !== real) {
            const name = path.relative(real, changed).split(path.sep)[0];
            // An ignored file says nothing about the folder that holds it.
            if (state === "ignored" && path.join(real, name) !== changed) continue;
            const key = folder ? `${folder}/${name}` : name;
            states[key] = stronger(states[key], state);
          } else if (isInside(changed, real) && (state === "ignored" || state === "untracked")) {
            // Git names only the topmost such folder. `*` stands for everything in this one.
            const key = folder ? `${folder}/*` : "*";
            states[key] = stronger(states[key], state);
          }
        }
      }
    }),
  );
  return states;
}

function stronger(left: GitState | undefined, right: GitState): GitState {
  return left && PRIORITY.indexOf(left) <= PRIORITY.indexOf(right) ? left : right;
}

function parseStatus(output: string): { file: string; state: GitState }[] {
  const fields = output.split("\0");
  const changes: { file: string; state: GitState }[] = [];
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (!field) continue;
    const code = field.slice(0, 2);
    changes.push({ file: field.slice(3).replace(/\/$/, ""), state: stateOf(code) });
    // The old name of a renamed file follows as a field of its own.
    if (/[RC]/.test(code)) index += 1;
  }
  return changes;
}

function stateOf(code: string): GitState {
  if (code === "??") return "untracked";
  if (code === "!!") return "ignored";
  if (code.includes("U") || code === "AA" || code === "DD") return "conflict";
  if (/[RC]/.test(code)) return "renamed";
  return code[0] === "A" ? "added" : "modified";
}
