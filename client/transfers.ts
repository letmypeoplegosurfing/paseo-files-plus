import { useRpc } from "@getpaseo/plugin/client";
import {
  CHUNK_BYTES,
  type Entry,
  finishUploadRpc,
  packUpload,
  readExportRpc,
  startExportRpc,
  startUploadRpc,
  stopExportRpc,
  stopUploadRpc,
  type UploadHeader,
  writeUploadRpc,
} from "../shared/files";
import type { DropFormat } from "../shared/drops";
import { FolderWriter } from "./folder-writer";
import type { Helper } from "./helpers";
import { bytesOf, type DroppedItem, type PickedFolder, toBlob } from "./web";

/** Bytes so far, and in total if that is known. */
export type OnProgress = (done: number, total: number | null) => void;

interface TransferOptions {
  signal: AbortSignal;
  onProgress?: OnProgress;
}

interface DownloadOptions extends TransferOptions {
  /** Fails when there is more. */
  limit?: number;
}

/** For downloads that go on without being asked for. */
export class TooLarge extends Error {}

function stopIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new Error("Stopped");
}

/** Moves content between this device and the host, piece by piece over Paseo's own connection. */
export function useTransfers(workspaceId: string) {
  const startExport = useRpc(startExportRpc);
  const readExport = useRpc(readExportRpc);
  const stopExport = useRpc(stopExportRpc);
  const startUpload = useRpc(startUploadRpc);
  const writeUpload = useRpc(writeUploadRpc);
  const finishUpload = useRpc(finishUploadRpc);
  const stopUpload = useRpc(stopUploadRpc);

  /** Reads the content piece by piece, and the next one while the last is dealt with. */
  const read = async (
    input: { paths: string[]; asFrames?: boolean },
    { signal, onProgress, limit = Infinity }: DownloadOptions,
    onStart: (size: number | null) => unknown,
    onPiece: (piece: Uint8Array) => unknown,
  ): Promise<void> => {
    const { id, size } = await startExport({ workspaceId, ...input });
    let done = 0;
    try {
      if (size !== null && size > limit) throw new TooLarge();
      await onStart(size);
      for (let next = readExport({ id }); ; ) {
        const piece = await next;
        stopIfAborted(signal);
        if (piece.length === 0) return;
        done += piece.length;
        if (done > limit) throw new TooLarge();
        next = readExport({ id });
        // It is only looked at after this piece.
        next.catch(() => {});
        await onPiece(piece);
        onProgress?.(done, size);
      }
    } catch (error) {
      void stopExport({ id }).catch(() => {});
      throw error;
    }
  };

  return {
    async download(paths: string[], options: DownloadOptions): Promise<Blob> {
      const parts: Uint8Array[] = [];
      await read({ paths }, options, () => {}, (piece) => parts.push(piece));
      return toBlob(parts);
    },

    /** Sends the content to this computer. See `helpers.ts`. */
    async relay(
      { helper, id, paths, format }: { helper: Helper; id: string; paths: string[]; format: DropFormat },
      options: DownloadOptions,
    ): Promise<true> {
      await read(
        { paths, asFrames: format === "items" },
        options,
        (size) => helper.start(id, size),
        (piece) => helper.write(id, piece),
      );
      await helper.finish(id);
      return true;
    },

    /** Writes the files into a folder that the browser may write to. */
    async downloadInto(
      folder: PickedFolder,
      paths: string[],
      options: DownloadOptions,
    ): Promise<{ skipped: string[] }> {
      const writer = new FolderWriter(folder);
      try {
        await read({ paths, asFrames: true }, options, () => {}, (piece) => writer.write(piece));
        return await writer.finish();
      } catch (error) {
        await writer.undo();
        throw error;
      }
    },

    async upload(
      items: DroppedItem[],
      to: string,
      { signal, onProgress }: TransferOptions,
    ): Promise<Entry[]> {
      const { id } = await startUpload({});
      let done = 0;
      const write = async (header: Omit<UploadHeader, "id">, content: Uint8Array) => {
        stopIfAborted(signal);
        await writeUpload(packUpload({ id, ...header }, content));
        done += content.length;
        onProgress?.(done, null);
      };
      try {
        for (const [index, item] of items.entries()) {
          await item.read(async (name, file) => {
            const path = `${index}/${name}`;
            if (!file) return write({ path, kind: "directory" }, new Uint8Array());
            // An empty file needs one message too.
            for (let start = 0; start === 0 || start < file.size; start += CHUNK_BYTES) {
              const content = await bytesOf(file.slice(start, start + CHUNK_BYTES));
              await write({ path, kind: start === 0 ? "file" : "more" }, content);
            }
          });
        }
        stopIfAborted(signal);
        return (await finishUpload({ id, workspaceId, to })).entries;
      } catch (error) {
        void stopUpload({ id }).catch(() => {});
        throw error;
      }
    },
  };
}
