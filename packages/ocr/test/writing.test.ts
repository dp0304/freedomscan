import { describe, expect, it } from "vitest";
import { detectLanguages, type RgbaImage } from "../src/index.ts";
import { quadOf } from "../src/geometry.ts";
import { oneScript } from "../src/script.ts";
import { fillColumn, gapCharacter, gapsIn, inkIn } from "../src/vertical.ts";

describe("oneScript", () => {
  const fix = (texts: string[]) => oneScript(texts.map((text) => ({ text })), detectLanguages(texts.join("\n"))).map((l) => l.text);

  it("puts strays right on a page that is clearly Traditional or Japanese", () => {
    expect(fix(["統一發票號碼與開立日期", "營業人統一編號", "銷售額合计　金额", "備註：請於當月內兌換"])).toEqual(["統一發票號碼與開立日期", "營業人統一編號", "銷售額合計　金額", "備註：請於當月內兌換"]);
    expect(fix(["お買い上げありがとうございます", "消费税10%対象", "レシートをお持ちください"])[1]).toBe("消費税10%対象");
  });

  it("leaves Simplified pages and quotations alone", () => {
    const simplified = ["增值税电子普通发票", "价税合计", "购买方名称"];
    expect(fix(simplified)).toEqual(simplified);
    const quoted = ["以下為簡體版合約之標題與編號說明", "购销合同书与发货单据", "請雙方確認後簽署並寄回公司留存備查"];
    expect(fix(quoted)[1]).toBe(quoted[1]);
  });
});

describe("vertical columns", () => {
  /** Ten squares of 40 px; the reader found eight characters, the fourth and the last square are missing. */
  const chars = Array.from("今朝早く町を出た");
  const squares = [0, 1, 2, 4, 5, 6, 7, 8];
  const column = { text: chars.join(""), spans: squares.flatMap((s) => [s / 10 + 0.01, s / 10 + 0.09]), scores: chars.map(() => 0.9) };
  const quad = quadOf([20, 60, 60, 460]);

  it("finds the squares without a reading, also at both ends", () => {
    const gaps = gapsIn(column);
    expect(gaps.map((g) => [g.after, g.outside])).toEqual([[-1, true], [2, false], [7, false], [7, true]]);
    expect(gaps[1]!.middle).toBeCloseTo(0.35, 2);
    expect(gaps[1]!.pitch).toBeCloseTo(0.1, 2);
    expect(gapsIn({ ...column, text: "ABCDEFGH" })).toEqual([]);
  });

  it("tells a comma, a full stop and small kana by their shape and puts them in their place", () => {
    const img: RgbaImage = { width: 80, height: 560, data: new Uint8ClampedArray(80 * 560 * 4).fill(255) };
    const dot = (x: number, y: number) => img.data.set([0, 0, 0, 255], (y * 80 + x) * 4);
    // Comma: a short slanted stroke at the upper right of the fourth square.
    for (let i = 0; i < 10; i++) for (let w = 0; w < 4; w++) dot(44 + (i >> 1) + w, 184 + i);
    // Full stop: a small ring at the upper right of the tenth square.
    for (let a = 0; a < 360; a++) for (const r of [4.5, 5, 5.5]) dot(Math.round(49 + r * Math.cos(a)), Math.round(430 + r * Math.sin(a)));
    const gaps = gapsIn(column);
    const found = gaps.map((g) => ({ char: gapCharacter({ text: "", confidence: 0 }, inkIn(img, 1, quad, g), g, true), score: 0.7 }));
    expect(found.map((f) => f.char)).toEqual(["", "、", "。", ""]);
    const full = fillColumn(column, gaps, found);
    expect(full.text).toBe("今朝早、く町を出た。");
    expect(full.spans).toHaveLength(20);
    expect(full.spans.every((v, i) => !i || v >= full.spans[i - 1]! - 1e-9)).toBe(true);
    const small = { w: 0.5, h: 0.5, share: 0.4, ring: false, heavy: "left" as const };
    expect(gapCharacter({ text: "つ", confidence: 0.9 }, small, { after: 2, outside: false }, true)).toBe("っ");
  });
});
