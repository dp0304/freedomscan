import { describe, expect, it } from "vitest";
import { findFaces, personArea, readFaces, rivals, type Face } from "../src/faces.ts";
import type { NetJob, VisionRuntime } from "../src/types.ts";

const W = 640;
const H = 480;
const PARTS = { cls: 1, obj: 1, bbox: 4, kps: 10 } as const;

interface Seen {
  /** In px of the network's input. */
  box: [number, number, number, number];
  points: [number, number][];
  score: number;
  /** Cell that reports it. */
  cell: [number, number];
}

/** What the network would answer: the way back from faces to its numbers. */
function answer(faces: Seen[], step = 16): Record<string, { data: Float32Array }> {
  const out: Record<string, { data: Float32Array }> = {};
  for (const s of [8, 16, 32]) for (const [part, n] of Object.entries(PARTS)) out[`${part}_${s}`] = { data: new Float32Array((W / s) * (H / s) * n) };
  for (const f of faces) {
    const i = f.cell[1] * (W / step) + f.cell[0];
    const [x, y, w, h] = f.box;
    (out[`cls_${step}`] as { data: Float32Array }).data[i] = f.score;
    (out[`obj_${step}`] as { data: Float32Array }).data[i] = f.score;
    (out[`bbox_${step}`] as { data: Float32Array }).data.set([(x + w / 2) / step - f.cell[0], (y + h / 2) / step - f.cell[1], Math.log(w / step), Math.log(h / step)], i * 4);
    (out[`kps_${step}`] as { data: Float32Array }).data.set(f.points.flatMap(([px, py]) => [px / step - f.cell[0], py / step - f.cell[1]]), i * 10);
  }
  return out;
}
const view = { width: 1280, height: 960, x: 0, y: 0, scaleX: 2, scaleY: 2 };
const upright = (x: number, y: number, k: number, score = 0.95): Seen => ({
  box: [x - 40 * k, y - 45 * k, 80 * k, 110 * k],
  points: [[x - 18 * k, y], [x + 18 * k, y], [x, y + 18 * k], [x - 14 * k, y + 36 * k], [x + 14 * k, y + 36 * k]],
  score,
  cell: [Math.floor(x / 16), Math.floor(y / 16)],
});

describe("reading the face network", () => {
  it("gives box, eyes, mouth and chin in pixels of the picture", () => {
    const [f, ...more] = readFaces(answer([upright(320, 200, 1)]), view, 0.7);
    expect(more).toHaveLength(0);
    expect(f?.box.x).toBeCloseTo(560, 1);
    expect(f?.box.height).toBeCloseTo(220, 1);
    expect(f?.eyes[0].x).toBeCloseTo(604, 1);
    expect(f?.eyes[1].y).toBeCloseTo(400, 1);
    expect(f?.mouth[1].y).toBeCloseTo(472, 1);
    // The box ends at y = 265 of the network's picture.
    expect(f?.chin.y).toBeCloseTo(530, 1);
    expect(f?.tilt).toBeCloseTo(0, 3);
  });

  it("counts a face once that several cells report, and drops unsure ones", () => {
    const a = upright(320, 200, 1);
    const again: Seen = { ...a, score: 0.9, cell: [a.cell[0] + 1, a.cell[1]] };
    expect(readFaces(answer([a, again, upright(100, 300, 0.5, 0.5)]), view, 0.7)).toHaveLength(1);
  });

  it("puts the chin of a leaning head on the middle line of the face", () => {
    const turn = (20 * Math.PI) / 180;
    const s = upright(320, 200, 1);
    const points = s.points.map(([x, y]): [number, number] => [320 + (x - 320) * Math.cos(turn) - (y - 200) * Math.sin(turn), 200 + (x - 320) * Math.sin(turn) + (y - 200) * Math.cos(turn)]);
    const [f] = readFaces(answer([{ ...s, points }]), view, 0.7) as [Face];
    expect(f.tilt).toBeCloseTo(20, 1);
    const down = 1.75 * 72;
    expect(f.chin.x).toBeCloseTo(640 - Math.sin(turn) * down, 0);
    expect(f.chin.y).toBeCloseTo(400 + Math.cos(turn) * down, 0);
  });

  it("asks for the picture as the network was trained: BGR bytes, sides in steps of 32", async () => {
    let job: NetJob<never> | null = null;
    const runtime: VisionRuntime = {
      run: async (j) => {
        job = j as never;
        return { outputs: answer([upright(320, 200, 1)]) as never, views: { input: view } };
      },
    };
    expect(await findFaces(runtime, "file:///x.jpg")).toMatchObject({ faces: [{ score: expect.closeTo(0.95, 3) }], width: 1280, height: 960 });
    expect((job as unknown as NetJob<never>).inputs.input).toMatchObject({ order: "bgr", scale: 1, multiple: 32 });
  });
});

describe("who is meant", () => {
  const faces = (...k: number[]) => readFaces(answer(k.map((size, i) => upright(90 + i * 170, 200, size))), view, 0.7);

  it("orders by size and ignores people far behind", () => {
    const [first, second] = faces(0.6, 1);
    expect((first as Face).box.height).toBeGreaterThan((second as Face).box.height);
    expect(rivals(faces(1))).toBe(0);
    expect(rivals(faces(1, 0.3))).toBe(0);
    expect(rivals(faces(1, 0.6, 0.5))).toBe(2);
    expect(rivals([])).toBe(0);
  });

  it("cuts head and shoulders out of a large picture, and leaves a tight one alone", () => {
    const [f] = faces(1) as [Face];
    const wide = personArea(f, { width: 4000, height: 3000 });
    expect(wide).not.toBeNull();
    const area = wide as NonNullable<typeof wide>;
    expect(area.y).toBeLessThan(f.box.y - f.box.height * 0.3);
    expect(area.y + area.height).toBeGreaterThan(f.chin.y + f.box.height * 2);
    expect(area.width).toBeGreaterThan(f.box.width * 3);
    expect(personArea(f, { width: 500, height: 700 })).toBeNull();
  });
});
