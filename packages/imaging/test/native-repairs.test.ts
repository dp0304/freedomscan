/** The Rust version of the repairs, of finding a page and of what somebody wrote on it: the same as the TypeScript, to the pixel. */
import { describe, it } from "vitest";
import {
  analyzeGrain,
  analyzeMoire,
  assessQuality,
  autoFix,
  classifyInk,
  cleanExamPaper,
  detectDocument,
  detectShowThrough,
  inkPlane,
  photoHd,
  reduceGrain,
  reduceMoire,
  removeHandwriting,
  removeShowThrough,
  sharpen,
} from "../src/index.ts";
import { both, PAGES, same } from "./native-pages.ts";

describe("the Rust version", () => {
  describe.each(Object.entries(PAGES))("of %s", (_, page) => {
    it("repairs it, to the pixel", { timeout: 60_000 }, () => {
      const [ts, rust] = both(page(), (img) => ({
        fixes: autoFix(img),
        "every fix": autoFix(img, { force: ["moire", "grain", "show_through", "sharpen", "specks"] }),
        "the fixes of a preview": autoFix(img, { replay: ["moire", "shadows"], photo: false }),
        "what they would be": autoFix(img, { dryRun: true, beforeLook: true }),
        "specks, too": autoFix(img, { specks: true, skip: ["moire", "grain"] }),
        grain: analyzeGrain(img),
        "no grain": reduceGrain(img),
        moire: analyzeMoire(img),
        "no moire": reduceMoire(img),
        "less moire": reduceMoire(img, { strength: 0.6, minProminence: 9, known: true }, analyzeMoire(img)),
        back: detectShowThrough(img),
        "no back": removeShowThrough(img, { strength: 0.8, sharpness: 0.9 }),
        crisp: sharpen(img, { amount: 1.4, radius: 2 }),
      }));
      same(ts, rust, "it");
    });

    it("finds it, and what somebody wrote on it", { timeout: 60_000 }, () => {
      const [ts, rust] = both(page(), (img) => {
        const found = detectDocument(img, { whole: true });
        return {
          found,
          live: detectDocument(img, { maxSide: 320, expect: "card" }),
          quality: assessQuality(img),
          "quality of the page": assessQuality(img, found?.quad ?? null, { blurMaxSide: 700 }),
          ink: inkPlane(img),
          "less ink": inkPlane(img, 200),
          classes: classifyInk(img),
          exam: cleanExamPaper(img),
          "answers only": removeHandwriting(img, { mode: "answers_only", darkStrokes: "keep" }),
          "black ink": cleanExamPaper(img, { blackInk: "remove", whiten: false, base: false }),
        };
      });
      same(ts, rust, "it");
    });

    it("makes an old photo of it as good as it can be", { timeout: 60_000 }, () => {
      const [ts, rust] = both(page(), (img) => ({ usual: photoHd(img), strong: photoHd(img, { scale: 1, denoise: 2, sharpen: 1.5 }), only: photoHd(img, { scale: 2, denoise: 0 }) }));
      same(ts, rust, "it");
    });
  });
});
