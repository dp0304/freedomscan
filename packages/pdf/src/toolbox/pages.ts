/**
 * Page-level tools (§8.4): merge, split, page edit, encrypt/decrypt. Every tool returns NEW bytes.
 * Page numbers are 1-based.
 */
import { PDFName, PDFNumber, PDFRef, degrees, type PDFDocument, type PDFPage } from "@cantoo/pdf-lib";
import type { PaperSize } from "@freedomscan/schema";
import type { PageOp, PdfBytes, SplitSpec } from "../types.ts";
import { PdfError, invalidArg } from "../errors.ts";
import { createPdf, loadPdf, pageIndices, savePdf } from "../pdf.ts";
import { paperSizePt } from "../create.ts";
import { boxToUserRect, normalizeBox, normalizeRotation, pageFrame } from "../geometry.ts";
import { copyBytes } from "../util/bytes.ts";

async function loadInput(pdf: PdfBytes, label: string): Promise<PDFDocument> {
  try {
    return await loadPdf(pdf);
  } catch (e) {
    if (e instanceof PdfError) throw new PdfError(e.code, `${label}: ${e.message}`, e.details, { cause: e });
    throw e;
  }
}

/** Concatenate PDFs (optionally a subset of pages of each, in the given order). */
export async function mergePdfs(inputs: (PdfBytes | { pdf: PdfBytes; pages?: number[] })[]): Promise<PdfBytes> {
  if (!Array.isArray(inputs) || inputs.length === 0) throw invalidArg("mergePdfs needs at least one PDF");
  const out = await createPdf();
  for (const [i, input] of inputs.entries()) {
    const bytes = input instanceof Uint8Array ? input : input?.pdf;
    if (!(bytes instanceof Uint8Array)) throw invalidArg(`Input ${i + 1} is not PDF bytes`);
    const src = await loadInput(bytes, `File ${i + 1}`);
    const indices = pageIndices(input instanceof Uint8Array ? undefined : input.pages, src.getPageCount());
    if (i === 0) copyDocInfo(src, out);
    const copied = await out.copyPages(src, indices);
    for (const p of copied) out.addPage(p);
  }
  return savePdf(out);
}

const PDFNameLang = PDFName.of("Lang");

function copyDocInfo(src: PDFDocument, out: PDFDocument): void {
  const title = src.getTitle();
  if (title) out.setTitle(title);
  const lang = src.catalog.get(PDFNameLang);
  if (lang) out.catalog.set(PDFNameLang, lang);
}


/** Split into several PDFs by ranges, every N pages, or explicit page groups. */
export async function splitPdf(pdf: PdfBytes, spec: SplitSpec): Promise<PdfBytes[]> {
  const src = await loadPdf(pdf);
  const n = src.getPageCount();
  let groups: number[][];
  if (spec && "ranges" in spec) {
    if (!Array.isArray(spec.ranges) || spec.ranges.length === 0) throw invalidArg("ranges must not be empty");
    groups = spec.ranges.map((r) => {
      if (!Array.isArray(r) || r.length !== 2) throw invalidArg("Each range must be [from, to]");
      const [a, b] = r;
      pageIndices([a, b], n, "range");
      if (a > b) throw invalidArg(`Range ${a}–${b} is reversed`);
      return Array.from({ length: b - a + 1 }, (_, k) => a + k);
    });
  } else if (spec && "everyN" in spec) {
    if (!Number.isInteger(spec.everyN) || spec.everyN < 1) throw invalidArg("everyN must be a positive integer");
    groups = [];
    for (let p = 1; p <= n; p += spec.everyN) groups.push(Array.from({ length: Math.min(spec.everyN, n - p + 1) }, (_, k) => p + k));
  } else if (spec && "groups" in spec) {
    if (!Array.isArray(spec.groups) || spec.groups.length === 0 || spec.groups.some((g) => !Array.isArray(g) || g.length === 0)) {
      throw invalidArg("groups must be non-empty arrays of page numbers");
    }
    groups = spec.groups;
  } else throw invalidArg("Unknown split spec (use ranges, everyN or groups)");

  const parts: PdfBytes[] = [];
  for (const g of groups) {
    const out = await createPdf();
    copyDocInfo(src, out);
    const copied = await out.copyPages(src, pageIndices(g, n));
    for (const p of copied) out.addPage(p);
    parts.push(await savePdf(out));
  }
  return parts;
}

function blankSize(doc: PDFDocument, neighbor: PDFPage | undefined, size: PaperSize | undefined): [number, number] {
  if (size) {
    if (size !== "A4" && size !== "Letter") throw invalidArg(`Unknown page size ${String(size)}`);
    return paperSizePt(size);
  }
  const ref = neighbor ?? doc.getPages()[0];
  if (!ref) return paperSizePt("A4");
  const f = pageFrame(ref);
  return [f.width, f.height];
}

/**
 * Apply page operations in order; each op sees the result of the previous ones.
 * The embedded document.json is kept as is — callers update it (page count etc.) with embedDocumentMeta.
 */
