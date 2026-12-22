import type { FilterMode, Quad, RgbaImage } from "@freedomscan/imaging";
import type { DetectResponse, Engine, EngineRequest, EngineResponse, ProcessResponse } from "./engine.ts";

export interface Detector {
  readonly mode: "worker" | "inline";
  detect(image: RgbaImage): Promise<DetectResponse>;
  process(image: RgbaImage, quad: Quad | null, filter: FilterMode): Promise<ProcessResponse>;
  dispose(): void;
}

type Pending = { resolve: (r: EngineResponse) => void; reject: (e: Error) => void };
type WithoutId<T> = T extends unknown ? Omit<T, "id"> : never;

function unwrap<T extends EngineResponse["type"]>(type: T, r: EngineResponse): Extract<EngineResponse, { type: T }> {
  if (r.type === "error") throw new Error(r.message);
  if (r.type !== type) throw new Error(`unexpected ${r.type}`);
  return r as Extract<EngineResponse, { type: T }>;
}

function workerDetector(worker: Worker): Detector & { ready(timeoutMs: number): Promise<boolean> } {
  let seq = 0;
  let broken = false;
  const pending = new Map<number, Pending>();
  worker.onmessage = (ev: MessageEvent<EngineResponse>) => {
    const p = pending.get(ev.data.id);
    if (!p) return;
    pending.delete(ev.data.id);
    p.resolve(ev.data);
  };
  worker.onerror = (ev) => {
    broken = true;
    ev.preventDefault?.();
    for (const p of pending.values()) p.reject(new Error("worker failed"));
    pending.clear();
  };
  const send = (req: WithoutId<EngineRequest>, transfer: Transferable[]): Promise<EngineResponse> => {
    if (broken) return Promise.reject(new Error("worker failed"));
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker.postMessage({ ...req, id }, transfer);
    });
  };
  return {
    mode: "worker",
    async ready(timeoutMs) {
      const probe = { width: 1, height: 1, data: new Uint8ClampedArray(4) };
      const timeout = new Promise<false>((r) => setTimeout(() => r(false), timeoutMs));
      const ok = send({ type: "detect", image: probe }, []).then(
        () => true,
        () => false,
      );
      return Promise.race([ok, timeout]);
    },
    async detect(image) {
      return unwrap("detect", await send({ type: "detect", image }, [image.data.buffer]));
    },
    async process(image, quad, filter) {
      return unwrap("process", await send({ type: "process", image, quad, filter }, [image.data.buffer]));
    },
    dispose() {
      worker.terminate();
      pending.clear();
    },
  };
}

export function inlineDetector(engine: Engine): Detector {
  let seq = 0;
  return {
    mode: "inline",
    async detect(image) {
      return unwrap("detect", engine.handle({ id: ++seq, type: "detect", image }));
    },
    async process(image, quad, filter) {
      return unwrap("process", engine.handle({ id: ++seq, type: "process", image, quad, filter }));
    },
    dispose() {},
  };
}

/**
 * Prefers a module Web Worker; falls back to running the same engine on the main thread
 * (older browsers without module workers, CSP, or a worker that fails to boot).
 */
export async function createDetector(): Promise<Detector> {
  if (typeof Worker === "function") {
    try {
      const worker = new Worker(new URL("./detect.worker.ts", import.meta.url), { type: "module" });
      const d = workerDetector(worker);
      if (await d.ready(4000)) return d;
      d.dispose();
    } catch {
      /* fall through to inline */
    }
  }
  const [{ createEngine }, imaging] = await Promise.all([import("./engine.ts"), import("@freedomscan/imaging")]);
  return inlineDetector(createEngine(imaging));
}
