/** Text from right to left: the order of a line, what the Arabic reader leaves out, pages laid out from the right. */
import { describe, expect, it } from "vitest";
import { columnsAcross, documentText, runsFromTheRight, type TableBlock, type TextBlock, type TextLine, type TextQuad } from "../src/index.ts";
import { boundsOf } from "../src/geometry.ts";
import { layoutPage } from "../src/layout/index.ts";
import { reach } from "../src/letterforms.ts";
import { piecesOf } from "../src/pieces.ts";
import { textWidth } from "../src/metrics.ts";
import { type Decoded, Pyramid } from "../src/recognize.ts";
import { better, cutClose, inPersian, letterCount, logical, strangersIn, withStrangers } from "../src/scripts/arabic.ts";
import { chooseReaders, halfGreek } from "../src/scripts/choose.ts";
import { HEIGHT, type Strip } from "../src/scripts/guess.ts";
import { inThai } from "../src/scripts/letters-of.ts";
import { arabicPage, leftward } from "./helpers.ts";

/** Characters side by side over the whole line, as a reader gives them: from left to right. */
function onPaper(text: string, score = 0.95): Decoded {
  const n = Array.from(text).length;
  return { text, confidence: score, spans: Array.from({ length: n }, (_, i) => [i / n, (i + 1) / n]).flat(), scores: new Array<number>(n).fill(score) };
}
/** What stands on the paper from left to right when this is written from right to left (no numbers or Latin words in it). */
const back = (text: string): string => Array.from(text).reverse().join("");
const read = (paper: string): string => logical(onPaper(paper)).text;

