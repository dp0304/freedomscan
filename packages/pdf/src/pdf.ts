/**
 * pdf-lib (the maintained `@cantoo/pdf-lib` fork) wrappers: loading with clear errors,
 * saving with our producer string, and garbage collection of unreachable objects.
 *
 * GC matters: pdf-lib writes every object it parsed, referenced or not. Without it, an image
 * replaced during compression or redaction would still be in the file — bigger output and,
 * for redaction, the "removed" content would still be recoverable.
 */
import {
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFPageTree,
  PDFRef,
  PDFStream,
  ParseSpeeds,
  type PDFObject,
} from "@cantoo/pdf-lib";
import { PdfError } from "./errors.ts";
import { isPdfHeader } from "./util/bytes.ts";
import { lockStrings, preparedPassword } from "./util/lock.ts";
import { withinReason } from "./util/unpack.ts";
import type { PdfBytes } from "./types.ts";
import { PRODUCER } from "./photos.ts";

export { PRODUCER };

export interface LoadOptions {
  password?: string;
  /** Load an encrypted file without decrypting (structure only; strings/streams unreadable). */
  ignoreEncryption?: boolean;
  /** Read it in one go instead of pausing for the page every hundred objects (for workers). */
  fast?: boolean;
}

export async function loadPdf(pdf: PdfBytes, opts: LoadOptions = {}): Promise<PDFDocument> {
  if (!(pdf instanceof Uint8Array) || pdf.length < 8 || !isPdfHeader(pdf)) {
    throw new PdfError("invalid_pdf", "This file is not a PDF (missing %PDF header)");
  }
  const load = (how: LoadOptions) =>
    withinReason(() =>
      PDFDocument.load(pdf, {
        updateMetadata: false,
        ignoreEncryption: how.ignoreEncryption ?? false,
        ...(opts.fast ? { parseSpeed: ParseSpeeds.Fastest } : {}),
        ...(how.password !== undefined ? { password: how.password } : {}),
      }),
    );
  let doc: PDFDocument;
  try {
    doc = await load(opts);
    const trailer = doc.context.trailerInfo;
    // Of a locked file with a packed structure pdf-lib finds the pages again, and not the title and the author.
    if (opts.password !== undefined && !trailer.Info) {
      const { Info } = (await load({ ignoreEncryption: true })).context.trailerInfo;
      if (Info) trailer.Info = Info;
    }
  } catch (err) {
    if (err instanceof PdfError) throw err;
    if (err instanceof EncryptedPDFError) {
      // Files that only restrict printing or copying have an empty password: they open for everybody.
      if (opts.password === undefined) {
        const open = await loadPdf(pdf, { ...opts, password: "" }).catch(() => null);
        if (open) return open;
      }
      throw new PdfError("encrypted", "This PDF is password-protected. Enter the password to continue.", undefined, { cause: err });
    }
    const msg = err instanceof Error ? err.message : String(err);
    // Locked by a program that prepares what was typed.
    const prepared = opts.password === undefined ? undefined : preparedPassword(opts.password);
    if (/password/i.test(msg) && prepared !== opts.password) return loadPdf(pdf, { ...opts, password: prepared! });
    if (/password/i.test(msg)) throw new PdfError("wrong_password", "The password is not correct.", undefined, { cause: err });
    throw new PdfError("invalid_pdf", `Could not read this PDF: ${msg}`, undefined, { cause: err });
  }
  if (doc.isEncrypted && !opts.ignoreEncryption) {
    throw new PdfError("encrypted", "This PDF is password-protected. Enter the password to continue.");
  }
  if (!opts.ignoreEncryption) assertPages(doc);
  return doc;
}

/** Far more pages than any document has. */
const MOST_PAGES = 200_000;

/**
 * Every tool looks at the pages first. A damaged file has none, and one made to harm says that a page contains itself,
 * or twice the same pages that contain twice the same pages …: pdf-lib would count for ever.
 */
