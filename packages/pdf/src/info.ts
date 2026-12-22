import type { PdfBytes, PdfInfo } from "./types.ts";
import { loadPdf } from "./pdf.ts";
import { pageFrame } from "./geometry.ts";
import { readDocumentMetaFromDoc } from "./meta.ts";

/** Page sizes, rotation, encryption, title and whether document.json is embedded. */
export async function getPdfInfo(pdf: PdfBytes): Promise<PdfInfo> {
  const doc = await loadPdf(pdf, { ignoreEncryption: true });
  const encrypted = doc.isEncrypted;
  const pages = doc.getPages().map((p) => {
    const f = pageFrame(p);
    return {
      widthPt: Math.round((f.crop.x1 - f.crop.x0) * 100) / 100,
      heightPt: Math.round((f.crop.y1 - f.crop.y0) * 100) / 100,
      rotation: f.rotation,
    };
  });
  let title: string | undefined;
  let hasDocumentMeta = false;
  if (!encrypted) {
    try {
      title = doc.getTitle() || undefined;
    } catch {
      title = undefined;
    }
    const r = readDocumentMetaFromDoc(doc);
    hasDocumentMeta = r.status === "ok";
  }
  return { pageCount: pages.length, pages, encrypted, ...(title ? { title } : {}), hasDocumentMeta, byteLength: pdf.length };
}
