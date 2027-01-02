/**
 * @freedomscan/imaging — on-device image processing (§8.2, §8.3 step 1, §8.6, §8.7, §8.19).
 * Pure TypeScript over RGBA buffers (DOM ImageData layout) so the same code runs in browsers,
 * Node tests, web workers, and React Native (via a pixel bridge). ML models (face detection,
 * person segmentation) are injected through interfaces; apps plug MediaPipe / Vision / ML Kit.
 *
 * CONTRACT: the exported names and signatures of the original stub are kept; additions are
 * optional parameters and new exports. See README.md for algorithms and limits.
 */

// Types
export type { Point, Quad, Rect, Rgb, RgbaImage } from "./types.ts";

// Basics
export {
  cloneImage,
  createImage,
  crop,
  drawImage,
  fillRect,
  grayToImage,
  resize,
  resizeToFit,
  rotate,
  toLuma,
} from "./basics.ts";

// Capture: edge detection, perspective, quality hints (§8.2.1)
export {
  type AutoCaptureOptions,
  type AutoCaptureState,
  createAutoCapture,
  type DetectDocumentOptions,
  detectDocument,
  type DocumentKind,
  isStable,
  type QuadDetection,
} from "./detect.ts";
export {
  applyHomography,
  computeHomography,
  estimateQuadSize,
  invertHomography,
  type QuadSizeEstimate,
  type WarpOptions,
  warpPerspective,
} from "./warp.ts";
export { assessQuality, type CaptureHint, type QualityOptions, type QualityReport } from "./quality.ts";

// Cleanup & filters (§8.3 step 1, §8.2.2)
export {
  analyzeFilter,
  applyFilter,
  type AutoFilterAnalysis,
  type AutoFilterOptions,
  binarize,
  type BinarizeOptions,
  chooseAutoFilter,
  enhanceWhiteboard,
  fadeRuledLines,
  type FilterMode,
  isPhotograph,
  removeShadows,
  type ResolvedFilter,
  type RuledLineOptions,
} from "./filters.ts";

// Filters v2 (scan look) & one-tap fixes
export { FILTER_INFO, FILTER_MODES, type FilterInfo, type FilterKind, type FilterOptions, type FilterUse } from "./filters.ts";
// Eraser & inpainting
export { erase, eraseMask, type EraseOptions, type EraseResult, type EraseTarget } from "./erase.ts";
export { inpaint, type InpaintOptions } from "./inpaint.ts";
export { detectWatermark, removeWatermark, type RemoveWatermarkOptions, type WatermarkResult } from "./watermark.ts";
// Text editing in scans
export { blendText, clearText, type TextArea, textStyle, type TextStyle, type TextStyleOptions, type TypefaceClass } from "./textstyle.ts";
export { photoHd, type PhotoHdOptions, type PhotoHdResult, type PhotoHdStep } from "./photohd.ts";
export { sharpen, type SharpenOptions } from "./sharpen.ts";
export { analyzeGrain, type PaperGrain, reduceGrain } from "./grain.ts";
export { type AdjustOptions, adjustImage, adjustmentCurve } from "./adjust.ts";
export { type PaperColor, paperColor } from "./papercolor.ts";
export { detectShowThrough, removeShowThrough, type ShowThroughAnalysis, type ShowThroughOptions } from "./showthrough.ts";
export { analyzeMoire, detectMoire, type MoireAnalysis, type MoireOptions, type MoirePeak, reduceMoire } from "./moire.ts";
export {
  AUTO_FIXES,
  autoFix,
  type AutoFixAnalysis,
  autoFixAsync,
  type AutoFixId,
  type AutoFixOptions,
  type AutoFixResult,
  type AutoFixStep,
} from "./autofix.ts";
export {
  detectFingers,
  type FingerDetection,
  findBookGutter,
  type GutterEstimate,
  removeFingers,
  splitBookSpread,
} from "./book.ts";
export {
  type StitchOptions,
  type StitchPlacement,
  type StitchResult,
  type StitchSeam,
  stitchVertical,
  stitchVerticalDetailed,
} from "./stitch.ts";
export { differenceHash, hammingDistance } from "./hash.ts";

// ID cards on one page, 1:1 (§8.7)
export { cardCorners, type CardCornersOptions, type CardCornersResult } from "./cardcorners.ts";
export {
  computeIdCardLayout,
  ID1_CARD_MM,
  type IdCardLayout,
  type IdCardLayoutOptions,
  layoutIdCard,
  PAPER_MM,
  type TextRenderer,
  tileWatermark,
  type WatermarkOptions,
} from "./idcard.ts";

// ID photos (§8.7, App. E) — no beautification, ever.
export {
  BACKGROUND_RGB,
  type BackgroundColor,
  checkIdPhoto,
  cropIdPhoto,
  estimateForegroundMask,
  estimateHeadGeometry,
  type FaceBox,
  type FaceDetector,
  type ForegroundMaskOptions,
  type HeadGeometry,
  type IdPhotoCheck,
  type IdPhotoCheckId,
  type IdPhotoCheckOptions,
  type IdPhotoCropPlan,
  idPhotoPixelSize,
  layoutPrintSheet,
  type PersonSegmenter,
  planIdPhotoCrop,
  planPrintSheet,
  PRINT_SHEETS_IN,
  type PrintSheet,
  type PrintSheetPlan,
  replaceBackground,
} from "./idphoto.ts";

// Exam papers & signatures (§8.6, §8.4)
export {
  applyBrush,
  type BrushStroke,
  classifyInk,
  type HandwritingAnalysis,
  type HandwritingOptions,
  type HandwritingSegmentation,
  type HandwritingSegmenter,
  INK_CLASS,
  removeHandwriting,
} from "./handwriting.ts";
export { removeSignatureBackground, type SignatureOptions, trimTransparent } from "./signature.ts";

// Modes v2: book curl, exam v2, true-size copies, customs (MRZ, carbon forms)
export {
  type BookSpreadOptions,
  type DewarpOptions,
  dewarpPage,
  estimatePageCurl,
  flattenBookSpread,
  type PageCurl,
} from "./dewarp.ts";
export { flattenPage, type BendWay, type FlattenOptions, type FlattenResult, type PageBend } from "./flatten.ts";
export { coverEdges, pageEdges, type PageEdges } from "./pageedges.ts";
export { SMART_HD_STEPS, smartHd, type SmartHdOptions, type SmartHdResult, type SmartHdStep } from "./smarthd.ts";
export { countObjects, type CountedObject, type CountOptions, type CountResult } from "./count.ts";
export { inspectTampering, type TamperNote, type TamperOptions, type TamperReason, type TamperRegion, type TamperReport } from "./tamper.ts";
export { removeGutterShadow } from "./book.ts";
export { cleanExamPaper, cleanExamPaperWith, type ExamCleanOptions, type ExamCleanResult, type ExamCleanStats } from "./exam.ts";
export { inkPlane, type InkPlane, withReadableLetters } from "./ink-plane.ts";
export {
  type CardSideResult,
  classifyCardSide,
  type CopiesLayout,
  type CopiesOptions,
  type CopiesPaper,
  type CopyItem,
  type CopyPlacement,
  type CopyWarning,
  type CopyWarningCode,
  DOCUMENT_SIZES_MM,
  type DocumentSize,
  type DocumentSizeId,
  isIdCard,
  layoutCopies,
  orderCardSides,
} from "./copies.ts";
export {
  type CarbonFormOptions,
  cleanCarbonForm,
  type DataPageOptions,
  findMrz,
  type MrzFormat,
  type MrzLocation,
  passportDataPageQuad,
} from "./customs.ts";
