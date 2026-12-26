/**
 * Report writers: out/results.json (everything), out/report.html (contact sheets + metric tables),
 * out/summary.md (tables to paste into docs), out/sheets/<scene>.jpg (one JPEG contact sheet per
 * scene, rendered by Chrome from the saved thumbnails).
 */
import fs from "node:fs";
import path from "node:path";
import type { Features } from "./adapters.ts";
import type { Chrome } from "./browser.ts";
import { type Check, gradeScene, overall, RULES, type Status } from "./grade.ts";
import type { Metrics } from "./metrics.ts";
import { CFG, type OutputRec, type SceneResult } from "./pipeline.ts";

export interface SweepRow {
  scene: string;
  maxSide: number;
  work: [number, number];
  flat: [number, number];
  times: Record<string, number>;
  quality: Metrics;
  defaultFilter: string;
}

export interface BenchData {
  /** os.loadavg() at the end of the run (other processes skew the timings). */
  loadAvg?: number[];
  cpus?: number;
  cpuModel?: string;
  startedAt: string;
  durationS: number;
  node: string;
  quick: boolean;
  maxSide: number;
  features: Features;
  moduleOnly: string[];
  importNotes: string[];
  results: SceneResult[];
  sweep: SweepRow[];
}

export interface Graded {
  checks: Check[];
  overall: Status;
}

