/**
 * `OcrRuntime` on top of two raw sessions (onnxruntime-web, onnxruntime-node): pre-processing,
 * batching and the arg-max run here in TypeScript. Native modules implement `OcrRuntime` directly
 * and must sample and normalize the same way (see `detectionInput` and `lineBatch`).
 */
import { stopIfAborted } from "./compat.ts";
import { detectionInput } from "./detect.ts";
import { argmaxLastAxis, lineBatches, lineBatch, lineWidth, Pyramid, STEP } from "./recognize.ts";
import type { ScriptId } from "./scripts/models.ts";
import type { ArgmaxOutput, LineTokens, ModelSession, OcrRuntime, PageInput, PageSource, RgbaImage, Tensor } from "./types.ts";

export interface OcrSessions {
  detector: ModelSession;
  recognizer: ModelSession;
  /** The reader for another script; asked for when a page needs it. */
  script?: (id: ScriptId) => ModelSession | Promise<ModelSession>;
  /** Batches of lines the recognizer can work on at the same time. Default 1. */
  parallel?: number;
}

export const isSource = (p: PageInput): p is PageSource => "pixels" in p;
export const toSource = (p: PageInput): PageSource => (isSource(p) ? p : { pixels: p });
/** Size of the full picture, which quads refer to. */
export const sourceSize = (p: PageSource): { width: number; height: number } => ({ width: p.width ?? p.pixels.width, height: p.height ?? p.pixels.height });

const runArgmax = async (s: ModelSession, t: Tensor): Promise<ArgmaxOutput> => (s.runArgmax ? s.runArgmax(t) : argmaxLastAxis(await s.run(t)));

export function sessionRuntime({ detector, recognizer, script: other, parallel = 1 }: OcrSessions): OcrRuntime {
  // The same page is read in several calls (orientation probe, lines, areas under stamps).
  let cached: { img: RgbaImage; pyramid: Pyramid } | null = null;
  const pyramidOf = (img: RgbaImage): Pyramid => {
    if (cached?.img !== img) cached = { img, pyramid: new Pyramid(img) };
    return cached.pyramid;
  };
  return {
    async detectText({ page, maxSide, signal }) {
      stopIfAborted(signal);
      const input = detectionInput(page.pixels, maxSide);
      const [, , h, w] = input.dims as [number, number, number, number];
      const out = await detector.run(input);
      const { width, height } = sourceSize(page);
      return { data: out.data, width: w, height: h, scaleX: width / w, scaleY: height / h };
    },
    async recognizeText({ page, quads, script, signal, onProgress }) {
      if (script && !other) throw new Error(`@freedomscan/ocr: no reader for ${script} here`);
      const reader = script ? await other!(script) : recognizer;
      const { width } = sourceSize(page);
      const k = page.pixels.width / width;
      const crops = quads.map((q) => (k === 1 ? q : q.map((p) => ({ x: p.x * k, y: p.y * k })))).map((q) => ({ sample: q as typeof quads[number], width: lineWidth(q as typeof quads[number]) }));
      const out: LineTokens[] = new Array<LineTokens>(quads.length);
      const pyramid = pyramidOf(page.pixels);
      let done = 0;
      let failed = false;
      const waiting = lineBatches(crops.map((c) => c.width));
      const work = async (): Promise<void> => {
        try {
          for (let batch = waiting.shift(); batch && !failed; batch = waiting.shift()) {
            stopIfAborted(signal);
            const { ids, probs, dims } = await runArgmax(reader, lineBatch(pyramid, batch.items.map((i) => crops[i]!), batch.width));
            const steps = dims[1]!;
            batch.items.forEach((i, k2) => {
              const valid = Math.min(steps, Math.ceil(crops[i]!.width / STEP));
              const o = k2 * steps;
              out[i] = { ids: ids.slice(o, o + valid), probs: probs.slice(o, o + valid), steps: valid };
            });
            done += batch.items.length;
            onProgress?.(done / quads.length);
          }
        } catch (e) {
          failed = true;
          throw e;
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(parallel, waiting.length)) }, work));
      return out;
    },
    async dispose() {
      cached = null;
      await detector.dispose?.();
      await recognizer.dispose?.();
    },
  };
}
