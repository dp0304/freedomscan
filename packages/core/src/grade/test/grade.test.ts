import { describe, expect, it } from "vitest";
import type { Locale } from "@freedomscan/schema";
import { gradeArithmetic, mergeGrades, solveArithmetic, summarizeGrades } from "../index.ts";
import type { GradeItem } from "../types.ts";

/** "question | answer | verdict | correct" */
const line = (x: GradeItem): string => [x.question, x.answer ?? "–", x.verdict, x.correct ?? "–"].join(" | ");
const grade = (text: string, locale: Locale = "zh-Hant"): string[] => gradeArithmetic(text, { locale }).items.map(line);
const one = (text: string, locale: Locale = "zh-Hant"): GradeItem => {
  const { items } = gradeArithmetic(text, { locale });
  expect(items, text).toHaveLength(1);
  return items[0]!;
};

describe("sums in one line", () => {
  it.each([
    ["36+47=83", "36 + 47 = | 83 | right | 83"],
    ["36 + 47 = 73", "36 + 47 = | 73 | wrong | 83"],
    ["36 + 47 =", "36 + 47 = | – | unsure | 83"],
    ["3×(5+2)=21", "3 × (5 + 2) = | 21 | right | 21"],
    ["0.1+0.2=0.3", "0.1 + 0.2 = | 0.3 | right | 0.3"],
    ["1/2+1/3=5/6", "1/2 + 1/3 = | 5/6 | right | 5/6"],
    ["1 1/2 + 1/2 = 2", "1 1/2 + 1/2 = | 2 | right | 2"],
    ["1½ + ½ = 2", "1 1/2 + 1/2 = | 2 | right | 2"],
    ["4分之3 - 4分之1 = 2分之1", "3/4 - 1/4 = | 1/2 | right | 1/2"],
    ["5 - 8 = -3", "5 - 8 = | -3 | right | -3"],
    ["2²+3²=13", "2² + 3² = | 13 | right | 13"],
    ["12345679 × 9 = 111111111", "12345679 × 9 = | 111111111 | right | 111111111"],
    ["1,234 + 5,678 = 6,912", "1,234 + 5,678 = | 6,912 | right | 6,912"],
    ["12÷3=4(個)", "12 ÷ 3 = | 4(個) | right | 4(個)"],
    ["25% = 1/4", "25% = | 1/4 | right | 1/4"],
  ])("%s", (text, want) => expect(grade(text)).toEqual([want]));

  it("remainders, in the notation of the page", () => {
    expect(grade("17÷5=3……2")).toEqual(["17 ÷ 5 = | 3……2 | right | 3……2"]);
    expect(grade("17÷5=3")).toEqual(["17 ÷ 5 = | 3 | wrong | 3……2"]);
    expect(one("17÷5=3").explanation).toBe("漏寫了餘數 2。");
    expect(one("17÷5=2……7").explanation).toBe("餘數要比除數 5 小。");
    expect(grade("17 ÷ 5 = 3 R 1", "en")).toEqual(["17 ÷ 5 = | 3 R 1 | wrong | 3 R 2"]);
  });

  it("explains typical slips", () => {
    expect(one("47+38=75").explanation).toContain("可能忘了進位");
    expect(one("100-37=73", "zh-Hans").explanation).toContain("可能忘了退位");
    expect(one("1/2+1/3=2/5", "en").explanation).toContain("The denominators are not added");
    expect(one("1/2 + 1/4 = 6/8").explanation).toBe("答對了，還可以約分成 3/4。");
    expect(one("25×4+30=90+30=120").explanation).toBe("第 1 步和上一步不相等。");
  });

  it("comparisons, empty places and equations", () => {
    expect(grade("3/4 < 2/3")).toEqual(["3/4 ○ 2/3 | < | wrong | >"]);
    expect(grade("0.5 ○ 1/2")).toEqual(["0.5 ○ 1/2 | – | unsure | ="]);
    expect(grade("8+( )=15")).toEqual(["8 + ( ) = 15 | – | unsure | 7"]);
    expect(grade("8+(6)=15")).toEqual(["8 + ( ) = 15 | 6 | wrong | 7"]);
    expect(grade("8 ○ 2 = 4")).toEqual(["8 ○ 2 = 4 | – | unsure | ÷"]);
    expect(grade("x + 5 = 12, x = 8")).toEqual(["x + 5 = 12 | x = 8 | wrong | x = 7"]);
    expect(grade("2x+5=15\n2x=10\nx=5")).toEqual(["2x + 5 = 15 | x = 5 | right | x = 5"]);
    expect(grade("x²=9 x=±3")).toEqual(["x² = 9 | x = 3 或 x = -3 | right | x = 3 或 x = -3"]);
  });

  it("units", () => {
    expect(grade("3 m 20 cm = 320 cm")).toEqual(["3 m 20 cm = | 320 cm | right | 320 cm"]);
    expect(grade("3公尺20公分=302公分")).toEqual(["3公尺20公分 = | 302公分 | wrong | 320公分"]);
    expect(grade("2小時30分=150分鐘")).toEqual(["2小時30分 = | 150分鐘 | right | 150分鐘"]);
    expect(grade("5元3角=53角")).toEqual(["5元3角 = | 53角 | right | 53角"]);
    expect(grade("320 cm = ( ) m ( ) cm")).toEqual(["320 cm = ( ) m ( ) cm | – | unsure | 3 m 20 cm"]);
    expect(one("3 cm × 4 cm = 12 cm").explanation).toBe("數字對了，但單位應該是 cm²。");
  });

  it("rounded results are neither right nor wrong", () => {
    expect(one("10÷3=3.33").verdict).toBe("unsure");
    expect(one("398+203≈600").verdict).toBe("right");
  });

  it("decimal comma where people write it", () => {
    expect(grade("1,5 + 2,5 = 4", "fr")).toEqual(["1,5 + 2,5 = | 4 | right | 4"]);
    expect(grade("0,5 × 3 = 1,6", "de")).toEqual(["0,5 × 3 = | 1,6 | wrong | 1,5"]);
  });
});

