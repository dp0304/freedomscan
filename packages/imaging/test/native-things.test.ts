/** The Rust version of counting, of looking for traces of editing and of joining photos: the same as the TypeScript. */
import { describe, it } from "vitest";
import { countObjects, crop, inspectTampering, type RgbaImage, smartHd, stitchVerticalDetailed } from "../src/index.ts";
import { all, both, PAGES, same } from "./native-pages.ts";

const part = (img: RgbaImage, from: number, to: number): RgbaImage => crop(img, { x: 0, y: from * img.height, width: img.width, height: (to - from) * img.height });

describe("the Rust version", () => {
  it.each(Object.entries(PAGES))("counts, looks for traces and joins, to the last bit: %s", { timeout: 60_000 }, (_, page) => {
    const [ts, rust] = both(page(), (img) =>
      all({
        counted: () => [countObjects(img), countObjects(img, { example: { x: 0.4 * img.width, y: 0.4 * img.height } })],
        traces: () => inspectTampering(img),
        joined: () => stitchVerticalDetailed([part(img, 0, 0.6), part(img, 0.45, 1)]),
        "as good as it can be": () => smartHd(img, { look: "clear" }),
      }),
    );
    same(ts, rust, "it");
  });
});
