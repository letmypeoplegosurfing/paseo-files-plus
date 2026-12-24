import path from "node:path";

export function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * `relativePath` may pass through links that leave `root`, but may not climb out with `..`,
 * so only links the user made lead outside.
 */
export function resolveBelow(root: string, relativePath: string): string {
  const resolved = path.resolve(root, relativePath);
  if (path.isAbsolute(relativePath) || !isInside(root, resolved)) {
    throw new Error("Path must stay below the workspace");
  }
  return resolved;
}

/** Like `resolveBelow`, for operations that must not touch the workspace folder itself. */
export function resolveEntry(root: string, relativePath: string): string {
  const resolved = resolveBelow(root, relativePath);
  if (resolved === path.resolve(root)) throw new Error("The workspace root cannot be changed");
  return resolved;
}
