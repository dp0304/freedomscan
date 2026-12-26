import type { DocumentKind, FilterMode, Quad, RgbaImage } from "@freedomscan/imaging";
import type { DetectResponse, Engine, Find, ProcessResponse, WorkerNews, WorkerRequest, WorkerResponse } from "./engine.ts";
import type { MadePhoto, PhotoNews, PhotoSource, PhotoWish } from "./photo.ts";
import { DecodeError, stoppedError } from "./photoErrors.ts";

export interface Detector {
  readonly mode: "worker" | "inline";
  /** `expect`: the shape of what is photographed, e.g. a card. */
  detect(image: RgbaImage, expect?: DocumentKind): Promise<DetectResponse>;
  /** `find`: look for the page on the photo itself; `quad` is what the camera saw a moment before. */
  process(image: RgbaImage, quad: Quad | null, filter: FilterMode, find?: Find): Promise<ProcessResponse>;
  /** All of a photo's way to a page. */
  photo(source: PhotoSource, wish: PhotoWish, news?: PhotoNews): Promise<MadePhoto>;
  dispose(): void;
}

type Pending = { resolve: (r: WorkerResponse) => void; reject: (e: Error) => void; news?: PhotoNews | undefined };
type WithoutId<T> = T extends unknown ? Omit<T, "id"> : never;

function unwrap<T extends WorkerResponse["type"]>(type: T, r: WorkerResponse): Extract<WorkerResponse, { type: T }> {
  if (r.type === "unopened") throw new DecodeError(r.kind);
  if (r.type === "error") throw new Error(r.message);
  if (r.type !== type) throw new Error(`unexpected ${r.type}`);
  return r as Extract<WorkerResponse, { type: T }>;
}

function workerDetector(worker: Worker): Detector & { ready(timeoutMs: number): Promise<boolean> } {
  let seq = 0;
  let broken = false;
  let draws = false;
  const pending = new Map<number, Pending>();
  worker.onmessage = ({ data }: MessageEvent<WorkerResponse | WorkerNews>) => {
    const p = pending.get(data.id);
    if (!p) return;
    if (data.type === "step") p.news?.step?.(data.step);
    else if (data.type === "plain") p.news?.plain?.(data.picture);
    else {
      pending.delete(data.id);
      p.resolve(data);
    }
  };
  worker.onerror = (ev) => {
    broken = true;
    ev.preventDefault?.();
    for (const p of pending.values()) p.reject(new Error("worker failed"));
    pending.clear();
  };
  const send = (req: WithoutId<WorkerRequest>, transfer: Transferable[], news?: PhotoNews): Promise<WorkerResponse> => {
    if (broken) return Promise.reject(new Error("worker failed"));
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, news });
      worker.postMessage({ ...req, id }, transfer);
    });
  };
  const process: Detector["process"] = async (image, quad, filter, find) => unwrap("process", await send({ type: "process", image, quad, filter, ...(find ? { find } : {}) }, [image.data.buffer]));
  return {
    mode: "worker",
    async ready(timeoutMs) {
      const timeout = new Promise<false>((r) => setTimeout(() => r(false), timeoutMs));
      const hello = send({ type: "hello" }, []).then(
        (r) => {
          draws = r.type === "hello" && r.draws;
          return true;
        },
        () => false,
      );
      return Promise.race([hello, timeout]);
    },
    async detect(image, expect) {
      return unwrap("detect", await send({ type: "detect", image, ...(expect ? { expect } : {}) }, [image.data.buffer]));
    },
    process,
    async photo(source, wish, news) {
      // Safari before 16.4, Firefox before 105: the page opens and saves the pictures, the worker gets the pixels.
      if (!draws) return (await import("./photo.ts")).makePhoto(source, wish, (image, { quad, filter, find }) => process(image, quad, filter, find), news);
      return unwrap("photo", await send({ type: "photo", source, wish }, source instanceof Blob ? [] : [source.data.buffer], news)).made;
    },
    dispose() {
      worker.terminate();
      pending.clear();
    },
  };
}

/** Lets the page draw and answer before the next piece of work. (A page in the background draws nothing: then after a moment.) */
const breath = () => new Promise<void>((go) => {
  const timer = setTimeout(go, 100);
  requestAnimationFrame(() => setTimeout(() => (clearTimeout(timer), go())));
});

export function inlineDetector(engine: Engine, { makePhoto }: Pick<typeof import("./photo.ts"), "makePhoto">): Detector {
  let seq = 0;
  return {
    mode: "inline",
    async detect(image, expect) {
      return unwrap("detect", engine.handle({ id: ++seq, type: "detect", image, ...(expect ? { expect } : {}) }));
    },
    async process(image, quad, filter, find) {
      return engine.process(image, quad, filter, find);
    },
    async photo(source, wish, news = {}) {
      const step: PhotoNews["step"] = async (s) => {
        await news.step?.(s);
        await breath();
        // (pressed while the page had its turn)
        if (news.signal?.aborted) throw stoppedError();
      };
      return makePhoto(source, wish, (image, { quad, filter, find }) => engine.process(image, quad, filter, find, step), { ...news, step });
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
  const [{ createEngine }, imaging, photo] = await Promise.all([import("./engine.ts"), import("./imaging.ts"), import("./photo.ts")]);
  return inlineDetector(createEngine(imaging), photo);
}
