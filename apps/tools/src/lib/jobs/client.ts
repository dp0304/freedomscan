/**
 * Hands jobs to a worker, one at a time: what somebody is looking at first, then what waits the longest. The worker is
 * started for the first job and goes home, with all it holds, when there was none for a while.
 *
 * Where a browser has no worker that can do them (Safari before 16.4 has none that draws), the same jobs run on the
 * page, a step at a time.
 */
import { Desk, open, shift } from "@freedomscan/ocr-web/crew";
import type { Job, Mark, Question, ToWorker } from "./wire.ts";

export interface AskOptions {
  signal?: AbortSignal | undefined;
  onMark?: ((m: Mark) => void) | undefined;
  /** What does the work is loaded, and this job's turn has come. */
  onStart?: () => void;
  /** 0: somebody looks at the place where it will appear. 1: a file somebody waits for. 2: the rest. */
  rank?: 0 | 1 | 2;
}

export interface Workplace<Hello, Asked> {
  start(): Worker;
  hello: Hello;
  /** The jobs, where there is no worker. */
  here(): Promise<object>;
  /** What the worker can't do itself. */
  answer(asked: Asked): Promise<unknown>;
  /** An error's class doesn't get out of a worker, its name does. */
  failure?(name: string, message: string): Error | null;
}

const IDLE_MS = 60_000;
/** A step can take seconds on a phone, and nobody wants its result any more: how long the worker may take to notice. */
const PATIENCE_MS = 150;

/** The worker went away with somebody's job. */
class Gone extends Error {}

const reason = (signal: AbortSignal): Error => (signal.reason instanceof Error ? signal.reason : Object.assign(new Error("stopped"), { name: "AbortError" }));

/**
 * One job after the other. Each fails with its signal's reason at once when that is aborted, whatever the worker is
 * doing. With `now: true` on the reason (somebody pressed "stop") the worker does not finish the step it is in, either;
 * without, it keeps what it holds, which the next job most likely needs.
 */
export function jobsAt<Hello, Asked>(place: Workplace<Hello, Asked>): (op: string, arg: unknown, opts?: AskOptions) => Promise<unknown> {
  type Told = ToWorker<Hello>;
  const send = (worker: Worker, m: Told, transfer: Transferable[] = []): void => worker.postMessage(m, transfer);
  let noWorker = typeof Worker !== "function";

  const crew = shift(async () => {
    let worker: Worker | null = null;
    try {
      worker = place.start();
      await open(worker, { type: "start", hello: place.hello } satisfies Told, [], () => crew.rest(new Gone("The worker broke down")));
    } catch (e) {
      worker?.terminate();
      noWorker = true;
      throw e;
    }
    const desk = new Desk<never, Mark>(worker);
    const w = worker;
    w.addEventListener("message", async ({ data }: MessageEvent<Question<Asked> | object>) => {
      if (!("question" in data)) return;
      const answer = await place.answer(data.asked);
      const pixels = (answer as { data?: unknown } | null)?.data;
      send(w, { type: "told", question: data.question, answer }, ArrayBuffer.isView(pixels) ? [pixels.buffer as ArrayBuffer] : []);
    });
    return {
      worker,
      desk,
      end(why: Error) {
        w.terminate();
        desk.close(why);
      },
    };
  }, IDLE_MS);

  let here: Promise<object> | null = null;
  async function runHere(op: string, arg: unknown, { signal, onMark, onStart }: AskOptions): Promise<unknown> {
    const [engine, { nextPaint }] = await Promise.all([(here ??= place.here()), import("../browser/schedule.ts")]);
    onStart?.();
    return (engine as Record<string, Job>)[op]!(arg, {
      async at(step, from, to) {
        onMark?.({ step, from, to });
        await nextPaint();
        signal?.throwIfAborted();
      },
    });
  }

  async function runThere(op: string, arg: unknown, { signal, onMark, onStart }: AskOptions): Promise<unknown> {
    try {
      return await crew.use(
        async ({ worker, desk }) => {
          onStart?.();
          try {
            return await desk.ask((id) => send(worker, { type: "job", id, op, arg }), { ...(signal ? { signal } : {}), onPart: onMark }, (id) => send(worker, { type: "stop", id }));
          } finally {
            if (signal?.aborted && (signal.reason as { now?: boolean } | undefined)?.now) await letGo(worker, desk);
          }
        },
        signal ? { signal } : {},
      );
    } catch (e) {
      const { name = "", message } = e as Error;
      if (name === "RangeError") {
        // "Array buffer allocation failed": a new worker holds nothing yet, and there it may fit.
        const why = new Gone("The worker ran out of memory");
        crew.rest(why);
        throw why;
      }
      throw place.failure?.(name, message) ?? e;
    }
  }

  /** Somebody pressed "stop": a worker still deep in a step after a moment is sent home, with all it holds, so that the next job finds a free one. */
  async function letGo(worker: Worker, desk: Desk<never, Mark>): Promise<void> {
    const free = desk.ask((id) => send(worker, { type: "job", id, op: "ping", arg: null })).then(
      () => true,
      () => true,
    );
    if (!(await Promise.race([free, new Promise<false>((late) => setTimeout(() => late(false), PATIENCE_MS))]))) crew.rest(new Gone("stopped"));
  }

  const line: { rank: number; go: () => Promise<void> }[] = [];
  let busy = false;
  function next(): void {
    if (busy || line.length === 0) return;
    const first = line.reduce((a, b) => (b.rank < a.rank ? b : a));
    line.splice(line.indexOf(first), 1);
    busy = true;
    void first.go().finally(() => {
      busy = false;
      next();
    });
  }

  return (op, arg, opts = {}) => {
    const { signal, rank = 2 } = opts;
    return new Promise((done, fail) => {
      if (signal?.aborted) return fail(reason(signal));
      const turn = {
        rank,
        async go() {
          try {
            for (let again = false; ; again = true) {
              if (noWorker) return done(await runHere(op, arg, opts));
              try {
                return done(await runThere(op, arg, opts));
              } catch (e) {
                // It would not start: the page takes over. It broke down: once more, everything is made again.
                if (signal?.aborted || (!noWorker && (again || !(e instanceof Gone)))) throw e;
              }
            }
          } catch (e) {
            fail(e);
          }
        },
      };
      line.push(turn);
      signal?.addEventListener(
        "abort",
        () => {
          const i = line.indexOf(turn);
          if (i >= 0) line.splice(i, 1);
          fail(reason(signal));
        },
        { once: true },
      );
      next();
    });
  };
}
