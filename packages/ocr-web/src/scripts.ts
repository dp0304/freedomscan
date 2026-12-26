/**
 * Readers for the scripts that the one for every page doesn't know: Korean, Cyrillic, Thai, Arabic, Greek,
 * Devanagari (`@freedomscan/ocr/scripts`). One file each, 7 to 8 MB on the way. A page says which one it
 * lacks (`DocPage.wants`); ask, fetch it, and read that page again.
 */
import type { ScriptId } from "@freedomscan/ocr/scripts";
import type { JobOptions } from "./crew.ts";
import { keptIn, loadFiles, removeStored, type StoredFile } from "./store.ts";

export { isScriptId, SCRIPT_IDS, type ScriptId, scriptOf } from "@freedomscan/ocr/scripts";

/** Those a site has (`virtual:freedomscan-scripts`). */
export type ScriptFiles = Partial<Record<ScriptId, StoredFile>>;

/** Their own cache: they are freed by themselves. */
const CACHE = "freedomscan-scripts";

/** (A worker's own address is another one than the page's: hand it complete ones.) */
export const withAddress = (files: ScriptFiles): ScriptFiles =>
  Object.fromEntries((Object.entries(files) as [ScriptId, StoredFile][]).map(([id, f]) => [id, { ...f, url: new URL(f.url, globalThis.location?.href).href }]));

/** Those in this browser, ready without a network. (null: it keeps nothing, on an address without https.) */
export async function storedScripts(files: ScriptFiles): Promise<ScriptId[] | null> {
  if (typeof caches === "undefined") return null;
  const here = new Set(await keptIn(CACHE));
  return (Object.entries(withAddress(files)) as [ScriptId, StoredFile][]).flatMap(([id, f]) => (here.has(f.url) ? [id] : []));
}

/** The file of one, from the browser or from the site; it stays from then on. */
export async function loadScript(id: ScriptId, files: ScriptFiles, opts: JobOptions = {}): Promise<Uint8Array> {
  const file = withAddress(files)[id];
  if (!file) throw new Error(`reader: this site has no reader for ${id}`);
  return (await loadFiles({ [id]: file }, { ...opts, cache: CACHE }))[id]!;
}

/** Frees the space of all of them. */
export const removeScripts = (): Promise<void> => removeStored(CACHE);
