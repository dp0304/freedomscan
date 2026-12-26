/**
 * `@freedomscan/pdf/photos` — JPEG pages → one PDF, without pdf-lib: 2 KB of code instead of 290 KB,
 * for web pages that only put photos or scans together. The pixels of every JPEG go in as they are;
 * where and when it was taken stays behind.
 *
 * It has no text layer, no document.json and takes no other picture formats. `imagesToPdf` does all
 * that; its pages have the same sizes and places, because both ask `placePicture`.
 */
import { PAPER_MM, type PaperSize } from "@freedomscan/schema";
import type { Rect } from "./geometry.ts";
import type { PdfBytes } from "./types.ts";
import { onlyPicture, orientationSwaps, orientedImageMatrix, parseJpeg } from "./image/sniff.ts";
import { concatBytes, hex4, latin1Bytes } from "./util/bytes.ts";
import { fmt } from "./util/num.ts";

/** For photos that leave as files of their own. */
export { onlyPicture };

export const PRODUCER = "Freedomscan (@freedomscan/pdf)";

/** Largest page side Acrobat accepts without UserUnit (200 in). */
export const MAX_PAGE_PT = 14_400;
const MM_TO_PT = 72 / 25.4;

export function paperSizePt(size: PaperSize, landscape = false): [number, number] {
  const mm = PAPER_MM[size];
  const w = mm.width * MM_TO_PT;
  const h = mm.height * MM_TO_PT;
  return landscape ? [h, w] : [w, h];
}

/**
 * The page for a picture of `width` × `height` pixels as it is shown: "fit" is the picture at its
 * density, a paper size puts it in the middle and never enlarges it.
 */
export function placePicture(width: number, height: number, dpi: number, size: "fit" | PaperSize = "fit"): { page: [number, number]; place: Rect } {
  let w = (width / dpi) * 72;
  let h = (height / dpi) * 72;
  const tooBig = Math.max(w, h) / MAX_PAGE_PT;
  if (tooBig > 1) {
    w /= tooBig;
    h /= tooBig;
  }
  if (size === "fit") return { page: [w, h], place: { x0: 0, y0: 0, x1: w, y1: h } };
  const page = paperSizePt(size, w > h);
  const scale = Math.min(1, page[0] / w, page[1] / h);
  const x0 = (page[0] - w * scale) / 2;
  const y0 = (page[1] - h * scale) / 2;
  return { page, place: { x0, y0, x1: x0 + w * scale, y1: y0 + h * scale } };
}

export interface JpegPage {
  bytes: Uint8Array;
  /** Default: what the file says, else 300. */
  dpi?: number;
  size?: "fit" | PaperSize;
}

/** Any text, as PDF wants it: UTF-16 with a byte order mark. */
function textString(text: string): string {
  let hex = "FEFF";
  for (let i = 0; i < text.length; i++) hex += hex4(text.charCodeAt(i));
  return `<${hex}>`;
}

function dateString(d: Date): string {
  return `(D:${d.toISOString().replace(/\D/g, "").slice(0, 14)}Z)`;
}

/** Null when one of the pictures is not a JPEG that can go in as it is (CMYK, damaged): use `imagesToPdf`. */
export function jpegsToPdf(pages: readonly JpegPage[], opts: { title?: string; language?: string } = {}): PdfBytes | null {
  if (pages.length === 0) return null;
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const write = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? latin1Bytes(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, dict: string, stream?: Uint8Array) => {
    offsets[id] = length;
    write(`${id} 0 obj\n${dict}\n`);
    if (stream) {
      write("stream\n");
      write(stream);
      write("\nendstream\n");
    }
    write("endobj\n");
  };
  // 1 catalog, 2 page tree, 3 info; then page, content and picture of every page.
  const first = (i: number) => 4 + i * 3;

  // The second line marks the file as binary for old transfer tools.
  write("%PDF-1.7\n%\xE2\xE3\xCF\xD3\n");
  const language = opts.language && /^[A-Za-z0-9-]+$/.test(opts.language) ? ` /Lang (${opts.language})` : "";
  object(1, `<< /Type /Catalog /Pages 2 0 R${language}${opts.title ? " /ViewerPreferences << /DisplayDocTitle true >>" : ""} >>`);
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${first(i)} 0 R`).join(" ")}] >>`);
  const now = dateString(new Date());
  object(3, `<< ${opts.title ? `/Title ${textString(opts.title)} ` : ""}/Creator (Freedomscan) /Producer (${PRODUCER.replace(/[()\\]/g, "\\$&")}) /CreationDate ${now} /ModDate ${now} >>`);

  for (const [i, spec] of pages.entries()) {
    const jpeg = parseJpeg(spec.bytes);
    const picture = onlyPicture(spec.bytes);
    if (!jpeg || (jpeg.components !== 1 && jpeg.components !== 3)) return null;
    const turned = orientationSwaps(jpeg.orientation);
    const dpi = spec.dpi && spec.dpi > 0 ? spec.dpi : (jpeg.dpi ?? 300);
    const { page, place } = placePicture(turned ? jpeg.height : jpeg.width, turned ? jpeg.width : jpeg.height, dpi, spec.size);
    const id = first(i);
    const matrix = orientedImageMatrix(jpeg.orientation, place.x0, place.y0, place.x1 - place.x0, place.y1 - place.y0);
    const content = latin1Bytes(`q\n${matrix.map((v) => fmt(v, 4)).join(" ")} cm\n/P Do\nQ`);
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(page[0], 4)} ${fmt(page[1], 4)}] /Resources << /XObject << /P ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
    object(id + 1, `<< /Length ${content.length} >>`, content);
    object(
      id + 2,
      `<< /Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height} /ColorSpace /${jpeg.components === 1 ? "DeviceGray" : "DeviceRGB"} /BitsPerComponent 8 /Filter /DCTDecode /Length ${picture.length} >>`,
      picture,
    );
  }

  const count = first(pages.length);
  const xref = length;
  write(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id++) write(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  write(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return concatBytes(chunks);
}
