// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../src/i18n/en.ts";
import zhHant from "../src/i18n/zh-Hant.ts";
import type { AskOptions } from "../src/lib/jobs/client.ts";
import type { Photo } from "../src/lib/photo/engine.ts";

/** Jobs as the test ends them: `end("read", …)` answers the oldest one of that name. */
interface Waiting {
  op: string;
  arg: { photo?: Photo | boolean; sheet?: { id: string; photo: Photo }; look?: string; adjust?: { brightness: number } };
  opts: AskOptions;
  done(value: unknown): void;
  fail(why: Error): void;
}
let waiting: Waiting[] = [];
/** These are answered at once, with a picture that says what it shows. */
let quick: string[] = [];
const picture = (of: string) => ({ width: 10, height: 14, of });
const nameOf = ({ arg }: Pick<Waiting, "arg">) => ((typeof arg.photo === "object" ? arg.photo : arg.sheet?.photo)?.file as File | undefined)?.name ?? "";

vi.mock("../src/islands/shared/engine.ts", () => {
  let ids = 0;
  return {
    work: (op: string, arg: Waiting["arg"], opts: AskOptions = {}) =>
      new Promise((done, fail) => {
        const job: Waiting = { op, arg, opts, done, fail };
        if (quick.includes(op)) return done(picture(`${op} ${nameOf(job)}`));
        waiting.push(job);
        opts.signal?.addEventListener("abort", () => {
          waiting = waiting.filter((x) => x !== job);
          fail(opts.signal!.reason as Error);
        });
      }),
    loadWriting: async () => ({ prepareWriting: async () => false }),
    nextId: (p: string) => `${p}${++ids}`,
    pagesToPdf: () => new Uint8Array(3),
    stopNow: () => Object.assign(new Error("stopped"), { name: "AbortError", now: true }),
  };
});
/** What is on the canvases, instead of pixels. */
vi.mock("../src/lib/browser/picture.ts", () => ({ drawPicture: (p: { of: string }, canvas: HTMLCanvasElement) => canvas.setAttribute("data-of", p.of) }));

const { default: PhotoToScan } = await import("../src/islands/PhotoToScan.tsx");
const { default: SignatureCutout } = await import("../src/islands/SignatureCutout.tsx");
const t = en.tools.photoToScan.ui;

const files = (...names: string[]) => names.map((n) => new File([n], n, { type: "image/jpeg" }));
const pick = (list: File[]) => fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: list } });
const read = { width: 100, height: 140, outline: null, check: null, blurry: false, flatWidth: 100, flatHeight: 140, auto: "clear", photo: false, measured: null };
async function end(op: string, value: unknown): Promise<Waiting> {
  await waitFor(() => expect(waiting.some((x) => x.op === op)).toBe(true));
  const job = waiting.find((x) => x.op === op)!;
  waiting = waiting.filter((x) => x !== job);
  await act(async () => (value instanceof Error ? job.fail(value) : job.done(value)));
  return job;
}
const pageCount = () => document.querySelectorAll(".page-thumb").length;
const stage = () => document.querySelector(".stage-canvas")?.getAttribute("data-of") ?? null;
const said = () => document.querySelector('[role="status"]')?.textContent ?? "";
const decodeError = (kind: string | null) => Object.assign(new Error("no"), { name: "DecodeError", kind });

beforeEach(() => {
  waiting = [];
  quick = ["look", "tile", "thumb"];
});
afterEach(cleanup);
const show = () => render(<PhotoToScan locale="en" ui={en.ui} t={t} appUrl="https://app.example" />);