describe("several exercises", () => {
  it("printed numbers belong to the exercise, not to the sum", () => {
    const { items } = gradeArithmetic("1.36+47=83   2.52-17=45\n3.6×7=42", { locale: "zh-Hant" });
    expect(items.map((x) => [x.number, line(x)])).toEqual([
      ["1", "36 + 47 = | 83 | right | 83"],
      ["2", "52 - 17 = | 45 | wrong | 35"],
      ["3", "6 × 7 = | 42 | right | 42"],
    ]);
  });

  it("decimals that count on by chance stay decimals", () => {
    expect(grade("1.5+2.3=3.8   2.5+1.1=3.6   3.2+1.1=4.3").every((x) => x.includes("| right |"))).toBe(true);
  });

  it("a blank in front of the next exercise is not a chain", () => {
    expect(grade("36+47=      52-17=35")).toEqual(["36 + 47 = | – | unsure | 83", "52 - 17 = | 35 | right | 35"]);
  });

  it("working in several rows", () => {
    expect(grade("25×4+30\n=100+30\n=130")).toEqual(["25 × 4 + 30 = | 130 | right | 130"]);
  });

  it("counts, and leaves blanks out of right and wrong", () => {
    const { summary } = gradeArithmetic("1) 2+3=5  2) 4+4=9  3) 7+1=\n4) 10÷3=3.33");
    expect(summary).toEqual({ total: 4, right: 1, wrong: 1, unsure: 1, blank: 1, score: 1 / 3 });
    expect(summarizeGrades([])).toEqual({ total: 0, right: 0, wrong: 0, unsure: 0, blank: 0, score: null });
  });

  it("columns", () => {
    expect(grade("  345\n+ 278\n-----\n  623")).toEqual(["345 + 278 = | 623 | right | 623"]);
    expect(grade("  23\n×  45\n----\n 115\n 82\n----\n 935")).toEqual(["23 × 45 = | 935 | wrong | 1035"]);
    expect(one("  23\n×  45\n----\n 115\n 82\n----\n 935").explanation).toBe("23 × 4 = 92，不是 82。");
    expect(grade("   23\n5)117\n  10\n  ---\n   17\n   15\n  ---\n    2")).toEqual(["117 ÷ 5 = | 23……2 | right | 23……2"]);
  });
});

