/**
 * Calls into the scan engine. Uses a Web Worker when the browser has one with OffscreenCanvas
 * (all current browsers), otherwise runs the same engine in the page (tests, old Safari).
 * Requests are queued in the worker, so heavy pages never block typing, scrolling or sliders.
 */
import type { HandwritingSegmentation, InkPlane } from "@freedomscan/imaging";
import type { OpArg, OpName, OpResult, ScanEngine } from "./engine.ts";
import { SCAN_MAX_SIDE } from "./helpers.ts";
import type { FindWriting, WritingFound } from "./scan.worker.ts";

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
}

export class ScanCallError extends Error {
  readonly code: string | undefined;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

let worker: Worker | null = null;
let inlineOnly = false;
let inline: Promise<ScanEngine> | null = null;
let seq = 0;
const pending = new Map<number, Pending>();

/** What the handwriting network says; null unless somebody has fetched it (`prepareWriting`). */
const findWriting = (ink: InkPlane): Promise<HandwritingSegmentation | null> =>
  import("../read/writing.ts").then(
    (m) => m.findWriting(ink),
    () => null,
  );

function startWorker(): Worker | null {
  if (typeof Worker !== "function") return null;
  try {
    const w = new Worker(new URL("./scan.worker.ts", import.meta.url), { type: "module", name: "scan" });
    w.onmessage = (e: MessageEvent<{ id: number; ok: boolean; value?: unknown; error?: { message: string; code?: string } } | FindWriting>) => {
      if ("ask" in e.data) {
        const { ask, ink } = e.data;
        void findWriting(ink).then((found) => w.postMessage({ ask, found } satisfies WritingFound));
        return;
      }
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok) p.resolve(e.data.value);
      else p.reject(new ScanCallError(e.data.error?.message ?? "scan failed", e.data.error?.code));
    };
    w.onerror = (e) => {
      // The worker could not start (or crashed): run everything in the page from now on.
      e.preventDefault?.();
      inlineOnly = true;
      worker = null;
      w.terminate();
      for (const [id, p] of pending) {
        pending.delete(id);
        p.reject(new ScanCallError("worker failed", "worker"));
      }
    };
    return w;
  } catch {
    return null;
  }
}

async function inlineEngine(): Promise<ScanEngine> {
  inline ??= (async () => {
    const [imaging, { createEngine }, codec, { pageTextRenderer }] = await Promise.all([
      import("./imaging.ts"),
      import("./engine.ts"),
      import("../codec.ts"),
      import("./text.ts"),
    ]);
    const renderText = pageTextRenderer();
    return createEngine({
      imaging,
      ...(renderText ? { renderText } : {}),
      findWriting,
      decode: (blob, maxSide) => codec.blobToRgba(blob, maxSide),
      encodeJpeg: async (img, quality) => codec.blobToBytes(await codec.rgbaToBlob(img, "image/jpeg", quality)),
    });
  })();
  return inline;
}

function post<K extends OpName>(w: Worker, op: K, arg: OpArg<K>, transfer: Transferable[]): Promise<OpResult<K>> {
  const id = ++seq;
  return new Promise<OpResult<K>>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    w.postMessage({ id, op, arg }, transfer);
  });
}

/**
 * Run one engine operation. `transfer` hands buffers of the argument to the worker (they become
 * unusable here) — only for images the caller no longer needs.
 */
export async function scan<K extends OpName>(op: K, arg: OpArg<K>, opts: { transfer?: Transferable[] } = {}): Promise<OpResult<K>> {
  if (!inlineOnly) {
    worker ??= startWorker();
    if (worker) {
      try {
        return await post(worker, op, arg, opts.transfer ?? []);
      } catch (e) {
        const code = e instanceof ScanCallError ? e.code : undefined;
        if (code === "decode" && hasBlobSource(arg)) {
          // e.g. HEIC that only the page's <img> decoder understands: decode here, retry.
          const { blobToRgba } = await import("../codec.ts");
          const maxSide = (arg as { maxSide?: number }).maxSide ?? SCAN_MAX_SIDE;
          const rgba = await blobToRgba((arg as { source: Blob }).source, maxSide);
          return post(worker ?? startWorker()!, op, { ...arg, source: rgba }, [rgba.data.buffer as ArrayBuffer]);
        }
        if (code === "unsupported" || code === "worker") inlineOnly = true;
        else throw e;
      }
    } else {
      inlineOnly = true;
    }
  }
  const engine = await inlineEngine();
  try {
    return await engine.run(op, arg);
  } catch (e) {
    // The same error as from the worker: who asked has to see that the engine no longer has a page, also after the worker broke down and the page itself took over.
    throw new ScanCallError(e instanceof Error ? e.message : String(e), (e as { code?: string } | null)?.code);
  }
}

function hasBlobSource(arg: unknown): boolean {
  return typeof arg === "object" && arg !== null && "source" in arg && (arg as { source: unknown }).source instanceof Blob;
}

/** Forget cached work for these pages (call when an editor or tool closes). */
export function releaseScans(keys: string[]): void {
  if (keys.length) void scan("release", { keys }).catch(() => undefined);
}

let keySeq = 0;
export function scanKey(prefix = "scan"): string {
  keySeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${keySeq}`;
}
