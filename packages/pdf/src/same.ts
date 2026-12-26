/**
 * `@freedomscan/pdf/same` — do two files show the same pages?
 *
 * A title, a tag or a date that was changed on another device makes a new file with the same pages. Whoever
 * knows more about them than the PDF says (the photo, what was drawn on it, the text that was read) can go on
 * using that.
 *
 * What counts is what the pages are made of, object by object, and not how the file is laid out, numbered or
 * packed, nor what it says about itself. In doubt the answer is no.
 */
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from "@cantoo/pdf-lib";
import { loadPdf } from "./pdf.ts";
import type { PdfBytes } from "./types.ts";

const N = (s: string) => PDFName.of(s);
/** What a page may have from the tree above it. */
const INHERITED = ["Resources", "MediaBox", "CropBox", "Rotate"].map(N);
/** Where it stands in the file, and what else nobody sees. */
const UNSEEN = new Set([...INHERITED, ...["Parent", "StructParents", "Metadata", "Thumb"].map(N)]);
/** Which program made a part and when, as our own text layer says it of itself: a note, wherever it stands. */
const NOTES = new Set(["PieceInfo", "LastModified"].map(N));
/** How a stream is packed. */
const PACKING = new Set(["Length", "Filter", "DecodeParms"].map(N));
/** A page and what hangs on it have thousands of parts at most. */
const MOST = 2_000_000;

type Pair = [PDFObject | undefined, PDFObject | undefined];

/** Files that can't be read or are locked are never the same. */
export async function samePages(one: PdfBytes, other: PdfBytes): Promise<boolean> {
  try {
    const [a, b] = [await loadPdf(one, { fast: true }), await loadPdf(other, { fast: true })];
    return a.getPageCount() === b.getPageCount() && alike(a, b);
  } catch {
    return false;
  }
}

function alike(a: PDFDocument, b: PDFDocument): boolean {
  const [pagesA, pagesB] = [a.getPages(), b.getPages()];
  const number = (pages: PDFPage[]) => new Map(pages.map((p, i) => [p.ref, i]));
  const [numberA, numberB] = [number(pagesA), number(pagesB)];
  const open: Pair[] = pagesA.flatMap((p, i) => pagePairs(p, pagesB[i]!));
  // Form fields and layers that can be switched off belong to the file, and are seen on its pages.
  for (const key of ["AcroForm", "OCProperties"]) open.push([a.catalog.get(N(key)), b.catalog.get(N(key))]);

  const compared = new Set<string>();
  for (let n = 0; open.length > 0; n++) {
    if (n > MOST) return false;
    let [x, y] = open.pop()!;
    if (x instanceof PDFRef && y instanceof PDFRef) {
      // A link to a page: it leads to the same one.
      const [i, j] = [numberA.get(x), numberB.get(y)];
      if (i !== j) return false;
      if (i !== undefined) continue;
      const both = `${x.tag}|${y.tag}`;
      if (compared.has(both)) continue;
      compared.add(both);
    }
    x = known(a.context.lookup(x));
    y = known(b.context.lookup(y));
    if (x === y) continue;
    if (!x || !y) return false;
    if (x instanceof PDFStream || y instanceof PDFStream) {
      if (!(x instanceof PDFRawStream && y instanceof PDFRawStream)) return false;
      const packed = sameBytes(x.contents, y.contents);
      // A stream that is still locked can't be told from another one.
      if (x.transform || y.transform || (!packed && !sameUnpacked(x, y))) return false;
      open.push(...dictPairs(x.dict, y.dict, packed ? LENGTH : PACKING));
    } else if (x instanceof PDFDict && y instanceof PDFDict) {
      open.push(...dictPairs(x, y));
    } else if (x instanceof PDFArray && y instanceof PDFArray) {
      if (x.size() !== y.size()) return false;
      for (let i = 0; i < x.size(); i++) open.push([x.get(i), y.get(i)]);
    } else if (!sameValue(x, y)) return false;
  }
  return true;
}

const LENGTH = new Set([N("Length")]);

const known = (x: PDFObject | undefined): PDFObject | undefined => (x === PDFNull ? undefined : x);

function pagePairs(a: PDFPage, b: PDFPage): Pair[] {
  return [...dictPairs(a.node, b.node, UNSEEN), ...INHERITED.map((key): Pair => [a.node.getInheritableAttribute(key), b.node.getInheritableAttribute(key)])];
}

function dictPairs(a: PDFDict, b: PDFDict, without: ReadonlySet<PDFName> = new Set()): Pair[] {
  const keys = new Set([...a.keys(), ...b.keys()].filter((k) => !without.has(k) && !NOTES.has(k)));
  return [...keys].map((k): Pair => [a.get(k), b.get(k)]);
}

function sameValue(x: PDFObject, y: PDFObject): boolean {
  if (x instanceof PDFNumber && y instanceof PDFNumber) return Math.abs(x.asNumber() - y.asNumber()) < 1e-6;
  if (x instanceof PDFBool && y instanceof PDFBool) return x.asBoolean() === y.asBoolean();
  const text = (o: PDFObject) => (o instanceof PDFString || o instanceof PDFHexString ? o.asBytes() : null);
  const [s, t] = [text(x), text(y)];
  // (Names are one object each.)
  return s !== null && t !== null && sameBytes(s, t);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Another program may have packed the same content anew. (A picture's own packing can't be undone: then they differ.) */
function sameUnpacked(x: PDFRawStream, y: PDFRawStream): boolean {
  try {
    return sameBytes(decodePDFRawStream(x).decode(), decodePDFRawStream(y).decode());
  } catch {
    return false;
  }
}
