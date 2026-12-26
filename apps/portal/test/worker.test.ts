import type { Quad } from "@freedomscan/imaging";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerNews, WorkerRequest, WorkerResponse } from "../src/capture/engine.ts";
import { DecodeError } from "../src/capture/photoErrors.ts";
import type { MadePhoto } from "../src/capture/photo.ts";

const picture = (name: string) => ({ blob: new Blob([name]), width: 10, height: 14 });
/** What the page does itself, when it has to. */
const decodeImageFile = vi.fn(async (f: Blob, o?: { rgba?: boolean }) => ({ ...picture(`page:${(f as File).name}`), ...(o?.rgba ? { rgba: { width: 1, height: 1, data: new Uint8ClampedArray(4) } } : {}) }));
vi.mock("../src/capture/frames.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/capture/frames.ts")>()),
  decodeImageFile: (f: Blob, o?: { rgba?: boolean }) => decodeImageFile(f, o),
  rgbaToJpeg: async () => picture("jpeg"),
}));

const looked = vi.fn(() => null);
vi.mock("../src/capture/imaging.ts", () => ({ detectDocument: looked, applyFilter: (x: unknown) => x, isIdCard: () => false }));

type Sent = WorkerRequest & { type: "photo" | "process" };
let workers: FakeWorker[] = [];
let draws = true;
class FakeWorker {
  onmessage: ((ev: { data: WorkerResponse | WorkerNews }) => void) | null = null;
  onerror: ((ev: object) => void) | null = null;
  jobs: Sent[] = [];
  ended = false;
  constructor() {
    workers.push(this);
  }
  postMessage(req: WorkerRequest) {
    if (req.type === "hello") queueMicrotask(() => this.say({ id: req.id, type: "hello", draws }));
    else if (req.type !== "detect") this.jobs.push(req);
  }
  say(data: WorkerResponse | WorkerNews) {
    if (!this.ended) this.onmessage?.({ data });
  }
  terminate() {
    this.ended = true;
  }
}
/** The photo that a worker has now. */
function job(): Promise<{ id: number; name: string; worker: FakeWorker }> {
  return vi.waitFor(() => {
    const worker = workers.at(-1)!;
    const req = worker.jobs.at(-1)!;
    return { id: req.id, name: req.type === "photo" && req.source instanceof File ? req.source.name : req.type, worker };
  });
}
const made: MadePhoto = { plain: picture("plain"), scan: picture("scan") };
const file = (name: string) => new File([name], name, { type: "image/jpeg" });
const wish = { quad: null, filter: "auto", find: {} } as const;

let photoToPage: typeof import("../src/capture/cleanup.ts").photoToPage;
beforeEach(async () => {
  workers = [];
  draws = true;
  vi.stubGlobal("Worker", FakeWorker);
  vi.resetModules();
  ({ photoToPage } = await import("../src/capture/cleanup.ts"));
});
afterEach(() => vi.unstubAllGlobals());

