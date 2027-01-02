/**
 * Freedomscan scan-quality bench: phone photo → clean scan, scenario by scenario.
 *
 *   pnpm --filter @freedomscan/imaging bench              full run (≈ 10 min first time, scenes cached)
 *   node bench/run.ts --quick                             medium variants only, no resolution sweep
 *   node bench/run.ts --only exam,book                    scenarios or scene ids (substring match)
 *   node bench/run.ts --report                            re-grade + re-render from out/results.json
 *   node bench/run.ts --no-save                           metrics only (no output images / sheets)
 *   node bench/run.ts --no-sweep | --sweep                skip / force the 1600/2400/3200 timing sweep
 *   node bench/run.ts --max-side 2400                     working resolution (app: 1600)
 *   node bench/run.ts --stored                            only the pages the app keeps, at their size (2400 / 3200);
 *                                                         results in out/stored/
 *   node bench/run.ts --only idcard --merge               re-run some scenes, keep the rest of out/results.json
 *   node bench/run.ts --report --doc-sheets <dir>              curated sheets (docs/qa/scan-bench-2026-12-22.md has older ones)
 *   node bench/run.ts --sweep-only                        only the 1600/2400/3200 sweep (+ resolution sheet),
 *                                                         merged into the existing out/results.json
 *
 * Needs Google Chrome installed (driven headless through playwright-core, channel "chrome").
 * See bench/README.md for the metrics and thresholds.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { detectFeatures, type Lib } from "./lib/adapters.ts";
import { Chrome } from "./lib/browser.ts";
import { allDocs } from "./lib/docs/index.ts";
import { type GroundTruth, renderGroundTruth } from "./lib/gt.ts";
import { buildIdeal } from "./lib/metrics.ts";
import {
  benchTime,
  captureImage,
  CFG,
  type Ctx,
  loadScene,
  makeWorkToDoc,
  resources,
  runIdGroup,
  runScene,
  runStitchGroup,
  type SceneResult,
  type SceneRun,
} from "./lib/pipeline.ts";
import { pageReader } from "./lib/reading.ts";
import { type BenchData, contactSheet, gradeAll, renderHtml, summaryMarkdown, type SweepRow } from "./lib/report.ts";
import { sceneSpecs } from "./lib/scenarios.ts";
import { homography, rectQuad, type Pt } from "./lib/geometry.ts";
import type { SceneSpec } from "./lib/scene.ts";
import type { Img } from "./lib/img.ts";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(HERE, "out");
const SRC = path.resolve(HERE, "../src");

const args = process.argv.slice(2);
const flag = (f: string) => args.includes(f);
const opt = (f: string) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : undefined;
};
const quick = flag("--quick");
const save = !flag("--no-save");
const only = opt("--only")?.split(",").map((s) => s.trim()).filter(Boolean);
const maxSide = Number(opt("--max-side") ?? 1600);
const stored = flag("--stored");
/** Where the results go; documents, photos and networks are shared. */
const TO = stored ? path.join(OUT, "stored") : OUT;
const doSweep = flag("--sweep") || (!quick && !flag("--no-sweep") && !only && !stored);

function log(s: string) {
  process.stdout.write(`${new Date().toISOString().slice(11, 19)} ${s}\n`);
}

