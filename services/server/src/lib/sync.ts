import * as sync from "@freedomscan/sync";
import type { StorageKind } from "@freedomscan/schema";
import { publicFetch } from "../util/public-net.ts";

export interface SyncLib {
  /** PDF file name of a document inside its folder: the same rule as the sync clients (`cloudDocPath`). */
  documentFileName(title: string): string;
  /** Whether two names can be one title: a phone's file has a number when another one has its name, and is cut when it is too long. */
  sameTitle(a: string, b: string): boolean;
  createZip(files: { path: string; bytes: Uint8Array }[]): Promise<Uint8Array>;
  /** Refuses archives that unpack to more than `maxTotalBytes` or hold more than `maxFiles`. */
  readZip(zip: Uint8Array, limits: { maxTotalBytes: number; maxFiles: number }): Promise<{ path: string; bytes: Uint8Array }[]>;
  /** Does a drive the user connects for remote access answer (§8.9.5)? */
  testConnection(kind: StorageKind, rootPath: string, credentials: Record<string, string>): Promise<boolean>;
}

/** What a drive says about a folder, or why it won't let anybody in. */
const MOST_SAID = 4 * 1024 * 1024;
const LONGEST_MS = 15_000;

/** Somebody else's program answers: it may neither talk for ever nor fill the memory. */
const brief =
  (ask: typeof fetch): typeof fetch =>
  async (input, init) => {
    const res = await ask(input, { ...init, signal: AbortSignal.timeout(LONGEST_MS) });
    const said: Uint8Array[] = [];
    let size = 0;
    for await (const piece of res.body ?? []) {
      size += piece.byteLength;
      if (size > MOST_SAID) throw new TypeError("The answer is too long.");
      said.push(piece);
    }
    return new Response(size ? Buffer.concat(said) : null, { status: res.status, statusText: res.statusText, headers: res.headers });
  };

/** `ownNetwork`: whether drives in the network of the server may be reached. At home that is the point; on a server for many it is a hole. */
export function createSyncLib({ ownNetwork }: { ownNetwork: boolean }): SyncLib {
  return {
    documentFileName(title) {
      const path = sync.cloudDocPath("", title);
      return path.slice(path.lastIndexOf("/") + 1);
    },
    sameTitle: sync.sameTitle,
    createZip: sync.createZip,
    readZip: sync.readZip,
    async testConnection(kind, rootPath, credentials) {
      try {
        await sync.createProvider({ kind, rootPath }, credentials, { fetch: brief(ownNetwork ? fetch : publicFetch), retries: 1, maxRetryAfterMs: 2000 }).stat(rootPath);
        return true;
      } catch {
        return false;
      }
    },
  };
}
