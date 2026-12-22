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
  PDFRef,
  PDFStream,
  type PDFObject,
} from "@cantoo/pdf-lib";
import { PdfError } from "./errors.ts";
import { isPdfHeader } from "./util/bytes.ts";
import type { PdfBytes } from "./types.ts";

export const PRODUCER = "Freedomscan (@freedomscan/pdf)";

export interface LoadOptions {
  password?: string;
  /** Load an encrypted file without decrypting (structure only; strings/streams unreadable). */
  ignoreEncryption?: boolean;
}

export async function loadPdf(pdf: PdfBytes, opts: LoadOptions = {}): Promise<PDFDocument> {
  if (!(pdf instanceof Uint8Array) || pdf.length < 8 || !isPdfHeader(pdf)) {
    throw new PdfError("invalid_pdf", "This file is not a PDF (missing %PDF header)");
  }
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(pdf, {
      updateMetadata: false,
      ignoreEncryption: opts.ignoreEncryption ?? false,
      ...(opts.password !== undefined ? { password: opts.password } : {}),
    });
  } catch (err) {
    if (err instanceof EncryptedPDFError) {
      throw new PdfError("encrypted", "This PDF is password-protected. Enter the password to continue.", undefined, { cause: err });
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (/password/i.test(msg)) throw new PdfError("wrong_password", "The password is not correct.", undefined, { cause: err });
    throw new PdfError("invalid_pdf", `Could not read this PDF: ${msg}`, undefined, { cause: err });
  }
  if (doc.isEncrypted && !opts.ignoreEncryption) {
    throw new PdfError("encrypted", "This PDF is password-protected. Enter the password to continue.");
  }
  return doc;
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