export async function editPages(pdf: PdfBytes, ops: PageOp[]): Promise<PdfBytes> {
  if (!Array.isArray(ops)) throw invalidArg("ops must be an array");
  const doc = await loadPdf(pdf);
  for (const [i, op] of ops.entries()) {
    const count = doc.getPageCount();
    switch (op?.op) {
      case "rotate": {
        if (![90, 180, 270].includes(op.degrees)) throw invalidArg("Rotation must be 90, 180 or 270 degrees");
        for (const idx of new Set(pageIndices(op.pages, count))) {
          const page = doc.getPage(idx);
          page.setRotation(degrees(normalizeRotation(page.getRotation().angle + op.degrees)));
        }
        break;
      }
      case "delete": {
        const del = [...new Set(pageIndices(op.pages, count))].sort((a, b) => b - a);
        if (del.length >= count) throw invalidArg("A PDF must keep at least one page");
        for (const idx of del) doc.removePage(idx);
        break;
      }
      case "reorder": {
        const order = pageIndices(op.order, count, "order");
        if (order.length !== count || new Set(order).size !== count) throw invalidArg(`order must list every page 1–${count} exactly once`);
        const pages = doc.getPages();
        setPageOrder(doc, order.map((k) => pages[k]!));
        break;
      }
      case "insert_blank": {
        const after = insertionPoint(op.after, count);
        const size = blankSize(doc, doc.getPages()[Math.max(0, after - 1)], op.size);
        doc.insertPage(after, size);
        break;
      }
      case "insert_pdf": {
        const after = insertionPoint(op.after, count);
        const other = await loadInput(op.pdf, "Inserted PDF");
        const copied = await doc.copyPages(other, pageIndices(op.pages, other.getPageCount()));
        copied.forEach((p, k) => doc.insertPage(after + k, p));
        break;
      }
      case "crop": {
        const box = normalizeBox(op.box, "crop box");
        if (box[2] - box[0] < 0.01 || box[3] - box[1] < 0.01) throw invalidArg("The crop box is too small");
        for (const idx of new Set(pageIndices(op.pages, count))) {
          const page = doc.getPage(idx);
          const r = boxToUserRect(pageFrame(page), box);
          page.setCropBox(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
        }
        break;
      }
      default:
        throw invalidArg(`Unknown page operation #${i + 1}: ${JSON.stringify((op as { op?: unknown })?.op)}`);
    }
  }
  return savePdf(doc);
}

/**
 * Replace the page tree with a flat one in the given order. (pdf-lib's removePage deletes the page
 * object, so remove + insert cannot be used to move pages.) Inherited attributes are pushed down.
 */
function setPageOrder(doc: PDFDocument, pages: PDFPage[]): void {
  const rootRef = doc.catalog.get(PDFName.of("Pages"));
  if (!(rootRef instanceof PDFRef)) throw new PdfError("invalid_pdf", "The page tree root is not an indirect object");
  for (const p of pages) {
    for (const key of ["Resources", "MediaBox", "CropBox", "Rotate"]) {
      const name = PDFName.of(key);
      if (!p.node.has(name)) {
        const v = p.node.getInheritableAttribute(name);
        if (v !== undefined) p.node.set(name, v);
      }
    }
  }
  const root = doc.catalog.Pages();
  root.set(PDFName.of("Kids"), doc.context.obj(pages.map((p) => p.ref)));
  root.set(PDFName.of("Count"), PDFNumber.of(pages.length));
  for (const p of pages) p.node.setParent(rootRef);
  // pdf-lib caches the page list.
  const internals = doc as unknown as { pageCache: { invalidate(): void }; pageCount?: number };
  internals.pageCache.invalidate();
  internals.pageCount = pages.length;
}

function insertionPoint(after: number, count: number): number {
  if (!Number.isInteger(after) || after < 0 || after > count) {
    throw new PdfError("page_out_of_range", `Cannot insert after page ${String(after)} (this PDF has ${count} pages; use 0 for the start)`, { after, pageCount: count });
  }
  return after;
}

/** Password-protect (AES-256). Without `ownerPassword` the user password is also the owner password. */
export async function encryptPdf(pdf: PdfBytes, opts: { userPassword: string; ownerPassword?: string }): Promise<PdfBytes> {
  if (!opts || typeof opts.userPassword !== "string" || opts.userPassword.length === 0) throw invalidArg("A non-empty password is required");
  const doc = await loadPdf(pdf);
  doc.encrypt({
    userPassword: opts.userPassword,
    ownerPassword: opts.ownerPassword || opts.userPassword,
    permissions: { printing: "highResolution", modifying: true, copying: true, annotating: true, fillingForms: true, contentAccessibility: true, documentAssembly: true },
  });
  return savePdf(doc, { useObjectStreams: false });
}

/** Remove the password from a PDF the user knows the password for. Unencrypted input is returned as a copy. */
export async function decryptPdf(pdf: PdfBytes, password: string): Promise<PdfBytes> {
  const probe = await loadPdf(pdf, { ignoreEncryption: true });
  if (!probe.isEncrypted) return copyBytes(pdf);
  const doc = await loadPdf(pdf, { password: password ?? "" });
  return savePdf(doc);
}
