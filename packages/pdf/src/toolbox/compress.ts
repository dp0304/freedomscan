/**
 * compressPdf (§8.4 壓縮): presets or a byte limit (200 KB – 10 MB in the UI).
 *
 * 1. Structural clean-up: drop unreachable objects, write object streams.
 * 2. Page images: decode (injected codec for JPEG), downscale to a target effective DPI
 *    (measured from how large each image is drawn), re-encode as JPEG; keep a new image only if
 *    smaller. The invisible text layer and all other content stay untouched.
 * 3. With a byte limit: binary search over a (DPI, quality) ladder, using per-image sizes to estimate
 *    and a real save to confirm. Long documents are searched on a few of their pictures.
 * 4. Still too big and some pages are vector/text (not scans): rasterize those pages via the
 *    injected rasterizer and rebuild them as image + invisible text layer.
 * 5. Impossible targets return `achieved: false` with the smallest result, a reason and suggestions.
 */
import { PDFName, type PDFDocument, type PDFRawStream, type PDFRef } from "@cantoo/pdf-lib";
import type { CompressResult, CompressSuggestionCode, CompressTarget, PdfBytes, RenderDeps } from "../types.ts";
import { invalidArg, isPdfError } from "../errors.ts";
import { loadPdf, savePdf } from "../pdf.ts";
import { analyzePage, displayedSize, type PageAnalysis } from "../content/analyze.ts";
import { decodeImageXObject, imageInfo, type ImageXObjectInfo } from "../image/pdf-image.ts";
import { encodeImageXObject } from "../image/encode.ts";
import { resize } from "../image/raster.ts";
import { TextLayerWriter } from "../textlayer.ts";
import { extractText } from "../extract.ts";
import { replacePageWithImage } from "./rebuild.ts";
import { copyBytes } from "../util/bytes.ts";

interface Setting {
  dpi: number;
  quality: number;
}

const PRESETS: Record<"high" | "balanced" | "smallest", Setting> = {
  high: { dpi: 300, quality: 0.85 },
  balanced: { dpi: 200, quality: 0.72 },
  smallest: { dpi: 120, quality: 0.5 },
};

const LADDER: Setting[] = [
  { dpi: 300, quality: 0.85 },
  { dpi: 250, quality: 0.8 },
  { dpi: 200, quality: 0.75 },
  { dpi: 170, quality: 0.7 },
  { dpi: 150, quality: 0.65 },
  { dpi: 130, quality: 0.6 },
  { dpi: 110, quality: 0.55 },
  { dpi: 96, quality: 0.5 },
  { dpi: 80, quality: 0.45 },
  { dpi: 72, quality: 0.4 },
  { dpi: 60, quality: 0.35 },
  { dpi: 50, quality: 0.3 },
];

/** So many pictures stand for a long document while its setting is searched. */
const SAMPLE = 5;

/** Lowest DPI we rasterize vector pages at (text must stay legible). */
const MIN_RASTER_DPI = 96;
const SKIP_FILTERS = new Set(["JBIG2Decode", "CCITTFaxDecode", "JPXDecode"]);

interface Candidate {
  ref: PDFRef;
  stream: PDFRawStream;
  info: ImageXObjectInfo;
  /** Largest drawn size in points. */
  widthPt: number;
  heightPt: number;
}

function collectCandidates(analyses: PageAnalysis[]): Candidate[] {
  const map = new Map<string, Candidate>();
  for (const a of analyses) {
    for (const use of a.images) {
      const key = use.ref.toString();
      const { width, height } = displayedSize(use.ctm);
      const existing = map.get(key);
      if (existing) {
        existing.widthPt = Math.max(existing.widthPt, width);
        existing.heightPt = Math.max(existing.heightPt, height);
        continue;
      }
      let info: ImageXObjectInfo;
      try {
        info = imageInfo(use.stream);
      } catch {
        continue;
      }
      if (info.imageMask || info.bitsPerComponent === 1 || info.filters.some((f) => SKIP_FILTERS.has(f))) continue;
      if (info.width * info.height < 64 * 64 || info.byteLength < 4096) continue;
      map.set(key, { ref: use.ref, stream: use.stream, info, widthPt: width, heightPt: height });
    }
  }
  return [...map.values()];
}

function effectiveDpi(c: Candidate): number {
  const wIn = Math.max(c.widthPt, 1e-3) / 72;
  const hIn = Math.max(c.heightPt, 1e-3) / 72;
  return Math.min(c.info.width / wIn, c.info.height / hIn);
}

/**
 * Pictures that each stand for the same share of the bytes: a large one is more likely to be among
 * them, and may count twice. Null when looking at all of them is hardly more work.
 */
