import { FrameReader } from "../shared/frames";
import type { PickedFile, PickedFolder } from "./web";

/** Writes files and folders into a folder that the user picked in the browser. */
export class FolderWriter {
  private readonly frames = new FrameReader();
  /** The free names in the picked folder, by the folder of the item and its name. */
  private readonly names = new Map<string, string>();
  private readonly skipped: string[] = [];
  private file: { path: string; content: PickedFile } | null = null;
  private isComplete = false;

  constructor(private readonly folder: PickedFolder) {}

  async write(piece: Uint8Array): Promise<void> {
    for (const { header, content } of this.frames.read(piece)) {
      const { kind, path } = header;
      if (kind === "more") {
        // Of a file that was left out, the content is too.
        if (this.file?.path === path) await this.file.content.write(content.slice());
        continue;
      }
      await this.closeFile();
      if (kind === "end") this.isComplete = true;
      else if (kind === "link") this.skipped.push(path.split("/").at(-1) ?? path);
      else await this.create(path, kind);
    }
  }

  /** Returns the names of what the browser cannot write, such as links. */
  async finish(): Promise<{ skipped: string[] }> {
    if (!this.isComplete) throw new Error("The transfer is not complete");
    return { skipped: this.skipped };
  }

  /** Removes what was written so far. */
  async undo(): Promise<void> {
    await this.file?.content.abort().catch(() => {});
    for (const name of this.names.values()) {
      await this.folder.removeEntry(name, { recursive: true }).catch(() => {});
    }
  }

  private async create(path: string, kind: "file" | "directory"): Promise<void> {
    const [index, item, ...inner] = path.split("/");
    const key = `${index}/${item}`;
    const name = this.names.get(key) ?? (await freeName(this.folder, item, kind));
    const steps = [name, ...inner];
    const last = steps.pop() ?? name;
    let parent = this.folder;
    try {
      for (const step of steps) parent = await parent.getDirectoryHandle(step, { create: true });
      if (kind === "directory") {
        await parent.getDirectoryHandle(last, { create: true });
      } else {
        const file = await parent.getFileHandle(last, { create: true });
        this.names.set(key, name);
        this.file = { path, content: await file.createWritable() };
      }
      this.names.set(key, name);
    } catch (error) {
      // Browsers refuse some names.
      if (!(error instanceof TypeError)) throw error;
      this.skipped.push(last);
    }
  }

  /** The content only gets to the file now. */
  private async closeFile(): Promise<void> {
    const { file } = this;
    this.file = null;
    await file?.content.close();
  }
}

/** A name such as `report copy.md` if the first one is taken. */
async function freeName(
  folder: PickedFolder,
  wanted: string,
  kind: "file" | "directory",
): Promise<string> {
  const dot = kind === "file" ? wanted.lastIndexOf(".") : -1;
  const [base, extension] = dot > 0 ? [wanted.slice(0, dot), wanted.slice(dot)] : [wanted, ""];
  for (let copy = 0; ; copy += 1) {
    const name = copy === 0 ? wanted : `${base} copy${copy === 1 ? "" : ` ${copy}`}${extension}`;
    try {
      await folder.getFileHandle(name);
    } catch (error) {
      // Here a folder has the name. Any other problem comes up again when the file is created.
      if ((error as Error).name !== "TypeMismatchError") return name;
    }
  }
}
