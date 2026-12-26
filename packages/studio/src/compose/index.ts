/**
 * New pages from pictures and text. See README.md for the signatures and how to use them.
 *
 * Lists of templates for the app's screens are in `./registry/` (plain data, no canvas).
 */
export { renderSample, type RenderSampleOptions } from "./render.ts";

export { collage, collageSheets, planCollage, suggestLayout, type CollageCell, type CollagePlan } from "./collage.ts";
export { longImage, longImageParts, planLongImage, type LongImagePlan } from "./long-image.ts";
export { cameraStamp, cameraStampLayer } from "./stamp/index.ts";
export { evidenceCode, evidenceSheet, evidenceSheets, exactTime, sha256Hex } from "./evidence.ts";
export { greetingCard } from "./cards/index.ts";
export { resume, resumeModel } from "./resume/index.ts";
export { amountInFigures, amountInWords, documentModel, documentPages } from "./document/index.ts";
export { idSheet, planIdSheet, type IdSheetPlan } from "./id/sheet.ts";
export { cardCopy, purposeText } from "./id/copy.ts";
export { qrText } from "./code/payload.ts";
export { encodeQr, type QrEncodeOptions, type QrMatrix } from "./code/encode.ts";
export { qrCode } from "./code/style.ts";
export { qrPoster } from "./code/poster.ts";
export { barcode, eanCheckDigit } from "./code/barcode.ts";

export { sampleContent, templateInfo, TEMPLATES, templatesIn } from "./registry/index.ts";
export type * from "./types.ts";