function sampleOf(all: Candidate[]): Candidate[] | null {
  if (all.length <= 2 * SAMPLE) return null;
  const total = all.reduce((n, c) => n + c.info.byteLength, 0);
  const out: Candidate[] = [];
  let sum = 0;
  for (const c of all) {
    sum += c.info.byteLength;
    while (out.length < SAMPLE && sum >= ((out.length + 0.5) / SAMPLE) * total) out.push(c);
  }
  return out;
}

/** Re-encode every candidate at `s`; returns replacements that are actually smaller. */
async function encodeAll(doc: PDFDocument, candidates: Candidate[], s: Setting, deps: RenderDeps, onProgress?: (fraction: number) => void): Promise<Map<Candidate, PDFRawStream>> {
  const out = new Map<Candidate, PDFRawStream>();
  for (const [i, c] of candidates.entries()) {
    await deps.checkpoint?.();
    onProgress?.(i / candidates.length);
    const decoded = await decodeImageXObject(c.stream, deps.codec).catch(() => null);
    if (!decoded || decoded.encoding === "bilevel") continue;
    let img = decoded.raster;
    const scale = Math.min(1, s.dpi / effectiveDpi(c));
    if (scale < 0.97) {
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      img = deps.codec.resize ? await deps.codec.resize(img, w, h) : resize(img, w, h);
    }
    const stream = await encodeImageXObject(doc.context, img, "jpeg", deps.codec, s.quality);
    const smask = c.stream.dict.get(PDFName.of("SMask"));
    if (smask) stream.dict.set(PDFName.of("SMask"), smask);
    if (stream.contents.length < c.info.byteLength * 0.97) out.set(c, stream);
  }
  return out;
}

function apply(doc: PDFDocument, replacements: Map<Candidate, PDFRawStream>, originals: Map<Candidate, PDFRawStream>): void {
  for (const c of originals.keys()) doc.context.assign(c.ref, originals.get(c)!);
  for (const [c, s] of replacements) doc.context.assign(c.ref, s);
}

const SUGGESTIONS: Record<CompressSuggestionCode, string> = {
  larger_limit: "Choose a larger size limit",
  split: "Split the document and send it in parts",
  remove_pages: "Delete pages you do not need (e.g. blank pages or covers)",
  grayscale: "Rescan in grayscale or black & white",
};

