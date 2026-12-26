/**
 * 28 drawn worksheets (402 exercises, printed questions with answers in handwriting fonts), read by
 * the two OCR engines of the apps: PP-OCRv6 and Apple Vision. The recognised text is frozen here,
 * with all its mistakes. 14 sheets were used while writing the rules ("tune"). The other 14 ("held")
 * were set aside, but looked at after their first run, so they no longer show how well new sheets go.
 *
 * For that: a last set of 14 sheets (201 exercises) that nobody looked at before or after, measured
 * once on 2026-12-22. PP-OCR: 197 right verdicts, 2 unsure, 2 missed, no wrong verdict, one wrong
 * "correct answer". Apple Vision: 171 right verdicts, 3 right answers called wrong, 2 unsure, 25
 * missed, most of them stacked fractions. Handwriting fonts are tidier than children: expect less.
 */
import { describe, expect, it } from "vitest";
import type { OcrPage } from "../../types.ts";
import { gradeArithmetic } from "../index.ts";
import { questionKey } from "../merge.ts";
import raw from "./worksheets.json" with { type: "json" };

type Line = [string, number[], [string, number[], number][]];
interface Sheet {
  set: "tune" | "held";
  name: string;
  /** question, what was written (null: nothing), verdict, right answer */
  items: [string, string | null, "right" | "wrong" | "blank", string][];
  ppocr: Line[];
  vision: Line[];
}
const sheets = raw as unknown as Sheet[];

function toPage(lines: Line[]): OcrPage {
  return {
    page: 1,
    text: lines.map((l) => l[0]).join("\n"),
    lines: lines.map(([text, box, words]) => ({ text, box: box as [number, number, number, number], words: words.map(([t, b, c]) => ({ text: t, box: b as [number, number, number, number], confidence: c })) })),
  };
}

interface Score {
  n: number;
  ok: number;
  falseRight: string[];
  falseWrong: string[];
}

function score(set: Sheet["set"], engine: "ppocr" | "vision"): Score {
  const s: Score = { n: 0, ok: 0, falseRight: [], falseWrong: [] };
  for (const sheet of sheets.filter((x) => x.set === set)) {
    const left = [...gradeArithmetic([toPage(sheet[engine])], { locale: "zh-Hant" }).items];
    for (const [q, a, v] of sheet.items) {
      s.n++;
      const i = left.findIndex((x) => questionKey(x.question) === questionKey(q));
      if (i < 0) continue;
      const [g] = left.splice(i, 1);
      const got = g!.answer === null ? "blank" : g!.verdict;
      if (got === v) s.ok++;
      else if (got === "right") s.falseRight.push(`${sheet.name}: ${q} ${a}`);
      else if (got === "wrong") s.falseWrong.push(`${sheet.name}: ${q} ${a}`);
    }
  }
  return s;
}

describe("recognised worksheets", () => {
  // Measured on 2026-12-22: PP-OCR 200 and 197 of 201, Vision 168 and 173. An exercise counts only
  // when its question, with the right sign, and its verdict are both correct.
  it.each([
    ["tune", "ppocr", 200],
    ["held", "ppocr", 196],
    ["tune", "vision", 168],
    ["held", "vision", 173],
  ] as const)("%s sheets, %s", (set, engine, atLeast) => {
    const s = score(set, engine);
    expect(s.n).toBe(201);
    // Praise for a wrong answer, or a red mark on a right one, is worse than no verdict.
    expect(s.falseRight).toEqual([]);
    expect(s.falseWrong).toEqual([]);
    expect(s.ok).toBeGreaterThanOrEqual(atLeast);
  });

  it("boxes enclose the exercise and the answer", () => {
    const sheet = sheets.find((x) => x.name === "a-basic")!;
    const { items } = gradeArithmetic([toPage(sheet.ppocr)]);
    for (const x of items) {
      const [x0, y0, x1, y1] = x.box!;
      expect(x1 - x0).toBeGreaterThan(0.1);
      expect(y1 - y0).toBeLessThan(0.1);
      if (x.answer === null) continue;
      const [a0, b0, a1, b1] = x.answerBox!;
      expect(a0).toBeGreaterThan(x0);
      expect(a1).toBeLessThanOrEqual(x1 + 1e-6);
      expect(b0).toBeGreaterThanOrEqual(y0 - 1e-6);
      expect(b1).toBeLessThanOrEqual(y1 + 1e-6);
    }
    // Two columns on the page: 16 exercises in reading order.
    expect(items.map((x) => x.number)).toEqual(Array.from({ length: 16 }, (_, i) => `(${i + 1})`));
  });
});
