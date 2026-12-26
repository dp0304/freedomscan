/**
 * What on a page is written and what is printed, found in the browser: the network of
 * @freedomscan/vision (about 5 MB with its WebAssembly, once, from the site itself) in a worker.
 * `cleanExamPaper` and the look `no_handwriting` of @freedomscan/imaging take its answer as
 * `segmentation`.
 */
import type { HandwritingSegmentation, InkPlane } from "@freedomscan/imaging";
import { handwritingInput, handwritingResult } from "@freedomscan/vision/handwriting";
import { Desk, type JobOptions, open, shift } from "./crew.ts";
import { loadFiles, type WritingFiles } from "./store.ts";
import type { ToFinder } from "./wire.ts";

export { canRunNets } from "./crew.ts";
export { downloadSize, missingSize, type StoredFile, type WritingFiles } from "./store.ts";
export { HANDWRITING_SIDE } from "@freedomscan/vision/handwriting";

export interface WritingFinder {
  /** Fetches what is missing and starts the worker. `find` does it by itself; this one tells how far the download is. */
  prepare(opts?: JobOptions): Promise<void>;
  /** `ink`: `inkPlane(page, HANDWRITING_SIDE)` of the flat page, its looks not yet changed. */
  find(ink: InkPlane, opts?: { signal?: AbortSignal }): Promise<HandwritingSegmentation>;
  /** Stops the worker and gives its memory back; the next page starts it again. */
  rest(): void;
}

export function createWritingFinder({ files, idleMs = 60_000 }: { files: WritingFiles; idleMs?: number }): WritingFinder {
  const crew = shift(async (opts) => {
    const { wasm, handwriting } = await loadFiles(files, opts);
    const worker = new Worker(new URL("./writing.worker.ts", import.meta.url), { type: "module", name: "writing" });
    try {
      await open(worker, { type: "start", wasm, net: handwriting } satisfies ToFinder, [], (why) => crew.rest(why));
    } catch (e) {
      worker.terminate();
      throw e;
    }
    const desk = new Desk<Uint8Array>(worker);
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
    find: (ink, opts = {}) =>
      crew.use(async ({ worker, desk }) => {
        const { dims, data } = handwritingInput(ink);
        const planes = await desk.ask((id) => worker.postMessage({ type: "find", id, dims, data } satisfies ToFinder), opts);
        return handwritingResult(ink, planes, data);
      }, opts),
    rest: () => crew.rest(),
  };
}
