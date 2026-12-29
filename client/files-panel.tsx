import {
  type PluginTabPlacement,
  type PluginWorkspaceLayoutState,
  type PluginWorkspacePanelProps,
  useComposers,
  usePaseo,
  useRpc,
  useSubscription,
  useTabState,
  useTranslation,
  useWorkspace,
  useWorkspaceLayout,
} from "@getpaseo/plugin/client";
import { copyText, FlatList, Icon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type FlatList as NativeFlatList,
  Pressable,
  Text,
  type TextInput as NativeTextInput,
  View,
} from "react-native";
import { z } from "zod";
import {
  checkTrashRpc,
  createEntryRpc,
  deleteEntriesRpc,
  duplicateEntryRpc,
  type Entry,
  gitStatusRpc,
  importEntryRpc,
  lastActionRpc,
  listAppsRpc,
  openInAppRpc,
  listDirectoryRpc,
  readClipboardRpc,
  renameEntryRpc,
  searchContentsRpc,
  searchRpc,
  sortOrderSchema,
  transferEntryRpc,
  undoRpc,
  watchFolders,
  writeClipboardRpc,
} from "../shared/files";
import { type DropFormat, dropName, type DropTarget } from "../shared/drops";
import { ConfirmDialog, type Confirmation } from "./confirm-dialog";
import { EntryMenu, type MenuItem } from "./entry-menu";
import { type Delivery, findHelper, type Helper } from "./helpers";
import { commandFor, keysOf } from "./keyboard";
import { messages } from "./messages";
import {
  contentRows,
  type EntryRow,
  flattenTree,
  foldersOf,
  gitStateOf,
  isWithin,
  type Listing,
  parentOf,
  type PendingEdit,
  resultRows,
  type Row,
  sharedFolders,
  visibleDirectories,
  withoutNested,
} from "./tree";
import { type OnProgress, TooLarge, useTransfers } from "./transfers";
import { type Transfer, TransferList } from "./transfer-list";
import { rowHeight, TreeRow } from "./tree-row";
import {
  addressOf,
  attachDrag,
  attachPaste,
  textInserter,
  canDownload,
  canPickFiles,
  type DragHandlers,
  type DroppedItem,
  type KeyPress,
  isDesktopApp,
  type Editor,
  hasAppDialog,
  loadDesktopActions,
  pickApp,
  onKeys,
  onRightClick,
  pickFiles,
  pickFolder,
  pickFolderPath,
  releaseAddress,
  saveFile,
} from "./web";

// The defaults are for state that an earlier version saved.
const stateSchema = z.object({
  expanded: z.array(z.string()),
  hideHidden: z.boolean(),
  hideIgnored: z.boolean().default(false),
  compact: z.boolean().default(true),
  sort: sortOrderSchema.default("name"),
});
const defaultState = stateSchema.parse({ expanded: [], hideHidden: false });

/** Neither text nor one of the images that Paseo can show without a plugin. */
const NOT_IN_PASEO =
  /\.(?:do[ct][xm]?|od[tsp]|pages|numbers|key|hw[pt]x?|pdf|xl[st][xmb]?|pp[ts][xm]?|pot[xm]?|epub|msg|psd|ai|avif|bmp|hei[cf]|ico|tiff?|zip|7z|rar|egg|alz|jar|[gbx]z2?|t[gbx]z|tar|dmg|exe|dll|so|dylib|wasm|sqlite|db|[ot]tf|woff2?|mp[34]|m4[av]|wav|flac|ogg|aac|mov|mkv|avi|webm)$/i;

const GIT_REFRESH_MS = 15_000;
const SEARCH_DELAY_MS = 250;
const SORT_ICONS = { name: "ArrowDownAZ", modified: "Clock", type: "Shapes" };
/** One letter is in nearly every file. */
const MIN_CONTENT_QUERY = 2;
/** As in VS Code. */
const EXPAND_DELAY_MS = 500;
const JUMP_PAUSE_MS = 800;
/** A click is over by then, and causes no download. */
const PREPARE_DELAY_MS = 150;
/** For what is loaded before it is certain that it is needed. */
const PREPARE_BYTES = 20_000_000;
const CLIPBOARD_BYTES = 100_000_000;
/** The system can ask for a dropped file a little after the drag ended. */
const DROP_GRACE_MS = 30_000;

