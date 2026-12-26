import { describe, expect, it } from "vitest";
import { classifyCardSide, layoutCopies } from "../src/copies.ts";
import { cleanCarbonForm, findMrz } from "../src/customs.ts";
import { dewarpPage } from "../src/dewarp.ts";
import { cleanExamPaper } from "../src/exam.ts";
import { removeHandwriting } from "../src/handwriting.ts";
import type { RgbaImage } from "../src/types.ts";
import { now } from "./helpers.ts";
import { camera, carbonScene, cardScene, curlScene, examScene, mrzScene } from "./modes-synth.ts";

const log = (...a: unknown[]) => (globalThis as unknown as { console: { log: (...x: unknown[]) => void } }).console.log(...a);

/** 2× bilinear upsampling (test-side, independent of the library). */
function up2(src: RgbaImage): RgbaImage {
  const W = src.width;
  const H = src.height;
  const OW = 2 * W;
  const OH = 2 * H;
  const out = new Uint8ClampedArray(OW * OH * 4);
  const d = src.data;
  for (let y = 0; y < OH; y++) {
    const sy = Math.min(H - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(H - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < OW; x++) {
      const sx = Math.min(W - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(W - 1, x0 + 1);
      const fx = sx - x0;
      const p = (y * OW + x) * 4;
      for (let c = 0; c < 3; c++) {
        out[p + c] = (d[(y0 * W + x0) * 4 + c] * (1 - fx) + d[(y0 * W + x1) * 4 + c] * fx) * (1 - fy) + (d[(y1 * W + x0) * 4 + c] * (1 - fx) + d[(y1 * W + x1) * 4 + c] * fx) * fy;
      }
      out[p + 3] = 255;
    }
  }
  return { width: OW, height: OH, data: out };
}

function timed<T>(label: string, f: () => T, times: Record<string, number>): T {
  const t = now();
  const r = f();
  times[label] = Math.round(now() - t);
  return r;
}

describe("scan modes: speed at A4 / 300 dpi (2480 × 3508)", () => {
  it("runs each mode within generous bounds (prints ms)", () => {
    const times: Record<string, number> = {};
    const exam = up2(camera(examScene(1).img, { ca: 0.0008, tint: [1, 0.95, 0.84], level: 0.9, noise: 4, seed: 3 }));
    expect([exam.width, exam.height]).toEqual([2480, 3508]);
    const rh = timed("removeHandwriting", () => removeHandwriting(exam, { mode: "all" }), times);
    expect(rh.mask.length).toBe(2480 * 3508);
    timed("cleanExamPaper", () => cleanExamPaper(exam), times);
    timed("findMrz (A4 page, none)", () => findMrz(exam), times);
    const carbon = up2(camera(carbonScene(1).img, { level: 0.85, noise: 4, seed: 4 }));
    timed("cleanCarbonForm", () => cleanCarbonForm(carbon), times);
    const passport = up2(camera(mrzScene("TD3", 1).img, { seed: 2 }));
    const m = timed("findMrz (passport 2952×2080)", () => findMrz(passport), times);
    expect(m?.format).toBe("TD3");
    const page = up2(camera(curlScene(1, 1).curled, { seed: 3, ca: 0 }));
    timed("dewarpPage (2000×2600)", () => dewarpPage(page), times);
    const front = cardScene("front", 1);
    timed("classifyCardSide", () => classifyCardSide(front), times);
    timed("layoutCopies (2 × ID-1)", () => layoutCopies([{ image: front, sizeId: "id1" }, { image: cardScene("back", 1), sizeId: "id1" }]), times);
    log("A4@300dpi timings (ms, Node/V8):", JSON.stringify(times));
    for (const [k, v] of Object.entries(times)) expect(v, k).toBeLessThan(20000);
  }, 120000);
});
