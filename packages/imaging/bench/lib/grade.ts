/**
 * Pass / weak / fail rules. Thresholds are documented in bench/README.md; they were set from what
 * a user sees side by side with the ground truth (see the contact sheets), e.g. a corner error of
 * 1 % of the page diagonal is ≈ 3.6 mm on A4 — visible as a sliver of table or a cut-off margin.
 */
import type { OutputRec, SceneResult } from "./pipeline.ts";

export type Status = "pass" | "weak" | "fail" | "n/a";

export interface Check {
  id: string;
  label: string;
  value: number | null;
  display: string;
  status: Status;
  rule: string;
  /** Output the check looked at (for the evidence link). */
  output?: string;
  /** Informational checks do not count towards the overall status. */
  info?: boolean;
}

const ORDER: Record<Status, number> = { "n/a": 0, pass: 1, weak: 2, fail: 3 };

export function worst(a: Status, b: Status): Status {
  return ORDER[a] >= ORDER[b] ? a : b;
}

function hi(v: number | undefined | null, pass: number, weak: number): Status {
  if (v === undefined || v === null || Number.isNaN(v)) return "n/a";
  return v >= pass ? "pass" : v >= weak ? "weak" : "fail";
}

function lo(v: number | undefined | null, pass: number, weak: number): Status {
  if (v === undefined || v === null || Number.isNaN(v)) return "n/a";
  return v <= pass ? "pass" : v <= weak ? "weak" : "fail";
}

const f2 = (v: number | null | undefined, d = 2) => (v === undefined || v === null || Number.isNaN(v) ? "–" : v.toFixed(d));
const pct = (v: number | null | undefined, d = 0) => (v === undefined || v === null || Number.isNaN(v) ? "–" : `${(100 * v).toFixed(d)}%`);

export function output(r: SceneResult, key: string | undefined): OutputRec | undefined {
  return key ? r.outputs.find((o) => o.key === key && !o.error) : undefined;
}

/** Thresholds (also printed in the report). */
export const RULES = {
  detect: "max corner error ≤ 1 % of page diagonal pass, ≤ 3 % weak (A4: 1 % ≈ 3.6 mm)",
  legibility: "text contrast vs ideal (local paper − ink, output ÷ ideal) ≥ 0.9 pass, ≥ 0.7 weak",
  shape: "glyph shape F1 (ink pixels vs ideal strokes; ink = 40 % of the stroke contrast, the output's own where that is higher) ÷ the ideal's own F1 ≥ 0.85 pass, ≥ 0.7 weak — catches broken / bloated / faded strokes; a page that reads back without errors fails by nothing but its strokes: weak",
  reading: "characters of the clean page's sure lines that the offline recognizer reads wrong on the app's page: ≤ 1 %, or hardly more than on the flat photo (0.5 points), pass; ≤ 5 %, or 3 points more, weak",
  whiteness: "paper mean luma ≥ 235 pass, ≥ 220 weak (white-paper documents)",
  noise: "paper luma std ≤ 6 pass, ≤ 12 weak",
  shading: "std of 1/24-page block means of the paper ≤ 3 pass, ≤ 6 weak",
  cast: "paper chroma (CbCr) against the paper's own tint or pure white, whichever is nearer: ≤ 4 pass, ≤ 8 weak",
  stamp: "red seal chroma retention ≥ 0.7 and hue error ≤ 15° pass; ≥ 0.4 / ≤ 30° weak",
  removal: "handwriting pixels removed ≥ 95 % pass, ≥ 80 % weak",
  keepRed: "red grading marks kept (contrast ratio) ≥ 0.6 pass, ≥ 0.4 weak",
  printLost: "printed pixels lost ≤ 1 % pass, ≤ 3 % weak",
  idSize: "printed card size / corner error ≤ 1 mm pass, ≤ 2.5 mm weak",
  seam: "stitch seam error ≤ 1 mm pass, ≤ 3 mm weak",
  gutter: "split column error ≤ 2 mm pass, ≤ 5 mm weak",
  straight: "text-line bow = sagitta of a quadratic fit to each line ÷ line height; 90th percentile over lines, worst page; ≤ GT + 0.08 pass, ≤ GT + 0.2 weak",
  skin: "finger area (dilated GT finger polygons, paper pixels): share within ±12 levels of the local paper ≥ 90 % pass, ≥ 70 % weak",
  ghost: "ghost / show-through / ruled-line pixels removed ≥ 90 % pass, ≥ 60 % weak",
  moire: "paper band-pass RMS ≤ 1.5 pass, ≤ 3 weak; chroma RMS ≤ 3 pass, ≤ 6 weak",
  colour: "coloured ink chroma retention ≥ 0.7 pass, ≥ 0.45 weak",
  hints: "expected capture hints reported, no spurious ones (informational)",
} as const;

