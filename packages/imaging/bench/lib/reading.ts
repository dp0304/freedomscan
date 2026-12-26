/**
 * Reading pages back: the app's own offline recognizer (`packages/ocr`) reads the clean document and
 * the page that was made of its photo. Counted are the characters of the clean page's sure lines
 * (confidence ≥ 0.93, three characters or more) that come back wrong, missing or in pieces.
 *
 * The recognizer belongs to a package that knows nothing of this one, and its networks are not in the
 * repository (`pnpm --filter @freedomscan/ocr models`): without them the bench runs without reading.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { flattenOnWhite } from "./gt.ts";
import { type Img, resizeImg } from "./img.ts";

export interface Reading {
  /** Characters read wrong. */
  wrong: number;
  /** Characters compared. */
  chars: number;
}

/** Reads `pages` (in reading order) and compares them with the clean page of document `docId`. */
export type Reader = (docId: string, clean: Img, pages: Img[]) => Promise<Reading>;

interface Line {
  text: string;
  confidence: number;
}

const plain = (t: string) => t.normalize("NFKC").replace(/\s+/g, "").toLowerCase();

/** Fewest edits that turn `want` into some stretch of `have`. */
function edits(want: string, have: string): number {
  let row = new Uint16Array(have.length + 1);
  for (let i = 1; i <= want.length; i++) {
    const next = new Uint16Array(have.length + 1);
    next[0] = i;
    for (let j = 1; j <= have.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (want[i - 1] === have[j - 1] ? 0 : 1));
    row = next;
  }
  let best = want.length;
  for (const v of row) if (v < best) best = v;
  return best;
}

export async function pageReader(here: string, outDir: string): Promise<Reader | null> {
  let read: (img: Img) => Promise<Line[]>;
  try {
    const ocr = path.resolve(here, "../../ocr");
    const { createNodeOcr } = await import(pathToFileURL(path.join(ocr, "src/node.ts")).href);
    const engine = await createNodeOcr(path.join(ocr, "models"), 4);
    read = async (img) => {
      const r = await engine.read(flattenOnWhite(img));
      const lines = (r.lines ?? r.pages?.[0]?.lines) as Line[];
      return lines.map((l) => ({ text: l.text, confidence: l.confidence }));
    };
    await read({ width: 64, height: 64, data: new Uint8ClampedArray(64 * 64 * 4).fill(255) });
  } catch {
    return null;
  }
  const known = new Map<string, string[]>();
  const units = async (docId: string, clean: Img): Promise<string[]> => {
    const hit = known.get(docId);
    if (hit) return hit;
    const file = path.join(outDir, "gt", docId, "lines.json");
    let lines: Line[];
    if (fs.existsSync(file)) lines = JSON.parse(fs.readFileSync(file, "utf8")) as Line[];
    else {
      const long = Math.max(clean.width, clean.height);
      const k = long < 1600 ? 1600 / long : long > 3600 ? 3600 / long : 1;
      lines = await read(k === 1 ? clean : resizeImg(flattenOnWhite(clean), Math.round(clean.width * k), Math.round(clean.height * k)));
      fs.writeFileSync(file, JSON.stringify(lines));
    }
    const sure = lines.filter((l) => l.confidence >= 0.93 && plain(l.text).length >= 3).map((l) => plain(l.text));
    known.set(docId, sure);
    return sure;
  };
  return async (docId, clean, pages) => {
    const want = await units(docId, clean);
    let have = "";
    for (const p of pages) have += plain((await read(p)).map((l) => l.text).join(""));
    let wrong = 0;
    let chars = 0;
    for (const w of want) {
      wrong += edits(w, have);
      chars += w.length;
    }
    return { wrong, chars };
  };
}