describe("misread characters", () => {
  it("signs that OCR returns as other characters", () => {
    expect(grade("36十47二83")).toEqual(["36 + 47 = | 83 | right | 83"]);
    expect(grade("12一5=7")).toEqual(["12 - 5 = | 7 | right | 7"]);
    expect(grade("6ㄨ7=42")).toEqual(["6 × 7 = | 42 | right | 42"]);
  });

  it("÷ read as − is recognised when only that explains the answer", () => {
    expect(grade("272 - 8 = 34")).toEqual(["272 ÷ 8 = | 34 | right | 34"]);
    expect(grade("22-4=5……1")).toEqual(["22 ÷ 4 = | 5……1 | wrong | 5……2"]);
    // Off by one: a slip is as likely as a misread sign, so it is not called right.
    expect(one("6 - 3 = 2").verdict).not.toBe("right");
    expect(one("6 - 3 = 2").question).toBe("6 - 3 =");
  });

  it("a lone + read as X needs the whole page as a witness", () => {
    expect(one("2/7 X 3/7 = 5/7").verdict).not.toBe("right");
    expect(grade("4/7 X 2/7 = 6/7\n2/5 X 1/5 = 3/5\n2/7 X 3/7 = 5/14").map((x) => x.split(" | ")[2])).toEqual(["right", "right", "wrong"]);
  });

  it("a lost = is put back, a lost bracket too", () => {
    expect(grade("375 + 72 447")).toEqual(["375 + 72 = | 447 | right | 447"]);
    // Without the bracket 7 + 6 × 8 = 55 would be right; the exercise was (7 + 6) × 8.
    expect(grade("4.(7+6 ×8=55")).toEqual(["(7 + 6) × 8 = | 55 | wrong | 104"]);
    expect(grade("7+6) × 8 = 104")).toEqual(["(7 + 6) × 8 = | 104 | right | 104"]);
  });
});

describe("what a scan may have lost", () => {
  /** Lines with boxes, as from OCR: [text, x0, y0, x1, y1]. */
  const scan = (...lines: [string, number, number, number, number][]): ReturnType<typeof gradeArithmetic>["items"] =>
    gradeArithmetic([{ page: 1, text: lines.map((l) => l[0]).join("\n"), lines: lines.map(([text, ...box]) => ({ text, box, words: [] })) }], { locale: "zh-Hant" }).items;

  it("a remainder that is not there is a question on a scan, a mistake in typed text", () => {
    expect(scan(["23 ÷ 5 = 4", 0.1, 0.1, 0.4, 0.13])[0]).toMatchObject({ verdict: "unsure", correct: "4……3", explanation: "商是對的，但沒有認出餘數（應為 3），請確認一下。" });
    expect(scan(["23 ÷ 5 = 6", 0.1, 0.1, 0.4, 0.13])[0]).toMatchObject({ verdict: "wrong", correct: "4……3" });
    expect(gradeArithmetic("23 ÷ 5 = 4", { locale: "zh-Hant" }).items[0]).toMatchObject({ verdict: "wrong", explanation: "漏寫了餘數 3。" });
  });

  it("half a fraction sum is no exercise, unless the page is about reducing fractions", () => {
    expect(scan(["4/13 = 9/26", 0.1, 0.1, 0.4, 0.13])[0]!.verdict).toBe("unsure");
    expect(scan(["6/8 = 3/4", 0.1, 0.1, 0.4, 0.13], ["4/6 = 2/3", 0.1, 0.2, 0.4, 0.23], ["9/12 = 2/3", 0.1, 0.3, 0.4, 0.33]).map((x) => x.verdict)).toEqual(["right", "right", "wrong"]);
  });

  it("an answer that is only the numerator has lost its denominator", () => {
    expect(scan(["7/11 + 3/11 = 10", 0.1, 0.1, 0.4, 0.13])[0]).toMatchObject({ verdict: "unsure", correct: "10/11" });
    // 9 is wrong with and without an 11 below it.
    expect(scan(["7/11 + 3/11 = 9", 0.1, 0.1, 0.4, 0.13])[0]).toMatchObject({ verdict: "wrong", correct: "10/11" });
  });

  it("one X on a page of additions is a plus", () => {
    const rows: [string, number, number, number, number][] = ["2/7 X 1/7 = 3/7", "2/5 + 1/5 = 3/5", "1/9 + 4/9 = 5/9", "3/8 + 2/8 = 5/8"].map((s, i) => [s, 0.1, 0.1 + i * 0.1, 0.5, 0.13 + i * 0.1]);
    expect(scan(...rows)[0]).toMatchObject({ verdict: "right", question: "2/7 + 1/7 =" });
    // Alone nobody can tell: pupils do add where they should multiply.
    expect(scan(rows[0]!)[0]!.verdict).toBe("wrong");
  });
});