function pageChecks(r: SceneResult, o: OutputRec | undefined, whitePaper: boolean, label: string, checks: Check[]): void {
  if (!o) {
    checks.push({ id: "output", label: `${label} output`, value: null, display: "error", status: "fail", rule: "output produced" });
    return;
  }
  const m = o.metrics;
  const textKey = m.textContrastRatio !== undefined ? "text" : m.hwContrastRatio !== undefined ? "hw" : null;
  if (textKey) {
    const v = m[`${textKey}ContrastRatio`];
    checks.push({ id: "legibility", label: "text legibility", value: v, display: f2(v), status: hi(v, 0.9, 0.7), rule: RULES.legibility, output: o.key });
  }
  if (whitePaper && m.bgMean !== undefined)
    checks.push({ id: "whiteness", label: "paper white", value: m.bgMean, display: f2(m.bgMean, 0), status: hi(m.bgMean, 235, 220), rule: RULES.whiteness, output: o.key });
  if (m.bgStd !== undefined) checks.push({ id: "noise", label: "paper clean", value: m.bgStd, display: f2(m.bgStd, 1), status: lo(m.bgStd, 6, 12), rule: RULES.noise, output: o.key });
  if (m.shadowStd !== undefined)
    checks.push({ id: "shading", label: "shadow/shading", value: m.shadowStd, display: f2(m.shadowStd, 1), status: lo(m.shadowStd, 3, 6), rule: RULES.shading, output: o.key });
  if (whitePaper && m.castErr !== undefined) {
    const cast = Math.min(m.castErr, m.castWhite ?? Infinity);
    checks.push({ id: "cast", label: "colour cast", value: cast, display: f2(cast, 1), status: lo(cast, 4, 8), rule: RULES.cast, output: o.key });
  }
  const shapeKey = m.textShape !== undefined ? "textShape" : m.hwShape !== undefined ? "hwShape" : null;
  if (shapeKey) {
    const v = m[shapeKey];
    const s = hi(v, 0.85, 0.7);
    checks.push({ id: "shape", label: "glyph shape", value: v, display: f2(v), status: s === "fail" && (m.readWrong ?? 1) <= 0.01 ? "weak" : s, rule: RULES.shape, output: o.key });
  }
  readingCheck(o, checks);
  if (m.stampRetention !== undefined) {
    const s = worst(hi(m.stampRetention, 0.7, 0.4), lo(m.stampHueErr, 15, 30));
    checks.push({ id: "stamp", label: "red seal", value: m.stampRetention, display: `${f2(m.stampRetention)} / ${f2(m.stampHueErr, 0)}°`, status: s, rule: RULES.stamp, output: o.key });
  }
  void r;
}

function readingCheck(o: OutputRec | undefined, checks: Check[]): void {
  const v = o?.metrics.readWrong;
  if (!o || v === undefined) return;
  const photo = o.metrics.readPhoto ?? 0;
  const status: Status = v <= 0.01 || v - photo <= 0.005 ? "pass" : v <= 0.05 || v - photo <= 0.03 ? "weak" : "fail";
  checks.push({ id: "reading", label: "read back", value: v, display: `${pct(v, 1)} wrong (photo ${pct(photo, 1)})`, status, rule: RULES.reading, output: o.key });
}

