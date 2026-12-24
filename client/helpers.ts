import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  type DropEvent,
  dropAddressRpc,
  type DropFormat,
  type DropTarget,
  finishDropRpc,
  offerDrop,
  packDrop,
  startDropRpc,
  writeDropRpc,
} from "../shared/drops";
import { localHostId, randomId } from "./web";

// Only a program on the computer of the user can put files where they drop them. The app runs the
// Files+ of every connected host in one page. So the one of the host on this computer can help all
// others, whichever way they are connected.

type Client = Pick<PluginClientContext, "rpc" | "subscribe"> & { hostId(): Promise<string> };

const shared = globalThis as unknown as Record<symbol, Set<Client> | undefined>;
/** The number goes up when an older Files+ would not understand the calls of a newer one. */
const KEY = Symbol.for("paseo-files-plus/helpers/1");

/** Lets Files+ of other hosts find this one. Returns the cleanup. */
export function registerHelper({ paseo, rpc, subscribe }: PluginClientContext): () => void {
  let id: string | undefined;
  const client: Client = {
    rpc,
    subscribe,
    hostId: async () => (id ??= (await paseo.hosts.list()).self.serverId),
  };
  const clients = (shared[KEY] ??= new Set());
  clients.add(client);
  return () => void clients.delete(client);
}

type Done = Extract<DropEvent, { type: "done" }>;

export interface Delivery {
  /** For a drag. */
  url: string;
  /** Null if it was cancelled. */
  result: Promise<Done | null>;
  /** Whether it was dropped. */
  isWanted(): boolean;
  /** Also stops what is going on, and removes what is there so far. */
  cancel(): void;
}

export interface Helper {
  hasClipboard: boolean;
  deliver(input: {
    to: DropTarget;
    /** Set if the entries are on this computer. */
    own: { workspaceId: string; paths: string[] } | null;
    /** Sends entries of another one. Returns false if the user stopped it. */
    send(id: string, format: DropFormat): Promise<boolean>;
  }): Delivery;
  start(id: string, size: number | null): Promise<unknown>;
  write(id: string, content: Uint8Array): Promise<unknown>;
  finish(id: string): Promise<unknown>;
}

/** Files+ of the host on this computer. Null in a browser, on a phone, or if it is not there. */
export async function findHelper(): Promise<Helper | null> {
  const localId = await localHostId();
  if (!localId) return null;
  for (const client of shared[KEY] ?? []) {
    if ((await client.hostId().catch(() => null)) === localId) return helperFrom(client);
  }
  return null;
}

async function helperFrom({ rpc, subscribe }: Client): Promise<Helper> {
  const { url, hasClipboard } = await rpc(dropAddressRpc, {});
  return {
    hasClipboard,
    deliver({ to, own, send }) {
      const id = randomId();
      const { signal, abort } = abortable();
      let isWanted = false;
      const result = new Promise<Done | null>((resolve, reject) => {
        const fail = (error: Error) => {
          reject(error);
          abort();
        };
        signal.addEventListener("abort", () => resolve(null));
        const onEvent = (event: DropEvent) => {
          if (event.type === "failed") return fail(new Error(event.message));
          if (event.type === "done") {
            resolve(event);
            return abort();
          }
          isWanted = true;
          if (!own) send(id, event.format).then((isSent) => isSent || abort(), fail);
        };
        const { ready } = subscribe(offerDrop, { id, to, own }, onEvent, {
          signal,
          onClosed: ({ error }) => fail(error ?? new Error("The transfer has ended")),
        });
        ready.catch(fail);
      });
      return { url: `${url}/${id}`, result, isWanted: () => isWanted, cancel: abort };
    },
    start: (id, size) => rpc(startDropRpc, { id, size }),
    write: (id, content) => rpc(writeDropRpc, packDrop(id, content)),
    finish: (id) => rpc(finishDropRpc, { id }),
  };
}

function abortable() {
  const controller = new AbortController();
  return { signal: controller.signal, abort: () => controller.abort() };
}
