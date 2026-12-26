/**
 * Scene runner. For every synthetic scene it replays what the app does with a photo
 * (freedomscan-android src/lib/pipeline/chain.ts):
 *
 *   camera JPEG → downscale to `--max-side` (1600) + JPEG q 0.92 → detectDocument →
 *   isConvexQuad ? clampQuad : full frame → assessQuality → warpPerspective (skipped for full
 *   frame) → the mode's step (carbon form, ruled lines, blank exam paper, passport's data page) →
 *   autoFix → applyFilter(the look the mode starts with)                                (`appPage`)
 *
 * With `--stored` the outline still comes from that copy, but the page is cut from the photo itself
 * at the size the app keeps (`renderFull`): 2400 px, 3200 where the print is small.
 *
 * and then everything else the library offers for the scenario (every filter mode, exam
 * handwriting removal, book split / fingers / dewarp, ID-card A4 layout, receipt stitching, MRZ,
 * moiré / show-through removal …). Every output is scored against the exact ground truth: the
 * clean document resampled into the output's own pixel grid through the known geometry
 * (output px → working image → scene → document), see metrics.ts.
 */
import fs from "node:fs";
import path from "node:path";
import { asImage, asImages, asLines, asRect, type Features, type Lib, tryCalls } from "./adapters.ts";
import type { Chrome } from "./browser.ts";
import { applyH, cornerErrors, dist, homography, inv3, type Mat3, mul3, type Pt, type Quad4, quadIoU, rectQuad } from "./geometry.ts";
import type { GroundTruth } from "./gt.ts";
import { cloneImg, cropImg, drawPoly, fitSize, type Img, newImg, resizeImg, resizeToMax } from "./img.ts";
import {
  buildIdeal,
  type DocResources,
  docResources,
  type EvalCfg,
  evalImage,
  type Ideal,
  layerResidual,
  lineStraightness,
  type Mapper,
  type Metrics,
  moireMetrics,
  paperUniformity,
  printDamage,
  regionResidual,
  skinFraction,
} from "./metrics.ts";
import type { Reader } from "./reading.ts";
import { hashString } from "./rng.ts";
import { rasterizeMesh, type SceneSpec, type SceneTruth, synthesize } from "./scene.ts";

// ---------------------------------------------------------------------------------------------
// configuration per scenario (app defaults from freedomscan-android src/lib/camera.ts modeSpec)
// ---------------------------------------------------------------------------------------------

export interface ScenarioCfg {
  /** App capture mode used for this scenario. */
  appMode: string;
  /** modeSpec(mode).defaultFilter */
  defaultFilter: string;
  /** What the mode does before the look. */
  step?: "ruled_lines" | "carbon";
  /** What the camera is told to look for (`expectFor(mode)`). */
  expect?: "card" | "passport" | "spread";
  /** Long side of the page the app keeps (`outputSideFor(mode)`). */
  side: 2400 | 3200;
  eval: EvalCfg;
  /** Layers the output should remove (ghosting, show-through, ruled lines). */
  removeWanted?: string[];
  /** Layers the output must keep (handwriting on notes). */
  keepWanted?: string[];
  moire?: boolean;
  /** Paper is white(ish): grade whiteness of the background. */
  whitePaper: boolean;
  /** 1:1 detail crop (fractions of the flat page) for the contact sheet. */
  crop: [number, number, number, number];
}

export const CFG: Record<string, ScenarioCfg> = {
  contract: {
    appMode: "contract",
    side: 3200,
    defaultFilter: "auto",
    eval: { text: { text: ["print"], sign: ["hwblue"] }, stamp: "stamp", color: ["hwblue"] },
    whitePaper: true,
    crop: [0.06, 0.8, 0.46, 0.15],
  },
  invoice: {
    appMode: "invoice",
    side: 3200,
    defaultFilter: "auto",
    eval: { text: { text: ["print"], hw: ["hwblue"] }, stamp: "stamp", color: ["hwblue"] },
    whitePaper: true,
    crop: [0.52, 0.55, 0.44, 0.33],
  },
  idcard: { appMode: "id_card", side: 2400, defaultFilter: "auto", expect: "card", eval: { text: { text: ["print"] }, stamp: "stamp" }, whitePaper: false, crop: [0, 0, 1, 1] },
  passport: {
    appMode: "passport",
    side: 2400,
    defaultFilter: "auto",
    expect: "passport",
    eval: { text: { text: ["print"], mrz: ["mrz"] } },
    whitePaper: false,
    crop: [0.0, 0.7, 0.62, 0.3],
  },
  exam: {
    appMode: "exam_paper",
    side: 3200,
    defaultFilter: "auto",
    eval: { text: { text: ["print"], hw: ["hwblue", "hwblack"], pencil: ["hwpencil"], red: ["hwred"] }, color: ["hwblue", "hwred"] },
    whitePaper: true,
    crop: [0.04, 0.24, 0.5, 0.2],
  },
  customs: {
    appMode: "customs",
    side: 3200,
    defaultFilter: "auto",
    expect: "passport",
    step: "carbon",
    eval: { text: { text: ["print", "carbon"], carbon: ["carbon"] }, stamp: "stamp", color: ["carbon"] },
    whitePaper: false,
    crop: [0.04, 0.16, 0.5, 0.18],
  },
  book: { appMode: "book", side: 3200, defaultFilter: "auto", expect: "spread", eval: { text: { text: ["print"] } }, whitePaper: true, crop: [0.36, 0.3, 0.28, 0.3] },
  whiteboard: {
    appMode: "whiteboard",
    side: 2400,
    defaultFilter: "whiteboard",
    eval: { text: { text: ["print"] }, color: ["print"] },
    removeWanted: ["ghost"],
    whitePaper: true,
    crop: [0.03, 0.12, 0.42, 0.3],
  },
  receipt: { appMode: "receipt", side: 2400, defaultFilter: "auto", eval: { text: { text: ["print"] } }, whitePaper: true, crop: [0.0, 0.3, 1.0, 0.12] },
  showthrough: {
    appMode: "document",
    side: 2400,
    defaultFilter: "auto",
    eval: { text: { text: ["print"] } },
    removeWanted: ["back"],
    whitePaper: true,
    crop: [0.08, 0.2, 0.5, 0.2],
  },
  screen: { appMode: "document", side: 2400, defaultFilter: "auto", eval: { text: { text: ["print"] } }, moire: true, whitePaper: true, crop: [0.1, 0.3, 0.5, 0.2] },
  notes: {
    appMode: "handwritten_notes",
    side: 2400,
    defaultFilter: "auto",
    step: "ruled_lines",
    eval: { text: { hw: ["hwblue", "hwblack"] }, color: ["hwblue"] },
    removeWanted: ["ruled"],
    keepWanted: ["hwblue", "hwblack"],
    whitePaper: true,
    crop: [0.08, 0.14, 0.5, 0.2],
  },
};

// ---------------------------------------------------------------------------------------------
// result types
// ---------------------------------------------------------------------------------------------

export type OutputKind = "flat" | "filter" | "app" | "mode" | "optional" | "oracle";

export interface OutputRec {
  key: string;
  label: string;
  kind: OutputKind;
  ms?: number;
  size?: [number, number];
  metrics: Metrics;
  file?: string;
  thumb?: string;
  crop?: string;
  error?: string;
  note?: string;
}

export interface DetectionRec {
  found: boolean;
  convex: boolean;
  confidence: number;
  /** The library's own verdict (`QuadDetection.reliable`), when it reports one: false → corner editor. */
  reliable?: boolean;
  /** Edge support per side (top, right, bottom, left), when reported. */
  edgeSupport?: number[];
  usedFullFrame: boolean;
  cornerErrPx: number | null;
  cornerErrPct: number | null;
  meanErrPx: number | null;
  iou: number | null;
  /** Error vs the outer object (passport booklet, monitor bezel, whiteboard frame) when there is one. */
  altLabel?: string;
  altCornerErrPct?: number | null;
  gtQuad: Pt[];
  quad: Pt[] | null;
  ms: number;
}

export interface QualityRec {
  hints: string[];
  expected: string[];
  missed: string[];
  spurious: string[];
  brightness?: number;
  sharpness?: number;
  glareRatio?: number;
  blurRatio?: number;
  /** Edge spread σ (px at the analysed frame) from `assessQuality`, when the library reports it. */
  blurSigma?: number;
  /**
   * Blur the scene really has at capture resolution (synthesis σ and motion length × capture
   * scale), and the flag it implies (σ ≥ 0.5 px or motion ≥ 1.5 px). `expected` keeps the
   * original scene-pixel rule (σ > 1.4 or motion > 4 px at scene size), which misses the
   * low-resolution captures that are blurrier at capture size than the "hard" ones.
   */
  captureBlurPx?: number;
  captureMotionPx?: number;
  blurAtCapture?: boolean;
  ms: number;
}

export interface SceneResult {
  kind: "scene" | "group";
  id: string;
  scenario: string;
  variant: string;
  docId: string;
  appMode: string;
  defaultFilter: string;
  scene?: { width: number; height: number; jpegQ: number; synthMs: number; cached: boolean; file: string };
  work?: { width: number; height: number };
  detection?: DetectionRec;
  quality?: QualityRec | null;
  flat?: { width: number; height: number };
  /** Key of the output the app shows by default. */
  appKey?: string;
  outputs: OutputRec[];
  extra: Record<string, number | string | boolean | null>;
  timings: Record<string, number>;
  thumbs: { input?: string; gt?: string; gtCrop?: string };
  errors: string[];
}

/** In-memory state kept for group steps (ID card layout, receipt stitching). */
export interface SceneMem {
  truth: SceneTruth;
  work: Img;
  k: [number, number];
  flat: Img;
  /** flat px → work px (null = identity, no warp). */
  Hw: Mat3 | null;
  flatMap: Mapper;
  /** work px → doc px. */
  w2d: WorkToDoc;
  oracle: Img | null;
  oracleHw: Mat3 | null;
  oracleMap: Mapper | null;
  filtered: Map<string, Img>;
  res: DocResources;
}

export interface Ctx {
  lib: Lib;
  features: Features;
  chrome: Chrome;
  /** Where the results go. */
  outDir: string;
  /** Where the photos are kept from run to run. */
  sceneDir: string;
  /** Only what the app makes of a page, at the size it keeps. */
  stored: boolean;
  gts: Map<string, GroundTruth>;
  log: (s: string) => void;
  maxSide: number;
  save: boolean;
  /** What the handwriting network of `packages/vision` says about a page's ink; null when it can't run here. */
  writing: ((page: Img) => Promise<unknown>) | null;
  /** Reads pages back with the recognizer of `packages/ocr`; null when its networks are not here. */
  reader: Reader | null;
}

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------

