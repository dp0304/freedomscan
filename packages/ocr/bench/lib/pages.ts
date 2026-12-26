/** Bench pages on disk: rendered once, recognized once, so the layout can be tried again in seconds. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import jpeg from "jpeg-js";
import type { RgbaImage } from "@freedomscan/imaging";
import { createNodeOcr } from "../../src/node.ts";
import type { OcrEngine } from "../../src/engine.ts";
import type { DocPage } from "../../src/types.ts";
import { type BenchDoc, DOCS } from "../docs/index.ts";
import { Chrome } from "./chrome.ts";
import { scan, type ScanOptions } from "./scan.ts";
import type { PageTruth } from "./truth.ts";

export const OUT = fileURLToPath(new URL("../out/", import.meta.url));
const MODELS = fileURLToPath(new URL("../../models/", import.meta.url));

/** How the paper reached us. */
export const CONDITIONS: Record<string, { dpi: number; quality: number; scan?: ScanOptions }> = {
  /** A good scanner or a well cleaned photo. */
  clean: { dpi: 200, quality: 85 },
  /** Slightly turned, uneven light, noise, low resolution. */
  scan: { dpi: 150, quality: 60, scan: { turn: 0.7, noise: 6, shade: 0.12, blur: true } },
};

export interface BenchPage {
  id: string;
  doc: BenchDoc;
  condition: string;
  image: RgbaImage;
  truth: PageTruth;
  /** The page as the engine read it, without tables, figures and stamps. */
  read: DocPage;
}

const file = (cond: string, id: string, ext: string) => `${OUT}${cond}/${id}.${ext}`;

export const loadJpeg = (path: string): RgbaImage => {
  const d = jpeg.decode(readFileSync(path), { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
  return { width: d.width, height: d.height, data: new Uint8ClampedArray(d.data.buffer, d.data.byteOffset, d.data.byteLength) };
};

export const saveJpeg = (path: string, img: RgbaImage, quality: number): void => {
  writeFileSync(path, jpeg.encode({ width: img.width, height: img.height, data: img.data as never }, quality).data);
};

let engine: OcrEngine | null = null;
export async function ocr(): Promise<OcrEngine> {
  return (engine ??= await createNodeOcr(MODELS, 4));
}

export async function preparePages(opts: { only?: string[]; conditions: string[]; refresh?: boolean }): Promise<void> {
  const docs = DOCS.filter((d) => !opts.only || opts.only.some((o) => d.id.includes(o)));
  let chrome: Chrome | null = null;
  for (const cond of opts.conditions) {
    const c = CONDITIONS[cond]!;
    mkdirSync(`${OUT}${cond}`, { recursive: true });
    mkdirSync(`${OUT}pdf`, { recursive: true });
    for (const d of docs) {
      if (!opts.refresh && existsSync(file(cond, d.id, "jpg"))) continue;
      chrome ??= await Chrome.launch();
      const r = await chrome.render(d.html, d.widthMm, d.heightMm, c.dpi);
      const s = c.scan ? scan(r.image, r.truth, c.scan, d.id.length) : r;
      saveJpeg(file(cond, d.id, "jpg"), s.image, c.quality);
      writeFileSync(file(cond, d.id, "truth.json"), JSON.stringify(s.truth));
      if (!existsSync(file("pdf", d.id, "pdf")) || opts.refresh) writeFileSync(file("pdf", d.id, "pdf"), await chrome.pdf(d.html, d.widthMm, d.heightMm));
    }
  }
  await chrome?.close();
}

export async function* pages(opts: { only?: string[]; conditions: string[]; reread?: boolean }): AsyncGenerator<BenchPage> {
  for (const condition of opts.conditions) {
    for (const doc of DOCS) {
      if (opts.only && !opts.only.some((o) => doc.id.includes(o))) continue;
      const image = loadJpeg(file(condition, doc.id, "jpg"));
      const truth = JSON.parse(readFileSync(file(condition, doc.id, "truth.json"), "utf8")) as PageTruth;
      const cache = file(condition, doc.id, "lines.json");
      let read: DocPage;
      if (!opts.reread && existsSync(cache)) read = JSON.parse(readFileSync(cache, "utf8")) as DocPage;
      else {
        read = (await (await ocr()).read(image, { layout: "text" })).pages[0]!;
        writeFileSync(cache, JSON.stringify(read));
      }
      yield { id: doc.id, doc, condition, image, truth, read };
    }
  }
}
