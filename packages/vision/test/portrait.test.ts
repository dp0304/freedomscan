import { describe, expect, it } from "vitest";
import { cutOut, onePerson } from "../src/portrait.ts";
import type { NetId, NetJob, OutputSpec, VisionRuntime } from "../src/types.ts";

const W = 256;
const H = 320;
type Rect = [x0: number, y0: number, x1: number, y1: number];
/** An outline out of rectangles: white ones first, then black ones. */
function outline(white: Rect[], black: Rect[] = []) {
  const data = new Uint8Array(W * H);
  for (const [value, list] of [[255, white], [0, black]] as const) for (const [x0, y0, x1, y1] of list) for (let y = y0; y < y1; y++) data.fill(value, y * W + x0, y * W + x1);
  return { data, width: W, height: H };
}
const HEAD: Rect = [88, 40, 168, 150];
const BODY: Rect = [40, 170, 216, 320];
const NECK: Rect = [108, 140, 148, 180];
const face = { x: 96 / W, y: 60 / H, width: 64 / W, height: 84 / H };
/** Value of the coarse map at a place of the outline. */
const at = (kept: ReturnType<typeof onePerson>, x: number, y: number) => kept.mask[Math.floor(y / 4) * kept.width + Math.floor(x / 4)];

describe("one person", () => {
  it("leaves out what stands apart from the face", () => {
    const kept = onePerson(outline([HEAD, NECK, BODY, [226, 20, 256, 150]]), face);
    expect(at(kept, 128, 100)).toBe(128);
    expect(at(kept, 240, 80)).toBe(0);
    expect(kept.face).toBe(1);
  });

  it("follows the face, not the size", () => {
    const small: Rect = [10, 60, 50, 120];
    const kept = onePerson(outline([small, [90, 40, 250, 320]]), { x: 14 / W, y: 64 / H, width: 32 / W, height: 48 / H });
    expect(at(kept, 30, 90)).toBe(128);
    expect(at(kept, 200, 200)).toBe(0);
    expect(at(onePerson(outline([small, [90, 40, 250, 320]]), null), 200, 200)).toBe(128);
  });

  it("closes a white shirt under the chin, but not the gap beside the neck", () => {
    const shirt: Rect = [116, 196, 140, 260];
    const besideNeck: Rect = [60, 150, 100, 168];
    const kept = onePerson(outline([HEAD, NECK, BODY, [40, 100, 60, 180]], [shirt, besideNeck]), face);
    expect(at(kept, 128, 230)).toBe(255);
    expect(at(kept, 80, 160)).not.toBe(255);
  });

  it("says when the face was not taken for a person", () => {
    expect(onePerson(outline([BODY]), face).face).toBe(0);
    expect(onePerson(outline([]), face).share).toBe(0);
  });
});

/** Answers like a platform, without networks; `hair` decides what the hair network does. */
function pretend(map: ReturnType<typeof outline>, hair: (pixels: number) => void) {
  const ran: NetId[] = [];
  const jobs: NetJob<Record<string, OutputSpec>>[] = [];
  let pixels = 0;
  const runtime: VisionRuntime = {
    run: async (job) => {
      ran.push(job.net);
      jobs.push(job as never);
      if (job.net === "trimap") pixels = ((job.inputs.image as { width: number }).width ?? 0) * ((job.inputs.image as { height: number }).height ?? 0);
      if (job.net === "hair") hair(pixels);
      const outputs = Object.fromEntries(
        Object.entries(job.outputs).map(([name, spec]) => [name, spec.as === "map" ? map : spec.as === "raw" ? { uri: `file:///${name}.bin`, dims: [1, 1, 8, 8] } : { uri: `file:///${name}.${spec.format ?? "jpg"}`, width: W, height: H }]),
      );
      return { outputs: outputs as never, views: {} };
    },
  };
  return { runtime, ran, jobs };
}
const person = outline([HEAD, NECK, BODY]);
const picture = { image: "file:///photo.jpg", width: 1200, height: 1500 };
const boxed = { box: { x: face.x * 1200, y: face.y * 1500, width: face.width * 1200, height: face.height * 1500 } } as never;
const memory = () => Object.assign(new Error("full"), { code: "memory" });

describe("cutting out", () => {
  it("passes the photo to every step as a file, and big results as files too", async () => {
    const p = pretend(person, () => undefined);
    const r = await cutOut(p.runtime, { ...picture, face: boxed });
    expect(r).toMatchObject({ fine: true, mask: { uri: "file:///mask.png" }, person: { uri: "file:///person.jpg" } });
    expect(p.ran).toEqual(["person", "trimap", "hair", "clean"]);
    expect(p.jobs[3]?.inputs).toMatchObject({ outline: { uri: "file:///alphas.bin" }, zones: { uri: "file:///zones.bin" } });
  });

  it("looks at the hair in a smaller picture when memory is short", async () => {
    const seen: number[] = [];
    const p = pretend(person, (pixels) => {
      seen.push(pixels);
      if (seen.length === 1) throw memory();
    });
    expect((await cutOut(p.runtime, { ...picture, face: boxed }))?.fine).toBe(true);
    expect(seen).toHaveLength(2);
    expect(seen[1] as number).toBeLessThan((seen[0] as number) * 0.7);
  });

  it("starts small where memory is known to be short", async () => {
    const seen: number[] = [];
    const p = pretend(person, (pixels) => void seen.push(pixels));
    await cutOut(p.runtime, { ...picture, face: boxed, pixels: 400_000 });
    expect(seen).toHaveLength(1);
    expect(seen[0] as number).toBeLessThan(400_000);
  });

  it("still gives an outline when the hair network never fits", async () => {
    const p = pretend(person, () => {
      throw memory();
    });
    expect((await cutOut(p.runtime, { ...picture, face: boxed }))?.fine).toBe(false);
    expect(p.jobs.at(-1)?.inputs.outline).toMatchObject({ dims: [1, 1, H, W] });
  });

  it("does not swallow other mistakes", async () => {
    const p = pretend(person, () => {
      throw Object.assign(new Error("broken"), { code: "model" });
    });
    await expect(cutOut(p.runtime, { ...picture, face: boxed })).rejects.toThrow("broken");
  });

  it("says that nobody is there", async () => {
    expect(await cutOut(pretend(outline([]), () => undefined).runtime, picture)).toBeNull();
    // Something was found, but not where the face is.
    expect(await cutOut(pretend(outline([BODY]), () => undefined).runtime, { ...picture, face: boxed })).toBeNull();
  });
});
