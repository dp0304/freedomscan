/**
 * Telling what is written on a page from what is printed (@freedomscan/ocr-web): a small network,
 * served by this site and run in a worker. About 5 MB the first time somebody takes the writing off
 * a page; after that the browser has it. Without it ink is judged by its colour and shape, and
 * black pen stays.
 */
import type { HandwritingSegmentation, InkPlane } from "@freedomscan/imaging";
import { canRunNets, createWritingFinder, type WritingFinder } from "@freedomscan/ocr-web/writing";
import files from "virtual:freedomscan-writing";

let finder: WritingFinder | null = null;

/** Fetches it (`onProgress` 0..1, only when there is something to fetch) and starts it. false: not in this browser, or the download failed. */
export async function prepareWriting(onProgress?: (done: number) => void): Promise<boolean> {
  if (!files || !canRunNets()) return false;
  finder ??= createWritingFinder({ files });
  try {
    await finder.prepare({ onProgress });
    return true;
  } catch {
    return false;
  }
}

/** `ink`: `inkPlane(page, HANDWRITING_SIDE)` of a flat page in its own colours. null: it is not here, or could not say. */
export function findWriting(ink: InkPlane): Promise<HandwritingSegmentation | null> {
  return finder ? finder.find(ink).catch(() => null) : Promise.resolve(null);
}
