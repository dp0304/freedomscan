/** `@freedomscan/pdf/left-out`: a small entry of its own, for apps that draw with a pdf.js of theirs. */
import type { PDFPageProxy } from "pdfjs-dist";

/**
 * Is something missing on a page that pdf.js has just drawn? A picture it can't decode and text in a font it can't load
 * are left out, and only the console hears of it. (Such a picture is `null`, such a font the message.)
 */
export async function leftOut(page: PDFPageProxy): Promise<boolean> {
  const lost = (objs: unknown) => [...(objs as Iterable<[string, unknown]>)].flatMap(([id, data]) => (data === null || (typeof data === "string" && data) ? [id] : []));
  if (lost(page.objs).length) return true;
  // Fonts, and pictures on several pages, belong to the document: only those on this page count.
  const shared = new Set(lost(page.commonObjs));
  return shared.size > 0 && (await page.getOperatorList()).argsArray.some((args: unknown) => Array.isArray(args) && shared.has(args[0] as string));
}
