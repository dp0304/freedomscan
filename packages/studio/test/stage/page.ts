/** Runs in the browser: a stage on a full page, and a way to compare it with `paintLayers`. */
import { fillMask, paintLayers } from "../../src/paint/index.ts";
import { createStage, type Stage } from "../../src/stage/index.ts";
import type { Core } from "../../src/stage/core.ts";
import type { Layer, StageEvent, StageState } from "../../src/types.ts";
import { agreementPage, sampleLayers, signatureImage, stampImage } from "../fixtures.ts";

export interface Boot {
  /** Width of the page picture in pixels. */
  width?: number;
  /** "all": one of every kind; or ids out of those. */
  layers?: "all" | string[];
  state?: Partial<StageState>;
}
export interface Difference {
  /** Share of the page's pixels that are clearly off, and the mean difference of all, 0..255. */
  off: number;
  mean: number;
  /** Where they are, in page units: x, y, w, h. */
  where: number[] | null;
}
export interface Lab {
  boot(o: Boot): Promise<void>;
  set(p: Partial<StageState>): void;
  /** Events since the last call. */
  events(): StageEvent[];
  state(): StageState;
  view(): { x: number; y: number; s: number; fit: boolean; moving: boolean };
  handle(id: string): { x: number; y: number } | null;
  compare(): Promise<Difference>;
  /** Mean colour of an area of the page as it is on the screen. */
  color(x: number, y: number, w: number, h: number): Promise<number[]>;
  /** Share of the page's pixels where the veil on the screen and `fillMask` don't agree; `plain`: the screen without it. */
  veil(plain: Uint8ClampedArray): number;
  pixels(): Uint8ClampedArray;
  /** The page picture in one colour, as a uri. */
  paper(color: string): Promise<string>;
  /** Mean colour of an area on every frame while `f` runs its course (`ms`). */
  film(area: [number, number, number, number], f: () => void, ms: number): Promise<number[][]>;
  pointer(type: string, id: number, x: number, y: number, buttons?: number): void;
  stage: Stage;
}

const url = (c: HTMLCanvasElement): Promise<string> => new Promise((r) => c.toBlob((b) => r(URL.createObjectURL(b as Blob)), "image/png"));

let stage: Stage;
let core: Core;
let state: StageState;
let log: StageEvent[] = [];
const root = document.getElementById("stage") as HTMLElement;
/** What changed is on the canvas after the next frame. */
const painted = (): Promise<unknown> => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

