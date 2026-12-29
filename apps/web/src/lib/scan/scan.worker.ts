/**
 * Web Worker host for the scan engine: decodes with createImageBitmap + OffscreenCanvas, runs
 * @freedomscan/imaging off the main thread, encodes JPEGs, and transfers result buffers back.
 * Requests are handled one at a time, in order.
 */
import type { HandwritingSegmentation, InkPlane, RgbaImage } from "@freedomscan/imaging";
import { installNative } from "@freedomscan/imaging/native";
import nativeUrl from "@freedomscan/imaging/native.wasm?url";
import { createEngine, EngineError, transferables, type OpName } from "./engine.ts";
import * as imaging from "./imaging.ts";
import { canvasTextRenderer } from "./text.ts";

interface WorkerScope {
  onmessage: ((e: MessageEvent<{ id: number; op: OpName; arg: never } | WritingFound>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}
const scope = self as unknown as WorkerScope;

/** worker → page: the network runs in a worker of its own, which the page looks after */
export interface FindWriting {
  ask: number;
  ink: InkPlane;
}
/** page → worker */
export interface WritingFound {
  ask: number;
  found: HandwritingSegmentation | null;
}
let asked = 0;
const waiting = new Map<number, (found: HandwritingSegmentation | null) => void>();
const findWriting = (ink: InkPlane): Promise<HandwritingSegmentation | null> =>
  new Promise((done) => {
    waiting.set(++asked, done);
    scope.postMessage({ ask: asked, ink } satisfies FindWriting, [ink.data.buffer as ArrayBuffer]);
  });

const supported = typeof OffscreenCanvas === "function" && typeof createImageBitmap === "function";

async function decode(blob: Blob, maxSide: number): Promise<RgbaImage> {
  const bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("no 2d context");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, w, h);
    return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
  } finally {
    bmp.close();
  }
}

async function encodeJpeg(img: RgbaImage, quality: number): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(img.width, img.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0);
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
  return new Uint8Array(await blob.arrayBuffer());
}

const engine = createEngine({
  imaging,
  decode,
  encodeJpeg,
  findWriting,
  ...(supported ? { renderText: canvasTextRenderer((w, h) => new OffscreenCanvas(w, h)) } : {}),
});

/** From photo to scan compiled from Rust: the same pages in a third of the time. */
async function loadNative(): Promise<void> {
  installNative(await WebAssembly.compileStreaming(fetch(nativeUrl)));
}
// (it is there in no time; where it is not, or cannot run, the TypeScript begins)
let queue: Promise<unknown> = Promise.race([loadNative().catch(() => {}), new Promise((done) => setTimeout(done, 1000))]);

scope.onmessage = (e) => {
  if ("ask" in e.data) {
    waiting.get(e.data.ask)?.(e.data.found);
    waiting.delete(e.data.ask);
    return;
  }
  const { id, op, arg } = e.data;
  queue = queue.then(async () => {
    try {
      if (!supported) throw new EngineError("unsupported");
      const value = await engine.run(op, arg);
      scope.postMessage({ id, ok: true, value }, transferables(value));
    } catch (err) {
      const code = err instanceof EngineError ? err.code : undefined;
      scope.postMessage({ id, ok: false, error: { message: err instanceof Error ? err.message : String(err), code } });
    }
  });
};
