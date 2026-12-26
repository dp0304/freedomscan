/** Numbers in Arabic and Persian digits: the small net that reads them, where they are looked for, a page with them. */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createOcrEngine, lineWidth, type OcrRuntime, type RgbaImage, type TextQuad } from "../src/index.ts";
import { boundsOf, dist, quadOf } from "../src/geometry.ts";
import { type Decoded, Pyramid } from "../src/recognize.ts";
import { pointsBeyond, strangersIn, stretchesIn } from "../src/scripts/arabic.ts";
import { type Digits, numbersIn, readDigits } from "../src/scripts/digits.ts";
import { HEIGHT, type Strip } from "../src/scripts/guess.ts";
import { charsetOf } from "../src/scripts/letters-of.ts";

/** Drawn numbers and words in open typefaces, 32 px high, some of them blurred: the first ones of a heap, whatever the net makes of them. */
const strips = (JSON.parse(gunzipSync(readFileSync(new URL("./digits.json.gz", import.meta.url))).toString()) as { text: string; width: number; gray: string }[]).map((s) => ({ text: s.text, width: s.width, gray: Buffer.from(s.gray, "base64") }));
const EASTERN = /[\u0660-\u0669\u06f0-\u06f9]/;
/** One kind of digits, and the signs the net does not tell apart. */
const plain = (text: string): string => text.replace(/[\u06f0-\u06f9]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x90)).replace(/[٬٫،,./]/g, ",").replace(/ /g, "").replace(/%/g, "٪");

function put(page: RgbaImage, strip: { width: number; gray: Buffer }, x: number, y: number): void {
  for (let r = 0; r < 32; r++) for (let c = 0; c < strip.width; c++) {
    const v = strip.gray[r * strip.width + c]!;
    page.data.set([v, v, v, 255], ((y + r) * page.width + x + c) * 4);
  }
}
const paper = (width: number, height: number): RgbaImage => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) });

describe("the net for eastern digits", () => {
  const read = strips.map((s) => {
    const page = paper(s.width, 32);
    put(page, s, 0, 0);
    return numbersIn(readDigits(page, [quadOf([0, 0, s.width, 32])])[0]!, true).map((n) => plain(n.text));
  });

  it("reads numbers of both kinds, days, times and amounts", () => {
    const own = strips.flatMap((s, i) => (EASTERN.test(s.text) ? [[plain(s.text), read[i]!.join("|")]] : []));
    expect(own.length).toBeGreaterThan(15);
    expect(own.filter(([want, got]) => want === got).length).toBeGreaterThanOrEqual(own.length - 1);
  });

  it("finds none in words, nor in western digits, which the base reader knows better", () => {
    const others = strips.flatMap((s, i) => (EASTERN.test(s.text) ? [] : [read[i]!]));
    expect(others.length).toBeGreaterThan(5);
    expect(others.flat()).toEqual([]);
  });
});

/** What the net might say: signs side by side, one unit apart. Blanks between two of them are no wider than between others, but "_" is. */
function said(text: string, score = 0.95): Digits {
  const chars = Array.from(text);
  const places: number[] = [];
  let x = 0;
  for (const c of chars) places.push(c === " " || c === "_" ? (x += c === "_" ? 0.6 : 0.1) - 0.05 + 0.5 : (x += 1));
  const all = x + 0.5;
  const at = places.map((p) => p / all);
  return { text: text.replace(/_/g, " "), confidence: score, scores: chars.map(() => score), at, spans: at.flatMap((m, i) => [i ? (at[i - 1]! + m) / 2 : 0, i < at.length - 1 ? (m + at[i + 1]!) / 2 : 1]) };
}
const numbers = (text: string, eastern = true): string[] => numbersIn(said(text), eastern).map((n) => n.text);