const lab: Lab = {
  async boot({ width = 760, layers = "all", state: more }) {
    const page = agreementPage(width);
    const [uri, signature, stamp] = await Promise.all([url(page), url(signatureImage()), url(stampImage())]);
    const all = sampleLayers();
    state = {
      image: { uri, width: page.width, height: page.height },
      layers: layers === "all" ? all : all.filter((l) => layers.includes(l.id)),
      selected: null,
      tool: { tool: "select" },
      assets: { signature, stamp },
      insets: { top: 60, right: 0, bottom: 90, left: 0 },
      theme: { background: "#EEF0F3", accent: "#2E5BFF", handle: "#FFFFFF" },
      page: { title: "房屋租賃契約書", page: 1, pages: 2, date: "2026-12-22" },
      ...more,
    };
    const ready = new Promise<void>((done, fail) => {
      stage = createStage(root, (e) => {
        log.push(e);
        // The app is the owner of the state and hands it back.
        if (e.type === "layers") lab.set({ layers: e.layers });
        else if (e.type === "select") lab.set({ selected: e.id });
        else if (e.type === "mask") lab.set({ mask: e.mask });
        else if (e.type === "ready") done();
        else if (e.type === "error") fail(new Error(e.message));
      });
    });
    core = (stage as unknown as { core: Core }).core;
    lab.stage = stage;
    stage.update(state);
    await ready;
    // Pictures of signature and stamp may come after the page.
    while (Object.keys(core.assets).length < 2) await new Promise((r) => setTimeout(r, 10));
    await painted();
    log = [];
  },
  set(p) {
    state = { ...state, ...p };
    stage.update(p);
  },
  events() {
    const e = log;
    log = [];
    return e.filter((x) => x.type !== "view" && x.type !== "haptic");
  },
  state: () => state,
  view: () => ({ ...core.view, fit: core.atFit, moving: core.cam.moving }),
  handle(id) {
    const h = core.selection()?.handles.find((k) => k.id === id);
    return h ? { x: h.x, y: h.y } : null;
  },
  async compare() {
    await painted();
    const c = core.canvas;
    const { width, height } = c;
    const { view, frame } = core;
    const round = (v: number): number => (Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) : v);
    const x = round(view.x * frame.dpr);
    const y = round(view.y * frame.dpr);
    const w = round(1000 * view.s * frame.dpr);
    const h = (w * frame.high) / 1000;
    const ref = document.createElement("canvas");
    ref.width = width;
    ref.height = height;
    // Edges come out slightly different on the CPU and the GPU: use what the stage uses.
    const careful = (core.scene as unknown as { careful: boolean }).careful;
    const g = ref.getContext("2d", { willReadFrequently: careful }) as CanvasRenderingContext2D;
    const page = (core.scene.picture as { full: CanvasImageSource & { width: number; height: number } }).full;
    g.imageSmoothingQuality = "high";
    g.drawImage(page, x, y, w, h);
    g.translate(x, y);
    paintLayers(g, state.layers as Layer[], { width: w, height: h, assets: core.assets, page: state.page, under: page });
    const a = core.g.getImageData(0, 0, width, height).data;
    const b = g.getImageData(0, 0, width, height).data;
    let off = 0;
    let sum = 0;
    let n = 0;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let py = Math.max(0, y + 1); py < Math.min(height, Math.floor(y + h) - 1); py++)
      for (let px = Math.max(0, x + 1); px < Math.min(width, x + w - 1); px++) {
        const i = (py * width + px) * 4;
        const d = Math.max(Math.abs((a[i] as number) - (b[i] as number)), Math.abs((a[i + 1] as number) - (b[i + 1] as number)), Math.abs((a[i + 2] as number) - (b[i + 2] as number)));
        sum += d;
        n++;
        if (d > 40) {
          off++;
          x0 = Math.min(x0, px);
          x1 = Math.max(x1, px);
          y0 = Math.min(y0, py);
          y1 = Math.max(y1, py);
        }
      }
    const u = (v: number): number => Math.round((v / w) * 1000);
    return { off: off / n, mean: sum / n, where: off > 0 ? [u(x0 - x), u(y0 - y), u(x1 - x0), u(y1 - y0)] : null };
  },
  async color(x, y, w, h) {
    await painted();
    const { view, frame } = core;
    const k = view.s * frame.dpr;
    const d = core.g.getImageData(Math.round(view.x * frame.dpr + x * k), Math.round(view.y * frame.dpr + y * k), Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))).data;
    const s = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) (s[c] as number) += d[i + c] as number;
    return s.map((v) => Math.round(v / (d.length / 4)));
  },
  pixels: () => core.g.getImageData(0, 0, core.canvas.width, core.canvas.height).data,
  veil(plain) {
    const { width, height } = core.canvas;
    const { view, frame } = core;
    const w = Math.round(1000 * view.s * frame.dpr);
    const g = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D;
    g.translate(Math.round(view.x * frame.dpr), Math.round(view.y * frame.dpr));
    fillMask(g, state.mask ?? { strokes: [], boxes: [] }, { width: w });
    const mask = g.getImageData(0, 0, width, height).data;
    const now = lab.pixels();
    let wrong = 0;
    for (let i = 0; i < now.length; i += 4) {
      const veiled = Math.abs((now[i] as number) - (plain[i] as number)) + Math.abs((now[i + 1] as number) - (plain[i + 1] as number)) > 24;
      const a = mask[i + 3] as number;
      // Edges are soft: only pixels that are clearly inside or outside count.
      if ((a > 230 && !veiled) || (a === 0 && veiled)) wrong++;
    }
    return wrong / (w * w * 1.414);
  },
  paper(color) {
    const c = document.createElement("canvas");
    c.width = state.image.width;
    c.height = state.image.height;
    const g = c.getContext("2d") as CanvasRenderingContext2D;
    g.fillStyle = color;
    g.fillRect(0, 0, c.width, c.height);
    return url(c);
  },
  async film([x, y, w, h], f, ms) {
    const out: number[][] = [];
    const end = performance.now() + ms;
    f();
    while (performance.now() < end) {
      // After the stage has painted its frame: a callback asked for later runs later.
      await new Promise((r) => requestAnimationFrame(r));
      const { view, frame } = core;
      const k = view.s * frame.dpr;
      const d = core.g.getImageData(Math.round(view.x * frame.dpr + x * k), Math.round(view.y * frame.dpr + y * k), Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))).data;
      const s = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) (s[c] as number) += d[i + c] as number;
      out.push(s.map((v) => Math.round(v / (d.length / 4))));
    }
    return out;
  },
  pointer(type, id, x, y, buttons = type === "pointerup" ? 0 : 1) {
    core.canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", isPrimary: id === 1, clientX: x, clientY: y, width: 20, height: 20, pressure: buttons ? 0.5 : 0, buttons, bubbles: true, cancelable: true }));
  },
  stage: undefined as unknown as Stage,
};
(window as unknown as { lab: Lab }).lab = lab;
