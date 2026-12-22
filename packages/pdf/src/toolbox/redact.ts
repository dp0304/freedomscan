/**
 * TRUE redaction (§8.4 塗黑: "會真正移除底下的文字").
 *
 * - Scanned pages (images + Freedomscan text layer only): black boxes are burned into the page
 *   image pixels and every text-layer word touching a region is dropped.
 * - Any other page (real text, vector graphics, foreign PDFs): the page is rendered with the
 *   injected rasterizer, boxes are burned in, and the page is rebuilt as image + text layer of the
 *   remaining words. Nothing of the original page content survives.
 * - Annotations/form widgets touching a region are removed; thumbnails and (for rasterized pages)
 *   the structure tree (which can hold /ActualText copies) are dropped; document.json fields
 *   located in a region or containing removed text are deleted and content hashes cleared.
 * - Unreachable objects are garbage-collected before saving, so old pixels/text are not in the file.
 */
import { PDFArray, PDFDict, PDFName, type PDFDocument, type PDFPage, type PDFRef } from "@cantoo/pdf-lib";
import type { Box } from "@freedomscan/schema";
import type { PdfBytes, RasterImage, RenderDeps, TextLayerWord } from "../types.ts";
import { invalidArg } from "../errors.ts";
import { loadPdf, pageIndices, savePdf } from "../pdf.ts";
import { analyzePage, type PageAnalysis } from "../content/analyze.ts";
import { decodeImageXObject } from "../image/pdf-image.ts";
import { encodeImageXObject } from "../image/encode.ts";
import { fillRect } from "../image/raster.ts";
import { boxToUserRect, boxesIntersect, normalizeBox, pageFrame, rectsIntersect, userRectToBox, type Rect } from "../geometry.ts";
import { TextLayerWriter, findTextLayerForms, readTextLayerWords } from "../textlayer.ts";
import { extractText } from "../extract.ts";
import { replacePageWithImage } from "./rebuild.ts";
import { applyDocumentMeta, readDocumentMetaFromDoc } from "../meta.ts";
import { applyMatrix, invert } from "../util/num.ts";

const RASTER_DPI = 200;

function numberArray(o: unknown): number[] | null {
  if (!(o instanceof PDFArray)) return null;
  const out: number[] = [];
  for (let i = 0; i < o.size(); i++) {
    const v = o.lookup(i) as { asNumber?: () => number } | undefined;
    if (!v?.asNumber) return null;
    out.push(v.asNumber());
  }
  return out;
}

/** Remove annotations (and widget values) overlapping any region. */
function removeAnnotations(page: PDFPage, boxes: Box[]): void {
  const annots = page.node.Annots();
  if (!annots) return;
  const frame = pageFrame(page);
  for (let i = annots.size() - 1; i >= 0; i--) {
    const a = annots.lookup(i);
    if (!(a instanceof PDFDict)) continue;
    const r = numberArray(a.lookup(PDFName.of("Rect")));
    if (!r || r.length !== 4) continue;
    const box = userRectToBox(frame, { x0: Math.min(r[0]!, r[2]!), y0: Math.min(r[1]!, r[3]!), x1: Math.max(r[0]!, r[2]!), y1: Math.max(r[1]!, r[3]!) });
    if (!boxes.some((b) => boxesIntersect(b, box))) continue;
    annots.remove(i);
    // A form widget's value lives in the field dict (the widget itself or its parent).
    for (let d: unknown = a, depth = 0; d instanceof PDFDict && depth < 8; d = d.lookup(PDFName.of("Parent")), depth++) {
      d.delete(PDFName.of("V"));
      d.delete(PDFName.of("AP"));
    }
  }
}

