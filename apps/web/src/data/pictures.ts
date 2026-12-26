import type { DocumentSummary } from "@freedomscan/schema";
import { IdbStore, type LocalStore } from "./store.ts";

/** Bump when small pictures are drawn in another way (size, quality): those that were kept are drawn anew. */
export const PICTURE_REV = 3;

/** Which picture of a document it is. A server says so, and that only the page counts; otherwise each version has its own. */
export const pictureName = (doc: DocumentSummary): string => `${doc.id}@${doc.thumbnailUrl ?? doc.versionNumber}`;

interface Kept {
  name: string;
  /** null: there is none to be had. */
  bytes: Uint8Array | null;
}

/**
 * The small pictures of a library on a server, from one visit to the next. They lie in the storage of the browser and
 * not among its loaded pages, because they show what the documents say: when somebody signs out, they go.
 */
export interface KeptPictures {
  /** undefined: not here. */
  get(doc: DocumentSummary): Promise<Uint8Array | null | undefined>;
  put(doc: DocumentSummary, picture: Uint8Array | null): Promise<void>;
  /** Those of documents that are gone go, too. */
  tidy(documents: readonly DocumentSummary[]): Promise<void>;
}

let browser: LocalStore | null = null;
/** Where this browser keeps things of a library that is on a server; null: it has no storage. */
export const keptStore = (): LocalStore | null => (typeof indexedDB === "undefined" ? null : (browser ??= new IdbStore("freedomscan-pictures")));

/** Goes up when somebody signs out: a picture that was still on its way then is not kept any more. */
let visit = 0;

/** Without a storage (private windows of some browsers) they are asked for again. */
export function keptPictures(store: LocalStore | null = keptStore()): KeptPictures {
  const mine = visit;
  return {
    async get(doc) {
      const kept = await store?.get<Kept>("thumbnails", doc.id).catch(() => undefined);
      return kept?.name === `${PICTURE_REV}:${pictureName(doc)}` ? kept.bytes : undefined;
    },
    async put(doc, bytes) {
      if (mine === visit) await store?.put<Kept>("thumbnails", doc.id, { name: `${PICTURE_REV}:${pictureName(doc)}`, bytes }).catch(() => undefined);
    },
    async tidy(documents) {
      const here = new Set(documents.map((d) => d.id));
      for (const id of (await store?.keys("thumbnails").catch(() => [])) ?? []) if (!here.has(id)) await store?.delete("thumbnails", id).catch(() => undefined);
    },
  };
}

export async function forgetPictures(store: LocalStore | null = keptStore()): Promise<void> {
  visit++;
  await store?.clear("thumbnails").catch(() => undefined);
}