describe("numbers in what the net says", () => {
  it("stand between letters, without the marks of the sentence", () => {
    expect(numbers("?٤٥٠,٠٠٠?")).toEqual(["٤٥٠,٠٠٠"]);
    expect(numbers("?٣?٧?")).toEqual(["٣", "٧"]);
    expect(numbers(":٥٠٠.")).toEqual(["٥٠٠"]);
    expect(numbers("(٣)")).toEqual(["(٣)"]);
    expect(numbers("+٢٠١٢")).toEqual(["+٢٠١٢"]);
    expect(numbers("٪١٥")).toEqual(["٪١٥"]);
  });

  it("are not an alef or a full stop beside a letter", () => {
    expect(numbers("?١")).toEqual([]);
    expect(numbers("٠?")).toEqual([]);
    expect(numbers("٠")).toEqual(["٠"]);
    // The nought of a day stands in the middle of the line, a full stop at its foot.
    expect(numbers("٢٠٢٦/.٩/١٣")).toEqual(["٢٠٢٦/٠٩/١٣"]);
  });

  it("are not made of western digits, which look like others", () => {
    // A western nought is an eastern five. One slip in a number is put right, a telephone number is left alone.
    expect(numbers("٢0٣")).toEqual(["٢٥٣"]);
    expect(numbers("0000-1100")).toEqual([]);
    expect(numbers("4500")).toEqual([]);
    // On a page that has no such digits one that looks like them is a mistake.
    expect(numbers("٢", false)).toEqual([]);
  });

  it("keep a blank only where two digits are further apart than most", () => {
    expect(numbers("٥٠ ٠٠٠ ٠")).toEqual(["٥٠٠٠٠٠"]);
    expect(numbers("٥ ٠ ٠ ٠")).toEqual(["٥٠٠٠"]);
    expect(numbers("١٢٠_٠٠٠")).toEqual(["١٢٠ ٠٠٠"]);
  });

  it("are not believed when the net is not sure of them", () => {
    expect(numbersIn(said("٤٥٠", 0.6), true)).toEqual([]);
  });
});

describe("where numbers are looked for", () => {
  const H = HEIGHT;
  /** A line with ink in these parts: from, to, top and bottom, px. */
  const drawn = (used: number, ...ink: [number, number, number, number][]): Strip => {
    const width = Math.ceil(used / 8) * 8;
    const data = new Float32Array(H * width);
    for (const [x0, x1, y0, y1] of ink) for (let y = Math.floor(y0); y < y1; y++) data.fill(1, y * width + x0, y * width + x1);
    return { data, channels: 1, height: H, width, used };
  };
  const at = (used: number, ...chars: [string, number][]): Decoded => ({ text: chars.map((c) => c[0]).join(""), confidence: 0.9, scores: chars.map(() => 0.9), spans: chars.flatMap(([, x]) => [(x - 2) / used, (x + 2) / used]) });
  const px = (used: number, list: readonly { from: number; to: number }[]): number[][] => list.map((s) => [Math.round(s.from * used), Math.round(s.to * used)]);

  it("is all ink without a letter, also when the reader took a digit for one", () => {
    // From left to right: a word, "١٢٠", a word. The reader saw an alef in the "١".
    const line = drawn(200, [4, 50, 0.3 * H, 0.8 * H], [70, 73, 0.25 * H, 0.75 * H], [79, 88, 0.25 * H, 0.75 * H], [94, 98, 0.45 * H, 0.57 * H], [120, 190, 0.3 * H, 0.8 * H]);
    const got = at(200, ["ب", 20], ["ك", 44], ["ا", 71], ["م", 130], ["ر", 170]);
    expect(px(200, stretchesIn(got, line))).toEqual([[70, 98]]);
    // What is a number now is not read a second time.
    expect(strangersIn(got, line, [{ from: 0.34, to: 0.5 }])).toEqual([]);
    expect(px(200, strangersIn(got, line))).toEqual([[79, 88], [94, 98]]);
  });

  it("is not a full stop by itself, nor a stroke close to a word", () => {
    const line = drawn(200, [4, 8, 0.7 * H, 0.8 * H], [16, 50, 0.3 * H, 0.8 * H], [53, 56, 0.25 * H, 0.75 * H], [90, 140, 0.3 * H, 0.8 * H]);
    expect(stretchesIn(at(200, ["ب", 30], ["ر", 110]), line)).toEqual([]);
  });

  it("goes on where the text finder overlooked a row of noughts", () => {
    // "٥" and five points 24 px apart, then a word; the line was cut off behind the first point.
    const page = paper(400, 60);
    const ink = (x0: number, x1: number, y0: number, y1: number): void => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) page.data.set([0, 0, 0, 255], (y * 400 + x) * 4);
    };
    ink(40, 54, 20, 42);
    for (let i = 0; i < 5; i++) ink(64 + i * 24, 70 + i * 24, 28, 34);
    ink(230, 300, 18, 44);
    const line: TextQuad = quadOf([34, 12, 78, 50]);
    const beyond = pointsBeyond(new Pyramid(page), line, 1, true) * dist(line[0], line[1]);
    expect(78 + beyond).toBeGreaterThan(166);
    expect(78 + beyond).toBeLessThan(176);
    expect(pointsBeyond(new Pyramid(page), line, 1, false)).toBe(0);
    // The word is no part of it, and behind a word nothing follows.
    expect(pointsBeyond(new Pyramid(page), quadOf([225, 12, 306, 50]), 1, true)).toBe(0);
  });
});

