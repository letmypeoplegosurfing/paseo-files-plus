import { Platform } from "react-native";
import { hangulLetter } from "./keyboard";

// Everything that needs a browser or Paseo's desktop shell. On phones each export does nothing.

interface OpenTarget {
  id: string;
  label: string;
  kind: "editor" | "file-manager";
  icon?: { kind: string; dataUrl?: string };
}

/** The parts of the desktop app's bridge used here. Not a public API, so every part may be absent. */
interface DesktopBridge {
  invoke?(command: string): Promise<unknown>;
  dialog?: {
    open?(
      options:
        | { directory: true; createDirectory: true }
        | { defaultPath: string; filters: { name: string; extensions: string[] }[] },
    ): Promise<string | null>;
  };
  webUtils?: { getPathForFile?(file: Blob): string };
  editor?: {
    listTargets?(): Promise<OpenTarget[]>;
    openTarget?(input: {
      editorId: string;
      workspacePath: string;
      filePath?: string;
    }): Promise<void>;
  };
}

interface DownloadLink {
  href: string;
  download: string;
  click(): void;
  remove(): void;
}

interface FileInput {
  type: string;
  multiple: boolean;
  style: { display: string };
  files: Iterable<NamedFile> | null;
  addEventListener(type: "change" | "cancel", listener: () => void): void;
  click(): void;
  remove(): void;
}

/** A folder that the user gave the browser access to, as far as it is used here. */
export interface PickedFolder {
  getDirectoryHandle(name: string, options?: { create: boolean }): Promise<PickedFolder>;
  getFileHandle(
    name: string,
    options?: { create: boolean },
  ): Promise<{ createWritable(): Promise<PickedFile> }>;
  removeEntry(name: string, options: { recursive: boolean }): Promise<void>;
}