export function gradeScene(r: SceneResult, whitePaper: boolean): Check[] {
  const checks: Check[] = [];
  if (r.kind === "scene" && r.detection) {
    const d = r.detection;
    if (!d.found || !d.convex) checks.push({ id: "detect", label: "corners", value: null, display: d.found ? "non-convex" : "not found", status: "fail", rule: RULES.detect });
    else if ((d.cornerErrPct ?? 0) > 3 && d.altCornerErrPct !== undefined && d.altCornerErrPct !== null && d.altCornerErrPct <= 1.5)
      checks.push({
        id: "detect",
        label: "corners",
        value: d.cornerErrPct,
        display: `outer ${d.altLabel} found (${f2(d.altCornerErrPct, 1)}% vs it; ${f2(d.cornerErrPct, 0)}% vs page)`,
        status: "weak",
        rule: RULES.detect + "; the outer object (booklet / bezel / frame) instead of the page = weak",
      });
    else checks.push({ id: "detect", label: "corners", value: d.cornerErrPct, display: `${f2(d.cornerErrPct, 1)}%`, status: lo(d.cornerErrPct, 1, 3), rule: RULES.detect });
    if (r.quality) {
      const q = r.quality;
      const s: Status = q.missed.length || q.spurious.length ? "weak" : "pass";
      const disp = [q.missed.length ? `missed ${q.missed.join(",")}` : "", q.spurious.length ? `spurious ${q.spurious.join(",")}` : ""].filter(Boolean).join("; ") || (q.hints.join(",") || "none");
      checks.push({ id: "hints", label: "capture hints", value: null, display: disp, status: s, rule: RULES.hints, info: true });
    }
  }
  const app = output(r, r.appKey);
  if (r.scenario === "receipt" && r.variant.startsWith("seg")) {
    // segments are graded through the stitch group; only detection counts here
    return checks;
  }
  if (r.kind === "scene" && r.scenario !== "exam") pageChecks(r, app, whitePaper, "app", checks);
  const get = (k: string) => output(r, k);
  switch (r.scenario) {
    case "exam": {
      const page = get("filter:auto");
      pageChecks(r, page, true, "page", checks);
      const all = get("app:exam-all");
      const ans = get("app:exam-answers_only");
      readingCheck(all, checks);
      for (const [layer, name] of [
        ["hwblue", "blue pen"],
        ["hwblack", "black gel pen"],
        ["hwpencil", "pencil"],
        ["hwred", "red marks"],
      ]) {
        const v = all?.metrics[`${layer}Removed`];
        checks.push({ id: `rm-${layer}`, label: `remove ${name}`, value: v ?? null, display: pct(v), status: hi(v, 0.95, 0.8), rule: RULES.removal, output: all?.key });
      }
      const kr = ans?.metrics.hwredKept;
      checks.push({ id: "keep-red", label: "keep red (answers_only)", value: kr ?? null, display: f2(kr), status: hi(kr, 0.6, 0.4), rule: RULES.keepRed, output: ans?.key });
      const pl = all?.metrics.printLost;
      checks.push({ id: "print-lost", label: "print intact", value: pl ?? null, display: pct(pl, 1), status: lo(pl, 0.01, 0.03), rule: RULES.printLost, output: all?.key });
      // best library variant (informational): cleanExamPaper
      const best = get("exam:clean-black") ?? get("exam:clean");
      if (best) {
        const m = best.metrics;
        const minRm = Math.min(...["hwblue", "hwblack", "hwpencil", "hwred"].map((l) => m[`${l}Removed`] ?? 1));
        checks.push({ id: "lib-exam", label: "lib cleanExamPaper (min removal)", value: minRm, display: pct(minRm), status: hi(minRm, 0.95, 0.8), rule: RULES.removal, output: best.key, info: true });
      }
      break;
    }
    case "book": {
      const det = r.detection;
      if (det && (!det.found || !det.convex || (det.cornerErrPct ?? 0) > 5)) {
        // the spread was not found: gutter / straightness / finger numbers would be measured on
        // the wrong region and mean nothing — the detection check already fails the scene
        checks.push({ id: "book-na", label: "book geometry", value: null, display: "n/a — spread not found", status: "n/a", rule: "needs the spread detected (corner error ≤ 5 %)", info: true });
        break;
      }
      const ge = r.extra.gutterErrMm as number | undefined;
      if (ge !== undefined) checks.push({ id: "gutter", label: "gutter split", value: ge, display: `${f2(ge, 1)} mm`, status: lo(ge, 2, 5), rule: RULES.gutter, output: "book:splitL" });
      const gtB = (r.extra.gtBowP90 as number) ?? 0;
      const fl = r.outputs.filter((o) => o.key.startsWith("book:flatten-remove-") && !o.key.endsWith("-auto") && !o.error);
      const sp = r.outputs.filter((o) => o.key.startsWith("book:split") && !o.error);
      for (const [src, label, id] of [
        [sp, "lines straight: split only (app has no dewarp)", "straight-split"],
        [fl, "lines straight: flattenBookSpread", "straight"],
      ] as [OutputRec[], string, string][]) {
        const vals = src.map((o) => o.metrics.line_bowP90).filter((v): v is number => v !== undefined && v !== null);
        if (!vals.length) continue;
        const v = Math.max(...vals);
        checks.push({
          id,
          label,
          value: v,
          display: `bow p90 ${f2(v)} (GT ${f2(gtB)}, spread ${f2(r.extra.flatBowP90 as number)})`,
          status: lo(v - gtB, 0.08, 0.2),
          rule: RULES.straight,
          output: src[0].key,
          info: id === "straight-split",
        });
      }
      if (r.extra.fingerCleanBefore !== undefined) {
        const after = (r.extra.fingerCleanAfterAuto as number) ?? (r.extra.fingerCleanAfter as number) ?? null;
        checks.push({
          id: "fingers",
          label: "finger area clean",
          value: after,
          display: `${pct(after)} paper-like after removeFingers+auto (before ${pct(r.extra.fingerCleanBefore as number)}, auto only ${pct(r.extra.fingerCleanAuto as number)})`,
          status: hi(after, 0.9, 0.7),
          rule: RULES.skin,
          output: "book:removeFingers+auto",
        });
      }
      break;
    }
    case "whiteboard": {
      const v = app?.metrics.ghostRemoved;
      checks.push({ id: "ghost", label: "ghosting removed", value: v ?? null, display: pct(v), status: hi(v, 0.9, 0.6), rule: RULES.ghost, output: app?.key });
      const c = app?.metrics.colorRetention;
      checks.push({ id: "colour", label: "marker colours", value: c ?? null, display: f2(c), status: hi(c, 0.7, 0.45), rule: RULES.colour, output: app?.key });
      break;
    }
    case "notes": {
      const v = app?.metrics.ruledRemoved;
      checks.push({ id: "ruled", label: "ruled lines faded", value: v ?? null, display: pct(v), status: hi(v, 0.9, 0.6), rule: RULES.ghost, output: app?.key });
      for (const l of ["hwblue", "hwblack"]) {
        const k = app?.metrics[`${l}Kept`];
        checks.push({ id: `keep-${l}`, label: `${l === "hwblue" ? "blue" : "black"} writing kept`, value: k ?? null, display: f2(k), status: hi(k, 0.85, 0.6), rule: "handwriting contrast kept ≥ 0.85 pass, ≥ 0.6 weak", output: app?.key });
      }
      const c = app?.metrics.colorRetention;
      checks.push({ id: "colour", label: "blue ink stays blue", value: c ?? null, display: f2(c), status: hi(c, 0.7, 0.45), rule: RULES.colour, output: app?.key, info: true });
      break;
    }
    case "showthrough": {
      const cands = [app, get("opt:removeShowThrough"), get(`opt:removeShowThrough+auto`), get(`opt:removeShowThrough+bw`)].filter((o): o is OutputRec => !!o && !o.error);
      const best = cands.sort((a, b) => (b.metrics.backRemoved ?? 0) - (a.metrics.backRemoved ?? 0))[0];
      const v = best?.metrics.backRemoved;
      checks.push({ id: "showthrough", label: "show-through removed", value: v ?? null, display: `${pct(v)} (${best?.key ?? "–"})`, status: hi(v, 0.9, 0.6), rule: RULES.ghost, output: best?.key });
      break;
    }
    case "screen": {
      const m = app?.metrics;
      const s = worst(lo(m?.bandRms, 1.5, 3), lo(m?.chromaRms, 3, 6));
      checks.push({ id: "moire", label: "moiré", value: m?.bandRms ?? null, display: `${f2(m?.bandRms, 1)} / ${f2(m?.chromaRms, 1)}`, status: s, rule: RULES.moire, output: app?.key });
      for (const rm of [get("opt:reduceMoire"), get("opt:reduceMoire+auto")])
        if (rm && !rm.error)
        checks.push({
          id: `lib-moire-${rm.key}`,
          label: `lib ${rm.label}`,
          value: rm.metrics.bandRms ?? null,
          display: `${f2(rm.metrics.bandRms, 1)} / ${f2(rm.metrics.chromaRms, 1)}`,
          status: worst(lo(rm.metrics.bandRms, 1.5, 3), lo(rm.metrics.chromaRms, 3, 6)),
          rule: RULES.moire,
          output: rm.key,
          info: true,
        });
      break;
    }
    case "passport": {
      const v = app?.metrics.mrzContrastRatio;
      checks.push({ id: "mrz", label: "MRZ legibility", value: v ?? null, display: f2(v), status: hi(v, 0.9, 0.7), rule: RULES.legibility, output: app?.key });
      if (r.extra.mrzIoU !== undefined) {
        const fmt = r.extra.mrzFormat as string | undefined;
        const fmtOk = fmt === undefined || fmt === "TD3";
        checks.push({
          id: "findMrz",
          label: "findMrz box",
          value: r.extra.mrzIoU as number,
          display: `IoU ${f2(r.extra.mrzIoU as number)}${fmt !== undefined ? `, ${fmt}` : ""}${r.extra.mrzLineCount !== undefined ? `, ${r.extra.mrzLineCount} lines` : ""}`,
          status: worst(hi(r.extra.mrzIoU as number, 0.7, 0.4), fmtOk ? "pass" : "weak"),
          rule: "MRZ box IoU ≥ 0.7 pass, ≥ 0.4 weak; passport must read as TD3 (2 × 44)",
        });
      } else if (r.extra.mrzExpected === true && r.extra.mrzFound === false)
        checks.push({ id: "findMrz", label: "findMrz box", value: 0, display: "not found", status: "fail", rule: "MRZ box IoU ≥ 0.7 pass, ≥ 0.4 weak; passport must read as TD3 (2 × 44)" });
      break;
    }
    case "customs": {
      const v = app?.metrics.carbonContrastRatio;
      checks.push({ id: "carbon", label: "carbon-copy text", value: v ?? null, display: f2(v), status: hi(v, 0.9, 0.7), rule: RULES.legibility, output: app?.key });
      const cc = get("opt:cleanCarbonForm");
      if (cc && !cc.error) {
        const cm = cc.metrics;
        checks.push({
          id: "lib-carbon",
          label: "lib cleanCarbonForm",
          value: cm.carbonContrastRatio ?? null,
          display: `carbon ${f2(cm.carbonContrastRatio)}, shape ${f2(cm.carbonShape)}, paper ${f2(cm.bgMean, 0)}±${f2(cm.bgStd, 1)}, seal ${f2(cm.stampRetention)}`,
          status: worst(hi(cm.carbonContrastRatio, 0.9, 0.7), lo(cm.bgStd, 6, 12)),
          rule: RULES.legibility,
          output: cc.key,
          info: true,
        });
      }
      if (r.extra.mrzFound === true) checks.push({ id: "mrz-fp", label: "findMrz false positive", value: 1, display: "MRZ reported on a customs form", status: "weak", rule: "no MRZ on forms" });
      break;
    }
    case "contract":
    case "invoice": {
      if (r.extra.mrzFound === true) checks.push({ id: "mrz-fp", label: "findMrz false positive", value: 1, display: "MRZ reported on a contract", status: "weak", rule: "no MRZ on ordinary documents" });
      const k = r.scenario === "contract" ? "signContrastRatio" : "hwContrastRatio";
      const v = app?.metrics[k];
      checks.push({ id: "signature", label: "blue signature", value: v ?? null, display: f2(v), status: hi(v, 0.9, 0.7), rule: RULES.legibility, output: app?.key });
      break;
    }
    case "idcard": {
      if (r.kind !== "group") break;
      for (const o of r.outputs) {
        if (o.error || o.kind === "optional") continue;
        const m = o.metrics;
        if (m.worstErrMm === undefined) continue;
        checks.push({
          id: `size-${o.key}`,
          label: `1:1 size ${o.key.replace("app:", "")}`,
          value: m.worstErrMm,
          display: `${f2(m.frontWidthMm, 1)}×${f2(m.frontHeightMm, 1)} mm, err ${f2(m.worstErrMm, 1)}`,
          status: lo(m.worstErrMm, 1, 2.5),
          rule: RULES.idSize,
          output: o.key,
          info: o.kind === "oracle",
        });
      }
      const a = output(r, "app:layout");
      if (a) {
        const s = Math.min(a.metrics.front_textContrastRatio ?? NaN, a.metrics.back_textContrastRatio ?? NaN);
        checks.push({ id: "legibility", label: "card text legibility (copy)", value: s, display: f2(s), status: hi(s, 0.9, 0.7), rule: RULES.legibility, output: a.key });
        const st = a.metrics.front_stampRetention;
        if (st !== undefined) checks.push({ id: "stamp", label: "red SPECIMEN print", value: st, display: f2(st), status: hi(st, 0.7, 0.4), rule: RULES.stamp, output: a.key });
      }
      break;
    }
    case "receipt": {
      if (r.kind !== "group") break;
      for (const o of r.outputs) {
        if (o.error) continue;
        const m = o.metrics;
        checks.push({
          id: `seam-${o.key}`,
          label: `seams ${o.key}`,
          value: m.maxSeamErrMm ?? null,
          display: `${f2(m.maxSeamErrMm, 1)} mm (overlaps ${[m.seam1Overlap, m.seam2Overlap].map((x) => f2(x, 0)).join("/")})`,
          status: lo(m.maxSeamErrMm, 1, 3),
          rule: RULES.seam,
          output: o.key,
          info: o.kind === "oracle",
        });
      }
      const a = output(r, "app:stitch-bw");
      if (a) {
        const v = a.metrics.textContrastRatio;
        checks.push({ id: "legibility", label: "text legibility (stitched bw)", value: v ?? null, display: f2(v), status: hi(v, 0.9, 0.7), rule: RULES.legibility, output: a.key });
      }
      break;
    }
  }
  const fx = output(r, "opt:autoFix+" + (r.defaultFilter ?? "auto")) ?? output(r, "opt:autoFix");
  if (fx && !fx.error && r.extra.autoFixApplied !== undefined) {
    const m = fx.metrics;
    checks.push({
      id: "autofix",
      label: `autoFix [${r.extra.autoFixApplied}] → ${fx.key.replace("opt:", "")}`,
      value: m.textContrastRatio ?? null,
      display: `C/C* ${f2(m.textContrastRatio)}, shape ${f2(m.textShape)}, paper ${f2(m.bgMean, 0)}±${f2(m.bgStd, 1)}`,
      status: worst(hi(m.textContrastRatio, 0.9, 0.7), lo(m.bgStd, 6, 12)),
      rule: RULES.legibility,
      output: fx.key,
      info: true,
    });
  }
  return checks;
}

export function overall(checks: Check[]): Status {
  let s: Status = "n/a";
  for (const c of checks) if (!c.info) s = worst(s, c.status);
  return s;
}
