/**
 * Translation on the device. `createTranslator` works anywhere with WebAssembly SIMD: a browser, a worker,
 * Node. Models come from outside as bytes; what to download is in `./models.ts`.
 */
export { createTranslator, tongueOf, type Block, type Translated, type TranslateOptions, type Translator } from "./translate.ts";
export { Model, type ModelFiles, type Packed } from "./nmt/model.ts";
export { mainland, taiwanese } from "./chinese/index.ts";
export { languageOf } from "./text/language.ts";
export { bytesOf, filesOf, LICENCE, packs, route, spoken, type Pack, type PackFile } from "./models.ts";