describe("several photos at once", () => {
  it("appear one by one, and what is added meanwhile waits its turn", async () => {
    show();
    pick(files("a.jpg", "b.jpg"));
    await waitFor(() => expect(said()).toContain("Reading photo 1 of 2"));
    pick(files("c.jpg"));
    await waitFor(() => expect(said()).toContain("Reading photo 1 of 3"));
    expect(nameOf(await end("read", read))).toBe("a.jpg");
    await waitFor(() => expect(stage()).toBe("look a.jpg"));
    expect(pageCount()).toBe(1);
    // Two more are coming, and no file is made without them.
    expect(document.querySelectorAll(".page-coming")).toHaveLength(2);
    expect(screen.getByRole("button", { name: en.ui.downloadPdf })).toHaveProperty("disabled", true);
    expect(nameOf(await end("read", read))).toBe("b.jpg");
    expect(nameOf(await end("read", read))).toBe("c.jpg");
    await waitFor(() => expect(pageCount()).toBe(3));
    expect(said()).toBe("");
    // Somebody was looking at the first one: it stays.
    expect(stage()).toBe("look a.jpg");
    expect(screen.getByRole("button", { name: en.ui.downloadPdf })).toHaveProperty("disabled", false);
  });

  it("say how far they are: a bar over all of them, and words for the step", async () => {
    show();
    pick(files("a.jpg", "b.jpg", "c.jpg", "d.jpg"));
    await end("read", read);
    await waitFor(() => expect(waiting.find((x) => x.op === "read")).toBeTruthy());
    act(() => waiting.find((x) => x.op === "read")!.opts.onMark!({ step: "edges", from: 0.4, to: 0.6 }));
    expect(said()).toContain("Reading photo 2 of 4");
    expect(said()).toContain(en.ui.steps.edges);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("35");
  });

  it("are not counted when there is only one: the words say what is done to it", async () => {
    show();
    pick(files("a.jpg"));
    await waitFor(() => expect(said()).toContain(en.ui.steps.open));
    const mark = (step: "open" | "edges") => act(() => waiting.find((x) => x.op === "read")!.opts.onMark!({ step, from: 0, to: 0.3 }));
    mark("open");
    expect(said().split(en.ui.steps.open)).toHaveLength(2); // (once, not above itself)
    mark("edges");
    expect(said()).toContain(en.ui.steps.edges);
    expect(said()).not.toContain("1 of 1");
    await end("read", read);
    await waitFor(() => expect(pageCount()).toBe(1));
  });

  it("are not held up by one that can't be opened: it is named, with what to do about it", async () => {
    show();
    pick(files("a.jpg", "IMG_1.HEIC", "broken.jpg", "b.jpg"));
    await end("read", read);
    await end("read", decodeError("heic"));
    await end("read", decodeError("jpeg"));
    await end("read", read);
    await waitFor(() => expect(pageCount()).toBe(2));
    expect(said()).toContain("IMG_1.HEIC is an HEIC photo");
    expect(said()).toContain("Safari");
    expect(said()).toContain("broken.jpg isn't an image this browser can open");
    // The next photos start with a clean slate.
    pick(files("c.jpg"));
    await end("read", read);
    await waitFor(() => expect(pageCount()).toBe(3));
    expect(said()).toBe("");
  });

  it("are told about together when none of them can be opened for the same reason: ten times one sentence is not read", async () => {
    show();
    pick(files("IMG_1.HEIC", "a.jpg", "IMG_2.HEIC"));
    for (const what of [decodeError("heic"), read, decodeError("heic")]) await end("read", what);
    await waitFor(() => expect(said()).toBe("IMG_1.HEIC and IMG_2.HEIC are HEIC photos, the format iPhones use, and this browser can't open them. Open this page in Safari, or save the photos as JPG first."));
    const many = Array.from({ length: 12 }, (_, i) => `IMG_${i + 1}.HEIC`);
    pick(files(...many));
    for (const _ of many) await end("read", decodeError("heic"));
    await waitFor(() => expect(said()).toMatch(/^IMG_1\.HEIC, IMG_2\.HEIC, IMG_3\.HEIC… are HEIC photos/));
    expect(said().match(/Safari/g)).toHaveLength(1);
  });

  it("stop at once: what is read stays, the rest is not read", async () => {
    show();
    pick(files("a.jpg", "b.jpg", "c.jpg"));
    await end("read", read);
    await waitFor(() => expect(said()).toContain("Reading photo 2 of 3"));
    const { signal } = waiting.find((x) => x.op === "read")!.opts;
    fireEvent.click(screen.getByRole("button", { name: en.ui.stop }));
    expect(said()).toBe("");
    expect(signal!.aborted).toBe(true);
    expect((signal!.reason as { now?: boolean }).now).toBe(true);
    await act(async () => undefined);
    expect(waiting.filter((x) => x.op === "read")).toEqual([]);
    expect(pageCount()).toBe(1);
    // …and the tool is ready for the next ones.
    pick(files("d.jpg"));
    expect(nameOf(await end("read", read))).toBe("d.jpg");
    await waitFor(() => expect(pageCount()).toBe(2));
  });

  it("lead to the one whose corners need checking, unless somebody has turned to a page already", async () => {
    quick.push("photo");
    show();
    pick(files("a.jpg", "b.jpg"));
    await end("read", read);
    await end("read", { ...read, check: "unsure" });
    await screen.findByText(t.corners.unsure);

    cleanup();
    show();
    pick(files("a.jpg", "b.jpg", "c.jpg"));
    await end("read", read);
    await end("read", read);
    await waitFor(() => expect(pageCount()).toBe(2));
    fireEvent.click(screen.getByRole("button", { name: "Show page 2" }));
    await end("read", { ...read, check: "unsure" });
    await waitFor(() => expect(pageCount()).toBe(3));
    expect(screen.queryByText(t.corners.unsure)).toBeNull();
    expect(stage()).toBe("look b.jpg");
  });
});

