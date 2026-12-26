import { jpegsToPdf } from "@freedomscan/pdf/photos";
import type { UploadFile } from "../api/types.ts";
import type { CapturedPage } from "./types.ts";

export interface BuildResult {
  files: UploadFile[];
  /** True when PDF creation failed and the pages are sent as JPEGs instead. */
  usedFallback: boolean;
}

/** Item names come from the requester; keep them readable but safe as file names. */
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

/**
 * One item's pages → files to upload: all photos become ONE PDF (the JPEGs go in as they are);
 * uploaded PDFs stay what they are. If the PDF cannot be made (no memory for it), the photos are sent
 * as JPEGs — never a dead end.
 */
export async function buildUploads(
  itemName: string,
  pages: CapturedPage[],
  opts: { title?: string; language?: string; makePdf?: typeof jpegsToPdf } = {},
): Promise<BuildResult> {
  const base = safeFileName(itemName);
  const images = pages.filter((p) => p.kind === "image");
  const pdfs = pages.filter((p) => p.kind === "pdf");
  const files: UploadFile[] = [];
  let usedFallback = false;

  if (images.length > 0) {
    try {
      const jpegs = await Promise.all(images.map(async (p) => ({ bytes: new Uint8Array(await p.blob.arrayBuffer()), dpi: pageDpi(p.width ?? 1, p.height ?? 1) })));
      const bytes = (opts.makePdf ?? jpegsToPdf)(jpegs, { title: opts.title ?? itemName, ...(opts.language ? { language: opts.language } : {}) });
      if (!bytes) throw new Error("not a JPEG");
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
          mimeType: "image/jpeg",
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
