import { describe, expect, it } from "vitest";
import { fitTextSize, fontStack, layoutText, measureText, settleText, splitClusters, type TextLayout, type TextSpec } from "../src/paint/text.ts";
import type { TextLayer } from "../src/types.ts";

/** Node has no canvas: widths come from the built-in estimate (Han = 1 em), which is enough for the rules. */
const spec = (o: Partial<TextSpec> = {}): TextSpec => ({ font: "sans", size: 20, ...o });
const linesOf = (text: string, l: TextLayout): string[] => l.lines.map((k) => text.slice(k.start, k.end));

const CLAUSE = "立契約書人：出租人（以下簡稱「甲方」）與承租人（以下簡稱「乙方」），茲因房屋租賃事宜，雙方同意訂立本契約，條款如下。";

describe("line breaking", () => {
  it("never starts a line with closing punctuation or ends one with an opening bracket", () => {
    for (let w = 60; w <= 640; w += 7) {
      const l = layoutText(CLAUSE, spec({ maxWidth: w }));
      const lines = linesOf(CLAUSE, l);
      expect(lines.join("")).toBe(CLAUSE);
      for (const s of lines.slice(1)) expect(s).not.toMatch(/^[，。、；：！？）」』》〉】]/);
      for (const s of lines.slice(0, -1)) expect(s).not.toMatch(/[（「『《〈【]$/);
    }
  });

  it("keeps Latin words and numbers whole, and drops the space at a break", () => {
    const text = "Please confirm the lease 2026-05-01 before signing the agreement.";
    const l = layoutText(text, spec({ maxWidth: 180 }));
    expect(l.lines.length).toBeGreaterThan(2);
    const words = new Set(text.split(" "));
    for (const s of linesOf(text, l)) {
      expect(s).toBe(s.trim());
      for (const w of s.split(" ")) expect(words.has(w)).toBe(true);
    }
  });

  it("cuts a word that is longer than the line instead of letting it stick out", () => {
    const l = layoutText("https://example.org/a/very/long/address/that/has/no/spaces", spec({ maxWidth: 120 }));
    expect(l.lines.length).toBeGreaterThan(2);
    for (const k of l.lines) expect(k.width).toBeLessThanOrEqual(120.01);
  });

  it("breaks at the same characters at every size: preview and full page agree", () => {
    for (const text of [CLAUSE, "租金 rent NT$ 28,500 元 / month，每月 5 日前支付 before the 5th。", "Mixed 中英文 text with 數字 123,456.78 and symbols（A）%"]) {
      const base = layoutText(text, spec({ size: 20, maxWidth: 230 }));
      for (const k of [0.13, 0.5, 1.7, 3.2, 11]) {
        const l = layoutText(text, spec({ size: 20 * k, maxWidth: 230 * k }));
        expect(l.lines.map((x) => [x.start, x.end])).toEqual(base.lines.map((x) => [x.start, x.end]));
        expect(l.height / k).toBeCloseTo(base.height, 5);
      }
    }
  });

  it("respects line breaks in the text and shows empty lines", () => {
    const l = layoutText("甲方\n\n乙方", spec());
    expect(linesOf("甲方\n\n乙方", l)).toEqual(["甲方", "", "乙方"]);
    expect(l.height).toBeCloseTo(3 * 20 * 1.35, 5);
  });

  it("ends in an ellipsis when lines are cut", () => {
    const l = layoutText(CLAUSE, spec({ maxWidth: 200, maxLines: 2 }));
    expect(l.lines).toHaveLength(2);
    expect(l.cut).toBe(true);
    expect(l.lines[1]!.runs.map((r) => r.text).join("")).toMatch(/…$/);
    expect(l.lines[1]!.width).toBeLessThanOrEqual(200.01);
    expect(layoutText("短", spec({ maxWidth: 200, maxLines: 2 })).cut).toBe(false);
  });
});

