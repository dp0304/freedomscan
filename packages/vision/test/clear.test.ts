import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as ort from "onnxruntime-node";
import { afterAll, describe, expect, it } from "vitest";
import { CLEAR } from "../src/models.ts";
import { nodeRuntime } from "../src/node.ts";
import { placesIn } from "../src/onnx.ts";

const out = fs.mkdtempSync(path.join(os.tmpdir(), "vision-"));
afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

const varint = (v: number): number[] => (v < 128 ? [v] : [(v % 128) | 128, ...varint(Math.floor(v / 128))]);
const field = (n: number, bytes: Uint8Array): Buffer => Buffer.concat([Buffer.from([...varint(n * 8 + 2), ...varint(bytes.length)]), bytes]);
type Weight = { dims: [number, number, number, number]; set: [to: number, from: number, gain: number][] };

/** A file like the downloaded one, with weights that make the result easy to tell: only the middle of a few kernels is not 0. */
function network(weights: Record<string, Weight>): Buffer {
  const tensors = Object.entries(weights).map(([name, { dims, set }]) => {
    const [planes, from, h, w] = dims;
    const values = new Float32Array(planes * from * h * w);
    for (const [a, b, gain] of set) values[((a * from + b) * h + (h >> 1)) * w + (w >> 1)] = gain;
    return field(5, Buffer.concat([Buffer.from(dims.flatMap((d) => [8, ...varint(d)])), Buffer.from([16, 1]), field(8, Buffer.from(`${name}.weight`)), field(9, new Uint8Array(values.buffer))]));
  });
  return Buffer.concat([Buffer.from([8, 10]), field(7, Buffer.concat([field(2, Buffer.from("a network")), ...tensors]))]);
}
const block = (n: number, first: Weight["set"] = [], second: Weight["set"] = []): Record<string, Weight> => ({
  [`blocks.${n}.conv1`]: { dims: [64, 64, 3, 3], set: first },
  [`blocks.${n}.conv2`]: { dims: [64, 64, 3, 3], set: second },
});

describe("the 8-bit network for clear photos", () => {
  it("takes its weights out of the file next to it", async () => {
    const file = network({
      stem: { dims: [64, 3, 5, 5], set: [[0, 0, 1]] },
      ...Object.assign({}, ...Array.from({ length: 24 }, (_, n) => block(n))),
      // Red goes through this block twice: what turns negative between the layers must be gone, the rest adds a quarter.
      ...block(3, [[1, 0, -1], [2, 0, 1]], [[0, 1, 0.5], [0, 2, 0.25]]),
      "upsampler.0": { dims: [12, 64, 3, 3], set: [0, 1, 2, 3].map((n) => [n, 0, 0.25]) },
    });
    fs.writeFileSync(path.join(out, CLEAR.name), file);
    const place = placesIn(file).get("blocks.3.conv2.weight");
    expect(place).toMatchObject({ dims: [64, 64, 3, 3], length: 64 * 64 * 9 * 4 });
    expect(file.readFloatLE((place?.offset ?? 0) + 4 * (2 * 9 + 4))).toBe(0.25);

    const data = new Uint8Array(12 * 10 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([102, 51, 204, 255], i);
    const { outputs } = await nodeRuntime({ models: out, out, threads: 2 }).run({ net: "clear", inputs: { photo: { image: { width: 12, height: 10, data } } }, outputs: { picture: { as: "raw" } } });
    expect(outputs.picture.dims).toEqual([1, 3, 20, 24]);
    const at = (plane: number) => Number(outputs.picture.data[plane * 480 + 10 * 24 + 12]);
    // 0.4, and a quarter of (0.4 + 0.4 × 1.25).
    expect(at(0)).toBeCloseTo(0.4 + 0.25 * 0.9, 2);
    expect(at(1)).toBeCloseTo(0.2, 3);
    expect(at(2)).toBeCloseTo(0.8, 3);
  });

  const models = fileURLToPath(new URL("../models", import.meta.url));
  it.skipIf(!fs.existsSync(path.join(models, CLEAR.name)))("draws the same picture as the downloaded network", async () => {
    const [w, h] = [96, 80];
    const data = new Uint8Array(w * h * 4).fill(255);
    // Edges, slopes and grain.
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) data[(y * w + x) * 4 + c] = Math.min(255, 60 + x + c * 20 + (Math.hypot(x - 50, y - 40) < 22 ? 90 : 0) + ((x * 7 + y * 13 + c * 5) % 11));
    const { outputs } = await nodeRuntime({ models, out, threads: 2 }).run({ net: "clear", inputs: { photo: { image: { width: w, height: h, data } } }, outputs: { picture: { as: "raw" } } });
    const planes = Float32Array.from({ length: w * h * 3 }, (_, i) => (data[(i % (w * h)) * 4 + Math.floor(i / (w * h))] as number) / 255);
    const session = await ort.InferenceSession.create(path.join(models, CLEAR.name), { intraOpNumThreads: 2, logSeverityLevel: 3 });
    const exact = Object.values(await session.run({ x: new ort.Tensor("float32", planes, [1, 3, h, w]) }))[0]?.data as Float32Array;
    let sum = 0;
    for (let i = 0; i < exact.length; i++) sum += (Number(outputs.picture.data[i]) - (exact[i] as number)) ** 2;
    // Off by less than 3 of 255 on average.
    expect(Math.sqrt(sum / exact.length) * 255).toBeLessThan(3);
  });
});