export function gradeAll(data: BenchData): Record<string, Graded> {
  const g: Record<string, Graded> = {};
  for (const r of data.results) {
    const checks = gradeScene(r, CFG[r.scenario]?.whitePaper ?? true);
    g[r.id] = { checks, overall: overall(checks) };
  }
  return g;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (v: unknown, d = 2): string => {
  if (v === undefined || v === null) return "–";
  if (typeof v === "number") return Number.isNaN(v) ? "–" : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(d);
  return String(v);
};

const COLORS: Record<Status, string> = { pass: "#1f9d55", weak: "#d99a00", fail: "#d43c3c", "n/a": "#999" };

/** Metrics shown in the per-output tables (in this order, when present). */
const TABLE_METRICS: [string, string][] = [
  ["ssim", "SSIM"],
  ["psnr", "PSNR"],
  ["textContrastRatio", "text C/C*"],
  ["textDark", "text dark"],
  ["readWrong", "read wrong"],
  ["readPhoto", "photo read wrong"],
  ["textShape", "glyph shape"],
  ["hwShape", "hw shape"],
  ["carbonShape", "carbon shape"],
  ["mrzShape", "MRZ shape"],
  ["hwContrastRatio", "hw C/C*"],
  ["signContrastRatio", "sign C/C*"],
  ["mrzContrastRatio", "MRZ C/C*"],
  ["carbonContrastRatio", "carbon C/C*"],
  ["bgMean", "paper"],
  ["bgStd", "paper σ"],
  ["bgWhite", "paper ≥250"],
  ["shadowStd", "shade σ"],
  ["castErr", "cast"],
  ["stampRetention", "seal chroma"],
  ["stampHueErr", "seal hue°"],
  ["colorRetention", "ink chroma"],
  ["edgeRatio", "edge"],
  ["inkF", "ink F1"],
  ["hwblueRemoved", "blue rm"],
  ["hwblackRemoved", "black rm"],
  ["hwpencilRemoved", "pencil rm"],
  ["hwredRemoved", "red rm"],
  ["hwredKept", "red kept"],
  ["printLost", "print lost"],
  ["ghostRemoved", "ghost rm"],
  ["backRemoved", "show-thr rm"],
  ["ruledRemoved", "ruled rm"],
  ["hwblueKept", "blue kept"],
  ["hwblackKept", "black kept"],
  ["bandRms", "moiré"],
  ["chromaRms", "chroma σ"],
  ["line_bow", "line bow"],
  ["line_straightRel", "line rms/h"],
  ["fingerClean", "finger area clean"],
  ["line_lines", "lines"],
  ["paperStd", "paper p90 σ"],
  ["skin", "skin"],
  ["worstErrMm", "size err mm"],
  ["frontWidthMm", "front W mm"],
  ["frontHeightMm", "front H mm"],
  ["front_textContrastRatio", "front C/C*"],
  ["back_textContrastRatio", "back C/C*"],
  ["front_stampRetention", "front seal"],
  ["maxSeamErrMm", "seam mm"],
  ["seam1Overlap", "ovl1"],
  ["seam2Overlap", "ovl2"],
  ["seam1Conf", "conf1"],
  ["seam2Conf", "conf2"],
  ["stitchOk", "stitch ok"],
  ["coverTopMm", "top miss mm"],
  ["coverBottomMm", "bottom miss mm"],
  ["removedFraction", "removed frac"],
];

function badge(s: Status): string {
  return `<span class="b" style="background:${COLORS[s]}">${s}</span>`;
}

function outputCell(o: OutputRec, rel: (p: string) => string): string {
  const img = o.thumb ? `<a href="${rel(o.file!)}"><img src="${rel(o.thumb)}" loading="lazy"></a>` : `<div class="err">${esc(o.error ?? "no image")}</div>`;
  return `<figure>${img}<figcaption><b>${esc(o.label)}</b>${o.ms !== undefined ? ` · ${o.ms.toFixed(0)} ms` : ""}${o.note ? `<br><i>${esc(o.note)}</i>` : ""}</figcaption></figure>`;
}

export function renderHtml(data: BenchData, grades: Record<string, Graded>, outDir: string): string {
  const rel = (p: string) => p.split(path.sep).join("/");
  const f = data.features;
  const parts: string[] = [];
  parts.push(`<!doctype html><meta charset="utf-8"><title>Freedomscan scan bench</title><style>
body{font:13px/1.4 -apple-system,'PingFang SC',sans-serif;margin:16px;color:#222}
h1{font-size:20px}h2{font-size:16px;margin-top:28px;border-top:2px solid #ddd;padding-top:10px}
table{border-collapse:collapse;margin:6px 0}td,th{border:1px solid #ddd;padding:2px 5px;text-align:right;white-space:nowrap}
th{background:#f4f4f4}td.l,th.l{text-align:left}
.b{color:#fff;border-radius:3px;padding:0 5px;font-size:11px}
.grid{display:flex;flex-wrap:wrap;gap:6px}figure{margin:0;width:200px}figure img{width:200px;height:200px;object-fit:contain;background:#eee;border:1px solid #ccc}
figure.wide{width:330px}figure.wide img{width:330px;height:240px}
figcaption{font-size:11px;color:#444}.err{width:200px;height:200px;background:#fdd;font-size:11px;overflow:hidden}
.small{font-size:11px;color:#666}
</style>`);
  parts.push(`<h1>自由掃描 / Freedomscan — scan-quality bench</h1>`);
  parts.push(
    `<p class="small">Run ${esc(data.startedAt)} · ${data.durationS.toFixed(0)} s · Node ${esc(data.node)} · working image ${data.maxSide} px (app CAPTURE_MAX_SIDE) · ${data.quick ? "QUICK (medium variants)" : "full"}</p>`,
  );
  parts.push(`<p><b>Filter modes detected:</b> ${f.filters.map(esc).join(", ")}<br><b>Optional functions:</b> ${Object.entries(f.fns)
    .map(([k, v]) => `${v ? "✅" : "—"} ${k}`)
    .join(" · ")}<br>${data.moduleOnly.length ? `<b>Found in src modules but not exported from index.ts:</b> ${data.moduleOnly.map(esc).join(", ")}<br>` : ""}${[...f.notes, ...data.importNotes].map((n) => `<i>${esc(n)}</i>`).join("<br>")}</p>`);
  // summary matrix
  parts.push(`<h2>Summary</h2><table><tr><th class="l">scene</th><th>overall</th><th class="l">checks</th></tr>`);
  for (const r of data.results) {
    const g = grades[r.id];
    parts.push(
      `<tr><td class="l"><a href="#${r.id}">${esc(r.id)}</a></td><td>${badge(g.overall)}</td><td class="l">${g.checks
        .map((c) => `<span title="${esc(c.rule)}">${esc(c.label)}: <b style="color:${COLORS[c.status]}">${esc(c.display)}</b>${c.info ? "ⁱ" : ""}</span>`)
        .join(" · ")}</td></tr>`,
    );
  }
  parts.push(`</table><p class="small">ⁱ informational (not counted in overall). Rules:<br>${Object.entries(RULES)
    .map(([k, v]) => `<b>${k}</b>: ${esc(v)}`)
    .join("<br>")}</p>`);
  // timing
  parts.push(timingHtml(data));
  // per scene
  for (const r of data.results) {
    const g = grades[r.id];
    parts.push(`<h2 id="${r.id}">${esc(r.id)} ${badge(g.overall)} <span class="small">${esc(r.appMode)} · default filter ${esc(r.defaultFilter)}${r.appKey ? ` · app output = ${esc(r.appKey)}` : ""}</span></h2>`);
    const info: string[] = [];
    if (r.detection) {
      const d = r.detection;
      info.push(
        `detect: ${d.found ? (d.convex ? "found" : "non-convex") : "NOT FOUND"} conf ${fmt(d.confidence)} · corner err ${fmt(d.cornerErrPx, 1)} px (${fmt(d.cornerErrPct, 2)} % diag) · IoU ${fmt(d.iou, 3)} · ${fmt(d.ms, 0)} ms`,
      );
    }
    if (r.quality) info.push(`hints: [${r.quality.hints.join(", ")}] expected [${r.quality.expected.join(", ")}] · brightness ${fmt(r.quality.brightness, 0)} · glare ${fmt(r.quality.glareRatio, 3)} · blurRatio ${fmt(r.quality.blurRatio, 2)}`);
    if (r.work) info.push(`scene ${r.scene?.width}×${r.scene?.height} JPEG q${r.scene?.jpegQ} → work ${r.work.width}×${r.work.height} → flat ${r.flat?.width}×${r.flat?.height}`);
    const ex = Object.entries(r.extra).filter(([, v]) => v !== null && v !== undefined);
    if (ex.length) info.push(ex.map(([k, v]) => `${k} ${fmt(v as number, 3)}`).join(" · "));
    if (r.errors.length) info.push(`<span style="color:#c00">errors: ${r.errors.map(esc).join(" | ")}</span>`);
    parts.push(`<p class="small">${info.join("<br>")}</p>`);
    const figs: string[] = [];
    if (r.thumbs.input) figs.push(`<figure class="wide"><a href="${rel(r.scene?.file ?? r.thumbs.input)}"><img src="${rel(r.thumbs.input)}"></a><figcaption>input (green GT, red detected)</figcaption></figure>`);
    if (r.thumbs.gt) figs.push(`<figure><img src="${rel(r.thumbs.gt)}"><figcaption>ideal for this crop (GT)</figcaption></figure>`);
    for (const o of r.outputs) figs.push(outputCell(o, rel));
    parts.push(`<div class="grid">${figs.join("")}</div>`);
    // metric table
    const used = TABLE_METRICS.filter(([k]) => r.outputs.some((o) => o.metrics[k] !== undefined));
    parts.push(`<table><tr><th class="l">output</th><th>ms</th>${used.map(([, l]) => `<th>${esc(l)}</th>`).join("")}</tr>`);
    for (const o of r.outputs) {
      parts.push(
        `<tr><td class="l">${esc(o.key)}${o.error ? ` <span style="color:#c00">ERR</span>` : ""}</td><td>${fmt(o.ms, 0)}</td>${used.map(([k]) => `<td>${fmt(o.metrics[k], 2)}</td>`).join("")}</tr>`,
      );
    }
    parts.push(`</table>`);
    parts.push(`<p class="small">${g.checks.map((c) => `${badge(c.status)} ${esc(c.label)} = ${esc(c.display)} <i>(${esc(c.rule)})</i>`).join("<br>")}</p>`);
  }
  void outDir;
  return parts.join("\n");
}

function median(v: number[]): number {
  if (!v.length) return NaN;
  const s = v.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Timing summary: median ms per step over all scenes at the working resolution + the sweep. */
export function timingRows(data: BenchData): { step: string; median: number; max: number; n: number }[] {
  const by = new Map<string, number[]>();
  for (const r of data.results) for (const [k, v] of Object.entries(r.timings)) if (Number.isFinite(v) && k !== "idealBuild") (by.get(k) ?? by.set(k, []).get(k)!).push(v);
  return [...by.entries()].map(([step, v]) => ({ step, median: median(v), max: Math.max(...v), n: v.length })).sort((a, b) => a.step.localeCompare(b.step));
}

function timingHtml(data: BenchData): string {
  const rows = timingRows(data);
  let s = `<h2>Timing (Node ${esc(data.node)}, ${esc(data.cpuModel ?? "")} ×${data.cpus ?? "?"}, load avg ${data.loadAvg?.map((v) => v.toFixed(1)).join(" / ") ?? "?"}; Hermes on a phone is typically 3–10× slower)</h2><table><tr><th class="l">step @${data.maxSide}</th><th>median ms</th><th>max ms</th><th>n</th></tr>`;
  for (const r of rows) s += `<tr><td class="l">${esc(r.step)}</td><td>${fmt(r.median, 0)}</td><td>${fmt(r.max, 0)}</td><td>${r.n}</td></tr>`;
  s += `</table>`;
  if (data.sweep.length) {
    const steps = [...new Set(data.sweep.flatMap((r) => Object.keys(r.times)))];
    s += `<h3>Resolution sweep</h3><table><tr><th class="l">scene</th><th>max side</th><th>flat</th>${steps.map((k) => `<th>${esc(k)}</th>`).join("")}<th>text C/C*</th><th>SSIM</th><th>ink F1</th><th>edge</th></tr>`;
    for (const r of data.sweep)
      s += `<tr><td class="l">${esc(r.scene)}</td><td>${r.maxSide}</td><td>${r.flat.join("×")}</td>${steps.map((k) => `<td>${fmt(r.times[k], 0)}</td>`).join("")}<td>${fmt(r.quality.textContrastRatio)}</td><td>${fmt(r.quality.ssim, 3)}</td><td>${fmt(r.quality.inkF, 3)}</td><td>${fmt(r.quality.edgeRatio)}</td></tr>`;
    s += `</table>`;
  }
  return s;
}

// ---------------------------------------------------------------------------------------------
// markdown summary (pasted / adapted into docs/qa/scan-bench.md)
// ---------------------------------------------------------------------------------------------

export function summaryMarkdown(data: BenchData, grades: Record<string, Graded>): string {
  const L: string[] = [];
  L.push(`# Bench summary (${data.startedAt}, ${data.quick ? "quick" : "full"}, ${data.durationS.toFixed(0)} s)`);
  L.push("");
  L.push(`Filters: ${data.features.filters.join(", ")}  `);
  L.push(`Optional fns: ${Object.entries(data.features.fns).map(([k, v]) => `${k}${v ? "✓" : "✗"}`).join(", ")}`);
  if (data.moduleOnly.length) L.push(`\nNot exported from index.ts yet: ${data.moduleOnly.join(", ")}`);
  L.push("");
  L.push("| scene | overall | checks |");
  L.push("|---|---|---|");
  for (const r of data.results) {
    const g = grades[r.id];
    L.push(`| ${r.id} | **${g.overall}** | ${g.checks.map((c) => `${c.label}: ${c.status === "pass" ? "" : c.status.toUpperCase() + " "}${c.display}${c.info ? "ⁱ" : ""}`).join("; ")} |`);
  }
  L.push("");
  L.push("## Failing checks (sorted)");
  const fails: { r: SceneResult; c: Check }[] = [];
  for (const r of data.results) for (const c of grades[r.id].checks) if (!c.info && (c.status === "fail" || c.status === "weak")) fails.push({ r, c });
  fails.sort((a, b) => (a.c.status === b.c.status ? a.c.id.localeCompare(b.c.id) : a.c.status === "fail" ? -1 : 1));
  for (const { r, c } of fails) {
    const o = c.output ? r.outputs.find((x) => x.key === c.output) : undefined;
    L.push(`- ${c.status.toUpperCase()} ${r.id} · ${c.label} = ${c.display}${o?.file ? ` · out/${o.file}` : ""}`);
  }
  L.push("");
  L.push("## Timing");
  L.push("| step | median ms | max ms | n |");
  L.push("|---|---|---|---|");
  for (const t of timingRows(data)) L.push(`| ${t.step} | ${fmt(t.median, 0)} | ${fmt(t.max, 0)} | ${t.n} |`);
  if (data.sweep.length) {
    L.push("");
    const steps = [...new Set(data.sweep.flatMap((r) => Object.keys(r.times)))];
    L.push(`| scene | max side | flat | ${steps.join(" | ")} | text C/C* | SSIM | ink F1 | edge |`);
    L.push(`|---|---|---|${steps.map(() => "---").join("|")}|---|---|---|---|`);
    for (const r of data.sweep)
      L.push(`| ${r.scene} | ${r.maxSide} | ${r.flat.join("×")} | ${steps.map((k) => fmt(r.times[k], 0)).join(" | ")} | ${fmt(r.quality.textContrastRatio)} | ${fmt(r.quality.ssim, 3)} | ${fmt(r.quality.inkF, 3)} | ${fmt(r.quality.edgeRatio)} |`);
  }
  return L.join("\n") + "\n";
}

// ---------------------------------------------------------------------------------------------
// JPEG contact sheets (Chrome renders a small HTML page from the saved thumbnails)
// ---------------------------------------------------------------------------------------------

export async function contactSheet(
  chrome: Chrome,
  data: BenchData,
  grades: Record<string, Graded>,
  r: SceneResult,
  outDir: string,
  keys?: string[],
  cropKeys?: string[],
  name?: string,
): Promise<string | null> {
  const base = chrome.serveDir("out", outDir);
  const url = (p: string) => base + p.split(path.sep).join("/");
  const g = grades[r.id];
  const outs = (keys ? keys.map((k) => r.outputs.find((o) => o.key === k)).filter((o): o is OutputRec => !!o) : r.outputs).filter((o) => o.thumb);
  if (!outs.length && !r.thumbs.input) return null;
  const cell = (src: string, label: string, sub = "") =>
    `<div class="c"><img src="${src}"><div class="t">${esc(label)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ""}</div>`;
  const key = (o: OutputRec) => {
    const m = o.metrics;
    const bits: string[] = [];
    if (m.textContrastRatio !== undefined) bits.push(`C/C* ${fmt(m.textContrastRatio)}`);
    if (m.textShape !== undefined) bits.push(`shape ${fmt(m.textShape)}`);
    if (m.readWrong !== undefined) bits.push(`read wrong ${fmt(m.readWrong * 100, 1)} % (photo ${fmt((m.readPhoto ?? NaN) * 100, 1)} %)`);
    if (m.bgMean !== undefined) bits.push(`paper ${fmt(m.bgMean, 0)}±${fmt(m.bgStd, 1)}`);
    if (m.stampRetention !== undefined) bits.push(`seal ${fmt(m.stampRetention)}`);
    if (m.hwblueRemoved !== undefined) bits.push(`rm b/k/p/r ${[m.hwblueRemoved, m.hwblackRemoved, m.hwpencilRemoved, m.hwredRemoved].map((v) => fmt((v ?? NaN) * 100, 0)).join("/")}%`);
    if (m.line_bow !== undefined) bits.push(`bow ${fmt(m.line_bow)}`);
    if (m.fingerClean !== undefined) bits.push(`finger area ${fmt(m.fingerClean * 100, 0)}% clean`);
    if (m.bandRms !== undefined) bits.push(`moiré ${fmt(m.bandRms, 1)}`);
    if (m.worstErrMm !== undefined) bits.push(`size err ${fmt(m.worstErrMm, 1)} mm`);
    if (m.maxSeamErrMm !== undefined) bits.push(`seam ${fmt(m.maxSeamErrMm, 1)} mm`);
    if (m.stitchOk !== undefined) bits.push(m.stitchOk ? "stitch ok" : "stitch: retake");
    return bits.join(" · ");
  };
  const cells: string[] = [];
  if (r.thumbs.input) cells.push(cell(url(r.thumbs.input), "input (green GT, red detected)", r.detection ? `corner err ${fmt(r.detection.cornerErrPct, 1)}%` : ""));
  for (const o of outs) cells.push(cell(url(o.thumb!), o.label, key(o)));
  if (r.thumbs.gt) cells.push(cell(url(r.thumbs.gt), "ground truth"));
  const crops: string[] = [];
  const app = r.outputs.find((o) => o.key === r.appKey);
  for (const o of [app, ...outs.filter((o) => o !== app)].filter((o): o is OutputRec => !!o && !!o.crop).slice(0, cropKeys ? 9 : 2)) {
    if (cropKeys && o !== app && !cropKeys.includes(o.key)) continue;
    if (crops.length >= 2) break;
    crops.push(cell(url(o.crop!), `1:1 ${o.label}`));
  }
  if (r.thumbs.gtCrop) crops.push(cell(url(r.thumbs.gtCrop), "1:1 ground truth"));
  const fails = g.checks.filter((c) => !c.info && c.status !== "pass" && c.status !== "n/a").map((c) => `${c.status.toUpperCase()} ${c.label} ${c.display}`);
  const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;padding:10px;font:13px/1.3 -apple-system,'PingFang SC',sans-serif;background:#fff;width:1380px}
h1{font-size:16px;margin:0 0 6px}.st{color:#fff;padding:1px 6px;border-radius:3px;background:${COLORS[g.overall]}}
.row{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px}
.c{width:220px}.c img{width:220px;height:220px;object-fit:contain;background:#e8e8e8;display:block}
.row.crops .c{width:452px}.row.crops .c img{width:auto;height:auto;max-width:452px;background:none}
.t{font-size:11px;font-weight:600}.s{font-size:10.5px;color:#555}.f{font-size:11.5px;color:#b00;margin-bottom:6px}
</style><h1>${esc(r.id)} <span class="st">${g.overall}</span> <span style="font-weight:400;font-size:12px">${esc(r.appMode)} · default ${esc(r.defaultFilter)}</span></h1>
${fails.length ? `<div class="f">${fails.map(esc).join(" · ")}</div>` : ""}
<div class="row">${cells.join("")}</div>${crops.length ? `<div class="row crops">${crops.join("")}</div>` : ""}`;
  const dir = path.join(outDir, "sheets");
  fs.mkdirSync(dir, { recursive: true });
  let q = 0.72;
  let buf = await chrome.htmlToJpeg(html, 1400, q);
  while (buf.length > 245_000 && q > 0.35) {
    q -= 0.08;
    buf = await chrome.htmlToJpeg(html, 1400, q);
  }
  const file = path.join(dir, `${name ?? r.id}.jpg`);
  fs.writeFileSync(file, buf);
  void data;
  return file;
}
