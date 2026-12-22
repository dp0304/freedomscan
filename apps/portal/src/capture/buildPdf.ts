import type { PageSpec } from "@freedomscan/pdf";
import type { UploadFile } from "../api/types.ts";
import type { CapturedPage } from "./types.ts";

export interface PdfLike {
  imagesToPdf(pages: PageSpec[], opts?: { title?: string; author?: string; language?: string }): Promise<Uint8Array>;
}

export interface BuildResult {
  files: UploadFile[];
  /** True when PDF creation failed and the pages are sent as JPEGs instead. */
  usedFallback: boolean;
}

/** Item names come from the requester; keep them readable but safe as file names. */
let pdfLib: Promise<PdfLike> | null = null;
/** Loads @freedomscan/pdf once (it is large); `warmPdfLibrary` starts that early, while the sender scans. */
export function loadPdfLibrary(): Promise<PdfLike> {
  pdfLib ??= import("@freedomscan/pdf").catch((e: unknown) => {
    pdfLib = null;
    throw e;
  });
  return pdfLib;
}

export function warmPdfLibrary(): void {
  const start = () => void loadPdfLibrary().catch(() => undefined);
  const w = globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(start, { timeout: 3000 });
  else setTimeout(start, 500);
}

export function safeFileName(name: string, fallback = "document"): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 80)
    .trim();
  return cleaned || fallback;
}

/** DPI that makes a page come out about 11 in on its long side (A4/Letter-like on screen and paper). */
export function pageDpi(width: number, height: number): number {
  return Math.max(72, Math.round(Math.max(width, height) / 11));
}

function looksLikePdf(bytes: unknown): bytes is Uint8Array {
  return bytes instanceof Uint8Array && bytes.length > 8 && new TextDecoder("latin1").decode(bytes.subarray(0, 5)) === "%PDF-";
}

/**
 * One item's pages → files to upload: all photos become ONE PDF via @freedomscan/pdf `imagesToPdf`
 * (canvas-encoded JPEGs, no re-encode); uploaded PDFs go as they are. If the PDF library is not
 * available ("not implemented") or fails, the photos are sent as JPEGs — never a dead end.
 */
export async function buildUploads(
  itemName: string,
  pages: CapturedPage[],
  opts: { title?: string; language?: string; loadPdf?: () => Promise<PdfLike> } = {},
): Promise<BuildResult> {
  const base = safeFileName(itemName);
  const images = pages.filter((p) => p.kind === "image");
  const pdfs = pages.filter((p) => p.kind === "pdf");
  const files: UploadFile[] = [];
  let usedFallback = false;

  if (images.length > 0) {
    try {
      const lib = await (opts.loadPdf ?? loadPdfLibrary)();
      const specs: PageSpec[] = [];
      for (const p of images) {
        const width = p.width ?? 1;
        const height = p.height ?? 1;
        specs.push({
          image: {
            bytes: new Uint8Array(await p.blob.arrayBuffer()),
            mimeType: p.mimeType === "image/png" ? "image/png" : "image/jpeg",
            width,
            height,
            dpi: pageDpi(width, height),
          },
          size: "fit",
        });
      }
      const bytes = await lib.imagesToPdf(specs, { title: opts.title ?? itemName, ...(opts.language ? { language: opts.language } : {}) });
      if (!looksLikePdf(bytes)) throw new Error("imagesToPdf returned no PDF");
      files.push({
        blob: new Blob([bytes as BlobPart], { type: "application/pdf" }),
        fileName: `${base}.pdf`,
        mimeType: "application/pdf",
        pages: images.length,
      });
    } catch {
      usedFallback = true;
      images.forEach((p, i) => {
        files.push({
          blob: p.blob,
          fileName: images.length === 1 ? `${base}.jpg` : `${base} ${i + 1}.jpg`,
          mimeType: p.mimeType === "image/png" ? "image/png" : "image/jpeg",
          pages: 1,
        });
      });
    }
  }

  pdfs.forEach((p, i) => {
    const name = p.name && /\.pdf$/i.test(p.name) ? safeFileName(p.name) : `${base}${pdfs.length > 1 || images.length ? ` ${i + 1}` : ""}.pdf`;
    files.push({ blob: p.blob, fileName: name, mimeType: "application/pdf", pages: p.pageCount });
  });

  return { files, usedFallback };
}