describe("the picture in front", () => {
  it("is never one of an older page", async () => {
    quick = ["tile", "thumb"];
    show();
    pick(files("a.jpg", "b.jpg"));
    await end("read", read);
    await end("read", read);
    await waitFor(() => expect(waiting.map((x) => x.op)).toEqual(["look"]));
    const late = waiting[0]!;
    fireEvent.click(screen.getByRole("button", { name: "Show page 2" }));
    expect(late.opts.signal!.aborted).toBe(true);
    // The answer for the first page comes after all.
    await act(async () => late.done(picture("look a.jpg")));
    expect(stage()).toBeNull();
    expect(nameOf(await end("look", picture("look b.jpg")))).toBe("b.jpg");
    await waitFor(() => expect(stage()).toBe("look b.jpg"));
  });

  it("follows a slider: the one being made is shown, then the newest, and none in between", async () => {
    show();
    pick(files("a.jpg"));
    await end("read", read);
    await waitFor(() => expect(stage()).toBe("look a.jpg"));
    quick = ["tile", "thumb"];
    const slider = screen.getByLabelText(t.brightness);
    for (const v of ["10", "20", "30", "40"]) fireEvent.change(slider, { target: { value: v } });
    expect((await end("look", picture("at 10"))).arg.adjust!.brightness).toBe(10);
    await waitFor(() => expect(stage()).toBe("at 10"));
    expect((await end("look", picture("at 40"))).arg.adjust!.brightness).toBe(40);
    await waitFor(() => expect(stage()).toBe("at 40"));
    expect(waiting).toEqual([]);
  });
});

describe("a tool for one picture", () => {
  it("takes the newest: a photo that is still being opened makes room for the next", async () => {
    quick = ["signature"];
    render(<SignatureCutout locale="zh-Hant" ui={zhHant.ui} t={zhHant.tools.signature.ui} appUrl="https://app.example" />);
    pick(files("old.jpg"));
    await waitFor(() => expect(waiting).toHaveLength(1));
    const old = waiting[0]!;
    pick(files("new.jpg"));
    expect(old.opts.signal!.aborted).toBe(true);
    await waitFor(() => expect(waiting.map(nameOf)).toEqual(["new.jpg"]));
    await act(async () => old.done(picture("old")));
    await end("picture", picture("new"));
    await waitFor(() => expect(document.querySelector("canvas.checker")?.getAttribute("data-of")).toBe("signature new.jpg"));
  });
});
