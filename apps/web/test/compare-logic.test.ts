import { describe, expect, it } from "vitest";
import type { OcrPage } from "@freedomscan/core";
import { compareDocuments } from "@freedomscan/core/compare";
import { dataChanges } from "../src/features/compare/data.ts";
import { around } from "../src/features/compare/sheets.ts";
import { areApart, asText, countsSaid, leftOut, listed, numberOf, numbersSaid, spans } from "../src/features/compare/told.ts";
import { columnOf, downwards, follow, laid, level, pairsOf, pxAt, sideways, together } from "../src/features/compare/together.ts";
import { createI18nValue } from "../src/i18n/index.tsx";
import enMessages from "../src/i18n/locales/en/index.ts";
import zhMessages from "../src/i18n/locales/zh-Hant/index.ts";

/** Lines evenly down the pages. */
const paper = (...pages: string[][]): OcrPage[] =>
  pages.map((lines, i) => ({ page: i + 1, text: lines.join("\n"), lines: lines.map((text, k) => ({ text, box: [0.1, 0.05 + k * 0.04, 0.1 + Math.min(0.8, text.length * 0.02), 0.075 + k * 0.04] as [number, number, number, number] })) })) as OcrPage[];

const A4 = { width: 210, height: 297 };
const room = { above: 16, below: 80 };

describe("two papers that scroll as one", () => {
  const body = Array.from({ length: 20 }, (_, i) => `Clause ${i + 1} says something of its own number ${i * 7}`);
  const extra = Array.from({ length: 12 }, (_, i) => `A new sentence that only the second paper has, line ${i + 1}`);
  const [a, b] = [paper(body, body.map((l) => `Second page: ${l}`)), paper([...body.slice(0, 6), ...extra], [...body.slice(6)], body.map((l) => `Second page: ${l}`))];
  const result = compareDocuments(a, b);
  const pairs = pairsOf(a, b, result.changes);
  const [left, right] = [columnOf(a.map(() => A4), 600, 16, room), columnOf(b.map(() => A4), 600, 16, room)];
  const both = together(left, right, pairs);
  const at = (pages: OcrPage[], text: string) => pages.flatMap((p, i) => p.lines.filter((l) => l.text === text).map((l) => i + l.box[1]))[0]!;

  it("puts the same line at the same height, before and after a piece that only one of them has", () => {
    for (const line of [body[2]!, body[15]!, `Second page: ${body[10]!}`]) {
      const [y, z] = [pxAt(left, at(a, line)), pxAt(right, at(b, line))];
      expect(Math.abs(both.toB(y) - z)).toBeLessThan(12);
      expect(Math.abs(both.toA(z) - y)).toBeLessThan(12);
    }
  });

  it("begins and ends together, and never goes back up", () => {
    const [own, other] = [{ height: left.height, view: 700 }, { height: right.height, view: 700 }];
    expect(follow(0, own, other, both.toB)).toBe(0);
    expect(follow(left.height - 700, own, other, both.toB)).toBeCloseTo(right.height - 700, 0);
    let last = -1;
    for (let top = 0; top <= left.height - 700; top += 20) {
      const y = follow(top, own, other, both.toB);
      expect(y).toBeGreaterThanOrEqual(last);
      last = y;
    }
  });

  it("is not led astray by lines that stand in another order", () => {
    expect(downwards([{ a: 0, b: 0.2 }, { a: 0.1, b: 3 }, { a: 0.5, b: 0.6 }, { a: 1, b: 1.1 }])).toEqual([{ a: 0, b: 0.2 }, { a: 0.5, b: 0.6 }, { a: 1, b: 1.1 }]);
  });

  it("shows a place at the same height on both, also where one of them can't be scrolled any further", () => {
    const most = { a: 1000, b: 1000 };
    const mid = level(600, 900, 700, most, 200);
    expect([600 - mid.a, 900 - mid.b]).toEqual([200, 200]);
    // Near the top of the first paper there are only 90 px above it.
    const top = level(90, 900, 700, most, 200);
    expect(top.a).toBe(0);
    expect(900 - top.b).toBe(90);
  });

  it("goes to the side only when the words are out of sight, and never past where a long clause begins", () => {
    const pane = { scrollLeft: 200, clientWidth: 440 };
    // Both in sight: nothing moves.
    expect(sideways([[260, 300], [400, 460]], pane, 836)).toBe(200);
    // One is not: both stand in the middle.
    expect(sideways([[100, 140], [300, 340]], pane, 836)).toBe(0);
    expect(sideways([[500, 540], [600, 700]], pane, 836)).toBe(380);
    // A whole line is wider than the window: it is read from its beginning.
    expect(sideways([[106, 740], [120, 122]], pane, 836)).toBe(82);
    // The two are too far from each other: the words come first, not the place they are missing at.
    expect(sideways([[600, 700], [40, 42]], pane, 836)).toBe(396);
    // Nothing to scroll.
    expect(sideways([[10, 40]], { scrollLeft: 0, clientWidth: 440 }, 440)).toBe(0);
  });

  it("is quick with a hundred pages", () => {
    const long = (n: number) => paper(...Array.from({ length: 100 }, (_, p) => Array.from({ length: 22 }, (_, i) => `Page ${p + 1} line ${i + 1}${p === n && i === 3 ? " changed" : ""}`)));
    const [x, y] = [long(-1), long(50)];
    const found = compareDocuments(x, y);
    expect(found.changes).toHaveLength(1);
    const t0 = performance.now();
    together(columnOf(x.map(() => A4), 900, 16, room), columnOf(y.map(() => A4), 900, 16, room), pairsOf(x, y, found.changes));
    expect(performance.now() - t0).toBeLessThan(400);
  });
});