describe("a page with such numbers", () => {
  /** `rows`: a word at the right of each line, and a cell with a drawn number at its left. `found`: this part of the number is all the text finder saw. */
  function page(rows: readonly { word: string; number: (typeof strips)[number]; found?: number }[]) {
    const pixels = paper(700, 60 + rows.length * 60);
    // (Words are bars here: nobody looks at their shape.)
    const bar = (x0: number, x1: number, y: number): void => {
      for (let r = 8; r < 26; r++) for (let x = x0; x < x1; x++) pixels.data.set([20, 20, 20, 255], ((y + r) * 700 + x) * 4);
    };
    rows.forEach((r, i) => {
      bar(480, 640, 40 + i * 60);
      put(pixels, r.number, 60, 40 + i * 60);
    });
    const charset = Array.from("FO.,1");
    const runtime: OcrRuntime = {
      async detectText() {
        const data = new Uint8Array(pixels.width * pixels.height);
        rows.forEach((row, i) => {
          for (let r = 6; r < 26; r++) for (const [from, to] of [[66, 54 + row.number.width * (row.found ?? 1)], [486, 634]]) data.fill(240, (40 + i * 60 + r) * 700 + from!, (40 + i * 60 + r) * 700 + Math.round(to!));
        });
        return { data, width: pixels.width, height: pixels.height, scaleX: 1, scaleY: 1 };
      },
      async recognizeText({ quads, script }) {
        return quads.map((q) => {
          const [x0, y0, , y1] = boundsOf(q);
          const row = rows[Math.max(0, Math.min(rows.length - 1, Math.round(((y0 + y1) / 2 - 56) / 60)))]!;
          // The base reader makes rubbish of the digits and nothing of the word, the Arabic one the other way round.
          const text = script === "arab" ? (x0 > 400 ? Array.from(row.word).reverse().join("") : "") : x0 > 400 ? "" : "FO.,";
          const list = script ? charsetOf(script) : ["", ...charset, " "];
          const steps = Math.ceil(lineWidth(q) / 8);
          const chars = Array.from(text);
          return { ids: chars.map((c) => list.indexOf(c)), at: chars.map((_, i) => Math.floor(((i + 0.5) / chars.length) * steps)), probs: chars.map(() => (script ? 0.97 : 0.8)), steps };
        });
      },
    };
    return createOcrEngine({ runtime, dictionary: charset }).read(pixels, { layout: "text", scripts: ["arab"], autoRotate: false });
  }
  const drawn = (text: string) => strips.find((s) => s.text === text)!;

  it("has them in cells without a letter, in the digits of its language", async () => {
    const arabic = (await page([{ word: "المجموع", number: drawn("٩٢٠٦١٨,٠٠") }, { word: "التاريخ", number: drawn("٦٣٩") }])).pages[0]!;
    expect(arabic.lines.map((l) => l.text).sort()).toEqual(["المجموع", "التاريخ", "٩٢٠٦١٨,٠٠", "٦٣٩"].sort());
    expect(arabic.lines.every((l) => l.script === "arab")).toBe(true);
    const persian = (await page([{ word: "تاریخ چاپ گزارش", number: drawn("۱۶۳۹") }, { word: "پرداخت اجاره", number: drawn("۱۵۹۲") }])).pages[0]!;
    expect(persian.lines.map((l) => l.text)).toEqual(expect.arrayContaining(["۱۶۳۹", "۱۵۹۲"]));
  });

  it("has all their noughts, however many of them the text finder missed", async () => {
    const [p] = (await page([{ word: "المبلغ", number: drawn("٥,٠٠٠"), found: 0.62 }, { word: "التاريخ", number: drawn("٦٣٩") }])).pages;
    const amount = p!.lines.find((l) => /^٥/.test(l.text))!;
    expect(amount.text.replace("٬", ",")).toBe("٥,٠٠٠");
    // Its box has grown with it.
    expect(amount.bounds[2] - amount.bounds[0]).toBeGreaterThan(0.85 * drawn("٥,٠٠٠").width);
  });
});