function timed<T>(fn: () => T): [T, number] {
  const t0 = performance.now();
  const v = fn();
  return [v, performance.now() - t0];
}

function errMsg(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.length > 300 ? m.slice(0, 300) + "…" : m;
}

const resCache: { id: string; res: DocResources }[] = [];
export function resources(ctx: Ctx, docId: string): DocResources {
  const hit = resCache.find((r) => r.id === docId);
  if (hit) return hit.res;
  const res = docResources(ctx.gts.get(docId)!);
  resCache.unshift({ id: docId, res });
  if (resCache.length > 2) resCache.pop();
  return res;
}

let synthHash: string | null = null;
function synthSourceHash(): string {
  if (synthHash) return synthHash;
  const dir = path.dirname(new URL(import.meta.url).pathname);
  let s = "";
  for (const f of ["scene.ts", "mips.ts", "geometry.ts", "rng.ts", "scenarios.ts"]) s += fs.readFileSync(path.join(dir, f), "utf8");
  synthHash = hashString(s);
  return synthHash;
}

export interface LoadedScene {
  jpeg: Buffer;
  truth: SceneTruth;
  synthMs: number;
  cached: boolean;
  file: string;
}

/** Synthesize (or load from cache) the camera photo of a scene: out/scenes/<id>/scene.jpg + truth.json. */
export async function loadScene(ctx: Ctx, spec: SceneSpec): Promise<LoadedScene> {
  const gt = ctx.gts.get(spec.docId);
  if (!gt) throw new Error(`no ground truth for ${spec.docId}`);
  const key = hashString(JSON.stringify(spec) + "|" + hashString(gt.spec.html) + "|" + synthSourceHash());
  const dir = path.join(ctx.sceneDir, spec.id);
  const stamp = path.join(dir, `key-${key}`);
  const file = path.join(dir, "scene.jpg");
  if (fs.existsSync(stamp)) {
    return { jpeg: fs.readFileSync(file), truth: JSON.parse(fs.readFileSync(path.join(dir, "truth.json"), "utf8")), synthMs: 0, cached: true, file };
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const t0 = performance.now();
  const { image, truth } = synthesize(spec, gt);
  const jpeg = await ctx.chrome.encode(image, "image/jpeg", spec.jpegQ);
  const synthMs = performance.now() - t0;
  fs.writeFileSync(file, jpeg);
  fs.writeFileSync(path.join(dir, "truth.json"), JSON.stringify(truth));
  fs.writeFileSync(stamp, "");
  return { jpeg, truth, synthMs, cached: false, file };
}

/** App capture decode: native resize to fit maxSide + JPEG q 0.92 (ImageManipulator) + decode. */
export async function captureImage(ctx: Ctx, jpeg: Buffer, w: number, h: number, maxSide: number): Promise<Img> {
  const fit = fitSize(w, h, maxSide);
  return ctx.chrome.scaleJpeg(jpeg, fit.width, fit.height, 0.92);
}

// --- geometry chain -------------------------------------------------------------------------

export interface WorkToDoc {
  /** Planar: single homography work px → doc px. */
  M: Mat3 | null;
  map: Mapper;
}

function planarMapper(M: Mat3): Mapper {
  return (x, y, uv) => {
    const w = M[6] * x + M[7] * y + M[8];
    if (w <= 0) return false;
    uv[0] = (M[0] * x + M[1] * y + M[2]) / w;
    uv[1] = (M[3] * x + M[4] * y + M[5]) / w;
    return true;
  };
}

export function makeWorkToDoc(truth: SceneTruth, W: number, H: number, kx: number, ky: number): WorkToDoc {
  if (truth.H) {
    const M = mul3(inv3(truth.H), [1 / kx, 0, 0, 0, 1 / ky, 0, 0, 0, 1]);
    return { M, map: planarMapper(M) };
  }
  if (!truth.mesh) throw new Error("truth has neither H nor mesh");
  const r = rasterizeMesh(truth.mesh, W, H, kx);
  const U = r.u;
  const V = r.v;
  const map: Mapper = (x, y, uv) => {
    let fx = x - 0.5;
    let fy = y - 0.5;
    if (fx < 0) fx = 0;
    if (fy < 0) fy = 0;
    if (fx > W - 1) fx = W - 1;
    if (fy > H - 1) fy = H - 1;
    const x0 = fx | 0;
    const y0 = fy | 0;
    const x1 = x0 + 1 < W ? x0 + 1 : x0;
    const y1 = y0 + 1 < H ? y0 + 1 : y0;
    const a = y0 * W + x0;
    const b = y0 * W + x1;
    const c = y1 * W + x0;
    const d = y1 * W + x1;
    if (Number.isNaN(U[a]) || Number.isNaN(U[b]) || Number.isNaN(U[c]) || Number.isNaN(U[d])) {
      const nn = Math.min(H - 1, Math.max(0, Math.floor(y))) * W + Math.min(W - 1, Math.max(0, Math.floor(x)));
      if (Number.isNaN(U[nn])) return false;
      uv[0] = U[nn];
      uv[1] = V[nn];
      return true;
    }
    const tx = fx - x0;
    const ty = fy - y0;
    uv[0] = (U[a] * (1 - tx) + U[b] * tx) * (1 - ty) + (U[c] * (1 - tx) + U[d] * tx) * ty;
    uv[1] = (V[a] * (1 - tx) + V[b] * tx) * (1 - ty) + (V[c] * (1 - tx) + V[d] * tx) * ty;
    return true;
  };
  return { M: null, map };
}

function composeMapper(Hw: Mat3 | null, w2d: WorkToDoc): Mapper {
  if (!Hw) return w2d.map;
  if (w2d.M) return planarMapper(mul3(w2d.M, Hw));
  return (x, y, uv) => {
    const p = applyH(Hw, x, y);
    return w2d.map(p.x, p.y, uv);
  };
}

export function offsetMapper(m: Mapper, dx: number, dy: number): Mapper {
  return (x, y, uv) => m(x + dx, y + dy, uv);
}

function isConvexQuad(q: Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross === 0) return false;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

function clampQuad(q: Pt[], w: number, h: number): Quad4 {
  return q.map((p) => ({ x: Math.min(w - 1, Math.max(0, p.x)), y: Math.min(h - 1, Math.max(0, p.y)) })) as Quad4;
}

function fullFrameQuad(w: number, h: number): Quad4 {
  return [
    { x: 0, y: 0 },
    { x: w - 1, y: 0 },
    { x: w - 1, y: h - 1 },
    { x: 0, y: h - 1 },
  ];
}

// --- saving ---------------------------------------------------------------------------------

function safeName(k: string): string {
  return k.replace(/[^a-zA-Z0-9_.-]+/g, "_");
}

const THUMB = 380;

async function writeJpeg(ctx: Ctx, file: string, img: Img, q: number): Promise<void> {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, await ctx.chrome.encode(img, "image/jpeg", q));
}

export async function saveOutput(
  ctx: Ctx,
  dir: string,
  key: string,
  img: Img,
  crop: [number, number, number, number] | null,
): Promise<{ file?: string; thumb?: string; crop?: string }> {
  if (!ctx.save) return {};
  const base = path.join(dir, safeName(key));
  await writeJpeg(ctx, base + ".jpg", img, 0.88);
  await writeJpeg(ctx, base + ".t.jpg", resizeToMax(img, THUMB), 0.82);
  let c: string | undefined;
  if (crop) {
    const ci = cropFrac(img, crop);
    if (ci) {
      await writeJpeg(ctx, base + ".c.jpg", ci, 0.9);
      c = path.relative(ctx.outDir, base + ".c.jpg");
    }
  }
  return { file: path.relative(ctx.outDir, base + ".jpg"), thumb: path.relative(ctx.outDir, base + ".t.jpg"), crop: c };
}

/** Detail crop at native resolution (≤ 448×300 px) centred on the configured region. */
function cropFrac(img: Img, c: [number, number, number, number]): Img | null {
  const cw = Math.min(448, Math.round(c[2] * img.width), img.width);
  const ch = Math.min(300, Math.round(c[3] * img.height), img.height);
  if (cw < 8 || ch < 8) return null;
  const cx = (c[0] + c[2] / 2) * img.width;
  const cy = (c[1] + c[3] / 2) * img.height;
  const x0 = Math.max(0, Math.min(img.width - cw, Math.round(cx - cw / 2)));
  const y0 = Math.max(0, Math.min(img.height - ch, Math.round(cy - ch / 2)));
  return cropImg(img, x0, y0, cw, ch);
}

