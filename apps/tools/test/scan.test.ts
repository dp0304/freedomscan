import { AUTO_FIXES, DOCUMENT_SIZES_MM, FILTER_MODES, createImage, rotate } from "@freedomscan/imaging";
import { describe, expect, it } from "vitest";
import { getCopy } from "../src/i18n/index.ts";
import { SITE_LOCALES } from "../src/i18n/locales.ts";
import { withJpegDpi } from "../src/lib/files.ts";
import { copyDocOptions, defaultCopyDoc } from "../src/lib/page-model.ts";
import type { Quad } from "@freedomscan/imaging";
import {
  BLACK_INK_HINT_RATIO,
  COPY_DOC_GROUP,
  COPY_DOC_IDS,
  COPY_LOOKS,
  FILTER_IDS,
  FIX_IDS,
  type FixId,
  NO_ADJUSTMENTS,
  type Rotation,
  aspectMatches,
  chosenFixes,
  copyGroupOrder,
  dataPageSize,
  docToImageOrder,
  expectFor,
  formatMm,
  fullQuad,
  groupRuns,
  imageToDocOrder,
  inkHint,
  insetQuad,
  isCardSize,
  isConvexQuad,
  isFullFrame,
  isNeutral,
  mmField,
  nudgeCorner,
  parseCustomSize,
  parseMm,
  regionDocOrder,
  replayFixes,
  rotatedSize,
  scaleQuad,
  scaleStrokes,
  signed,
  toAdjustOptions,
  turn,
  unrotatePoint,
} from "../src/lib/scan.ts";

const ROTATIONS: Rotation[] = [0, 90, 180, 270];

describe("ids mirror @freedomscan/imaging", () => {
  it("looks are filter modes of the library", () => {
    for (const id of FILTER_IDS) expect(FILTER_MODES).toContain(id);
  });
  it("one-tap fixes are the library's AUTO_FIXES, in order; grain goes with every look", () => {
    expect([...FIX_IDS]).toEqual(AUTO_FIXES.filter((id) => id !== "grain"));
  });
  it("copy document types are the registry minus full-page paper sizes", () => {
    const registry = Object.keys(DOCUMENT_SIZES_MM).filter((id) => id !== "a4" && id !== "letter");
    expect([...COPY_DOC_IDS].sort()).toEqual(registry.sort());
    for (const id of COPY_DOC_IDS) expect(COPY_DOC_GROUP[id]).toBeTruthy();
  });
  it("copy looks are filter modes", () => {
    for (const l of COPY_LOOKS) expect(FILTER_MODES).toContain(l);
  });
});

describe("one-tap fix replay", () => {
  it("forces exactly the measured fixes and skips the rest", () => {
    const r = replayFixes(["shadows", "color_cast"], "clear");
    expect(r.force).toEqual(["shadows", "color_cast"]);
    expect(r.skip).toEqual(FIX_IDS.filter((f) => f !== "shadows" && f !== "color_cast"));
    expect(r.specks).toBe(false);
    expect(replayFixes(["specks"], "clear").specks).toBe(true);
  });
  it("leaves the light to a look, does it itself without one", () => {
    expect(replayFixes(["shadows"], "clear").beforeLook).toBe(true);
    expect(replayFixes(["shadows"], "original").beforeLook).toBe(false);
  });
  it("user choices: turned-off fixes go, specks only when asked", () => {
    const detected: FixId[] = ["shadows", "lighting", "sharpen"];
    expect(chosenFixes(detected, new Set(), false)).toEqual(["shadows", "lighting", "sharpen"]);
    expect(chosenFixes(detected, new Set<FixId>(["lighting"]), true)).toEqual(["shadows", "sharpen", "specks"]);
    expect(chosenFixes([], new Set(), false)).toEqual([]);
  });
});

