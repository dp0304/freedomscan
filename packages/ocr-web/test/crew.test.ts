import { afterEach, describe, expect, it, vi } from "vitest";
import { type Answer, Desk, open, type Opened, shift } from "../src/crew.ts";

type Job = { id: number; text: string } | { id: number; stop: true };

/** A worker as the page sees it, answering by hand. */
class FakeWorker {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  readonly heard: unknown[] = [];
  ended = false;
  postMessage(m: unknown): void {
    if (!this.ended) this.heard.push(m);
  }
  say(data: Opened | Answer<string>): void {
    this.onmessage?.({ data } as MessageEvent);
  }
  breaks(message: string): void {
    this.onerror?.({ message, preventDefault: () => undefined } as ErrorEvent);
  }
  terminate(): void {
    this.ended = true;
  }
}
const asWorker = (w: FakeWorker): Worker => w as unknown as Worker;
const turn = () => new Promise((done) => setImmediate(done));

/** A shift whose workers are fakes; `ready`: opens them by itself. */
function crewOf({ idleMs = 1000, ready = true } = {}) {
  const workers: FakeWorker[] = [];
  const crew = shift(async () => {
    const worker = new FakeWorker();
    workers.push(worker);
    const opened = open(asWorker(worker), "start", [], (why) => crew.rest(why));
    if (ready) worker.say({ ok: true });
    await opened;
    const desk = new Desk<string>(asWorker(worker));
    return {
      worker,
      desk,
      end(why: Error) {
        worker.terminate();
        desk.close(why);
      },
    };
  }, idleMs);
  const ask = (text: string, opts?: { signal?: AbortSignal; onProgress?: (done: number) => void }) =>
    crew.use(
      ({ worker, desk }) =>
        desk.ask(
          (id) => worker.postMessage({ id, text } satisfies Job),
          opts,
          (id) => worker.postMessage({ id, stop: true } satisfies Job),
        ),
      opts,
    );
  return { crew, workers, ask };
}

afterEach(() => vi.useRealTimers());

describe("workers", () => {
  it("answer every question with its own answer, whatever the order", async () => {
    const { workers, ask } = crewOf();
    const seen: number[] = [];
    const a = ask("a", { onProgress: (p) => seen.push(p) });
    const b = ask("b");
    await turn();
    const [w] = workers;
    expect(workers).toHaveLength(1);
    const [, first, second] = w!.heard as ["start", { id: number }, { id: number }];
    w!.say({ id: second.id, value: "B" });
    w!.say({ id: first.id, done: 0.5 });
    w!.say({ id: first.id, value: "A" });
    w!.say({ id: first.id, done: 0.9 }); // late: nobody listens any more
    await expect(Promise.all([a, b])).resolves.toEqual(["A", "B"]);
    expect(seen).toEqual([0.5]);
  });

  it("hand on parts of an answer as they come", async () => {
    const worker = new FakeWorker();
    const desk = new Desk<string, string>(asWorker(worker));
    const parts: string[] = [];
    const a = desk.ask(() => undefined, { onPart: (p) => parts.push(p) });
    const say = (data: Answer<string, string>) => worker.onmessage?.({ data } as MessageEvent);
    say({ id: 1, part: "one" });
    say({ id: 1, part: "two" });
    say({ id: 1, value: "one two" });
    say({ id: 1, part: "late" });
    await expect(a).resolves.toBe("one two");
    expect(parts).toEqual(["one", "two"]);
  });

  it("hand an error on under its own name", async () => {
    const { workers, ask } = crewOf();
    const a = ask("a");
    await turn();
    workers[0]!.say({ id: 1, error: "no page", name: "RangeError" });
    await expect(a).rejects.toMatchObject({ message: "no page", name: "RangeError" });
  });

  it("are told when nobody waits any more", async () => {
    const { workers, ask } = crewOf();
    const stop = new AbortController();
    const a = ask("a", { signal: stop.signal });
    const b = ask("b");
    await turn();
    stop.abort();
    await expect(a).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[0]!.heard.at(-1)).toEqual({ id: 1, stop: true });
    workers[0]!.say({ id: 1, value: "too late" });
    workers[0]!.say({ id: 2, value: "B" });
    await expect(b).resolves.toBe("B");
    await expect(ask("c", { signal: stop.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[0]!.heard).toHaveLength(4); // start, a, b, stop: "c" was never sent
  });

  it("go home when there was nothing to do for a while, and come back for the next job", async () => {
    vi.useFakeTimers();
    const { crew, workers, ask } = crewOf({ idleMs: 1000 });
    await crew.use(() => undefined); // only made ready: that counts as well
    await vi.advanceTimersByTimeAsync(900);
    expect(workers[0]!.ended).toBe(false);
    const a = ask("a");
    await vi.advanceTimersByTimeAsync(5000); // a long job is no idling
    expect(workers[0]!.ended).toBe(false);
    workers[0]!.say({ id: 1, value: "A" });
    await expect(a).resolves.toBe("A");
    await vi.advanceTimersByTimeAsync(1001);
    expect(workers[0]!.ended).toBe(true);
    const b = ask("b");
    await vi.advanceTimersByTimeAsync(0);
    expect(workers).toHaveLength(2);
    workers[1]!.say({ id: 1, value: "B" });
    await expect(b).resolves.toBe("B");
  });

  it("leave nobody waiting when they are sent home or break", async () => {
    const { crew, workers, ask } = crewOf();
    const a = ask("a");
    await turn();
    crew.rest(new Error("sent home"));
    await expect(a).rejects.toThrow("sent home");
    expect(workers[0]!.ended).toBe(true);

    const b = ask("b");
    await turn();
    workers[1]!.breaks("out of memory");
    await expect(b).rejects.toThrow("out of memory");
    expect(workers[1]!.ended).toBe(true);

    const c = ask("c");
    await turn();
    workers[2]!.say({ id: 1, value: "C" });
    await expect(c).resolves.toBe("C");
  });

  it("sent home while they are still starting, leave nobody waiting either", async () => {
    const { crew, workers, ask } = crewOf({ ready: false });
    const a = ask("a");
    await turn();
    crew.rest(new Error("sent home"));
    workers[0]!.say({ ok: true });
    await expect(a).rejects.toThrow("sent home");
    expect(workers[0]!.ended).toBe(true);
  });

  it("that can't start say why, and are tried again the next time", async () => {
    let tries = 0;
    const crew = shift(async () => {
      if (!tries++) throw new Error("no network");
      return { end: () => undefined };
    }, 1000);
    await expect(crew.use(() => 1)).rejects.toThrow("no network");
    await expect(crew.use(() => 1)).resolves.toBe(1);
    crew.rest();
  });

  it("start for the second who asks although the first gave up on the download", async () => {
    let tries = 0;
    const crew = shift(async ({ signal }) => {
      tries++;
      await new Promise<void>((done, fail) => {
        const t = setTimeout(done, 20);
        signal?.addEventListener("abort", () => (clearTimeout(t), fail(signal.reason as Error)));
      });
      return { end: () => undefined };
    }, 1000);
    const stop = new AbortController();
    const first = crew.use(() => "first", { signal: stop.signal });
    const second = crew.use(() => "second");
    stop.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await expect(second).resolves.toBe("second");
    expect(tries).toBe(2);
    crew.rest();
  });
});