export function idealToImg(ideal: Ideal): Img {
  const out = newImg(ideal.w, ideal.h, [128, 128, 128]);
  for (let i = 0; i < ideal.w * ideal.h; i++) {
    if (!ideal.valid[i]) continue;
    out.data[i * 4] = ideal.r[i];
    out.data[i * 4 + 1] = ideal.g[i];
    out.data[i * 4 + 2] = ideal.b[i];
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// evaluation
// ---------------------------------------------------------------------------------------------

/** Bench overhead accounting (seconds spent on metrics / image saving), reported per scene. */
export const benchTime = { eval: 0, save: 0 };

function evalFull(img: Img, ideal: Ideal | null, cfg: ScenarioCfg): Metrics {
  const t0 = performance.now();
  try {
    return evalFullInner(img, ideal, cfg);
  } finally {
    benchTime.eval += performance.now() - t0;
  }
}

function evalFullInner(img: Img, ideal: Ideal | null, cfg: ScenarioCfg): Metrics {
  if (!ideal || img.width !== ideal.w || img.height !== ideal.h) {
    return { ...paperUniformity(img) };
  }
  const m = evalImage(img, ideal, cfg.eval);
  for (const l of cfg.removeWanted ?? []) {
    const r = layerResidual(img, ideal, l, ["print", "hwblue", "hwblack"].filter((p) => p !== l));
    if (r.pixels) {
      m[`${l}Removed`] = r.removed;
      m[`${l}Ghost`] = r.ghost;
    }
  }
  for (const l of cfg.keepWanted ?? []) {
    const r = layerResidual(img, ideal, l, ["ruled"]);
    if (r.pixels) m[`${l}Kept`] = r.keptRatio;
  }
  if (cfg.moire) Object.assign(m, moireMetrics(img, ideal));
  return m;
}

const HW_LAYERS = ["hwblue", "hwblack", "hwpencil", "hwred"];

function evalExam(img: Img, ideal: Ideal): Metrics {
  if (img.width !== ideal.w || img.height !== ideal.h) return {};
  const m = evalImage(img, ideal, { text: { text: ["print"] } });
  for (const l of HW_LAYERS) {
    const r = layerResidual(img, ideal, l, ["print"]);
    if (!r.pixels) continue;
    m[`${l}Removed`] = r.removed;
    m[`${l}Ghost`] = r.ghost;
    m[`${l}Kept`] = r.keptRatio;
  }
  Object.assign(m, printDamage(img, ideal, HW_LAYERS));
  return m;
}

// ---------------------------------------------------------------------------------------------
// one scene
// ---------------------------------------------------------------------------------------------

/** Looks a grade needs beside the app's own page: cards are laid out in colour, strips are joined in black and white. */
const NEEDED: Record<string, string[]> = { idcard: ["color"], exam: ["auto"], receipt: ["bw"] };

export interface SceneRun {
  result: SceneResult;
  mem: SceneMem | null;
}

/**
 * What the app makes of a flat page without being asked: the mode's step, the repairs it finds
 * necessary, the look the mode starts with. A blank exam paper needs `writing`, what the network
 * says about the ink (null: the rules decide).
 */
export function appPage(lib: Lib, flat: Img, cfg: ScenarioCfg, exam?: { keepRed: boolean; writing: unknown }): { image: Img; fixes: string[]; what: string } {
  if (cfg.step === "carbon") return { image: asImage(lib.cleanCarbonForm(flat, { keepStamps: true, boostFaint: true }))!, fixes: [], what: "cleanCarbonForm" };
  let page = flat;
  if (cfg.step === "ruled_lines") page = lib.fadeRuledLines(flat);
  if (exam) page = lib.cleanExamPaper(flat, { keepRed: exam.keepRed, blackInk: "keep", whiten: false, base: false, ...(exam.writing ? { segmentation: exam.writing } : {}) }).image;
  const fixed = lib.autoFix(page, { beforeLook: true });
  const moire = fixed.analysis?.moire?.score as number | undefined;
  const image = lib.applyFilter(fixed.image, cfg.defaultFilter, moire === undefined ? {} : { moire });
  return { image, fixes: fixed.applied, what: [cfg.step === "ruled_lines" && "fadeRuledLines", exam && "cleanExamPaper", "autoFix", cfg.defaultFilter].filter(Boolean).join(" → ") };
}

export async function runScene(ctx: Ctx, spec: SceneSpec, opts: { filters?: string[]; light?: boolean } = {}): Promise<SceneRun> {
  const { lib, features } = ctx;
  const cfg = CFG[spec.scenario];
  const outDir = path.join(ctx.outDir, "results", spec.id);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const result: SceneResult = {
    kind: "scene",
    id: spec.id,
    scenario: spec.scenario,
    variant: spec.variant,
    docId: spec.docId,
    appMode: cfg.appMode,
    defaultFilter: cfg.defaultFilter,
    outputs: [],
    extra: {},
    timings: {},
    thumbs: {},
    errors: [],
  };
  const loaded = await loadScene(ctx, spec);
  const truth = loaded.truth;
  result.scene = {
    width: truth.width,
    height: truth.height,
    jpegQ: spec.jpegQ,
    synthMs: Math.round(loaded.synthMs),
    cached: loaded.cached,
    file: path.relative(ctx.outDir, loaded.file),
  };
  let work = await captureImage(ctx, loaded.jpeg, truth.width, truth.height, ctx.maxSide);
  let W = work.width;
  let H = work.height;
  result.work = { width: W, height: H };
  let kx = W / truth.width;
  let ky = H / truth.height;
  let gtQuad = truth.quad.map((p) => ({ x: p.x * kx, y: p.y * ky })) as Quad4;
  const res = resources(ctx, spec.docId);
  const docDpi = res.gt.spec.dpi;

  // ---- detection (app: analyzePage) ----
  let det: { quad: Pt[]; confidence: number; reliable?: boolean; edgeSupport?: number[] } | null = null;
  let detMs = 0;
  try {
    [det, detMs] = timed(() => lib.detectDocument(work, { expect: cfg.expect ?? "page", whole: true }));
  } catch (e) {
    result.errors.push(`detectDocument: ${errMsg(e)}`);
  }
  result.timings.detect = detMs;
  const convex = !!det && isConvexQuad(det.quad);
  let quad = convex ? clampQuad(det!.quad, W, H) : fullFrameQuad(W, H);
  const darkTop = Number(res.gt.spec.meta?.darkTop ?? 0);
  let trueQuad: Pt[] = gtQuad;
  if (darkTop && truth.H && det) {
    const { width: Wd, height: Hd } = res.gt.target;
    const [tl, tr] = [0, Wd].map((u) => applyH(truth.H!, u, darkTop * Hd)).map((p) => ({ x: p.x * kx, y: p.y * ky }));
    const below = [tl, tr, gtQuad[2], gtQuad[3]];
    if (cornerErrors(below, det.quad).max < cornerErrors(gtQuad, det.quad).max) trueQuad = below;
  }
  const diag = (dist(trueQuad[0], trueQuad[2]) + dist(trueQuad[1], trueQuad[3])) / 2;
  const ce = det ? cornerErrors(trueQuad, det.quad) : null;
  result.detection = {
    found: !!det,
    convex,
    confidence: det?.confidence ?? 0,
    reliable: det?.reliable,
    edgeSupport: det?.edgeSupport,
    usedFullFrame: !convex,
    cornerErrPx: ce ? ce.max : null,
    cornerErrPct: ce ? (100 * ce.max) / diag : null,
    meanErrPx: ce ? ce.mean : null,
    iou: det ? quadIoU(trueQuad, det.quad) : null,
    gtQuad: trueQuad,
    quad: det ? det.quad : null,
    ms: detMs,
  };
  if (spec.border && truth.H && det) {
    const px = res.gt.spec.dpi / 25.4;
    const [bt, br, bb, bl] = spec.border.mm.map((v) => v * px);
    const Wd = res.gt.target.width;
    const Hd = res.gt.target.height;
    const alt = [
      [-bl, -bt],
      [Wd + br, -bt],
      [Wd + br, Hd + bb],
      [-bl, Hd + bb],
    ].map(([u, v]) => {
      const p = applyH(truth.H!, u, v);
      return { x: p.x * kx, y: p.y * ky };
    });
    const ae = cornerErrors(alt, det.quad);
    const adiag = (dist(alt[0], alt[2]) + dist(alt[1], alt[3])) / 2;
    result.detection.altLabel = spec.scenario === "passport" ? "booklet" : spec.scenario === "screen" ? "bezel" : spec.scenario === "whiteboard" ? "frame" : "outer";
    result.detection.altCornerErrPct = (100 * ae.max) / adiag;
  }
  // quality hints
  try {
    const [q, qMs] = timed(() => lib.assessQuality(work, convex ? det!.quad : null));
    result.timings.quality = qMs;
    const expected: string[] = [];
    if (truth.flags.glare) expected.push("glare");
    if (truth.flags.blur) expected.push("blurry");
    if (truth.flags.dark) expected.push("too_dark");
    if (truth.flags.fingers) expected.push("finger");
    const hints: string[] = q?.hints ?? [];
    const notJudged = new Set(["out_of_frame_left", "out_of_frame_right", "out_of_frame_top", "out_of_frame_bottom", "no_document"]);
    result.quality = {
      hints,
      expected,
      missed: expected.filter((h) => !hints.includes(h)),
      spurious: hints.filter((h) => !expected.includes(h) && !notJudged.has(h)),
      brightness: q?.brightness,
      sharpness: q?.sharpness,
      glareRatio: q?.glareRatio,
      blurRatio: q?.blurRatio,
      blurSigma: q?.blurSigma,
      captureBlurPx: spec.blur * kx,
      captureMotionPx: (spec.motion?.len ?? 0) * kx,
      blurAtCapture: spec.blur * kx >= 0.5 || (spec.motion?.len ?? 0) * kx >= 1.5,
      ms: qMs,
    };
  } catch (e) {
    result.errors.push(`assessQuality: ${errMsg(e)}`);
    result.quality = null;
  }

  // input thumbnail with GT (green) and detected (red) quads
  if (ctx.save) {
    const t = resizeToMax(work, 760);
    const s = t.width / W;
    const ov = cloneImg(t);
    drawPoly(ov, gtQuad.map((p) => ({ x: p.x * s, y: p.y * s })), [40, 220, 60], 3);
    if (det) drawPoly(ov, det.quad.map((p) => ({ x: p.x * s, y: p.y * s })), convex ? [235, 30, 30] : [255, 160, 0], 3);
    const f = path.join(outDir, "input.t.jpg");
    await writeJpeg(ctx, f, ov, 0.8);
    result.thumbs.input = path.relative(ctx.outDir, f);
  }

  // ---- the page the app keeps: from the photo itself, never blown up more than half ----
  let size: { width: number; height: number } | undefined;
  if (ctx.stored && convex) {
    const inPhoto = Math.max(...quad.map((p, i) => dist(p, quad[(i + 1) % 4]!))) / kx;
    const side = Math.min(cfg.side, Math.max(1200, Math.round(inPhoto * 1.5)));
    const s = Math.min(1, side / inPhoto);
    work = await ctx.chrome.scaleJpeg(loaded.jpeg, Math.round(truth.width * s), Math.round(truth.height * s), null);
    const [ux, uy] = [work.width / W, work.height / H];
    W = work.width;
    H = work.height;
    kx = W / truth.width;
    ky = H / truth.height;
    quad = quad.map((p) => ({ x: p.x * ux, y: p.y * uy })) as Quad4;
    gtQuad = truth.quad.map((p) => ({ x: p.x * kx, y: p.y * ky })) as Quad4;
    const est = lib.estimateQuadSize(quad, W, H) as { width: number; height: number };
    const f = side / Math.max(est.width, est.height);
    size = { width: Math.round(est.width * f), height: Math.round(est.height * f) };
  }
  const w2d = makeWorkToDoc(truth, W, H, kx, ky);

  // ---- warp (app: warpPage — skipped for a full-frame quad) ----
  let flat = work;
  let Hw: Mat3 | null = null;
  if (convex) {
    try {
      const [f, ms] = timed(() => lib.warpPerspective(work, quad, size));
      flat = f;
      result.timings.warp = ms;
      Hw = homography(rectQuad(flat.width, flat.height), quad);
    } catch (e) {
      result.errors.push(`warpPerspective: ${errMsg(e)}`);
    }
  }
  result.flat = { width: flat.width, height: flat.height };
  const flatMap = composeMapper(Hw, w2d);
  const [ideal, idealMs] = timed(() => buildIdeal(res, flat.width, flat.height, flatMap));
  result.timings.idealBuild = idealMs;
  result.extra.flatOutsideFrac = ideal.outsideFrac;
  // physical scale of the flat page (px per doc mm, x/y) and aspect error
  if (!spec.segment && !spec.curl) {
    const docMm = res.gt.spec.widthMm / res.gt.spec.heightMm;
    result.extra.aspectErrPct = (100 * (flat.width / flat.height - docMm)) / docMm;
  }
  if (ctx.save) {
    const gi = idealToImg(ideal);
    const f = path.join(outDir, "gt.t.jpg");
    await writeJpeg(ctx, f, resizeToMax(gi, THUMB), 0.82);
    result.thumbs.gt = path.relative(ctx.outDir, f);
    const c = cropFrac(gi, cfg.crop);
    if (c) {
      const fc = path.join(outDir, "gt.c.jpg");
      await writeJpeg(ctx, fc, c, 0.9);
      result.thumbs.gtCrop = path.relative(ctx.outDir, fc);
    }
  }
  const record = async (key: string, label: string, kind: OutputKind, img: Img | null, ms: number | undefined, metrics: Metrics, extra: Partial<OutputRec> = {}) => {
    const rec: OutputRec = { key, label, kind, ms, metrics, ...extra };
    if (img) {
      rec.size = [img.width, img.height];
      const t0 = performance.now();
      Object.assign(rec, await saveOutput(ctx, outDir, key, img, cfg.crop));
      benchTime.save += performance.now() - t0;
    }
    result.outputs.push(rec);
    return rec;
  };
  await record("flat", "warp only", "flat", flat, result.timings.warp, evalFull(flat, ideal, cfg));

  // ---- oracle: warp with the ground-truth quad (separates detection from filtering) ----
  let oracle: Img | null = null;
  let oracleHw: Mat3 | null = null;
  let oracleMap: Mapper | null = null;
  if (!ctx.stored) try {
    oracle = lib.warpPerspective(work, gtQuad);
    oracleHw = homography(rectQuad(oracle!.width, oracle!.height), gtQuad);
    oracleMap = composeMapper(oracleHw, w2d);
    if (!opts.light) {
      const oIdeal = buildIdeal(res, oracle!.width, oracle!.height, oracleMap);
      const fm = cfg.defaultFilter;
      const [o, ms] = timed(() => appPage(lib, oracle!, cfg).image);
      await record(`oracle:${fm}`, `GT corners + ${fm}`, "oracle", o, ms, evalFull(o, oIdeal, cfg));
    }
  } catch (e) {
    result.errors.push(`oracle warp: ${errMsg(e)}`);
  }

  // ---- filters ----
  const filtered = new Map<string, Img>();
  const filters = opts.filters ?? (ctx.stored ? NEEDED[spec.scenario] ?? [] : features.filters);
  for (const f of filters) {
    try {
      const [o, ms] = timed(() => lib.applyFilter(flat, f));
      filtered.set(f, o);
      result.timings[`filter:${f}`] = ms;
      let note: string | undefined;
      if (f === "auto" && typeof lib.chooseAutoFilter === "function") {
        try {
          note = `auto → ${lib.chooseAutoFilter(flat)}`;
          result.extra.autoResolved = lib.chooseAutoFilter(flat);
        } catch {
          /* ignore */
        }
      }
      await record(`filter:${f}`, f, "filter", o, ms, evalFull(o, ideal, cfg), { note });
    } catch (e) {
      await record(`filter:${f}`, f, "filter", null, undefined, {}, { error: errMsg(e) });
    }
  }

  // ---- what the app shows ----
  try {
    let page = flat;
    let pageIdeal = ideal;
    let what = "";
    if (spec.scenario === "passport") {
      // Of an open booklet the app keeps the data page, as it lies.
      const mrz = lib.findMrz(flat);
      const q = mrz ? (lib.passportDataPageQuad(flat, mrz, { refine: true }) as Quad4 | null) : null;
      if (q) {
        page = lib.warpPerspective(flat, q);
        const onFlat = homography(rectQuad(page.width, page.height), q);
        pageIdeal = buildIdeal(res, page.width, page.height, composeMapper(Hw ? mul3(Hw, onFlat) : onFlat, w2d));
        what = "data page, ";
      }
    }
    if (spec.scenario === "book") {
      // The whole spread: thumbs and the shadow of the fold go first. (Split into two pages it is
      // flattened as well: "book:flatten-remove-…", which no longer lies on the ideal page.)
      page = lib.removeGutterShadow(lib.removeFingers(flat));
      what = "removeFingers → removeGutterShadow → ";
    }
    const [a, ms] = timed(() => appPage(lib, page, cfg));
    result.timings.app = ms;
    result.extra.appFixes = a.fixes.join(",") || "none";
    const rec = await record("app", `app: ${what}${a.what}`, "app", a.image, ms, evalFull(a.image, pageIdeal, cfg));
    if (spec.scenario !== "book" && spec.scenario !== "exam" && !opts.light) await readBack(ctx, spec.docId, res.gt.target, flat, [a.image], rec);
    if (page.width === flat.width && page.height === flat.height) filtered.set("app", a.image);
    result.appKey = "app";
  } catch (e) {
    result.errors.push(`app: ${errMsg(e)}`);
  }

  // ---- optional generic functions (picked up when they exist) ----
  const optional = async (name: string, attempts: { sig: string; call: () => unknown }[], kind: OutputKind = "optional") => {
    if (typeof lib[name] !== "function") return null;
    const r = tryCalls(attempts, asImage);
    if (!r.value) {
      await record(`opt:${name}`, name, kind, null, undefined, {}, { error: r.error });
      return null;
    }
    result.timings[`opt:${name}`] = r.ms;
    await record(`opt:${name}`, name, kind, r.value, r.ms, evalFull(r.value, ideal, cfg), { note: r.signature });
    return r.value;
  };
  /** A pre-filter step as the app would chain it: step → the mode's default filter. */
  const chained = async (name: string, img: Img | null) => {
    if (!img) return;
    try {
      const [a, ms] = timed(() => lib.applyFilter(img, cfg.defaultFilter));
      await record(`opt:${name}+${cfg.defaultFilter}`, `${name} + ${cfg.defaultFilter}`, "optional", a, (result.timings[`opt:${name}`] ?? 0) + ms, evalFull(a, ideal, cfg));
    } catch (e) {
      result.errors.push(`${name}+${cfg.defaultFilter}: ${errMsg(e)}`);
    }
  };
  if (!opts.light && !ctx.stored) {
    if (typeof lib.autoFix === "function") {
      try {
        const [fx, ms] = timed(() => lib.autoFix(flat));
        const img = asImage(fx);
        if (!img) throw new Error("autoFix returned no image");
        result.timings["opt:autoFix"] = ms;
        const applied = Array.isArray(fx?.applied) ? (fx.applied as string[]) : [];
        result.extra.autoFixApplied = applied.join(",") || "none";
        await record("opt:autoFix", `autoFix [${applied.join(", ") || "nothing"}]`, "optional", img, ms, evalFull(img, ideal, cfg), { note: "autoFix(flat)" });
        await chained("autoFix", img);
      } catch (e) {
        await record("opt:autoFix", "autoFix", "optional", null, undefined, {}, { error: errMsg(e) });
      }
    }
    await chained("sharpen", await optional("sharpen", [{ sig: "sharpen(flat)", call: () => lib.sharpen(flat) }]));
    if (spec.scenario === "showthrough" || spec.scenario === "contract" || spec.scenario === "customs")
      await chained(
        "removeShowThrough",
        await optional("removeShowThrough", [
          { sig: "removeShowThrough(flat)", call: () => lib.removeShowThrough(flat) },
          { sig: "removeShowThrough(flat,{})", call: () => lib.removeShowThrough(flat, {}) },
        ]),
      );
    if (typeof lib.detectShowThrough === "function" && ["showthrough", "contract", "customs", "screen", "invoice"].includes(spec.scenario)) {
      try {
        const a = lib.detectShowThrough(flat);
        result.extra.showThroughScore = a?.score ?? null;
        result.extra.showThroughGhostFrac = a?.ghostFraction ?? null;
      } catch (e) {
        result.errors.push(`detectShowThrough: ${errMsg(e)}`);
      }
    }
    if (typeof lib.detectMoire === "function") {
      try {
        const [score, ms] = timed(() => lib.detectMoire(flat));
        result.extra.moireScore = typeof score === "number" ? score : null;
        result.timings.detectMoire = ms;
      } catch (e) {
        result.errors.push(`detectMoire: ${errMsg(e)}`);
      }
    }
    if (spec.scenario === "screen" || spec.scenario === "contract")
      await chained(
        "reduceMoire",
        await optional("reduceMoire", [
          { sig: "reduceMoire(flat)", call: () => lib.reduceMoire(flat) },
          { sig: "reduceMoire(flat,{})", call: () => lib.reduceMoire(flat, {}) },
        ]),
      );
  }

  // ---- scenario-specific steps ----
  try {
    if (spec.scenario === "exam") await examSteps(ctx, result, record, flat, flatMap, res);
    if (spec.scenario === "book") await bookSteps(ctx, result, record, flat, flatMap, ideal, res, cfg, truth, filtered, Hw, kx, ky);
    if (spec.scenario === "customs") await customsSteps(ctx, result, record, flat, ideal, cfg, optional);
    if (spec.scenario === "passport" || spec.scenario === "customs" || spec.scenario === "contract")
      await mrzSteps(ctx, result, flat, Hw, truth, kx, ky, res, spec.scenario === "passport");
    if (spec.scenario === "passport")
      await passportCopySteps(ctx, result, outDir, { truth, work, k: [kx, ky], flat, Hw, flatMap, w2d, oracle, oracleHw, oracleMap, filtered, res });
  } catch (e) {
    result.errors.push(`${spec.scenario} steps: ${errMsg(e)}`);
  }
  void docDpi;
  return {
    result,
    mem: { truth, work, k: [kx, ky], flat, Hw, flatMap, w2d, oracle, oracleHw, oracleMap, filtered, res },
  };
}

/** What the offline recognizer makes of the app's page(s), as metrics of `rec`, and of the flat photo they were made from: small print is as hard to read there. */
async function readBack(ctx: Ctx, docId: string, clean: Img, flat: Img, pages: Img[], rec: OutputRec): Promise<void> {
  if (!ctx.reader) return;
  const r = await ctx.reader(docId, clean, pages);
  const photo = await ctx.reader(docId, clean, [flat]);
  rec.metrics.readWrong = r.chars ? r.wrong / r.chars : NaN;
  rec.metrics.readPhoto = photo.chars ? photo.wrong / photo.chars : NaN;
  rec.metrics.readChars = r.chars;
}

type RecordFn = (key: string, label: string, kind: OutputKind, img: Img | null, ms: number | undefined, metrics: Metrics, extra?: Partial<OutputRec>) => Promise<OutputRec>;

// ---------------------------------------------------------------------------------------------
// exam paper
// ---------------------------------------------------------------------------------------------

async function examSteps(ctx: Ctx, result: SceneResult, record: RecordFn, flat: Img, flatMap: Mapper, res: DocResources): Promise<void> {
  const { lib } = ctx;
  const blank = buildIdeal(res, flat.width, flat.height, flatMap, { extra: "blank" });
  const keepred = buildIdeal(res, flat.width, flat.height, flatMap, { extra: "keepred" });
  // library on the raw warped page
  for (const mode of ctx.stored ? [] : (["all", "answers_only"] as const)) {
    try {
      const [r, ms] = timed(() => lib.removeHandwriting(flat, { mode }));
      const img = asImage(r)!;
      result.timings[`removeHandwriting:${mode}`] = ms;
      await record(`hw:${mode}`, `removeHandwriting ${mode} (warp only)`, "mode", img, ms, evalExam(img, mode === "all" ? blank : keepred));
    } catch (e) {
      await record(`hw:${mode}`, `removeHandwriting ${mode}`, "mode", null, undefined, {}, { error: errMsg(e) });
    }
  }
  // The app's blank paper: the network says what is written, the library takes it off.
  const writing = ctx.writing ? await ctx.writing(flat) : null;
  for (const mode of ["all", "answers_only"] as const) {
    try {
      const [a, ms] = timed(() => appPage(lib, flat, CFG.exam!, { keepRed: mode === "answers_only", writing }));
      const rec = await record(`app:exam-${mode}`, `app: ${a.what} (${mode}${writing ? "" : ", without the network"})`, "app", a.image, ms, evalExam(a.image, mode === "all" ? blank : keepred));
      if (mode === "all") await readBack(ctx, result.docId!, res.gt.extra.blank, flat, [a.image], rec);
    } catch (e) {
      await record(`app:exam-${mode}`, `app exam ${mode}`, "app", null, undefined, {}, { error: errMsg(e) });
    }
  }
  result.appKey = "app:exam-all";
  if (typeof lib.cleanExamPaper === "function" && !ctx.stored) {
    // By the rules alone, as on a device that can't run the network.
    const variants: { key: string; label: string; opts: Record<string, unknown>; ideal: Ideal }[] = [
      { key: "exam:clean", label: "cleanExamPaper()", opts: {}, ideal: blank },
      { key: "exam:clean-keepred", label: "cleanExamPaper({keepRed})", opts: { keepRed: true }, ideal: keepred },
      { key: "exam:clean-black", label: "cleanExamPaper({blackInk:'remove'})", opts: { blackInk: "remove" }, ideal: blank },
    ];
    for (const v of variants) {
      try {
        const [r, ms] = timed(() => lib.cleanExamPaper(flat, v.opts));
        const img = asImage(r)!;
        result.timings[v.key] = ms;
        const m = evalExam(img, v.ideal);
        const st = (r as { stats?: { removedFraction?: number } }).stats;
        if (st?.removedFraction !== undefined) m.removedFraction = st.removedFraction;
        await record(v.key, v.label, "optional", img, ms, m);
      } catch (e) {
        await record(v.key, v.label, "optional", null, undefined, {}, { error: errMsg(e) });
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// book
// ---------------------------------------------------------------------------------------------

/** Column of the flat page where the spread's centre (doc u = W/2) lies, per row band. */
function trueGutter(flat: Img, flatMap: Mapper, docW: number): { x: number; pxPerDocPx: number } | null {
  const uv = new Float64Array(2);
  const xs: number[] = [];
  const scales: number[] = [];
  for (const fy of [0.3, 0.5, 0.7]) {
    const y = flat.height * fy;
    let prev: number | null = null;
    for (let x = 0; x < flat.width; x++) {
      if (!flatMap(x + 0.5, y, uv)) {
        prev = null;
        continue;
      }
      const u = uv[0];
      if (prev !== null && (prev - docW / 2) * (u - docW / 2) <= 0 && u !== prev) {
        xs.push(x - 1 + (docW / 2 - prev) / (u - prev) + 0.5);
        scales.push(1 / Math.abs(u - prev));
        break;
      }
      prev = u;
    }
  }
  if (!xs.length) return null;
  return { x: xs.reduce((a, b) => a + b, 0) / xs.length, pxPerDocPx: scales.reduce((a, b) => a + b, 0) / scales.length };
}

async function bookSteps(
  ctx: Ctx,
  result: SceneResult,
  record: RecordFn,
  flat: Img,
  flatMap: Mapper,
  ideal: Ideal,
  res: DocResources,
  cfg: ScenarioCfg,
  truth: SceneTruth,
  filtered: Map<string, Img>,
  Hw: Mat3 | null,
  kx: number,
  ky: number,
): Promise<void> {
  const { lib } = ctx;
  const gt = res.gt;
  // finger regions (scene polygons) → flat-page mask, dilated to include the soft cast shadow
  let fingerMask: Uint8Array | null = null;
  if (truth.fingerPolys?.length) {
    const n = flat.width * flat.height;
    const raw = new Uint8Array(n);
    const polys = truth.fingerPolys;
    const inside = (poly: Pt[], x: number, y: number) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i];
        const b = poly[j];
        if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
      }
      return c;
    };
    for (let y = 0; y < flat.height; y++) {
      for (let x = 0; x < flat.width; x++) {
        const p = Hw ? applyH(Hw, x + 0.5, y + 0.5) : { x: x + 0.5, y: y + 0.5 };
        const sx = p.x / kx;
        const sy = p.y / ky;
        for (const poly of polys) if (inside(poly, sx, sy)) {
          raw[y * flat.width + x] = 1;
          break;
        }
      }
    }
    const r = Math.max(3, Math.round(flat.width * 0.012));
    fingerMask = dilateMask(raw, flat.width, flat.height, r);
    let cnt = 0;
    for (let i = 0; i < n; i++) cnt += fingerMask[i];
    result.extra.fingerAreaFrac = cnt / n;
  }
  const fingerEval = (img: Img): Metrics => {
    if (!fingerMask || img.width !== flat.width || img.height !== flat.height) return {};
    const r = regionResidual(img, ideal, fingerMask);
    return { fingerDiff: r.regionDiff, fingerClean: r.regionClean };
  };
  {
    const fb = fingerEval(flat);
    if (fb.fingerClean !== undefined) {
      result.extra.fingerCleanBefore = fb.fingerClean;
      result.extra.fingerDiffBefore = fb.fingerDiff;
    }
    const fa = filtered.get("auto");
    if (fa) {
      const m = fingerEval(fa);
      if (m.fingerClean !== undefined) result.extra.fingerCleanAuto = m.fingerClean;
    }
  }
  const mmPerDocPx = 25.4 / gt.spec.dpi;
  const tg = trueGutter(flat, flatMap, gt.target.width);
  // reference straightness of the clean pages (resized to the page size we get)
  const halfW = Math.floor(gt.target.width / 2);
  const refL = lineStraightness(resizeImg(cropImg(gt.target, 0, 0, halfW, gt.target.height), Math.round(flat.width / 2), flat.height));
  result.extra.gtStraightRel = refL.straightRel ?? null;
  const before = lineStraightness(flat);
  {
    const refR = lineStraightness(resizeImg(cropImg(gt.target, halfW, 0, gt.target.width - halfW, gt.target.height), Math.round(flat.width / 2), flat.height));
    const p90 = [refL.bowP90, refR.bowP90].filter((v) => v !== undefined && Number.isFinite(v));
    result.extra.gtBowP90 = p90.length ? Math.max(...p90) : null;
  }
  result.extra.gtBow = refL.bow ?? null;
  result.extra.flatBow = before.bow ?? null;
  result.extra.flatBowP90 = before.bowP90 ?? null;
  result.extra.flatStraightRel = before.straightRel ?? null;
  result.extra.flatStraightRmsPx = before.rmsPx ?? null;
  result.extra.flatLines = before.lines ?? 0;
  // fingers
  const valid = ideal.valid;
  result.extra.skinBefore = skinFraction(flat, valid);
  if (typeof lib.detectFingers === "function") {
    try {
      const fd = lib.detectFingers(flat);
      result.extra.fingerBoxes = fd?.boxes?.length ?? 0;
      result.extra.fingersTruth = truth.flags.fingers;
    } catch (e) {
      result.errors.push(`detectFingers: ${errMsg(e)}`);
    }
  }
  let defingered: Img | null = null;
  try {
    const [r, ms] = timed(() => lib.removeFingers(flat));
    defingered = r;
    result.timings.removeFingers = ms;
    const m = evalFull(r, ideal, cfg);
    m.skin = skinFraction(r, valid);
    Object.assign(m, fingerEval(r));
    await record("book:removeFingers", "removeFingers", "mode", r, ms, m);
    result.extra.skinAfterRemoveFingers = m.skin;
    if (m.fingerClean !== undefined) {
      result.extra.fingerCleanAfter = m.fingerClean;
      result.extra.fingerDiffAfter = m.fingerDiff;
    }
    // what the user would get: fingers removed, then the default filter
    try {
      const a = lib.applyFilter(r, "auto");
      const ma = evalFull(a, ideal, cfg);
      Object.assign(ma, fingerEval(a));
      ma.skin = skinFraction(a, valid);
      await record("book:removeFingers+auto", "removeFingers + auto", "mode", a, undefined, ma);
      if (ma.fingerClean !== undefined) result.extra.fingerCleanAfterAuto = ma.fingerClean;
    } catch (e) {
      result.errors.push(`auto after removeFingers: ${errMsg(e)}`);
    }
  } catch (e) {
    result.errors.push(`removeFingers: ${errMsg(e)}`);
  }
  // split (current library + what the app would need)
  try {
    const src = filtered.get("auto") ?? flat;
    let gx = NaN;
    let conf = NaN;
    if (typeof lib.findBookGutter === "function") {
      const g = lib.findBookGutter(flat);
      gx = g.x;
      conf = g.confidence;
    }
    const [halves, ms] = timed(() => lib.splitBookSpread(src, Number.isFinite(gx) ? { gutterX: gx } : {}));
    result.timings.splitBookSpread = ms;
    const [L, R] = halves as [Img, Img];
    const split = L.width;
    result.extra.gutterX = split;
    result.extra.gutterConfidence = conf;
    if (tg) {
      result.extra.gutterTrueX = tg.x;
      result.extra.gutterErrPx = Math.abs(split - tg.x);
      result.extra.gutterErrMm = (Math.abs(split - tg.x) / tg.pxPerDocPx) * mmPerDocPx;
    }
    for (const [name, img, x0] of [
      ["L", L, 0],
      ["R", R, split],
    ] as [string, Img, number][]) {
      const id = buildIdeal(res, img.width, img.height, offsetMapper(flatMap, x0, 0));
      const m = evalFull(img, id, cfg);
      Object.assign(m, prefix(lineStraightness(img), "line_"));
      await record(`book:split${name}`, `splitBookSpread ${name} (auto)`, "mode", img, ms, m);
    }
  } catch (e) {
    result.errors.push(`splitBookSpread: ${errMsg(e)}`);
  }
  // dewarp / flatten (other agent's work; picked up when present)
  if (typeof lib.flattenBookSpread === "function") {
    for (const fingers of ctx.stored ? (["remove"] as const) : (["keep", "remove"] as const)) {
      try {
        const [r, ms] = timed(() => lib.flattenBookSpread(flat, { fingers }));
        const pages = asImages(r);
        result.timings[`flattenBookSpread:${fingers}`] = ms;
        const looks: Img[] = [];
        let i = 0;
        for (const p of pages) {
          const m: Metrics = { ...paperUniformity(p), ...prefix(lineStraightness(p), "line_"), skin: skinFraction(p) };
          await record(`book:flatten-${fingers}-${i}`, `flattenBookSpread{fingers:${fingers}} page ${i + 1}`, "optional", p, i === 0 ? ms : undefined, m);
          // app-ish: auto filter on the flattened page
          try {
            const a = lib.applyFilter(p, "auto");
            looks.push(a);
            await record(`book:flatten-${fingers}-${i}-auto`, `flattenBookSpread{fingers:${fingers}} p${i + 1} + auto`, "optional", a, undefined, {
              ...paperUniformity(a),
              ...prefix(lineStraightness(a), "line_"),
              skin: skinFraction(a),
            });
          } catch (e) {
            result.errors.push(`auto on flattened page: ${errMsg(e)}`);
          }
          i++;
        }
        // What the app keeps of a book are these two pages.
        const app = result.outputs.find((o) => o.key === "app");
        if (fingers === "remove" && app) await readBack(ctx, result.docId!, gt.target, flat, looks, app);
      } catch (e) {
        await record(`book:flatten-${fingers}`, `flattenBookSpread{fingers:${fingers}}`, "optional", null, undefined, {}, { error: errMsg(e) });
      }
    }
  }
  if (typeof lib.dewarpPage === "function" && !ctx.stored) {
    try {
      const gx = result.extra.gutterX as number;
      const halves: [string, Img][] = [
        ["L", cropImg(flat, 0, 0, gx, flat.height)],
        ["R", cropImg(flat, gx, 0, flat.width - gx, flat.height)],
      ];
      for (const [name, h] of halves) {
        const [d, ms] = timed(() => lib.dewarpPage(h));
        const m: Metrics = { ...paperUniformity(d), ...prefix(lineStraightness(d), "line_") };
        await record(`book:dewarp${name}`, `dewarpPage(${name} half)`, "optional", d, ms, m);
      }
    } catch (e) {
      result.errors.push(`dewarpPage: ${errMsg(e)}`);
    }
  }
  void defingered;
}

function dilateMask(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    for (let x = 0; x < w; x++) {
      if (src[y * w + x]) last = x;
      if (x - last <= r) tmp[y * w + x] = 1;
    }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) {
      if (src[y * w + x]) last = x;
      if (last - x <= r) tmp[y * w + x] = 1;
    }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) {
      if (tmp[y * w + x]) last = y;
      if (y - last <= r) out[y * w + x] = 1;
    }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) {
      if (tmp[y * w + x]) last = y;
      if (last - y <= r) out[y * w + x] = 1;
    }
  }
  return out;
}