describe("adjustments", () => {
  it("slider values map to the library's −1…1 range, clamped", () => {
    expect(toAdjustOptions({ brightness: 20, contrast: -150, sharpness: -10 })).toEqual({ brightness: 0.2, contrast: -1, sharpness: 0 });
    expect(toAdjustOptions({ brightness: Number.NaN, contrast: 100, sharpness: 50 })).toEqual({ brightness: 0, contrast: 1, sharpness: 0.5 });
    expect(isNeutral(NO_ADJUSTMENTS)).toBe(true);
    expect(isNeutral({ ...NO_ADJUSTMENTS, sharpness: 5 })).toBe(false);
  });
  it("signed read-out uses a true minus sign", () => {
    expect(signed(20)).toBe("+20");
    expect(signed(-15)).toBe("−15");
    expect(signed(0)).toBe("0");
  });
});

describe("quarter turns", () => {
  it("turn wraps both ways", () => {
    expect(turn(270)).toBe(0);
    expect(turn(0, -90)).toBe(270);
    expect(rotatedSize(300, 200, 90)).toEqual({ width: 200, height: 300 });
    expect(rotatedSize(300, 200, 180)).toEqual({ width: 300, height: 200 });
  });

  it("unrotatePoint agrees with the library's rotate()", () => {
    const w = 7;
    const h = 4;
    // One marked pixel at (5, 1) → find it after each turn.
    const img = createImage(w, h, [255, 255, 255, 255]);
    const at = (1 * w + 5) * 4;
    img.data[at] = 0;
    for (const r of ROTATIONS) {
      const turned = r === 0 ? img : rotate(img, r);
      let found = -1;
      for (let i = 0; i < turned.width * turned.height; i++) if (turned.data[i * 4] === 0) found = i;
      const X = found % turned.width;
      const Y = Math.floor(found / turned.width);
      // Pixel centres: the turned pixel (X, Y) comes from the unturned pixel (5, 1).
      const back = unrotatePoint({ x: X + 0.5, y: Y + 0.5 }, r, w, h);
      expect({ x: back.x - 0.5, y: back.y - 0.5 }, `r=${r}`).toEqual({ x: 5, y: 1 });
    }
  });

  it("strokes scale with their points and radius", () => {
    const s = scaleStrokes([{ action: "erase", radius: 10, points: [{ x: 100, y: 50 }] }], 0.5);
    expect(s).toEqual([{ action: "erase", radius: 5, points: [{ x: 50, y: 25 }] }]);
  });
});

describe("true-size copies", () => {
  it("custom sizes: decimal comma, range, one-decimal field text", () => {
    expect(parseMm("85,6")).toBe(85.6);
    expect(parseMm(" 54 ")).toBe(54);
    expect(parseMm("12")).toBeNull();
    expect(parseMm("300")).toBeNull();
    expect(parseMm("8x")).toBeNull();
    expect(parseCustomSize("125", "88")).toEqual({ width: 125, height: 88 });
    expect(parseCustomSize("125", "")).toBeNull();
    expect(mmField(85.6)).toBe("85.6");
    expect(mmField(53.98)).toBe("54");
  });

  it("card size, aspect and size labels", () => {
    expect(isCardSize({ widthMm: 53.98, heightMm: 85.6 })).toBe(true);
    expect(isCardSize({ widthMm: 88, heightMm: 60 })).toBe(false);
    expect(aspectMatches(1712, 1080, 85.6, 53.98)).toBe(true);
    expect(aspectMatches(1080, 1712, 85.6, 53.98)).toBe(true);
    expect(aspectMatches(1000, 1000, 85.6, 53.98)).toBe(false);
    expect(formatMm(85.6, 53.98, "en")).toBe("85.6 × 54 mm");
    expect(formatMm(85.6, 53.98, "de")).toBe("85,6 × 54 mm");
  });

  it("picker groups: regional documents first on Chinese pages", () => {
    expect(copyGroupOrder("en")[0]).toBe("cards");
    expect(copyGroupOrder("zh-Hans")[0]).toBe("region");
    expect(regionDocOrder("zh-Hans")[0]).toBe("cn_id_card");
    expect(regionDocOrder("zh-Hant")[0]).toBe("tw_id_card");
    expect(groupRuns([{ group: "a" }, { group: "a" }, { group: "b" }]).map((g) => [g.label, g.items.length])).toEqual([
      ["a", 2],
      ["b", 1],
    ]);
  });

  it("every locale gets every document type, named, with the registry sizes", () => {
    for (const locale of SITE_LOCALES) {
      const docs = copyDocOptions(locale, getCopy(locale));
      expect(docs.map((d) => d.id).sort(), locale).toEqual([...COPY_DOC_IDS, "custom"].sort());
      for (const d of docs) {
        expect(d.name.length, `${locale} ${d.id}`).toBeGreaterThan(0);
        expect(d.group.length, `${locale} ${d.id}`).toBeGreaterThan(0);
        if (d.id !== "custom") {
          expect(d.widthMm).toBe(DOCUMENT_SIZES_MM[d.id].widthMm);
          expect(d.verified).toBe(DOCUMENT_SIZES_MM[d.id].verified);
          expect(d.sizeLabel).toMatch(/ × .* mm$/);
        }
      }
      // Groups are contiguous (one <optgroup> each).
      const labels = groupRuns(docs).map((g) => g.label);
      expect(new Set(labels).size, locale).toBe(labels.length);
    }
    expect(copyDocOptions("zh-Hans", getCopy("zh-Hans"))[0]?.id).toBe("cn_id_card");
    expect(copyDocOptions("en", getCopy("en"))[0]?.id).toBe("id1");
    expect(defaultCopyDoc("passportCopy", "ja")).toBe("passport");
    expect(defaultCopyDoc("idCardCopy", "zh-Hans")).toBe("cn_id_card");
    expect(defaultCopyDoc("idCardCopy", "fr")).toBe("id1");
  });

  it("detection shape prior per document type", () => {
    expect(expectFor("passport", { width: 125, height: 88 })).toBe("passport");
    expect(expectFor("id3", { width: 125, height: 88 })).toBe("passport");
    expect(expectFor("id1", { width: 85.6, height: 53.98 })).toBe("card");
    expect(expectFor("cn_id_card", { width: 85.6, height: 54 })).toBe("card");
    expect(expectFor("custom", { width: 54, height: 85.6 })).toBe("card");
    expect(expectFor("a5", { width: 148, height: 210 })).toBe("page");
  });
});

