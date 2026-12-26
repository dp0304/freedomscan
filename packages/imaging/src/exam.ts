/**
 * Exam mode (拍試卷 / 去手寫, §8.6): the paper blank again — answers and marks taken off, light
 * evened out, print crisp. What counts as handwriting is decided in handwriting.ts.
 */
import { applyFilter } from "./filters.ts";
import { type HandwritingSegmentation, type HandwritingSegmenter, INK_CLASS, planRemoval, withoutStrokes } from "./handwriting.ts";
import { assertImage } from "./internal/util.ts";
import type { Rgb, RgbaImage } from "./types.ts";

export interface ExamCleanOptions {
  /** Keep red / pink grading marks (= removeHandwriting "answers_only"). Default false. */
  keepRed?: boolean;
  /** Pencil / light gray strokes (default "remove"). */
  pencil?: "remove" | "keep";
  /** EXPERIMENTAL black-ink handwriting removal (see HandwritingOptions.blackInk). Default "keep". */
  blackInk?: "keep" | "remove";
  /** Injected model output; replaces the heuristic classification. */
  segmentation?: HandwritingSegmentation;
  /** White paper and crisp print, the look `clear` (default true). false: the paper as photographed. */
  whiten?: boolean;
  /** Also return `base` (the same look, nothing removed) for `applyBrush` "restore". Default true. */
  base?: boolean;
}

export interface ExamCleanStats {
  /** Removed pixels / all pixels. */
  removedFraction: number;
  /** Pixels classified per ink class before growing the mask (INK_CLASS keys). */
  pixels: { pen: number; red: number; pencil: number; highlighter: number; handwriting: number; print: number };
  /** True when an injected segmentation was used. */
  segmenter: boolean;
  /** Typical darkness of the print (0..255, paper-relative). */
  printLevel: number;
}

export interface ExamCleanResult {
  /** Blank exam (handwriting removed, paper white unless `whiten: false`). */
  image: RgbaImage;
  /** 255 = removed. Pass to `applyBrush(base, image, strokes, { mask, paperColor })`. */
  mask: Uint8Array;
  /** INK_CLASS per pixel, what stayed included. */
  classes: Uint8Array;
  /** The same look without removal — the `original` for `applyBrush` touch-ups. */
  base?: RgbaImage;
  /** Paper colour of `image` (white when whitened) — `applyBrush` `paperColor`. */
  paperColor: Rgb;
  stats: ExamCleanStats;
}

/**
 * Remove answers (blue, blue-black, purple, green pens, pencil, highlighters; optionally black ink)
 * and grading marks (unless `keepRed`). Printed figures, tables and blanks stay. The strokes are
 * taken off the photograph, and the look is applied to what is left: print in glare or shadow comes
 * out as it does on any other page, and nothing shimmers where the answers were.
 */
export function cleanExamPaper(img: RgbaImage, opts: ExamCleanOptions = {}): ExamCleanResult {
  assertImage(img, "cleanExamPaper");
  const plan = planRemoval(
    img,
    {
      mode: opts.keepRed ? "answers_only" : "all",
      darkStrokes: opts.pencil === "keep" ? "keep" : "auto",
      blackInk: opts.blackInk,
      segmentation: opts.segmentation,
    },
    "cleanExamPaper",
  );
  const whiten = opts.whiten ?? true;
  const look = (page: RgbaImage): RgbaImage => (whiten ? applyFilter(page, "clear") : page);
  const count = new Array<number>(8).fill(0);
  for (const k of plan.classes) count[k]++;
  let removed = 0;
  for (const m of plan.remove) if (m) removed++;
  const level = plan.bg.level;
  return {
    image: look(withoutStrokes(img, plan)),
    mask: plan.remove,
    classes: plan.classes,
    base: opts.base === false ? undefined : look(withoutStrokes(img, { ...plan, remove: new Uint8Array(plan.remove.length) })),
    paperColor: whiten ? [255, 255, 255] : [Math.round(level[0]), Math.round(level[1]), Math.round(level[2])],
    stats: {
      removedFraction: removed / plan.remove.length,
      pixels: {
        pen: count[INK_CLASS.pen],
        red: count[INK_CLASS.red],
        pencil: count[INK_CLASS.pencil],
        highlighter: count[INK_CLASS.highlighter],
        handwriting: count[INK_CLASS.handwriting],
        print: count[INK_CLASS.dark] + count[INK_CLASS.letterhead],
      },
      segmenter: !!opts.segmentation,
      printLevel: Math.round(plan.printLevel),
    },
  };
}

/** `cleanExamPaper` with an async on-device model: runs it on the page, then removes and cleans. */
export async function cleanExamPaperWith(
  segmenter: HandwritingSegmenter,
  img: RgbaImage,
  opts: Omit<ExamCleanOptions, "segmentation"> = {},
): Promise<ExamCleanResult> {
  assertImage(img, "cleanExamPaperWith");
  const segmentation = await segmenter.segment(img);
  return cleanExamPaper(img, { ...opts, segmentation });
}
