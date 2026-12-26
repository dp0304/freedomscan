/**
 * Telling what is written on a page from what is printed (@freedomscan/ocr-web). The network comes
 * from our own site, about 5 MB, the first time somebody takes the writing off a page, and stays in
 * the browser. Without it ink is judged by its colour and shape, and black pen stays.
 */
import type { HandwritingSegmentation, InkPlane } from "@freedomscan/imaging";
import { canRunNets, createWritingFinder, type WritingFinder } from "@freedomscan/ocr-web/writing";
import files from "virtual:freedomscan-writing";

let finder: WritingFinder | null = null;
let ready = false;

/** Fetches the network (`onProgress` 0..1, only when there is something to fetch) and starts it. false: this browser or this build can't, or the download failed. */
export async function prepareWriting(opts: { signal?: AbortSignal; onProgress?: (done: number) => void } = {}): Promise<boolean> {
  if (!files || !canRunNets()) return false;
  finder ??= createWritingFinder({ files });
  try {
    await finder.prepare(opts);
    return (ready = true);
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    return false;
  }
}

/** Null where nobody has prepared it. */
export const findWriting = async (ink: InkPlane): Promise<HandwritingSegmentation | null> => (ready ? finder!.find(ink).catch(() => null) : null);