function prefix(m: Metrics, p: string): Metrics {
  const o: Metrics = {};
  for (const [k, v] of Object.entries(m)) o[p + k] = v;
  return o;
}

// ---------------------------------------------------------------------------------------------
// customs form, MRZ, passport copies
// ---------------------------------------------------------------------------------------------

async function customsSteps(
  ctx: Ctx,
  result: SceneResult,
  record: RecordFn,
  flat: Img,
  ideal: Ideal,
  cfg: ScenarioCfg,
  optional: (name: string, attempts: { sig: string; call: () => unknown }[], kind?: OutputKind) => Promise<Img | null>,
): Promise<void> {
  const { lib } = ctx;
  await optional("cleanCarbonForm", [
    { sig: "cleanCarbonForm(flat)", call: () => lib.cleanCarbonForm(flat) },
    { sig: "cleanCarbonForm(flat,{})", call: () => lib.cleanCarbonForm(flat, {}) },
  ]);
  void record;
  void ideal;
  void cfg;
  void result;
}

/** GT MRZ box in flat-page coordinates (planar scenes). */
function mrzBoxFlat(res: DocResources, truth: SceneTruth, Hw: Mat3 | null, kx: number, ky: number): { x: number; y: number; width: number; height: number } | null {
  const m = res.gt.masks.mrz;
  if (!m || !truth.H) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let y = 0; y < m.height; y++) {
    for (let x = 0; x < m.width; x++) {
      if (m.data[y * m.width + x] < 128) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (!Number.isFinite(x0)) return null;
  const toFlat = (u: number, v: number): Pt => {
    const s = applyH(truth.H!, u, v);
    const w = { x: s.x * kx, y: s.y * ky };
    return Hw ? applyH(inv3(Hw), w.x, w.y) : w;
  };
  const pts = [toFlat(x0, y0), toFlat(x1 + 1, y0), toFlat(x1 + 1, y1 + 1), toFlat(x0, y1 + 1)];
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

function rectIoU(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): number {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const I = ix * iy;
  return I / Math.max(1e-9, a.width * a.height + b.width * b.height - I);
}

async function mrzSteps(ctx: Ctx, result: SceneResult, flat: Img, Hw: Mat3 | null, truth: SceneTruth, kx: number, ky: number, res: DocResources, expect: boolean): Promise<void> {
  const { lib } = ctx;
  if (typeof lib.findMrz !== "function") return;
  const r = tryCalls(
    [
      { sig: "findMrz(flat)", call: () => lib.findMrz(flat) },
      { sig: "findMrz(flat,{})", call: () => lib.findMrz(flat, {}) },
    ],
    (x) => (x === undefined ? null : { v: x }),
  );
  if (r.error && !r.value) {
    result.extra.mrzError = r.error;
    return;
  }
  const raw = r.value?.v ?? null;
  result.timings.findMrz = r.ms;
  const rect = asRect(raw);
  result.extra.mrzFound = !!rect;
  result.extra.mrzExpected = expect;
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    if (typeof o.format === "string" || o.format === null) result.extra.mrzFormat = (o.format as string | null) ?? "null";
    if (typeof o.confidence === "number") result.extra.mrzConfidence = o.confidence;
    if (typeof o.rotation === "number") result.extra.mrzRotation = o.rotation;
    if (Array.isArray(o.lines)) result.extra.mrzLineCount = o.lines.length;
  }
  if (expect) {
    const gtBox = mrzBoxFlat(res, truth, Hw, kx, ky);
    if (gtBox && rect) result.extra.mrzIoU = rectIoU(gtBox, rect);
    const lines = asLines(raw);
    const want = (res.gt.spec.meta?.mrz as string[] | undefined) ?? null;
    if (lines && want) {
      let ok = 0;
      let tot = 0;
      for (let i = 0; i < want.length; i++) {
        const a = want[i];
        const b = (lines[i] ?? "").replace(/\s/g, "");
        for (let j = 0; j < a.length; j++) {
          tot++;
          if (b[j] === a[j]) ok++;
        }
      }
      result.extra.mrzCharAcc = ok / Math.max(1, tot);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// 1:1 copies (ID card: layoutIdCard / layoutCopies; passport: layoutCopies)
// ---------------------------------------------------------------------------------------------

export const ID1_MM: [number, number] = [85.6, 53.98];

interface RectLike2 {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How a source image was put on a copy page. */
interface Placement {
  toPage: (f: Pt) => Pt;
  toFlat: (x: number, y: number) => Pt;
  /** The true-size frame (where the document must be, exactly). */
  frame: RectLike2;
}

function coverCrop(img: { width: number; height: number }, r: { width: number; height: number }): { sx: number; sy: number; sw: number; sh: number } {
  const target = r.width / r.height;
  let sw = img.width;
  let sh = img.height;
  if (sw / sh > target) sw = sh * target;
  else sh = sw / target;
  return { sx: (img.width - sw) / 2, sy: (img.height - sh) / 2, sw, sh };
}

/** layoutIdCard: centre-crop ("cover") into the card rect. */
function coverPlacement(img: { width: number; height: number }, rect: RectLike2): Placement {
  const cc = coverCrop(img, rect);
  return {
    toPage: (f) => ({ x: rect.x + ((f.x - cc.sx) * rect.width) / cc.sw, y: rect.y + ((f.y - cc.sy) * rect.height) / cc.sh }),
    toFlat: (x, y) => ({ x: cc.sx + ((x - rect.x) * cc.sw) / rect.width, y: cc.sy + ((y - rect.y) * cc.sh) / rect.height }),
    frame: rect,
  };
}

/** layoutCopies: whole image stretched (or fitted) into dst inside the true-size frame. */
function boxPlacement(img: { width: number; height: number }, dst: RectLike2, frame: RectLike2): Placement {
  return {
    toPage: (f) => ({ x: dst.x + (f.x * dst.width) / img.width, y: dst.y + (f.y * dst.height) / img.height }),
    toFlat: (x, y) => ({ x: ((x - dst.x) * img.width) / dst.width, y: ((y - dst.y) * img.height) / dst.height }),
    frame,
  };
}

/** Printed size of the true document on the copy, corner displacement vs the frame, image quality. */
function measurePlacement(page: Img, pl: Placement, mem: SceneMem, Hw: Mat3 | null, dpi: number, nominal: [number, number], cfg: EvalCfg, name: string): Metrics {
  const gt = mem.res.gt;
  const Wd = gt.target.width;
  const Hd = gt.target.height;
  const HwInv = Hw ? inv3(Hw) : null;
  const toPage = (u: number, v: number): Pt => {
    const sc = applyH(mem.truth.H!, u, v);
    const w = { x: sc.x * mem.k[0], y: sc.y * mem.k[1] };
    return pl.toPage(HwInv ? applyH(HwInv, w.x, w.y) : w);
  };
  const q = [toPage(0, 0), toPage(Wd, 0), toPage(Wd, Hd), toPage(0, Hd)];
  const mmPx = 25.4 / dpi;
  const wMm = ((dist(q[0], q[1]) + dist(q[3], q[2])) / 2) * mmPx;
  const hMm = ((dist(q[0], q[3]) + dist(q[1], q[2])) / 2) * mmPx;
  const r = pl.frame;
  const rc = [
    { x: r.x, y: r.y },
    { x: r.x + r.width, y: r.y },
    { x: r.x + r.width, y: r.y + r.height },
    { x: r.x, y: r.y + r.height },
  ];
  const m: Metrics = {};
  m[`${name}WidthMm`] = wMm;
  m[`${name}HeightMm`] = hMm;
  m[`${name}SizeErrMm`] = Math.max(Math.abs(wMm - nominal[0]), Math.abs(hMm - nominal[1]));
  m[`${name}CornerErrMm`] = Math.max(...q.map((p, i) => dist(p, rc[i]))) * mmPx;
  const x0 = Math.max(0, Math.round(r.x));
  const y0 = Math.max(0, Math.round(r.y));
  const sub = cropImg(page, x0, y0, Math.min(page.width - x0, Math.round(r.width)), Math.min(page.height - y0, Math.round(r.height)));
  const fm = composeMapper(Hw, mem.w2d);
  const map: Mapper = (x, y, uv) => {
    const f = pl.toFlat(x0 + x, y0 + y);
    return fm(f.x, f.y, uv);
  };
  const idl = buildIdeal(mem.res, sub.width, sub.height, map);
  const em = evalImage(sub, idl, cfg);
  for (const k of ["ssim", "textContrastRatio", "textShape", "textDark", "stampRetention", "stampHueErr", "edgeRatio", "mrzContrastRatio", "mrzShape"])
    if (em[k] !== undefined) m[`${name}_${k}`] = em[k];
  m[`${name}OutsideFrac`] = idl.outsideFrac;
  return m;
}

/** layoutCopies result → per item placement (stretch vs fit replicates the library's rule). */
function copiesPlacements(r: { pages: Img[]; placements: { item: number; page: number; rect: RectLike2; rotated: boolean }[]; warnings: { item: number; code: string }[] }, imgs: Img[], tol = 0.04): (Placement & { page: number; rotated: boolean })[] {
  return r.placements.map((p) => {
    const img = imgs[p.item];
    const rect = p.rect;
    const aspect = p.rotated ? img.height / img.width : img.width / img.height;
    const mismatch = Math.abs(aspect / (rect.width / rect.height) - 1);
    let dst = rect;
    if (mismatch > tol) {
      const iw = p.rotated ? img.height : img.width;
      const ih = p.rotated ? img.width : img.height;
      const s = Math.min(rect.width / iw, rect.height / ih);
      const w = Math.max(1, Math.round(iw * s));
      const h = Math.max(1, Math.round(ih * s));
      dst = { x: rect.x + Math.floor((rect.width - w) / 2), y: rect.y + Math.floor((rect.height - h) / 2), width: w, height: h };
    }
    return { ...boxPlacement(img, dst, rect), page: p.page, rotated: p.rotated };
  });
}

async function passportCopySteps(ctx: Ctx, result: SceneResult, outDir: string, mem: SceneMem): Promise<void> {
  const { lib } = ctx;
  if (typeof lib.layoutCopies !== "function") return;
  const variants: { key: string; label: string; img: Img; Hw: Mat3 | null; kind: OutputKind }[] = [
    { key: "copies:passport", label: "color page → layoutCopies(passport, A4)", img: mem.filtered.get("color") ?? mem.flat, Hw: mem.Hw, kind: "optional" },
  ];
  if (mem.oracle) variants.push({ key: "oracle:copies-passport", label: "GT corners + color → layoutCopies(passport)", img: safeFilter(ctx, mem.oracle, "color"), Hw: mem.oracleHw, kind: "oracle" });
  for (const v of variants) {
    try {
      const [r, ms] = timed(() => lib.layoutCopies([{ image: v.img, sizeId: "passport" }], { paper: "A4", dpi: 300 }));
      const pls = copiesPlacements(r, [v.img]);
      const page = r.pages[pls[0].page] as Img;
      const m = measurePlacement(page, pls[0], mem, v.Hw, 300, [125, 88], CFG.passport.eval, "doc");
      m.worstErrMm = Math.max(m.docSizeErrMm, m.docCornerErrMm);
      m.warnings = r.warnings.length;
      await record(ctx, result, outDir, v.key, v.label, v.kind, page, ms, m, r.warnings.map((w: { code: string }) => w.code).join(",") || undefined);
    } catch (e) {
      result.outputs.push({ key: v.key, label: v.label, kind: v.kind, metrics: {}, error: errMsg(e) });
    }
  }
}

// ---------------------------------------------------------------------------------------------
// ID card group: front + back → A4 1:1 copy (app: layoutIdCard(front, back, {paper, dpi: 200}))
// ---------------------------------------------------------------------------------------------

export async function runIdGroup(ctx: Ctx, variant: string, front: SceneRun, back: SceneRun): Promise<SceneResult> {
  const { lib, features } = ctx;
  const id = `idcard-copy-${variant}`;
  const outDir = path.join(ctx.outDir, "results", id);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const result: SceneResult = {
    kind: "group",
    id,
    scenario: "idcard",
    variant,
    docId: "idcard-front+back",
    appMode: "id_card → tools/id-card",
    defaultFilter: "color",
    outputs: [],
    extra: {},
    timings: {},
    thumbs: {},
    errors: [],
  };
  if (!front.mem || !back.mem) {
    result.errors.push("missing side");
    return result;
  }
  const sides = [front.mem, back.mem];
  // card side classification (other agent's work)
  if (typeof lib.classifyCardSide === "function") {
    try {
      const f = lib.classifyCardSide(pickFiltered(front.mem, "color")!.img);
      const b = lib.classifyCardSide(pickFiltered(back.mem, "color")!.img);
      result.extra.frontSide = f.side;
      result.extra.backSide = b.side;
      result.extra.sideCorrect = f.side === "front" && b.side === "back";
    } catch (e) {
      result.errors.push(`classifyCardSide: ${errMsg(e)}`);
    }
  }
  const variants: { key: string; label: string; dpi: number; pick: (m: SceneMem) => { img: Img; Hw: Mat3 | null } | null; kind: OutputKind; lib: "idcard" | "copies"; filter?: string }[] = [
    { key: "app:layout", label: "app: its two pages → layoutIdCard A4 @300 dpi", dpi: 300, pick: (m) => pickFiltered(m, "app"), kind: "app", lib: "idcard" },
    { key: "layout300", label: "color → layoutIdCard A4 @300 dpi", dpi: 300, pick: (m) => pickFiltered(m, "color"), kind: "mode", lib: "idcard" },
  ];
  if (features.filters.includes("photocopy"))
    variants.push({ key: "layout300-photocopy", label: "photocopy → layoutIdCard @300 (复印件)", dpi: 300, pick: (m) => pickFiltered(m, "photocopy"), kind: "mode", lib: "idcard" });
  variants.push({
    key: "oracle:layout300",
    label: "GT corners + color → layoutIdCard @300",
    dpi: 300,
    pick: (m) => (m.oracle ? { img: safeFilter(ctx, m.oracle, "color"), Hw: m.oracleHw } : null),
    kind: "oracle",
    lib: "idcard",
  });
  if (typeof lib.layoutCopies === "function") {
    variants.push({ key: "copies:id1", label: "color → layoutCopies(id1 ×2) @300", dpi: 300, pick: (m) => pickFiltered(m, "color"), kind: "optional", lib: "copies" });
    if (features.filters.includes("photocopy"))
      variants.push({ key: "copies:id1-photocopy", label: "layoutCopies(id1, filter: photocopy) (复印件)", dpi: 300, pick: (m) => pickFiltered(m, "color"), kind: "optional", lib: "copies", filter: "photocopy" });
  }
  for (const v of variants) {
    try {
      const picks = sides.map(v.pick);
      if (!picks[0] || !picks[1]) continue;
      let page: Img;
      let ms: number;
      let pls: Placement[];
      let note: string | undefined;
      if (v.lib === "idcard") {
        [page, ms] = timed(() => lib.layoutIdCard(picks[0]!.img, picks[1]!.img, { paper: "A4", dpi: v.dpi }));
        const layout = lib.computeIdCardLayout("A4", {
          dpi: v.dpi,
          hasBack: true,
          frontPortrait: picks[0]!.img.height > picks[0]!.img.width,
          backPortrait: picks[1]!.img.height > picks[1]!.img.width,
        });
        pls = [coverPlacement(picks[0]!.img, layout.front), coverPlacement(picks[1]!.img, layout.back)];
      } else {
        const imgs = [picks[0]!.img, picks[1]!.img];
        const filt = v.filter ? (im: Img) => lib.applyFilter(im, v.filter) : undefined;
        const [r, t] = timed(() =>
          lib.layoutCopies(
            imgs.map((image) => ({ image, sizeId: "id1" })),
            { paper: "A4", dpi: v.dpi, ...(filt ? { filter: filt } : {}) },
          ),
        );
        ms = t;
        const cp = copiesPlacements(r, imgs);
        page = r.pages[cp[0].page];
        pls = cp;
        note = r.warnings.map((w: { code: string }) => w.code).join(",") || undefined;
      }
      const m: Metrics = {};
      let worst = 0;
      for (let s = 0; s < 2; s++) {
        const name = s === 0 ? "front" : "back";
        const mm = measurePlacement(page, pls[s], sides[s], picks[s]!.Hw, v.dpi, ID1_MM, CFG.idcard.eval, name);
        Object.assign(m, mm);
        worst = Math.max(worst, mm[`${name}SizeErrMm`], mm[`${name}CornerErrMm`]);
      }
      m.worstErrMm = worst;
      await record(ctx, result, outDir, v.key, v.label, v.kind, page, ms, m, note, frameCrop(page, pls[0].frame, v.dpi));
    } catch (e) {
      result.outputs.push({ key: v.key, label: v.label, kind: v.kind, metrics: {}, error: errMsg(e) });
    }
  }
  return result;
}

function safeFilter(ctx: Ctx, img: Img, mode: string): Img {
  try {
    return ctx.lib.applyFilter(img, mode);
  } catch {
    return img;
  }
}

function pickFiltered(m: SceneMem, mode: string): { img: Img; Hw: Mat3 | null } | null {
  const img = m.filtered.get(mode);
  return img ? { img, Hw: m.Hw } : { img: m.flat, Hw: m.Hw };
}

/**
 * The printed card with its true-size frame: the page around where an 85.6 × 53.98 mm card must
 * be (5 mm margin), the exact frame drawn in green — a 1:1 copy fills it edge to edge.
 */
function frameCrop(page: Img, frame: { x: number; y: number; width: number; height: number }, dpi: number): Img {
  const pad = Math.round((5 / 25.4) * dpi);
  const x0 = Math.max(0, Math.floor(frame.x - pad));
  const y0 = Math.max(0, Math.floor(frame.y - pad));
  const c = cropImg(page, x0, y0, frame.width + 2 * pad, frame.height + 2 * pad);
  const f = [
    { x: frame.x - x0, y: frame.y - y0 },
    { x: frame.x - x0 + frame.width, y: frame.y - y0 },
    { x: frame.x - x0 + frame.width, y: frame.y - y0 + frame.height },
    { x: frame.x - x0, y: frame.y - y0 + frame.height },
  ];
  drawPoly(c, f, [0, 170, 60], Math.max(1, Math.round(dpi / 150)));
  return resizeToMax(c, 452);
}

async function record(
  ctx: Ctx,
  result: SceneResult,
  outDir: string,
  key: string,
  label: string,
  kind: OutputKind,
  img: Img,
  ms: number | undefined,
  metrics: Metrics,
  note?: string,
  crop?: Img,
): Promise<void> {
  const rec: OutputRec = { key, label, kind, ms, metrics, size: [img.width, img.height], note };
  Object.assign(rec, await saveOutput(ctx, outDir, key, img, null));
  if (crop && ctx.save) {
    const base = path.join(outDir, safeName(key));
    await writeJpeg(ctx, base + ".c.jpg", crop, 0.9);
    rec.crop = path.relative(ctx.outDir, base + ".c.jpg");
  }
  result.outputs.push(rec);
}

// ---------------------------------------------------------------------------------------------
// receipt: 3 overlapping shots → stitchVerticalDetailed
// ---------------------------------------------------------------------------------------------

export async function runStitchGroup(ctx: Ctx, segs: SceneRun[]): Promise<SceneResult> {
  const { lib } = ctx;
  const id = "receipt-stitch";
  const outDir = path.join(ctx.outDir, "results", id);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const result: SceneResult = {
    kind: "group",
    id,
    scenario: "receipt",
    variant: "stitch",
    docId: "receipt",
    appMode: "receipt (stitching is not wired in the app yet)",
    defaultFilter: "bw",
    outputs: [],
    extra: {},
    timings: {},
    thumbs: {},
    errors: [],
  };
  const mems = segs.map((s) => s.mem).filter((m): m is SceneMem => !!m);
  if (mems.length !== segs.length) {
    result.errors.push("missing segment");
    return result;
  }
  const res = mems[0].res;
  const mmPerDocPx = 25.4 / res.gt.spec.dpi;
  const Hd = res.gt.target.height;
  const cfg = CFG.receipt;
  const variants: { key: string; label: string; kind: OutputKind; imgs: Img[]; maps: Mapper[] }[] = [
    { key: "stitch:color", label: "detected corners → stitchVertical (colour)", kind: "mode", imgs: mems.map((m) => m.flat), maps: mems.map((m) => m.flatMap) },
    {
      key: "app:stitch-bw",
      label: "detected corners → bw → stitchVertical",
      kind: "app",
      imgs: mems.map((m) => m.filtered.get("bw") ?? m.flat),
      maps: mems.map((m) => m.flatMap),
    },
  ];
  if (mems.every((m) => m.oracle && m.oracleMap))
    variants.push({ key: "oracle:stitch", label: "GT corners → stitchVertical (colour)", kind: "oracle", imgs: mems.map((m) => m.oracle!), maps: mems.map((m) => m.oracleMap!) });
  // Ideal input for the stitcher: every segment warped from an exact document rectangle at the
  // same scale (10.5 px/mm) — isolates the overlap matching from per-shot scale / aspect errors.
  try {
    const exact = mems.map((m) => {
      const t = m.truth;
      const Hinv = inv3(t.H!);
      const dq = t.quad.map((p) => applyH(Hinv, p.x, p.y));
      const a = Math.max(0, Math.max(dq[0].y, dq[1].y) + 2);
      const b = Math.min(m.res.gt.target.height, Math.min(dq[2].y, dq[3].y) - 2);
      const Wd = m.res.gt.target.width;
      const docPxPerMm = m.res.gt.spec.dpi / 25.4;
      const outW = Math.round((Wd / docPxPerMm) * 10.5);
      const outH = Math.round(((b - a) / docPxPerMm) * 10.5);
      const quad = [
        [0, a],
        [Wd, a],
        [Wd, b],
        [0, b],
      ].map(([u, v]) => {
        const sp = applyH(t.H!, u, v);
        return { x: sp.x * m.k[0], y: sp.y * m.k[1] };
      }) as Quad4;
      const img = lib.warpPerspective(m.work, quad, { width: outW, height: outH }) as Img;
      const Hx = homography(rectQuad(outW, outH), quad);
      return { img, map: composeMapper(Hx, m.w2d) };
    });
    variants.push({ key: "oracle:stitch-exact", label: "exact same-scale strips → stitchVertical", kind: "oracle", imgs: exact.map((e) => e.img), maps: exact.map((e) => e.map) });
  } catch (e) {
    result.errors.push(`exact strips: ${errMsg(e)}`);
  }
  for (const v of variants) {
    try {
      const [r, ms] = timed(() => lib.stitchVerticalDetailed(v.imgs));
      const out: Img = r.image;
      const overlaps: number[] = r.overlaps;
      const W = v.imgs[0].width;
      type Placement = { top: number; rows: number; srcTop: number; srcStep: number; srcStepX: number; blend?: number; align?: number[] };
      const pl: Placement[] | undefined = r.placements;
      let map: Mapper;
      let seamRows: number[];
      if (pl?.length === v.imgs.length) {
        // the library reports where every output row came from (own map, eased from the seam
        // alignment over `blend` rows)
        const ease = (t: number) => {
          const c = Math.min(1, Math.max(0, t));
          return c * c * (3 - 2 * c);
        };
        const segAt = (y: number) => {
          let i = 0;
          while (i + 1 < pl.length && y >= pl[i + 1].top) i++;
          return i;
        };
        map = (x, y, uv) => {
          const i = segAt(Math.floor(y));
          const p = pl[i];
          let sx = x * p.srcStepX;
          let sy = p.srcTop + (y - p.top) * p.srcStep;
          const rr = y - p.top;
          if (p.align && p.blend && rr < p.blend) {
            const A = p.align;
            const den = A[6] * x + A[7] * y + A[8];
            const hx = (A[0] * x + A[1] * y + A[2]) / den;
            const hy = (A[3] * x + A[4] * y + A[5]) / den;
            const w = rr <= 0 ? 0 : ease(rr / p.blend);
            sx = hx + (sx - hx) * w;
            sy = hy + (sy - hy) * w;
          }
          return v.maps[i](sx, sy, uv);
        };
        seamRows = pl.slice(1).map((p) => p.top);
      } else {
        // older library: segments resized to the first width and joined at the overlap middle
        const scale = v.imgs.map((im) => W / im.width);
        const hs = v.imgs.map((im, i) => (im.width === W ? im.height : Math.max(1, Math.round(im.height * scale[i]))));
        const starts = hs.map((_, i) => (i === 0 ? 0 : Math.floor(overlaps[i - 1] / 2)));
        const ends = hs.map((h, i) => (i === hs.length - 1 ? h : h - (overlaps[i] - Math.floor(overlaps[i] / 2))));
        const rowStart: number[] = [];
        let acc = 0;
        for (let i = 0; i < hs.length; i++) {
          rowStart.push(acc);
          acc += Math.max(0, ends[i] - starts[i]);
        }
        const segOf = (y: number) => {
          let i = 0;
          while (i + 1 < hs.length && y >= rowStart[i + 1]) i++;
          return i;
        };
        map = (x, y, uv) => {
          const i = segOf(Math.floor(y));
          const ly = starts[i] + (y - rowStart[i]);
          // resized segment coords → original segment coords
          const sx = x / scale[i];
          const sy = (ly * v.imgs[i].height) / hs[i];
          return v.maps[i](sx, sy, uv);
        };
        seamRows = rowStart.slice(1);
      }
      const idl = buildIdeal(res, out.width, out.height, map);
      const m = evalFull(out, idl, cfg);
      // seams: doc v continuity across each join (centre column)
      const uv = new Float64Array(2);
      const vAt = (y: number) => (map(W / 2, y, uv) ? uv[1] : NaN);
      const nSeams = seamRows.length;
      for (let i = 0; i < nSeams; i++) {
        const yb = seamRows[i];
        const va = vAt(yb - 0.5);
        const vb = vAt(yb + 0.5);
        const dv = vAt(yb - 0.5) - vAt(yb - 1.5);
        m[`seam${i + 1}ErrMm`] = (vb - va - dv) * mmPerDocPx;
        m[`seam${i + 1}Overlap`] = overlaps[i];
        m[`seam${i + 1}Score`] = r.scores[i];
        if (r.seams?.[i]) {
          m[`seam${i + 1}Conf`] = r.seams[i].confidence;
          m[`seam${i + 1}Scale`] = r.seams[i].scale;
        }
      }
      if (typeof r.ok === "boolean") m.stitchOk = r.ok ? 1 : 0;
      const vTop = vAt(0.5);
      const vBot = vAt(out.height - 0.5);
      m.coverTopMm = vTop * mmPerDocPx;
      m.coverBottomMm = (Hd - vBot) * mmPerDocPx;
      m.maxSeamErrMm = Math.max(...Array.from({ length: nSeams }, (_, i) => Math.abs(m[`seam${i + 1}ErrMm`] ?? 0)));
      // detail: the worst seam (±0.45 × width rows around the join, seam row marked by side ticks)
      let worstSeam = 0;
      for (let i = 1; i < nSeams; i++) if (Math.abs(m[`seam${i + 1}ErrMm`] ?? 0) > Math.abs(m[`seam${worstSeam + 1}ErrMm`] ?? 0)) worstSeam = i;
      const ys = seamRows[worstSeam] ?? 0;
      const half = Math.round(0.45 * W);
      const c = cropImg(out, 0, ys - half, W, 2 * half);
      const yy = Math.min(c.height - 1, ys - Math.max(0, ys - half));
      drawPoly(c, [{ x: 0, y: yy }, { x: Math.round(W * 0.04), y: yy }], [230, 40, 40], 2);
      drawPoly(c, [{ x: W - 1 - Math.round(W * 0.04), y: yy }, { x: W - 1, y: yy }], [230, 40, 40], 2);
      await record(ctx, result, outDir, v.key, v.label, v.kind, out, ms, m, undefined, resizeToMax(c, 452));
    } catch (e) {
      result.outputs.push({ key: v.key, label: v.label, kind: v.kind, metrics: {}, error: errMsg(e) });
    }
  }
  return result;
}
