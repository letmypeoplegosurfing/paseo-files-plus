import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const entrySchema = z.object({
  name: z.string(),
  /** Path below the workspace as shown in the tree. Links are not resolved. */
  path: z.string(),
  kind: z.enum(["directory", "file", "broken"]),
  isLink: z.boolean(),
  /** Real path, set when the entry really lives outside the workspace. */
  externalPath: z.string().nullable(),
});

export type Entry = z.infer<typeof entrySchema>;

const target = z.object({ workspaceId: z.string(), path: z.string() });
const oneEntry = z.object({ entry: entrySchema });

export const listDirectoryRpc = defineRpc({
  name: "directory.list",
  input: target,
  output: z.object({ entries: z.array(entrySchema) }),
});

export const createEntryRpc = defineRpc({
  name: "entry.create",
  /** `path` is the folder to create in; empty for the workspace root. */
  input: target.extend({ name: z.string(), kind: z.enum(["file", "directory"]) }),
  output: oneEntry,
});

export const renameEntryRpc = defineRpc({
  name: "entry.rename",
  input: target.extend({ name: z.string() }),
  output: oneEntry,
});

export const duplicateEntryRpc = defineRpc({
  name: "entry.duplicate",
  input: target,
  output: oneEntry,
});

export const deleteEntryRpc = defineRpc({
  name: "entry.delete",
  input: target,
  output: z.object({}),
});

export const readFileRpc = defineRpc({
  name: "file.read",
  input: target,
  output: z.instanceof(Uint8Array),
});

export const transferEntryRpc = defineRpc({
  name: "entry.transfer",
  /** Moves or copies `path` into the folder `to`; empty for the workspace root. */
  input: target.extend({ to: z.string(), mode: z.enum(["move", "copy"]) }),
  output: oneEntry,
});

export const searchRpc = defineRpc({
  name: "files.search",
  input: z.object({ workspaceId: z.string(), query: z.string(), hidden: z.boolean() }),
  /** `truncated` when the limit on results or time was reached. */
  output: z.object({ entries: z.array(entrySchema), truncated: z.boolean() }),
});

export const gitStateSchema = z.enum([
  "conflict",
  "modified",
  "added",
  "renamed",
  "untracked",
  "ignored",
]);

export type GitState = z.infer<typeof gitStateSchema>;

const folders = z.object({ workspaceId: z.string(), paths: z.array(z.string()) });

export const gitStatusRpc = defineRpc({
  name: "git.status",
  input: folders,
  /** The state of entries in the given folders by tree path. Unchanged entries are left out. */
  output: z.object({ states: z.record(z.string(), gitStateSchema) }),
});

/** Reports each of the given folders whose direct content changed. */
export const watchFolders = defineSubscription({
  name: "folders.watch",
  input: folders,
  event: z.object({ path: z.string() }),
});
