import { z } from "zod";

// Files and folders as one stream of bytes, which any side can cut into pieces as it likes. Each
// frame is the lengths of its header and content, and then these two. Only the last frame, `end`,
// says that nothing is missing.

const frameSchema = z.object({
  /** `more` adds to the file before it. The content of a link is its target. */
  kind: z.enum(["directory", "file", "more", "link", "end"]),
  /** Starts with a folder for each item, as two of them can have the same name. */
  path: z.string(),
  /** Of files. */
  mode: z.number().optional(),
  modified: z.number().optional(),
});

export type FrameHeader = z.infer<typeof frameSchema>;

const LENGTHS = 8;
/** Guards against taking up memory for broken input. */
const MAX_HEADER = 64 * 1024;
const MAX_CONTENT = 16 * 1024 * 1024;

export function encodeFrame(header: FrameHeader, content: Uint8Array = new Uint8Array()): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(header));
  const frame = new Uint8Array(LENGTHS + text.length + content.length);
  const view = new DataView(frame.buffer);
  view.setUint32(0, text.length);
  view.setUint32(4, content.length);
  frame.set(text, LENGTHS);
  frame.set(content, LENGTHS + text.length);
  return frame;
}

/** Puts pieces back together to frames. */
export class FrameReader {
  private rest: Uint8Array = new Uint8Array();

  *read(piece: Uint8Array): Generator<{ header: FrameHeader; content: Uint8Array }> {
    let bytes = piece;
    if (this.rest.length > 0) {
      bytes = new Uint8Array(this.rest.length + piece.length);
      bytes.set(this.rest);
      bytes.set(piece, this.rest.length);
    }
    let start = 0;
    while (bytes.length - start >= LENGTHS) {
      const view = new DataView(bytes.buffer, bytes.byteOffset + start);
      const [header, content] = [view.getUint32(0), view.getUint32(4)];
      if (header > MAX_HEADER || content > MAX_CONTENT) throw new Error("The content is damaged");
      const end = start + LENGTHS + header + content;
      if (bytes.length < end) break;
      const text = new TextDecoder().decode(
        bytes.subarray(start + LENGTHS, start + LENGTHS + header),
      );
      yield {
        header: frameSchema.parse(JSON.parse(text)),
        content: bytes.subarray(start + LENGTHS + header, end),
      };
      start = end;
    }
    this.rest = bytes.slice(start);
  }
}
