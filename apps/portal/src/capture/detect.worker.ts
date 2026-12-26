/**
 * Everything that takes a phone's time, off the page's thread: the page's outline in the camera's picture (~5 fps), and
 * the way from a photo to a page. The logic lives in engine.ts and photo.ts, shared with the way back to the page.
 */
import { DecodeError } from "./photoErrors.ts";
import { createEngine, type WorkerNews, type WorkerRequest, type WorkerResponse } from "./engine.ts";
import { canDraw } from "./frames.ts";
import * as imaging from "./imaging.ts";
import { makePhoto } from "./photo.ts";

/** Minimal worker scope typing (the app compiles against the DOM lib, not "webworker"). */
interface WorkerScope {
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse | WorkerNews, transfer?: Transferable[]): void;
}

const engine = createEngine(imaging);
const scope = self as unknown as WorkerScope;

async function answer(req: WorkerRequest): Promise<WorkerResponse> {
  const { id } = req;
  if (req.type === "hello") return { id, type: "hello", draws: canDraw() };
  if (req.type !== "photo") return engine.handle(req);
  const made = await makePhoto(req.source, req.wish, (image, { quad, filter, find }, step) => engine.process(image, quad, filter, find, step), {
    step: (step) => scope.postMessage({ id, type: "step", step }),
    plain: (picture) => scope.postMessage({ id, type: "plain", picture }),
  });
  return { id, type: "photo", made };
}

scope.onmessage = async ({ data: req }) => {
  try {
    const res = await answer(req);
    scope.postMessage(res, res.type === "process" ? [res.image.data.buffer] : []);
  } catch (e) {
    scope.postMessage(e instanceof DecodeError ? { id: req.id, type: "unopened", kind: e.kind } : { id: req.id, type: "error", message: e instanceof Error ? e.message : String(e) });
  }
};
