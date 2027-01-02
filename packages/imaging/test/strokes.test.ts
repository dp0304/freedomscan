import { describe, expect, it, vi } from "vitest";
import { cleanExamPaper } from "../src/exam.ts";
import { applyFilter } from "../src/filters.ts";
import type { HandwritingSegmentation } from "../src/handwriting.ts";
import { inkPlane } from "../src/ink-plane.ts";
import { fastDownscale } from "../src/internal/resample.ts";
import { coveredRules, type InkColour, type Opinion, RULE, SEAL, STROKE, thinLines, voteStrokes } from "../src/internal/strokes.ts";
import { luma, pixel, solid } from "./helpers.ts";
import { camera, examScene, rect, scribble } from "./modes-synth.ts";

// whole pages, on a machine that may be busy with other things
vi.setConfig({ testTimeout: 60_000 });

/** Colour of an ink, per unit of what it takes from the paper. */
interface Ink {
  kind: number;
  cb: number;
  cr: number;
}
const BLUE: Ink = { kind: 1, cb: 0.28, cr: -0.12 };
const STAMP: Ink = { kind: SEAL, cb: -0.15, cr: 0.5 };

/** A page of ink on which every stroke comes with what the network says about it. */
class Sheet implements Opinion {
  readonly width = 1131;
  readonly height = 1600;
  readonly dark = new Uint8Array(this.width * this.height);
  readonly hand = new Uint8Array(this.width * this.height);
  readonly print = new Uint8Array(this.width * this.height);
  readonly colour: InkColour = {
    kind: new Uint8Array(this.width * this.height),
    cb: new Int8Array(this.width * this.height),
    cr: new Int8Array(this.width * this.height),
    dark: this.dark,
    lean: new Int16Array(this.width * this.height),
  };

  /** Returns the pixels it covers. */
  bar(x: number, y: number, w: number, h: number, dark: number, hand: number, print: number, ink?: Ink): number[] {
    const out: number[] = [];
    for (let v = y; v < y + h; v++) {
      for (let u = x; u < x + w; u++) {
        const i = v * this.width + u;
        this.dark[i] = Math.max(this.dark[i], dark);
        this.hand[i] = hand;
        this.print[i] = print;
        if (ink) this.tint(i, ink);
        out.push(i);
      }
    }
    return out;
  }

  tint(i: number, { kind, cb, cr }: Ink): void {
    const taken = this.dark[i] / (1 + 0.476 * cb + 0.2293 * cr);
    this.colour.kind[i] = kind;
    this.colour.cb[i] = Math.round(cb * taken);
    this.colour.cr[i] = Math.round(cr * taken);
  }

  /** Something like an E, 14 × 20. */
  letter(x: number, y: number, dark: number, hand: number, print: number): number[] {
    return [...this.bar(x, y, 3, 20, dark, hand, print), ...[0, 9, 17].flatMap((d) => this.bar(x + 3, y + d, 11, 3, dark, hand, print))];
  }

  frame(x: number, y: number, w: number, h: number, dark: number, hand: number, print: number, ink?: Ink): number[] {
    return [...this.bar(x, y, w, 3, dark, hand, print, ink), ...this.bar(x, y + h - 3, w, 3, dark, hand, print, ink), ...this.bar(x, y + 3, 3, h - 6, dark, hand, print, ink), ...this.bar(x + w - 3, y + 3, 3, h - 6, dark, hand, print, ink)];
  }
}

const share = (vote: Uint8Array, of: readonly number[], what: number): number => of.filter((i) => vote[i] === what).length / of.length;
/** Print that nobody doubts, so that the page has some. */
const printedLines = (s: Sheet): number[] => Array.from({ length: 60 }, (_, k) => s.letter(100 + (k % 30) * 20, 100 + 40 * Math.floor(k / 30), 230, 2, 250)).flat();