describe("a line from right to left", () => {
  it("is read from its right end, numbers and Latin words from their left one", () => {
    expect(read(back("السلام عليكم"))).toBe("السلام عليكم");
    expect(read(`2026 ${back("يناير")} 5`)).toBe("5 يناير 2026");
    expect(read(`hello@example.com ${back("البريد")}`)).toBe("البريد hello@example.com");
    expect(read(`.${back("كتابا")} 1250 ${back("وصل")}`)).toBe("وصل 1250 كتابا.");
    expect(read(`١٢٥ ${back("المبلغ")}`)).toBe("المبلغ ١٢٥");
  });

  it("puts groups of numbers in the order they are said in", () => {
    // A phone number and pages run from the right group to the left one, dates and amounts do not.
    expect(read(`1234-0000 ${back("هاتف")}`)).toBe("هاتف 0000-1234");
    expect(read(`5678-011 ${back("هاتف")}`)).toBe("هاتف 011-5678");
    expect(read(`108-101 ${back("الصفحات")}`)).toBe("الصفحات 101-108");
    expect(read(`1 250 000 ${back("المبلغ")}`)).toBe("المبلغ 1 250 000");
    expect(read(`2026-01-05 ${back("التاريخ")}`)).toBe("التاريخ 2026-01-05");
    expect(read(`%15 ${back("الضريبة")}`)).toBe("الضريبة 15%");
    // The comma of thousands comes back as an Arabic one: 12,500.00 is no list of two numbers. "3 and 7" are.
    expect(read(`${back("درهم")} 12،500.00 ${back("الصافي")}`)).toBe("الصافي 12،500.00 درهم");
    expect(read(`١،٢٥٠،٠٠٠ ${back("المبلغ")}`)).toBe("المبلغ ١،٢٥٠،٠٠٠");
    expect(read(`${back("جنيه")} 1 ،250.00`)).toBe("1،250.00 جنيه");
    // With money behind it, "9 ,500" is one number as well.
    expect(read(`${back("درهم")} 9 ،500 ${back("قدره")}`)).toBe("قدره 9،500 درهم");
    expect(read(`${back("ريال")} #1،200.00# ${back("وقدره")}`)).toBe("وقدره #1،200.00# ريال");
    expect(read(`7،3 ${back("المواد")}`)).toBe("المواد 3،7");
    expect(read(`7 ،250 ${back("المواد")}`)).toBe("المواد 250، 7");
    expect(read(`${back("م")} 09:41 2026 ${back("ديسمبر")} 3`)).toBe("3 ديسمبر 2026 09:41 م");
    expect(read(`17:00 - 09:00 ${back("الدوام")}`)).toBe("الدوام 09:00 - 17:00");
    expect(read(`09:00 - 17:00 ${back("الدوام")}`)).toBe("الدوام 09:00 - 17:00");
    // One day in two calendars: the right one is said first. An Egyptian identity card shows its number in the order of reading.
    expect(read(`09/08/1988 ١٤٠٨/١٢/٢٦ ${back("الميلاد")}`)).toBe("الميلاد ١٤٠٨/١٢/٢٦ 09/08/1988");
    expect(read("٢ ٨٨٠٨٠٩ ٠٠ ٠٤١٧ ٠")).toBe("٢ ٨٨٠٨٠٩ ٠٠ ٠٤١٧ ٠");
  });

  it("turns brackets round and puts a full stop behind its word", () => {
    expect(read(`(${back("مصر")}) ${back("القاهرة")}`)).toBe("القاهرة (مصر)");
    expect(read(`. ${back("شكرا")}`)).toBe("شكرا.");
  });

  it("counts places from its right end", () => {
    const l = logical(onPaper(`26 ${back("عام")}`));
    expect(l.text).toBe("عام 26");
    // The first letter is at the start of the line, the "2" at its very end, beyond the "6".
    expect([l.spans[0], l.spans[2 * 4]!.toFixed(3), l.spans[2 * 5]!.toFixed(3)]).toEqual([0, (5 / 6).toFixed(3), (4 / 6).toFixed(3)]);
  });

  it("keeps the direction of a line that only has an Arabic word in it", () => {
    expect(logical(onPaper(`Cairo (${back("القاهرة")}) 2026`), false).text).toBe("Cairo (القاهرة) 2026");
  });

  it("is known by its letters", () => {
    expect(["السلام عليكم 2026", "The city of Cairo (القاهرة)", "2026-01-05", "範例公司"].map(runsFromTheRight)).toEqual([true, false, false, false]);
  });

  it("has Persian letters in a Persian text", () => {
    expect(inPersian("كتاب هاي")).toBe("کتاب های");
    expect(inPersian("١٤٠٥/٠٩/١٤")).toBe("۱۴۰۵/۰۹/۱۴");
    // Half of its gafs come back as kafs: put right where no kaf can stand, and only there.
    expect(inPersian("كواهي فروشكاه، نام خانوادكی، شركت بازركانی، سپاسكزاریم، انكلیسی، دیكر، تصمیم\u200cكیری")).toBe("گواهی فروشگاه، نام خانوادگی، شرکت بازرگانی، سپاسگزاریم، انگلیسی، دیگر، تصمیم\u200cگیری");
    const words = "بانکی، اندکی، کارکرد، کارکنان، کودکان، پزشکی، مبلغ کل، نکاح، مدارک، کارت، کیریباتی";
    expect(inPersian(words)).toBe(words);
    expect(letterCount("سلام abc 12")).toEqual({ arabic: 4, all: 7 });
  });
});

/** Ink on a line: boxes in px. */
function drawn(width: number, ...ink: [x0: number, x1: number, y0: number, y1: number][]): Strip {
  const data = new Float32Array(width * HEIGHT);
  for (const [x0, x1, y0, y1] of ink) for (let y = Math.round(y0); y < Math.round(y1); y++) for (let x = x0; x < x1; x++) data[y * width + x] = 1;
  return { data, channels: 1, width, height: HEIGHT, used: width };
}
/** Characters at these places (middles, px). */
const at = (width: number, ...chars: [c: string, x: number][]): Decoded => ({ text: chars.map((c) => c[0]).join(""), confidence: 0.95, spans: chars.flatMap(([, x]) => [(x - 2) / width, (x + 2) / width]), scores: chars.map(() => 0.95) });

