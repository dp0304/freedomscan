/** Workers as a test plays them. */
export interface Message {
  type: string;
  id?: number;
  op?: string;
  arg?: unknown;
  question?: number;
  answer?: unknown;
}

export interface FakeWorker extends EventTarget {
  /** All it was sent. */
  got: Message[];
  /** The names of the jobs it got. */
  readonly jobs: (string | undefined)[];
  /** Deep in a step, it hears nothing. */
  silent: boolean;
  ended: boolean;
  says(data: unknown): void;
  /** The result of the job it is at. */
  answer(value: unknown): void;
  breaks(): void;
}

/** What stands in for the browser's `Worker`, and all that were made. `able: false`: one that can't draw. */
export function fakeWorkers() {
  const crew = { made: [] as FakeWorker[], able: true };
  class Fake extends EventTarget implements FakeWorker {
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onerror: ((e: { message: string; preventDefault(): void }) => void) | null = null;
    got: Message[] = [];
    silent = false;
    ended = false;
    constructor() {
      super();
      crew.made.push(this);
    }
    postMessage(m: Message) {
      this.got.push(m);
      if (m.type === "start") queueMicrotask(() => this.says(crew.able ? { ok: true } : { ok: false, error: "no canvas" }));
      if (m.op === "ping" && !this.silent) queueMicrotask(() => this.says({ id: m.id, value: null }));
    }
    says(data: unknown) {
      if (this.ended) return;
      this.onmessage?.({ data });
      this.dispatchEvent(Object.assign(new Event("message"), { data }));
    }
    breaks() {
      this.onerror?.({ message: "out of memory", preventDefault: () => undefined });
    }
    terminate() {
      this.ended = true;
    }
    private get tasks() {
      return this.got.filter((m) => m.type === "job" && m.op !== "ping");
    }
    get jobs() {
      return this.tasks.map((m) => m.op);
    }
    answer(value: unknown) {
      this.says({ id: this.tasks.at(-1)!.id, value });
    }
  }
  return { crew, Worker: Fake as unknown as typeof Worker };
}

export const settle = () => new Promise((go) => setTimeout(go, 5));
