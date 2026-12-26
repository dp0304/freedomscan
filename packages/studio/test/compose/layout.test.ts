/** Where things go on paper: no canvas needed. */
import { describe, expect, it } from "vitest";
import { planCollage, suggestLayout, type CollagePlan } from "../../src/compose/collage.ts";
import { cellsOf, planIdSheet } from "../../src/compose/id/sheet.ts";
import { MAX_PIXELS, PAPERS, paperSize, safeDpi } from "../../src/compose/kit/sheet.ts";
import { planLongImage } from "../../src/compose/long-image.ts";
import type { Box, CollageOptions, Size } from "../../src/compose/types.ts";

const PORTRAIT = { width: 1200, height: 1600 };
const LANDSCAPE = { width: 1600, height: 1200 };
const PAGE = { width: 1654, height: 2339 };
const RECEIPTS: Size[] = [900, 2400, 1300, 1800, 700, 2900].map((height) => ({ width: 640, height }));
const many = (n: number, s: Size = PAGE): Size[] => Array.from({ length: n }, () => s);
const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;

function check(plan: CollagePlan, sizes: readonly Size[], margin: number): void {
  const seen = plan.sheets.flat().map((c) => c.index).sort((a, b) => a - b);
  expect(seen).toEqual(sizes.map((_, i) => i));
  for (const sheet of plan.sheets) {
    sheet.forEach((c, i) => {
      expect(c.box.x).toBeGreaterThanOrEqual(margin - 0.01);
      expect(c.box.y).toBeGreaterThanOrEqual(margin - 0.01);
      expect(c.box.x + c.box.w).toBeLessThanOrEqual(plan.widthMm - margin + 0.01);
      expect(c.box.y + c.box.h).toBeLessThanOrEqual(plan.heightMm - margin + 0.01);
      const s = sizes[c.index] as Size;
      if (!c.crop) expect(c.box.w / c.box.h).toBeCloseTo(s.width / s.height, 2);
      for (const d of sheet.slice(i + 1)) expect(overlap(c.box, d.box)).toBe(false);
    });
  }
}

describe("collage", () => {
  it("places every picture once, whole, inside the margins", () => {
    const mixed = [PORTRAIT, LANDSCAPE, PAGE, { width: 4000, height: 900 }, { width: 500, height: 2600 }, LANDSCAPE, PORTRAIT];
    for (const layout of ["grid", "hero", "mosaic", "masonry"] as const) {
      for (const perSheet of [1, 2, 3, 4, 6, 8, 9] as const) {
        for (const paper of ["a4", "a3", "letter", "4x6", "square"] as const) {
          const options: CollageOptions = { layout, perSheet, paper, marginMm: 8, gapMm: 4 };
          const plan = planCollage(mixed, options);
          check(plan, mixed, 8);
          for (const s of plan.sheets) expect(s.length, `${layout} ${perSheet}`).toBeLessThanOrEqual(perSheet);
        }
      }
    }
  });

  it("chooses a layout and a sheet that suit the pictures", () => {
    expect(suggestLayout(RECEIPTS).layout).toBe("masonry");
    expect(suggestLayout(many(2, { width: 1012, height: 638 })).layout).toBe("id-card");
    expect(suggestLayout(many(1)).perSheet).toBe(1);
    // Two upright pages lie side by side on a turned sheet, two wide ones stand above each other.
    expect(planCollage(many(2), { layout: "grid", perSheet: 2 }).orientation).toBe("landscape");
    expect(planCollage(many(2, LANDSCAPE), { layout: "grid", perSheet: 2 }).orientation).toBe("portrait");
  });

  it("prints cards at their real size", () => {
    const [front, back] = planCollage(many(2, { width: 1012, height: 638 }), { layout: "id-card" }).sheets[0] as [CollagePlan["sheets"][0][0], CollagePlan["sheets"][0][0]];
    for (const c of [front, back]) {
      expect(c.box.w).toBeCloseTo(85.6, 1);
      expect(c.box.h).toBeCloseTo(54, 0);
    }
    expect(back.box.y).toBeGreaterThan(front.box.y + front.box.h);
  });

  it("follows the reading order", () => {
    const first = (order: CollageOptions["order"]) => [...(planCollage(many(4), { layout: "grid", perSheet: 4, orientation: "portrait", order: order! }).sheets[0] ?? [])].sort((a, b) => a.index - b.index).slice(0, 2).map((c) => c.box) as [Box, Box];
    const [a, b] = first("rows");
    expect(b.x).toBeGreaterThan(a.x);
    const [c, d] = first("columns");
    expect(d.y).toBeGreaterThan(c.y);
    const [e, f] = first("rows-rtl");
    expect(f.x).toBeLessThan(e.x);
  });
});

