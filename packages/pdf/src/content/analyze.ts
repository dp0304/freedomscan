/**
 * Content analysis: which image XObjects a page draws and where (CTM tracking through q/Q/cm and
 * nested Form XObjects), and whether the page has text/vector content besides our text layer.
 * Used by compressPdf (effective DPI) and redact (burning boxes into page images).
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, type PDFPage } from "@cantoo/pdf-lib";
import { parseContentStream, isName } from "./tokenizer.ts";
import { decodeStream, isTextLayerForm } from "../textlayer.ts";
import { IDENTITY, multiply, type Matrix } from "../util/num.ts";
import { concatBytes } from "../util/bytes.ts";

export interface ImageUse {
  ref: PDFRef;
  stream: PDFRawStream;
  /** Maps the unit square to page user space. */
  ctm: Matrix;
}

export interface PageAnalysis {
  images: ImageUse[];
  /** Text drawn outside Freedomscan's invisible text layer. */
  hasOtherText: boolean;
  /** Filled/stroked paths or shadings. */
  hasVector: boolean;
  inlineImages: number;
  /** Something could not be analyzed (deep nesting, unreadable stream). */
  incomplete: boolean;
}

const PAINT = new Set(["f", "F", "f*", "S", "s", "B", "B*", "b", "b*", "sh"]);
const TEXT = new Set(["Tj", "TJ", "'", '"']);

export function pageContentBytes(page: PDFPage): Uint8Array | null {
  const contents = page.node.Contents();
  const streams: PDFStream[] = [];
  if (contents instanceof PDFStream) streams.push(contents);
  else if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) {
      const s = contents.lookup(i);
      if (s instanceof PDFStream) streams.push(s);
    }
  }
  try {
    const parts: Uint8Array[] = [];
    for (const s of streams) parts.push(decodeStream(s), new Uint8Array([0x0a]));
    return concatBytes(parts);
  } catch {
    return null;
  }
}

function matrixOf(o: unknown): Matrix | null {
  if (!(o instanceof PDFArray) || o.size() !== 6) return null;
  const m: number[] = [];
  for (let i = 0; i < 6; i++) {
    const v = o.lookup(i);
    if (!(v instanceof PDFNumber)) return null;
    m.push(v.asNumber());
  }
  return m as Matrix;
}

export function analyzePage(page: PDFPage): PageAnalysis {
  const out: PageAnalysis = { images: [], hasOtherText: false, hasVector: false, inlineImages: 0, incomplete: false };
  const bytes = pageContentBytes(page);
  if (!bytes) {
    out.incomplete = true;
    return out;
  }
  const res = page.node.getInheritableAttribute(PDFName.of("Resources"));
  const resources = res ? page.node.context.lookup(res) : undefined;
  walk(bytes, resources instanceof PDFDict ? resources : undefined, IDENTITY, out, 0, new Set());
  return out;
}

function walk(bytes: Uint8Array, resources: PDFDict | undefined, base: Matrix, out: PageAnalysis, depth: number, visiting: Set<PDFStream>): void {
  let ops;
  try {
    ops = parseContentStream(bytes);
  } catch {
    out.incomplete = true;
    return;
  }
  const xobjects = resources?.lookup(PDFName.of("XObject"));
  let ctm = base;
  const stack: Matrix[] = [];
  for (const { op, args } of ops) {
    if (op === "q") stack.push(ctm);
    else if (op === "Q") ctm = stack.pop() ?? base;
    else if (op === "cm") {
      if (args.length === 6 && args.every((a) => typeof a === "number")) ctm = multiply(args as Matrix, ctm);
    } else if (op === "Do") {
      const name = isName(args[0]) ? args[0].name : null;
      if (!name || !(xobjects instanceof PDFDict)) continue;
      const raw = xobjects.get(PDFName.of(name));
      const xo = xobjects.lookup(PDFName.of(name));
      if (!(xo instanceof PDFStream)) continue;
      const subtype = xo.dict.lookup(PDFName.of("Subtype"));
      if (subtype === PDFName.of("Image")) {
        if (raw instanceof PDFRef && xo instanceof PDFRawStream) out.images.push({ ref: raw, stream: xo, ctm });
        else out.incomplete = true;
      } else if (subtype === PDFName.of("Form")) {
        if (isTextLayerForm(xo)) continue;
        if (depth > 12 || visiting.has(xo)) {
          out.incomplete = true;
          continue;
        }
        let inner: Uint8Array;
        try {
          inner = decodeStream(xo);
        } catch {
          out.incomplete = true;
          continue;
        }
        const m = matrixOf(xo.dict.lookup(PDFName.of("Matrix"))) ?? IDENTITY;
        const formRes = xo.dict.lookup(PDFName.of("Resources"));
        visiting.add(xo);
        walk(inner, formRes instanceof PDFDict ? formRes : resources, multiply(m, ctm), out, depth + 1, visiting);
        visiting.delete(xo);
      }
    } else if (op === "BI") out.inlineImages++;
    else if (TEXT.has(op)) out.hasOtherText = true;
    else if (PAINT.has(op)) out.hasVector = true;
  }
}

/** Displayed size (points) of the unit square under `m`. */
export function displayedSize(m: Matrix): { width: number; height: number } {
  return { width: Math.hypot(m[0], m[1]), height: Math.hypot(m[2], m[3]) };
}