describe("what is said about the differences", () => {
  const { t, fmt, labels } = createI18nValue("en", enMessages);
  const { t: zh, fmt: zhFmt } = createI18nValue("zh-Hant", zhMessages);
  const first = paper(["The rent is $1,200 a month and it is due on the first day.", "It begins on 1 March 2025 and ends one year later.", "Pets are allowed in the garden."]);
  const second = paper(["The rent is $1,300 a month and it is due on the first day.", "It begins on 1 April 2025 and ends one year later.", "Pets are allowed in the house."]);
  const { changes, ...rest } = compareDocuments(first, second);
  const none = { same: new Set<string>(), real: new Set<string>() };

  it("counts amounts and dates before texts", () => {
    expect(countsSaid(changes, t, fmt.list)).toBe("1 amount, 1 date, 1 text");
    expect(countsSaid(changes, zh, zhFmt.list)).toBe("1 個金額、1 個日期、1 處文字");
  });

  it("writes a list that makes sense in a message", () => {
    const text = asText({ names: { a: "Lease", b: "Lease signed" }, list: listed(changes, none), notes: ["Only words are compared."], t, join: fmt.list });
    expect(text).toContain("Lease → Lease signed");
    expect(text).toContain("3 differences: 1 amount, 1 date, 1 text");
    expect(text).toMatch(/1\. Changed · Amount · page 1\n {3}The rent is \[\$1,200 → \$1,300\] a month/);
    expect(text).toMatch(/\n\nOnly words are compared\.$/);
  });

  it("names the pages without words, for nobody else would notice that they were not compared", () => {
    const pages = (...lines: number[]) => lines.flatMap((n) => paper(Array.from({ length: n }, (_, i) => `Line ${i}`))).map((p, i) => ({ ...p, page: i + 1 }));
    expect(spans([2, 5, 6, 7, 9])).toEqual(["2", "5–7", "9"]);
    const words = { pages: pages(3, 2), unread: [] };
    expect(leftOut({ a: words, b: words }, t, fmt.list)).toEqual(["Only words are compared. Look at signatures, pictures and layout yourself."]);
    const photos = { pages: pages(3, 0, 4, 0, 0, 1), unread: [6] };
    // Page 6 has a line of a fax machine on it; the rest is a picture somebody did not want to have read.
    expect(leftOut({ a: words, b: photos }, t, fmt.list)[0]).toBe("After: no words on page 2, 4–6, not compared.");
    expect(leftOut({ a: photos, b: words }, zh, zhFmt.list)[0]).toBe("「之前」第 2、4–6 頁沒有讀到字，沒有比對。");
  });

  it("lists what else is known about a document and changed", () => {
    const field = (key: string, value: string | null) => ({ key, value, confidence: 0.9 });
    const known = { title: "Lease", type: "contract" as const, documentDate: "2025-03-01", fields: [field("landlord", "A. Example"), field("phone", "555-0101"), field("phone", "555-0102")] };
    expect(dataChanges(known, known, { t, labels, fmt })).toEqual([]);
    const found = dataChanges(known, { ...known, title: "Lease signed", documentDate: null, fields: [field("landlord", null), field("phone", "555-0101"), field("phone", "555-0199")] }, { t, labels, fmt });
    expect(found.map((d) => [d.key, d.a, d.b])).toEqual([
      ["title", "Lease", "Lease signed"],
      ["date", fmt.date("2025-03-01"), null],
      ["landlord#0", "A. Example", null],
      ["phone#1", "555-0102", "555-0199"],
    ]);
  });

  it("leaves out what somebody found to be the same, and takes in what they found to differ", () => {
    const [one, two, three] = changes.map((c, i) => ({ ...c, doubt: i > 0 }));
    const all = [one!, two!, three!];
    expect(listed(all, none)).toEqual({ sure: [one], doubtful: [two, three], numbers: [] });
    expect(listed(all, { same: new Set([two!.id]), real: new Set([three!.id]) })).toEqual({ sure: [one, three], doubtful: [], numbers: [] });
  });

  it("knows two different papers from two versions of one", () => {
    expect(areApart({ ...rest, changes })).toBe(false);
    const other = paper(["Dear parents, the school trip is on Friday.", "Children need a packed lunch and good shoes.", "Yours sincerely, the head teacher of the school"]);
    expect(areApart(compareDocuments(first, other))).toBe(true);
    // A receipt with ten words, half of them figures that differ, is still the same receipt.
    expect(areApart(compareDocuments(paper(["Coffee 3.50", "Cake 4.20", "Total 7.70"]), paper(["Coffee 3.80", "Cake 4.60", "Total 8.40"])))).toBe(false);
  });
});

