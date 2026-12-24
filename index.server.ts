import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  createEntry,
  deleteEntry,
  duplicateEntry,
  readForDownload,
  renameEntry,
  transferEntry,
} from "./server/change-entries";
import { gitStates } from "./server/git";
import { listDirectory, withTimeout } from "./server/list-directory";
import { search } from "./server/search";
import { watch } from "./server/watch";
import {
  createEntryRpc,
  deleteEntryRpc,
  duplicateEntryRpc,
  gitStatusRpc,
  listDirectoryRpc,
  readFileRpc,
  renameEntryRpc,
  searchRpc,
  transferEntryRpc,
  watchFolders,
} from "./shared/files";

type Paseo = Parameters<Parameters<PluginServerContext["handle"]>[1]>[1]["paseo"];

/** Resolves the folder here, so a client can only reach what is below a real workspace. */
async function rootOf(paseo: Paseo, workspaceId: string): Promise<string> {
  const workspace = await paseo.workspaces.ref(workspaceId).refresh();
  if (!workspace) throw new Error("Workspace not found");
  return workspace.workspaceDirectory;
}

export default function contribute(server: PluginServerContext) {
  server.handle(listDirectoryRpc, async ({ workspaceId, path }, { paseo }) => ({
    entries: await withTimeout(listDirectory(await rootOf(paseo, workspaceId), path)),
  }));
  server.handle(createEntryRpc, async ({ workspaceId, ...input }, { paseo }) => ({
    entry: await createEntry(await rootOf(paseo, workspaceId), input),
  }));
  server.handle(renameEntryRpc, async ({ workspaceId, ...input }, { paseo }) => ({
    entry: await renameEntry(await rootOf(paseo, workspaceId), input),
  }));
  server.handle(duplicateEntryRpc, async ({ workspaceId, path }, { paseo }) => ({
    entry: await duplicateEntry(await rootOf(paseo, workspaceId), path),
  }));
  server.handle(deleteEntryRpc, async ({ workspaceId, path }, { paseo }) => {
    await deleteEntry(await rootOf(paseo, workspaceId), path);
    return {};
  });
  server.handle(readFileRpc, async ({ workspaceId, path }, { paseo }) =>
    readForDownload(await rootOf(paseo, workspaceId), path),
  );
  server.handle(transferEntryRpc, async ({ workspaceId, ...input }, { paseo }) => ({
    entry: await transferEntry(await rootOf(paseo, workspaceId), input),
  }));
  server.handle(searchRpc, async ({ workspaceId, ...input }, { paseo }) =>
    search(await rootOf(paseo, workspaceId), input),
  );
  server.handle(gitStatusRpc, async ({ workspaceId, paths }, { paseo }) => ({
    states: await withTimeout(gitStates(await rootOf(paseo, workspaceId), paths)),
  }));
  server.handle(watchFolders, async ({ workspaceId, paths }, { paseo, push }) =>
    watch(await rootOf(paseo, workspaceId), paths, (path) => void push({ path })),
  );
  return () => {};
}