describe("photos go to a worker", () => {
  it("one at a time, and what the camera took before what was picked", async () => {
    const order: string[] = [];
    const go = (name: string, camera = false) => photoToPage(file(name), wish, { camera }).then(() => order.push(name));
    const all = [go("a"), go("b"), go("shot", true)];
    for (const name of ["a", "shot", "b"]) {
      const now = await vi.waitFor(async () => {
        const j = await job();
        expect(j.name).toBe(name);
        return j;
      });
      expect(now.worker.jobs).toHaveLength(order.length + 1);
      now.worker.say({ id: now.id, type: "photo", made });
      await vi.waitFor(() => expect(order).toContain(name));
    }
    await Promise.all(all);
    expect(order).toEqual(["a", "shot", "b"]);
    expect(workers).toHaveLength(1);
  });

  it("tells what it is at, and shows the photo before the scan is there", async () => {
    const news: string[] = [];
    const page = photoToPage(file("a"), wish, { step: (s) => news.push(s), plain: () => news.push("plain") });
    const { id, worker } = await job();
    worker.say({ id, type: "step", step: "open" });
    worker.say({ id, type: "plain", picture: made.plain });
    worker.say({ id, type: "step", step: "clean" });
    worker.say({ id, type: "photo", made });
    expect(await page).toBe(made);
    expect(news).toEqual(["open", "plain", "clean"]);
  });

  it("a stop ends it at once: the worker is given up, and the next photo gets a new one", async () => {
    const stop = new AbortController();
    const heard = vi.fn();
    const page = photoToPage(file("a"), wish, { signal: stop.signal, step: heard, plain: heard });
    const { id, worker } = await job();
    stop.abort();
    await expect(page).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(worker.ended).toBe(true));
    worker.onmessage?.({ data: { id, type: "plain", picture: made.plain } });
    expect(heard).not.toHaveBeenCalled();
    const next = photoToPage(file("b"), wish);
    const again = await vi.waitFor(async () => {
      expect(workers).toHaveLength(2);
      return job();
    });
    again.worker.say({ id: again.id, type: "photo", made });
    expect(await next).toBe(made);
  });

  it("without one the page does the work itself, a step at a time: a stop ends it between two of them", async () => {
    vi.stubGlobal("Worker", undefined);
    vi.stubGlobal("requestAnimationFrame", (draw: () => void) => setTimeout(draw));
    const lost = vi.fn();
    process.on("unhandledRejection", lost);
    const stop = new AbortController();
    const steps: string[] = [];
    const page = photoToPage(file("a"), wish, {
      signal: stop.signal,
      step(s) {
        steps.push(s);
        if (s === "find") setTimeout(() => stop.abort());
      },
    });
    await expect(page).rejects.toMatchObject({ name: "AbortError" });
    await new Promise((later) => setTimeout(later, 200));
    process.off("unhandledRejection", lost);
    expect(steps).toEqual(["open", "find"]);
    expect(looked).not.toHaveBeenCalled();
    expect(lost).not.toHaveBeenCalled();
    expect((await photoToPage(file("b"), wish)).plain).toMatchObject({ width: 10, height: 14 });
    expect(looked).toHaveBeenCalled();
  });

  it("a photo that crashes the worker gets a second one, then it is taken as it is", async () => {
    const page = photoToPage(file("a"), wish);
    const first = await job();
    first.worker.onerror?.({});
    const second = await vi.waitFor(async () => {
      expect(workers).toHaveLength(2);
      return job();
    });
    second.worker.say({ id: second.id, type: "plain", picture: made.plain });
    second.worker.onerror?.({});
    expect(await page).toEqual({ plain: made.plain, scan: null });
    expect(decodeImageFile).not.toHaveBeenCalled();
  });

  it("what the worker can't open the page tries itself, and says what it is when that fails too", async () => {
    const page = photoToPage(file("a.heic"), wish);
    const first = await job();
    first.worker.say({ id: first.id, type: "unopened", kind: "heic" });
    // An <img> opened it: the worker gets the pixels.
    const second = await vi.waitFor(async () => {
      const j = await job();
      expect(j.id).not.toBe(first.id);
      return j;
    });
    second.worker.say({ id: second.id, type: "photo", made });
    expect(await page).toBe(made);

    decodeImageFile.mockRejectedValueOnce(new DecodeError("heic"));
    const none = photoToPage(file("b.heic"), wish);
    const third = await vi.waitFor(async () => {
      const j = await job();
      expect(j.name).toBe("b.heic");
      return j;
    });
    third.worker.say({ id: third.id, type: "unopened", kind: "heic" });
    await expect(none).rejects.toMatchObject({ name: "DecodeError", kind: "heic" });
  });

  it("a worker without a canvas gets the pixels only", async () => {
    draws = false;
    const quad = [0, 1, 2, 3].map((x) => ({ x, y: x })) as unknown as Quad;
    const page = photoToPage(file("a"), { quad, filter: "auto" });
    const { id, name, worker } = await job();
    expect(name).toBe("process");
    worker.say({ id, type: "process", image: { width: 5, height: 7, data: new Uint8ClampedArray(140) }, warped: true, filtered: true });
    const res = await page;
    expect(res.plain.width).toBe(10);
    expect(await res.scan!.blob.text()).toBe("jpeg");
  });
});
