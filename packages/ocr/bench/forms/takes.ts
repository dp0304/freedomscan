/** The bench forms on disk: printed, scanned, photographed and read once, so that the finder can be tried again in seconds. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { RgbaImage } from "@freedomscan/imaging";
import { type Browser, chromium } from "playwright-core";
import type { PdfField } from "../../src/blanks/index.ts";
import type { DocPage } from "../../src/types.ts";
import { PX_MM } from "../lib/chrome.ts";
import { loadJpeg, ocr, OUT, saveJpeg } from "../lib/pages.ts";
import { keep, photograph } from "../lib/photo.ts";
import { TAKES as PHOTO } from "../lib/readings.ts";
import { scan } from "../lib/scan.ts";
import { type FormDoc, readBlanks, type TrueBlank } from "./index.ts";

/** "fields": a fillable PDF, "page": one without fields, "scan": a flatbed or a good photo, "photo": by hand, "poor": in a hurry in the evening. */
export const TAKES = ["fields", "page", "scan", "photo", "poor"] as const;
/** "text": a PDF with the text that is in the file, not read from its picture. Its package needs `node --experimental-transform-types`. */
export type Take = (typeof TAKES)[number] | "text";

const LONG = 2400;
const DIR = `${OUT}forms/`;
const file = (take: string, id: string, ext: string) => `${DIR}${take}/${id}.${ext}`;
const seedOf = (id: string): number => Array.from(id).reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 11);

export interface TakenForm {
  doc: FormDoc;
  take: Take;
  image: RgbaImage;
  read: Pick<DocPage, "width" | "height" | "lines">;
  truth: TrueBlank[];
  fields?: PdfField[];
}

/** In a PDF with fields the year, the month and the day have one each. */
function inFields(blanks: readonly TrueBlank[]): TrueBlank[] {
  const words = (label: string): Record<string, string> => (/[\u2e80-\u9fff]/.test(label) ? { y: "年", m: "月", d: "日" } : { y: "year", m: "month", d: "day" });
  return blanks.flatMap((b) => {
    if (!b.parts) return [b];
    const { u, parts, v, l = "", ...rest } = b;
    const given = v?.split("|");
    return parts.map((box, i): TrueBlank => ({ ...rest, l: `${l} ${words(l)[u![i]!]}`.trim(), box, ...(given ? { v: given[i]! } : {}) }));
  });
}

/** A field in every blank, with the names a program gives them: what they ask for stands on the page only. */
function fieldsIn(truth: { width: number; height: number; blanks: readonly TrueBlank[] }): PdfField[] {
  const one = new Map<string, PdfField & { places: { page: number; box: [number, number, number, number]; option: string }[] }>();
  return truth.blanks.flatMap((b, i): PdfField[] => {
    const box: [number, number, number, number] = [b.box[0] / truth.width, b.box[1] / truth.height, b.box[2] / truth.width, b.box[3] / truth.height];
    const name = `topmostSubform[0].Page1[0].f1_${String(i + 1).padStart(2, "0")}[0]`;
    if (b.k !== "checkbox") return [{ name, kind: b.k === "signature" ? "signature" : "text", places: [{ page: 1, box }], ...(b.m ? { multiline: true } : {}), ...(b.n ? { cells: true, maxLength: b.n } : {}) }];
    if (!b.q || !SEX.test(b.q)) return [{ name, kind: "checkbox", places: [{ page: 1, box }] }];
    const had = one.get(b.q);
    if (had) {
      had.places.push({ page: 1, box, option: String(had.places.length + 1) });
      return [];
    }
    const field = { name, kind: "radio" as const, places: [{ page: 1, box, option: "1" }] };
    one.set(b.q, field);
    return [field];
  });
}
const SEX = /^(?:sex|gender|性別|性别|geschlecht|sexe|sexo|sesso|성별)/i;

/** The lines of a PDF as the apps take them out of the file. */
async function ownLines(pdf: string): Promise<TakenForm["read"]> {
  // This package does not depend on that one, only its bench looks at it.
  const { pdfToDocument } = (await import(new URL("../../../pdf/src/convert/pdf-document.ts", import.meta.url).href)) as { pdfToDocument(pdf: Uint8Array): Promise<{ pages: DocPage[] }> };
  const [p] = (await pdfToDocument(new Uint8Array(readFileSync(pdf)))).pages;
  return { width: p!.width, height: p!.height, lines: p!.lines };
}

