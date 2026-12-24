import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

// How files get out of Paseo to a place on the computer of the user. Files+ of the host on that
// computer puts them there. Another host's files come to it through the app, which is connected to
// both.

/** Whether it is one plain file, separate files and folders as frames, or an archive. */
const formatSchema = z.enum(["file", "items", "zip"]);

export type DropFormat = z.infer<typeof formatSchema>;

/** Random, and also the secret of the address, which so is known before the host is asked. */
const dropId = z.string().regex(/^[0-9a-f]{64}$/);

/** The address that a drag has to name when it starts. The id of the drop comes after it. */
export const dropAddressRpc = defineRpc({
  name: "drop.address",
  input: z.object({}),
  /** `hasClipboard` if it can put files on the clipboard. */
  output: z.object({ url: z.string(), hasClipboard: z.boolean() }),
});

/**
 * Offers content once. It is only fetched when it was dropped, and ending the subscription calls
 * everything off.
 */
export const offerDrop = defineSubscription({
  name: "drop.offer",
  input: z.object({
    id: dropId,
    to: z.discriminatedUnion("type", [
      z.object({
        type: z.literal("drag"),
        /** As the drag gives it to the system, see `dropName`. */
        fileName: z.string(),
        /** What is best. Without a way to do it, one file or an archive takes its place. */
        format: z.enum(["file", "items"]),
        isOneFile: z.boolean(),
      }),
      z.object({ type: z.literal("folder"), path: z.string() }),
      /** `text` is what the clipboard has to hold still, and keeps for places that take text. */
      z.object({ type: z.literal("clipboard"), text: z.string() }),
    ]),
    /** Entries on this host. Null if the client sends the content with the calls below. */
    own: z.object({ workspaceId: z.string(), paths: z.array(z.string()) }).nullable(),
  }),
  event: z.discriminatedUnion("type", [
    z.object({ type: z.literal("wanted"), format: formatSchema }),
    /** `paths` is where the separate items are now. */
    z.object({ type: z.literal("done"), format: formatSchema, paths: z.array(z.string()) }),
    z.object({ type: z.literal("failed"), message: z.string() }),
  ]),
});

export type DropTarget = z.infer<typeof offerDrop.input>["to"];
export type DropEvent = z.infer<typeof offerDrop.event>;

const drop = z.object({ id: dropId });

export const startDropRpc = defineRpc({
  name: "drop.start",
  /** The size of a plain file. */
  input: drop.extend({ size: z.number().nullable() }),
  output: z.object({}),
});

/** Takes the id and then the content, as Paseo sends bytes only on their own. */
export const writeDropRpc = defineRpc({
  name: "drop.write",
  input: z.instanceof(Uint8Array),
  output: z.object({}),
});

const ID_LENGTH = 64;

export function packDrop(id: string, content: Uint8Array): Uint8Array {
  const packed = new Uint8Array(ID_LENGTH + content.length);
  packed.set(new TextEncoder().encode(id));
  packed.set(content, ID_LENGTH);
  return packed;
}

export function unpackDrop(packed: Uint8Array): { id: string; content: Uint8Array } {
  return {
    id: new TextDecoder().decode(packed.subarray(0, ID_LENGTH)),
    content: packed.subarray(ID_LENGTH),
  };
}

/** Returns when everything is in its place. */
export const finishDropRpc = defineRpc({
  name: "drop.finish",
  input: drop,
  output: z.object({}),
});

/** A name that the browser hands on as it is. It would change others in ways of its own. */
export function dropName(name: string): string {
  return name.replace(/[\p{Cc}\p{Cf}"*/:<>?\\|]/gu, "_").replace(/^\.+|\.+$/g, "") || "file";
}
