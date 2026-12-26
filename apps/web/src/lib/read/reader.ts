/**
 * This tab's text reader (@freedomscan/ocr-web). The networks come from our own site, once, when
 * somebody asks for them, and stay in the browser; what is read never leaves it.
 */
import type { DocPage, RgbaImage } from "@freedomscan/ocr";
import { canRead, createWebReader, downloadSize, missingSize, type ReadPageOptions, removeStored, type WebReader } from "@freedomscan/ocr-web";
import files from "virtual:freedomscan-reader";
import scripts from "virtual:freedomscan-scripts";
import { netState, type NetState } from "./netState.ts";
import { scriptsHere } from "./scripts.ts";

export type ReaderState = NetState;

const state = netState(async () => {
  if (!files || !canRead()) return { kind: "none" };
  const bytes = await missingSize(files);
  return bytes ? { kind: "missing", bytes } : { kind: "stored", bytes: downloadSize(files) };
});
export const readerState = state.get;
export const useReaderState = state.use;

let reader: WebReader | null = null;
const theReader = (): WebReader => {
  if (!files) throw new Error("no text recognition in this build");
  return (reader ??= createWebReader({ files, scripts: scripts ?? {} }));
};

/** Fetches what is missing (`onProgress` 0..1) and starts the workers. */
export async function prepareReader(opts: { signal?: AbortSignal; onProgress?: (done: number) => void } = {}): Promise<void> {
  await theReader().prepare(opts);
  state.set({ kind: "stored", bytes: downloadSize(files!) });
}

/** The picture's pixels go to the worker and are empty afterwards. Every line is read by the reader that knows its script, of those that are here. */
export const readPicture = async (page: RgbaImage, opts: ReadPageOptions = {}): Promise<DocPage> => theReader().read(page, { scripts: await scriptsHere(), ...opts });

/** Frees the space. */
export async function forgetReader(): Promise<void> {
  reader?.rest();
  await removeStored();
  if (files) state.set({ kind: "missing", bytes: downloadSize(files) });
}