describe("layout", () => {
  it("aligns lines inside the block", () => {
    const at = (align: "left" | "center" | "right") => layoutText("甲\n甲乙丙丁", spec({ align })).lines[0]!.x;
    expect(at("left")).toBeCloseTo(0, 5);
    expect(at("center")).toBeCloseTo(30, 5);
    expect(at("right")).toBeCloseTo(60, 5);
  });

  it("puts every character in the middle of its cell with a pitch", () => {
    const l = layoutText("20261222", spec({ pitch: 40 }));
    expect(l.width).toBeCloseTo(320, 5);
    const xs = l.lines[0]!.runs.map((r) => r.x);
    expect(xs).toHaveLength(8);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeCloseTo(40, 1);
  });

  it("runs vertical text down and starts the next column on the left", () => {
    const l = layoutText("甲乙丙丁戊己", spec({ vertical: true, maxWidth: 62 }));
    expect(l.lines).toHaveLength(2);
    expect(l.height).toBeCloseTo(62, 5);
    expect(l.lines[0]!.baseline).toBeGreaterThan(l.lines[1]!.baseline);
    const ys = l.lines[0]!.runs.map((r) => r.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
  });

  it("adds letter spacing between characters, also between Han ones", () => {
    const plain = layoutText("契約書", spec()).natural;
    const wide = layoutText("契約書", spec({ letterSpacing: 0.5 })).natural;
    expect(wide - plain).toBeGreaterThanOrEqual(2 * 10 - 0.01);
  });

  it("keeps emoji and combining marks together", () => {
    expect(splitClusters("a👨‍👩‍👧é字")).toEqual(["a", "👨‍👩‍👧", "é", "字"]);
  });

  it("finds the largest size that fits a box", () => {
    const size = fitTextSize(CLAUSE, { font: "sans", size: 200 }, 300, 120);
    const at = (s: number) => layoutText(CLAUSE, { font: "sans", size: s, maxWidth: 300 }).height;
    expect(at(size)).toBeLessThanOrEqual(120.01);
    expect(at(size * 1.06)).toBeGreaterThan(120);
  });

  it("names Han fonts for Android, iOS, macOS and Windows", () => {
    const han = fontStack("serif", "han", "zh-Hant");
    for (const f of ["Songti TC", "Noto Serif CJK TC", "PMingLiU"]) expect(han).toContain(f);
    expect(fontStack("sans", "han", "zh-Hans")).toContain("PingFang SC");
    expect(fontStack("kai", "han", "zh-Hant")).toMatch(/Kaiti/);
  });
});

describe("text layers", () => {
  const layer: TextLayer = { id: "a", kind: "text", text: "甲方", font: "sans", size: 20, weight: 400, color: "#000", align: "left", cx: 100, cy: 100, w: 40, h: 27, rotation: 0 };

  it("grows to the right when left aligned, to both sides when centred", () => {
    expect(settleText(layer)).toBe(layer);
    const left = settleText({ ...layer, text: "甲方乙方" });
    expect(left.w).toBeCloseTo(80, 3);
    expect(left.cx - left.w / 2).toBeCloseTo(80, 3);
    const mid = settleText({ ...layer, text: "甲方乙方", align: "center" });
    expect(mid.cx).toBeCloseTo(100, 3);
    const right = settleText({ ...layer, text: "甲方乙方", align: "right" });
    expect(right.cx + right.w / 2).toBeCloseTo(120, 3);
  });

  it("keeps the first line in place when a turned text gets more lines", () => {
    const turned = { ...layer, rotation: 90 };
    const more = settleText({ ...turned, text: "甲方\n乙方" });
    // Turned by 90° the top edge is on the right.
    expect(more.cx + more.h / 2).toBeCloseTo(100 + 27 / 2, 3);
  });

  it("wraps in its width and keeps it", () => {
    const l = { ...layer, text: CLAUSE, wrap: true, w: 200 };
    const { w, h } = measureText(l);
    expect(w).toBeCloseTo(200, 5);
    expect(h).toBeGreaterThan(100);
    expect(measureText({ ...l, w: 400 }).h).toBeLessThan(h);
  });
});
