import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

const entryBase = z.object({
  name: z.string(),
  /** Path below the workspace as shown in the tree. Links are not resolved. */
  path: z.string(),
  kind: z.enum(["directory", "file", "broken"]),
  isLink: z.boolean(),
  /** Real path, set when the entry really lives outside the workspace. */
  externalPath: z.string().nullable(),
});

export const entrySchema = entryBase.extend({
  /** For a folder that holds nothing but a folder: that one and those that go on like this. */
  below: z.array(entryBase).optional(),
});

export type Entry = z.infer<typeof entrySchema>;

const target = z.object({ workspaceId: z.string(), path: z.string() });
const oneEntry = z.object({ entry: entrySchema });
/** Calls with the same value are undone together. */
const group = z.string().optional();

export const sortOrderSchema = z.enum(["name", "modified", "type"]);

export type SortOrder = z.infer<typeof sortOrderSchema>;

export const listDirectoryRpc = defineRpc({
  name: "directory.list",
  input: target.extend({ sort: sortOrderSchema, compact: z.boolean() }),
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

const appSchema = z.object({
  path: z.string(),
  name: z.string(),
  /** A data address. */
  icon: z.string(),
  isDefault: z.boolean(),
});

export type App = z.infer<typeof appSchema>;

/** The apps of the host's computer that can open an entry. An empty path is the project folder. */
export const listAppsRpc = defineRpc({
  name: "apps.list",
  input: target,
  output: z.object({ apps: z.array(appSchema) }),
});

/** Opens an entry on the host's computer, without an app in the default one. */
export const openInAppRpc = defineRpc({
  name: "apps.open",
  input: target.extend({ app: z.string().nullable(), pick: z.boolean() }),
  output: z.object({}),
});

/** Whether each of the entries can go to the trash. */
export const checkTrashRpc = defineRpc({
  name: "trash.check",
  input: z.object({ workspaceId: z.string(), paths: z.array(z.string()) }),
  output: z.object({ available: z.array(z.boolean()) }),
});

export const deleteEntriesRpc = defineRpc({
  name: "entries.delete",
  /** `trash` is what the user was told: an entry that then cannot go there is not deleted. */
  input: z.object({
    workspaceId: z.string(),
    items: z.array(z.object({ path: z.string(), trash: z.boolean() })),
  }),
  output: z.object({}),
});

export const actionKindSchema = z.enum(["create", "rename", "move", "copy", "delete"]);

export type ActionKind = z.infer<typeof actionKindSchema>;

/** The action that undoing would take back, from any device. */
export const lastActionRpc = defineRpc({
  name: "history.last",
  input: z.object({ workspaceId: z.string() }),
  output: z.object({ action: z.object({ id: z.string(), kind: actionKindSchema }).nullable() }),
});

export const undoProblemSchema = z.enum([
  // Something else was done since the user looked.
  "newer",
  // The item is not where it was left, or another one is.
  "missing",
  "changed",
  "taken",
  "noFolder",
  "noTrash",
]);

export type UndoProblem = z.infer<typeof undoProblemSchema>;

export const undoRpc = defineRpc({
  name: "history.undo",
  input: z.object({ workspaceId: z.string(), id: z.string() }),
  /**
   * `name` is the item with the problem, or else the first one that was undone. `path` is an entry
   * that is back, if it is in the tree.
   */
  output: z.object({
    problem: undoProblemSchema.nullable(),
    name: z.string(),
    path: z.string().nullable(),
  }),
});

/** The most content that one message carries, in either direction. */
export const CHUNK_BYTES = 2 * 1024 * 1024;

const transferId = z.object({ id: z.string() });

/**
 * Starts a download: one file as it is, or a folder or several entries as a ZIP archive. With
 * `asFrames`, all of them go separately, see `frames.ts`.
 */
export const startExportRpc = defineRpc({
  name: "export.start",
  input: z.object({
    workspaceId: z.string(),
    paths: z.array(z.string()),
    asFrames: z.boolean().default(false),
  }),
  /** The size of an archive is not known in advance. */
  output: transferId.extend({ size: z.number().nullable() }),
});

/** Returns the next piece. An empty one is the end. */
export const readExportRpc = defineRpc({
  name: "export.read",
  input: transferId,
  output: z.instanceof(Uint8Array),
});

export const stopExportRpc = defineRpc({
  name: "export.stop",
  input: transferId,
  output: z.object({}),
});

export const importEntryRpc = defineRpc({
  name: "entry.import",
  /** `source` is a full path on the host. `to` is the folder; empty for the workspace root. */
  input: z.object({
    workspaceId: z.string(),
    source: z.string(),
    to: z.string(),
    mode: z.enum(["move", "copy"]),
    group,
  }),
  output: oneEntry,
});

/** The files on the clipboard of the host's computer, by their full paths. */
export const readClipboardRpc = defineRpc({
  name: "clipboard.read",
  input: z.object({}),
  output: z.object({ sources: z.array(z.string()) }),
});

export const writeClipboardRpc = defineRpc({
  name: "clipboard.write",
  input: z.object({ workspaceId: z.string(), paths: z.array(z.string()) }),
  output: z.object({}),
});

export const startUploadRpc = defineRpc({
  name: "upload.start",
  input: z.object({}),
  output: transferId,
});

const uploadHeaderSchema = transferId.extend({
  /** Starts with a folder for each dropped item, as two of them can have the same name. */
  path: z.string(),
  /** `more` adds to the file that was started before. */
  kind: z.enum(["directory", "file", "more"]),
});

export type UploadHeader = z.infer<typeof uploadHeaderSchema>;

/** Paseo sends bytes only on their own, so the header goes in front of the content. */
export const writeUploadRpc = defineRpc({
  name: "upload.write",
  input: z.instanceof(Uint8Array),
  output: z.object({}),
});

export function packUpload(header: UploadHeader, content: Uint8Array): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(header));
  const packed = new Uint8Array(4 + text.length + content.length);
  new DataView(packed.buffer).setUint32(0, text.length);
  packed.set(text, 4);
  packed.set(content, 4 + text.length);
  return packed;
}

