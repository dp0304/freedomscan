import { isPdfError } from "@freedomscan/pdf/errors";
import type { ExtractedPage, FormField, PageSpec, WatermarkOptions } from "@freedomscan/pdf";
import { safeParseDocumentMeta, type Box, type DocumentMeta, type PaperSize } from "@freedomscan/schema";
import { findFonts, type PdfFonts } from "./fonts.ts";
import { pdfThread, type PdfThread } from "./pdf-thread.ts";
import type { PaperQuestion, PaperReading, PdfWork, TextPage } from "./pdf-work.ts";

/**
 * The PDF operations the server needs. What only reads a file answers null when it can't be read;
 * what changes one throws `PdfError`, which the HTTP layer turns into a clear 4xx.
 *
 * All of it is done in other threads (`pdf-work.ts`), so that the server goes on answering meanwhile, and nothing lasts
 * for ever or takes all the memory: 600 bytes can unpack to 200 MB.
 */
export interface PdfLib {
  /** Whether pages, notes and forms can show this text: without a font for it the operations below fail. */
  canWrite(text: string): boolean;
  /** Embedded document.json, or null (foreign PDF or unreadable). Never throws. */
  readDocumentMeta(bytes: Uint8Array): Promise<DocumentMeta | null>;
  /** Real page count, 0 when the file opens only with a password, null when it can't be read. Never throws. */
  pageCount(bytes: Uint8Array): Promise<number | null>;
  /** The text of every page with its words and where they stand, or null when unreadable. Never throws. */
  extractText(bytes: Uint8Array): Promise<ExtractedPage[] | null>;
  /**
   * New bytes with `meta` embedded. A signed file and one that opens only with a password come back as they are: the
   * signature would no longer hold, the other can't be written. What is known about them stands in the library alone.
   */
  embedDocumentMeta(bytes: Uint8Array, meta: DocumentMeta): Promise<Uint8Array>;
  /** The first page as a small WebP, or null when it can't be drawn here. Never throws. */
  firstPicture(bytes: Uint8Array): Promise<Uint8Array | null>;
  /** What kind of paper it is and what stands on it, from the text in the file, or null when it can't be read here. Never throws. */
  readPaper(bytes: Uint8Array, about: PaperQuestion): Promise<PaperReading | null>;
  /** Whether both show the same pages, whatever they say about themselves. In doubt not. Never throws. */
  samePages(one: Uint8Array, other: Uint8Array): Promise<boolean>;
  addWatermark(bytes: Uint8Array, wm: WatermarkOptions): Promise<Uint8Array>;
  /** Keep only `pages` (1-based) in that order. */
  selectPages(bytes: Uint8Array, pages: number[]): Promise<Uint8Array>;
  /** Every page once, in the new order (1-based). */
  reorderPages(bytes: Uint8Array, order: number[]): Promise<Uint8Array>;
  /** The pages of `more` behind the last one. */
  appendPages(bytes: Uint8Array, more: Uint8Array): Promise<Uint8Array>;
  mergePdfs(inputs: Uint8Array[]): Promise<Uint8Array>;
  /** Blackens the places and takes away what stood there: text, pixels, fields. */
  redact(bytes: Uint8Array, regions: { page: number; box: Box }[]): Promise<Uint8Array>;
  /** The fields of a fillable PDF (none in a scan). */
  listFormFields(bytes: Uint8Array): Promise<FormField[]>;
  fillForm(bytes: Uint8Array, values: Record<string, string | boolean>): Promise<Uint8Array>;
  /** The paper of the last page: Letter or A4, or `other` when it is neither. */
  paperOf(bytes: Uint8Array, other: PaperSize): Promise<PaperSize>;
  textToPdf(input: TextPage): Promise<Uint8Array>;
  imagesToPdf(pages: PageSpec[], opts?: { meta?: DocumentMeta; title?: string }): Promise<Uint8Array>;
  /**
   * The same for people who are not signed in: what they send, and what they look at behind a link. Each piece of work
   * is given 20 seconds, and they wait for each other alone. A file made to hold somebody up holds up nobody at home.
   */
  strangers: Pick<PdfLib, "readDocumentMeta" | "pageCount" | "extractText" | "embedDocumentMeta" | "imagesToPdf" | "selectPages" | "addWatermark">;
}

const MINUTE = 60_000;
/** One's own papers. The largest that can be sent take some seconds. */
const OWN = pdfThread({ longest: 2 * MINUTE });
/** Blacking out draws every page: a hundred of them take a minute, in which others go on with theirs. */
const LONG = pdfThread({ longest: 15 * MINUTE });
/** What strangers send and look at, and what nobody waits for: the small pictures. */
const OTHER = pdfThread({ longest: 20_000 });

type Warn = (msg: string, fields?: Record<string, unknown>) => void;

export function createPdfLib(fonts: PdfFonts = findFonts(["none"]), warn: Warn = () => {}): PdfLib {
  /** The jobs as functions, done in that thread. */
  const inside = (thread: PdfThread) => {
    const ask =
      <K extends keyof PdfWork>(job: K) =>
      async (...args: Parameters<PdfWork[K]>): Promise<Awaited<ReturnType<PdfWork[K]>>> => {
        try {
          return await thread.ask(job, args, fonts.places);
        } catch (err) {
          if (isPdfError(err) && err.details?.["gaveUp"]) warn("gave up on a PDF", { job, tooMuch: err.details["gaveUp"] });
          throw err;
        }
      };
    const orNull =
      <K extends keyof PdfWork>(job: K) =>
      (...args: Parameters<PdfWork[K]>): Promise<Awaited<ReturnType<PdfWork[K]>> | null> =>
        ask(job)(...args).catch(() => null);
    return {
      ask,
      orNull,
      async readDocumentMeta(bytes: Uint8Array): Promise<DocumentMeta | null> {
        const meta = await orNull("readDocumentMeta")(bytes);
        const parsed = meta ? safeParseDocumentMeta(meta) : null;
        return parsed?.success ? parsed.data : null;
      },
    };
  };
  const [own, long, other] = [inside(OWN), inside(LONG), inside(OTHER)];

  return {
    canWrite: (text) => fonts.canWrite(text),
    readDocumentMeta: own.readDocumentMeta,
    pageCount: own.orNull("pageCount"),
    extractText: own.orNull("extractText"),
    embedDocumentMeta: own.ask("embedDocumentMeta"),
    firstPicture: other.orNull("firstPicture"),
    readPaper: other.orNull("readPaper"),
    samePages: async (one, two) => (await own.orNull("samePages")(one, two)) ?? false,
    addWatermark: own.ask("addWatermark"),
    selectPages: own.ask("selectPages"),
    reorderPages: own.ask("reorderPages"),
    appendPages: own.ask("appendPages"),
    mergePdfs: own.ask("mergePdfs"),
    redact: long.ask("redact"),
    paperOf: async (bytes, usual) => (await own.orNull("paperOf")(bytes)) ?? usual,
    listFormFields: own.ask("listFormFields"),
    fillForm: own.ask("fillForm"),
    textToPdf: own.ask("textToPdf"),
    imagesToPdf: own.ask("imagesToPdf"),
    strangers: {
      readDocumentMeta: other.readDocumentMeta,
      pageCount: other.orNull("pageCount"),
      extractText: other.orNull("extractText"),
      embedDocumentMeta: other.ask("embedDocumentMeta"),
      imagesToPdf: other.ask("imagesToPdf"),
      selectPages: other.ask("selectPages"),
      addWatermark: other.ask("addWatermark"),
    },
  };
}
