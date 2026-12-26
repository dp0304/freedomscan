/// <reference lib="webworker" />
/** The worker's side of `./worker.ts`. */
import type { Answer, Opened } from "@freedomscan/ocr-web/crew";
import type { ToWorker } from "./worker.ts";

declare const self: DedicatedWorkerGlobalScope;

export interface Serving {
  signal: AbortSignal;
  /** 0..1 */
  onProgress: (done: number) => void;
  /** Lets a message in that says stop, and does so. */
  pause: () => Promise<void>;
}

/** `ready`: what has to be there before the first job. */
export function serve<Job, Result>(work: (job: Job, serving: Serving) => Promise<Result>, ready?: () => Promise<unknown>): void {
  const running = new Map<number, AbortController>();
  const say = (r: Answer<Result> | Opened): void => self.postMessage(r);
  self.onmessage = async ({ data: m }: MessageEvent<ToWorker<Job>>) => {
    if (m.type === "start") {
      return ready ? ready().then(() => say({ ok: true }), (e: unknown) => say({ ok: false, error: String(e) })) : say({ ok: true });
    }
    if (m.type === "stop") return running.get(m.id)?.abort();
    const stop = new AbortController();
    running.set(m.id, stop);
    const pause = async () => {
      await new Promise((go) => setTimeout(go, 0));
      stop.signal.throwIfAborted();
    };
    try {
      say({ id: m.id, value: await work(m.job, { signal: stop.signal, onProgress: (done) => say({ id: m.id, done }), pause }) });
    } catch (e) {
      say({ id: m.id, error: e instanceof Error ? e.message : String(e), name: e instanceof Error ? e.name : "Error" });
    } finally {
      running.delete(m.id);
    }
  };
}
