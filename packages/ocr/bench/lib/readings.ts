/** Bench papers on disk: rendered, photographed and recognized once, so the reading of fields can be tried again in seconds. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rotate, type RgbaImage } from "@freedomscan/imaging";
import { SCRIPT_IDS } from "../../src/index.ts";
import { layoutPage } from "../../src/layout/index.ts";
import type { DocPage, TextLine } from "../../src/types.ts";
import type { Paper } from "../papers/index.ts";
import { Chrome } from "./chrome.ts";
import { loadJpeg, ocr, OUT, saveJpeg } from "./pages.ts";
import { keep, photograph, type PhotoOptions } from "./photo.ts";
import type { TruthLine } from "./truth.ts";

/** How the paper reached the reader. */
export const TAKES: Record<string, PhotoOptions | null> = {
  /** Not read at all: the text as it stands on the paper. What is wrong here is wrong with what the app knows about papers. */
  text: null,
  /** Straight from the printer: what is wrong here is wrong with the reading of fields, not of letters. */
  clean: null,
  /** A steady photo by daylight. */
  photo: { scale: 0.92, tilt: 0.06, wave: 0.0022, blur: 1, motion: 0, noise: 4, shadow: 0.3, falloff: 0.18, quality: 88 },
  /** In a hurry in the evening: far away, not quite in focus, hand in front of the lamp. */
  poor: { scale: 0.62, tilt: 0.12, wave: 0.004, blur: 1.15, motion: 1, noise: 9, shadow: 0.5, falloff: 0.3, quality: 70 },
};

/** Known papers go without the readers for other scripts, which change nothing for them. */
const OTHER_SCRIPTS = new Set(["RU", "UA", "GR", "EG", "SA", "AE", "MA", "IR", "IN", "TH", "BG", "RS", "MK", "BY", "KZ", "KG", "MN", "NP", "KR"]);

/** Long side of the page the app keeps. */
const KEPT = 2400;
const DPI = 400;

const file = (take: string, id: string, ext: string) => `${OUT}papers/${take}/${id}.${ext}`;
const seedOf = (id: string): number => Array.from(id).reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 7);

export async function preparePapers(papers: readonly Paper[], takes: readonly string[], opts: { refresh?: boolean } = {}): Promise<void> {
  let chrome: Chrome | null = null;
  for (const t of ["print", ...takes]) mkdirSync(`${OUT}papers/${t}`, { recursive: true });
  for (const p of papers) {
    const dpi = Math.min(DPI, KEPT / (Math.max(p.widthMm, p.heightMm) / 25.4));
    if (opts.refresh || !existsSync(file("print", p.id, "jpg"))) {
      chrome ??= await Chrome.launch();
      saveJpeg(file("print", p.id, "jpg"), (await chrome.render(p.html, p.widthMm, p.heightMm, dpi)).image, 95);
    }
    if (takes.includes("text") && (opts.refresh || !existsSync(file("text", p.id, "json")))) {
      chrome ??= await Chrome.launch();
      const { width, height } = loadJpeg(file("print", p.id, "jpg"));
      const lines = (await chrome.lines(p.html, p.widthMm, p.heightMm, dpi)).map(lineOf);
      writeFileSync(file("text", p.id, "json"), JSON.stringify({ width, height, rotation: 0, lines }));
    }
  }
  await chrome?.close();
  for (const p of papers) {
    for (const t of takes) {
      if (t === "text" || (!opts.refresh && existsSync(file(t, p.id, "json")))) continue;
      const image = pictureOf(p, t, opts.refresh);
      const read = (await (await ocr()).read(image, { layout: "text", ...(OTHER_SCRIPTS.has(p.country) ? { scripts: SCRIPT_IDS } : {}) })).pages[0]!;
      writeFileSync(file(t, p.id, "json"), JSON.stringify({ width: read.width, height: read.height, rotation: read.rotation, lines: read.lines, ms: read.timings?.total }));
      console.error(`${t}/${p.id}: ${read.lines.length} lines, ${Math.round(read.timings?.total ?? 0)} ms`);
    }
  }
}

const lineOf = ({ text, box, spans }: TruthLine): TextLine => {
  const [x0, y0, x1, y1] = box;
  const script = /[\u0600-\u06ff]/.test(text) ? ("arab" as const) : undefined;
  return { text, quad: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], bounds: box, confidence: 1, vertical: false, spans, scores: Array.from(text, () => 1), ...(script ? { script } : {}) };
};

function pictureOf(p: Paper, take: string, refresh = false): RgbaImage {
  const print = file("print", p.id, "jpg");
  const o = TAKES[take];
  if (!o) return loadJpeg(print);
  const path = file(take, p.id, "jpg");
  if (refresh || !existsSync(path)) {
    const seed = seedOf(p.id);
    const page = loadJpeg(print);
    const { photo, corners } = photograph(page, o, seed);
    saveJpeg(path, keep(photo, corners, Math.max(page.width, page.height), seed), 90);
  }
  return loadJpeg(path);
}

/** The page as the app has it when it reads the fields: lines in blocks and tables. */
export function readingOf(p: Paper, take: string): DocPage {
  const r = JSON.parse(readFileSync(file(take, p.id, "json"), "utf8")) as Pick<DocPage, "width" | "height" | "rotation" | "lines">;
  const picture = pictureOf(p, take);
  return layoutPage({ page: 1, width: r.width, height: r.height, rotation: r.rotation, lines: r.lines, pixels: r.rotation ? rotate(picture, r.rotation) : picture });
}