describe("corners", () => {
  const W = 400;
  const H = 300;
  const q = (...pts: [number, number][]) => pts.map(([x, y]) => ({ x, y })) as Quad;

  it("whole photo, 5% inset, full-frame test", () => {
    expect(fullQuad(W, H)).toEqual(q([0, 0], [W, 0], [W, H], [0, H]));
    expect(insetQuad(W, H)).toEqual(q([20, 15], [380, 15], [380, 285], [20, 285]));
    expect(isFullFrame(q([0.5, 0], [W, 0.8], [W - 1, H], [0, H]), W, H)).toBe(true);
    expect(isFullFrame(insetQuad(W, H), W, H)).toBe(false);
    expect(scaleQuad(insetQuad(W, H), 0.5)[2]).toEqual({ x: 190, y: 142.5 });
  });

  it("only convex, clockwise, unfolded corners can be applied", () => {
    expect(isConvexQuad(insetQuad(W, H))).toBe(true);
    expect(isConvexQuad(q([30, 40], [350, 10], [390, 290], [5, 250]))).toBe(true);
    // crossed: top-right and bottom-right swapped (a bow tie)
    expect(isConvexQuad(q([20, 15], [380, 285], [380, 15], [20, 285]))).toBe(false);
    // mirrored: convex but counter-clockwise, would warp a mirror image
    expect(isConvexQuad(q([380, 15], [20, 15], [20, 285], [380, 285]))).toBe(false);
    // a dent (one corner pulled inside) and a corner on a line
    expect(isConvexQuad(q([20, 15], [380, 15], [150, 120], [20, 285]))).toBe(false);
    expect(isConvexQuad(q([0, 0], [200, 0], [W, 0], [0, H]))).toBe(false);
  });

  it("arrow keys move a corner 0.5% (Shift 2.5%) of the photo, kept on it", () => {
    const p = { x: 100, y: 100 };
    expect(nudgeCorner(p, "ArrowRight", false, W, H)).toEqual({ x: 102, y: 100 });
    expect(nudgeCorner(p, "ArrowUp", false, W, H)).toEqual({ x: 100, y: 98.5 });
    expect(nudgeCorner(p, "ArrowLeft", true, W, H)).toEqual({ x: 90, y: 100 });
    expect(nudgeCorner(p, "ArrowDown", true, W, H)).toEqual({ x: 100, y: 107.5 });
    expect(nudgeCorner({ x: 1, y: 299 }, "ArrowLeft", true, W, H)).toEqual({ x: 0, y: 299 });
    expect(nudgeCorner({ x: 1, y: 299 }, "ArrowDown", true, W, H)).toEqual({ x: 1, y: 300 });
    expect(nudgeCorner(p, "Enter", false, W, H)).toBeNull();
  });

  it("document-order corners (passportDataPageQuad) → screen order, for every MRZ rotation", () => {
    // An upright 125 × 88 page; the photo shows it turned so that rotate(photo, r) makes it upright.
    const doc = q([0, 0], [125, 0], [125, 88], [0, 88]);
    for (const r of ROTATIONS) {
      const photo = rotatedSize(125, 88, r === 90 || r === 270 ? 90 : 0);
      const inPhoto = doc.map((p) => unrotatePoint(p, r, photo.width, photo.height)) as Quad;
      const screen = docToImageOrder(inPhoto, r);
      const sum = screen.map((p) => p.x + p.y);
      const diff = screen.map((p) => p.x - p.y);
      // top-left has the smallest x + y, bottom-right the largest; top-right the largest x − y.
      expect(sum.indexOf(Math.min(...sum)), `r=${r}`).toBe(0);
      expect(sum.indexOf(Math.max(...sum)), `r=${r}`).toBe(2);
      expect(diff.indexOf(Math.max(...diff)), `r=${r}`).toBe(1);
      expect(diff.indexOf(Math.min(...diff)), `r=${r}`).toBe(3);
      expect(isConvexQuad(screen), `r=${r}`).toBe(true);
      expect(imageToDocOrder(screen, r), `r=${r}`).toEqual(inPhoto);
    }
  });

  it("data page warp size: mean of top and bottom, height at 125 : 88", () => {
    expect(dataPageSize(q([0, 0], [1250, 0], [1250, 880], [0, 880]))).toEqual({ width: 1250, height: 880 });
    // perspective: top 1200, bottom 1300 → 1250 wide
    expect(dataPageSize(q([50, 0], [1250, 0], [1300, 900], [0, 900]))).toEqual({ width: 1250, height: 880 });
  });
});

