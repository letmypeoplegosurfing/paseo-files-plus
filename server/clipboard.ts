import { execCommand } from "@getpaseo/plugin/server";

// Browsers cannot put files on the system clipboard, and read them only during Command+V. On a Mac,
// the system's own scripting can do both. Elsewhere the tree keeps its clipboard to itself.

export const hasClipboard = process.platform === "darwin";

const READ = `ObjC.import("AppKit");
const urls = $.NSPasteboard.generalPasteboard.readObjectsForClassesOptions(
  $([$.NSURL.class]), $({ NSPasteboardURLReadingFileURLsOnlyKey: true }));
JSON.stringify(urls.isNil() ? [] : urls.js.map((url) => url.path.js));`;

const WRITE = `ObjC.import("AppKit");
function run(paths) {
  const board = $.NSPasteboard.generalPasteboard;
  board.clearContents;
  if (paths.length > 0) board.writeObjects($(paths.map((path) => $.NSURL.fileURLWithPath(path))));
}`;

/** Full paths of the files that were copied in the file manager. */
export async function readClipboardFiles(): Promise<string[]> {
  if (!hasClipboard) return [];
  const { stdout } = await execCommand("osascript", ["-l", "JavaScript", "-e", READ]);
  return JSON.parse(stdout) as string[];
}

export async function writeClipboardFiles(paths: string[]): Promise<void> {
  if (!hasClipboard) return;
  await execCommand("osascript", ["-l", "JavaScript", "-e", WRITE, ...paths]);
}

const OFFER = `ObjC.import("AppKit");
function run([text, ...paths]) {
  const board = $.NSPasteboard.generalPasteboard;
  if (ObjC.unwrap(board.stringForType($.NSPasteboardTypeString)) !== text) return "other";
  const items = paths.map((path, index) => {
    const item = $.NSPasteboardItem.alloc.init;
    item.setStringForType($.NSURL.fileURLWithPath(path).absoluteString, $.NSPasteboardTypeFileURL);
    if (index === 0) item.setStringForType(text, $.NSPasteboardTypeString);
    return item;
  });
  board.clearContents;
  board.writeObjects($(items));
  return "done";
}`;

/** Adds files to a text on the clipboard. Returns false if something else is there by now. */
export async function offerClipboardFiles(paths: string[], text: string): Promise<boolean> {
  const script = ["-l", "JavaScript", "-e", OFFER, text, ...paths];
  const { stdout } = await execCommand("osascript", script);
  return stdout.trim() === "done";
}
