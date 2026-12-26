/**
 * The networks, once asked for, stay in the browser's cache: they are fetched one time and work
 * offline from then on. They come from the site itself. Pages without a secure address (a NAS on
 * http://) have no such cache; there the browser's ordinary one has to do.
 */
export interface StoredFile {
  url: string;
  /** Bytes on the way (packed) and in use. */
  download: number;
  bytes: number;
  sha256: string;
}

/** For reading text: about 29 MB. */
export type ReaderFiles = Record<"detector" | "recognizer" | "wasm", StoredFile>;
/** For telling writing from print: about 5 MB, and the WebAssembly is the reader's. */
export type WritingFiles = Record<"handwriting" | "wasm", StoredFile>;
/** For reading formulas: about 31 MB, and the WebAssembly is the reader's. The graph finds its weights in the other three. */
export type FormulaFiles = Record<"formulaGraph" | "formulaEncoder" | "formulaDecoder" | "formulaPast" | "wasm", StoredFile>;
type Files = Record<string, StoredFile>;

const CACHE = "freedomscan-reader";
const cacheOf = async (name: string): Promise<Cache | null> => {
  try {
    return typeof caches === "undefined" ? null : await caches.open(name);
  } catch {
    return null; // storage switched off, private window
  }
};

export const downloadSize = (files: Files): number => Object.values(files).reduce((n, f) => n + f.download, 0);

/** Bytes that have to be fetched before the first use. 0: everything is here already. */
export async function missingSize(files: Files, name = CACHE): Promise<number> {
  const cache = await cacheOf(name);
  if (!cache) return downloadSize(files);
  const sizes = await Promise.all(Object.values(files).map(async (f) => ((await cache.match(f.url)) ? 0 : f.download)));
  return sizes.reduce((a, b) => a + b, 0);
}

/** Frees the space. */
export async function removeStored(name = CACHE): Promise<void> {
  if (typeof caches !== "undefined") await caches.delete(name).catch(() => false);
}

/** The addresses of what is in a cache. */
export const keptIn = async (name: string): Promise<string[]> => ((await (await cacheOf(name))?.keys()) ?? []).map((r) => r.url);

/** Everything else in it goes. */
export async function keepOnly(urls: Iterable<string>, name: string): Promise<void> {
  const cache = await cacheOf(name);
  const mine = new Set(urls);
  for (const { url } of (await cache?.keys()) ?? []) if (!mine.has(url)) await cache!.delete(url);
}

const isPacked = (b: Uint8Array): boolean => b[0] === 0x1f && b[1] === 0x8b;

/** Servers that see a packed file may announce it as such, and then the browser has unpacked it already. */
export async function unpack(bytes: Uint8Array): Promise<Uint8Array> {
  if (!isPacked(bytes)) return bytes;
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function checked(f: StoredFile, bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes.length !== f.bytes) throw new Error(`reader: ${f.url} has ${bytes.length} bytes, not ${f.bytes}`);
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
    if ([...sum].map((b) => b.toString(16).padStart(2, "0")).join("") !== f.sha256) throw new Error(`reader: ${f.url} is damaged`);
  }
  return bytes;
}

async function download(f: StoredFile, signal: AbortSignal | undefined, onBytes: (n: number) => void): Promise<Uint8Array> {
  const res = await fetch(f.url, { ...(signal ? { signal } : {}) });
  if (!res.ok) throw new Error(`reader: ${f.url}: HTTP ${res.status}`);
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const parts: Uint8Array[] = [];
  let size = 0;
  const from = res.body.getReader();
  for (;;) {
    const { done, value } = await from.read();
    if (done) break;
    parts.push(value);
    size += value.length;
    onBytes(value.length);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const nameOf = (url: string): string => url.slice(url.lastIndexOf("/") + 1);
/** `detector.1a2b3c4d.bin` → `detector` */
const stemOf = (url: string): string => nameOf(url).replace(/\.[0-9a-f]{8}\.bin$/, "");

/** An update of the site brought other files: the ones they replace take room for nothing. */
async function sweep(cache: Cache, files: Files): Promise<void> {
  const now = new Map(Object.values(files).map((f) => [stemOf(f.url), nameOf(f.url)]));
  for (const { url } of await cache.keys()) {
    const mine = now.get(stemOf(url));
    if (mine && mine !== nameOf(url)) await cache.delete(url);
  }
}

/** The files, from the cache or from the site. `onProgress` tells 0..1 of what has to be fetched. `cache`: another one than the reader's. */
export async function loadFiles<Id extends string>(files: Record<Id, StoredFile>, opts: { signal?: AbortSignal; onProgress?: (done: number) => void; cache?: string } = {}): Promise<Record<Id, Uint8Array>> {
  const cache = await cacheOf(opts.cache ?? CACHE);
  const ids = Object.keys(files) as Id[];
  const kept = await Promise.all(ids.map((id) => cache?.match(files[id].url)));
  const total = ids.reduce((n, id, i) => n + (kept[i] ? 0 : files[id].download), 0);
  let got = 0;
  const out = await Promise.all(
    ids.map(async (id, i) => {
      const f = files[id];
      const hit = kept[i];
      if (hit) {
        try {
          return await checked(f, await unpack(new Uint8Array(await hit.arrayBuffer())));
        } catch {
          await cache?.delete(f.url); // half a file, or another version's
        }
      }
      let mine = 0;
      const raw = await download(f, opts.signal, (n) => {
        mine += n;
        got += n;
        if (total > 0) opts.onProgress?.(Math.min(1, got / total));
      });
      const bytes = await checked(f, await unpack(raw));
      // Unpacked on the way: the counted bytes were more than announced.
      got += f.download - mine;
      await cache?.put(f.url, new Response(raw as BodyInit, { headers: { "content-type": "application/octet-stream" } })).catch(() => undefined); // no room left: works all the same
      return bytes;
    }),
  );
  if (cache && total > 0) await sweep(cache, files).catch(() => undefined);
  return Object.fromEntries(ids.map((id, i) => [id, out[i]!])) as Record<Id, Uint8Array>;
}
