/**
 * Edge detection + cleanup off the main thread (~5 fps on downscaled frames) so the camera
 * preview stays smooth on low-end phones. All logic lives in engine.ts (shared with the inline fallback).
 */
import * as imaging from "@freedomscan/imaging";
import { createEngine, type EngineRequest } from "./engine.ts";

/** Minimal worker scope typing (the app compiles against the DOM lib, not "webworker"). */
interface WorkerScope {
  onmessage: ((ev: MessageEvent<EngineRequest>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const engine = createEngine(imaging);
const scope = self as unknown as WorkerScope;

scope.onmessage = (ev) => {
  const res = engine.handle(ev.data);
  if (res.type === "process") scope.postMessage(res, [res.image.data.buffer]);
  else scope.postMessage(res);
};
