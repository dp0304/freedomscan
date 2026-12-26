import type { RgbaImage } from "@freedomscan/imaging";
import { describe, expect, it } from "vitest";
import { cleanLatex } from "../src/formula/latex.ts";
import { FORMULA_SIDE, formulaSquares, type Grey } from "../src/formula/picture.ts";
import { type FormulaRun, judge, readFormula, understood } from "../src/formula/read.ts";
import { TOKENS } from "../src/formula/tokens.ts";

describe("LaTeX of the network", () => {
  it("is written as people write it", () => {
    const cases: [string, string][] = [
      ["x = { \\frac { - b \\pm { \\sqrt { b ^ { 2 } - 4 a c } } } { 2 a } }", "x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}"],
      ["f ( x ) = \\left\\{ \\begin{array} { l l } { x , } & { \\mathrm { i f ~ } x > 0 } \\\\ { 0 , } & { x \\leq 0 } \\end{array} \\right.", "f(x)=\\begin{cases} x, & \\text{if }x>0 \\\\ 0, & x\\leq0 \\end{cases}"],
      ["\\left( \\begin{array} { c c } { 1 } & { 2 } \\\\ { 3 } & { 4 } \\end{array} \\right)", "\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}"],
      ["\\operatorname { s i n } \\theta \\, = \\, { \\bf F }", "\\sin\\theta=\\mathbf{F}"],
      ["\\root 3 \\of { 2 7 }", "\\sqrt[3]{27}"],
      // LaTeX takes a power behind a prime, but not behind an index.
      ["\\lambda _ { i } ^ { \\prime \\beta }", "\\lambda'^{\\beta}_i"],
    ];
    for (const [raw, tidy] of cases) expect(cleanLatex(raw)).toBe(tidy);
  });
  it("writes several lines behind a brace in one way, or two readings of them would never agree", () => {
    const cases = "\\begin{cases} x^2, & x\\geq0 \\\\ -x, & x<0 \\end{cases}";
    expect(cleanLatex("\\left\\{ \\begin{aligned} & x ^ { 2 } , & & x \\geq 0 \\\\ & - x , & & x < 0 \\end{aligned} \\right.")).toBe(cases);
    expect(cleanLatex("\\left\\{ \\begin{array} { l l } x ^ { 2 } , & x \\geq 0 \\\\ - x , & x < 0 \\end{array} \\right.")).toBe(cases);
    expect(cleanLatex("\\left\\{ \\begin{array} { r c l } x + y & = & 3 \\\\ x - y & = & 1 \\end{array} \\right.")).toBe("\\begin{cases} x+y=3 \\\\ x-y=1 \\end{cases}");
  });
  it("has plain letters where a formula was typed like other text, and keeps faces that mean something", () => {
    expect(cleanLatex("2 \\mathrm{a} + 3 \\mathrm{b} = 5 \\mathrm{a b}")).toBe("2a+3b=5ab");
    expect(cleanLatex("\\begin{array} { l l } \\mathbf{a}^{6} & \\div \\mathbf{a}^{2} = \\mathbf{a}^{4} \\end{array}")).toBe("a^6\\div a^2=a^4");
    expect(cleanLatex("\\angle \\mathrm{C} = 9 0 ^ { \\circ }")).toBe("\\angle C=90^{\\circ}");
    for (const tex of ["\\mathbf{A}\\mathbf{x}=\\mathbf{b}", "\\int f(x)\\,\\mathrm{d}x", "2\\mathrm{H}_2\\mathrm{O}", "v=5\\,\\mathrm{m/s}", "12\\ \\mathrm{kg}"]) expect(cleanLatex(tex)).toBe(tex);
    expect(cleanLatex("1 0 9 / _ { 0 } + 2 5 ^ { 0 } / _ { 0 } = 1 / _ { 4 } x")).toBe("10\\%+25\\%=\\frac{1}{4}x");
    // The full stop of a Chinese sentence.
    expect(cleanLatex("x - y = 2 _ { \\circ }")).toBe("x-y=2");
  });
  it("is repaired where it breaks off", () => {
    expect(cleanLatex("\\frac { a } { b")).toBe("\\frac{a}{b}");
    expect(cleanLatex("\\left( \\frac { a } { b }")).toBe("\\left(\\frac{a}{b}\\right.");
    expect(cleanLatex("a } + \\right) \\end{array} b ^")).toBe("a+)b");
    expect(cleanLatex("x ^ { 2 } ^ { 3 }")).toBe("x^{23}");
    expect(cleanLatex("\\pix + \\qqqq")).toBe("\\pi x+");
  });
});

