import { Platform } from "react-native";

// Everything that needs a browser or Paseo's desktop shell. On phones each export does nothing.

interface OpenTarget {
  id: string;
  label: string;
  kind: "editor" | "file-manager";
}

/** The parts of the desktop app's bridge used here. Not a public API, so every part may be absent. */
interface DesktopBridge {
  invoke?(command: string): Promise<unknown>;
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

interface WebGlobals {
  paseoDesktop?: DesktopBridge;
  localStorage: { getItem(key: string): string | null };
  document: {
    createElement(tag: "a"): DownloadLink;
    body: { appendChild(node: DownloadLink): void };
  };
}

const web = Platform.OS === "web" ? (globalThis as unknown as WebGlobals) : null;

export interface DesktopActions {
  fileManager: { label: string; reveal(root: string, path: string): Promise<void> } | null;
  editor: { label: string; openFolder(path: string): Promise<void> } | null;
}

/** Null unless this is the desktop app on the same computer as the host that owns the files. */
export async function loadDesktopActions(input: {
  hostId: string;
  projectId: string | null;
}): Promise<DesktopActions | null> {
  const bridge = web?.paseoDesktop;
  const listTargets = bridge?.editor?.listTargets;
  const openTarget = bridge?.editor?.openTarget;
  if (!bridge?.invoke || !listTargets || !openTarget) return null;
  const status = (await bridge.invoke("desktop_daemon_status")) as { serverId?: string } | null;
  if (status?.serverId !== input.hostId) return null;

  const targets = await listTargets();
  const fileManager = targets.find((target) => target.kind === "file-manager");
  const editors = targets.filter((target) => target.kind === "editor");
  const preferred = preferredEditorId(input);
  const editor = editors.find((target) => target.id === preferred) ?? editors[0];
  return {
    fileManager: fileManager
      ? {
          label: fileManager.label,
          reveal: (root, path) =>
            openTarget({ editorId: fileManager.id, workspacePath: root, filePath: path }),
        }
      : null,
    editor: editor
      ? {
          label: editor.label,
          openFolder: (path) => openTarget({ editorId: editor.id, workspacePath: path }),
        }
      : null,
  };
}

/** The editor picked in Paseo's own "Open in" button: per project, else the last one picked. */
function preferredEditorId(input: { hostId: string; projectId: string | null }): string | null {
  const key = "@paseo:preferred-editor";
  const projectKey = `${key}:${JSON.stringify([input.hostId, input.projectId])}`;
  return web?.localStorage.getItem(projectKey) ?? web?.localStorage.getItem(key) ?? null;
}

export const canDownload = web !== null;

export function saveFile(bytes: Uint8Array, fileName: string): void {
  if (!web) return;
  // React Native types its own `Blob`, which takes no bytes. This runs with the browser one.
  const url = URL.createObjectURL(new Blob([bytes as unknown as Blob]));
  const link = web.document.createElement("a");
  link.href = url;
  link.download = fileName;
  web.document.body.appendChild(link);
  link.click();
  link.remove();
  // The browser may still be reading the blob while its save prompt is open.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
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
  shift: boolean;
}

/** Props that report key presses. `press` returns whether it used the key. */
export function onKeys(press: (key: KeyPress) => boolean): object {
  if (!web) return {};
  return {
    onKeyDown(event: {
      key: string;
      metaKey: boolean;
      ctrlKey: boolean;
      shiftKey: boolean;
      altKey: boolean;
      preventDefault(): void;
      stopPropagation(): void;
    }) {
      if (event.altKey) return;
      const command = event.metaKey || event.ctrlKey;
      if (!press({ key: event.key, command, shift: event.shiftKey })) return;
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

interface DragEventLike {
  altKey: boolean;
  dataTransfer: { effectAllowed: string; dropEffect: string; setData(t: string, v: string): void };
  preventDefault(): void;
  stopPropagation(): void;
}

interface DragElement {
  draggable: boolean;
  addEventListener(type: string, listener: (event: DragEventLike) => void): void;
  removeEventListener(type: string, listener: (event: DragEventLike) => void): void;
}

export interface DragHandlers {
  /** What a drop outside the tree inserts. Leave out for a place that only takes drops. */
  start?(): string;
  /** Returns whether a drop is possible here. */
  over(): boolean;
  drop(copy: boolean): void;
  end(): void;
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

/** Makes a view draggable and a place to drop on. Returns the cleanup. */
export function attachDrag(view: unknown, handlers: () => DragHandlers): (() => void) | undefined {
  if (!web || !view) return undefined;
  const element = view as DragElement;
  const listeners: Record<string, (event: DragEventLike) => void> = {
    dragstart(event) {
      const text = handlers().start?.();
      if (text === undefined) return;
      event.stopPropagation();
      event.dataTransfer.effectAllowed = "copyMove";
      event.dataTransfer.setData("text/plain", text);
      acceptOutside(element, text);
    },
    dragover(event) {
      if (!handlers().over()) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = event.altKey ? "copy" : "move";
    },
    drop(event) {
      event.preventDefault();
      event.stopPropagation();
      handlers().drop(event.altKey);
    },
    dragend() {
      stopOutside?.();
      handlers().end();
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