describe("what the Arabic reader leaves out", () => {
  const H = HEIGHT;
  // "12،" and a word to the left of it, a full stop at the end: from left to right ". كتاب ، 1 2 رقم".
  const line = drawn(200, [4, 8, 0.7 * H, 0.8 * H], [16, 50, 0.3 * H, 0.8 * H], [62, 67, 0.6 * H, 0.85 * H], [72, 75, 0.25 * H, 0.75 * H], [79, 88, 0.25 * H, 0.75 * H], [110, 150, 0.3 * H, 0.8 * H]);
  const got = at(200, ["ب", 22], ["ك", 44], ["،", 70], ["م", 116], ["ر", 144]);

  it("is found by its ink, also right beside a comma", () => {
    const found = strangersIn(got, line);
    expect(found.map((s) => [Math.round(s.from * 200), Math.round(s.to * 200), s.mark])).toEqual([[4, 8, "."], [72, 88, undefined]]);
  });

  it("is put where it stands, with blanks where the paper has them", () => {
    const found = strangersIn(got, line);
    const whole = withStrangers(got, line, found.map((s) => ({ ...s, read: s.mark ? null : onPaper("12") })));
    expect(logical(whole).text).toBe("رم 12،كب.");
  });

  it("is a full stop close to its word, not a dot of the letter", () => {
    const line = drawn(100, [10, 14, 0.7 * H, 0.8 * H], [17, 30, 0.3 * H, 0.8 * H], [34, 60, 0.3 * H, 0.8 * H]);
    const got = at(100, ["ة", 17], ["ر", 45]);
    const found = strangersIn(got, line);
    expect(found.map((s) => s.mark)).toEqual(["."]);
    expect(logical(withStrangers(got, line, found)).text).toBe("رة.");
  });

  it("ends its line when no ink stands beyond it, wherever the reader has the last letter", () => {
    // The places of the letters are not exact: here the alef seems to stand beyond the full stop.
    const line = drawn(100, [4, 8, 0.7 * H, 0.8 * H], [11, 14, 0.25 * H, 0.8 * H], [18, 40, 0.3 * H, 0.8 * H]);
    const got = at(100, ["ا", 5], ["ه", 25], ["ت", 36]);
    expect(logical(withStrangers(got, line, strangersIn(got, line))).text).toBe("تها.");
  });

  it("is a colon, whose points are no noon", () => {
    // ":موجر" from left to right, and what the reader made of the colon.
    const line = drawn(100, [6, 9, 0.35 * H, 0.45 * H], [6, 9, 0.7 * H, 0.8 * H], [18, 28, 0.45 * H, 0.9 * H], [32, 70, 0.3 * H, 0.8 * H]);
    const got = at(100, ["ن", 11], ["ر", 23], ["ج", 40], ["م", 60]);
    got.scores[0] = 0.5;
    const whole = (read: Decoded): string => logical(withStrangers(read, line, strangersIn(read, line))).text;
    expect(whole(got)).toBe("مجر:");
    // One the reader is sure of is a letter: "الآن:".
    expect(whole({ ...got, scores: [0.97, 0.95, 0.95, 0.95] })).toBe("مجرن:");
  });

  it("is a whole Latin word, also when one of its letters looked like an alef", () => {
    // "hello": the reader saw a letter of its own in the "l".
    const line = drawn(120, [10, 18, 0.3 * H, 0.75 * H], [20, 27, 0.4 * H, 0.75 * H], [29, 31, 0.25 * H, 0.75 * H], [33, 35, 0.25 * H, 0.75 * H], [37, 45, 0.4 * H, 0.75 * H], [60, 100, 0.3 * H, 0.8 * H]);
    const got = at(120, ["ا", 30], ["ي", 70], ["ف", 90]);
    const found = strangersIn(got, line);
    expect(found.map((s) => [Math.round(s.from * 120), Math.round(s.to * 120)])).toEqual([[10, 45]]);
    expect(logical(withStrangers(got, line, found.map((s) => ({ ...s, read: onPaper("hello") })))).text).toBe("في hello");
  });

  it("is read by the reader that knows it", () => {
    expect(better(onPaper("2026", 0.98), onPaper("٢٠", 0.4))?.text).toBe("2026");
    expect(better(onPaper("YAO", 0.6), onPaper("٢٠٢٦", 0.9))?.text).toBe("٢٠٢٦");
    expect(better(onPaper("~", 0.2), onPaper("", 0))).toBeNull();
  });
});

