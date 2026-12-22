import { decodeImageFile } from "./frames.ts";
import { newPageId, objectUrl, type CapturedPage } from "./types.ts";

/** Client-side cap; the server enforces its own limits on type and size (§9.5). */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export type FileProblem =
  | { kind: "too_large"; name: string }
  | { kind: "unreadable"; name: string }
  | { kind: "pdf_too_long"; name: string; pages: number; max: number };

export interface PagesFromFilesResult {
  pages: CapturedPage[];
  problems: FileProblem[];
  /** Images left out because the item's page limit was reached. */
  skipped: number;
}

export interface PageFileDeps {
  decode: typeof decodeImageFile;
  countPdfPages: (bytes: Uint8Array) => Promise<number | null>;
  /** Optional cleanup for photos from the native camera (edge + perspective + filter). */
  clean?: (file: Blob) => Promise<{ blob: Blob; width: number; height: number; cleaned: boolean } | null>;
}

function isPdf(file: File): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

function isImage(file: File): boolean {
  return file.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(file.name);
}

/** Rough page count straight from the bytes: `/Type /Page` objects (not `/Pages`). */
export function heuristicPdfPageCount(bytes: Uint8Array): number | null {
  return scanPdf(bytes).count;
}

/**
 * The byte scan, plus whether it can be trusted: object streams hide page objects and
 * incremental updates (or linearization) repeat them, so those files need a real parser.
 */
export function scanPdf(bytes: Uint8Array): { count: number | null; reliable: boolean } {
  const text = new TextDecoder("latin1").decode(bytes);
  if (!text.startsWith("%PDF-")) return { count: null, reliable: false };
  const m = text.match(/\/Type\s*\/Page(?![A-Za-z])/g);
  const count = m && m.length > 0 ? m.length : null;
  const eofs = text.match(/%%EOF/g)?.length ?? 0;
  return { count, reliable: count !== null && eofs <= 1 && !/\/ObjStm\b/.test(text) };
}

/**
 * Page count for an uploaded PDF. A plain byte scan when that is unambiguous; otherwise pdf.js
 * (the same lazy chunk as the share viewer, parsed in its worker) — not @freedomscan/pdf, which
 * would pull pdf-lib (~300 KB gzip) onto a phone just to count pages. Unknown → null.
 */
export async function countPdfPages(bytes: Uint8Array): Promise<number | null> {
  const quick = scanPdf(bytes);
  if (quick.reliable) return quick.count;
  try {
    const { loadPdfjs } = await import("../share/pdfjs.ts");
    const lib = await loadPdfjs();
    const task = lib.getDocument({ data: bytes.slice(), disableAutoFetch: true, enableXfa: false });
    try {
      const doc = await task.promise;
      if (Number.isInteger(doc.numPages) && doc.numPages > 0) return doc.numPages;
    } finally {
      void task.destroy();
    }
  } catch {
    /* encrypted, damaged, or pdf.js unavailable (offline) */
  }
  return quick.count;
}

const DEFAULT_DEPS: PageFileDeps = { decode: decodeImageFile, countPdfPages };

/**
 * Files picked by the sender → pages for one item, honoring the item's page budget
 * (`budget` = pages still allowed; null = unlimited).
 */
export async function pagesFromFiles(files: File[], budget: number | null, deps: Partial<PageFileDeps> = {}): Promise<PagesFromFilesResult> {
  const d = { ...DEFAULT_DEPS, ...deps };
  const pages: CapturedPage[] = [];
  const problems: FileProblem[] = [];
  let skipped = 0;
  let left = budget;

  for (const file of files) {
    if (file.size > MAX_UPLOAD_BYTES) {
      problems.push({ kind: "too_large", name: file.name });
      continue;
    }
    if (isPdf(file)) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const head = new TextDecoder("latin1").decode(bytes.subarray(0, 5));
      if (head !== "%PDF-") {
        problems.push({ kind: "unreadable", name: file.name });
        continue;
      }
      const counted = await d.countPdfPages(bytes);
      const count = counted ?? 1;
      if (left !== null && count > left) {
        problems.push({ kind: "pdf_too_long", name: file.name, pages: count, max: budget ?? count });
        continue;
      }
      pages.push({
        id: newPageId(),
        kind: "pdf",
        blob: file,
        mimeType: "application/pdf",
        pageCount: count,
        name: file.name,
        source: "upload",
      });
      if (left !== null) left -= count;
      continue;
    }
    if (!isImage(file)) {
      problems.push({ kind: "unreadable", name: file.name });
      continue;
    }
    if (left !== null && left <= 0) {
      skipped += 1;
      continue;
    }
    try {
      const cleaned = d.clean ? await d.clean(file) : null;
      const img = cleaned ?? (await d.decode(file));
      pages.push({
        id: newPageId(),
        kind: "image",
        blob: img.blob,
        mimeType: "image/jpeg",
        pageCount: 1,
        width: img.width,
        height: img.height,
        url: objectUrl(img.blob),
        name: file.name,
        source: d.clean ? "camera" : "upload",
        cleaned: Boolean(cleaned?.cleaned),
      });
      if (left !== null) left -= 1;
    } catch {
      problems.push({ kind: "unreadable", name: file.name });
    }
  }
  return { pages, problems, skipped };
}
