import { randomUUID } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { appsFor, openInApp } from "./server/apps";
import {
  createEntry,
  deleteEntries,
  duplicateEntry,
  importEntry,
  renameEntry,
  transferEntry,
} from "./server/change-entries";
import { hasClipboard, readClipboardFiles, writeClipboardFiles } from "./server/clipboard";
import { Drops } from "./server/drops";
import { Exports } from "./server/exports";
import { gitStates } from "./server/git";
import { History } from "./server/history";
import { Imports } from "./server/imports";
import { listDirectory, withTimeout } from "./server/list-directory";
import { resolveBelow, resolveEntry } from "./server/paths";
import { search, searchContents } from "./server/search";
import { canTrash } from "./server/trash";
import { watch } from "./server/watch";
import {
  dropAddressRpc,
  finishDropRpc,
  offerDrop,
  startDropRpc,
  unpackDrop,
  writeDropRpc,
} from "./shared/drops";
import {
  checkTrashRpc,
  createEntryRpc,
  deleteEntriesRpc,
  duplicateEntryRpc,
  finishUploadRpc,
  gitStatusRpc,
  importEntryRpc,
  lastActionRpc,
  listAppsRpc,
  listDirectoryRpc,
  openInAppRpc,
  readClipboardRpc,
  readExportRpc,
  renameEntryRpc,
  searchContentsRpc,
  searchRpc,
  startExportRpc,
  startUploadRpc,
  stopExportRpc,
  stopUploadRpc,
  transferEntryRpc,
  undoRpc,
  unpackUpload,
  watchFolders,
  writeClipboardRpc,
  writeUploadRpc,
} from "./shared/files";

type Paseo = Parameters<Parameters<PluginServerContext["handle"]>[1]>[1]["paseo"];

/** Resolves the folder here, so a client can only reach what is below a real workspace. */
async function rootOf(paseo: Paseo, workspaceId: string): Promise<string> {
  const workspace = await paseo.workspaces.ref(workspaceId).refresh();
  if (!workspace) throw new Error("Workspace not found");
  return workspace.workspaceDirectory;
}

