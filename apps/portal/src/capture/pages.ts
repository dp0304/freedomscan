import { DecodeError } from "./photoErrors.ts";
import type { MadePhoto } from "./photo.ts";
import { newPageId, pageOf, type CapturedPage } from "./types.ts";

/** Client-side cap for what is sent as it is, a PDF; the server enforces its own limits on type and size (§9.5). */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export type FileProblem =
  | { kind: "too_large"; name: string }
  | { kind: "unreadable"; name: string }
  /** An iPhone's photo in a browser that can't open those. */
  | { kind: "heic"; name: string }
  | { kind: "pdf_too_long"; name: string; pages: number; max: number };

export interface PagesFromFilesResult {
  pages: CapturedPage[];
  problems: FileProblem[];
  /** Images left out because the item's page limit was reached. */
  skipped: number;
}

export interface PageFileDeps {
  /** Opens a photo and makes a scan of it (`photoToPage`). */
  make(file: File): Promise<MadePhoto>;
  countPdfPages?: (bytes: Uint8Array) => Promise<number | null>;
  source: CapturedPage["source"];
  /** `file` is next. */
  onFile?(file: File): void;
  /** A page is there: no need to wait for the others. */
  onPage?(page: CapturedPage): void;
  /** Nobody wants the rest. */
  signal?: AbortSignal;
}

function isPdf(file: File): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

function isImage(file: File): boolean {
  return file.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(file.name);
}

/** What is looked through at a time: some 30 ms on a phone. */
const PIECE = 2 * 1024 * 1024;
/** Longer than anything that is looked for. */
const OVERLAP = 64;

/**
 * Counts the pages straight from the bytes (`/Type /Page` objects, not `/Pages`), and says whether that can be trusted:
 * object streams hide page objects and incremental updates (or linearization) repeat them, so those files need a real
 * parser. The page has its turn between two pieces of a large file.
 */
export async function scanPdf(bytes: Uint8Array): Promise<{ count: number | null; reliable: boolean }> {
  const latin = new TextDecoder("latin1");
  if (latin.decode(bytes.subarray(0, 5)) !== "%PDF-") return { count: null, reliable: false };
  let count = 0;
  let ends = 0;
  let hidden = false;
  for (let at = 0; at < bytes.length; at += PIECE) {
    if (at > 0) await new Promise((turn) => setTimeout(turn));
    const found = /\/Type\s*\/Page(?![A-Za-z])|%%EOF|\/ObjStm\b/g;
    const text = latin.decode(bytes.subarray(at, at + PIECE + OVERLAP));
    for (let m = found.exec(text); m && m.index < PIECE; m = found.exec(text)) {
      if (m[0] === "%%EOF") ends += 1;
      else if (m[0] === "/ObjStm") hidden = true;
      else count += 1;
    }
  }
  return { count: count || null, reliable: count > 0 && ends <= 1 && !hidden };
}

/**
 * Page count for an uploaded PDF. A plain byte scan when that is unambiguous; otherwise pdf.js
 * (the same lazy chunk as the share viewer, parsed in its worker) — not @freedomscan/pdf, which
 * would pull pdf-lib (~300 KB gzip) onto a phone just to count pages. Unknown → null.
 */
export async function countPdfPages(bytes: Uint8Array): Promise<number | null> {
  const quick = await scanPdf(bytes);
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

/**
 * Files picked by the sender → pages for one item, one after the other, honoring the item's page budget
 * (`budget` = pages still allowed; null = unlimited). A file that can't be used holds up none of the others.
 */
export async function pagesFromFiles(files: File[], budget: number | null, d: PageFileDeps): Promise<PagesFromFilesResult> {
  const pages: CapturedPage[] = [];
  const problems: FileProblem[] = [];
  let skipped = 0;
  let left = budget;
  const add = (page: CapturedPage) => {
    pages.push(page);
    if (left !== null) left -= page.pageCount;
    d.onPage?.(page);
  };

  for (const file of files) {
    if (d.signal?.aborted) break;
    d.onFile?.(file);
    if (isPdf(file)) {
      if (file.size > MAX_UPLOAD_BYTES) {
        problems.push({ kind: "too_large", name: file.name });
        continue;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const head = new TextDecoder("latin1").decode(bytes.subarray(0, 5));
      if (head !== "%PDF-") {
        problems.push({ kind: "unreadable", name: file.name });
        continue;
      }
      const count = (await (d.countPdfPages ?? countPdfPages)(bytes)) ?? 1;
      if (d.signal?.aborted) break;
      if (left !== null && count > left) {
        problems.push({ kind: "pdf_too_long", name: file.name, pages: count, max: budget ?? count });
        continue;
      }
      add({ id: newPageId(), kind: "pdf", blob: file, mimeType: "application/pdf", pageCount: count, name: file.name, source: "upload" });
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
      const made = await d.make(file);
      if (d.signal?.aborted) break;
      add(pageOf(made, { name: file.name, source: d.source }));
    } catch (err) {
      if (d.signal?.aborted) break;
      problems.push({ kind: err instanceof DecodeError && err.kind === "heic" ? "heic" : "unreadable", name: file.name });
    }
  }
  return { pages, problems, skipped };
}
