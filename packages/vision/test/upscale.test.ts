import { describe, expect, it, vi } from "vitest";
import type { NetJob, OutputSpec, VisionRuntime } from "../src/types.ts";
import { upscale, upscaleZoom } from "../src/upscale.ts";

type Job = NetJob<Record<string, OutputSpec>>;
/** Works through 20 pieces that take `ms` each on a clock of its own, and stops when it is told to. */
function pretend(ms: (zoom: number, piece: number) => number, pieces = 20) {
  const jobs: Job[] = [];
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const runtime: VisionRuntime = {
    run: async (job) => {
      jobs.push(job as never);
      const zoom = job.tiles?.zoom ?? 1;
      for (let i = 1; i <= pieces; i++) {
        now += ms(zoom, i);
        job.onProgress?.(i / pieces);
        if (job.signal?.aborted) throw Object.assign(new Error("cancelled"), { code: "cancelled" });
      }
      return { outputs: { picture: { uri: "file:///large.jpg", width: 2, height: 2 } } as never, views: {} };
    },
  };
  return { runtime, jobs };
}
const photo = { image: "file:///old.jpg", width: 1000, height: 800 };

describe("making photos larger", () => {
  it("leaves small photos as they are and makes large ones smaller first, never below their own size", () => {
    expect(upscaleZoom(640, 480)).toBe(1);
    expect(upscaleZoom(2000, 1600, 2_000_000) ** 2 * 2000 * 1600).toBeCloseTo(2_000_000, 0);
    expect(upscaleZoom(6000, 4000)).toBe(0.5);
  });

  it("works in pieces, once, when there is time", async () => {
    const p = pretend(() => 500);
    const seen: number[] = [];
    expect(await upscale(p.runtime, { ...photo, onProgress: (s) => seen.push(s) })).toMatchObject({ uri: "file:///large.jpg" });
    expect(p.jobs).toHaveLength(1);
    expect(p.jobs[0]?.tiles).toEqual({ overlap: 16, zoom: 1 });
    expect(seen.at(-1)).toBe(1);
  });

  it("starts again with a smaller photo on a slow phone", async () => {
    // 20 pieces of 5 s: 100 s, where 45 are fine.
    const p = pretend((zoom) => 5000 * zoom * zoom);
    await upscale(p.runtime, photo);
    expect(p.jobs).toHaveLength(2);
    expect(p.jobs[1]?.tiles?.zoom).toBeCloseTo(Math.sqrt(45 / 100), 2);
  });

  it("goes on when only opening the network was slow, or when most of it is done", async () => {
    const opening = pretend((_, piece) => (piece === 1 ? 30_000 : 500));
    await upscale(opening.runtime, photo);
    expect(opening.jobs).toHaveLength(1);
    const tired = pretend((_, piece) => (piece < 12 ? 1000 : 9000));
    await upscale(tired.runtime, photo);
    expect(tired.jobs).toHaveLength(1);
  });

  it("does not start again when somebody has stopped it", async () => {
    const stop = new AbortController();
    const p = pretend(() => 100);
    const work = upscale(p.runtime, { ...photo, signal: stop.signal, onProgress: (s) => s > 0.3 && stop.abort() });
    await expect(work).rejects.toThrow("cancelled");
    expect(p.jobs).toHaveLength(1);
  });
});
