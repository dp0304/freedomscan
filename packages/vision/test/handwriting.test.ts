import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { findHandwriting, HANDWRITING_INPUT, HANDWRITING_OUTPUT, HANDWRITING_SIDE, handwritingInput, handwritingResult } from "../src/handwriting.ts";
import { nodeRuntime } from "../src/node.ts";
import type { NetJob, OutputSpec, VisionRuntime } from "../src/types.ts";

type Job = NetJob<Record<string, OutputSpec>>;

const NET = new URL("../nets/handwriting.onnx", import.meta.url);

describe("what goes to the network and what comes back", () => {
  const ink = { width: 70, height: 40, data: Uint8Array.from({ length: 70 * 40 }, (_, i) => 1 + (i % 250)) };

  it("gets paper at the right and the bottom up to multiples of 32", () => {
    const { dims, data } = handwritingInput(ink);
    expect(dims).toEqual([1, 1, 64, 96]);
    expect(data[0]).toBe(1);
    expect(data[39 * 96 + 69]).toBe(ink.data[39 * 70 + 69]);
    expect([data[70], data[40 * 96], data[data.length - 1]]).toEqual([0, 0, 0]);
  });

  it("loses the margin again", () => {
    const { data } = handwritingInput(ink);
    const planes = new Uint8Array(2 * data.length);
    planes.set(data);
    planes.set(data.map((v) => 255 - v), data.length);
    const seen = handwritingResult(ink, planes, data);
    expect([seen.width, seen.height]).toEqual([70, 40]);
    expect(seen.handwriting).toEqual(ink.data);
    expect(seen.print).toEqual(ink.data.map((v) => 255 - v));
    expect(seen.ink).toEqual(ink.data);
  });

  it("does not take planes of another size for the page", () => {
    const { data } = handwritingInput(ink);
    expect(() => handwritingResult(ink, new Uint8Array(100), data)).toThrow(/handwriting/);
    expect(() => handwritingResult(ink, new Uint8Array(2 * data.length), ink.data)).toThrow(/handwriting/);
  });

  it("asks the runtime once, in bytes, and passes the signal on", async () => {
    const jobs: Job[] = [];
    const rt = {
      run: async (job: Job) => {
        jobs.push(job);
        const { data } = job.inputs[HANDWRITING_INPUT] as { data: Uint8Array };
        const planes = new Uint8Array(2 * data.length);
        planes.set(data);
        return { ms: 1, outputs: { [HANDWRITING_OUTPUT]: { dims: [1, 2, 64, 96], data: planes } } };
      },
    } as unknown as VisionRuntime;
    const { signal } = new AbortController();
    const seen = await findHandwriting(rt, ink, { signal });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ net: "handwriting", outputs: { [HANDWRITING_OUTPUT]: { as: "raw" } } });
    expect((jobs[0] as Job).signal).toBe(signal);
    expect(seen.handwriting).toEqual(ink.data);
  });
});

describe("the network itself", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "handwriting-"));
  afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

  it("is small enough to ship inside the app", () => {
    expect(fs.statSync(NET).size).toBeLessThan(3_000_000);
  });

  it("tells a ruled table from scribbles in it, and says nothing about paper", async () => {
    const [w, h] = [832, 1152];
    const data = new Uint8Array(w * h);
    const [table, scribble]: [Uint8Array, Uint8Array] = [new Uint8Array(w * h), new Uint8Array(w * h)];
    const dot = (x: number, y: number, r: number, on: Uint8Array, dark: number): void => {
      for (let v = Math.floor(y - r); v <= y + r; v++) for (let u = Math.floor(x - r); u <= x + r; u++) if (Math.hypot(u - x, v - y) <= r) {
        data[v * w + u] = Math.max(data[v * w + u] as number, dark);
        on[v * w + u] = 1;
      }
    };
    for (let row = 0; row < 9; row++) for (let x = 96; x <= 736; x++) for (const d of [0, 1]) (data[(160 + row * 90 + d) * w + x] = 190), (table[(160 + row * 90 + d) * w + x] = 1);
    for (let col = 0; col < 5; col++) for (let y = 160; y <= 880; y++) for (const d of [0, 1]) (data[y * w + 96 + col * 160 + d] = 190), (table[y * w + 96 + col * 160 + d] = 1);
    // loops that lean, grow and shrink, as a hand makes them
    for (let row = 0; row < 8; row += 2) for (let col = 0; col < 4; col++) for (let t = 0; t < 26; t += 0.02) dot(118 + col * 160 + t * 3.6 + 9 * Math.cos(t * 1.7), 205 + row * 90 + (13 + 4 * Math.sin(t * 0.4 + col)) * Math.sin(t * 1.7) + 2 * Math.sin(t * 0.9), 1.5 + 0.4 * Math.sin(t), scribble, 175);
    const seen = await findHandwriting(nodeRuntime({ models: "", out }), { width: w, height: h, data });
    const share = (on: Uint8Array, not: Uint8Array, plane: Uint8Array): number => {
      let [all, yes] = [0, 0];
      for (let i = 0; i < on.length; i++) if (on[i] && !not[i]) (all++, (yes += (plane[i] as number) >= 128 ? 1 : 0));
      return yes / all;
    };
    expect(share(table, scribble, seen.print as Uint8Array)).toBeGreaterThan(0.95);
    expect(share(table, scribble, seen.handwriting)).toBeLessThan(0.02);
    expect(share(scribble, table, seen.handwriting)).toBeGreaterThan(0.85);
    const paper = Uint8Array.from(data, (v) => (v ? 0 : 1));
    expect(share(paper, scribble, seen.handwriting)).toBeLessThan(0.02);
    expect(HANDWRITING_SIDE % 32).toBe(0);
  });

  it("knows printed formulas from the same ones by hand", async () => {
    // A photograph drawn by train/handwriting, in faces that had no part in the training: fractions, roots and
    // powers in print above the middle, written with a ball pen below. One byte per pixel, 160 dpi.
    const [w, h, middle] = [717, 674, 334];
    const data = new Uint8Array(gunzipSync(fs.readFileSync(new URL("fixtures/formulas.ink.gz", import.meta.url))));
    const seen = await findHandwriting(nodeRuntime({ models: "", out }), { width: w, height: h, data });
    const written = (from: number, to: number): number => {
      let [all, yes] = [0, 0];
      for (let i = from * w; i < to * w; i++) if ((data[i] as number) > 60) (all++, (yes += (seen.handwriting[i] as number) > ((seen.print as Uint8Array)[i] as number) ? 1 : 0));
      return yes / all;
    };
    expect(written(0, middle)).toBeLessThan(0.05);
    expect(written(middle, h)).toBeGreaterThan(0.9);
  });
});
