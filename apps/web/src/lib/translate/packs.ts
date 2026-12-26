/**
 * This tab's translator (@freedomscan/ocr-web/translate). The language packs come from our own site, once,
 * when somebody asks for them, and stay in the browser; what is translated never leaves it.
 */
import { useEffect, useSyncExternalStore } from "react";
import { type Block, bytesOf, canRunNets, createWebTranslator, type Pack, removePacks, route as anyRoute, storedPacks, type TranslateBlocks, type Translated, type WebTranslator } from "@freedomscan/ocr-web/translate";
import files from "virtual:freedomscan-tongues";

export type { Block, Pack, Translated } from "@freedomscan/ocr-web/translate";

/** This site has language packs. */
export const hasPacks = files !== null;
/** This browser can run them. */
export const canTranslate = canRunNets;

/** What it takes from one language into the other; null: there is no way, or this site doesn't have the pack. */
export function route(from: string, to: string): Pack[] | null {
  const way = anyRoute(from, to);
  return way?.every((p) => files?.packs.includes(p)) ? way : null;
}

export const sizeOf = (packs: readonly Pack[]): number => packs.reduce((n, p) => n + bytesOf(p), 0);

/** The packs that are here; null until the browser's cache was looked through. */
let stored: readonly Pack[] | null = null;
let looking: Promise<readonly Pack[]> | null = null;
const listeners = new Set<() => void>();
const set = (next: readonly Pack[]): readonly Pack[] => {
  stored = next;
  for (const l of listeners) l();
  return next;
};
export function packsHere(): Promise<readonly Pack[]> {
  looking ??= (files ? storedPacks(files) : Promise.resolve([])).then((packs) => stored ?? set(packs));
  return stored ? Promise.resolve(stored) : looking;
}
export function usePacksHere(): readonly Pack[] | null {
  useEffect(() => void packsHere(), []);
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => stored,
  );
}

let translator: WebTranslator | null = null;
const theTranslator = (): WebTranslator => {
  if (!files) throw new Error("no language packs in this build");
  return (translator ??= createWebTranslator({ files }));
};

/** Fetches what is missing (`onProgress` 0..1) and opens the networks. */
export async function preparePacks(packs: readonly Pack[], opts: { signal?: AbortSignal; onProgress?: (done: number) => void } = {}): Promise<void> {
  await theTranslator().prepare(packs, opts);
  // (Without a cache for them, on an address without https, they last as long as the tab.)
  set([...new Set([...(stored ?? []), ...packs])]);
}
/** What most of these texts are in: "zh-Hant", "en"; null when nothing tells. */
export const tongueOf = (texts: readonly { text: string }[]): Promise<string | null> => theTranslator().tongue(texts);

export const translateBlocks = (blocks: readonly Block[], opts: Omit<TranslateBlocks, "packs">): Promise<Translated[]> =>
  theTranslator().translate(blocks, { ...opts, packs: route(opts.from ?? opts.likely ?? "en", opts.to) ?? [] });

/** Frees the space. */
export async function forgetPacks(): Promise<void> {
  translator?.rest();
  await removePacks();
  set([]);
}