describe("a line for the Arabic reader", () => {
  /** White paper 200 × 100 with ink in these rows, columns 20 to 180. */
  const paper = (from: number, to: number): Pyramid => {
    const data = new Uint8ClampedArray(200 * 100 * 4).fill(255);
    for (let y = from; y < to; y++) for (let x = 20; x < 180; x++) data.fill(0, (y * 200 + x) * 4, (y * 200 + x) * 4 + 3);
    return new Pyramid({ width: 200, height: 100, data });
  };
  const LINE: TextQuad = [{ x: 0, y: 10 }, { x: 200, y: 10 }, { x: 200, y: 74 }, { x: 0, y: 74 }];
  const heights = (page: Pyramid, line = LINE, scale = 1): [number, number] => {
    const [a, b, c, d] = cutClose(page, [line], scale)[0]!;
    expect([a.x, b.x, c.x, d.x]).toEqual([line[0].x, line[1].x, line[2].x, line[3].x]);
    return [a.y, c.y];
  };

  it("is cut down to its ink, so that narrow letters have room", () => {
    expect(heights(paper(24, 60))).toEqual([24, 60]);
    // The picture is half as large as the page the lines belong to.
    expect(heights(paper(24, 60), LINE.map((p) => ({ x: 2 * p.x, y: 2 * p.y })) as TextQuad, 0.5)).toEqual([48, 120]);
  });

  it("keeps half of its height around a dash, and all of it where nothing is printed", () => {
    expect(heights(paper(40, 44))).toEqual([26, 58]);
    expect(heights(paper(12, 16))).toEqual([10, 42]);
    expect(heights(paper(0, 0))).toEqual([10, 74]);
  });
});

describe("a page from right to left", () => {
  const { page, rows, lines } = arabicPage();
  const text = page.blocks.filter((b): b is TextBlock => b.type === "text");
  const table = page.blocks.find((b): b is TableBlock => b.type === "table")!;

  it("says so, and keeps the places on the paper", () => {
    expect(page.rtl).toBe(true);
    const body = text.find((b) => b.text.startsWith("شكرا"))!;
    expect(body.box[2]).toBeCloseTo(1100, 0);
    expect(body.align).toBe("right");
    expect(page.lines.map((l) => l.text).sort()).toEqual(lines.map((l) => l.text).sort());
  });

  it("has the right column of a table first", () => {
    expect(table.columns).toBe(3);
    expect(rows.map((_, r) => table.cells.filter((c) => c.row === r).sort((a, b) => a.column - b.column).map((c) => c.text))).toEqual(rows);
    expect(table.columnEdges.map(Math.round)).toEqual([90, 580, 880, 1100]);
    // Boxes are those of the paper: the first column is on the right.
    expect(table.cells.find((c) => c.row === 1 && c.column === 0)!.box[2]).toBeGreaterThan(1000);
    expect(documentText({ version: 1, pages: [page], languages: ["ar"], confidence: 1 })).toContain("خبز عربي\t3\t15");
  });

  it("puts other words where the words of a cell stood", () => {
    expect(columnsAcross(page, table).map(Math.round)).toEqual([1110, 620, 320, 100]);
    const cells = piecesOf(page).filter((p) => p.kind === "cell");
    const of = (words: string) => cells.find((p) => p.text === words)!.cell!.map(Math.round);
    expect(of("خبز عربي")).toEqual([620, 360, 1110, 410]);
    expect(of("3")).toEqual([320, 360, 620, 410]);
    expect(of("15")).toEqual([100, 360, 320, 410]);
  });

  it("is not made of one Arabic line on an English page", () => {
    const n = "A letter in English with several words on each of its lines";
    const width = textWidth(n, { family: "sans", bold: false }) * 24;
    const west = [0, 1, 2].map((i): TextLine => {
      const quad: TextQuad = [{ x: 100, y: 300 + i * 40 }, { x: 100 + width, y: 300 + i * 40 }, { x: 100 + width, y: 331 + i * 40 }, { x: 100, y: 331 + i * 40 }];
      return { text: n, quad, bounds: boundsOf(quad), confidence: 0.98, vertical: false, spans: Array.from(n).flatMap((_, k) => [k / n.length, (k + 1) / n.length]), scores: Array.from(n, () => 0.98) };
    });
    expect(layoutPage({ page: 1, width: 1200, height: 900, rotation: 0, lines: [leftward("القاهرة", 1000, 100), ...west] }).rtl).toBeUndefined();
  });
});