export function unpackUpload(packed: Uint8Array): { header: UploadHeader; content: Uint8Array } {
  const length = new DataView(packed.buffer, packed.byteOffset).getUint32(0);
  const text = new TextDecoder().decode(packed.subarray(4, 4 + length));
  return {
    header: uploadHeaderSchema.parse(JSON.parse(text)),
    content: packed.subarray(4 + length),
  };
}

export const finishUploadRpc = defineRpc({
  name: "upload.finish",
  input: transferId.extend({ workspaceId: z.string(), to: z.string() }),
  output: z.object({ entries: z.array(entrySchema) }),
});

export const stopUploadRpc = defineRpc({
  name: "upload.stop",
  input: transferId,
  output: z.object({}),
});

export const transferEntryRpc = defineRpc({
  name: "entry.transfer",
  /** Moves or copies `path` into the folder `to`; empty for the workspace root. */
  input: target.extend({ to: z.string(), mode: z.enum(["move", "copy"]), group }),
  output: oneEntry,
});

const searchInput = z.object({
  workspaceId: z.string(),
  query: z.string(),
  /** The folder to search; empty for the workspace root. */
  folder: z.string(),
  hidden: z.boolean(),
  /** Whether to include what Git ignores. */
  ignored: z.boolean(),
});

export const searchRpc = defineRpc({
  name: "files.search",
  input: searchInput,
  /** `truncated` when the limit on results or time was reached. */
  output: z.object({ entries: z.array(entrySchema), truncated: z.boolean() }),
});

export const searchContentsRpc = defineRpc({
  name: "contents.search",
  input: searchInput,
  output: z.object({
    files: z.array(
      z.object({
        entry: entrySchema,
        /** `line` counts from 1. `text` is the part of the line around the match. */
        matches: z.array(z.object({ line: z.number(), text: z.string() })),
      }),
    ),
    truncated: z.boolean(),
  }),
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
