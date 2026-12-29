import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { execCommand, spawnProcess } from "@getpaseo/plugin/server";
import type { App } from "../shared/files";

// Only a Mac tells which apps open a file. Windows has a dialog of its own for that, and on Linux
// there is only the default app.

/** `drawIn...` and not `TIFFRepresentation`: that one holds the icon in every size. */
const LIST = `ObjC.import("AppKit");
const SIZE = 32;
function run([path]) {
  const space = $.NSWorkspace.sharedWorkspace;
  const url = $.NSURL.fileURLWithPath(path);
  const iconOf = (app) => {
    const map = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
      null, SIZE, SIZE, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
    $.NSGraphicsContext.saveGraphicsState;
    $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(map));
    space.iconForFile(app.path).drawInRectFromRectOperationFraction(
      $.NSMakeRect(0, 0, SIZE, SIZE), $.NSZeroRect, $.NSCompositingOperationCopy, 1);
    $.NSGraphicsContext.restoreGraphicsState;
    const png = map.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $());
    return "data:image/png;base64," + png.base64EncodedStringWithOptions(0).js;
  };
  const first = space.URLForApplicationToOpenURL(url);
  const firstPath = first.isNil() ? null : first.path.js;
  return JSON.stringify(space.URLsForApplicationsToOpenURL(url).js.map((app) => ({
    path: app.path.js,
    name: $.NSFileManager.defaultManager.displayNameAtPath(app.path).js.replace(/\\.app$/, ""),
    icon: iconOf(app),
    isDefault: app.path.js === firstPath,
  })));
}`;

/** The tree can already show items there. */
const FINDER = "/System/Library/CoreServices/Finder.app";

/** The apps that can open an item: the default one, then the others by name. */
export async function appsFor(item: string): Promise<App[]> {
  if (process.platform !== "darwin") return [];
  const script = ["-l", "JavaScript", "-e", LIST, await realpath(item)];
  const { stdout } = await execCommand("osascript", script);
  return (JSON.parse(stdout) as App[])
    .filter((app) => app.path !== FINDER)
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
}

/** Opens an item in an app, in the default one, or in one that the user picks in Windows' dialog. */
export async function openInApp(item: string, app: string | null, pick: boolean): Promise<void> {
  // Tells about an item that is gone, which the programs below do not all do.
  await stat(item);
  if (process.platform === "darwin") {
    if (app !== null && (!path.isAbsolute(app) || !app.endsWith(".app"))) {
      throw new Error(`${app} is not an app`);
    }
    await execCommand("open", app === null ? [item] : ["-a", app, item]);
  } else if (process.platform === "win32") {
    if (pick) await start("rundll32.exe", ["shell32.dll,OpenAs_RunDLL", item]);
    else await start("explorer.exe", [item]);
  } else {
    await start("xdg-open", [item]);
  }
}

/** Starts a program that may stay open as long as the file. */
function start(command: string, args: readonly string[]): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawnProcess(command, [...args], { detached: true, stdio: "ignore" });
    child.once("error", fail);
    child.once("spawn", () => {
      child.unref();
      done();
    });
  });
}
