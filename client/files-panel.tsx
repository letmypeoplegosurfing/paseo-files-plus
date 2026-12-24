import {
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
  type TextInput as NativeTextInput,
  View,
} from "react-native";
import { z } from "zod";
import {
  createEntryRpc,
  deleteEntryRpc,
  duplicateEntryRpc,
  type Entry,
  gitStatusRpc,
  listDirectoryRpc,
  readFileRpc,
  renameEntryRpc,
  searchRpc,
  transferEntryRpc,
  watchFolders,
} from "../shared/files";
import { ConfirmDialog, type Confirmation } from "./confirm-dialog";
import { EntryMenu, type MenuItem } from "./entry-menu";
import { commandFor } from "./keyboard";
import { messages } from "./messages";
import {
  flattenTree,
  gitStateOf,
  isWithin,
  type Listing,
  parentOf,
  type PendingEdit,
  resultRows,
  type Row,
  visibleDirectories,
  withoutNested,
} from "./tree";
import { rowHeight, TreeRow } from "./tree-row";
import {
  attachDrag,
  textInserter,
  canDownload,
  type DragHandlers,
  type KeyPress,
  loadDesktopActions,
  onKeys,
  onRightClick,
  saveFile,
} from "./web";

const stateSchema = z.object({ expanded: z.array(z.string()), hideHidden: z.boolean() });
const defaultState: z.infer<typeof stateSchema> = { expanded: [], hideHidden: false };

const GIT_REFRESH_MS = 15_000;
const SEARCH_DELAY_MS = 250;

