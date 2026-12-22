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
  binarize,
  type BinarizeOptions,
  chooseAutoFilter,
  enhanceWhiteboard,
  fadeRuledLines,
  type FilterMode,
  removeShadows,
  type ResolvedFilter,
  type RuledLineOptions,
} from "./filters.ts";
export {
  detectFingers,
  type FingerDetection,
  findBookGutter,
  type GutterEstimate,
  removeFingers,
  splitBookSpread,
} from "./book.ts";
export { type StitchOptions, type StitchResult, stitchVertical, stitchVerticalDetailed } from "./stitch.ts";
export { differenceHash, hammingDistance } from "./hash.ts";

// ID cards on one page, 1:1 (§8.7)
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
  INK_CLASS,
  removeHandwriting,
} from "./handwriting.ts";
export { removeSignatureBackground, type SignatureOptions, trimTransparent } from "./signature.ts";
