/** The Rust version of what is done to a page as a sheet of paper, to books, notes and forms: the same as the TypeScript, to the pixel. */
import { describe, expect, it } from "vitest";
import {
  type BendWay,
  cleanCarbonForm,
  coverEdges,
  detectFingers,
  dewarpPage,
  estimatePageCurl,
  fadeRuledLines,
  findBookGutter,
  flattenBookSpread,
  flattenPage,
  type PageBend,
  pageEdges,
  type PageEdges,
  type Quad,
  removeFingers,
  removeGutterShadow,
  resize,
  type RgbaImage,
  warpPerspective,
} from "../src/index.ts";
import { addNoise, blurImage, drawFinger, fillPolygon, fillRectRgb, texturedBackground } from "./helpers.ts";
import { carbonScene, curlScene } from "./modes-synth.ts";
import { both, H, PAGES, same, W } from "./native-pages.ts";
import { scanPage } from "./scan-pages.ts";

function held(): RgbaImage {
  const { img } = scanPage({ w: W, h: H, shade: true, stamp: true });
  const shadow = { dx: 5, dy: 9, depth: 0.25, soft: 14 };
  drawFinger(img, { x: W - 60, y: 420 }, 0.1, 24, [236, 188, 160], shadow);
  drawFinger(img, { x: 70, y: H - 50 }, 2.2, 27, [104, 68, 50], shadow);
  addNoise(img, 3, 5);
  return img;
}

function notes(): RgbaImage {
  const { img } = scanPage({ w: W, h: H, signature: true });
  for (let y = 60; y < H - 30; y += 32) fillRectRgb(img, 0, y, W, 2, [158, 184, 220]);
  fillRectRgb(img, 70, 0, 2, H, [226, 150, 150]);
  return img;
}

const SHEETS: Record<string, () => RgbaImage> = {
  ...PAGES,
  "a page in somebody's hands": held,
  "the page of a book": () => resize(curlScene().curled, 700, 910),
  "a carbon copy": () => resize(carbonScene().img, W, 877),
  "ruled paper": notes,
};
/** A page bent both ways. */
const way = (bow: number): BendWay => {
  const at = Array.from({ length: 65 }, (_, k) => k / 64);
  return { bow, long: 1.03, wide: 0.98, at: at.map((p) => p + 0.01 * Math.sin(6 * p)), a: at.map((p) => bow * Math.sin(3 * p)), b: at.map((p) => 1 - bow * p) };
};
const BOTH: PageBend = { across: way(0.03), sides: way(0.02), part: [0.01, 0, 1, 0.97] };
const DEPTHS = Array.from({ length: 160 }, (_, i) => Math.max(0, 30 * Math.sin(i / 20)));

describe("the Rust version", () => {
  describe.each(Object.entries(SHEETS))("of %s", (_, page) => {
    it("lays it flat, and takes off what holds it and what lies around it", { timeout: 60_000 }, () => {
      const [ts, rust] = both(page(), (img) => {
        const covered = coverEdges(img, [DEPTHS, null, [12], [0, 40]]);
        return {
          covered,
          fingers: detectFingers(img),
          "without fingers": removeFingers(img),
          flat: flattenPage(img),
          "flat, with other pixels": flattenPage(img, { pixels: covered, minBow: 0.5, cropToEdges: false, focalLength: 700 }),
          "flat in a way that is known": [BOTH, { ...BOTH, lying: true, part: undefined }, { across: BOTH.across }, { sides: BOTH.sides, part: BOTH.part }].map((bend) => flattenPage(img, { pixels: covered, bend })),
          "a page of a book": dewarpPage(img),
          "a page of a book, with everything asked for": dewarpPage(img, { maxSide: 640, minCurlPx: 0.5, focalLength: 900, nadir: { x: img.width, y: 0 }, arcLength: false, cropToEdges: true }),
          "a page of a book, in two steps": dewarpPage(img, { curl: estimatePageCurl(img) }),
        };
      });
      same(ts, rust, "it");
    });

    it("takes off the fold of a book, the lines of a notebook and the colour of a carbon copy", { timeout: 60_000 }, () => {
      const [ts, rust] = both(page(), (img) => ({
        gutter: findBookGutter(img),
        "no shadow in it": removeGutterShadow(img),
        "less shadow in it": removeGutterShadow(img, { maxGain: 1.1 }),
        ...(img.width < 8 ? {} : { "two pages": flattenBookSpread(img, { fingers: "remove" }) }),
        "faded lines": fadeRuledLines(img),
        "no lines": fadeRuledLines(img, { strength: 1, vertical: false }),
        form: cleanCarbonForm(img),
        "form in grey": cleanCarbonForm(img, { keepStamps: false, boostFaint: false }),
      }));
      same(ts, rust, "it");
    });
  });

  it("finds the table at the edges of a page", () => {
    const photo = texturedBackground(900, 700, 5, [122, 86, 54], 22);
    const outline = [[100, 80], [300, 98], [500, 104], [700, 92], [800, 78], [806, 350], [800, 620], [450, 603], [100, 622], [114, 300]];
    fillPolygon(photo, outline.map(([x, y]) => ({ x, y })), [238, 235, 228]);
    for (let y = 150; y < 560; y += 30) fillRectRgb(photo, 170, y, 560, 7, [42, 42, 48]);
    const quad: Quad = [{ x: 100, y: 78 }, { x: 806, y: 78 }, { x: 806, y: 622 }, { x: 100, y: 622 }];
    const [ts, rust] = both(blurImage(photo, 1), (photo) => {
      const page = warpPerspective(photo, quad, { trim: true });
      const edges = pageEdges(page, photo, quad) as PageEdges;
      const pixels = coverEdges(page, edges);
      return { edges, pixels, flat: flattenPage(page, { pixels }), none: pageEdges(photo, photo, quad), whole: pageEdges(photo, photo, [{ x: 0, y: 0 }, { x: 900, y: 0 }, { x: 900, y: 700 }, { x: 0, y: 700 }]) };
    });
    expect(ts.edges.filter(Boolean).length).toBeGreaterThan(2);
    same(ts, rust, "it");
  });
});
