/** What the reader and the finder of handwriting have in common: workers that start when they are needed, answer questions and go home again. */

export interface JobOptions {
  signal?: AbortSignal;
  /** 0..1 */
  onProgress?: (done: number) => void;
}

/** worker → page: how far a question is, a part of the answer (`P`), or its end */
export type Answer<T, P = never> = { id: number; done: number } | { id: number; part: P } | { id: number; value: T } | { id: number; error: string; name: string };
/** worker → page, after its first message */
export type Opened = { ok: true } | { ok: false; error: string };

/** Workers, WebAssembly with SIMD and unpacking of streams: every browser since the spring of 2023. */
export function canRunNets(): boolean {
  return typeof Worker === "function" && typeof WebAssembly === "object" && typeof DecompressionStream === "function" && typeof MessageChannel === "function";
}

const aborted = (signal: AbortSignal): Error => (signal.reason instanceof Error ? signal.reason : Object.assign(new Error("Aborted"), { name: "AbortError" }));

/** Sends the first message and waits for the answer. `onDeath`: the worker broke, now or later. */
export function open(worker: Worker, message: unknown, transfer: Transferable[], onDeath: (why: Error) => void): Promise<void> {
  return new Promise((ok, fail) => {
    worker.onmessage = (e: MessageEvent<Opened>) => (e.data.ok ? ok() : fail(new Error(e.data.error)));
    worker.onerror = (e) => {
      e.preventDefault();
      const why = new Error(e.message || "worker failed");
      fail(why);
      onDeath(why);
    };
    worker.postMessage(message, transfer);
  });
}

/** Questions to a worker, by number. */
export class Desk<T, P = never> {
  private seq = 0;
  private readonly waiting = new Map<number, { done: (value: T) => void; fail: (why: Error) => void; onProgress?: JobOptions["onProgress"]; onPart?: ((part: P) => void) | undefined }>();
  private gone: Error | null = null;

  constructor(worker: Worker) {
    worker.onmessage = (e: MessageEvent<Answer<T, P>>) => {
      const m = e.data;
      const job = this.waiting.get(m.id);
      if (!job) return;
      if ("done" in m) return job.onProgress?.(m.done);
      if ("part" in m) return job.onPart?.(m.part);
      this.waiting.delete(m.id);
      if ("value" in m) job.done(m.value);
      else job.fail(Object.assign(new Error(m.error), { name: m.name }));
    };
  }

  /** `stop`: tells the worker that nobody waits for this one any more. */
  ask(send: (id: number) => void, { signal, onProgress, onPart }: JobOptions & { onPart?: ((part: P) => void) | undefined } = {}, stop?: (id: number) => void): Promise<T> {
    const id = ++this.seq;
    let onAbort: (() => void) | undefined;
    return new Promise<T>((done, fail) => {
      if (signal?.aborted) return fail(aborted(signal));
      if (this.gone) return fail(this.gone);
      onAbort = () => {
        this.waiting.delete(id);
        stop?.(id);
        fail(aborted(signal!));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiting.set(id, { done, fail, onProgress, onPart });
      send(id);
    }).finally(() => signal?.removeEventListener("abort", onAbort!));
  }

  /** No more answers will come, not to later questions either. */
  close(why: Error): void {
    this.gone = why;
    for (const job of this.waiting.values()) job.fail(why);
    this.waiting.clear();
  }
}

export interface Crew {
  end(why: Error): void;
}

export interface Shift<C extends Crew> {
  /** Starts what is needed and hands it over. */
  use<R>(work: (crew: C) => R | Promise<R>, opts?: JobOptions): Promise<R>;
  /** Everybody home, and their memory back. */
  rest(why?: Error): void;
}

/** A crew takes 60 to 400 MB: it comes for the first job and goes home when there was none for a while. */
export function shift<C extends Crew>(start: (opts: JobOptions) => Promise<C>, idleMs: number): Shift<C> {
  let now: Promise<C> | null = null;
  let jobs = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const rest = (why = new Error("stopped")): void => {
    clearTimeout(idle);
    const old = now;
    now = null;
    void old?.then((crew) => crew.end(why)).catch(() => undefined);
  };
  const crewFor = async (opts: JobOptions): Promise<C> => {
    for (;;) {
      const first = !now;
      const crew = (now ??= start(opts));
      try {
        return await crew;
      } catch (e) {
        if (now === crew) now = null;
        // Whoever came first gave up on the download: that is no reason for the next one to.
        if (first || opts.signal?.aborted || (e as Error).name !== "AbortError") throw e;
      }
    }
  };
  return {
    rest,
    async use(work, opts = {}) {
      clearTimeout(idle);
      jobs++;
      try {
        return await work(await crewFor(opts));
      } finally {
        if (!--jobs && now) idle = setTimeout(rest, idleMs);
      }
    },
  };
}
