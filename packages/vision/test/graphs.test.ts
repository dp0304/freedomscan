import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { nodeRuntime } from "../src/node.ts";

const out = fs.mkdtempSync(path.join(os.tmpdir(), "vision-"));
afterAll(() => fs.rmSync(out, { recursive: true, force: true }));
// Both graphs are written by our own code: no downloaded network is needed.
const runtime = nodeRuntime({ models: "", out, threads: 2 });

const W = 128;
const H = 160;
type Rgb = readonly [number, number, number];
const PERSON: Rgb = [205, 122, 58];
const TOP: Rgb = [38, 92, 160];
const BOTTOM: Rgb = [150, 160, 40];
/** Hair: the person ends in a soft edge 14 px wide. */
const alpha = (x: number, y: number) => Math.min(1, Math.max(0, (70 + 8 * Math.sin(y / 9) - x) / 14 + 0.5));
const mix = (a: Rgb, b: Rgb, k: number) => a.map((v, c) => v * k + (b[c] as number) * (1 - k)) as unknown as Rgb;

describe("the zones for the hair network", () => {
  it("is sure inside and outside, and looks closely along the outline", async () => {
    const [w, h] = [64, 80];
    const rough = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rough[y * w + x] = x < 32 ? 255 : 0;
    // Coarse map: the lower third is left out, a spot on the right belongs to the person after all.
    const keep = new Uint8Array(16 * 20).fill(128);
    keep.fill(0, 14 * 16);
    for (let y = 2; y < 8; y++) for (let x = 11; x < 16; x++) keep[y * 16 + x] = 255;
    const { outputs } = await runtime.run({
      net: "trimap",
      inputs: { image: { image: { width: 4, height: 4, data: new Uint8Array(64).fill(90) }, width: W, height: H }, rough: { data: rough, dims: [1, 1, h, w] }, keep: { data: keep, dims: [1, 1, 20, 16] } },
      outputs: { zones: { as: "raw" }, pixels: { as: "raw" } },
    });
    const zone = (x: number, y: number) => outputs.zones.data[y * W + x];
    expect(outputs.pixels.dims).toEqual([1, 4, H, W]);
    expect(zone(10, 70)).toBe(255);
    expect(zone(64, 80)).toBe(127);
    expect(zone(100, 90)).toBe(0);
    expect(zone(10, 150)).toBe(0);
    expect(zone(120, 40)).toBe(255);
  });
});

describe("taking the old background out of the hair", () => {
  it("gives the person's own colours on one even colour", async () => {
    const data = new Uint8Array(W * H * 4).fill(255);
    const outline = new Float32Array(W * H);
    const zones = new Uint8Array(W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const a = alpha(x, y);
        data.set(mix(PERSON, mix(BOTTOM, TOP, y / H), a).map(Math.round), (y * W + x) * 4);
        outline[y * W + x] = a;
        zones[y * W + x] = a <= 0 ? 0 : a >= 1 ? 255 : 127;
      }
    const picture = { width: W, height: H, data };
    const { outputs } = await runtime.run({
      net: "clean",
      inputs: { picture: { image: picture, width: W, height: H }, outline: { data: outline, dims: [1, 1, H, W] }, zones: { data: zones, dims: [1, 1, H, W] } },
      outputs: { person: { as: "raw" }, mask: { as: "raw" } },
    });
    const n = W * H;
    let before = 0;
    let after = 0;
    let soft = 0;
    // The wall's colour is that of the upper corners; one of them is the person here, so it is read from the result.
    const wall = [0, 1, 2].map((c) => (outputs.person.data as Float32Array)[c * n + 100 * W + 126] as number);
    for (let y = 60; y < H - 20; y++)
      for (let x = 0; x < W; x++) {
        const a = alpha(x, y);
        if (a < 0.1 || a > 0.9) continue;
        soft++;
        for (let c = 0; c < 3; c++) {
          const ideal = ((PERSON[c] as number) / 255) * a + (wall[c] as number) * (1 - a);
          after += Math.abs((outputs.person.data[c * n + y * W + x] as number) - ideal);
          before += Math.abs((data[(y * W + x) * 4 + c] as number) / 255 - ideal);
        }
      }
    expect(soft).toBeGreaterThan(500);
    // Less than 3 of 255 off, where the old background made it many times that.
    expect((after / soft / 3) * 255).toBeLessThan(3);
    expect(after).toBeLessThan(before / 5);
    expect(outputs.mask.data[80 * W + 5]).toBe(1);
    expect(outputs.mask.data[80 * W + 120]).toBe(0);
  });
});

describe("with the real networks", () => {
  const models = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "models");
  it.runIf(fs.existsSync(path.join(models, "yunet.onnx")))("finds no face in a picture of nothing", async () => {
    const { findFaces } = await import("../src/faces.ts");
    const data = new Uint8Array(320 * 240 * 4).map((_, i) => (i * 7) % 251);
    expect(await findFaces(nodeRuntime({ models, out, threads: 2 }), { width: 320, height: 240, data })).toEqual({ faces: [], width: 320, height: 240 });
  });
});