export function FilesPanel({ theme, layout, host, workspaceId, tab }: PluginWorkspacePanelProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const queryClient = useQueryClient();
  const listDirectory = useRpc(listDirectoryRpc);
  const createEntry = useRpc(createEntryRpc);
  const renameEntry = useRpc(renameEntryRpc);
  const duplicateEntry = useRpc(duplicateEntryRpc);
  const checkTrash = useRpc(checkTrashRpc);
  const deleteEntries = useRpc(deleteEntriesRpc);
  const listApps = useRpc(listAppsRpc);
  const openInApp = useRpc(openInAppRpc);
  const lastAction = useRpc(lastActionRpc);
  const undoAction = useRpc(undoRpc);
  const importEntry = useRpc(importEntryRpc);
  const readClipboard = useRpc(readClipboardRpc);
  const writeClipboard = useRpc(writeClipboardRpc);
  const { download, downloadInto, relay, upload } = useTransfers(workspaceId);
  const transferEntry = useRpc(transferEntryRpc);
  const searchFiles = useRpc(searchRpc);
  const searchContents = useRpc(searchContentsRpc);
  const gitStatus = useRpc(gitStatusRpc);
  const paseo = usePaseo();

  const root = useWorkspace(workspaceId, (workspace) => workspace.directory);
  const projectId = useWorkspace(workspaceId, (workspace) => workspace.projectId);
  const workspaceLayout = useWorkspaceLayout(workspaceId);
  const agentId = useWorkspaceLayout(workspaceId, visibleAgentId);
  const [composer] = useComposers(agentId ? { agentId } : { focused: true });
  const { data: desktop } = useQuery({
    queryKey: ["desktop", host.id, projectId],
    queryFn: () => loadDesktopActions({ hostId: host.id, projectId }),
    staleTime: 60_000,
    retry: false,
  });
  /** Whether this is the desktop app on the computer that has the files. */
  const isLocal = Boolean(desktop);
  const { data: helper, refetch: refreshHelper } = useQuery({
    queryKey: ["helper"],
    queryFn: findHelper,
    structuralSharing: false,
    retry: false,
  });

  const [state, setState] = useTabState(tab, stateSchema, defaultState);
  const [selectedPaths, setSelection] = useState<string[]>([]);
  const setSelected = (path: string | null) => setSelection(path === null ? [] : [path]);
  const [edit, setEdit] = useState<PendingEdit | null>(null);
  const [menu, setMenu] = useState<{
    on: Entry | "project" | "view";
    point: { x: number; y: number };
  } | null>(null);
  /** What the open menu can be opened with. Asked for at once, so that it is there for "Open with". */
  const openable =
    menu?.on === "project" ? "" : typeof menu?.on === "object" ? menu.on.path : null;
  const { data: apps, isLoading: isLoadingApps } = useQuery({
    queryKey: ["apps", workspaceId, openable],
    queryFn: async () => (await listApps({ workspaceId, path: openable ?? "" })).apps,
    enabled: isLocal && openable !== null,
    staleTime: 60_000,
    retry: false,
  });
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [clipboard, setClipboard] = useState<{ mode: "move" | "copy"; paths: string[] } | null>(
    null,
  );
  const [query, setQuery] = useState("");
  const [typed, setTyped] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const [isInContents, setInContents] = useState(false);
  /** The folder to search; empty for the whole project. */
  const [scope, setScope] = useState("");
  const isLongEnough = query.length >= (isInContents ? MIN_CONTENT_QUERY : 1);
  const isSearching = typed.trim() !== "" && isLongEnough;
  const expanded = useMemo(() => new Set(state.expanded), [state.expanded]);
  const directories = useMemo(() => visibleDirectories(expanded), [expanded]);

  const queries = useQueries({
    queries: directories.map((path) => ({
      queryKey: ["directory", workspaceId, path, state.sort, state.compact],
      queryFn: () =>
        listDirectory({ workspaceId, path, sort: state.sort, compact: state.compact }),
      retry: false,
      staleTime: 10_000,
    })),
  });
  const listings = new Map<string, Listing>(
    directories.map((path, index) => [
      path,
      { entries: queries[index]?.data?.entries, error: queries[index]?.error?.message },
    ]),
  );
  const searched = {
    workspaceId,
    query,
    folder: scope,
    hidden: !state.hideHidden,
    ignored: !state.hideIgnored,
  };
  const foundNames = useQuery({
    queryKey: ["search", workspaceId, "names", searched],
    queryFn: () => searchFiles(searched),
    enabled: isSearching && !isInContents,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const foundContents = useQuery({
    queryKey: ["search", workspaceId, "contents", searched],
    queryFn: () => searchContents(searched),
    enabled: isSearching && isInContents,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const foundEntries = isInContents
    ? foundContents.data?.files.map(({ entry }) => entry)
    : foundNames.data?.entries;

  // The same array until the folders change, or each render would subscribe again.
  const folderList = JSON.stringify([...new Set([...directories, ...sharedFolders(listings)])]);
  const shownFolders = useMemo(() => JSON.parse(folderList) as string[], [folderList]);
  const gitFolders = isSearching
    ? [...new Set(foundEntries?.map((entry) => parentOf(entry.path)))]
    : shownFolders;
  const { data: git } = useQuery({
    queryKey: ["git", workspaceId, ...gitFolders],
    queryFn: () => gitStatus({ workspaceId, paths: gitFolders }),
    placeholderData: keepPreviousData,
    // Commits and changes deep inside collapsed folders are not reported by the watcher.
    refetchInterval: GIT_REFRESH_MS,
    retry: false,
  });
  const refreshGit = () => queryClient.invalidateQueries({ queryKey: ["git", workspaceId] });
  useSubscription(watchFolders, { workspaceId, paths: shownFolders }, ({ path }) => {
    // Folders that share a row come with the listing above them.
    for (const folder of directories.includes(path) ? [path] : ["", ...foldersOf(path)]) {
      void queryClient.invalidateQueries({ queryKey: ["directory", workspaceId, folder] });
    }
    void refreshGit();
  });

  const searchError = isInContents ? foundContents.error : foundNames.error;
  const rows: Row[] = !isSearching
    ? flattenTree({
        listings,
        expanded,
        edit,
        isShown: ({ name, path }) =>
          !(state.hideHidden && name.startsWith(".")) &&
          !(state.hideIgnored && gitStateOf(git?.states ?? {}, path) === "ignored"),
      })
    : searchError
      ? [{ type: "error", key: "note:search", depth: 0, message: searchError.message }]
      : isInContents
        ? contentRows(foundContents.data)
        : resultRows(foundNames.data);
  const entryRows = rows.filter((row): row is EntryRow => row.type === "entry");
  /** Every entry that can be seen, with the outer ones of folders that share a row. */
  const known = new Map(
    entryRows.flatMap((row) => (row.chain ?? [row.entry]).map((entry) => [entry.path, entry])),
  );
  const holds = (row: Row, path: string | null) =>
    row.type === "entry" &&
    (row.entry.path === path || Boolean(row.chain?.some((entry) => entry.path === path)));
  // Leaves out what a collapsed folder or a search hides, so nothing unseen is moved or deleted.
  const selection = selectedPaths.filter((path) => known.has(path));
  // The last path is the one the keyboard moves from.
  const cursor = selection.at(-1) ?? null;

  const list = useRef<NativeFlatList<Row>>(null);
  const container = useRef<View>(null);
  const searchField = useRef<NativeTextInput>(null);
  const viewport = useRef({ top: 0, height: 0 });
  const height = rowHeight(layout.compact);
  const focusTree = () => container.current?.focus();
  /** Scrolls only when the row is out of view. */
  const scrollTo = (index: number, centred = false) => {
    const { top, height: visible } = viewport.current;
    const start = index * height;
    if (start >= top && start + height <= top + visible) return;
    const offset = centred
      ? start - (visible - height) / 2
      : start < top
        ? start
        : start + height - visible;
    list.current?.scrollToOffset({ offset: Math.max(0, offset), animated: false });
  };

  // A revealed entry can only be scrolled to once its folders are loaded.
  const revealing = useRef<string | null>(null);
  useEffect(() => {
    const index = rows.findIndex((row) => holds(row, revealing.current));
    if (index === -1) return;
    revealing.current = null;
    scrollTo(index, true);
  });
  const reveal = (path: string) => {
    const missing = foldersOf(parentOf(path)).filter((folder) => folder && !expanded.has(folder));
    if (missing.length > 0) setExpanded([...expanded, ...missing]);
    revealing.current = path;
    setSelected(path);
  };

  // Follow the file the user is looking at.
  const activeFile = useWorkspaceLayout(workspaceId, visibleFile);
  useEffect(() => {
    if (!activeFile || !root) return;
    const path = activeFile.startsWith("/")
      ? activeFile.startsWith(`${root}/`)
        ? activeFile.slice(root.length + 1)
        : // A file behind an external link is open under its real path.
          [...listings.values()]
            .flatMap((listing) => listing.entries ?? [])
            .find((entry) => entry.externalPath === activeFile)?.path
      : activeFile;
    if (path && path !== cursor) reveal(path);
    // Only a change of file moves the tree, not what happens in the tree itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile, root]);

  // The closing menu hands focus back to the row. An item runs after that, or a name input it
  // opens would lose focus at once.
  const chosen = useRef<MenuItem | null>(null);
  useEffect(() => {
    if (menu) return;
    const item = chosen.current;
    chosen.current = null;
    item?.run();
  }, [menu]);

  const setExpanded = (paths: Iterable<string>) =>
    setState({ ...state, expanded: [...new Set(paths)] });

  /** Runs a file operation and shows what went wrong, in the daemon's words. */
  const attempt = async (work: () => Promise<unknown> | undefined) => {
    try {
      await work();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };
  /** Reloads one folder, what is below it, and the folders above it. */
  const reload = async (directory: string) => {
    void refreshGit();
    void queryClient.invalidateQueries({ queryKey: ["search", workspaceId] });
    void queryClient.invalidateQueries({ queryKey: ["history", workspaceId] });
    await queryClient.invalidateQueries({
      predicate: ({ queryKey: [kind, id, path] }) =>
        kind === "directory" &&
        id === workspaceId &&
        // Folders that share a row come with a listing above them.
        (directory === "" ||
          path === "" ||
          isWithin(String(path), directory) ||
          isWithin(directory, String(path))),
    });
  };

  const openFile = (
    entry: Entry,
    { placement = "focused", line }: { placement?: "focused" | "beside"; line?: number } = {},
  ) =>
    workspaceLayout.open(
      {
        panelId: "paseo/file",
        params: {
          // Paseo refuses workspace paths that cross an external link, but opens the real path.
          path: entry.externalPath ?? entry.path,
          ...(line ? { lineStart: line } : {}),
        },
      },
      { placement: { type: placement } },
    );

  /** Opens a file in the viewer that the user chose for its type in Paseo, or lets Paseo ask. */
  const openInAssigned = (entry: Entry) => {
    const { panes, tabs } = workspaceLayout.get();
    const path = entry.externalPath ?? entry.path;
    const open = tabs.find((tab) => tab.panelId === "paseo/file" && tab.params.path === path);
    // A tab keeps the viewer that was chosen in it, so another one takes its place.
    if (!open || open.modified) return openFile(entry);
    const pane = panes.find(({ id }) => id === open.paneId);
    const placement: PluginTabPlacement =
      pane?.kind === "explorer"
        ? { type: "explorer" }
        : pane
          ? { type: "pane", paneId: pane.id }
          : { type: "focused" };
    const target = { panelId: "paseo/file", params: { path } };
    const next = workspaceLayout.open(target, { placement, intent: "new" });
    if (next.tabId !== open.id) workspaceLayout.close(open.id);
  };

  const activate = (entry: Entry) => {
    if (entry.kind === "broken") return toast.error(t("states.brokenLink"));
    if (entry.kind === "file") {
      const row = entryRows.find((candidate) => candidate.entry.path === entry.path);
      return void openFile(entry, { line: row?.line });
    }
    if (isSearching) {
      stopSearch();
      setExpanded([...expanded, ...foldersOf(entry.path)]);
      revealing.current = entry.path;
      return;
    }
    setExpanded(
      expanded.has(entry.path)
        ? state.expanded.filter((path) => path !== entry.path)
        : // Of folders that share a row, all are open.
          [...expanded, ...foldersOf(entry.path)],
    );
  };

  const stopSearch = () => {
    setTyped("");
    setQuery("");
    setScope("");
  };
  const searchIn = (folder: string) => {
    setScope(folder);
    setInContents(true);
    searchField.current?.focus();
  };

  /** The paths between two rows, ending with `to`. */
  const range = (from: string | null, to: string) => {
    const paths = entryRows.map((row) => row.entry.path);
    const [start, end] = [from ?? to, to].map((path) =>
      entryRows.findIndex((row) => holds(row, path)),
    );
    if (start === -1) return [to];
    return start <= end ? paths.slice(start, end + 1) : paths.slice(end, start + 1).reverse();
  };

  const press = (entry: Entry, { command, shift }: { command: boolean; shift: boolean }) => {
    focusTree();
    if (shift) return setSelection(range(selection[0] ?? null, entry.path));
    if (command) {
      const others = selection.filter((path) => path !== entry.path);
      return setSelection(others.length < selection.length ? others : [...others, entry.path]);
    }
    setSelected(entry.path);
    activate(entry);
  };

  /** Moves or copies entries into a folder, and shows the last of them there. */
  const transfer = (paths: string[], to: string, mode: "move" | "copy") =>
    attempt(async () => {
      let last: string | null = null;
      try {
        const group = newGroup();
        for (const path of withoutNested(paths)) {
          const { entry } = await transferEntry({ workspaceId, path, to, mode, group });
          last = entry.path;
        }
      } finally {
        // Some may have moved before one failed.
        if (to) setExpanded([...expanded, ...foldersOf(to)]);
        await reload("");
      }
      if (last) setSelected(last);
    });

  const [transfers, setTransfers] = useState<Transfer[]>([]);
  /** Runs a transfer with a line in the panel that shows its progress and can stop it. */
  const track = async <T,>(
    label: string,
    work: (options: { signal: AbortSignal; onProgress: OnProgress }) => Promise<T>,
  ): Promise<T | undefined> => {
    const controller = new AbortController();
    const id = Symbol(label);
    const show = (done: number, total: number | null) =>
      setTransfers((current) => [
        ...current.filter((other) => other.id !== id),
        { id, label, done, total, stop: () => controller.abort() },
      ]);
    show(0, null);
    try {
      return await work({ signal: controller.signal, onProgress: show });
    } catch (error) {
      if (!controller.signal.aborted) throw error;
      return undefined;
    } finally {
      setTransfers((current) => current.filter((other) => other.id !== id));
    }
  };

  const save = (paths: string[]) =>
    attempt(async () => {
      const name = exportName(paths);
      const content = await track(t("transfers.downloading", { name }), (options) =>
        download(paths, options),
      );
      if (content) saveFile(content, name);
    });

  /** Hands entries to the Files+ on this computer, which puts them where they should go. */
  const deliver = (by: Helper, paths: string[], to: DropTarget, limit?: number): Delivery =>
    by.deliver({
      to,
      own: isLocal ? { workspaceId, paths } : null,
      send: async (id: string, format: DropFormat) => {
        const label = t("transfers.downloading", { name: describe(paths.map(nameOf)) });
        const isSent = await track(label, (options) =>
          relay({ helper: by, id, paths, format }, { ...options, limit }),
        );
        return isSent ?? false;
      },
    });

  const reportFailure = (name: string, { message }: Error) =>
    toast.error(`${t("transfers.failed", { name })} ${message}`);

  const saveTo = (paths: string[]) =>
    attempt(async () => {
      const name = describe(paths.map(nameOf));
      if (helper && pickFolderPath) {
        const path = await pickFolderPath();
        if (!path || !(await deliver(helper, paths, { type: "folder", path }).result)) return;
      } else {
        const folder = await pickFolder?.();
        if (!folder) return;
        const saved = await track(t("transfers.downloading", { name }), (options) =>
          downloadInto(folder, paths, options),
        );
        if (!saved) return;
        if (saved.skipped.length > 0) {
          return toast.show(t("transfers.skipped", { names: saved.skipped.join(", ") }));
        }
      }
      toast.show(t("transfers.saved", { name }), { variant: "success" });
    });

  /** The name for a copy outside. The system and browsers take only one file at a time. */
  const exportName = (paths: string[]) => {
    const [path] = paths;
    const entry = known.get(path);
    if (paths.length === 1 && entry?.kind === "file") return entry.name;
    const folder = paths.length === 1 ? path : parentOf(path) || (root ?? "");
    return `${folder.split("/").at(-1) || "files"}.zip`;
  };

  /** Shows what arrived in a folder. */
  const showArrived = async (folder: string, last: Entry | undefined) => {
    if (folder) setExpanded([...expanded, ...foldersOf(folder)]);
    await reload("");
    if (last) setSelected(last.path);
  };

  /** Moves or copies files on this computer into a folder. */
  const importFiles = (sources: string[], folder: string, mode: "move" | "copy") =>
    attempt(async () => {
      let last: Entry | undefined;
      try {
        const group = newGroup();
        for (const source of sources) {
          last = (await importEntry({ workspaceId, source, to: folder, mode, group })).entry;
        }
      } finally {
        // Some may have arrived before one failed.
        await showArrived(folder, last);
      }
    });

  /** Takes in what was dropped or pasted. Only files on the computer of the host can be moved. */
  const bringIn = (items: DroppedItem[], folder: string, mode: "move" | "copy") => {
    const sources = items.flatMap(({ source }) => source ?? []);
    if (isLocal && sources.length === items.length) {
      return void importFiles(sources, folder, mode);
    }
    void attempt(async () => {
      const arrived = await track(
        t("transfers.uploading", { name: describe(items.map(({ name }) => name)) }),
        (options) => upload(items, folder, options),
      );
      if (arrived) await showArrived(folder, arrived.at(-1));
    });
  };

  const describe = (names: string[]) =>
    names.length === 1
      ? `"${names[0]}"`
      : t("confirmMove.several", { total: names.length });

  /** Remembers entries for pasting, here and, as far as the system allows, in other apps. */
  const take = (mode: "move" | "copy", paths: string[]) => {
    setClipboard({ mode, paths });
    fetching.current?.delivery.cancel();
    fetching.current = null;
    const text = paths.map((path) => `${root}/${path}`).join("\n");
    void copyText(text)
      .then(async () => {
        const outer = withoutNested(paths);
        if (isLocal) await writeClipboard({ workspaceId, paths: outer });
        else if (mode === "copy" && helper?.hasClipboard) {
          await fetchForClipboard(helper, outer, text);
        }
      })
      // Pasting in the tree works without it.
      .catch(() => {});
  };

  /** What was copied from another computer, for pasting in apps on this one. */
  const fetching = useRef<{ delivery: Delivery; copies: string[] } | null>(null);
  const fetchForClipboard = async (by: Helper, paths: string[], text: string) => {
    const delivery = deliver(by, paths, { type: "clipboard", text }, CLIPBOARD_BYTES);
    const current = { delivery, copies: [] as string[] };
    fetching.current = current;
    const name = describe(paths.map(nameOf));
    try {
      current.copies = (await delivery.result)?.paths ?? [];
      if (current.copies.length > 0) toast.show(t("transfers.onClipboard", { name }));
    } catch (error) {
      if (error instanceof TooLarge) toast.show(t("transfers.tooLargeForClipboard"));
      else reportFailure(name, error as Error);
    }
  };

  /** Whether these files got on the system clipboard from this tree. */
  const isTaken = (sources: (string | null)[]) => {
    const taken = clipboard?.paths.map((path) => `${root}/${path}`) ?? [];
    const own = new Set(
      [...taken, ...(fetching.current?.copies ?? [])].map((path) => path.normalize("NFC")),
    );
    return sources.every((source) => source && own.has(source.normalize("NFC")));
  };

  /** Empties the system clipboard, unless something else was copied since. */
  const releaseClipboard = async () => {
    const { sources } = await readClipboard({});
    if (sources.length > 0 && isTaken(sources)) await writeClipboard({ workspaceId, paths: [] });
  };

  const paste = (folder: string, mode = clipboard?.mode) => {
    if (!clipboard || !mode) return;
    if (mode === "move") {
      setClipboard(null);
      // The files are about to leave the place that the system clipboard points to.
      if (isLocal) void releaseClipboard().catch(() => {});
    }
    void transfer(clipboard.paths, folder, mode);
  };

  const pasteFolder = () => {
    const entry = known.get(cursor ?? "");
    return !entry ? "" : entry.kind === "directory" ? entry.path : parentOf(entry.path);
  };
  const pasteItems = (items: DroppedItem[]) => {
    if (items.length === 0 || isTaken(items.map(({ source }) => source))) paste(pasteFolder());
    else bringIn(items, pasteFolder(), "copy");
  };
  const pasteMoving = () =>
    attempt(async () => {
      const folder = pasteFolder();
      const { sources } = isLocal ? await readClipboard({}) : { sources: [] };
      if (sources.length === 0 || isTaken(sources)) paste(folder, "move");
      else await importFiles(sources, folder, "move");
    });

  /** What dropping items on a chat or terminal, or "Insert path", writes there. */
  const pathText = (paths: string[]) =>
    paths.map((path) => `${shellPath(root ? `${root}/${path}` : path)} `).join("");

  /** The drag that Files+ on this computer waits for. */
  const offered = useRef<Delivery | null>(null);
  const offer = (by: Helper, paths: string[]): { name: string; url: string } => {
    const wanted = exportName(paths);
    const isOneFile = paths.length === 1 && known.get(paths[0])?.kind === "file";
    const name = dropName(wanted);
    const format = isOneFile && name === wanted ? "file" : "items";
    const delivery = deliver(by, paths, { type: "drag", fileName: name, format, isOneFile });
    offered.current = delivery;
    const described = describe(paths.map(nameOf));
    delivery.result.then(
      (done) => {
        if (done?.format === "zip") toast.show(t("transfers.savedAsZip", { name: described }));
      },
      (error: Error) => reportFailure(described, error),
    );
    return { name, url: delivery.url };
  };

  /**
   * Without Files+ on this computer, a drag can only save what is loaded already when it starts. So
   * this begins when the pointer goes down, and works for what is quick to load.
   */
  const prepared = useRef<{ paths: string[]; url: string | null; stop: AbortController } | null>(
    null,
  );
  const prepare = (selected: string[]) => {
    discard();
    const paths = withoutNested(selected);
    const current = { paths, url: null as string | null, stop: new AbortController() };
    prepared.current = current;
    const { signal } = current.stop;
    setTimeout(() => {
      if (signal.aborted) return;
      download(paths, { signal, limit: PREPARE_BYTES }).then(
        (content) => {
          if (prepared.current === current) current.url = addressOf(content);
        },
        // The drag then ends with a normal download, which reports the error.
        () => {},
      );
    }, PREPARE_DELAY_MS);
  };
  const discard = () => {
    const { url, stop } = prepared.current ?? {};
    prepared.current = null;
    stop?.abort();
    // The system may still be saving it.
    if (url) releaseAddress(url, 5 * 60_000);
  };

  const draggedWith = ({ path }: Entry) => (selection.includes(path) ? selection : [path]);
  /** What a drag of these entries out of the window saves. */
  const dragFile = (paths: string[]) => {
    if (helper) return offer(helper, paths);
    const { paths: loaded, url } = prepared.current ?? {};
    if (!url || loaded?.join("\n") !== paths.join("\n")) return null;
    return { name: dropName(exportName(paths)), url };
  };

  const dragged = useRef<string[]>([]);
  const isHandedOver = useRef(false);
  const [dropFolder, setDropFolder] = useState<string | null>(null);
  /** The closed folder under a drag, which opens if the drag stays there. */
  const hovered = useRef<{ path: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const openFolder = useRef((_path?: string) => {});
  const openHovered = () => openFolder.current(hovered.current?.path);
  const hover = (path: string | null) => {
    if (hovered.current?.path === path) return;
    clearTimeout(hovered.current?.timer);
    hovered.current =
      path === null ? null : { path, timer: setTimeout(openHovered, EXPAND_DELAY_MS) };
  };
  useEffect(() => {
    openFolder.current = (path) => {
      if (path && !expanded.has(path)) setExpanded([...expanded, ...foldersOf(path)]);
    };
  });
  useEffect(() => () => hover(null), []);
  /** Dropping on a file means its folder. Without an entry, the place is the project folder. */
  const dragHandlers = (entry?: Entry): DragHandlers => {
    const folder = !entry ? "" : entry.kind === "directory" ? entry.path : parentOf(entry.path);
    const end = (outside?: boolean) => {
      if (outside && dragged.current.length > 0 && !isHandedOver.current) {
        const paths = withoutNested(dragged.current);
        const name = describe([exportName(paths)]);
        toast.show(t(isDesktopApp ? "transfers.needsHelper" : "transfers.toDownloads", { name }));
        void save(paths);
      }
      const { current } = offered;
      offered.current = null;
      setTimeout(() => current?.isWanted() || current?.cancel(), DROP_GRACE_MS);
      dragged.current = [];
      setDropFolder(null);
      hover(null);
      discard();
    };
    return {
      ...(entry
        ? {
            press() {
              // The address changes when the daemon restarts.
              void refreshHelper();
              if (!helper) prepare(draggedWith(entry));
            },
            release: discard,
            start() {
              dragged.current = draggedWith(entry);
              const file = dragFile(withoutNested(dragged.current));
              isHandedOver.current = file !== null;
              return { text: pathText(dragged.current), file };
            },
          }
        : {}),
      over({ external, copy: copyInstead }) {
        hover(entry?.kind === "directory" && !isSearching ? entry.path : null);
        if (external) {
          setDropFolder(folder);
          return isLocal && !copyInstead ? "move" : "copy";
        }
        const possible =
          dragged.current.length > 0 &&
          dragged.current.every((path) => !isWithin(folder, path)) &&
          dragged.current.some((path) => parentOf(path) !== folder);
        setDropFolder(possible ? folder : null);
        return !possible ? null : copyInstead ? "copy" : "move";
      },
      leave() {
        setDropFolder(null);
        hover(null);
      },
      drop(copyInstead, external) {
        const paths = dragged.current;
        offered.current?.cancel();
        end();
        const askMove = (names: string[], run: () => void) =>
          setConfirmation({
            title: t("confirmMove.title"),
            message: t("confirmMove.message", {
              name: describe(names),
              folder: folder || t("confirmMove.projectFolder"),
            }),
            action: t("confirmMove.confirm"),
            run,
          });
        if (external) {
          if (external.length === 0) return;
          const canMove = isLocal && external.every(({ source }) => source);
          if (copyInstead || !canMove) return bringIn(external, folder, "copy");
          return askMove(
            external.map(({ name }) => name),
            () => bringIn(external, folder, "move"),
          );
        }
        if (paths.length === 0) return;
        if (copyInstead) return void transfer(paths, folder, "copy");
        askMove(
          paths.map(nameOf),
          () => void transfer(paths, folder, "move"),
        );
      },
      end,
    };
  };
  const rootDrag = useRef(dragHandlers);
  useEffect(() => {
    rootDrag.current = dragHandlers;
  });
  useEffect(() => attachDrag(container.current, () => rootDrag.current()), []);
  const latestPaste = useRef(pasteItems);
  useEffect(() => {
    latestPaste.current = pasteItems;
  });
  useEffect(() => attachPaste(container.current, (items) => latestPaste.current(items)), []);

  const startCreate = (parent: string, kind: "file" | "directory") => {
    stopSearch();
    if (parent) setExpanded([...expanded, ...foldersOf(parent)]);
    setEdit({ type: "create", parent, kind });
  };

  const startRename = (entry: Entry) => {
    // The name is edited in its place in the tree.
    if (isSearching) {
      stopSearch();
      reveal(entry.path);
    } else {
      // A folder in a shared row gets a row of its own, which only shows with the outer ones open.
      setExpanded([...expanded, ...foldersOf(parentOf(entry.path)).filter(Boolean)]);
    }
    setEdit({ type: "rename", entry });
  };

  const finishEdit = (ending: PendingEdit, name: string | null) => {
    setEdit(null);
    focusTree();
    if (!name) return;
    if (ending.type === "create") {
      const { parent, kind } = ending;
      return void attempt(async () => {
        const { entry } = await createEntry({ workspaceId, path: parent, name, kind });
        await reload(parent);
        setSelected(entry.path);
        if (kind === "file") openFile(entry);
      });
    }
    const { entry: before } = ending;
    if (name === before.name) return;
    void attempt(async () => {
      const { entry } = await renameEntry({ workspaceId, path: before.path, name });
      setExpanded(
        state.expanded.map((path) =>
          isWithin(path, before.path) ? entry.path + path.slice(before.path.length) : path,
        ),
      );
      await reload(parentOf(before.path));
      setSelected(entry.path);
      if (entry.kind === "file") openFile(entry);
    });
  };

  const askDelete = (targets: Entry[]) =>
    attempt(async () => {
      const paths = withoutNested(targets.map((entry) => entry.path));
      const [entry] = targets;
      if (!entry) return;
      const { available } = await checkTrash({ workspaceId, paths });
      const lost = paths.filter((_, index) => !available[index]);
      const run = () =>
        void attempt(async () => {
          try {
            const items = paths.map((path) => ({ path, trash: !lost.includes(path) }));
            await deleteEntries({ workspaceId, items });
          } finally {
            setExpanded(state.expanded.filter((path) => !paths.some((p) => isWithin(path, p))));
            setSelected(null);
            await reload("");
          }
        });
      const outside = targets.filter((target) => target.externalPath && !target.isLink);
      const kind = entry.isLink ? "link" : entry.kind === "directory" ? "folder" : "file";
      const trashed = paths.filter((_, index) => available[index]);
      const isLost = trashed.length === 0;
      const single = targets.length === 1;
      // The warning names those that are deleted for good beside others.
      const named = single ? entry.path : trashed.length === 1 ? trashed[0] : null;
      const isLink = named !== null && known.get(named)?.isLink;
      const message = isLink
        ? isLost
          ? "linkMessage"
          : "trashLinkMessage"
        : isLost
          ? "message"
          : "trashMessage";
      const warnings = [
        isLost
          ? t("confirmDelete.noTrash")
          : lost.length > 0
            ? t("confirmDelete.noTrashFor", { names: lost.map(nameOf).join(", ") })
            : "",
        outside.length > 0
          ? t("confirmDelete.externalMessage", {
              path: outside.map((target) => target.externalPath).join(", "),
            })
          : "",
      ];
      setConfirmation({
        title: single
          ? t(`confirmDelete.${kind}Title`)
          : t("confirmDelete.severalTitle", { total: paths.length }),
        message: named
          ? t(`confirmDelete.${message}`, { name: nameOf(named) })
          : t(isLost ? "confirmDelete.severalMessage" : "confirmDelete.severalTrashMessage", {
              total: isLost ? paths.length : trashed.length,
            }),
        warning: warnings.filter(Boolean).join("\n") || undefined,
        action: t(lost.length > 0 ? "confirmDelete.confirm" : "confirmDelete.trashConfirm"),
        destructive: true,
        run,
      });
    });

  // Another device can add to it, so it is asked for again whenever a menu opens.
  const { data: history, refetch: refreshHistory } = useQuery({
    queryKey: ["history", workspaceId],
    queryFn: () => lastAction({ workspaceId }),
    retry: false,
  });
  const undo = () =>
    attempt(async () => {
      const { action } = await lastAction({ workspaceId });
      if (!action) return toast.show(t("undo.nothing"));
      await undoThis(action.id);
    });
  const undoThis = async (id: string) => {
    try {
      const { problem, name, path } = await undoAction({ workspaceId, id });
      if (problem) return toast.error(t(`undo.${problem}`, { name }));
      if (path !== null) reveal(path);
      toast.show(`${t("undo.done")}: ${name}`, { variant: "success" });
    } finally {
      await reload("");
    }
  };

  /** Adds copies of files that the user picks. */
  const uploadTo = (folder: string) =>
    attempt(async () => {
      const items = await pickFiles();
      if (items.length > 0) bringIn(items, folder, "copy");
    });

  const openTerminal = (folder: string) =>
    attempt(async () => {
      const terminal = await paseo.workspaces.ref(workspaceId).terminals.create({
        cwd: folder ? `${root}/${folder}` : (root ?? undefined),
        name: folder.split("/").at(-1) || undefined,
      });
      workspaceLayout.open({ panelId: "paseo/terminal", params: { terminalId: terminal.id } });
    });

  const copy = (text: string, notice: string) =>
    attempt(async () => {
      await copyText(text);
      toast.show(notice, { variant: "success" });
    });

  const copyPaths = (paths: string[]) =>
    copy(paths.map((path) => `${root}/${path}`).join("\n"), t("copied.path"));

  const item = (
    when: unknown,
    group: string,
    icon: string,
    label: string,
    run: () => void,
    destructive?: boolean,
  ): MenuItem[] => (when ? [{ key: label, group, icon, label, run, destructive }] : []);

  const undoItem = (): MenuItem[] => {
    const action = history?.action;
    return item(
      action,
      "undo",
      "Undo2",
      t(`undo.${action?.kind ?? "move"}`),
      () => void attempt(async () => action && undoThis(action.id)),
    );
  };

  /** Plugins cannot read Paseo's list of viewers. These two are what they can ask for. */
  const viewerItems = (entry: Entry): MenuItem[] => [
    ...item(true, "viewers", "Eye", t("openWith.assigned"), () =>
      void attempt(async () => openInAssigned(entry)),
    ),
    // For a line of a file, Paseo takes its own viewer.
    ...item(!NOT_IN_PASEO.test(entry.path), "viewers", "FileText", t("openWith.paseo"), () =>
      void attempt(async () => openFile(entry, { line: 1 })),
    ),
  ];

  /** Paseo's viewers and its terminal, and the apps of this computer. */
  const openWithItems = (path: string, kind: Entry["kind"], entry?: Entry): MenuItem[] => {
    if (!root || kind === "broken") return [];
    const run = (work: () => Promise<unknown> | undefined) => () => void attempt(work);
    const terminal = (label: string): MenuItem => ({
      key: "terminal",
      group: "terminal",
      icon: "SquareTerminal",
      label,
      run: () => void openTerminal(kind === "directory" ? path : parentOf(path)),
    });
    const viewers = entry && kind === "file" ? viewerItems(entry) : [];
    const openWith = (submenu: MenuItem[]): MenuItem => ({
      key: "open with",
      group: "open",
      icon: "AppWindow",
      label: t("actions.openWith"),
      run: () => {},
      submenu,
    });
    if (!desktop) {
      return viewers.length > 0
        ? [openWith([...viewers, terminal(t("openWith.terminal"))])]
        : [{ ...terminal(t("actions.openInTerminal")), group: "open" }];
    }

    const absolutePath = path ? `${root}/${path}` : root;
    const openIn = (app: string | null, pick = false) =>
      openInApp({ workspaceId, path, app, pick });
    const { editors } = desktop;
    const openEditor = (editor: Editor) =>
      kind === "directory" ? editor.open(absolutePath) : editor.open(root, absolutePath);
    const known = new Set(apps?.map(({ name }) => name));
    const choices: MenuItem[] = [
      ...(apps ?? []).map((app) => {
        const editor = editors.find(({ label }) => label === app.name);
        return {
          key: app.path,
          group: app.isDefault ? "default" : "apps",
          icon: "AppWindow",
          image: app.icon,
          label: app.name,
          note: app.isDefault ? t("openWith.default") : undefined,
          run: run(() => (editor ? openEditor(editor) : openIn(app.path))),
        };
      }),
      ...editors
        .filter(({ label }) => !known.has(label))
        .map((editor) => ({
          key: `editor ${editor.label}`,
          group: "apps",
          icon: "AppWindow",
          image: editor.icon,
          label: editor.label,
          run: run(() => openEditor(editor)),
        })),
    ];
    const loading: MenuItem = {
      key: "loading",
      group: "apps",
      icon: "LoaderCircle",
      label: t("openWith.loading"),
      disabled: true,
      run: () => {},
    };
    return [
      ...item(kind === "file", "open", "ExternalLink", t("actions.openDefault"), run(() => openIn(null))),
      openWith([
        ...viewers,
        // Nothing may move below the pointer when the apps arrive.
        ...(isLoadingApps ? [loading] : choices),
        terminal(t("openWith.terminal")),
        ...item(
          pickApp || (hasAppDialog && kind === "file"),
          "other",
          "Ellipsis",
          t("openWith.other"),
          run(async () => {
            if (!pickApp) return openIn(null, true);
            const app = await pickApp(t("actions.openWith"));
            if (app) await openIn(app);
          }),
        ),
      ]),
    ];
  };

  /** What the tree shows, and what a phone, which has no right click, offers for the project. */
  const viewMenuItems = (): MenuItem[] => {
    const option = (icon: string, label: string, checked: boolean, change: Partial<typeof state>) => ({
      key: label,
      group: "sort" in change ? "sort" : "show",
      icon,
      label,
      checked,
      run: () => setState({ ...state, ...change }),
    });
    const { hideHidden, hideIgnored, compact, sort } = state;
    return [
      ...undoItem(),
      ...item(canPickFiles, "upload", "Upload", t("actions.upload"), () => void uploadTo("")),
      option("Eye", t("view.hidden"), !hideHidden, { hideHidden: !hideHidden }),
      option("GitBranch", t("view.ignored"), !hideIgnored, { hideIgnored: !hideIgnored }),
      option("FoldVertical", t("view.compact"), compact, { compact: !compact }),
      ...sortOrderSchema.options.map((order) =>
        option(SORT_ICONS[order], t(`view.${order}`), sort === order, { sort: order }),
      ),
    ];
  };

  /** For a right click below the entries. It acts on the project folder. */
  const rootMenuItems = (): MenuItem[] => {
    const { fileManager } = desktop ?? {};
    return [
      ...item(true, "create", "FilePlus", t("actions.newFile"), () => startCreate("", "file")),
      ...item(true, "create", "FolderPlus", t("actions.newFolder"), () =>
        startCreate("", "directory"),
      ),
      ...item(canPickFiles, "create", "Upload", t("actions.upload"), () => void uploadTo("")),
      ...openWithItems("", "directory"),
      ...item(clipboard, "clipboard", "ClipboardPaste", t("actions.paste"), () => paste("")),
      ...undoItem(),
      ...item(
        root,
        "reference",
        "Link",
        t("actions.copyPath"),
        () => void copy(root ?? "", t("copied.path")),
      ),
      ...item(
        root && fileManager,
        "reference",
        "FolderOpen",
        t("actions.revealIn", { target: fileManager?.label ?? "" }),
        () => void attempt(() => fileManager?.reveal(root ?? "", root ?? "")),
      ),
      ...item(
        expanded.size > 0 && !isSearching,
        "view",
        "ListCollapse",
        t("toolbar.collapseAll"),
        () => setExpanded([]),
      ),
      ...item(true, "view", "RotateCw", t("toolbar.refresh"), () => void reload("")),
    ];
  };

  /** Paseo's own items in their order and groups, with more added. */
  const menuItems = (entry: Entry): MenuItem[] => {
    // The menu acts on the whole selection when it was opened on part of it.
    const targets = selection.includes(entry.path)
      ? selection.flatMap((path) => known.get(path) ?? [])
      : [entry];
    const single = targets.length === 1;
    const paths = targets.map(({ path }) => path);
    const insert = textInserter();
    const isDirectory = entry.kind === "directory";
    const isFile = entry.kind === "file";
    const absolutePath = `${root}/${entry.path}`;
    const folder = isDirectory ? entry.path : parentOf(entry.path);
    const { fileManager } = desktop ?? {};
    return [
      ...item(single, "create", "FilePlus", t("actions.newFile"), () =>
        startCreate(folder, "file"),
      ),
      ...item(single, "create", "FolderPlus", t("actions.newFolder"), () =>
        startCreate(folder, "directory"),
      ),
      ...item(single && isDirectory && canPickFiles, "create", "Upload", t("actions.upload"), () =>
        void uploadTo(entry.path),
      ),
      ...item(single && isDirectory, "create", "TextSearch", t("actions.findInFolder"), () =>
        searchIn(entry.path),
      ),
      ...item(
        single && !isSearching && isDirectory && expanded.has(entry.path),
        "open",
        "FolderMinus",
        t("actions.collapseFolder"),
        () => setExpanded(state.expanded.filter((path) => !isWithin(path, entry.path))),
      ),
      ...(single ? openWithItems(entry.path, entry.kind, entry) : []),
      ...item(
        single && isFile,
        "open",
        "ArrowRightToLine",
        t("actions.openToSide"),
        () => void openFile(entry, { placement: "beside" }),
      ),
      ...item(true, "clipboard", "Scissors", t("actions.cut"), () =>
        take("move", paths),
      ),
      ...item(true, "clipboard", "Copy", t("actions.copy"), () =>
        take("copy", paths),
      ),
      ...item(single && clipboard, "clipboard", "ClipboardPaste", t("actions.paste"), () =>
        paste(folder),
      ),
      ...undoItem(),
      ...item(
        root,
        "reference",
        "Link",
        t("actions.copyPath"),
        () => void copyPaths(paths),
      ),
      ...item(
        true,
        "reference",
        "Link",
        t("actions.copyRelativePath"),
        () => void copy(paths.join("\n"), t("copied.relativePath")),
      ),
      ...item(
        single && root && fileManager,
        "reference",
        "FolderOpen",
        t("actions.revealIn", { target: fileManager?.label ?? "" }),
        () => void attempt(() => fileManager?.reveal(root ?? "", absolutePath)),
      ),
      ...item(
        single && isFile && canDownload,
        "reference",
        "Download",
        t("actions.download"),
        () => void save([entry.path]),
      ),
      ...item(
        pickFolder || (helper && pickFolderPath),
        "reference",
        "FolderDown",
        t("actions.downloadTo"),
        () => void saveTo(withoutNested(paths)),
      ),
      ...item(
        insert || composer,
        "reference",
        "TextCursorInput",
        t("actions.insertPath"),
        () =>
          void attempt(async () => {
            if (insert) return insert(pathText(paths));
            composer?.insertText(pathText(paths));
            await composer?.focus();
          }),
      ),
      ...item(single, "manage", "Pencil", t("actions.rename"), () => startRename(entry)),
      ...item(
        single,
        "manage",
        "CopyPlus",
        t("actions.duplicate"),
        () =>
          void attempt(async () => {
            const copied = await duplicateEntry({ workspaceId, path: entry.path });
            await reload(parentOf(entry.path));
            setSelected(copied.entry.path);
          }),
      ),
      ...item(true, "destructive", "Trash", t("actions.delete"), () => void askDelete(targets), true),
    ];
  };

  /** The letters typed so far to get to a name. */
  const jump = useRef({ text: "", at: 0 });

  /** Returns whether the key was used. */
  const pressKey = (key: KeyPress): boolean => {
    const command = edit ? null : commandFor(key);
    if (!command) return false;
    const index = entryRows.findIndex((row) => holds(row, cursor));
    const entry = known.get(cursor ?? "");
    const targets = selection.flatMap((path) => known.get(path) ?? []);
    const select = (row: EntryRow | undefined) => {
      if (!row) return;
      setSelected(row.entry.path);
      scrollTo(rows.indexOf(row));
    };
    const toggle = (entry: Entry, open: boolean) =>
      setExpanded(
        open
          ? [...expanded, ...foldersOf(entry.path)]
          : state.expanded.filter((path) => path !== entry.path),
      );
    const jumpTo = (letter: string) => {
      const now = Date.now();
      const isMore = now - jump.current.at < JUMP_PAUSE_MS;
      const text = isMore ? jump.current.text + keysOf(letter) : keysOf(letter);
      jump.current = { text, at: now };
      // A new search starts below the selected row, so the same letter goes from match to match.
      const start = isMore ? Math.max(index, 0) : index + 1;
      select(
        [...entryRows.slice(start), ...entryRows.slice(0, start)].find((row) =>
          (row.chain ?? [row.entry]).some(({ name }) => keysOf(name).startsWith(text)),
        ),
      );
    };
    // A space can be part of a name that is being typed.
    if (key.key === " " && Date.now() - jump.current.at < JUMP_PAUSE_MS) {
      jumpTo(" ");
      return true;
    }
    switch (command.type) {
      case "move": {
        const next = entryRows[index === -1 ? 0 : index + command.by];
        select(next);
        if (next && command.extend) setSelection(range(selection[0] ?? null, next.entry.path));
        return true;
      }
      case "first":
        select(entryRows[0]);
        return true;
      case "last":
        select(entryRows.at(-1));
        return true;
      case "selectAll":
        setSelection(entryRows.map((row) => row.entry.path));
        return true;
      case "jump":
        jumpTo(command.letter);
        return true;
      case "undo":
        void undo();
        return true;
      case "find":
        searchField.current?.focus();
        return true;
      case "cancel":
        if (clipboard) setClipboard(null);
        else if (isSearching) stopSearch();
        else setSelected(null);
        return true;
      case "paste":
        // Left to the browser, which then hands over the clipboard. See `pasteItems`.
        return false;
      case "pasteMove":
        void pasteMoving();
        return true;
      default:
    }
    if (!entry) return false;
    switch (command.type) {
      case "open":
        activate(entry);
        return true;
      case "expand":
        if (entry.kind !== "directory" || isSearching) return true;
        if (!expanded.has(entry.path)) toggle(entry, true);
        else if (entryRows[index + 1] && isWithin(entryRows[index + 1].entry.path, entry.path)) {
          select(entryRows[index + 1]);
        }
        return true;
      case "collapse":
        if (isSearching) return true;
        if (entry.kind === "directory" && expanded.has(entry.path)) toggle(entry, false);
        else {
          const { path } = entryRows[index].entry;
          const above = entryRows.filter((row) => row !== entryRows[index]);
          select(above.filter((row) => isWithin(path, row.entry.path)).at(-1));
        }
        return true;
      case "rename":
        startRename(entry);
        return true;
      case "delete":
        void askDelete(targets);
        return true;
      case "cut":
      case "copy":
        take(command.type === "cut" ? "move" : "copy", selection);
        return true;
      case "copyPath":
        void copyPaths(selection);
        return true;
    }
  };

  const openMenu = (on: Entry | "project" | "view", point: { x: number; y: number }) => {
    void refreshHistory();
    setMenu({ on, point });
  };

  const toolbarButton = (
    icon: string,
    label: string,
    onPress: (point: { x: number; y: number }) => void,
    isOn?: boolean,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-pressed={isOn}
      style={{ padding: layout.compact ? 10 : 6 }}
      onPress={({ nativeEvent }) => onPress({ x: nativeEvent.pageX, y: nativeEvent.pageY })}
    >
      <Icon name={icon} size={16} color={isOn ? theme.colors.accent : theme.colors.foregroundMuted} />
    </Pressable>
  );

  // New items go next to the selected one.
  const current = known.get(cursor ?? "");
  const newItemFolder = !current
    ? ""
    : current.kind === "directory"
      ? current.path
      : parentOf(current.path);

  return (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 12,
          paddingRight: 6,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        <Icon name="Search" size={14} color={theme.colors.foregroundMuted} />
        <TextInput
          ref={searchField}
          value={typed}
          onChangeText={setTyped}
          accessibilityLabel={t(isInContents ? "toolbar.searchContents" : "toolbar.search")}
          placeholder={t(isInContents ? "toolbar.searchContents" : "toolbar.search")}
          placeholderTextColor={theme.colors.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          onKeyPress={({ nativeEvent }) => {
            if (nativeEvent.key === "Escape") stopSearch();
            if (nativeEvent.key !== "ArrowDown" && nativeEvent.key !== "Escape") return;
            focusTree();
            if (nativeEvent.key === "ArrowDown") setSelected(entryRows[0]?.entry.path ?? null);
          }}
          style={{
            flex: 1,
            minWidth: 0,
            paddingVertical: 4,
            paddingHorizontal: 8,
            fontSize: theme.fontSize?.sm ?? 12,
            color: theme.colors.foreground,
          }}
        />
        {toolbarButton(
          "TextSearch",
          t("toolbar.searchContents"),
          () => {
            setInContents(!isInContents);
            searchField.current?.focus();
          },
          isInContents,
        )}
        {toolbarButton("FilePlus", t("actions.newFile"), () => startCreate(newItemFolder, "file"))}
        {toolbarButton("FolderPlus", t("actions.newFolder"), () =>
          startCreate(newItemFolder, "directory"),
        )}
        {toolbarButton("ListCollapse", t("toolbar.collapseAll"), () => setExpanded([]))}
        {toolbarButton("SlidersHorizontal", t("toolbar.view"), (point) => openMenu("view", point))}
        {toolbarButton("RotateCw", t("toolbar.refresh"), () => void reload(""))}
      </View>
      {scope ? (
        <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 12, paddingRight: 6 }}>
          <Text
            numberOfLines={1}
            ellipsizeMode="head"
            style={{
              flex: 1,
              fontSize: theme.fontSize?.sm ?? 12,
              color: theme.colors.foregroundMuted,
            }}
          >
            {t("search.inFolder", { folder: scope })}
          </Text>
          {toolbarButton("X", t("search.everywhere"), () => setScope(""))}
        </View>
      ) : null}
      <View
        ref={container}
        testID="files-plus-tree"
        tabIndex={0}
        {...onKeys(pressKey)}
        {...onRightClick((point) => {
          setSelected(null);
          openMenu("project", point);
        })}
        style={{
          flex: 1,
          minHeight: 0,
          outlineWidth: 0,
          backgroundColor: dropFolder === "" ? theme.colors.surface1 : undefined,
        }}
      >
        <FlatList
          ref={list}
          style={{ flex: 1, minHeight: 0 }}
          getItemLayout={(_, index) => ({ length: height, offset: height * index, index })}
          onScroll={({ nativeEvent }) => {
            viewport.current.top = nativeEvent.contentOffset.y;
          }}
          scrollEventThrottle={50}
          onLayout={({ nativeEvent }) => {
            viewport.current.height = nativeEvent.layout.height;
          }}
          data={rows}
          keyExtractor={(row) => row.key}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item: row }) => (
            <TreeRow
              row={row}
              theme={theme}
              compact={layout.compact}
              selection={selection}
              cut={
                row.type === "entry" &&
                clipboard?.mode === "move" &&
                clipboard.paths.some((path) => isWithin(row.entry.path, path))
              }
              dropTarget={
                row.type === "entry" && dropFolder !== "" && row.entry.path === dropFolder
              }
              git={row.type === "entry" ? gitStateOf(git?.states ?? {}, row.entry.path) : undefined}
              drag={dragHandlers}
              onPress={press}
              onMenu={(entry, point) => {
                if (!selection.includes(entry.path)) setSelected(entry.path);
                openMenu(entry, point);
              }}
              onOpenLine={(entry, line) => {
                setSelected(entry.path);
                void openFile(entry, { line });
              }}
              onEditEnd={finishEdit}
            />
          )}
        />
      </View>
      <TransferList theme={theme} transfers={transfers} />
      {menu ? (
        <EntryMenu
          theme={theme}
          compact={layout.compact}
          point={menu.point}
          items={
            menu.on === "project"
              ? rootMenuItems()
              : menu.on === "view"
                ? viewMenuItems()
                : menuItems(menu.on)
          }
          onClose={(item) => {
            chosen.current = item ?? null;
            setMenu(null);
          }}
        />
      ) : null}
      {confirmation ? (
        <ConfirmDialog
          theme={theme}
          confirmation={confirmation}
          onClose={() => setConfirmation(null)}
        />
      ) : null}
    </View>
  );
}

/** The agent chat the user is looking at: the focused tab, else one shown in another pane. */
function visibleAgentId({ focusedTabId, panes, tabs }: PluginWorkspaceLayoutState): string | null {
  for (const id of [focusedTabId, ...panes.map((pane) => pane.activeTabId)]) {
    const tab = tabs.find((candidate) => candidate.id === id);
    const agentId = tab?.panelId === "paseo/agent" ? tab.params.agentId : null;
    if (typeof agentId === "string") return agentId;
  }
  return null;
}

/** The path of the file in the focused tab, or null. */
function visibleFile({ focusedTabId, tabs }: PluginWorkspaceLayoutState): string | null {
  const tab = tabs.find((candidate) => candidate.id === focusedTabId);
  const path = tab?.panelId === "paseo/file" ? tab.params.path : null;
  return typeof path === "string" ? path : null;
}

function nameOf(path: string): string {
  return path.split("/").at(-1) ?? path;
}

/** Marks calls that belong to one action of the user, to be undone together. */
function newGroup(): string {
  return `${Date.now()}-${Math.random()}`;
}

/** Quotes a path only if a shell would read it as something else. */
function shellPath(path: string): string {
  return /[\s'"`$&|;<>()[\]{}*?!#~]/.test(path) ? `'${path.replaceAll("'", "'\\''")}'` : path;
}