describe("clauses that only got another number", () => {
  const { t, fmt } = createI18nValue("en", enMessages);
  const { t: zh, fmt: zhFmt } = createI18nValue("zh-Hant", zhMessages);
  const none = { same: new Set<string>(), real: new Set<string>() };
  const names = { a: "甲", b: "乙" };
  const between = (a: string[], b: string[]) => listed(compareDocuments(paper(a), paper(b), { exact: { a: true, b: true } }).changes, none);
  const lease = ["第一條　租金每月一萬元。", "第二條　不得飼養寵物。", "第三條　水電費由乙方負擔。", "第四條　本約一式兩份。"];
  const less = between(lease, ["第一條　租金每月一萬元。", "第二條　水電費由乙方負擔。", "第三條　本約一式兩份。"]);

  it("are no differences: the clause that is gone is the only one", () => {
    expect(less.sure.map((c) => [c.kind, c.a.text])).toEqual([["removed", "第二條　不得飼養寵物"]]);
    expect(less.doubtful).toEqual([]);
    expect(less.numbers.map(numberOf)).toEqual([
      { old: "第三條", now: "第二條", text: "水電費由乙方負擔。" },
      { old: "第四條", now: "第三條", text: "本約一式兩份。" },
    ]);
  });

  it("have their number as it is printed, whatever belongs to it", () => {
    const rows = ["The rent is due on the first.", "Pets are not allowed.", "The tenant pays for power."];
    const told = (number: (n: string) => string, ns = ["1", "2", "3"]) => {
      const full = rows.map((r, i) => `${number(ns[i]!)}${r}`);
      return between(full, [full[0]!, `${number(ns[1]!)}${rows[2]!}`]).numbers.map(numberOf).map(({ old, now }) => [old, now]);
    };
    expect(told((n) => `${n}. `)).toEqual([["3.", "2."]]);
    expect(told((n) => `Section ${n} `)).toEqual([["Section 3", "Section 2"]]);
    expect(told((n) => `(${n}) `, ["一", "二", "三"])).toEqual([["(三)", "(二)"]]);
  });

  it("take one line in a message, below everything that matters", () => {
    const text = asText({ names, list: less, notes: ["只比對文字"], t: zh, join: zhFmt.list });
    expect(text).toContain("甲 → 乙\n有 1 處不同：1 處文字\n\n1. 少了");
    expect(text).toContain("\n\n2 個編號變了：第三條 → 第二條、第四條 → 第三條\n\n只比對文字");
  });

  it("leave two papers the same when nothing else differs", () => {
    const list = between(lease.slice(0, 2), ["第三條　租金每月一萬元。", "第四條　不得飼養寵物。"]);
    expect([list.sure, list.doubtful, list.numbers.length]).toEqual([[], [], 2]);
    expect(asText({ names, list, notes: ["只比對文字"], t: zh, join: zhFmt.list })).toBe("甲 → 乙\n內容相同\n\n2 個編號變了：第一條 → 第三條、第二條 → 第四條\n\n只比對文字");
  });

  it("are not all written out when there are dozens", () => {
    const many = Array.from({ length: 40 }, () => less.numbers[0]!);
    const said = numbersSaid(many, t, fmt.list);
    expect(said).toMatch(/^40 clause numbers changed: 第三條 → 第二條, .*…$/);
    expect(said.split("→")).toHaveLength(13);
    expect(numbersSaid([], t, fmt.list)).toBe("");
  });
});

