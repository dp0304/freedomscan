import { PDFContext, PDFRawStream, decodePDFRawStream, type PDFDict } from "@cantoo/pdf-lib";
import { PdfError } from "../errors.ts";

/**
 * A stream of a few hundred bytes can unpack to gigabytes, and pdf-lib unpacks whatever a file holds: opening such a
 * file would freeze a browser tab, and a server for everybody. No stream of a document is larger than this (a page of
 * A3 in colour at 600 dpi has 208 MB), nor is all that says how a file is built, taken together.
 */
const MOST = 256 * 1024 * 1024;

interface Unpacking {
  buffer: Uint8Array;
  ensureBuffer(this: Unpacking, requested: number): Uint8Array;
}

/** Files being opened, and what their structure has unpacked to so far. */
let open = 0;
let unpacked = 0;

const tooLarge = () => new PdfError("invalid_pdf", "This PDF unpacks to far more than a document holds");

{
  // The class that all of pdf-lib's filters come from, which it keeps to itself.
  const some = decodePDFRawStream(PDFRawStream.of(PDFContext.create().obj({ Filter: "RunLengthDecode" }) as PDFDict, new Uint8Array(0)));
  const every = Object.getPrototypeOf(Object.getPrototypeOf(some)) as Unpacking;
  const grow = every.ensureBuffer;
  every.ensureBuffer = function (requested) {
    const had = this.buffer.byteLength;
    if (requested <= had) return this.buffer;
    if (requested > MOST || (open > 0 && unpacked > MOST)) {
      unpacked = Infinity;
      throw tooLarge();
    }
    const buffer = grow.call(this, requested);
    if (open > 0) unpacked += buffer.byteLength - had;
    return buffer;
  };
}

/** Opens a file with pdf-lib, which passes over what it can't unpack: here such a file is refused. */
export async function withinReason<T>(load: () => Promise<T>): Promise<T> {
  if (open++ === 0) unpacked = 0;
  try {
    const doc = await load();
    if (unpacked > MOST) throw tooLarge();
    return doc;
  } catch (err) {
    throw unpacked > MOST ? tooLarge() : err;
  } finally {
    open--;
  }
}