export async function compressPdf(pdf: PdfBytes, target: CompressTarget, deps: RenderDeps): Promise<CompressResult> {
  const preset = target && "preset" in target ? target.preset : undefined;
  const maxBytes = target && "maxBytes" in target ? target.maxBytes : undefined;
  if (preset !== undefined && !(preset in PRESETS)) throw invalidArg(`Unknown preset ${String(preset)}`);
  if (preset === undefined && !(typeof maxBytes === "number" && Number.isFinite(maxBytes) && maxBytes > 0)) throw invalidArg("maxBytes must be a positive number");
  if (!deps?.codec) throw invalidArg("compressPdf needs an image codec (deps.codec)");

  const doc = await loadPdf(pdf);
  const analyses = doc.getPages().map((p) => analyzePage(p));
  const candidates = collectCandidates(analyses);
  const originals = new Map(candidates.map((c) => [c, c.stream] as const));

  const result = (bytes: Uint8Array, s: Setting | undefined, achieved: boolean, extra: Partial<CompressResult> = {}): CompressResult => {
    // Never return something bigger than the input.
    const best = bytes.length < pdf.length ? bytes : copyBytes(pdf);
    return { pdf: best, bytes: best.length, achieved, ...(s ? { dpi: s.dpi, quality: s.quality } : {}), ...extra };
  };

  if (preset) {
    const s = PRESETS[preset];
    apply(doc, await encodeAll(doc, candidates, s, deps, deps.onProgress), originals);
    return result(await savePdf(doc), s, true);
  }
  const limit = maxBytes!;
  if (pdf.length <= limit) return result(copyBytes(pdf), undefined, true);

  // Structural clean-up alone may be enough.
  const baseline = await savePdf(doc);
  if (baseline.length <= limit) return result(baseline, undefined, true);
  const fixed = baseline.length - candidates.reduce((n, c) => n + c.info.byteLength, 0);

  const sample = sampleOf(candidates);
  // The search takes about five rounds, and a long document one or two more over everything.
  const work = sample ? 5 * SAMPLE + 1.6 * candidates.length : 6 * candidates.length;
  let done = 0;
  const encode = async (list: Candidate[], i: number) => {
    const made = await encodeAll(doc, list, LADDER[i]!, deps, (f) => deps.onProgress?.(Math.min(0.95, (done + f * list.length) / work)));
    done += list.length;
    return made;
  };

  const cache = new Map<number, { replacements: Map<Candidate, PDFRawStream>; estimate: number }>();
  const attempt = async (i: number) => {
    let r = cache.get(i);
    if (!r) {
      const replacements = await encode(candidates, i);
      let estimate = fixed;
      for (const c of candidates) estimate += replacements.get(c)?.contents.length ?? c.info.byteLength;
      r = { replacements, estimate };
      cache.set(i, r);
    }
    return r;
  };
  const guesses = new Map<number, number>();
  /** Size at a setting: exact for short documents, else what the sample says. */
  const guess = async (i: number): Promise<number> => {
    if (!sample) return (await attempt(i)).estimate;
    let g = guesses.get(i);
    if (g === undefined) {
      const made = await encode([...new Set(sample)], i);
      const share = sample.reduce((n, c) => n + (made.get(c)?.contents.length ?? c.info.byteLength) / c.info.byteLength, 0) / sample.length;
      g = fixed + (baseline.length - fixed) * share;
      guesses.set(i, g);
    }
    return g;
  };

  let smallest: { bytes: Uint8Array; s: Setting } = { bytes: baseline, s: LADDER[0]! };
  const saveAt = async (i: number) => {
    apply(doc, (await attempt(i)).replacements, originals);
    const bytes = await savePdf(doc);
    if (bytes.length < smallest.bytes.length) smallest = { bytes, s: LADDER[i]! };
    return bytes;
  };

  if (candidates.length > 0) {
    const last = LADDER.length - 1;
    let at = last;
    if ((await guess(last)) <= limit) {
      // Highest quality that seems to fit.
      let lo = 0;
      while (lo < at) {
        const mid = (lo + at) >> 1;
        if ((await guess(mid)) <= limit) at = mid;
        else lo = mid + 1;
      }
      if (sample && at > 0) {
        // The sample can be a little off: measured on everything, the next better setting may fit, too.
        const off = (await attempt(at)).estimate / (await guess(at));
        if ((await guess(at - 1)) * off <= limit && (await attempt(at - 1)).estimate <= limit) at -= 1;
      }
    }
    // Confirm with a real save, stepping down if needed.
    for (let i = at; i <= last; i++) {
      if (i < last && (await attempt(i)).estimate > limit) continue;
      const bytes = await saveAt(i);
      if (bytes.length <= limit) return result(bytes, LADDER[i], true);
    }
  }

  // Rasterize pages that are not plain scans (vector drawings, real text) as a last resort.
  const vectorPages = analyses.map((a, i) => ({ a, i })).filter(({ a }) => a.hasOtherText || a.hasVector || a.inlineImages > 0 || (a.images.length === 0 && !a.incomplete));
  if (vectorPages.length > 0 && deps.rasterizer) {
    const extracted = await extractText(pdf, { fields: false }).catch(() => null);
    for (let i = LADDER.findIndex((s) => s.dpi <= 150); i < LADDER.length && LADDER[i]!.dpi >= MIN_RASTER_DPI; i++) {
      const s = LADDER[i]!;
      const work = await loadPdf(pdf);
      const workAnalyses = work.getPages().map((p) => analyzePage(p));
      const workCandidates = collectCandidates(workAnalyses);
      const workOriginals = new Map(workCandidates.map((c) => [c, c.stream] as const));
      apply(work, await encodeAll(work, workCandidates, s, deps), workOriginals);
      const writer = new TextLayerWriter(work);
      for (const { i: pageIndex } of vectorPages) {
        await deps.checkpoint?.();
        // A page that can't be drawn completely stays what it is.
        const raster = await deps.rasterizer.renderPage(pdf, pageIndex, { dpi: s.dpi, whole: true }).catch((e: unknown) => {
          if (isPdfError(e, "unsupported_image")) return null;
          throw e;
        });
        if (!raster) continue;
        await replacePageWithImage(work, pageIndex, raster, extracted?.[pageIndex]?.words ?? [], { codec: deps.codec, quality: s.quality, writer, keepAnnots: true });
      }
      writer.finish();
      const bytes = await savePdf(work);
      if (bytes.length < smallest.bytes.length) smallest = { bytes, s };
      if (bytes.length <= limit) {
        return result(bytes, s, true, { reason: `${vectorPages.length} page(s) were converted to images to reach the size limit`, reasonCode: "pages_rasterized" });
      }
    }
  }

  const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);
  const nothing = candidates.length === 0 && (vectorPages.length === 0 || !deps.rasterizer);
  const reason = nothing
    ? `This PDF has no images that can be compressed further; the smallest version is ${kb(Math.min(smallest.bytes.length, pdf.length))}.`
    : `Even at the lowest usable quality the file is ${kb(Math.min(smallest.bytes.length, pdf.length))}, above the ${kb(limit)} limit.`;
  const suggestionCodes: CompressSuggestionCode[] = ["larger_limit", "split", "remove_pages"];
  if (candidates.length > 0) suggestionCodes.push("grayscale");
  return result(smallest.bytes, smallest.s, false, {
    reason,
    reasonCode: nothing ? "nothing_to_compress" : "target_unreachable",
    suggestions: suggestionCodes.map((c) => SUGGESTIONS[c]),
    suggestionCodes,
  });
}
