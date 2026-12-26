/**
 * Formulas in the browser: a picture of one → LaTeX (`@freedomscan/ocr/formula`), in a worker. About 31 MB, once,
 * from the site itself; the WebAssembly is the one that reads text.
 */
import type { RgbaImage } from "@freedomscan/imaging";
import type { FormulaReading } from "@freedomscan/ocr/formula";
import { FORMULA_MODEL } from "@freedomscan/ocr/formula";
import { Desk, type JobOptions, open, shift } from "./crew.ts";
import { downloadSize, type FormulaFiles, loadFiles, missingSize, removeStored } from "./store.ts";
import type { ToFormulas } from "./wire.ts";

export { canRunNets } from "./crew.ts";
export type { FormulaFiles, StoredFile } from "./store.ts";

/** Their own cache, so that they can be freed by themselves. */
const CACHE = "freedomscan-formula";

/** The WebAssembly stays with the reader, who needs it more often. */
const parts = ({ wasm, ...nets }: FormulaFiles) => ({ shared: { wasm }, nets });

export const formulaSize = (files: FormulaFiles): number => downloadSize(parts(files).nets);
/** Bytes that have to be fetched before the first formula. */
export async function missingFormula(files: FormulaFiles): Promise<number> {
  const { shared, nets } = parts(files);
  return (await missingSize(shared)) + (await missingSize(nets, CACHE));
}
/** Frees their space. */
export const removeFormula = (): Promise<void> => removeStored(CACHE);

/** Both downloads as one: `onProgress` tells the share of all bytes that were missing. */
export async function loadFormula(files: FormulaFiles, { signal, onProgress }: JobOptions = {}): Promise<Record<keyof FormulaFiles, Uint8Array>> {
  const { shared, nets } = parts(files);
  const [a, b] = await Promise.all([missingSize(shared), missingSize(nets, CACHE)]);
  const done = [0, 0];
  const tell = (i: 0 | 1) => (share: number): void => {
    done[i] = share;
    onProgress?.(Math.min(1, (done[0]! * a + done[1]! * b) / Math.max(1, a + b)));
  };
  const opts = signal ? { signal } : {};
  const [one, two] = await Promise.all([loadFiles(shared, { ...opts, onProgress: tell(0) }), loadFiles(nets, { ...opts, onProgress: tell(1), cache: CACHE })]);
  return { ...one, ...two };
}

export interface FormulaReader {
  /** Fetches what is missing and starts the worker. */
  prepare(opts?: JobOptions): Promise<void>;
  /** The picture's pixels go to the worker and are empty afterwards. */
  read(formula: RgbaImage, opts?: JobOptions): Promise<FormulaReading>;
  /** Stops the worker and gives its memory back; the next formula starts it again. */
  rest(): void;
}

export function createFormulaReader({ files, idleMs = 60_000 }: { files: FormulaFiles; idleMs?: number }): FormulaReader {
  const crew = shift(async (opts) => {
    const bytes = await loadFormula(files, opts);
    const worker = new Worker(new URL("./formula.worker.ts", import.meta.url), { type: "module", name: "formulas" });
    const weights = (["formulaEncoder", "formulaDecoder", "formulaPast"] as const).map((id, i) => ({ path: FORMULA_MODEL.files[i]!.name, data: bytes[id] }));
    try {
      await open(worker, { type: "start", wasm: bytes.wasm, graph: bytes.formulaGraph, weights } satisfies ToFormulas, weights.map((w) => w.data.buffer as ArrayBuffer), (why) => crew.rest(why));
    } catch (e) {
      worker.terminate();
      throw e;
    }
    const desk = new Desk<FormulaReading>(worker);
    return {
      worker,
      desk,
      end(why: Error) {
        worker.terminate();
        desk.close(why);
      },
    };
  }, idleMs);
  return {
    prepare: (opts) => crew.use(() => undefined, opts),
    read: ({ width, height, data }, opts = {}) =>
      crew.use(
        ({ worker, desk }) =>
          desk.ask((id) => {
            const pixels = data instanceof Uint8ClampedArray ? data : new Uint8ClampedArray(data);
            worker.postMessage({ type: "read", id, width, height, data: pixels } satisfies ToFormulas, [pixels.buffer as ArrayBuffer]);
          }, opts),
        opts.signal ? { signal: opts.signal } : {},
      ),
    rest: () => crew.rest(),
  };
}