describe("long image", () => {
  it("joins pages at one width and cuts where a canvas ends", () => {
    const sizes = many(14, PAGE);
    const plan = planLongImage(sizes, { width: 1440, look: "gap", title: "Report", pageNumbers: true });
    expect(plan.pages).toHaveLength(14);
    plan.pages.forEach((p, i) => {
      expect(p.w).toBeCloseTo(1440, 0);
      expect(p.w / p.h).toBeCloseTo(PAGE.width / PAGE.height, 2);
      if (i) expect(p.y).toBeGreaterThan((plan.pages[i - 1] as Box).y + (plan.pages[i - 1] as Box).h);
    });
    expect(plan.parts.length).toBeGreaterThan(1);
    let y = 0;
    for (const part of plan.parts) {
      expect(part.y).toBe(y);
      expect(part.height).toBeLessThanOrEqual(16_384);
      expect(part.height * plan.width).toBeLessThanOrEqual(MAX_PIXELS);
      y += part.height;
    }
    expect(y).toBe(plan.height);
    // Cut between pages, not through one, as long as a page fits on a canvas.
    for (const part of plan.parts.slice(1)) expect(plan.pages.some((p) => part.y > p.y + 1 && part.y < p.y + p.h - 1)).toBe(false);
  });
});

describe("ID photo sheet", () => {
  const passport = { widthMm: 35, heightMm: 45 };
  it("fits as many photos of the exact size as the paper takes", () => {
    const plan = planIdSheet([passport], { paper: "4x6" });
    expect(plan.blocks).toHaveLength(1);
    const b = plan.blocks[0]!;
    expect(b.cols * b.rows).toBe(8);
    expect([b.w, b.h]).toEqual([expect.closeTo(35, 1), expect.closeTo(45, 1)]);
    expect(b.x).toBeGreaterThan(0);
    expect(b.x + b.cols * b.w + (b.cols - 1) * b.gap).toBeLessThan(plan.widthMm);
    expect(b.y + b.rows * b.h + (b.rows - 1) * b.gap).toBeLessThan(plan.heightMm);
    expect([plan.widthMm, plan.heightMm].sort((a, b) => a - b)).toEqual([101.6, 152.4]);
  });

  it("puts two sizes on one sheet without overlap", () => {
    const plan = planIdSheet([passport, { widthMm: 25, heightMm: 35 }], { paper: "a4" });
    const boxes = plan.blocks.flatMap(cellsOf);
    expect(new Set(plan.blocks.map((b) => b.size))).toEqual(new Set([0, 1]));
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)));
    for (const b of boxes) expect(b.x >= 0 && b.y >= 0 && b.x + b.w <= plan.widthMm && b.y + b.h <= plan.heightMm).toBe(true);
  });
});

describe("paper", () => {
  it("knows its sizes and what a phone's canvas can hold", () => {
    expect(PAPERS.letter).toEqual({ widthMm: 215.9, heightMm: 279.4 });
    expect(paperSize("a4", "landscape")).toEqual({ widthMm: 297, heightMm: 210 });
    expect(safeDpi(PAPERS.a4, 300)).toBe(300);
    const a3 = safeDpi(PAPERS.a3, 600);
    expect((297 / 25.4) * a3 * (420 / 25.4) * a3).toBeLessThanOrEqual(MAX_PIXELS);
  });
});