describe("voteStrokes: from the network's opinion to whole strokes", () => {
  it("takes a word that the network knows only half of", () => {
    const s = new Sheet();
    const print = printedLines(s);
    const word = Array.from({ length: 10 }, (_, k) => (k % 2 ? s.letter(100 + k * 20, 400, 220, 80, 110) : s.letter(100 + k * 20, 400, 220, 215, 25)));
    const vote = voteStrokes(s, 18);
    for (const letter of word) expect(share(vote, letter, STROKE.hand)).toBe(1);
    expect(share(vote, print, STROKE.print)).toBe(1);
  });

  it("keeps a printed letter that the network doubts, but not the same letter by itself among writing", () => {
    const s = new Sheet();
    printedLines(s);
    const doubted = s.letter(100, 400, 230, 90, 120);
    for (let k = 1; k < 9; k++) s.letter(100 + k * 20, 400, 230, 2, 250);
    const answer = s.letter(100, 600, 230, 90, 120);
    for (let k = 1; k < 9; k++) s.letter(100 + k * 20, 600, 230, 220, 20);
    const vote = voteStrokes(s, 18);
    expect(share(vote, doubted, STROKE.print)).toBe(1);
    expect(share(vote, answer, STROKE.hand)).toBe(1);
  });

  it("does not let writing far away on the page or on the next line decide about print", () => {
    const s = new Sheet();
    const print = printedLines(s);
    for (let k = 0; k < 30; k++) s.letter(100 + k * 20, 164, 230, 240, 5);
    expect(share(voteStrokes(s, 18), print, STROKE.print)).toBe(1);
  });

  it("keeps the frame around an answer that touches it", () => {
    const s = new Sheet();
    printedLines(s);
    const frame = s.frame(200, 400, 60, 40, 220, 3, 245);
    const digit = [...s.bar(225, 410, 4, 27, 210, 235, 15)];
    const vote = voteStrokes(s, 18);
    expect(share(vote, frame, STROKE.print)).toBe(1);
    expect(share(vote, digit, STROKE.hand)).toBeGreaterThan(0.95);
  });

  it("keeps the box of a form that is full of digits running into its sides, though the network is not sure of it", () => {
    const s = new Sheet();
    printedLines(s);
    const box = s.frame(200, 400, 130, 40, 220, 24, 190);
    const digits = Array.from({ length: 5 }, (_, k) => s.bar(212 + 24 * k, 408, 4, 29, 215, 240, 10)).flat();
    const vote = voteStrokes(s, 18);
    expect(share(vote, box, STROKE.print)).toBeGreaterThan(0.97);
    expect(share(vote, digits, STROKE.hand)).toBeGreaterThan(0.9);
  });

  it("leaves a letter whole where a pen crosses it", () => {
    const s = new Sheet();
    printedLines(s);
    const pen = s.bar(150, 410, 300, 4, 200, 240, 10);
    const letter = s.letter(300, 400, 230, 3, 245);
    // (the network sees both there)
    const crossing = letter.filter((i) => pen.includes(i));
    for (const i of crossing) {
      s.hand[i] = 220;
      s.print[i] = 180;
    }
    const vote = voteStrokes(s, 18);
    expect(crossing.length).toBeGreaterThan(10);
    expect(share(vote, letter, STROKE.print)).toBe(1);
    expect(share(vote, pen.filter((i) => !crossing.includes(i)), STROKE.hand)).toBe(1);
  });

  it("leaves a sign that lies whole under a stroke, but not the few pixels the network has doubts about", () => {
    const s = new Sheet();
    printedLines(s);
    const tick = s.bar(600, 480, 9, 90, 180, 240, 10);
    const minus = s.bar(601, 510, 7, 3, 190, 230, 200);
    const doubt = s.bar(602, 540, 3, 2, 190, 230, 200);
    const vote = voteStrokes(s, 18);
    expect(share(vote, minus, STROKE.print)).toBe(1);
    expect(share(vote, doubt, STROKE.hand)).toBe(1);
    const left = new Set([...minus, ...doubt]);
    expect(share(vote, tick.filter((i) => !left.has(i)), STROKE.hand)).toBe(1);
  });

  it("tells black letters from the pencil over them by their darkness", () => {
    const s = new Sheet();
    printedLines(s);
    const letter = s.letter(300, 400, 230, 3, 245);
    const pencil = s.bar(150, 409, 300, 4, 90, 235, 12);
    const vote = voteStrokes(s, 18);
    expect(share(vote, letter, STROKE.print)).toBe(1);
    expect(share(vote, pencil.filter((i) => !letter.includes(i)), STROKE.hand)).toBe(1);
  });

  it("knows a pencil by its gray also where the answer lines are as gray, and leaves the lines", () => {
    const s = new Sheet();
    const print = printedLines(s);
    // (it has its doubts about the last line)
    const rules = Array.from({ length: 12 }, (_, k) => (k < 11 ? s.bar(100, 300 + 100 * k, 900, 3, 90, 3, 240) : s.bar(100, 1400, 900, 3, 90, 45, 170)));
    for (let k = 0; k < 40; k++) s.letter(110 + (k % 20) * 20, 270 + 100 * Math.floor(k / 20), 90, 240, 8);
    // the network takes this word for print, but not by much
    const word = Array.from({ length: 6 }, (_, k) => s.letter(110 + k * 20, 870, 90, 45, 170)).flat();
    const vote = voteStrokes(s, 18);
    expect(share(vote, word, STROKE.hand)).toBe(1);
    expect(share(vote, [...print, ...rules.flat()], STROKE.print)).toBe(1);
  });

  it("asks a whole line whether its gray is pencil: only the tall letters are large enough to tell", () => {
    const s = new Sheet();
    const print = printedLines(s);
    for (let k = 0; k < 40; k++) s.letter(110 + (k % 20) * 20, 300 + 100 * Math.floor(k / 20), 90, 240, 8);
    /** Every how many letters the ink analysis takes for pencil. */
    const line = (y: number, every: number): number[] =>
      Array.from({ length: 24 }, (_, k) => {
        const letter = s.letter(110 + k * 20, y, 90, 30, 200);
        if (k % every === 0) for (const i of letter) s.colour.lean[i] = 100;
        return letter;
      }).flat();
    const footer = line(1500, 6);
    const answer = line(700, 1);
    const vote = voteStrokes(s, 18, s.colour);
    expect(share(vote, [...print, ...footer], STROKE.print)).toBe(1);
    expect(share(vote, answer, STROKE.hand)).toBe(1);
  });

  it("decides about a signature and the stamp under it separately", () => {
    const s = new Sheet();
    printedLines(s);
    const stamp = s.frame(300, 400, 160, 120, 150, 110, 120, STAMP);
    const pen = s.bar(260, 450, 240, 4, 170, 160, 60, BLUE);
    const vote = voteStrokes(s, 18, s.colour);
    expect(share(vote, stamp.filter((i) => !pen.includes(i)), STROKE.print)).toBe(1);
    expect(share(vote, pen, STROKE.hand)).toBe(1);
  });

  it("takes a blue pen whole where it crosses a red stamp, and with its pale edges", () => {
    const s = new Sheet();
    printedLines(s);
    const stamp = s.frame(300, 400, 160, 120, 110, 60, 160, STAMP);
    // too pale to show a colour; the network is of two minds
    const edges = [...s.bar(260, 449, 240, 1, 60, 90, 110), ...s.bar(260, 454, 240, 1, 60, 90, 110)];
    const pen = s.bar(260, 450, 240, 4, 150, 200, 40, BLUE);
    const crossing = pen.filter((i) => stamp.includes(i));
    for (const i of crossing) {
      s.dark[i] = 245;
      s.print[i] = 210;
    }
    const vote = voteStrokes(s, 18, s.colour);
    expect(crossing.length).toBeGreaterThan(10);
    expect(share(vote, [...pen, ...edges.filter((i) => !stamp.includes(i))], STROKE.hand)).toBeGreaterThan(0.99);
    expect(share(vote, stamp.filter((i) => !pen.includes(i) && !edges.includes(i)), STROKE.print)).toBe(1);
  });

  it("keeps print in the colour of the pen where the network is sure of it", () => {
    const s = new Sheet();
    printedLines(s);
    // half of all blue is the form, half the pen
    const blue = (letters: number[]): number[] => {
      for (const i of letters) s.tint(i, BLUE);
      return letters;
    };
    const form = Array.from({ length: 12 }, (_, k) => blue(s.letter(100 + 20 * k, 400, 170, 2, 250))).flat();
    const pen = Array.from({ length: 12 }, (_, k) => blue(s.letter(100 + 20 * k, 460, 170, 225, 20))).flat();
    const vote = voteStrokes(s, 18, s.colour);
    expect(share(vote, form, STROKE.print)).toBe(1);
    expect(share(vote, pen, STROKE.hand)).toBe(1);
  });

  it("takes the tip of a stroke with the stroke, whatever the network says of so few pixels", () => {
    const s = new Sheet();
    const print = printedLines(s);
    const pen = s.bar(150, 410, 300, 4, 200, 240, 10);
    const tip = s.bar(450, 411, 5, 2, 90, 20, 120);
    // (a printed dot by itself is no tip)
    const dot = s.bar(700, 500, 3, 3, 200, 20, 120);
    const vote = voteStrokes(s, 18);
    expect(share(vote, [...pen, ...tip], STROKE.hand)).toBe(1);
    expect(share(vote, [...print, ...dot], STROKE.print)).toBe(1);
  });

  it("takes nothing from a page without writing, even if the network has doubts here and there", () => {
    const s = new Sheet();
    const print = printedLines(s);
    const odd = [s.letter(100, 500, 230, 100, 110), s.letter(700, 900, 120, 80, 100)].flat();
    expect(share(voteStrokes(s, 18), [...print, ...odd], STROKE.print)).toBe(1);
  });
});