export function FilesPanel({ theme, layout, host, workspaceId, tab }: PluginWorkspacePanelProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const queryClient = useQueryClient();
  const listDirectory = useRpc(listDirectoryRpc);
  const createEntry = useRpc(createEntryRpc);
  const renameEntry = useRpc(renameEntryRpc);
  const duplicateEntry = useRpc(duplicateEntryRpc);
  const deleteEntry = useRpc(deleteEntryRpc);
  const readFile = useRpc(readFileRpc);
  const transferEntry = useRpc(transferEntryRpc);
  const searchFiles = useRpc(searchRpc);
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

  const [state, setState] = useTabState(tab, stateSchema, defaultState);
  const [selectedPaths, setSelection] = useState<string[]>([]);
  const setSelected = (path: string | null) => setSelection(path === null ? [] : [path]);
  const [edit, setEdit] = useState<PendingEdit | null>(null);
  const [menu, setMenu] = useState<{ entry: Entry | null; point: { x: number; y: number } } | null>(
    null,
  );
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
  const isSearching = typed.trim() !== "" && query !== "";
  const expanded = useMemo(() => new Set(state.expanded), [state.expanded]);
  const directories = useMemo(() => visibleDirectories(expanded), [expanded]);

  const queries = useQueries({
    queries: directories.map((path) => ({
      queryKey: ["directory", workspaceId, path],
      queryFn: () => listDirectory({ workspaceId, path }),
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
  const found = useQuery({
    queryKey: ["search", workspaceId, query, state.hideHidden],
    queryFn: () => searchFiles({ workspaceId, query, hidden: !state.hideHidden }),
    enabled: isSearching,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const rows: Row[] = !isSearching
    ? flattenTree({ listings, expanded, showHidden: !state.hideHidden, edit })
    : found.error
      ? [{ type: "error", key: "note:search", depth: 0, message: found.error.message }]
      : resultRows(found.data);
  const entries = rows.flatMap((row) => (row.type === "entry" ? [row.entry] : []));
  // Leaves out what a collapsed folder or a search hides, so nothing unseen is moved or deleted.
  const selection = selectedPaths.filter((path) => entries.some((entry) => entry.path === path));
  // The last path is the one the keyboard moves from.
  const cursor = selection.at(-1) ?? null;

  const watched = isSearching
    ? [...new Set(found.data?.entries.map((entry) => parentOf(entry.path)))]
    : directories;
  const { data: git } = useQuery({
    queryKey: ["git", workspaceId, ...watched],
    queryFn: () => gitStatus({ workspaceId, paths: watched }),
    placeholderData: keepPreviousData,
    // Commits and changes deep inside collapsed folders are not reported by the watcher.
    refetchInterval: GIT_REFRESH_MS,
    retry: false,
  });
  const refreshGit = () => queryClient.invalidateQueries({ queryKey: ["git", workspaceId] });
  useSubscription(watchFolders, { workspaceId, paths: directories }, ({ path }) => {
    void queryClient.invalidateQueries({
      queryKey: ["directory", workspaceId, path],
      exact: true,
    });
    void refreshGit();
  });

  const list = useRef<NativeFlatList<Row>>(null);
  const container = useRef<View>(null);
  const searchInput = useRef<NativeTextInput>(null);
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
    const index = rows.findIndex(
      (row) => row.type === "entry" && row.entry.path === revealing.current,
    );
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

  // Follow the file the user is looking at, as VS Code does.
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
  /** Reloads one folder and what is below it. */
  const reload = async (directory: string) => {
    void refreshGit();
    void queryClient.invalidateQueries({ queryKey: ["search", workspaceId] });
    await queryClient.invalidateQueries({
      predicate: ({ queryKey: [kind, id, path] }) =>
        kind === "directory" &&
        id === workspaceId &&
        (directory === "" || isWithin(String(path), directory)),
    });
  };

  const openFile = (entry: Entry, placement: "focused" | "beside" = "focused") =>
    workspaceLayout.open(
      // Paseo refuses workspace paths that cross an external link, but opens the real path.
      { panelId: "paseo/file", params: { path: entry.externalPath ?? entry.path } },
      { placement: { type: placement } },
    );

  const activate = (entry: Entry) => {
    if (entry.kind === "broken") return toast.error(t("states.brokenLink"));
    if (entry.kind === "file") return void openFile(entry);
    if (isSearching) {
      stopSearch();
      setExpanded([...expanded, ...foldersOf(entry.path)]);
      revealing.current = entry.path;
      return;
    }
    setExpanded(
      expanded.has(entry.path)
        ? state.expanded.filter((path) => path !== entry.path)
        : [...expanded, entry.path],
    );
  };

  const stopSearch = () => {
    setTyped("");
    setQuery("");
  };

  /** The paths between two rows, ending with `to`. */
  const range = (from: string | null, to: string) => {
    const paths = entries.map((entry) => entry.path);
    const [start, end] = [paths.indexOf(from ?? to), paths.indexOf(to)];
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
        for (const path of withoutNested(paths)) {
          const { entry } = await transferEntry({ workspaceId, path, to, mode });
          last = entry.path;
        }
      } finally {
        // Some may have moved before one failed.
        if (to) setExpanded([...expanded, to]);
        await reload("");
      }
      if (last) setSelected(last);
    });

  const paste = (folder: string) => {
    if (!clipboard) return;
    if (clipboard.mode === "move") setClipboard(null);
    void transfer(clipboard.paths, folder, clipboard.mode);
  };

  /** What dropping items on a chat or terminal, or "Insert path", writes there. */
  const pathText = (paths: string[]) =>
    paths.map((path) => `${shellPath(root ? `${root}/${path}` : path)} `).join("");

  const dragged = useRef<string[]>([]);
  const [dropFolder, setDropFolder] = useState<string | null>(null);
  /** Dropping on a file means its folder. Without an entry, the place is the project folder. */
  const dragHandlers = (entry?: Entry): DragHandlers => {
    const folder = !entry ? "" : entry.kind === "directory" ? entry.path : parentOf(entry.path);
    const end = () => {
      dragged.current = [];
      setDropFolder(null);
    };
    return {
      ...(entry
        ? {
            start() {
              dragged.current = selection.includes(entry.path) ? selection : [entry.path];
              return pathText(dragged.current);
            },
          }
        : {}),
      over() {
        const possible =
          dragged.current.length > 0 &&
          dragged.current.every((path) => !isWithin(folder, path)) &&
          dragged.current.some((path) => parentOf(path) !== folder);
        setDropFolder(possible ? folder : null);
        return possible;
      },
      drop(copyInstead) {
        const paths = dragged.current;
        end();
        if (paths.length === 0) return;
        if (copyInstead) return void transfer(paths, folder, "copy");
        setConfirmation({
          title: t("confirmMove.title"),
          message: t("confirmMove.message", {
            name:
              paths.length === 1
                ? `"${paths[0].split("/").at(-1)}"`
                : t("confirmMove.several", { total: paths.length }),
            folder: folder || t("confirmMove.projectFolder"),
          }),
          action: t("confirmMove.confirm"),
          run: () => void transfer(paths, folder, "move"),
        });
      },
      end,
    };
  };
  const rootDrag = useRef(dragHandlers);
  useEffect(() => {
    rootDrag.current = dragHandlers;
  });
  useEffect(() => attachDrag(container.current, () => rootDrag.current()), []);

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

  const askDelete = (targets: Entry[]) => {
    const paths = withoutNested(targets.map((entry) => entry.path));
    const [entry] = targets;
    if (!entry) return;
    const run = () =>
      void attempt(async () => {
        try {
          for (const path of paths) await deleteEntry({ workspaceId, path });
        } finally {
          setExpanded(state.expanded.filter((path) => !paths.some((p) => isWithin(path, p))));
          setSelected(null);
          await reload("");
        }
      });
    const outside = targets.filter((target) => target.externalPath && !target.isLink);
    const kind = entry.isLink ? "link" : entry.kind === "directory" ? "folder" : "file";
    setConfirmation({
      ...(targets.length === 1
        ? {
            title: t(`confirmDelete.${kind}Title`),
            message: t(entry.isLink ? "confirmDelete.linkMessage" : "confirmDelete.message", {
              name: entry.name,
            }),
          }
        : {
            title: t("confirmDelete.severalTitle", { total: paths.length }),
            message: t("confirmDelete.severalMessage", { total: paths.length }),
          }),
      warning:
        outside.length > 0
          ? t("confirmDelete.externalMessage", {
              path: outside.map((target) => target.externalPath).join(", "),
            })
          : undefined,
      action: t("confirmDelete.confirm"),
      destructive: true,
      run,
    });
  };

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

  const item = (
    when: unknown,
    group: string,
    icon: string,
    label: string,
    run: () => void,
    destructive?: boolean,
  ): MenuItem[] => (when ? [{ key: label, group, icon, label, run, destructive }] : []);

  /** For a right click below the entries. It acts on the project folder. */
  const rootMenuItems = (): MenuItem[] => {
    const { fileManager, editor } = desktop ?? {};
    return [
      ...item(true, "create", "FilePlus", t("actions.newFile"), () => startCreate("", "file")),
      ...item(true, "create", "FolderPlus", t("actions.newFolder"), () =>
        startCreate("", "directory"),
      ),
      ...item(
        root && editor,
        "open",
        "ExternalLink",
        t("actions.openIn", { target: editor?.label ?? "" }),
        () => void attempt(() => editor?.openFolder(root ?? "")),
      ),
      ...item(
        root,
        "open",
        "SquareTerminal",
        t("actions.openInTerminal"),
        () => void openTerminal(""),
      ),
      ...item(clipboard, "clipboard", "ClipboardPaste", t("actions.paste"), () => paste("")),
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

  /** Paseo's own items in their order and groups, with those of VS Code added. */
  const menuItems = (entry: Entry): MenuItem[] => {
    // The menu acts on the whole selection when it was opened on part of it.
    const targets = selection.includes(entry.path)
      ? entries.filter(({ path }) => selection.includes(path))
      : [entry];
    const single = targets.length === 1;
    const paths = targets.map(({ path }) => path);
    const insert = textInserter();
    const isDirectory = entry.kind === "directory";
    const isFile = entry.kind === "file";
    const absolutePath = `${root}/${entry.path}`;
    const folder = isDirectory ? entry.path : parentOf(entry.path);
    const { fileManager, editor } = desktop ?? {};
    return [
      ...item(single, "create", "FilePlus", t("actions.newFile"), () =>
        startCreate(folder, "file"),
      ),
      ...item(single, "create", "FolderPlus", t("actions.newFolder"), () =>
        startCreate(folder, "directory"),
      ),
      ...item(
        single && !isSearching && isDirectory && expanded.has(entry.path),
        "open",
        "FolderMinus",
        t("actions.collapseFolder"),
        () => setExpanded(state.expanded.filter((path) => !isWithin(path, entry.path))),
      ),
      ...item(
        single && isDirectory && root && editor,
        "open",
        "ExternalLink",
        t("actions.openIn", { target: editor?.label ?? "" }),
        () => void attempt(() => editor?.openFolder(absolutePath)),
      ),
      ...item(
        single && root && entry.kind !== "broken",
        "open",
        "SquareTerminal",
        t("actions.openInTerminal"),
        () => void openTerminal(folder),
      ),
      ...item(
        single && isFile,
        "open",
        "ArrowRightToLine",
        t("actions.openToSide"),
        () => void openFile(entry, "beside"),
      ),
      ...item(true, "clipboard", "Scissors", t("actions.cut"), () =>
        setClipboard({ mode: "move", paths }),
      ),
      ...item(true, "clipboard", "Copy", t("actions.copy"), () =>
        setClipboard({ mode: "copy", paths }),
      ),
      ...item(single && clipboard, "clipboard", "ClipboardPaste", t("actions.paste"), () =>
        paste(folder),
      ),
      ...item(
        root,
        "reference",
        "Link",
        t("actions.copyPath"),
        () => void copy(paths.map((path) => `${root}/${path}`).join("\n"), t("copied.path")),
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
        () =>
          void attempt(async () =>
            saveFile(await readFile({ workspaceId, path: entry.path }), entry.name),
          ),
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
      ...item(true, "destructive", "Trash", t("actions.delete"), () => askDelete(targets), true),
    ];
  };

  /** Returns whether the key was used. */
  const pressKey = (key: KeyPress): boolean => {
    const command = edit ? null : commandFor(key);
    if (!command) return false;
    const index = entries.findIndex((entry) => entry.path === cursor);
    const entry: Entry | undefined = entries[index];
    const targets = entries.filter(({ path }) => selection.includes(path));
    const select = (path: string) => {
      setSelected(path);
      scrollTo(rows.findIndex((row) => row.type === "entry" && row.entry.path === path));
    };
    const toggle = (open: boolean) =>
      setExpanded(
        open ? [...expanded, entry.path] : state.expanded.filter((path) => path !== entry.path),
      );
    switch (command.type) {
      case "move": {
        const next = entries[index === -1 ? 0 : index + command.by];
        if (!next) return true;
        select(next.path);
        if (command.extend) setSelection(range(selection[0] ?? null, next.path));
        return true;
      }
      case "find":
        searchInput.current?.focus();
        return true;
      case "cancel":
        if (clipboard) setClipboard(null);
        else if (isSearching) stopSearch();
        else setSelected(null);
        return true;
      case "paste":
        if (!clipboard) return false;
        paste(!entry ? "" : entry.kind === "directory" ? entry.path : parentOf(entry.path));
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
        if (!expanded.has(entry.path)) toggle(true);
        else if (entries[index + 1] && parentOf(entries[index + 1].path) === entry.path) {
          select(entries[index + 1].path);
        }
        return true;
      case "collapse":
        if (isSearching) return true;
        if (entry.kind === "directory" && expanded.has(entry.path)) toggle(false);
        else if (parentOf(entry.path)) select(parentOf(entry.path));
        return true;
      case "rename":
        startRename(entry);
        return true;
      case "delete":
        askDelete(targets);
        return true;
      case "cut":
      case "copy":
        setClipboard({ mode: command.type === "cut" ? "move" : "copy", paths: selection });
        return true;
    }
  };

  const toolbarButton = (icon: string, label: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{ padding: layout.compact ? 10 : 6 }}
      onPress={onPress}
    >
      <Icon name={icon} size={16} color={theme.colors.foregroundMuted} />
    </Pressable>
  );

  // New items go next to the selected one, as in VS Code.
  const current = entries.find((entry) => entry.path === cursor);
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
          ref={searchInput}
          value={typed}
          onChangeText={setTyped}
          accessibilityLabel={t("toolbar.search")}
          placeholder={t("toolbar.search")}
          placeholderTextColor={theme.colors.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          onKeyPress={({ nativeEvent }) => {
            if (nativeEvent.key === "Escape") stopSearch();
            if (nativeEvent.key !== "ArrowDown" && nativeEvent.key !== "Escape") return;
            focusTree();
            if (nativeEvent.key === "ArrowDown") setSelected(entries[0]?.path ?? null);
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
        {toolbarButton("FilePlus", t("actions.newFile"), () => startCreate(newItemFolder, "file"))}
        {toolbarButton("FolderPlus", t("actions.newFolder"), () =>
          startCreate(newItemFolder, "directory"),
        )}
        {toolbarButton("ListCollapse", t("toolbar.collapseAll"), () => setExpanded([]))}
        {toolbarButton(
          state.hideHidden ? "EyeOff" : "Eye",
          t(state.hideHidden ? "toolbar.showHiddenFiles" : "toolbar.hideHiddenFiles"),
          () => setState({ ...state, hideHidden: !state.hideHidden }),
        )}
        {toolbarButton("RotateCw", t("toolbar.refresh"), () => void reload(""))}
      </View>
      <View
        ref={container}
        testID="files-plus-tree"
        tabIndex={0}
        {...onKeys(pressKey)}
        {...onRightClick((point) => {
          setSelected(null);
          setMenu({ entry: null, point });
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
              selected={row.type === "entry" && selection.includes(row.entry.path)}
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
                setMenu({ entry, point });
              }}
              onEditEnd={finishEdit}
            />
          )}
        />
      </View>
      {menu ? (
        <EntryMenu
          theme={theme}
          compact={layout.compact}
          point={menu.point}
          items={menu.entry ? menuItems(menu.entry) : rootMenuItems()}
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

/** `a/b/c` gives `a`, `a/b` and `a/b/c`. */
function foldersOf(path: string): string[] {
  const parts = path.split("/");
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

/** Quotes a path only if a shell would read it as something else. */
function shellPath(path: string): string {
  return /[\s'"`$&|;<>()[\]{}*?!#~]/.test(path) ? `'${path.replaceAll("'", "'\\''")}'` : path;
}
