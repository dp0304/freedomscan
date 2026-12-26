/**
 * From a photo to a flattened page, shared by the scan and copy tools: find the document (`detectDocument` with a
 * shape prior), judge blur (`assessQuality`), straighten. When the outline is missing or unreliable the island opens
 * the corner editor instead of trusting it.
 */
import type { Quad, RgbaImage } from "@freedomscan/imaging";
import type * as Imaging from "../browser/imaging.ts";
import { type DetectKind, isFullFrame } from "../scan.ts";

/** Photos are decoded at up to 3200 px (≈ 220 dpi on A4): small print stays legible. */
export const DECODE_SIDE = 3200;
/** Display copy for the corner editor. */
export const EDITOR_SIDE = 1600;

/** Why the corner editor opens by itself. */
export type CornerCheck = "notFound" | "unsure";
/** How a page's corners were set: detected, by hand, the whole photo, or from a passport's MRZ. */
export type CornerSource = "detected" | "manual" | "whole" | "mrz";

export interface Inspection {
  /** The detected outline (screen order), reliable or not; null when nothing was found, or the picture is the page already. */
  outline: Quad | null;
  /** Set when the editor should open: no outline, or one `detectDocument` marks unreliable. */
  check: CornerCheck | null;
  blurry: boolean;
  /** `blurry` goes by the edges of the sheet too, which are sharp whatever is on it; without them it can only go by what is on it. */
  byEdges: boolean;
}

export function inspectPhoto(im: typeof Imaging, raw: RgbaImage, expect: DetectKind): Inspection {
  const det = im.detectDocument(raw, { expect, whole: true });
  const quality = im.assessQuality(raw, det ? det.quad : undefined);
  return {
    outline: det && !det.whole ? det.quad : null,
    check: det === null ? "notFound" : det.reliable === false ? "unsure" : null,
    blurry: quality.hints.includes("blurry"),
    byEdges: quality.outlineSigma !== undefined,
  };
}

/** The document inside `quad`, straightened; the photo itself for no quad or the whole frame. */
export function straighten(im: typeof Imaging, raw: RgbaImage, quad: Quad | null): RgbaImage {
  if (!quad || isFullFrame(quad, raw.width, raw.height)) return raw;
  return im.warpPerspective(raw, quad, { trim: true });
}

/** The same for a sheet of paper, which curls and tears: the table that shows beside it, inside the four corners, is covered. */
export function cutSheet(im: typeof Imaging, raw: RgbaImage, quad: Quad | null): RgbaImage {
  const page = straighten(im, raw, quad);
  if (page === raw || !quad) return page;
  const edges = im.pageEdges(page, raw, quad);
  return edges ? im.coverEdges(page, edges) : page;
}