/** Unit-square → pixel rect of a user-space region within an image drawn with `ctm`. */
function regionInImage(ctm: Parameters<typeof invert>[0], r: Rect, img: RasterImage): [number, number, number, number] | null {
  const inv = invert(ctm);
  if (!inv) return null;
  const pts = [applyMatrix(inv, r.x0, r.y0), applyMatrix(inv, r.x1, r.y0), applyMatrix(inv, r.x0, r.y1), applyMatrix(inv, r.x1, r.y1)];
  const u0 = Math.min(...pts.map((p) => p[0]));
  const u1 = Math.max(...pts.map((p) => p[0]));
  const v0 = Math.min(...pts.map((p) => p[1]));
  const v1 = Math.max(...pts.map((p) => p[1]));
  if (u1 <= 0 || v1 <= 0 || u0 >= 1 || v0 >= 1) return null;
  const x0 = Math.max(0, Math.floor(u0 * img.width) - 1);
  const x1 = Math.min(img.width, Math.ceil(u1 * img.width) + 1);
  const y0 = Math.max(0, Math.floor((1 - v1) * img.height) - 1);
  const y1 = Math.min(img.height, Math.ceil((1 - v0) * img.height) + 1);
  return x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : null;
}

/** Burn regions into the images of a scanned page and drop text-layer words. False → use the raster path. */
async function redactScanPage(doc: PDFDocument, page: PDFPage, a: PageAnalysis, boxes: Box[], useCount: Map<string, number>, deps: RenderDeps, writer: TextLayerWriter, removed: string[]): Promise<boolean> {
  if (a.incomplete || a.hasOtherText || a.hasVector || a.inlineImages > 0 || a.images.length === 0) return false;
  if (a.images.some((u) => (useCount.get(u.ref.toString()) ?? 0) > 1 || u.stream.dict.has(PDFName.of("SMask")))) return false;
  const frame = pageFrame(page);
  const rects = boxes.map((b) => boxToUserRect(frame, b));

  const forms = findTextLayerForms(page);
  const layers: { ref: PDFRef; words: NonNullable<ReturnType<typeof readTextLayerWords>>; bbox: Rect }[] = [];
  for (const f of forms) {
    const words = f.ref ? readTextLayerWords(f.stream) : null;
    if (!words || !f.ref) return false;
    const bb = numberArray(f.stream.dict.lookup(PDFName.of("BBox"))) ?? [0, 0, 0, 0];
    layers.push({ ref: f.ref, words, bbox: { x0: bb[0]!, y0: bb[1]!, x1: bb[2]!, y1: bb[3]! } });
  }

  const burned: { ref: PDFRef; stream: Awaited<ReturnType<typeof encodeImageXObject>> }[] = [];
  for (const use of a.images) {
    const decoded = await decodeImageXObject(use.stream, deps.codec).catch(() => null);
    if (!decoded) return false;
    let touched = false;
    for (const r of rects) {
      const px = regionInImage(use.ctm, r, decoded.raster);
      if (px) {
        fillRect(decoded.raster, px[0], px[1], px[2], px[3], [0, 0, 0, 255]);
        touched = true;
      }
    }
    if (touched) burned.push({ ref: use.ref, stream: await encodeImageXObject(doc.context, decoded.raster, decoded.encoding, deps.codec, 0.9) });
  }
  for (const b of burned) doc.context.assign(b.ref, b.stream);
  for (const l of layers) {
    const keep = l.words.filter((w) => {
      const hit = rects.some((r) => rectsIntersect(r, { x0: Math.min(w.x0, w.x1), y0: Math.min(w.y0, w.y1), x1: Math.max(w.x0, w.x1), y1: Math.max(w.y0, w.y1) }));
      if (hit) removed.push(w.text);
      return !hit;
    });
    writer.replaceForm(l.ref, keep, l.bbox);
  }
  return true;
}