export function assertPages(doc: PDFDocument): void {
  const bad = (what: string) => new PdfError("invalid_pdf", `Could not read this PDF: ${what}`);
  let left = MOST_PAGES;
  const visit = (node: unknown, depth: number): void => {
    if (!(node instanceof PDFDict)) throw bad("it has no pages");
    const kids = node.lookup(PDFName.of("Kids"));
    if (!(kids instanceof PDFArray) || depth > 200) throw bad("its list of pages is damaged");
    for (let i = 0; i < kids.size(); i++) {
      if (--left < 0) throw bad("its list of pages has no end");
      const kid = kids.lookup(i);
      if (kid instanceof PDFPageTree) visit(kid, depth + 1);
    }
  };
  visit(doc.catalog instanceof PDFDict ? doc.catalog.lookup(PDFName.of("Pages")) : undefined, 0);
}

export async function createPdf(): Promise<PDFDocument> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const now = new Date();
  doc.setProducer(PRODUCER);
  doc.setCreator("Freedomscan");
  doc.setCreationDate(now);
  doc.setModificationDate(now);
  return doc;
}

/** Remove objects not reachable from the trailer (Root, Info, Encrypt). Returns how many were removed. */
export function collectGarbage(doc: PDFDocument): number {
  const ctx = doc.context;
  const seen = new Set<string>();
  const key = (r: PDFRef) => `${r.objectNumber} ${r.generationNumber}`;
  const stack: PDFObject[] = [];
  const roots = [ctx.trailerInfo.Root, ctx.trailerInfo.Info, ctx.trailerInfo.Encrypt].filter((x): x is PDFObject => x !== undefined);
  stack.push(...roots);
  while (stack.length) {
    const obj = stack.pop()!;
    if (obj instanceof PDFRef) {
      const k = key(obj);
      if (seen.has(k)) continue;
      seen.add(k);
      const target = ctx.lookup(obj);
      if (target) stack.push(target);
    } else if (obj instanceof PDFDict) {
      for (const [, v] of obj.entries()) stack.push(v);
    } else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) stack.push(obj.get(i));
    } else if (obj instanceof PDFStream) {
      stack.push(obj.dict);
    }
  }
  let removed = 0;
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (!seen.has(key(ref))) {
      ctx.delete(ref);
      removed++;
    }
  }
  return removed;
}

export interface SaveOptions {
  /** Drop unreachable objects first (default true). */
  gc?: boolean;
  /** Keep ModDate/Producer untouched (default false). */
  keepInfo?: boolean;
  useObjectStreams?: boolean;
}

export async function savePdf(doc: PDFDocument, opts: SaveOptions = {}): Promise<Uint8Array> {
  if (!opts.keepInfo) {
    doc.setProducer(PRODUCER);
    doc.setModificationDate(new Date());
  }
  await doc.flush();
  if (opts.gc !== false) collectGarbage(doc);
  lockStrings(doc.context);
  return doc.save({ useObjectStreams: opts.useObjectStreams ?? true, addDefaultPage: false, updateFieldAppearances: false });
}

/** 1-based page numbers → validated 0-based indices (dedupe optional). */
export function pageIndices(pages: readonly number[] | undefined, pageCount: number, what = "pages"): number[] {
  if (pages === undefined) return Array.from({ length: pageCount }, (_, i) => i);
  if (!Array.isArray(pages)) throw new PdfError("invalid_argument", `${what} must be an array of page numbers`);
  return pages.map((p) => {
    if (!Number.isInteger(p) || p < 1 || p > pageCount) {
      throw new PdfError("page_out_of_range", `Page ${String(p)} does not exist (this PDF has ${pageCount} page${pageCount === 1 ? "" : "s"})`, {
        page: p,
        pageCount,
      });
    }
    return p - 1;
  });
}

export function nameOf(dict: PDFDict, key: string): string | undefined {
  const v = dict.lookup(PDFName.of(key));
  return v instanceof PDFName ? v.decodeText() : undefined;
}