describe("the page of one paper in the place of the other", () => {
  const lines = Array.from({ length: 14 }, (_, i) => `Line ${i + 1} has ${["apples", "pears", "plums", "figs"][i % 4]} and number ${100 + i * 7} in it`);
  const first = paper(lines);
  /** Photographed: a little smaller, and further down and to the right. */
  const photo = first.map((p) => ({ ...p, lines: p.lines.map((l) => ({ ...l, box: [0.06 + 0.9 * l.box[0], 0.04 + 0.9 * l.box[1], 0.06 + 0.9 * l.box[2], 0.04 + 0.9 * l.box[3]] as [number, number, number, number] })) }));
  const at = ({ left, top, width, height }: { left: number; top: number; width: number; height: number }, [x, y]: [number, number]) => [left + x * width, top + y * height];

  it("lies so that the same words cover each other, from either side", () => {
    const { over } = compareDocuments(first, photo);
    const there = laid(over, "b", 1)!;
    expect(there.page).toBe(1);
    const [x, y] = at(there, [0.5, 0.5]);
    expect(x).toBeCloseTo(0.51, 2);
    expect(y).toBeCloseTo(0.49, 2);
    // Back again.
    const [u, v] = at(laid(over, "a", 1)!, [x!, y!]);
    expect(u).toBeCloseTo(0.5, 2);
    expect(v).toBeCloseTo(0.5, 2);
    expect(laid(over, "b", 2)).toBeNull();
  });

  it("goes by the difference somebody looks at when text was put in above it", () => {
    const longer = paper([...lines.slice(0, 2), "This line is new", "And this one is new as well", ...lines.slice(2, 9), "Line 10 has pears and number 555 in it", ...lines.slice(10)]);
    const { over, changes } = compareDocuments(first, longer);
    const change = changes.find((c) => c.b.text === "555")!;
    const [p, q] = [change.a.places[0]!, change.b.places[0]!];
    expect(q.box[1] - p.box[1]).toBeCloseTo(0.08, 2);
    expect(at(laid(over, "b", 1, change)!, [0, p.box[1]])[1]).toBeCloseTo(q.box[1], 3);
  });
});

describe("the piece of a page that is shown enlarged", () => {
  type B = [number, number, number, number];
  const picture = { width: 270, height: 52 };
  const alone = (box: B) => around({ a: { box, size: A4 }, b: null }, picture, 22).a!;
  it("has the words in it, stays on the page, and keeps its shape", () => {
    for (const box of [[0.4, 0.3, 0.48, 0.312], [0.93, 0.98, 0.99, 0.995], [0.02, 0.001, 0.05, 0.013]] as B[]) {
      const [x0, y0, x1, y1] = alone(box);
      expect(x0).toBeGreaterThanOrEqual(0);
      expect(y0).toBeGreaterThanOrEqual(0);
      expect(x1).toBeLessThanOrEqual(1.0001);
      expect(y1).toBeLessThanOrEqual(1.0001);
      expect(x0).toBeLessThanOrEqual(box[0]);
      expect(x1).toBeGreaterThanOrEqual(box[2]);
      expect(((x1 - x0) * A4.width) / ((y1 - y0) * A4.height)).toBeCloseTo(picture.width / picture.height, 1);
    }
  });
  it("begins with the first word when there are more than fit", () => {
    const [x0, , x1] = alone([0.1, 0.3, 0.9, 0.312]);
    expect(x0).toBeLessThanOrEqual(0.1);
    expect(x0).toBeGreaterThan(0.05);
    expect(x1).toBeLessThan(0.9);
  });
  it("shows both papers equally large, though a photo has looser boxes than a file", () => {
    const { a, b } = around({ a: { box: [0.4, 0.3, 0.5, 0.31], size: A4 }, b: { box: [0.4, 0.3, 0.5, 0.318], size: { width: 1654, height: 2339 } } }, picture, 22);
    expect(a![2] - a![0]).toBeCloseTo(b![2] - b![0], 6);
  });
});
