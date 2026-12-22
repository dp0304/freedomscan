import { readFile } from "node:fs/promises";
import * as pdf from "@freedomscan/pdf";
import type { PageSpec, SplitSpec, WatermarkOptions } from "@freedomscan/pdf";
import { safeParseDocumentMeta, type DocumentMeta, type PaperSize } from "@freedomscan/schema";
import { isNotImplemented, LibraryUnavailable, libWarn, noteFallback, probe, requireLib } from "./adapt.ts";
import { buildTextPdf } from "../util/pdf-builder.ts";

/**
 * The PDF operations the server needs. Every method degrades gracefully while @freedomscan/pdf is a
 * stub: reads return null (callers fall back to the client-supplied `meta`/`text` parts), and
 * transformations throw LibraryUnavailable (→ 501).
 */
export interface PdfLib {
  /** Embedded document.json, or null (stub, foreign PDF or unreadable). Never throws. */
  readDocumentMeta(bytes: Uint8Array): Promise<DocumentMeta | null>;
  /** Real page count, or null when unknown. Never throws. */
  pageCount(bytes: Uint8Array): Promise<number | null>;
  /** Text layer per page, or null when unavailable. Never throws. */
  extractText(bytes: Uint8Array): Promise<{ page: number; text: string }[] | null>;
  /** New bytes with `meta` embedded, or null when unavailable (caller keeps the old bytes). */
  embedDocumentMeta(bytes: Uint8Array, meta: DocumentMeta): Promise<Uint8Array | null>;
  addWatermark(bytes: Uint8Array, wm: WatermarkOptions): Promise<Uint8Array>;
  /** Keep only `pages` (1-based) in that order. */
  selectPages(bytes: Uint8Array, pages: number[]): Promise<Uint8Array>;
  mergePdfs(inputs: Uint8Array[]): Promise<Uint8Array>;
  splitPdf(bytes: Uint8Array, spec: SplitSpec): Promise<Uint8Array[]>;
  textToPdf(input: { title: string; markdown: string; paper?: PaperSize; meta?: DocumentMeta }): Promise<Uint8Array>;
  imagesToPdf(pages: PageSpec[], opts?: { meta?: DocumentMeta; title?: string }): Promise<Uint8Array>;
  /** True when the named toolbox function is implemented (probed once, cached). */
  available(feature: PdfFeature): Promise<boolean>;
}

export type PdfFeature = "addWatermark" | "mergePdfs" | "editPages" | "textToPdf" | "imagesToPdf" | "splitPdf" | "embedDocumentMeta";

const PROBE_PDF = buildTextPdf([["probe"]]);

/**
 * Install a process-wide font loader from local font files (PDF_FONT_FILES), so CJK/Cyrillic/…
 * text in generated PDFs and watermarks works. Files are read once, on first need; unreadable files
 * are skipped with a warning. Without fonts the library throws PdfError("font_required") → 501.
 */
export function installPdfFonts(files: readonly string[], warn: (msg: string, fields?: Record<string, unknown>) => void = () => {}): void {
  if (typeof pdf.setFontLoader !== "function") return;
  if (!files.length) {
    pdf.setFontLoader(null); // the server owns the process-wide loader
    return;
  }
  let loaded: Promise<Uint8Array[]> | null = null;
  const load = async (): Promise<Uint8Array[]> => {
    const out: Uint8Array[] = [];
    for (const file of files) {
      try {
        out.push(new Uint8Array(await readFile(file)));
      } catch (err) {
        warn("could not read PDF font file", { file, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return out;
  };
  pdf.setFontLoader(async () => {
    loaded ??= load();
    const fonts = await loaded;
    return fonts.length ? fonts : null;
  });
}

export function createPdfLib(fontFiles: readonly string[] = []): PdfLib {
  installPdfFonts(fontFiles, libWarn);
  const cache = new Map<PdfFeature, Promise<boolean>>();
  const probes: Record<PdfFeature, () => Promise<unknown>> = {
    addWatermark: () => pdf.addWatermark(PROBE_PDF, { text: "probe" }),
    mergePdfs: () => pdf.mergePdfs([PROBE_PDF]),
    editPages: () => pdf.editPages(PROBE_PDF, [{ op: "reorder", order: [1] }]),
    textToPdf: () => pdf.textToPdf({ title: "probe", markdown: "probe" }),
    imagesToPdf: () => pdf.imagesToPdf([]),
    splitPdf: () => pdf.splitPdf(PROBE_PDF, { everyN: 1 }),
    embedDocumentMeta: async () => {
      try {
        await pdf.embedDocumentMeta(PROBE_PDF, {} as DocumentMeta);
      } catch (err) {
        if (isNotImplemented(err)) throw err;
      }
    },
  };

  return {
    async readDocumentMeta(bytes) {
      try {
        const meta = await pdf.readDocumentMeta(bytes);
        if (!meta) return null;
        const parsed = safeParseDocumentMeta(meta);
        return parsed.success ? parsed.data : null;
      } catch (err) {
        if (isNotImplemented(err)) noteFallback("pdf.readDocumentMeta");
        return null;
      }
    },
    async pageCount(bytes) {
      try {
        const info = await pdf.getPdfInfo(bytes);
        return Number.isInteger(info.pageCount) && info.pageCount >= 0 ? info.pageCount : null;
      } catch (err) {
        if (isNotImplemented(err)) noteFallback("pdf.getPdfInfo");
        return null;
      }
    },
    async extractText(bytes) {
      try {
        const pages = await pdf.extractText(bytes);
        return pages.map((p) => ({ page: p.page, text: p.text }));
      } catch (err) {
        if (isNotImplemented(err)) noteFallback("pdf.extractText");
        return null;
      }
    },
    async embedDocumentMeta(bytes, meta) {
      try {
        return await pdf.embedDocumentMeta(bytes, meta);
      } catch (err) {
        if (isNotImplemented(err)) {
          noteFallback("pdf.embedDocumentMeta");
          return null;
        }
        throw err;
      }
    },
    addWatermark: (bytes, wm) => requireLib("pdf.addWatermark", () => pdf.addWatermark(bytes, wm)),
    selectPages: (bytes, pages) => requireLib("pdf.mergePdfs", () => pdf.mergePdfs([{ pdf: bytes, pages }])),
    mergePdfs: (inputs) => requireLib("pdf.mergePdfs", () => pdf.mergePdfs(inputs)),
    splitPdf: (bytes, spec) => requireLib("pdf.splitPdf", () => pdf.splitPdf(bytes, spec)),
    textToPdf: (input) => requireLib("pdf.textToPdf", () => pdf.textToPdf(input)),
    imagesToPdf: (pages, opts) => requireLib("pdf.imagesToPdf", () => pdf.imagesToPdf(pages, opts)),
    available(feature) {
      let p = cache.get(feature);
      if (!p) {
        p = probe(probes[feature]);
        cache.set(feature, p);
      }
      return p;
    },
  };
}

export { LibraryUnavailable };
