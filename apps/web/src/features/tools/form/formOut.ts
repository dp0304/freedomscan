/** What leaves the form: a PDF with the answers in its fields, and what was written on the paper as sharp pictures with their words behind them for the search. */
import { changedFields } from "@freedomscan/core/sheet";
import type { DocPage } from "@freedomscan/ocr";
import type { FoundBlank } from "@freedomscan/ocr/blanks";
import type { FormField } from "@freedomscan/pdf";
import type { PageStamp } from "@freedomscan/pdf/compose";
import type { FormPage } from "@freedomscan/studio/forms";
import type { Layer, LayerAssets, TextLayer } from "@freedomscan/studio/types";
import { textPainter } from "../common.tsx";
import { type Answers, type Ink, layersIn } from "./answers.ts";

type Painter = typeof import("@freedomscan/studio/paint");
type Word = NonNullable<Awaited<ReturnType<NonNullable<import("@freedomscan/pdf/compose").ComposePdfPage["words"]>>>>[number];

/** Finer than any printer needs, and a line of writing is still a small picture. */
const DPI = 400;

/** One picture for what stands in one blank, cut to what is painted. `inches`: the width of the page. */
function stampOf(paint: Painter, layers: readonly Layer[], high: number, inches: number, assets: LayerAssets): PageStamp | null {
  const bounds = layers.flatMap((l) => paint.layerBounds(l, { high }) ?? []);
  if (!bounds.length) return null;
  const k = (inches * DPI) / 1000;
  const edge = (v: number, max: number) => Math.min(max, Math.max(0, v));
  const [x0, y0] = [Math.floor(edge(Math.min(...bounds.map((b) => b.x)), 1000) * k), Math.floor(edge(Math.min(...bounds.map((b) => b.y)), high) * k)];
  const [x1, y1] = [Math.ceil(edge(Math.max(...bounds.map((b) => b.x + b.w)), 1000) * k), Math.ceil(edge(Math.max(...bounds.map((b) => b.y + b.h)), high) * k)];
  const [width, height] = [x1 - x0, y1 - y0];
  if (width < 1 || height < 1) return null;
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("Canvas is not available");
  g.translate(-x0, -y0);
  paint.paintLayers(g, layers, { width: 1000 * k, height: high * k, assets });
  const { data } = g.getImageData(0, 0, width, height);
  canvas.width = canvas.height = 0;
  return { width, height, data, box: [x0 / (1000 * k), y0 / (high * k), x1 / (1000 * k), y1 / (high * k)] };
}

/** The lines of a text where they stand, for the invisible text of the page. */
function wordsOf(paint: Painter, layer: TextLayer, high: number): Word[] {
  const l = paint.settleText(layer);
  const [left, top] = [l.cx - l.w / 2, l.cy - l.h / 2];
  return paint.layoutLayer(l).lines.flatMap((line): Word[] => {
    const text = l.text.slice(line.start, line.end).trim();
    if (!text) return [];
    const [x, base] = [left + line.x, top + line.baseline];
    return [{ text, box: [x / 1000, (base - 0.82 * l.size) / high, (x + line.width) / 1000, (base + 0.2 * l.size) / high] }];
  });
}

const pictureOf = (url: string): Promise<HTMLImageElement> =>
  new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error("The signature can't be read"));
    img.src = url;
  });

/** Painted again with every letter that is typed: opened once. */
const opened = new WeakMap<Ink, Promise<HTMLImageElement>>();

/** The signatures of a form, ready to be painted. */
export async function assetsOf(a: Pick<Answers, "signed">): Promise<LayerAssets> {
  return Object.fromEntries(
    await Promise.all(
      [...new Set(a.signed.values())].map(async (ink) => {
        const picture = opened.get(ink) ?? pictureOf(ink.url);
        opened.set(ink, picture);
        return [ink.id, await picture] as const;
      }),
    ),
  );
}

export interface Filled {
  bytes: Uint8Array;
  fields: readonly FormField[];
  /** Of all pages, with those that were added by hand. */
  blanks: readonly FoundBlank[];
  answers: Answers;
  pageOf: (n: number) => FormPage;
  /** Of what is written on the paper itself. */
  color: string;
  /** The fields become part of the page and can't be changed any more. */
  flat: boolean;
  /** Pages that were only a picture, as they were read here: the search finds what is printed on them, too. */
  read: ReadonlyMap<number, DocPage>;
}

export async function filledPdf({ bytes, fields, blanks, answers, pageOf, color, flat, read }: Filled): Promise<Uint8Array> {
  const pdf = await import("@freedomscan/pdf");
  const { values } = changedFields(fields, blanks, (b) => (answers.signed.has(b.name) ? true : (answers.values.get(b.name) ?? "")));
  const out = flat || Object.keys(values).length ? await pdf.fillForm(bytes, values, { flatten: flat, paint: await textPainter() }) : bytes;

  // On the paper: everything the file has no field for, and signatures in any case.
  const onPaper = new Map<number, Layer[][]>();
  for (const b of blanks) {
    if (b.field !== undefined && !answers.signed.has(b.name)) continue;
    const layers = layersIn(answers, b, pageOf(b.page), color);
    if (layers.length) onPaper.set(b.page, [...(onPaper.get(b.page) ?? []), layers]);
  }
  if (!onPaper.size && !read.size) return out;
  const [{ composePdfBytes }, paint, { wordsOn }, assets, info] = await Promise.all([import("@freedomscan/pdf/compose"), import("@freedomscan/studio/paint"), import("../../upload/recognize.ts"), assetsOf(answers), pdf.getPdfInfo(out)]);
  return composePdfBytes({
    sources: [() => out],
    pages: info.pages.map(({ widthPt, heightPt, rotation }, i) => {
      const own = onPaper.get(i + 1) ?? [];
      const print = read.get(i + 1);
      if (!own.length && !print) return { copy: i };
      const { high } = pageOf(i + 1);
      const inches = (rotation % 180 ? heightPt : widthPt) / 72;
      return {
        copy: i,
        stamps: () => own.flatMap((layers) => stampOf(paint, layers, high, inches, assets) ?? []),
        words: async () => [...(print ? await wordsOn(print) : []), ...own.flat().flatMap((l) => (l.kind === "text" ? wordsOf(paint, l, high) : []))],
      };
    }),
  });
}