describe("coveredRules: printed lines go on under writing", () => {
  const W = 300;
  const H = 60;
  const page = (gapFrom: number, gapTo: number, over: boolean): [Uint8Array, Uint8Array] => {
    const line = new Uint8Array(W * H);
    const pen = new Uint8Array(W * H);
    for (let x = 20; x < 280; x++) {
      if (x < gapFrom || x >= gapTo) line[30 * W + x] = 1;
      else if (over) pen[30 * W + x] = 1;
    }
    return [line, pen];
  };

  it("fills the gap a stroke leaves", () => {
    const rules = coveredRules(...page(140, 150, true), W, H, 45, 26);
    for (let x = 140; x < 150; x++) expect(rules[30 * W + x]).toBe(RULE.alongX);
    expect(rules.reduce((a, v) => a + (v ? 1 : 0), 0)).toBe(10);
  });

  it("draws nothing where there is only paper, or where the gap is long", () => {
    expect(coveredRules(...page(140, 150, false), W, H, 45, 26).some(Boolean)).toBe(false);
    expect(coveredRules(...page(100, 180, true), W, H, 45, 26).some(Boolean)).toBe(false);
  });
});

describe("thinLines: ruled lines, not bands", () => {
  const W = 200;
  const H = 120;

  it("finds what is thin and long, both ways", () => {
    const mask = new Uint8Array(W * H);
    const set = (x: number, y: number, w: number, h: number): void => {
      for (let v = y; v < y + h; v++) mask.fill(255, v * W + x, v * W + x + w);
    };
    set(10, 10, 150, 3); // a line
    set(180, 5, 2, 100); // another, upright, to the last row but a few
    set(10, 40, 150, 20); // a band
    set(10, 90, 12, 3); // a dash
    set(100, 70, 95, 3); // a line that crosses the upright one
    const lines = thinLines(mask, W, H, 4, 40);
    const at = (x: number, y: number): number => lines[y * W + x];
    expect([at(10, 10), at(90, 11), at(159, 12), at(180, 5), at(181, 104), at(180, 71)]).toEqual([1, 1, 1, 1, 1, 1]);
    expect([at(90, 50), at(12, 45), at(15, 91), at(90, 20)]).toEqual([0, 0, 0, 0]);
    expect(lines.reduce((a, v) => a + v, 0)).toBe(150 * 3 + 2 * 100 + 93 * 3);
  });
});