describe("the picture of a formula", () => {
  /** Paper with bars of ink: `[x0, y0, x1, y1]`. */
  const paper = (width: number, height: number, light: (x: number) => number, ink: number, bars: [number, number, number, number][]): RgbaImage => {
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const v = bars.some(([a, b, c, d]) => x >= a && x < c && y >= b && y < d) ? ink : light(x);
        data.set([v, v, v], (y * width + x) * 4);
      }
    }
    return { width, height, data };
  };
  /** Share of the square that is ink, and where it begins and ends, in the middle row. */
  const row = (g: Grey, dark: number): [number, number] => {
    const mid = Array.from(g.data.subarray((FORMULA_SIDE / 2) * FORMULA_SIDE, (FORMULA_SIDE / 2 + 1) * FORMULA_SIDE));
    return [mid.findIndex((v) => v < dark), mid.findLastIndex((v) => v < dark)];
  };
  it("is cut to the ink, whatever the light, and dust does not count", () => {
    const shade = (x: number) => 230 - x / 8;
    const [tight, loose] = formulaSquares(paper(600, 300, shade, 40, [[200, 100, 400, 200], [20, 20, 22, 22]]))!;
    expect([tight.width, tight.height, tight.data.length]).toEqual([FORMULA_SIDE, FORMULA_SIDE, FORMULA_SIDE ** 2]);
    // 200 px of ink with 12 px of paper on both sides, then with 30.
    const [a, b] = row(tight, 120);
    expect(Math.abs(a - (12 / 224) * FORMULA_SIDE) < 3 && Math.abs(b - (212 / 224) * FORMULA_SIDE) < 3).toBe(true);
    const [c, d] = row(loose, 120);
    expect(Math.abs(c - (30 / 260) * FORMULA_SIDE) < 3 && Math.abs(d - (230 / 260) * FORMULA_SIDE) < 3).toBe(true);
    // The grey of the paper stays: the network reads that better than white.
    expect(tight.data[0]).toBeLessThan(215);
  });
  it("is dark on light, also from a blackboard", () => {
    const [tight] = formulaSquares(paper(400, 200, () => 40, 230, [[100, 80, 300, 120]]))!;
    expect(tight.data[0]! > 180 && tight.data[(FORMULA_SIDE / 2) * (FORMULA_SIDE + 1)]! < 60).toBe(true);
  });
  it("is nothing on empty paper", () => {
    expect(formulaSquares(paper(300, 100, (x) => 220 - x / 10, 0, []))).toBe(null);
  });
});

describe("reading", () => {
  /** What the network would say for a formula, written as its tokens. */
  const says = (tex: string, sure = 0.99, ends = true): FormulaRun => {
    const ids: number[] = [];
    for (let rest = tex; rest !== ""; ) {
      const token = TOKENS.reduce((best, t) => (t.length > best.length && rest.startsWith(t) ? t : best), "");
      if (token === "") throw new Error(`no token for ${rest}`);
      ids.push(TOKENS.indexOf(token));
      rest = rest.slice(token.length);
    }
    if (ends) ids.push(2);
    return { ids: BigInt64Array.from(ids, BigInt), probs: ids.map(() => sure) };
  };
  it("puts tokens together", () => {
    expect(understood(says("\\frac{a}{b}+1")).tex).toBe("\\frac{a}{b}+1");
    // A network that repeats itself never comes to an end.
    expect(understood(says("1+1+1+1", 0.99, false)).sure).toBe(0);
  });
  it("trusts what is read the same way twice, and says so when it isn't", async () => {
    const read = (a: FormulaRun, b: FormulaRun) => readFormula({ run: async (which: FormulaRun) => which }, [a, b]);
    expect(await read(says("x^{2}+1"), says("x^2 + 1"))).toEqual({ tex: "x^2+1", trust: "good" });
    expect(await read(says("x+y+z=1", 0.95), says("x+y+2=1", 0.98))).toEqual({ tex: "x+y+2=1", trust: "check" });
    expect(await read(says("x+y=1"), says("\\frac{a}{b}"))).toEqual({ tex: "", trust: "none" });
    expect(await read(says("x+y+z=1", 0.6), says("x+y+2=1", 0.7))).toEqual({ tex: "", trust: "none" });
    expect(await readFormula({ run: async () => says("x") }, null)).toEqual({ tex: "", trust: "none" });
    expect(judge({ tex: "a\\leq b", sure: 0.98 }, { tex: "a\\le b", sure: 0.97 }).trust).toBe("good");
    // Probably CD = ½ AB.
    expect(judge({ tex: "CD=V_2AB", sure: 0.98 }, { tex: "CD=V_2AB", sure: 0.97 }).trust).toBe("check");
    expect(judge({ tex: "V_1=V_2", sure: 0.98 }, { tex: "V_1=V_2", sure: 0.97 }).trust).toBe("good");
    // Upright, slanted or bold: the same formula. What only one of them saw as bold isn't.
    expect(judge({ tex: "\\mathbf{y}<0+k", sure: 0.98 }, { tex: "\\mathrm{y}<0+k", sure: 0.93 })).toEqual({ tex: "\\mathrm{y}<0+k", trust: "good" });
  });
});
