/**
 * What is slow in this package a second time, compiled from Rust (crates/imaging): in about a third of the time, and the same
 * to the pixel. It is for whoever installs it (../native/index.ts), and not part of anybody else's bundle.
 *
 * Without it, and whenever it answers null, the TypeScript does the work.
 */
import type { FingerDetection, GutterEstimate } from "../book.ts";
import type { DetectDocumentOptions, QuadDetection } from "../detect.ts";
import type { DewarpOptions } from "../dewarp.ts";
import type { AutoFilterAnalysis, AutoFilterOptions, BinarizeOptions } from "../filters.ts";
import type { FlattenOptions, FlattenResult } from "../flatten.ts";
import type { PaperGrain } from "../grain.ts";
import type { HandwritingAnalysis, HandwritingOptions, WithoutStrokes } from "../handwriting.ts";
import type { InkPlane } from "../ink-plane.ts";
import type { FilterMode } from "../modes.ts";
import type { MoireAnalysis } from "../moire.ts";
import type { Outside, PageEdges } from "../pageedges.ts";
import type { PhotoHdOptions, PhotoHdResult } from "../photohd.ts";
import type { QualityOptions, QualityReport } from "../quality.ts";
import type { SharpenOptions } from "../sharpen.ts";
import type { ShowThroughAnalysis } from "../showthrough.ts";
import type { Quad, RgbaImage } from "../types.ts";
import type { PaperBackground } from "./background.ts";
import type { PaperModel } from "./paper.ts";

/** Which cells of a page are paper. */
export type PaperCells = Pick<PaperModel, "gw" | "gh" | "paper">;

export interface Native {
  /** `detectDocument` */
  detect(img: RgbaImage, opts: DetectDocumentOptions): { found: QuadDetection | null } | null;
  /** `assessQuality` */
  quality(img: RgbaImage, quad: Quad | null | undefined, opts: QualityOptions): QualityReport | null;
  /** `warpPerspective`, once the size is known. */
  warp(img: RgbaImage, quad: Quad, width: number, height: number, trim: boolean): RgbaImage | null;
  /** `normalizeToPaper` */
  divide(img: RgbaImage, paper: PaperBackground, white: number, luma: Uint8Array | null): RgbaImage | null;
  /** `sharpen`, with everything given. */
  sharpen(img: RgbaImage, opts: Required<SharpenOptions>): RgbaImage | null;
  /** `photoHd` */
  photoHd(img: RgbaImage, opts: PhotoHdOptions): PhotoHdResult | null;

  /** `estimatePaper` with its default options. */
  paper(img: RgbaImage): PaperModel | null;
  /** `removeShadows` */
  even(img: RgbaImage, white: number): RgbaImage | null;
  /** The grain of a page that is neither a photograph nor a screen. */
  grain(img: RgbaImage): { found: PaperGrain | null } | null;
  /** The page without the grain that was found. */
  calm(img: RgbaImage): RgbaImage | null;
  /** `moireAnalysis`, but for its details. */
  moire(img: RgbaImage, grid: number, photo: boolean | undefined): MoireAnalysis | null;
  /** `reduceMoire` */
  withoutMoire(img: RgbaImage, strength: number, minProminence: number, known: boolean, analysis?: MoireAnalysis): RgbaImage | null;
  /** The analysis of `ghostMap`, and … */
  ghosts(img: RgbaImage, cut: number, cells: PaperCells | undefined): ShowThroughAnalysis | null;
  /** … the page without what it found. */
  withoutGhosts(img: RgbaImage, cut: number, cells: PaperCells | undefined, strength: number): RgbaImage | null;
  /** A page without grain in another look. */
  look(img: RgbaImage, mode: FilterMode, opts: BinarizeOptions & AutoFilterOptions): RgbaImage | null;
  /** Which look suits a page without grain. `hasPattern`: whether it shows the pattern of a screen; asked only when it matters. */
  analyze(img: RgbaImage, opts: AutoFilterOptions, hasPattern: () => boolean): AutoFilterAnalysis | null;
  /** `classifyInk` */
  classes(img: RgbaImage): HandwritingAnalysis | null;
  /** `inkPlane` */
  ink(img: RgbaImage, side: number): InkPlane | null;
  /** `withoutHandwriting` */
  strokes(img: RgbaImage, opts: HandwritingOptions, base: boolean): WithoutStrokes | null;

  /** `detectFingers` */
  fingers(img: RgbaImage): FingerDetection | null;
  /** `removeFingers` */
  withoutFingers(img: RgbaImage): RgbaImage | null;
  /** `pageEdges`, once the photo was asked what lies around the page. */
  edges(page: RgbaImage, around: readonly Outside[][]): { found: PageEdges | null } | null;
  /** `coverEdges` */
  covered(page: RgbaImage, edges: PageEdges): RgbaImage | null;
  /** `flattenPage`; nothing is found where the page is flat. */
  flattened(img: RgbaImage, opts: FlattenOptions): { found: FlattenResult | null } | null;
  /** `dewarpPage`, but for a curl that is known already. */
  dewarped(img: RgbaImage, opts: DewarpOptions): RgbaImage | null;
  /** `findBookGutter` */
  gutter(img: RgbaImage): GutterEstimate | null;
  /** `removeGutterShadow` */
  withoutGutter(img: RgbaImage, maxGain: number): RgbaImage | null;
  /** `fadeRuledLines` */
  withoutRules(img: RgbaImage, strength: number, vertical: boolean): RgbaImage | null;
  /** `cleanCarbonForm` */
  carbon(img: RgbaImage, keepStamps: boolean, boostFaint: boolean): RgbaImage | null;
}

let used: Native | null = null;

export const native = (): Native | null => used;

export function useNative(n: Native | null): void {
  used = n;
}
