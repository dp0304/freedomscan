/**
 * What an app says once, at its start: where pdf.js and the fonts come from. A small entry of its
 * own (`@freedomscan/pdf/setup`), so that saying it doesn't load the library.
 */
import type { FontLoader } from "./types.ts";

export { setPdfjs, type PdfjsConfig, type PdfjsModule } from "./pdfjs.ts";
export { isPdfError, PdfError, type PdfErrorCode } from "./errors.ts";
export type { FontLoader, FontRequest, FontSource } from "./types.ts";

let fontLoader: FontLoader | null = null;

/** Install (or clear with `null`) the app-wide font loader used when text needs a Unicode font. */
export function setFontLoader(loader: FontLoader | null): void {
  fontLoader = loader;
}

export const currentFontLoader = (): FontLoader | null => fontLoader;