describe("a page with the network's opinion", () => {
  const scene = examScene(1);
  const photo = camera(scene.img, { ca: 0.0008, tint: [1, 0.95, 0.84], level: 0.9, noise: 4, seed: 3 });
  const { width: W, height: H } = photo;
  const N = W * H;
  const inks = ["blue", "blueBlack", "black", "pencil", "red"] as const;
  /** Nothing is certain: 0.8 against 0.15. */
  const opinion = (hand: readonly (typeof inks)[number][]): HandwritingSegmentation => {
    const handwriting = new Uint8Array(N).fill(5);
    const print = new Uint8Array(N).fill(5);
    for (let i = 0; i < N; i++) {
      if (scene.gt.print[i] > 60) {
        print[i] = 205;
        handwriting[i] = 12;
      }
      if (hand.some((k) => scene.gt[k][i] > 60)) {
        handwriting[i] = 205;
        if (scene.gt.print[i] <= 60) print[i] = 38;
      }
    }
    return { width: W, height: H, handwriting, print };
  };
  it("loses the same strokes at every size, however unsure the network is of them", () => {
    // Along a line the network changes its mind about the answers every few letters.
    const seg = opinion(inks);
    for (let i = 0; i < N; i++) {
      if (seg.handwriting[i] <= 100) continue;
      seg.handwriting[i] = [235, 60, 160, 100, 205, 40, 130][Math.floor((i % W) / 90) % 7] as number;
      (seg.print as Uint8Array)[i] = 245 - seg.handwriting[i];
    }
    const segmentation = { ...seg, ink: inkPlane(photo).data };
    const kept = (img: typeof photo): number[] => {
      const { mask } = cleanExamPaper(img, { segmentation, whiten: false });
      // cells of 40 × 40 with black pen or pencil in them: how much of it is gone
      const cells = new Map<number, [number, number]>();
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (scene.gt.black[y * W + x] < 200 && scene.gt.pencil[y * W + x] < 200) continue;
        const c = cells.get(Math.floor(y / 40) * 100 + Math.floor(x / 40)) ?? [0, 0];
        c[0]++;
        if (mask[Math.min(img.height - 1, Math.floor(((y + 0.5) * img.height) / H)) * img.width + Math.min(img.width - 1, Math.floor(((x + 0.5) * img.width) / W))]) c[1]++;
        cells.set(Math.floor(y / 40) * 100 + Math.floor(x / 40), c);
      }
      return [...cells.values()].filter(([all]) => all > 40).map(([all, gone]) => gone / all);
    };
    const large = kept(photo);
    const small = kept(fastDownscale(photo, Math.round(0.8 * Math.max(W, H))).image);
    expect(large.length).toBeGreaterThan(8);
    expect(new Set(large.map((v) => v > 0.5)).size, "some go and some stay").toBe(2);
    expect(small.map((v) => v > 0.5)).toEqual(large.map((v) => v > 0.5));
  });

  const seen = (mask: Uint8Array, k: "print" | (typeof inks)[number]): number => {
    let all = 0;
    let gone = 0;
    for (let i = 0; i < N; i++) {
      if (scene.gt[k][i] < 200 || (k === "print" && inks.some((o) => scene.gt[o][i]))) continue;
      all++;
      if (mask[i]) gone++;
    }
    return gone / all;
  };

  it("takes black pen and pencil too, and leaves the print", () => {
    const res = cleanExamPaper(photo, { segmentation: opinion(inks) });
    for (const k of inks) expect(seen(res.mask, k), k).toBeGreaterThan(0.95);
    expect(seen(res.mask, "print")).toBeLessThan(0.005);
    // without it black pen stays
    expect(seen(cleanExamPaper(photo).mask, "black")).toBeLessThan(0.3);
  });

  it("keeps red marks when only the answers go", () => {
    const res = cleanExamPaper(photo, { segmentation: opinion(inks), keepRed: true });
    expect(seen(res.mask, "red")).toBeLessThan(0.05);
    expect(seen(res.mask, "black")).toBeGreaterThan(0.95);
  });

  it("leaves ink without a colour alone when it is told to", () => {
    const res = cleanExamPaper(photo, { segmentation: opinion(inks), pencil: "keep" });
    expect(seen(res.mask, "pencil")).toBeLessThan(0.05);
    expect(seen(res.mask, "black")).toBeLessThan(0.05);
    expect(seen(res.mask, "blue")).toBeGreaterThan(0.95);
  });

  it("takes pencil as neat as print where the gray of the page is writing, and only there", () => {
    type Place = (x: number, y: number) => boolean;
    /** The network takes the pencil there for print. */
    const neat = (there: Place): HandwritingSegmentation => {
      const seg = opinion(inks);
      for (let i = 0; i < N; i++) {
        if (scene.gt.pencil[i] <= 60 || !there(i % W, Math.floor(i / W))) continue;
        seg.handwriting[i] = 38;
        (seg.print as Uint8Array)[i] = 205;
      }
      return seg;
    };
    const gone = (mask: Uint8Array, there: Place): number => {
      let all = 0;
      let away = 0;
      for (let i = 0; i < N; i++) {
        if (scene.gt.pencil[i] < 200 || !there(i % W, Math.floor(i / W))) continue;
        all++;
        if (mask[i]) away++;
      }
      return away / all;
    };
    const last: Place = (x, y) => y > 1300 && x > 270;
    const { mask } = cleanExamPaper(photo, { segmentation: neat(last) });
    expect(gone(mask, last)).toBeGreaterThan(0.95);
    expect(gone(mask, (x, y) => !last(x, y))).toBeGreaterThan(0.95);
    expect(seen(mask, "print")).toBeLessThan(0.005);
    // Most of the gray is print to the network: then it is the gray of the form.
    const most: Place = (_x, y) => y > 260;
    expect(gone(cleanExamPaper(photo, { segmentation: neat(most) }).mask, most)).toBeLessThan(0.1);
  });

  it("overrules the colours: a page whose blue ink is print loses nothing of it", () => {
    const sure = opinion([]);
    for (let i = 0; i < N; i++) if (scene.gt.blue[i] > 60 || scene.gt.blueBlack[i] > 60) (sure.print as Uint8Array)[i] = 250;
    const res = cleanExamPaper(photo, { segmentation: sure });
    expect(seen(res.mask, "blue")).toBeLessThan(0.02);
    expect(seen(cleanExamPaper(photo).mask, "blue")).toBeGreaterThan(0.95);
  });

  it("takes neat letters with the blue pen they are written with, but not where half of the blue is print", () => {
    /** In `of` of ten strips the network is sure that the blue ink is print. How much of that goes? */
    const gone = (of: number): number => {
      const segmentation = opinion(inks);
      const neat: number[] = [];
      for (let i = 0; i < N; i++) {
        if (Math.max(scene.gt.blue[i], scene.gt.blueBlack[i]) <= 60) continue;
        const print = Math.floor((i % W) / 40) % 10 < of;
        segmentation.handwriting[i] = print ? 2 : 250;
        (segmentation.print as Uint8Array)[i] = print ? 250 : 2;
        if (print && Math.max(scene.gt.blue[i], scene.gt.blueBlack[i]) >= 200) neat.push(i);
      }
      const { mask } = cleanExamPaper(photo, { segmentation });
      return neat.filter((i) => mask[i]).length / neat.length;
    };
    expect(gone(2)).toBeGreaterThan(0.95);
    expect(gone(5)).toBeLessThan(0.2);
  });

  it("gives the look without handwriting the same strokes to take", () => {
    const look = applyFilter(photo, "no_handwriting", { segmentation: opinion(inks) });
    let dark = 0;
    let all = 0;
    for (let i = 0; i < N; i++) {
      if (scene.gt.black[i] < 200 || scene.gt.print[i]) continue;
      all++;
      if (luma(pixel(look, i % W, Math.floor(i / W))) < 180) dark++;
    }
    expect(dark / all).toBeLessThan(0.05);
  });

  it("keeps the pale blue lines of a notebook under blue writing", () => {
    const sheet = solid(1240, 1754, [243, 241, 234]);
    const lines: number[] = [];
    for (let y = 150; y < 1650; y += 70) {
      rect(sheet, null, 60, y, 1120, 3, [178, 204, 236]);
      lines.push(y);
    }
    // the red line of the margin, here and there dark enough for ink
    for (let y = 0; y < 1754; y += 16) rect(sheet, null, 90, y, 3, 16, y % 48 ? [240, 190, 192] : [214, 104, 112]);
    const pen = new Uint8Array(1240 * 1754);
    for (let k = 0; k < 6; k++) scribble(sheet, pen, 120, lines[2 + 2 * k] - 6, 12, 44, 4, [38, 66, 150], 5 + k);
    const print = new Uint8Array(pen.length);
    for (const y of lines) for (let v = y; v < y + 3; v++) for (let x = 60; x < 1180; x++) if (!pen[v * 1240 + x]) print[v * 1240 + x] = 190;
    for (let y = 0; y < 1754; y++) print.fill(190, y * 1240 + 90, y * 1240 + 93);
    const segmentation: HandwritingSegmentation = { width: 1240, height: 1754, handwriting: pen.map((v) => (v > 60 ? 235 : 4)), print, ink: inkPlane(sheet).data };
    for (const side of [1754, 1000]) {
      const page = fastDownscale(sheet, side).image;
      const { image, mask } = cleanExamPaper(page, { segmentation, whiten: false });
      const k = page.width / 1240;
      let written = 0;
      let gone = 0;
      for (let y = 0; y < page.height; y++) for (let x = 0; x < page.width; x++) {
        if (pen[Math.floor((y + 0.5) / k) * 1240 + Math.min(1239, Math.floor((x + 0.5) / k))] < 250) continue;
        written++;
        if (mask[y * page.width + x]) gone++;
      }
      expect(gone / written, `writing at ${side}`).toBeGreaterThan(0.95);
      let margin = 0;
      for (let y = 0; y < page.height; y++) {
        const [r, , b] = pixel(image, Math.floor(91.5 * k), y);
        if (r - b > 20) margin++;
      }
      expect(margin / page.height, `margin at ${side}`).toBeGreaterThan(0.93);
      for (const y of lines) {
        const blue = (at: number): number => {
          const [r, , b] = pixel(image, Math.round(1100 * k), Math.floor((at + 1.5) * k));
          return b - r;
        };
        expect(blue(y) - blue(y + 35), `line ${y} at ${side}`).toBeGreaterThan(20);
      }
    }
  });

  it("draws the line under an answer on", () => {
    const page = solid(700, 990, [236, 232, 220]);
    const at = (x: number, y: number, v: number): void => {
      for (let c = 0; c < 3; c++) page.data[(y * 700 + x) * 4 + c] = v;
    };
    const handwriting = new Uint8Array(700 * 990);
    const print = new Uint8Array(700 * 990);
    for (let x = 100; x < 500; x++) {
      for (const y of [500, 501]) {
        at(x, y, 60);
        print[y * 700 + x] = 250;
      }
    }
    // four strokes of a black pen that cross it, in ink that hides the line
    for (const from of [150, 220, 290, 360]) {
      for (let y = 470; y < 520; y++) {
        for (let x = from; x < from + 4; x++) {
          at(x, y, 35);
          handwriting[y * 700 + x] = 240;
          print[y * 700 + x] = 6;
        }
      }
    }
    const out = cleanExamPaper(page, { segmentation: { width: 700, height: 990, handwriting, print }, whiten: false }).image;
    expect(luma(pixel(out, 151, 485))).toBeGreaterThan(220);
    for (let x = 100; x < 500; x++) expect(luma(pixel(out, x, 500)), `x ${x}`).toBeLessThan(110);
  });
});