/** Picture, PDF and truth of each page from the installed Chrome. */
async function print(docs: readonly FormDoc[], refresh: boolean): Promise<void> {
  mkdirSync(`${DIR}page`, { recursive: true });
  mkdirSync(`${DIR}pdf`, { recursive: true });
  let browser: Browser | null = null;
  for (const d of docs) {
    if (!refresh && existsSync(file("page", d.id, "jpg"))) continue;
    browser ??= await chromium.launch({ channel: "chrome", headless: true, args: ["--font-render-hinting=none", "--disable-lcd-text", "--force-color-profile=srgb"] });
    const viewport = { width: Math.round(d.widthMm * PX_MM), height: Math.round(d.heightMm * PX_MM) };
    const k = LONG / viewport.height;
    const page = await (await browser.newContext({ deviceScaleFactor: k, viewport })).newPage();
    await page.setContent(d.html, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const blanks = await page.evaluate(readBlanks, k);
    writeFileSync(file("page", d.id, "jpg"), await page.screenshot({ type: "jpeg", quality: 92, timeout: 120_000 }));
    writeFileSync(file("page", d.id, "truth.json"), JSON.stringify({ width: viewport.width * k, height: viewport.height * k, blanks }));
    writeFileSync(file("pdf", d.id, "pdf"), await page.pdf({ width: `${d.widthMm}mm`, height: `${d.heightMm}mm`, printBackground: true, pageRanges: "1" }));
    await page.context().close();
  }
  await browser?.close();
}

export async function* takenForms(docs: readonly FormDoc[], takes: readonly Take[], refresh = false): AsyncGenerator<TakenForm> {
  await print(docs, refresh);
  for (const take of takes) {
    // A PDF with fields looks like one without.
    const as = take === "fields" || take === "text" ? "page" : take;
    mkdirSync(`${DIR}${as}`, { recursive: true });
    for (const doc of docs) {
      const truth = JSON.parse(readFileSync(file("page", doc.id, "truth.json"), "utf8")) as { width: number; height: number; blanks: TrueBlank[] };
      if (take === "fields") truth.blanks = inFields(truth.blanks);
      if (take === "fields" && truth.blanks.length === 0) continue;
      const picture = file(as, doc.id, "jpg");
      if (as !== "page" && (refresh || !existsSync(picture))) {
        const page = loadJpeg(file("page", doc.id, "jpg"));
        const seed = seedOf(doc.id);
        if (as === "scan") saveJpeg(picture, scan(page, { width: page.width, height: page.height, blocks: [] }, { turn: seed % 2 ? 0.6 : -0.5, noise: 5, shade: 0.1, blur: true }, seed).image, 75);
        else {
          const { photo, corners } = photograph(page, PHOTO[as]!, seed);
          saveJpeg(picture, keep(photo, corners, LONG, seed), 90);
        }
      }
      const image = loadJpeg(picture);
      const cache = file(as, doc.id, "json");
      if (refresh || !existsSync(cache)) {
        const p = (await (await ocr()).read(image, { layout: "text" })).pages[0]!;
        writeFileSync(cache, JSON.stringify({ width: p.width, height: p.height, lines: p.lines }));
        console.error(`${take}/${doc.id}: ${p.lines.length} lines, ${Math.round(p.timings?.total ?? 0)} ms`);
      }
      const read = take === "text" ? await ownLines(file("pdf", doc.id, "pdf")) : (JSON.parse(readFileSync(cache, "utf8")) as TakenForm["read"]);
      const [sx, sy] = [read.width / truth.width, read.height / truth.height];
      yield { doc, take, image, read, ...(take === "fields" ? { fields: fieldsIn(truth) } : {}), truth: truth.blanks.map((b) => ({ ...b, box: [b.box[0] * sx, b.box[1] * sy, b.box[2] * sx, b.box[3] * sy] })) };
    }
  }
}