describe("other documents", () => {
  it.each(["2026-12-22 14:00", "Tel: 02-1234-5678", "A4 = 210 x 297 mm", "Room 3-4 512", "Page 3/4", "3/4 cup sugar\n1 1/2 tsp salt", "Mon-Fri 9:00-17:00", "ISBN 978-0-306-40615-7", "(1) 本合約一式兩份\n(2) 期限 2026/01/01-2026/12/31", "Total = 35.00", "x = 5", "E = mc2", "Score 3-1", "Item 3 - 2 left 1"])("%s has no exercises", (text) => {
    expect(grade(text)).toEqual([]);
  });
});

describe("solveArithmetic", () => {
  it("answers one sum", () => {
    expect(solveArithmetic("36 ÷ 5 =", { locale: "zh-Hant" })).toEqual({ question: "36 ÷ 5 =", answer: "7……1" });
    expect(solveArithmetic("36 ÷ 5 =", { locale: "en" })?.answer).toBe("7 R 1");
    expect(solveArithmetic("3 m = ? cm")?.answer).toBe("300");
    expect(solveArithmetic("x + 5 = 12")?.answer).toBe("x = 7");
    expect(solveArithmetic("\\frac{1}{2}+\\frac{1}{3}")?.answer).toBe("5/6");
  });
  it("leaves words to a model", () => {
    expect(solveArithmetic("小明有 5 顆蘋果，又買了 3 顆，一共有幾顆？")).toBeNull();
    expect(solveArithmetic("今天天氣")).toBeNull();
    expect(solveArithmetic("1/0")).toBeNull();
  });
});

describe("mergeGrades", () => {
  const ai = (x: Partial<GradeItem>): GradeItem => ({ id: "a1", page: 1, question: "36 + 47 =", answer: "73", verdict: "right", source: "ai", confidence: 0.9, ...x });
  it("exact arithmetic wins over a model", () => {
    const rules = gradeArithmetic("36 + 47 = 73", { locale: "en" });
    const r = mergeGrades(rules, { items: [ai({}), ai({ id: "a2", question: "Who wrote it?", answer: "Lu Xun", verdict: "right" })], summary: summarizeGrades([]) }, { locale: "en" });
    expect(r.items.map((x) => [x.question, x.verdict, x.source])).toEqual([
      ["36 + 47 =", "wrong", "rules"],
      ["Who wrote it?", "right", "ai"],
    ]);
    expect(r.summary).toMatchObject({ total: 2, right: 1, wrong: 1 });
  });
  it("two readings of the handwriting that change the verdict: unsure", () => {
    const rules = gradeArithmetic("36 + 47 = 73", { locale: "en" });
    const r = mergeGrades(rules, { items: [ai({ answer: "83" })], summary: summarizeGrades([]) }, { locale: "en" });
    expect(r.items).toHaveLength(1);
    expect(r.items[0]!.verdict).toBe("unsure");
  });
});