export interface PickedFile {
  write(content: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

interface WebGlobals {
  paseoDesktop?: DesktopBridge;
  showDirectoryPicker?(options: { mode: "readwrite" }): Promise<PickedFolder>;
  navigator: { platform: string };
  crypto: { getRandomValues(bytes: Uint8Array): Uint8Array };
  screenX: number;
  screenY: number;
  outerWidth: number;
  outerHeight: number;
  localStorage: { getItem(key: string): string | null };
  document: {
    createElement(tag: "a"): DownloadLink;
    createElement(tag: "input"): FileInput;
    body: { appendChild(node: DownloadLink | FileInput): void };
  };
}

const web = Platform.OS === "web" ? (globalThis as unknown as WebGlobals) : null;

export interface DesktopActions {
  fileManager: { label: string; reveal(root: string, path: string): Promise<void> } | null;
  /** The one used last in Paseo's own "Open in" button comes first. */
  editors: Editor[];
}

export interface Editor {
  label: string;
  icon: string | null;
  /** Opens a file in the window of its project. */
  open(root: string, file?: string): Promise<void>;
}

const NO_HOST_MS = 10_000;
let localHost: { id: Promise<string | null>; until: number } | undefined;

/** The id of the host that the desktop app runs on this computer. Null in browsers. */
export function localHostId(): Promise<string | null> {
  const invoke = web?.paseoDesktop?.invoke;
  if (!invoke) return Promise.resolve(null);
  // The app starts a program for each answer.
  if (!localHost || Date.now() > localHost.until) {
    const id = invoke("desktop_daemon_status").then(
      (status) => (status as { serverId?: string } | null)?.serverId ?? null,
    );
    const current = { id, until: Infinity };
    localHost = current;
    // The host may still be starting.
    const askAgain = () => void (current.until = Date.now() + NO_HOST_MS);
    id.then((known) => known ?? askAgain(), askAgain);
  }
  return localHost.id;
}

/** 32 random bytes in letters and digits. */
export function randomId(): string {
  const bytes = web?.crypto.getRandomValues(new Uint8Array(32)) ?? [];
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const isDesktopApp = web?.paseoDesktop !== undefined;

/** Lets the user pick a folder in the desktop app. Gives its path, or null if they cancel. */
export const pickFolderPath = web?.paseoDesktop?.dialog?.open
  ? async () =>
      (await web.paseoDesktop?.dialog?.open?.({ directory: true, createDirectory: true })) ?? null
  : null;

/** Lets the user pick one of the apps of a Mac. */
export const pickApp =
  web?.paseoDesktop?.dialog?.open && /Mac/.test(web.navigator.platform)
    ? async (label: string) =>
        (await web.paseoDesktop?.dialog?.open?.({
          defaultPath: "/Applications",
          filters: [{ name: label, extensions: ["app"] }],
        })) ?? null
    : null;

/** Windows shows its own list of apps. */
export const hasAppDialog = /Win/.test(web?.navigator.platform ?? "");

/** The same in a browser. The desktop app has this too, but does not let it write. */
export const pickFolder =
  web?.showDirectoryPicker && !isDesktopApp
    ? async (): Promise<PickedFolder | null> => {
        try {
          return (await web.showDirectoryPicker?.({ mode: "readwrite" })) ?? null;
        } catch (error) {
          if ((error as Error).name === "AbortError") return null;
          throw error;
        }
      }
    : null;

/** Null unless this is the desktop app on the same computer as the host that owns the files. */
export async function loadDesktopActions(input: {
  hostId: string;
  projectId: string | null;
}): Promise<DesktopActions | null> {
  const bridge = web?.paseoDesktop;
  const listTargets = bridge?.editor?.listTargets;
  const openTarget = bridge?.editor?.openTarget;
  if (!listTargets || !openTarget || (await localHostId()) !== input.hostId) return null;

  const targets = await listTargets();
  const fileManager = targets.find((target) => target.kind === "file-manager");
  const editors = targets.filter((target) => target.kind === "editor");
  const preferred = preferredEditorId(input);
  return {
    fileManager: fileManager
      ? {
          label: fileManager.label,
          reveal: (root, path) =>
            openTarget({ editorId: fileManager.id, workspacePath: root, filePath: path }),
        }
      : null,
    editors: [...editors]
      .sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred))
      .map(({ id, label, icon }) => ({
        label,
        icon: icon?.dataUrl ?? null,
        open: (root, file) => openTarget({ editorId: id, workspacePath: root, filePath: file }),
      })),
  };
}

/** The editor picked in Paseo's own "Open in" button: per project, else the last one picked. */
function preferredEditorId(input: { hostId: string; projectId: string | null }): string | null {
  const key = "@paseo:preferred-editor";
  const projectKey = `${key}:${JSON.stringify([input.hostId, input.projectId])}`;
  return web?.localStorage.getItem(projectKey) ?? web?.localStorage.getItem(key) ?? null;
}

export const canDownload = web !== null;
/** Phones would need a file picker, which Paseo does not offer to plugins. */
export const canPickFiles = web !== null;

/** Lets the user pick files. Gives nothing if they cancel. */
export function pickFiles(): Promise<DroppedItem[]> {
  return new Promise((done) => {
    if (!web) return done([]);
    const input = web.document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.style.display = "none";
    const finish = (items: DroppedItem[]) => {
      input.remove();
      done(items);
    };
    input.addEventListener("change", () => finish(readFiles([...(input.files ?? [])])));
    input.addEventListener("cancel", () => finish([]));
    // Some browsers ignore an input that is not in the page.
    web.document.body.appendChild(input);
    input.click();
  });
}

/** React Native types its own `Blob`, which takes no bytes. This runs with the browser one. */
export function toBlob(parts: Uint8Array[]): Blob {
  return new Blob(parts as unknown as Blob[]);
}

export async function bytesOf(content: Blob): Promise<Uint8Array> {
  return new Uint8Array(await new Response(content).arrayBuffer());
}

/** An address for content in memory. It takes up that memory until it is released. */
export function addressOf(content: Blob): string {
  return URL.createObjectURL(content);
}

export function releaseAddress(url: string, delayMs: number): void {
  setTimeout(() => URL.revokeObjectURL(url), delayMs);
}

export function saveFile(content: Blob, fileName: string): void {
  if (!web) return;
  const url = addressOf(content);
  const link = web.document.createElement("a");
  link.href = url;
  link.download = fileName;
  web.document.body.appendChild(link);
  link.click();
  link.remove();
  // The browser may still be reading the blob while its save prompt is open.
  releaseAddress(url, 60_000);
}

/** Props that report a right click. React Native's types do not know this web-only event. */
export function onRightClick(open: (point: { x: number; y: number }) => void): object {
  if (!web) return {};
  return {
    onContextMenu(event: {
      preventDefault(): void;
      stopPropagation(): void;
      nativeEvent: { pageX: number; pageY: number };
    }) {
      event.preventDefault();
      event.stopPropagation();
      open({ x: event.nativeEvent.pageX, y: event.nativeEvent.pageY });
    },
  };
}

export interface KeyPress {
  key: string;
  /** Command on a Mac, Control elsewhere. */
  command: boolean;
  /** Option on a Mac, Alt elsewhere. */
  option: boolean;
  shift: boolean;
}

/** Props that report key presses. `press` returns whether it used the key. */
export function onKeys(press: (key: KeyPress) => boolean): object {
  if (!web) return {};
  return {
    onKeyDown(event: {
      key: string;
      code: string;
      metaKey: boolean;
      ctrlKey: boolean;
      shiftKey: boolean;
      altKey: boolean;
      preventDefault(): void;
      stopPropagation(): void;
    }) {
      const command = event.metaKey || event.ctrlKey;
      // With Hangul or Cyrillic input, or with Option, `key` is not the letter on the key.
      const letter = /^[\x20-\x7e]$/.test(event.key) ? null : /^Key([A-Z])$/.exec(event.code);
      const typed = event.key === "Process" ? (hangulLetter(event.code) ?? "") : event.key;
      const key = command && letter ? letter[1].toLowerCase() : typed;
      if (!press({ key, command, option: event.altKey, shift: event.shiftKey })) return;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}

/** The keys held during a press. React Native's types do not know them. */
export function modifiersOf(nativeEvent: object): { command: boolean; shift: boolean } {
  const { metaKey, ctrlKey, shiftKey } = nativeEvent as Record<string, boolean | undefined>;
  return { command: Boolean(metaKey || ctrlKey), shift: Boolean(shiftKey) };
}

/** A file or folder as the browser hands it over in a drop. */
interface DroppedEntry {
  isDirectory: boolean;
  name: string;
  file(done: (file: Blob) => void, failed: (error: Error) => void): void;
  createReader(): {
    readEntries(done: (entries: DroppedEntry[]) => void, failed: (error: Error) => void): void;
  };
}

type NamedFile = Blob & { name: string };

interface DroppedData {
  files: Iterable<NamedFile>;
  items: Iterable<{ webkitGetAsEntry?(): DroppedEntry | null }>;
}

interface DragEventLike {
  altKey: boolean;
  button: number;
  pointerType?: string;
  screenX: number;
  screenY: number;
  relatedTarget: unknown;
  dataTransfer: DroppedData & {
    effectAllowed: string;
    dropEffect: string;
    types: readonly string[];
    setData(type: string, value: string): void;
  };
  preventDefault(): void;
  stopPropagation(): void;
}

interface DragElement {
  draggable: boolean;
  contains(other: unknown): boolean;
  addEventListener(type: string, listener: (event: DragEventLike) => void): void;
  removeEventListener(type: string, listener: (event: DragEventLike) => void): void;
}

/** Something dropped or pasted from outside the app. */
export interface DroppedItem {
  name: string;
  /** Where it is on this computer. Only the desktop app knows. */
  source: string | null;
  /** Reads the content, one call of `visit` after another. Folders come before what they hold. */
  read(visit: (path: string, file: Blob | null) => Promise<void>): Promise<void>;
}

export interface DragHandlers {
  /** The pointer went down, and a drag may follow. */
  press?(): void;
  /** The pointer went up without a drag. */
  release?(): void;
  /** Leave out for a place that only takes drops. */
  start?(): {
    /** What a drop on a chat or terminal inserts. */
    text: string;
    /** What a drop outside the app saves. Null if it cannot be loaded right after the drop. */
    file: { name: string; url: string } | null;
  };
  /** Returns what a drop would do here, or null if it is not possible. */
  over(drag: { external: boolean; copy: boolean }): "move" | "copy" | null;
  /** The drag left the tree, and may come back. */
  leave?(): void;
  drop(copy: boolean, external: DroppedItem[] | null): void;
  /** `outside` when the drag ended beyond the window, and nothing there took it. */
  end(outside?: boolean): void;
}

/** The parts of the page used to insert text into Paseo's inputs. */
interface PageElement {
  parentElement: PageElement | null;
  contains(other: unknown): boolean;
  closest(selector: string): PageElement | null;
  querySelector(selector: string): PageElement | null;
  checkVisibility(options: { opacityProperty: true; visibilityProperty: true }): boolean;
}

interface PageInput extends PageElement {
  disabled: boolean;
  readOnly: boolean;
  ownerDocument: { execCommand(command: string, ui: boolean, value: string): boolean };
  matches(selector: string): boolean;
  focus(): void;
  dispatchEvent(event: unknown): boolean;
}

interface PageDragEvent extends DragEventLike {
  type: string;
  target: PageElement;
}

interface Page {
  addEventListener(type: string, listener: (event: PageDragEvent) => void, capture: true): void;
  removeEventListener(type: string, listener: (event: PageDragEvent) => void, capture: true): void;
  DataTransfer: new () => { setData(type: string, value: string): void };
  ClipboardEvent: new (type: string, init: object) => unknown;
  document: { querySelectorAll(selector: string): Iterable<PageInput> };
}

const page = globalThis as unknown as Page;

/** Ends the drag that chats and terminals accept at the moment. */
let stopOutside: (() => void) | undefined;

/**
 * Lets chats and terminals take the drag as text. Paseo's own drop areas refuse text, and they
 * count what enters and leaves them, so they must not see any event of this drag.
 */
function acceptOutside(source: DragElement, text: string): void {
  stopOutside?.();
  const listener = (event: PageDragEvent) => {
    const input = findInput(event.target, source);
    if (event.type === "dragenter" || event.type === "dragleave") {
      event.stopPropagation();
    } else if (input) {
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
      if (event.type === "drop") insertText(input, text);
    }
    if (event.type === "drop") stopOutside?.();
  };
  const types = ["dragenter", "dragover", "dragleave", "drop"] as const;
  types.forEach((type) => page.addEventListener(type, listener, true));
  // A row that scrolled out of the list is gone and cannot report the end of its drag.
  const stop = () => stopOutside?.();
  page.addEventListener("pointerdown", stop, true);
  stopOutside = () => {
    stopOutside = undefined;
    types.forEach((type) => page.removeEventListener(type, listener, true));
    page.removeEventListener("pointerdown", stop, true);
  };
}

const TERMINAL = '[data-testid="terminal-surface"]';
const TERMINAL_INPUT = ".xterm-helper-textarea";
const CHAT_INPUT = '[data-testid="message-input-root"] textarea';
const INPUTS = `${CHAT_INPUT}, ${TERMINAL} ${TERMINAL_INPUT}`;
const INPUT_AREAS = `[data-testid="message-input-root"], ${TERMINAL}`;
const TABS = '[data-testid="workspace-tabs-row"]';

/** The input of the terminal or chat under the pointer. A chat takes drops on its messages too. */
function findInput(target: PageElement, source: unknown): PageInput | null {
  const terminal = target.closest(TERMINAL);
  if (terminal) return terminal.querySelector(TERMINAL_INPUT) as PageInput | null;
  for (let area: PageElement | null = target; area; area = area.parentElement) {
    // An area with tabs reaches beyond the content of the pane under the pointer.
    if (area.contains(source) || area.querySelector(TABS)) return null;
    const input = area.querySelector(CHAT_INPUT) as PageInput | null;
    if (input) return input.disabled || input.readOnly ? null : input;
  }
  return null;
}

let lastInput: PageElement | undefined;

/** Remembers which chat or terminal was used last. Returns the cleanup. */
export function trackInputs(): () => void {
  if (!web) return () => {};
  const listener = ({ target }: PageDragEvent) => {
    if (target.closest?.(INPUTS)) lastInput = target;
  };
  page.addEventListener("focusin", listener, true);
  return () => page.removeEventListener("focusin", listener, true);
}

/** Inserts text into the chat or terminal on screen, the last used one first. */
export function textInserter(): ((text: string) => void) | undefined {
  if (!web) return undefined;
  const inputs = [...page.document.querySelectorAll(INPUTS)].filter(
    (input) =>
      !input.disabled &&
      !input.readOnly &&
      // The input of a terminal is always invisible, so what counts is the area around it.
      input
        .closest(INPUT_AREAS)
        ?.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
  );
  const input = inputs.find((candidate) => candidate === lastInput) ?? inputs[0];
  return input && ((text) => insertText(input, text));
}

function insertText(input: PageInput, text: string): void {
  input.focus();
  if (!input.matches(TERMINAL_INPUT)) {
    // Inserts at the cursor, can be undone, and reaches React like typing does.
    input.ownerDocument.execCommand("insertText", false, text);
    return;
  }
  const clipboardData = new page.DataTransfer();
  clipboardData.setData("text/plain", text);
  input.dispatchEvent(
    new page.ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
  );
}

/** Set while something from this tree is dragged, which can look like files to the browser too. */
let isOwnDrag = false;

const isExternal = (event: DragEventLike) =>
  !isOwnDrag && event.dataTransfer.types.includes("Files");

/** Must run during the event. The browser clears the data right after it. */
function readDropped(data: DroppedData): DroppedItem[] {
  // Text comes as an item as well, but has no entry.
  const entries = [...data.items].flatMap((item) => item.webkitGetAsEntry?.() ?? []);
  const files = [...data.files];
  return readFiles(files, entries.length === files.length ? entries : []);
}

function readFiles(files: NamedFile[], entries: DroppedEntry[] = []): DroppedItem[] {
  const pathOf = web?.paseoDesktop?.webUtils?.getPathForFile;
  return files.map((file, index) => {
    const entry = entries[index];
    return {
      name: file.name,
      source: pathOf?.(file) || null,
      read: (visit) =>
        entry ? readEntry(entry, entry.name, visit) : visit(file.name, file as Blob),
    };
  });
}

async function readEntry(
  entry: DroppedEntry,
  path: string,
  visit: (path: string, file: Blob | null) => Promise<void>,
): Promise<void> {
  if (!entry.isDirectory) {
    return visit(path, await new Promise<Blob>((done, failed) => entry.file(done, failed)));
  }
  await visit(path, null);
  const reader = entry.createReader();
  for (;;) {
    // Each call returns only some of the entries.
    const children = await new Promise<DroppedEntry[]>((done, failed) =>
      reader.readEntries(done, failed),
    );
    if (children.length === 0) return;
    for (const child of children) await readEntry(child, `${path}/${child.name}`, visit);
  }
}

function endedOutside(event: DragEventLike): boolean {
  if (!web || event.dataTransfer.dropEffect !== "none") return false;
  const [x, y] = [event.screenX - web.screenX, event.screenY - web.screenY];
  return x < 0 || y < 0 || x > web.outerWidth || y > web.outerHeight;
}

/**
 * Reports a paste while the view has the focus, with the files on the system clipboard. The event
 * itself goes to where text was last selected, so it has to be caught for the whole page.
 */
export function attachPaste(
  view: unknown,
  paste: (items: DroppedItem[]) => void,
): (() => void) | undefined {
  if (!web || !view) return undefined;
  const target = globalThis as unknown as {
    document: { activeElement: unknown };
    addEventListener(type: "paste", listener: (event: PasteEvent) => void, capture: true): void;
    removeEventListener(type: "paste", listener: (event: PasteEvent) => void, capture: true): void;
  };
  const listener = (event: PasteEvent) => {
    if (target.document.activeElement !== view) return;
    event.preventDefault();
    event.stopPropagation();
    paste(event.clipboardData ? readDropped(event.clipboardData) : []);
  };
  target.addEventListener("paste", listener, true);
  return () => target.removeEventListener("paste", listener, true);
}

interface PasteEvent {
  clipboardData: DroppedData | null;
  preventDefault(): void;
  stopPropagation(): void;
}

/** Makes a view draggable and a place to drop on. Returns the cleanup. */
export function attachDrag(view: unknown, handlers: () => DragHandlers): (() => void) | undefined {
  if (!web || !view) return undefined;
  const element = view as DragElement;
  let isTouch = false;
  const listeners: Record<string, (event: DragEventLike) => void> = {
    pointerdown(event) {
      isOwnDrag = false;
      isTouch = event.pointerType === "touch";
      // A finger mostly scrolls, and there is no window beside this one to drag to.
      if (event.button === 0 && !isTouch) handlers().press?.();
    },
    // A drag cancels the pointer instead.
    pointerup() {
      handlers().release?.();
    },
    dragstart(event) {
      // Holding a finger on a row is for its menu.
      if (isTouch) return event.preventDefault();
      const started = handlers().start?.();
      if (!started) return;
      const { text, file } = started;
      isOwnDrag = true;
      event.stopPropagation();
      event.dataTransfer.effectAllowed = "copyMove";
      if (file) {
        // The browser saves the address under the name wherever the system takes files.
        const download = `application/octet-stream:${file.name}:${file.url}`;
        event.dataTransfer.setData("DownloadURL", download);
        event.dataTransfer.setData("text/plain", text);
      } else {
        // With text alone, a file manager would save a file with the path in it.
        event.dataTransfer.setData("application/x-files-plus", text);
      }
      acceptOutside(element, text);
    },
    dragover(event) {
      const effect = handlers().over({ external: isExternal(event), copy: event.altKey });
      if (!effect) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = effect;
    },
    drop(event) {
      event.preventDefault();
      event.stopPropagation();
      handlers().drop(event.altKey, isExternal(event) ? readDropped(event.dataTransfer) : null);
    },
    dragend(event) {
      isOwnDrag = false;
      stopOutside?.();
      handlers().end(endedOutside(event));
    },
    // Paseo offers to attach files that enter its panes, and counts what enters and leaves them.
    // Here a drop goes into the tree instead. The rows leave this to the tree around them.
    dragenter(event) {
      if (!element.draggable && isExternal(event)) event.stopPropagation();
    },
    dragleave(event) {
      if (element.draggable) return;
      const hasLeft = !element.contains(event.relatedTarget);
      if (!isExternal(event)) {
        if (hasLeft) handlers().leave?.();
        return;
      }
      event.stopPropagation();
      // A drag from outside does not report its end.
      if (hasLeft) handlers().end();
    },
  };
  element.draggable = handlers().start !== undefined;
  for (const [type, listener] of Object.entries(listeners))
    element.addEventListener(type, listener);
  return () => {
    for (const [type, listener] of Object.entries(listeners)) {
      element.removeEventListener(type, listener);
    }
  };
}
