/**
 * Replace a page's content with a raster image + invisible text layer (compress fallback for
 * vector pages, redaction of foreign pages). The page keeps its displayed size; CropBox offsets and
 * /Rotate are folded into a plain MediaBox so the image and words line up as rendered.
 */
import { PDFName, type PDFDocument } from "@cantoo/pdf-lib";
import type { ImageCodec, RasterImage, TextLayerWord } from "../types.ts";
import { pageFrame } from "../geometry.ts";
import type { ImageEncoding } from "../image/pdf-image.ts";
import { encodeImageXObject } from "../image/encode.ts";
import { drawImageXObject } from "../create.ts";
import { placeWords, type TextLayerWriter } from "../textlayer.ts";

const DROP_KEYS = ["CropBox", "TrimBox", "BleedBox", "ArtBox", "Rotate", "Thumb", "PieceInfo", "Group", "StructParents", "Tabs", "B"];

export async function replacePageWithImage(
  doc: PDFDocument,
  pageIndex: number,
  raster: RasterImage,
  words: readonly TextLayerWord[],
  opts: { codec: ImageCodec; quality: number; encoding?: ImageEncoding; writer: TextLayerWriter; keepAnnots?: boolean },
): Promise<void> {
  const page = doc.getPage(pageIndex);
  const frame = pageFrame(page);
  const W = frame.width;
  const H = frame.height;
  const geometryChanged = frame.rotation !== 0 || frame.crop.x0 !== 0 || frame.crop.y0 !== 0;
  const ctx = doc.context;
  const stream = await encodeImageXObject(ctx, raster, opts.encoding ?? "jpeg", opts.codec, opts.quality);
  const ref = ctx.register(stream);
  const node = page.node;
  page.node.normalize();
  node.set(PDFName.of("MediaBox"), ctx.obj([0, 0, W, H]));
  for (const k of DROP_KEYS) node.delete(PDFName.of(k));
  if (!opts.keepAnnots || geometryChanged) node.delete(PDFName.of("Annots"));
  node.set(PDFName.of("Resources"), ctx.obj({ Font: {}, XObject: {}, ExtGState: {} }));
  node.set(PDFName.of("Contents"), ctx.obj([]));
  const rect = { x0: 0, y0: 0, x1: W, y1: H };
  drawImageXObject(doc, page, ref, rect);
  if (words.length) opts.writer.addToPage(page, placeWords(words, rect), rect);
}