describe("inkPlane: what the network looks at", () => {
  it("has the same ink in light and in shadow, and none on the paper", () => {
    const page = solid(1000, 1400, [240, 236, 226]);
    for (let y = 0; y < 1400; y++) {
      for (let x = 0; x < 1000; x++) {
        const light = 1 - 0.55 * (x / 1000);
        const ink = y % 100 < 4 && x % 40 < 25 ? 0.25 : 1;
        for (let c = 0; c < 3; c++) page.data[(y * 1000 + x) * 4 + c] *= light * ink;
      }
    }
    const { width, height, data } = inkPlane(page);
    expect([width, height]).toEqual([1000, 1400]);
    const [bright, shade] = [data[701 * 1000 + 50], data[701 * 1000 + 930]];
    expect(bright).toBeGreaterThan(170);
    expect(Math.abs(bright - shade)).toBeLessThan(12);
    expect(data[750 * 1000 + 50]).toBeLessThan(6);
    expect(data[750 * 1000 + 930]).toBeLessThan(6);
  });

  it("comes at the size that is asked for, never larger than the page", () => {
    const page = solid(1000, 1400, [240, 236, 226]);
    expect(inkPlane(page, 700)).toMatchObject({ width: 500, height: 700 });
    expect(inkPlane(page, 1600)).toMatchObject({ width: 1000, height: 1400 });
  });
});
