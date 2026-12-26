/**
 * Feature detection for @freedomscan/imaging. The bench imports whatever the library exports at
 * run time and includes new filter modes / functions automatically when they appear, so the bench
 * can simply be re-run while other work lands. Result shapes are normalized defensively.
 */
import type { Img } from "./img.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Lib = Record<string, any>;

export const BASE_FILTERS = ["auto", "color", "grayscale", "bw"];
export const CANDIDATE_FILTERS = ["original", "lighten", "enhance", "bw_stamp", "eco", "photocopy", "magic", "magic_color", "sharpen", "gray"];
export const OPTIONAL_FNS = [
  "sharpen",
  "adjustImage",
  "removeShowThrough",
  "reduceMoire",
  "autoFix",
  "dewarpPage",
  "flattenBookSpread",
  "cleanExamPaper",
  "layoutCopies",
  "findMrz",
  "cleanCarbonForm",
] as const;

export interface Features {
  filters: string[];
  fns: Record<string, boolean>;
  constants: Record<string, boolean>;
  notes: string[];
  exportCount: number;
}

function testImage(): Img {
  const w = 96;
  const h = 72;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      let r = 235 - x * 0.4;
      let g = 228 - y * 0.3;
      let b = 215;
      if (y % 12 === 5 && x > 10 && x < 80) r = g = b = 30; // text-like lines
      if (x > 70 && y > 40 && x < 90 && y < 60) {
        r = 200;
        g = 40;
        b = 45;
      }
      if (x < 20 && y > 45) {
        r = 40;
        g = 60;
        b = 170;
      }
      d[p] = r;
      d[p + 1] = g;
      d[p + 2] = b;
      d[p + 3] = 255;
    }
  }
  return { width: w, height: h, data: d };
}

function sameImg(a: Img, b: Img): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) return false;
  return true;
}

export function detectFeatures(lib: Lib): Features {
  const notes: string[] = [];
  const t = testImage();
  const filters = [...BASE_FILTERS];
  const listed: string[] = [];
  for (const k of ["FILTER_MODES", "FILTERS", "filterModes"]) if (Array.isArray(lib[k])) listed.push(...lib[k].map(String));
  let bogus: Img | null = null;
  let bogusThrows = false;
  try {
    bogus = lib.applyFilter(t, "__bench_bogus__");
  } catch {
    bogusThrows = true;
  }
  for (const m of [...new Set([...listed, ...CANDIDATE_FILTERS])]) {
    if (filters.includes(m)) continue;
    try {
      const out = lib.applyFilter(t, m);
      if (!out || !out.data) continue;
      if (bogusThrows || listed.includes(m) || (bogus && !sameImg(out, bogus))) filters.push(m);
    } catch {
      /* unsupported */
    }
  }
  if (!bogusThrows) notes.push("applyFilter accepts unknown modes silently (falls back) — modes detected by output difference.");
  const fns: Record<string, boolean> = {};
  for (const f of OPTIONAL_FNS) fns[f] = typeof lib[f] === "function";
  const constants: Record<string, boolean> = { DOCUMENT_SIZES_MM: !!lib.DOCUMENT_SIZES_MM && typeof lib.DOCUMENT_SIZES_MM === "object" };
  return { filters, fns, constants, notes, exportCount: Object.keys(lib).length };
}

/** Pull an RgbaImage out of whatever a function returned. */
export function asImage(r: unknown): Img | null {
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  if (typeof o.width === "number" && typeof o.height === "number" && o.data && (o.data as Uint8ClampedArray).length >= 4)
    return o as unknown as Img;
  for (const k of ["image", "page", "output", "result", "img", "flat", "dewarped"]) {
    const v = asImage(o[k]);
    if (v) return v;
  }
  if (Array.isArray(r) && r.length) return asImage(r[0]);
  return null;
}

/** Pull a list of page images (book flattening may return two pages). */
export function asImages(r: unknown): Img[] {
  if (!r) return [];
  if (Array.isArray(r)) return r.map(asImage).filter((x): x is Img => !!x);
  const o = r as Record<string, unknown>;
  for (const k of ["pages", "images"]) if (Array.isArray(o[k])) return (o[k] as unknown[]).map(asImage).filter((x): x is Img => !!x);
  if (o.left || o.right) return [asImage(o.left), asImage(o.right)].filter((x): x is Img => !!x);
  const one = asImage(r);
  return one ? [one] : [];
}

export interface RectLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Find a rectangle (or quad → bbox) in a result object. */
export function asRect(r: unknown): RectLike | null {
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  if (typeof o.x === "number" && typeof o.y === "number" && typeof o.width === "number" && typeof o.height === "number")
    return { x: o.x, y: o.y, width: o.width, height: o.height };
  const pts = (Array.isArray(r) ? r : o.quad ?? o.corners ?? o.points) as unknown;
  if (Array.isArray(pts) && pts.length >= 4 && pts.every((p) => p && typeof (p as { x: number }).x === "number")) {
    const xs = (pts as { x: number }[]).map((p) => p.x);
    const ys = (pts as { y: number }[]).map((p) => p.y);
    return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  }
  for (const k of ["rect", "box", "bbox", "bounds", "region", "area"]) {
    const v = asRect(o[k]);
    if (v) return v;
  }
  return null;
}

/** Text lines if a result carries OCR'd MRZ text. */
export function asLines(r: unknown): string[] | null {
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  for (const k of ["lines", "text", "mrz", "raw"]) {
    const v = o[k];
    if (Array.isArray(v) && v.every((s) => typeof s === "string")) return v as string[];
    if (typeof v === "string") return v.split(/\n/);
  }
  return null;
}

export interface CallResult<T> {
  value: T | null;
  raw: unknown;
  ms: number;
  error?: string;
  signature?: string;
}

/** Try several call signatures in order; first one that returns something usable wins. */
export function tryCalls<T>(attempts: { sig: string; call: () => unknown }[], pick: (r: unknown) => T | null): CallResult<T> {
  const errors: string[] = [];
  for (const a of attempts) {
    const t0 = performance.now();
    try {
      const raw = a.call();
      const ms = performance.now() - t0;
      const v = pick(raw);
      if (v !== null && v !== undefined) return { value: v, raw, ms, signature: a.sig };
      errors.push(`${a.sig}: unusable result`);
    } catch (e) {
      errors.push(`${a.sig}: ${(e as Error).message}`);
    }
  }
  return { value: null, raw: null, ms: 0, error: errors.join(" | ") };
}