describe("exam black-ink hint", () => {
  it("probe (option off): bench exams with black answers hint, pages without black writing don't", () => {
    const at = (ratio: number) => ({ handwriting: ratio * 100000, print: 100000 });
    expect(BLACK_INK_HINT_RATIO).toBe(0.005);
    for (const r of [0.035, 0.016, 0.0051]) expect(inkHint(false, at(r)), `ratio ${r}`).toBe("likely");
    for (const r of [0, 0.0049]) expect(inkHint(false, at(r)), `ratio ${r}`).toBeNull();
    expect(inkHint(false, { handwriting: 10, print: 0 })).toBe("likely");
    expect(inkHint(false, null)).toBeNull();
  });

  it("option on: any black handwriting found means some may be left", () => {
    expect(inkHint(true, { handwriting: 1, print: 100000 })).toBe("left");
    expect(inkHint(true, { handwriting: 0, print: 100000 })).toBeNull();
  });
});

describe("JPEG density", () => {
  const jfif = () =>
    new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9]);
  it("patches an existing JFIF header to dots per inch", () => {
    const out = withJpegDpi(jfif(), 300);
    expect(out[13]).toBe(1);
    expect((out[14]! << 8) | out[15]!).toBe(300);
    expect((out[16]! << 8) | out[17]!).toBe(300);
    expect(out.length).toBe(jfif().length);
  });
  it("inserts a JFIF header when there is none, and leaves non-JPEG bytes alone", () => {
    const exif = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9]);
    const out = withJpegDpi(exif, 300);
    expect(out.length).toBe(exif.length + 18);
    expect([out[2], out[3], out[6], out[7], out[8], out[9]]).toEqual([0xff, 0xe0, 0x4a, 0x46, 0x49, 0x46]);
    expect((out[14]! << 8) | out[15]!).toBe(300);
    expect(out.slice(20)).toEqual(exif.slice(2));
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    expect(withJpegDpi(png, 300)).toBe(png);
  });
});
