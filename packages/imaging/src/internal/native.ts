/**
 * What is slow in this package a second time, compiled from Rust (crates/imaging): in a third to a half of the time, and the same
 * to the pixel. It is for whoever installs it (../native/index.ts), and not part of anybody else's bundle.
 *
 * Without it, and whenever it answers null, the TypeScript does the work.
 */
import type { AdjustOptions } from "../adjust.ts";
import type { AutoFixOptions, AutoFixResult } from "../autofix.ts";
import type { FingerDetection, GutterEstimate } from "../book.ts";
import type { CardCornersResult } from "../cardcorners.ts";
import type { CardSideResult } from "../copies.ts";
import type { CountOptions, CountResult } from "../count.ts";
import type { Zone } from "../customs.ts";
import type { DetectDocumentOptions, QuadDetection } from "../detect.ts";
import type { DewarpOptions } from "../dewarp.ts";
import type { EraseOptions, EraseResult, EraseTarget } from "../erase.ts";
import type { AutoFilterAnalysis, AutoFilterOptions, BinarizeOptions } from "../filters.ts";
import type { FlattenOptions, FlattenResult } from "../flatten.ts";
import type { PaperGrain } from "../grain.ts";
import type { BrushStroke, HandwritingAnalysis, HandwritingOptions, WithoutStrokes } from "../handwriting.ts";
import type { MeasuredPhoto, PrintSheetPlan } from "../idphoto.ts";
import type { InkPlane } from "../ink-plane.ts";
import type { InpaintOptions } from "../inpaint.ts";
import type { FilterMode } from "../modes.ts";
import type { MoireAnalysis } from "../moire.ts";
import type { Outside, PageEdges } from "../pageedges.ts";
import type { PhotoHdOptions, PhotoHdResult } from "../photohd.ts";
import type { QualityOptions, QualityReport } from "../quality.ts";
import type { SharpenOptions } from "../sharpen.ts";
import type { ShowThroughAnalysis } from "../showthrough.ts";
import type { SignatureOptions } from "../signature.ts";
import type { StitchOptions, StitchResult } from "../stitch.ts";
import type { Traces } from "../tamper.ts";
import type { TextBlend, TextFrame, TextHints, TextStyle } from "../textstyle.ts";
import type { Point, Quad, Rect, Rgb, RgbaImage } from "../types.ts";
import type { PaperBackground } from "./background.ts";
import type { PaperModel } from "./paper.ts";
import type { Step, TextOver } from "./printing.ts";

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

  /** A rectangle of a picture (it may be fractional and reach beyond it) in another size. */
  resampled(img: RgbaImage, part: Rect, width: number, height: number): RgbaImage | null;
  /** `rotate` */
  rotated(img: RgbaImage, degrees: 90 | 180 | 270): RgbaImage | null;
  /** `adjustImage`, with everything given. */
  adjusted(img: RgbaImage, opts: Required<AdjustOptions>): RgbaImage | null;
  /** `differenceHash` */
  hash(img: RgbaImage): string | null;
  /** `removeSignatureBackground` */
  signature(img: RgbaImage, opts: SignatureOptions): RgbaImage | null;
  /** `cardCorners` */
  cardCorners(img: RgbaImage, longSideMm: number): CardCornersResult | null;
  /** `classifyCardSide`; `face`: one was found by other means. */
  cardSide(img: RgbaImage, face: boolean): CardSideResult | null;
  /** `isIdCard` */
  isCard(img: RgbaImage): { card: boolean } | null;
  /** What `findMrz` tells. */
  zone(img: RgbaImage): { found: Zone | null } | null;
  /** The corners of a passport's page (`passportDataPageQuad`) where its sides are; `scale`: pixels in a millimetre, `line`: how far down its lines lie. */
  passport(img: RgbaImage, quad: Quad, scale: number, line: number): Quad | null;
  /** `estimateForegroundMask` */
  person(img: RgbaImage, face: Rect | undefined, maxSide: number): Uint8Array | null;
  /** `replaceBackground` */
  personOn(img: RgbaImage, mask: Uint8Array, color: Rgb): RgbaImage | null;
  /** What `checkIdPhoto` looks at. */
  measured(img: RgbaImage, mask: Uint8Array, face: Rect | undefined): MeasuredPhoto | null;
  /** `layoutPrintSheet` */
  photos(photo: RgbaImage, plan: PrintSheetPlan, cutLines: boolean): RgbaImage | null;
  /** `drawPage` */
  printed(width: number, height: number, background: Rgb, steps: readonly Step[]): RgbaImage | null;
  /** `tileWatermark`, as a new picture. */
  watermarked(img: RgbaImage, over: Rect, text: RgbaImage, how: TextOver): RgbaImage | null;
  /** `stitchVerticalDetailed`, with everything given. */
  stitched(images: readonly RgbaImage[], opts: Required<StitchOptions>): Required<Omit<StitchResult, "ok">> | null;
  /** `countObjects` */
  counted(img: RgbaImage, opts: CountOptions): CountResult | null;
  /** What `inspectTampering` sees in the pixels; `first`: the steps in the file. */
  traces(img: RgbaImage, first: readonly number[] | null): Traces | null;

  /** `autoFix` with its own steps; no image where nothing was done. `calm`: there is no grain on it any more. */
  fixed(img: RgbaImage, opts: Omit<AutoFixOptions, "steps">): (Omit<AutoFixResult, "image"> & { image: RgbaImage | null; calm: boolean }) | null;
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

  /** `applyBrush`; it keeps the mask in step, too. */
  brushed(original: RgbaImage, cleaned: RgbaImage, strokes: readonly BrushStroke[], opts: { mask?: Uint8Array; paperColor?: Rgb }): RgbaImage | null;
  /** `erase`; no image where there is nothing to erase, or when it should not be filled in (`eraseMask`). */
  erased(img: RgbaImage, target: EraseTarget, opts: EraseOptions, fill: boolean): (Omit<EraseResult, "image"> & { image: RgbaImage | null }) | null;
  /** `textStyle`; `box`: the frame is an upright box, the line may be tilted in it. */
  textStyle(img: RgbaImage, frame: TextFrame, box: boolean, text: TextHints | null): { found: TextStyle | null } | null;
  /** `blendText`, at whole pixels. */
  blended(img: RgbaImage, layer: RgbaImage, style: TextBlend, at: Point): RgbaImage | null;
  /** `removeWatermark`, or only `detectWatermark`; no image where there is none. */
  unmarked(img: RgbaImage, minConfidence: number, remove: boolean): { found: boolean; confidence: number; image: RgbaImage | null } | null;
  /** `inpaint` */
  inpainted(img: RgbaImage, mask: Uint8Array | Uint8ClampedArray, mode: NonNullable<InpaintOptions["mode"]>): RgbaImage | null;
}

let used: Native | null = null;

export const native = (): Native | null => used;

export function useNative(n: Native | null): void {
  used = n;
}
