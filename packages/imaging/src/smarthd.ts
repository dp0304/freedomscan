/**
 * One tap for a messy photo of a page (智慧高清): what is wrong with it is found and put right, in the
 * order in which one repair helps the next, and what is fine is left alone.
 *
 *  1. grain and JPEG blocks, while the pixels are still those of the camera (photohd.ts);
 *  2. fingers at the edges, while skin still has its colour (book.ts);
 *  3. page curl and folds (flatten.ts), which also cuts off desk beside the page;
 *  4. screen patterns, shadows, light, colour cast, print from the back, soft print (autofix.ts);
 *  5. small pages are doubled in size, so that print and screens show smooth letters.
 *
 * The colours of the page stay. For the bright "scan" look put a filter on the result (`look`).
 */
import { AUTO_FIXES, autoFix, type AutoFixId } from "./autofix.ts";
import { detectFingers, removeFingers } from "./book.ts";
import { applyFilter, type FilterMode } from "./filters.ts";
import { flattenPage } from "./flatten.ts";
import { assertImage } from "./internal/util.ts";
import { detectMoire } from "./moire.ts";
import { photoHd } from "./photohd.ts";
import type { RgbaImage } from "./types.ts";

export type SmartHdStep = "deblock" | "denoise" | "fingers" | "curl" | AutoFixId | "upscale";

export const SMART_HD_STEPS: readonly SmartHdStep[] = ["deblock", "denoise", "fingers", "curl", ...AUTO_FIXES, "upscale"];

export interface SmartHdOptions {
  /** Repairs never to make, e.g. those the user switched off again. */
  skip?: readonly SmartHdStep[];
  /** Look to finish with, e.g. "clear" for white paper and crisp print. Default: natural colours. */
  look?: FilterMode;
  /** Pages with a longer side below this (px) are doubled in size. Default 1300. */
  small?: number;
}

export interface SmartHdResult {
  /** The repaired page; its size changes with "curl" and "upscale". */
  image: RgbaImage;
  /** What was done, in the order of `SMART_HD_STEPS`. */
  steps: SmartHdStep[];
}

export function smartHd(img: RgbaImage, opts: SmartHdOptions = {}): SmartHdResult {
  assertImage(img, "smartHd");
  const skip = new Set<SmartHdStep>(opts.skip ?? []);
  const done = new Set<SmartHdStep>();
  let page = img;

  // (the fine pattern of a screen would be taken for grain; autoFix knows better what to do with it)
  if (!(skip.has("deblock") && skip.has("denoise")) && detectMoire(img) < 0.5) {
    const r = photoHd(img, { scale: 1, sharpen: 0 });
    if (r.steps.some((s) => !skip.has(s as SmartHdStep))) {
      page = r.image;
      for (const s of r.steps) done.add(s as SmartHdStep);
    }
  }
  if (!skip.has("fingers") && detectFingers(page).boxes.length) {
    page = removeFingers(page);
    done.add("fingers");
  }
  if (!skip.has("curl")) {
    const r = flattenPage(page);
    if (!r.flat) {
      page = r.image;
      done.add("curl");
    }
  }
  const fixed = autoFix(page, { skip: AUTO_FIXES.filter((id) => skip.has(id)) });
  page = fixed.image;
  for (const id of fixed.applied) done.add(id);
  if (!skip.has("upscale") && Math.max(img.width, img.height) < (opts.small ?? 1300)) {
    page = photoHd(page, { scale: 2, denoise: 0 }).image;
    done.add("upscale");
  }
  if (opts.look) page = applyFilter(page, opts.look);
  return { image: page, steps: SMART_HD_STEPS.filter((s) => done.has(s)) };
}
