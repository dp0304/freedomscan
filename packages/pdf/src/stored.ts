/**
 * The photos of a scanned PDF, byte for byte as they are stored in it: whoever looks for traces of
 * editing needs the file as it was put in, and every new encoding wipes them out.
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, type PDFPage } from "@cantoo/pdf-lib";
import { loadPdf } from "./pdf.ts";
import type { PdfBytes } from "./types.ts";

export interface StoredPicture {
  /** A JPEG file. */
  bytes: Uint8Array;
  width: number;
  height: number;
}

/** One per page of `pages` (0-based, default all); null where a page is anything else than one JPEG, with or without text over it. */
export async function storedPictures(pdf: PdfBytes, opts: { pages?: readonly number[]; password?: string } = {}): Promise<(StoredPicture | null)[]> {
  const doc = await loadPdf(pdf, opts.password === undefined ? {} : { password: opts.password });
  const all = doc.getPages();
  return (opts.pages ?? all.map((_, i) => i)).map((n) => (all[n] ? pictureOf(all[n]) : null));
}

function pictureOf(page: PDFPage): StoredPicture | null {
  const parts = page.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
  const pictures = (parts?.keys() ?? []).map((k) => parts!.lookup(k)).filter((s): s is PDFRawStream => s instanceof PDFRawStream && s.dict.lookup(PDFName.of("Subtype")) === PDFName.of("Image"));
  const [one, another] = pictures;
  if (!one || another) return null;
  const filter = one.dict.lookup(PDFName.of("Filter"));
  const only = filter instanceof PDFArray && filter.size() === 1 ? filter.lookup(0) : filter;
  // A stream that is still encrypted is no JPEG yet.
  if (only !== PDFName.of("DCTDecode") || one.transform) return null;
  const side = (name: string) => one.dict.lookupMaybe(PDFName.of(name), PDFNumber)?.asNumber() ?? 0;
  return { bytes: one.contents, width: side("Width"), height: side("Height") };
}