export default function contribute(server: PluginServerContext) {
  const exports = new Exports();
  const drops = new Drops();
  const imports = new Imports();
  const history = new History();
  server.handle(listDirectoryRpc, async ({ workspaceId, path, ...view }, { paseo }) => ({
    entries: await withTimeout(listDirectory(await rootOf(paseo, workspaceId), path, view)),
  }));
  server.handle(createEntryRpc, async ({ workspaceId, ...input }, { paseo }) => {
    const root = await rootOf(paseo, workspaceId);
    return { entry: await createEntry(root, input, history.recorder(root, "create")) };
  });
  server.handle(renameEntryRpc, async ({ workspaceId, ...input }, { paseo }) => {
    const root = await rootOf(paseo, workspaceId);
    return { entry: await renameEntry(root, input, history.recorder(root, "rename")) };
  });
  server.handle(duplicateEntryRpc, async ({ workspaceId, path }, { paseo }) => {
    const root = await rootOf(paseo, workspaceId);
    return { entry: await duplicateEntry(root, path, history.recorder(root, "copy")) };
  });
  server.handle(listAppsRpc, async ({ workspaceId, path }, { paseo }) => ({
    apps: await withTimeout(appsFor(resolveBelow(await rootOf(paseo, workspaceId), path))),
  }));
  server.handle(openInAppRpc, async ({ workspaceId, path, app, pick }, { paseo }) => {
    await openInApp(resolveBelow(await rootOf(paseo, workspaceId), path), app, pick);
    return {};
  });
  server.handle(checkTrashRpc, async ({ workspaceId, paths }, { paseo }) => {
    const root = await rootOf(paseo, workspaceId);
    return { available: await canTrash(paths.map((path) => resolveEntry(root, path))) };
  });
  server.handle(deleteEntriesRpc, async ({ workspaceId, items }, { paseo }) => {
    const root = await rootOf(paseo, workspaceId);
    await deleteEntries(root, items, history.recorder(root, "delete", randomUUID()));
    return {};
  });
  server.handle(lastActionRpc, async ({ workspaceId }, { paseo }) => ({
    action: history.last(await rootOf(paseo, workspaceId)),
  }));
  server.handle(undoRpc, async ({ workspaceId, id }, { paseo }) =>
    history.undo(await rootOf(paseo, workspaceId), id),
  );
  const sourcesOf = async (paseo: Paseo, input: { workspaceId: string; paths: string[] }) => {
    const root = await rootOf(paseo, input.workspaceId);
    return input.paths.map((path) => resolveEntry(root, path));
  };
  server.handle(startExportRpc, async ({ asFrames, ...input }, { paseo }) =>
    exports.start(await sourcesOf(paseo, input), asFrames),
  );
  server.handle(readExportRpc, ({ id }) => exports.next(id));
  server.handle(stopExportRpc, async ({ id }) => {
    exports.stop(id);
    return {};
  });
  server.handle(dropAddressRpc, async () => ({
    url: await drops.address(),
    hasClipboard,
  }));
  server.handle(offerDrop, async ({ own, ...offer }, { paseo, push }) =>
    drops.offer(
      { ...offer, own: own && (await sourcesOf(paseo, own)) },
      (event) => void push(event).catch(() => {}),
    ),
  );
  server.handle(startDropRpc, async ({ id, size }) => {
    drops.start(id, size);
    return {};
  });
  server.handle(writeDropRpc, async (packed) => {
    const { id, content } = unpackDrop(packed);
    await drops.write(id, content);
    return {};
  });
  server.handle(finishDropRpc, async ({ id }) => {
    await drops.finish(id);
    return {};
  });
  server.handle(importEntryRpc, async ({ workspaceId, group, ...input }, { paseo }) => {
    const root = await rootOf(paseo, workspaceId);
    return { entry: await importEntry(root, input, history.recorder(root, input.mode, group)) };
  });
  server.handle(readClipboardRpc, async () => ({ sources: await readClipboardFiles() }));
  server.handle(writeClipboardRpc, async (input, { paseo }) => {
    await writeClipboardFiles(await sourcesOf(paseo, input));
    return {};
  });
  server.handle(startUploadRpc, async () => ({ id: await imports.start() }));
  server.handle(writeUploadRpc, async (packed) => {
    const { header, content } = unpackUpload(packed);
    await imports.write(header, content);
    return {};
  });
  server.handle(finishUploadRpc, async ({ workspaceId, id, to }, { paseo }) => {
    const root = await rootOf(paseo, workspaceId);
    return { entries: await imports.finish(id, root, to, history.recorder(root, "copy", id)) };
  });
  server.handle(stopUploadRpc, async ({ id }) => {
    await imports.stop(id);
    return {};
  });
  server.handle(transferEntryRpc, async ({ workspaceId, group, ...input }, { paseo }) => {
    const root = await rootOf(paseo, workspaceId);
    return { entry: await transferEntry(root, input, history.recorder(root, input.mode, group)) };
  });
  server.handle(searchRpc, async ({ workspaceId, ...input }, { paseo }) =>
    search(await rootOf(paseo, workspaceId), input),
  );
  server.handle(searchContentsRpc, async ({ workspaceId, ...input }, { paseo }) =>
    searchContents(await rootOf(paseo, workspaceId), input),
  );
  server.handle(gitStatusRpc, async ({ workspaceId, paths }, { paseo }) => ({
    states: await withTimeout(gitStates(await rootOf(paseo, workspaceId), paths)),
  }));
  server.handle(watchFolders, async ({ workspaceId, paths }, { paseo, push }) =>
    watch(await rootOf(paseo, workspaceId), paths, (path) => void push({ path })),
  );
  return async () => {
    exports.close();
    await Promise.all([drops.close(), imports.close()]);
  };
}