describe("letters of other scripts", () => {
  const sans = { family: "sans", bold: false } as const;
  it("are as wide as in the fonts that are written into Word files", () => {
    // Measured in Chrome: Arial, Tahoma, Kohinoor Devanagari.
    for (const [text, width] of [["الجنس", 2.01], ["عن طريق صديق", 5.51], ["ذكر", 1.22], ["ขอแสดงความนับถือ", 8.12], ["प्रिय श्री राजेश शर्मा जी", 8.28], ["पुस्तकालय कार्यक्रम", 7.2], ["Благодарим Вас", 7.6], ["Αγαπητή κυρία", 6.62]] as const) {
      expect(Math.abs(textWidth(text, sans) / width - 1), text).toBeLessThan(0.02);
    }
  });

  it("reach as high and as deep as they are drawn", () => {
    expect(reach("الجنس")).toEqual({ up: 0.77, down: 0.07 });
    expect(reach("ห้องสมุด")).toEqual({ up: 0.76, down: 0.2 });
    expect(reach("Total 12")).toEqual({ up: 0, down: 0 });
  });

  it("give two cells of one table the same type size", () => {
    // By an average width and the height of Latin letters "الجنس" came out nearly twice as large as "الاسم الكامل".
    const page = layoutPage({ page: 1, width: 1200, height: 900, rotation: 0, lines: ["الجنس", "الاسم الكامل", "ذكر", "عن طريق صديق"].map((t, i) => leftward(t, 1000, 100 + i * 120)) });
    const sizes = page.blocks.map((b) => (b as TextBlock).style.size);
    expect(Math.max(...sizes) / Math.min(...sizes)).toBeLessThan(1.12);
  });

  it("are put for the Latin ones in the middle of a Thai word", () => {
    expect(inThai("ทางโทsศัพท์ 02-000-1234 SMS")).toBe("ทางโทรศัพท์ 02-000-1234 SMS");
  });
});

describe("Greek", () => {
  it("is not left to the base reader, however sure that is of its letters", async () => {
    // It knows the plain letters, but none with an accent, and takes ν for v.
    const now = onPaper("Eυχαpιστοuμε για τη στnριξή σας", 0.87);
    expect(halfGreek(now.text)).toBe(true);
    expect(halfGreek("Der Winkel α = 30°")).toBe(false);
    const got = await chooseReaders([{ read: now, long: 14 }], ["grek"], async () => [onPaper("Ευχαριστούμε για τη στήριξή σας", 0.99)]);
    expect(got.read[0]!.text).toBe("Ευχαριστούμε για τη στήριξή σας");
    expect(got.by).toEqual(["grek"]);
  });
});
