/**
 * Formulas (@freedomscan/ocr-web/formula). The network comes from our own site, about 31 MB, once, when somebody asks
 * for it, and stays in the browser; the pictures never leave it.
 */
import type { Box, FormulaReading } from "@freedomscan/ocr/formula";
import type { JobOptions } from "@freedomscan/ocr-web/crew";
import { canRunNets, createFormulaReader, type FormulaReader, formulaSize, missingFormula, removeFormula } from "@freedomscan/ocr-web/formula";
import files from "virtual:freedomscan-formula";
import { workerFor } from "../worker.ts";
import type { Ink } from "./ink.worker.ts";
import { netState } from "./netState.ts";

export type { Ink } from "./ink.worker.ts";

const state = netState(async () => {
  if (!files || !canRunNets()) return { kind: "none" };
  const bytes = await missingFormula(files);
  return bytes ? { kind: "missing", bytes } : { kind: "stored", bytes: formulaSize(files) };
});
export const formulaState = state.get;
export const useFormulaState = state.use;

let reader: FormulaReader | null = null;
const theReader = (): FormulaReader => {
  if (!files) throw new Error("no formulas in this build");
  return (reader ??= createFormulaReader({ files }));
};

/** Fetches what is missing (`onProgress` 0..1) and starts the worker. */
export async function prepareFormula(opts: JobOptions = {}): Promise<void> {
  await theReader().prepare(opts);
  state.set({ kind: "stored", bytes: formulaSize(files!) });
}

/** One formula of a picture. `box`: fractions of it. */
export async function readFormulaAt(picture: Blob, box: Box, opts: JobOptions = {}): Promise<FormulaReading> {
  const canvas = await cut(picture, box);
  const pixels = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height);
  canvas.width = canvas.height = 0;
  return theReader().read(pixels, opts);
}

/** Frees the space. */
export async function forgetFormula(): Promise<void> {
  reader?.rest();
  await removeFormula();
  if (files) state.set({ kind: "missing", bytes: await missingFormula(files) });
}

const look = workerFor<Blob, Ink>(() => new Worker(new URL("./ink.worker.ts", import.meta.url), { type: "module", name: "ink" }));
/** The pieces of ink on a picture, and whether they are one formula. */
export const inkOn = (picture: Blob, opts: JobOptions = {}): Promise<Ink> => look(picture, opts);

/** A part of a picture, as sharp as it has it. */
export async function cut(picture: Blob, [x0, y0, x1, y1]: Box): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(picture);
  const [w, h] = [Math.max(1, Math.round((x1 - x0) * bitmap.width)), Math.max(1, Math.round((y1 - y0) * bitmap.height))];
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  // Some screenshots have no paper at all.
  g.fillStyle = "#fff";
  g.fillRect(0, 0, w, h);
  g.drawImage(bitmap, x0 * bitmap.width, y0 * bitmap.height, (x1 - x0) * bitmap.width, (y1 - y0) * bitmap.height, 0, 0, w, h);
  bitmap.close();
  return canvas;
}

/** The usual colour along its edge: the paper, or the window of a screenshot. */
export function paperOf(canvas: HTMLCanvasElement): string {
  const { width: w, height: h } = canvas;
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  const edge = [g.getImageData(0, 0, w, 1), g.getImageData(0, h - 1, w, 1), g.getImageData(0, 0, 1, h), g.getImageData(w - 1, 0, 1, h)];
  const middle = [0, 1, 2].map((ch) => {
    const all = edge.flatMap(({ data }) => Array.from({ length: data.length / 4 }, (_, i) => data[i * 4 + ch]!)).sort((a, b) => a - b);
    return all[all.length >> 1]!;
  });
  return `rgb(${middle.join(" ")})`;
}