/** index.ts exports + anything exported by src modules but not (yet) re-exported by index.ts. */
async function loadLib(): Promise<{ lib: Lib; moduleOnly: string[]; notes: string[] }> {
  const notes: string[] = [];
  const index = await import(pathToFileURL(path.join(SRC, "index.ts")).href);
  const lib: Lib = { ...index };
  const moduleOnly: string[] = [];
  for (const f of fs.readdirSync(SRC).sort()) {
    if (!f.endsWith(".ts") || f === "index.ts" || f.endsWith(".test.ts") || f.endsWith(".d.ts")) continue;
    try {
      const m = await import(pathToFileURL(path.join(SRC, f)).href);
      for (const [k, v] of Object.entries(m)) {
        if (k in lib) continue;
        lib[k] = v;
        moduleOnly.push(`${k} (src/${f})`);
      }
    } catch (e) {
      notes.push(`import src/${f} failed: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  return { lib, moduleOnly, notes };
}

/** The app's own network for exam papers. It belongs to `packages/vision`, which needs this package: hence no import on top. */
async function writingNetwork(lib: Lib): Promise<Ctx["writing"]> {
  try {
    const vision = path.resolve(HERE, "../../vision/src");
    const { nodeRuntime } = await import(pathToFileURL(path.join(vision, "node.ts")).href);
    const { findHandwriting, HANDWRITING_SIDE } = await import(pathToFileURL(path.join(vision, "handwriting.ts")).href);
    const runtime = nodeRuntime({ models: vision, out: path.join(OUT, "net") });
    return (page) => findHandwriting(runtime, lib.withReadableLetters(lib.inkPlane(page, HANDWRITING_SIDE)));
  } catch {
    return null;
  }
}

/** Curated contact sheets, as in docs/qa/scan-bench-2026-12-22.md (fewer outputs, chosen 1:1 crops). */
const DOC_SHEETS: { id: string; name: string; keys: string[]; crops: string[] }[] = [
  { id: "screen-easy", name: "02-screen-moire", keys: ["flat", "app", "filter:auto", "filter:color", "opt:reduceMoire+auto"], crops: ["app"] },
  { id: "exam-medium", name: "03-exam", keys: ["flat", "filter:auto", "app:exam-all", "app:exam-answers_only", "exam:clean"], crops: ["app:exam-all"] },
  { id: "idcard-copy-medium", name: "04-idcard-copy", keys: ["app:layout", "layout300-photocopy", "oracle:layout300", "copies:id1"], crops: ["app:layout", "oracle:layout300"] },
  { id: "contract-hard", name: "05-detect-white-table", keys: ["flat", "filter:auto", "oracle:auto"], crops: ["oracle:auto"] },
  { id: "receipt-stitch", name: "06-receipt-stitch", keys: ["stitch:color", "app:stitch-bw", "oracle:stitch", "oracle:stitch-exact"], crops: ["app:stitch-bw", "oracle:stitch-exact"] },
  { id: "book-medium", name: "07-book", keys: ["flat", "filter:auto", "book:removeFingers+auto", "book:splitL", "book:flatten-remove-0-auto", "book:flatten-remove-1-auto"], crops: ["book:flatten-remove-0-auto"] },
  { id: "customs-hard", name: "08-customs-carbon", keys: ["flat", "app", "filter:auto", "filter:color", "oracle:auto"], crops: ["app"] },
  { id: "passport-medium", name: "09-passport", keys: ["flat", "app", "filter:bw", "copies:passport", "oracle:copies-passport", "oracle:color"], crops: ["app"] },
  { id: "showthrough-medium", name: "10-showthrough", keys: ["flat", "app", "filter:auto", "filter:color", "opt:removeShowThrough"], crops: ["app"] },
  { id: "idcard-front-hard", name: "11-idcard-glare", keys: ["flat", "app", "filter:color", "filter:photocopy", "oracle:color"], crops: ["app"] },
  { id: "notes-medium", name: "12-notes-ink", keys: ["flat", "app", "filter:color", "filter:photocopy"], crops: ["app"] },
];

async function docSheets(chrome: Chrome, data: BenchData, grades: ReturnType<typeof gradeAll>, dest: string): Promise<void> {
  fs.mkdirSync(dest, { recursive: true });
  for (const d of DOC_SHEETS) {
    const r = data.results.find((x) => x.id === d.id);
    if (!r) continue;
    const file = await contactSheet(chrome, data, grades, r, TO, d.keys, d.crops, `doc-${d.name}`);
    if (file) fs.copyFileSync(file, path.join(dest, `${d.name}.jpg`));
  }
  const res = path.join(OUT, "sheets", "resolution.jpg");
  if (fs.existsSync(res)) fs.copyFileSync(res, path.join(dest, "01-resolution.jpg"));
  log(`doc sheets → ${dest}`);
}

function writeReports(data: BenchData) {
  const grades = gradeAll(data);
  fs.writeFileSync(path.join(TO, "results.json"), JSON.stringify({ ...data, grades }, null, 1));
  fs.writeFileSync(path.join(TO, "report.html"), renderHtml(data, grades, TO));
  fs.writeFileSync(path.join(TO, "summary.md"), summaryMarkdown(data, grades));
  return grades;
}

/** Doc regions (fractions of the page) with the smallest print, for the resolution comparison. */
const RES_CROP: Record<string, [number, number, number, number]> = {
  contract: [0.11, 0.31, 0.5, 0.085],
  invoice: [0.04, 0.2, 0.52, 0.14],
  exam: [0.04, 0.24, 0.45, 0.1],
};
const RES_PX_PER_MM = 8;
const SWEEP_SCENES = ["contract-medium", "invoice-medium", "exam-medium", "book-medium"];
const SWEEP_SIZES = [1600, 2400, 3200];

/**
 * A doc-space crop of an output at a fixed physical scale, sampled nearest-neighbour so the real
 * output pixels show (1600 / 2400 / 3200 side by side at the same size on paper).
 */
function docCrop(out: Img, docToOut: number[], gt: GroundTruth, frac: [number, number, number, number], pxPerMm: number): Img {
  const dpm = gt.target.width / gt.spec.widthMm;
  const x0 = frac[0] * gt.spec.widthMm;
  const y0 = frac[1] * gt.spec.heightMm;
  const w = Math.round(frac[2] * gt.spec.widthMm * pxPerMm);
  const h = Math.round(frac[3] * gt.spec.heightMm * pxPerMm);
  const d = new Uint8ClampedArray(w * h * 4);
  const M = docToOut;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const u = (x0 + (i + 0.5) / pxPerMm) * dpm;
      const v = (y0 + (j + 0.5) / pxPerMm) * dpm;
      const z = M[6] * u + M[7] * v + M[8];
      const x = Math.floor((M[0] * u + M[1] * v + M[2]) / z);
      const y = Math.floor((M[3] * u + M[4] * v + M[5]) / z);
      const p = (j * w + i) * 4;
      if (x < 0 || y < 0 || x >= out.width || y >= out.height) {
        d[p] = d[p + 1] = d[p + 2] = 128;
      } else {
        const q = (y * out.width + x) * 4;
        d[p] = out.data[q];
        d[p + 1] = out.data[q + 1];
        d[p + 2] = out.data[q + 2];
      }
      d[p + 3] = 255;
    }
  }
  return { width: w, height: h, data: d };
}

/** The same region of the ground truth, box-filtered to the same scale. */
function gtCrop(gt: GroundTruth, frac: [number, number, number, number], pxPerMm: number): Img {
  const t = gt.target;
  const dpm = t.width / gt.spec.widthMm;
  const k = dpm / pxPerMm;
  const x0 = frac[0] * gt.spec.widthMm * dpm;
  const y0 = frac[1] * gt.spec.heightMm * dpm;
  const w = Math.round(frac[2] * gt.spec.widthMm * pxPerMm);
  const h = Math.round(frac[3] * gt.spec.heightMm * pxPerMm);
  const d = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const sx0 = Math.floor(x0 + i * k);
      const sy0 = Math.floor(y0 + j * k);
      const sx1 = Math.max(sx0 + 1, Math.floor(x0 + (i + 1) * k));
      const sy1 = Math.max(sy0 + 1, Math.floor(y0 + (j + 1) * k));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = sy0; y < sy1 && y < t.height; y++) {
        for (let x = sx0; x < sx1 && x < t.width; x++) {
          const q = (y * t.width + x) * 4;
          const a = t.data[q + 3] / 255;
          r += t.data[q] * a + 255 * (1 - a);
          g += t.data[q + 1] * a + 255 * (1 - a);
          b += t.data[q + 2] * a + 255 * (1 - a);
          n++;
        }
      }
      const p = (j * w + i) * 4;
      d[p] = r / Math.max(1, n);
      d[p + 1] = g / Math.max(1, n);
      d[p + 2] = b / Math.max(1, n);
      d[p + 3] = 255;
    }
  }
  return { width: w, height: h, data: d };
}

/** One sheet: per sweep scene, the default output's detail at 1600 / 2400 / 3200 and the ground truth. */
async function resolutionSheet(chrome: Chrome, rows: SweepRow[]): Promise<string | null> {
  const dir = path.join(OUT, "sweep");
  if (!fs.existsSync(dir)) return null;
  const base = chrome.serveDir("sweep", dir);
  const blocks: string[] = [];
  for (const scene of SWEEP_SCENES) {
    const docId = scene.replace(/-medium$/, "");
    if (!RES_CROP[docId] || !fs.existsSync(path.join(dir, `${scene}@gt.jpg`))) continue;
    const cells: string[] = [];
    for (const size of SWEEP_SIZES) {
      const r = rows.find((x) => x.scene === scene && x.maxSide === size);
      const f = `${scene}@${size}.jpg`;
      if (!r || !fs.existsSync(path.join(dir, f))) continue;
      const doc = allDocs().find((d) => d.id === docId);
      const dpi = doc ? (r.flat[0] / doc.widthMm) * 25.4 : NaN;
      cells.push(`<div class="c"><div class="t">CAPTURE_MAX_SIDE ${size} → page ${r.flat[0]}×${r.flat[1]} px ≈ ${dpi.toFixed(0)} dpi · ${r.defaultFilter} ${r.times[`filter:${r.defaultFilter}`]?.toFixed(0)} ms</div><img src="${base}${f}"></div>`);
    }
    cells.push(`<div class="c"><div class="t">ground truth (same scale)</div><img src="${base}${scene}@gt.jpg"></div>`);
    blocks.push(`<h2>${scene}</h2>${cells.join("")}`);
  }
  if (!blocks.length) return null;
  const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;padding:10px;font:13px/1.3 -apple-system,'PingFang SC',sans-serif;background:#fff;width:900px}
h1{font-size:16px;margin:0 0 4px}h2{font-size:14px;margin:10px 0 4px}.c{margin-bottom:6px}.c img{display:block;image-rendering:pixelated;max-width:880px}
.t{font-size:11.5px;color:#333;margin-bottom:2px}</style>
<h1>Resolution: the same print at the same size on paper (${RES_PX_PER_MM} px/mm, nearest-neighbour = real output pixels)</h1>${blocks.join("")}`;
  let q = 0.8;
  let buf = await chrome.htmlToJpeg(html, 920, q);
  while (buf.length > 245_000 && q > 0.35) {
    q -= 0.08;
    buf = await chrome.htmlToJpeg(html, 920, q);
  }
  const file = path.join(OUT, "sheets", "resolution.jpg");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  return file;
}

async function sweep(ctx: Ctx, specs: SceneSpec[], sizes: number[]): Promise<SweepRow[]> {
  const rows: SweepRow[] = [];
  const { lib, features } = ctx;
  for (const spec of specs) {
    const loaded = await loadScene(ctx, spec);
    const truth = loaded.truth;
    const cfg = CFG[spec.scenario];
    for (const size of sizes) {
      const work = await captureImage(ctx, loaded.jpeg, truth.width, truth.height, size);
      const times: Record<string, number> = {};
      // min of 2 runs: robust against other processes competing for the CPU
      const t = <T>(k: string, fn: () => T): T => {
        let v: T | undefined;
        let best = Infinity;
        for (let i = 0; i < 2; i++) {
          const t0 = performance.now();
          v = fn();
          best = Math.min(best, performance.now() - t0);
        }
        times[k] = best;
        return v as T;
      };
      const kx = work.width / truth.width;
      const ky = work.height / truth.height;
      const det = t("detect", () => lib.detectDocument(work)) as { quad: Pt[] } | null;
      t("quality", () => lib.assessQuality(work, det?.quad ?? null));
      const gtQ = truth.quad.map((p) => ({ x: p.x * kx, y: p.y * ky }));
      const quad = det?.quad ?? gtQ; // keep the comparison about resolution, not detection
      const flat = t("warp", () => lib.warpPerspective(work, quad)) as Img;
      const outs = new Map<string, Img>();
      for (const f of features.filters) {
        try {
          outs.set(f, t(`filter:${f}`, () => lib.applyFilter(flat, f)));
        } catch {
          /* recorded in the main pass */
        }
      }
      try {
        if (spec.scenario === "exam") {
          t("removeHandwriting:all", () => lib.removeHandwriting(flat, { mode: "all" }));
          if (typeof lib.cleanExamPaper === "function") t("cleanExamPaper", () => lib.cleanExamPaper(flat, {}));
        }
        if (spec.scenario === "book") {
          t("splitBookSpread", () => lib.splitBookSpread(flat));
          t("removeFingers", () => lib.removeFingers(flat));
          if (typeof lib.flattenBookSpread === "function") t("flattenBookSpread", () => lib.flattenBookSpread(flat, {}));
        }
      } catch (e) {
        log(`  sweep ${spec.id}@${size}: ${(e as Error).message}`);
      }
      let quality = {};
      const def = outs.get(cfg.defaultFilter);
      if (def && truth.H) {
        const w2d = makeWorkToDoc(truth, work.width, work.height, kx, ky);
        const Hw = homography(rectQuad(flat.width, flat.height), quad);
        const { evalImage } = await import("./lib/metrics.ts");
        const { mul3 } = await import("./lib/geometry.ts");
        const M = mul3(w2d.M!, Hw);
        const map = (x: number, y: number, uv: Float64Array) => {
          const w = M[6] * x + M[7] * y + M[8];
          uv[0] = (M[0] * x + M[1] * y + M[2]) / w;
          uv[1] = (M[3] * x + M[4] * y + M[5]) / w;
          return w > 0;
        };
        const ideal = buildIdeal(resources(ctx, spec.docId), flat.width, flat.height, map);
        quality = evalImage(def, ideal, cfg.eval);
        const gt = ctx.gts.get(spec.docId);
        const rc = RES_CROP[spec.docId];
        if (save && gt && rc) {
          const dir = path.join(OUT, "sweep");
          fs.mkdirSync(dir, { recursive: true });
          const { inv3 } = await import("./lib/geometry.ts");
          const crop = docCrop(def, inv3(M), gt, rc, RES_PX_PER_MM);
          fs.writeFileSync(path.join(dir, `${spec.id}@${size}.jpg`), await ctx.chrome.encode(crop, "image/jpeg", 0.9));
          if (size === sizes[0]) fs.writeFileSync(path.join(dir, `${spec.id}@gt.jpg`), await ctx.chrome.encode(gtCrop(gt, rc, RES_PX_PER_MM), "image/jpeg", 0.9));
        }
      }
      rows.push({ scene: spec.id, maxSide: size, work: [work.width, work.height], flat: [flat.width, flat.height], times, quality, defaultFilter: cfg.defaultFilter });
      log(`  sweep ${spec.id} @${size}: flat ${flat.width}×${flat.height} warp ${times.warp.toFixed(0)} ms, ${cfg.defaultFilter} ${times[`filter:${cfg.defaultFilter}`]?.toFixed(0)} ms`);
    }
  }
  return rows;
}

async function main() {
  fs.mkdirSync(TO, { recursive: true });
  const t0 = performance.now();
  if (flag("--report")) {
    const data = JSON.parse(fs.readFileSync(path.join(TO, "results.json"), "utf8")) as BenchData;
    const grades = writeReports(data);
    if (save) {
      const chrome = await Chrome.launch();
      for (const r of data.results) await contactSheet(chrome, data, grades, r, TO);
      const dest = opt("--doc-sheets");
      if (dest) await docSheets(chrome, data, grades, path.resolve(dest));
      await chrome.close();
    }
    log(`report re-rendered: ${path.join(TO, "report.html")}`);
    return;
  }
  const { lib, moduleOnly, notes } = await loadLib();
  const features = detectFeatures(lib);
  const writing = await writingNetwork(lib);
  if (!writing) notes.push("the handwriting network can't run here: blank exam papers by the rules");
  const reader = await pageReader(HERE, OUT);
  if (!reader) notes.push("the text networks are not here (pnpm --filter @freedomscan/ocr models): pages are not read back");
  if (flag("--sweep-only")) {
    const file = path.join(TO, "results.json");
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as BenchData;
    const chrome = await Chrome.launch();
    try {
      const pick = sceneSpecs(false).filter((s) => SWEEP_SCENES.includes(s.id));
      const gts = new Map<string, GroundTruth>();
      for (const d of allDocs().filter((d) => pick.some((s) => s.docId === d.id))) gts.set(d.id, await renderGroundTruth(chrome, d, OUT, log));
      const ctx: Ctx = { lib, features, chrome, outDir: TO, sceneDir: path.join(OUT, "scenes"), stored, gts, log, maxSide, save, writing, reader };
      log("timing sweep only (1600 / 2400 / 3200)…");
      data.sweep = await sweep(ctx, pick, SWEEP_SIZES);
      const os = await import("node:os");
      data.loadAvg = os.loadavg();
      writeReports(data);
      if (save) await resolutionSheet(chrome, data.sweep);
    } finally {
      await chrome.close();
    }
    log(`sweep merged into ${path.join(TO, "results.json")}`);
    return;
  }
  log(`library: ${features.exportCount} exports; filters: ${features.filters.join(", ")}`);
  log(`optional: ${Object.entries(features.fns).map(([k, v]) => `${k}${v ? "✓" : "✗"}`).join(" ")}`);
  if (moduleOnly.length) log(`not exported from index.ts: ${moduleOnly.join(", ")}`);
  for (const n of [...features.notes, ...notes]) log(`note: ${n}`);

  let specs = sceneSpecs(quick);
  if (only) {
    specs = specs.filter((s) => only.some((o) => s.scenario === o || s.id.includes(o)));
    // ID cards and receipt segments need their partners
    if (specs.some((s) => s.scenario === "idcard")) {
      const all = sceneSpecs(quick);
      for (const s of all)
        if (s.scenario === "idcard" && !specs.some((x) => x.id === s.id) && specs.some((x) => x.scenario === "idcard" && x.variant === s.variant)) specs.push(s);
    }
  }
  const chrome = await Chrome.launch();
  try {
    const docIds = [...new Set(specs.map((s) => s.docId))];
    const gts = new Map<string, GroundTruth>();
    for (const d of allDocs().filter((d) => docIds.includes(d.id))) {
      gts.set(d.id, await renderGroundTruth(chrome, d, OUT, log));
    }
    log(`ground truth ready (${gts.size} docs)`);
    const ctx: Ctx = { lib, features, chrome, outDir: TO, sceneDir: path.join(OUT, "scenes"), stored, gts, log, maxSide, save, writing, reader };
    const results: SceneResult[] = [];
    const pendingId = new Map<string, SceneRun>();
    const segRuns: SceneRun[] = [];
    for (const spec of specs) {
      const ts = performance.now();
      benchTime.eval = 0;
      benchTime.save = 0;
      let run: SceneRun;
      try {
        run = await runScene(ctx, spec, { light: spec.variant.startsWith("seg"), filters: spec.variant.startsWith("seg") ? ["auto", "bw", "original"].filter((f) => features.filters.includes(f)) : undefined });
      } catch (e) {
        log(`!! ${spec.id}: ${(e as Error).stack}`);
        continue;
      }
      results.push(run.result);
      const r = run.result;
      const app = r.outputs.find((o) => o.key === r.appKey);
      log(
        `${spec.id.padEnd(24)} ${((performance.now() - ts) / 1000).toFixed(1)} s${r.scene?.cached ? "" : ` (synth ${(r.scene!.synthMs / 1000).toFixed(1)} s)`} [metrics ${(benchTime.eval / 1000).toFixed(1)} s, save ${(benchTime.save / 1000).toFixed(1)} s] · corners ${r.detection?.found ? `${r.detection.cornerErrPct?.toFixed(2)}%` : "NOT FOUND"} · app ${r.appKey}: C/C* ${app?.metrics.textContrastRatio?.toFixed(2) ?? "–"} paper ${app?.metrics.bgMean?.toFixed(0) ?? "–"}${app?.metrics.readWrong === undefined ? "" : ` · read wrong ${(100 * app.metrics.readWrong).toFixed(1)} % (photo ${(100 * (app.metrics.readPhoto ?? NaN)).toFixed(1)} %)`}${r.errors.length ? ` · ERR ${r.errors.join(" | ")}` : ""}`,
      );
      if (spec.scenario === "idcard") {
        const other = pendingId.get(spec.variant);
        if (other) {
          pendingId.delete(spec.variant);
          const [front, back] = spec.docId === "idcard-front" ? [run, other] : [other, run];
          const g = await runIdGroup(ctx, spec.variant, front, back);
          results.push(g);
          const a = g.outputs.find((o) => o.key === "app:layout");
          log(`${g.id.padEnd(24)} copy: front ${a?.metrics.frontWidthMm?.toFixed(1)}×${a?.metrics.frontHeightMm?.toFixed(1)} mm, worst err ${a?.metrics.worstErrMm?.toFixed(2)} mm`);
        } else pendingId.set(spec.variant, run);
        continue;
      }
      if (spec.variant.startsWith("seg")) {
        segRuns.push(run);
        if (segRuns.length === 3) {
          const g = await runStitchGroup(ctx, segRuns);
          results.push(g);
          for (const o of g.outputs) log(`${g.id.padEnd(24)} ${o.key}: seams ${o.metrics.maxSeamErrMm?.toFixed(2)} mm ${o.error ?? ""}`);
        }
        continue;
      }
      run.mem = null;
    }
    let sweepRows: SweepRow[] = [];
    if (doSweep) {
      log("timing sweep (1600 / 2400 / 3200)…");
      const pick = sceneSpecs(false).filter((s) => SWEEP_SCENES.includes(s.id));
      sweepRows = await sweep(ctx, pick, SWEEP_SIZES);
      if (save) await resolutionSheet(chrome, sweepRows);
    }
    const os = await import("node:os");
    const prevFile = path.join(TO, "results.json");
    if (flag("--merge") && fs.existsSync(prevFile)) {
      // keep the other scenes (and the sweep) of the previous run
      const prev = JSON.parse(fs.readFileSync(prevFile, "utf8")) as BenchData;
      const ids = new Set(results.map((r) => r.id));
      const order = prev.results.map((r) => r.id);
      for (const r of prev.results) if (!ids.has(r.id)) results.push(r);
      results.sort((a, b) => (order.indexOf(a.id) + 1 || 1e9) - (order.indexOf(b.id) + 1 || 1e9));
      if (!sweepRows.length) sweepRows = prev.sweep ?? [];
      log(`merged with the previous results (${prev.results.length} scenes)`);
    }
    const data: BenchData = {
      loadAvg: os.loadavg(),
      cpus: os.cpus().length,
      cpuModel: os.cpus()[0]?.model ?? "",
      startedAt: new Date().toISOString(),
      durationS: (performance.now() - t0) / 1000,
      node: process.version,
      quick,
      maxSide,
      features,
      moduleOnly,
      importNotes: notes,
      results,
      sweep: sweepRows,
    };
    const grades = writeReports(data);
    if (save) {
      log("contact sheets…");
      for (const r of results) await contactSheet(chrome, data, grades, r, TO);
    }
    const counts = { pass: 0, weak: 0, fail: 0, "n/a": 0 };
    for (const g of Object.values(grades)) counts[g.overall]++;
    log(`done in ${((performance.now() - t0) / 1000).toFixed(0)} s — pass ${counts.pass}, weak ${counts.weak}, fail ${counts.fail}`);
    log(`report: ${path.join(TO, "report.html")}`);
  } finally {
    await chrome.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
