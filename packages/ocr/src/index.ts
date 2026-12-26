/**
 * @freedomscan/ocr — text recognition that runs on the device (§8.3 step 2, §8.2.2 text modes).
 * PP-OCRv6 (Apache-2.0) detector and recognizer behind a small runtime interface: phones use the
 * ONNX Runtime native module, browsers onnxruntime-web, tests onnxruntime-node. Everything
 * else (box decoding, CTC, orientation, reading order, paragraphs, tables, invoices, statements)
 * is TypeScript, so results are identical on every platform.
 *
 * CONTRACT: see README.md, section "API".
 */
// Reading
export { createOcrEngine, type LazyPage, type OcrEngine, type OcrEngineConfig, type ReadOptions, toPictureQuad } from "./engine.ts";
export { sessionRuntime, type OcrSessions } from "./runtime.ts";
export { MODELS, type ModelFile, type ModelId, parseDictionary } from "./models.ts";
export * from "./scripts/models.ts";

// Working with a document, invoices and bank statements
export * from "./documents.ts";
export { cropBlock } from "./crop.ts";
export { type AreaFill, layoutPage, type LayoutInput } from "./layout/index.ts";

// Building blocks for runtimes (reference for native implementations)
export { decodeDetection, detectionInput, type DetectOptions, regionsFromMap, type TextRegion } from "./detect.ts";
export { argmaxLastAxis, decodeCtc, LINE_HEIGHT, lineBatch, lineBatches, type LineCrop, lineCrop, lineWidth, Pyramid } from "./recognize.ts";