/** TRUE redaction: burn black boxes into page rasters and drop any text/objects under them. */
export async function redact(pdf: PdfBytes, regions: { page: number; box: Box }[], deps: RenderDeps): Promise<PdfBytes> {
  if (!Array.isArray(regions) || regions.length === 0) throw invalidArg("redact needs at least one region");
  const doc = await loadPdf(pdf);
  const count = doc.getPageCount();
  const byPage = new Map<number, Box[]>();
  for (const r of regions) {
    const [idx] = pageIndices([r?.page], count, "page");
    const box = normalizeBox(r.box, "redaction box");
    byPage.set(idx!, [...(byPage.get(idx!) ?? []), box]);
  }
  const analyses = doc.getPages().map((p) => analyzePage(p));
  const useCount = new Map<string, number>();
  for (const a of analyses) for (const u of a.images) useCount.set(u.ref.toString(), (useCount.get(u.ref.toString()) ?? 0) + 1);

  const writer = new TextLayerWriter(doc);
  const removed: string[] = [];
  const rasterPages: number[] = [];
  for (const [idx, boxes] of byPage) {
    const page = doc.getPage(idx);
    removeAnnotations(page, boxes);
    page.node.delete(PDFName.of("Thumb"));
    if (!(await redactScanPage(doc, page, analyses[idx]!, boxes, useCount, deps, writer, removed))) rasterPages.push(idx);
  }

  if (rasterPages.length) {
    if (!deps?.rasterizer || !deps.codec) throw invalidArg("Redacting this PDF needs a rasterizer and an image codec (deps)");
    const extracted = await extractText(pdf, { pages: rasterPages.map((i) => i + 1) });
    for (const [k, idx] of rasterPages.entries()) {
      const boxes = byPage.get(idx)!;
      const raster = await deps.rasterizer.renderPage(pdf, idx, { dpi: RASTER_DPI });
      for (const b of boxes) {
        fillRect(raster, Math.floor(b[0] * raster.width) - 1, Math.floor(b[1] * raster.height) - 1, Math.ceil(b[2] * raster.width) + 1, Math.ceil(b[3] * raster.height) + 1, [0, 0, 0, 255]);
      }
      const words: TextLayerWord[] = [];
      for (const w of extracted[k]?.words ?? []) {
        if (boxes.some((b) => boxesIntersect(b, w.box))) removed.push(w.text);
        else words.push(w);
      }
      await replacePageWithImage(doc, idx, raster, words, { codec: deps.codec, quality: 0.85, writer, keepAnnots: true });
    }
    // Tagged-PDF structure can carry copies of the text (/ActualText, /Alt).
    doc.catalog.delete(PDFName.of("StructTreeRoot"));
    doc.catalog.delete(PDFName.of("MarkInfo"));
  }
  writer.finish();
  await scrubDocumentMeta(doc, byPage, removed);
  return savePdf(doc);
}

async function scrubDocumentMeta(doc: PDFDocument, byPage: Map<number, Box[]>, removed: string[]): Promise<void> {
  const found = readDocumentMetaFromDoc(doc);
  if (found.status !== "ok") return;
  const meta = found.meta;
  const squash = (s: string) => s.replace(/\s+/g, "").toLowerCase();
  const removedText = removed.map(squash).filter((t) => t.length >= 2);
  const joined = squash(removed.join(""));
  const leaks = (v: unknown): boolean => {
    const values = Array.isArray(v) ? v : [v];
    return values.some((x) => {
      if (typeof x !== "string" && typeof x !== "number") return false;
      const s = squash(String(x));
      if (s.length < 2) return false;
      return removedText.some((t) => s.includes(t) || (t.length >= 4 && t.includes(s))) || (joined.length >= 4 && joined.includes(s));
    });
  };
  const fields = meta.fields.filter((f) => {
    const boxes = f.page ? byPage.get(f.page - 1) : undefined;
    if (boxes && f.box && boxes.some((b) => boxesIntersect(b, f.box!))) return false;
    return !leaks(f.value);
  });
  const next = { ...meta, fields };
  delete next.contentHash;
  delete next.fingerprint;
  if (next.pageInfo) {
    next.pageInfo = next.pageInfo.map((p) => {
      if (!byPage.has(p.index - 1)) return p;
      const { textHash: _t, imageHash: _i, ...rest } = p;
      return rest;
    });
  }
  await applyDocumentMeta(doc, next);
}
