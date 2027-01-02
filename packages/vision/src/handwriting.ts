/**
 * Handwriting or print? A small network of our own (`nets/handwriting.onnx`, a part of the package
 * and of the apps) looks at the ink of a whole page and says for every pixel how sure it is of
 * writing and how sure of print. The two are independent: where a pen crosses a letter both are
 * right, and the page keeps the letter. What to take away is decided by `cleanExamPaper` of
 * @freedomscan/imaging, stroke by stroke and together with the colours.
 *
 * Bytes in, bytes out: a page of 2 megapixels passes through files on the phone, not as numbers.
 */
import type { HandwritingSegmentation, InkPlane } from "@freedomscan/imaging";
import type { VisionRuntime } from "./types.ts";

/** Longest side of the `inkPlane` that the network looks at; small print is enlarged from there (`withReadableLetters`). */
export const HANDWRITING_SIDE = 1600;

/** The network halves its picture five times. */
const STEP = 32;
/** Names in the network's file. */
export const HANDWRITING_INPUT = "ink";
export const HANDWRITING_OUTPUT = "planes";

export interface HandwritingInput {
  /** 1 × 1 × height × width, both multiples of 32. */
  dims: [number, number, number, number];
  data: Uint8Array;
}

/** The ink of a page as the network wants it: with a margin of paper at the right and the bottom. */
export function handwritingInput({ width, height, data }: InkPlane): HandwritingInput {
  const w = Math.ceil(width / STEP) * STEP;
  const h = Math.ceil(height / STEP) * STEP;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < height; y++) out.set(data.subarray(y * width, (y + 1) * width), y * w);
  return { dims: [1, 1, h, w], data: out };
}

/**
 * The network's two planes without the margin, as `cleanExamPaper(…, { segmentation })` takes them.
 * `ink`: the bytes the network was given; the decision about the strokes is then the same for every
 * size of the page.
 */
export function handwritingResult({ width, height }: { width: number; height: number }, planes: Uint8Array, ink: Uint8Array): HandwritingSegmentation {
  const w = Math.ceil(width / STEP) * STEP;
  const h = Math.ceil(height / STEP) * STEP;
  if (planes.length !== 2 * w * h || ink.length !== w * h) throw new Error(`handwriting: ${planes.length} and ${ink.length} bytes for ${w} × ${h}`);
  const part = (of: Uint8Array): Uint8Array => {
    const out = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) out.set(of.subarray(y * w, y * w + width), y * width);
    return out;
  };
  return { width, height, handwriting: part(planes.subarray(0, w * h)), print: part(planes.subarray(w * h)), ink: part(ink) };
}

/** Both steps and the network between them. `ink`: `withReadableLetters(inkPlane(page, HANDWRITING_SIDE))`. */
export async function findHandwriting(rt: VisionRuntime, ink: InkPlane, { signal }: { signal?: AbortSignal } = {}): Promise<HandwritingSegmentation> {
  const { dims, data } = handwritingInput(ink);
  const { outputs } = await rt.run({
    net: "handwriting",
    inputs: { [HANDWRITING_INPUT]: { dims, dtype: "uint8", data } },
    outputs: { [HANDWRITING_OUTPUT]: { as: "raw" } },
    ...(signal ? { signal } : {}),
  });
  return handwritingResult(ink, (outputs[HANDWRITING_OUTPUT] as { data: Uint8Array }).data, data);
}
