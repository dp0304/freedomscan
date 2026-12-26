/** Where the words of a PDF stand (pdf.js tells only how wide a whole line is) and what order they are read in. */
import { PDFDict, PDFDocument, PDFName, StandardFonts } from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { addGlyphlessFont, CidEncoder } from "../src/font/glyphless.ts";
import { extractText } from "../src/index.ts";
import type { ExtractedPage } from "../src/types.ts";

const [W, H] = [600, 800];
const LINES = ["Invoice No. INV-2026-0042 issued to William Miller, Illinois", "Total due 12/31/2026: $1,284.50 (incl. 5% tax)", "WILLIAMS & Sons, IBAN DE89 3704 0044 0532 0130 00"];

/** The farthest any word begins or ends from its real place, in em. */
async function farthest(name: StandardFonts, size = 14): Promise<number> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(name);
  const page = doc.addPage([W, H]);
  LINES.forEach((line, i) => page.drawText(line, { x: 50, y: 700 - 40 * i, size, font }));
  const [read] = await extractText(await doc.save());
  let worst = 0;
  let k = 0;
  for (const line of LINES) {
    for (const m of line.matchAll(/\S+/g)) {
      const word = read!.words[k++]!;
      expect(word.text).toBe(m[0]);
      // Letter by letter: pdf-lib measures with kerning and draws without.
      const at = (n: number): number => 50 + Array.from(line.slice(0, n)).reduce((sum, c) => sum + font.widthOfTextAtSize(c, size), 0);
      const [from, to] = [at(m.index), at(m.index + m[0].length)];
      worst = Math.max(worst, Math.abs(word.box[0] * W - from) / size, Math.abs(word.box[2] * W - to) / size);
    }
  }
  expect(k).toBe(read!.words.length);
  return worst;
}

describe("words of a PDF", () => {
  it("stand where they are printed, wide and narrow letters before them or not", async () => {
    // Equally wide characters would be up to two characters off.
    expect(await farthest(StandardFonts.Helvetica)).toBeLessThan(0.12);
    expect(await farthest(StandardFonts.TimesRoman)).toBeLessThan(0.12);
    expect(await farthest(StandardFonts.HelveticaBold)).toBeLessThan(0.5);
    expect(await farthest(StandardFonts.TimesRomanBold)).toBeLessThan(0.5);
  });

  it("are exact in a fixed pitch", async () => {
    expect(await farthest(StandardFonts.Courier)).toBeLessThan(0.01);
  });

  it("hang below each other in vertical writing", async () => {
    const read = await drawn([{ text: "第一條　房屋所在地", at: [500, 700] }, { text: "臺北市中正區", at: [460, 700] }], "Identity-V");
    expect(read.words.map((w) => w.text)).toEqual(["第一條", "房屋所在地", "臺北市中正區"]);
    // From the middle of its top downwards, 20 points a character, the second word behind a blank as wide.
    expect(px(read)).toEqual([[490, 100, 510, 160], [490, 180, 510, 280], [450, 100, 470, 220]]);
    expect(read.text.split("\n")).toEqual(["第一條　房屋所在地", "臺北市中正區"]);
  });
});

interface Piece {
  text: string;
  at: [number, number];
  /** Lies on its side, read downwards. */
  turned?: boolean;
}

/** A page with pieces of text drawn one by one, 20 points high (every character 10 wide). */
async function drawn(pieces: Piece[], encoding = "Identity-H"): Promise<ExtractedPage> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([W, H]);
  const encoder = new CidEncoder();
  const cids = pieces.map((p) => encoder.encode(p.text));
  const font = addGlyphlessFont(doc.context, encoder);
  doc.context.lookup(font, PDFDict).set(PDFName.of("Encoding"), PDFName.of(encoding));
  page.node.setFontDictionary(PDFName.of("F"), font);
  const show = pieces.map((p, i) => `/Span BMC BT /F 20 Tf ${p.turned ? "0 -1 1 0" : "1 0 0 1"} ${p.at[0]} ${p.at[1]} Tm <${cids[i]!.map((cid) => cid.toString(16).padStart(4, "0")).join("")}> Tj ET EMC`);
  page.node.addContentStream(doc.context.register(doc.context.stream(show.join("\n"))));
  return (await extractText(await doc.save()))[0]!;
}

const px = (page: ExtractedPage): number[][] => page.words.map((w) => [w.box[0] * W, w.box[1] * H, w.box[2] * W, w.box[3] * H].map(Math.round));

describe("text drawn in pieces, as browsers do", () => {
  it("is read down a column, with numbers on their side in it", async () => {
    // Every character upright on its own, 20 points below the one before.
    const down = (text: string, x: number, y: number): Piece[] => Array.from(text, (c, i) => ({ text: c, at: [x, y - 20 * i] }));
    const read = await drawn([...down("租金每月", 500, 700), { text: "28500", at: [502, 636], turned: true }, ...down("元整\ufe10", 500, 570), ...down("於每月", 460, 700)]);
    expect(read.text.split("\n").map((l) => l.replaceAll(" ", ""))).toEqual(["租金每月28500元整，", "於每月"]);
  });

  it("is read from the right in Arabic, whatever end it was drawn from", async () => {
    // One line from its left end, letters in the shapes they have in the word; the other as one piece.
    const read = await drawn([
      { text: "\ufe8e", at: [100, 700] }, { text: "\ufeae", at: [110, 700] }, { text: "\ufedc", at: [120, 700] }, { text: "\ufeb7", at: [130, 700] },
      { text: "2026", at: [150, 700] }, { text: "/12", at: [190, 700] }, { text: "INV", at: [230, 700] }, { text: "42A", at: [270, 700] },
      { text: "\ufee2", at: [310, 700] }, { text: "\ufed7", at: [320, 700] }, { text: "\ufead", at: [330, 700] },
      { text: "\u0649\u0644\u0639", at: [100, 660] },
    ]);
    expect(read.text.split("\n")).toEqual(["رقم INV 42A 2026/12 شكرا", "على"]);
    expect(read.words.map((w) => w.text)).toEqual(["رقم", "INV", "42A", "2026/12", "شكرا", "على"]);
    expect(px(read)[0]!.filter((_, i) => i % 2 === 0)).toEqual([310, 340]);
    expect(px(read)[4]!.filter((_, i) => i % 2 === 0)).toEqual([100, 140]);
  });

  it("leaves rows of a table as they are", async () => {
    const read = await drawn([{ text: "一", at: [100, 700] }, { text: "二", at: [200, 700] }, { text: "三", at: [100, 660] }, { text: "四", at: [200, 660] }, { text: "合", at: [100, 600] }, { text: "計", at: [100, 560] }]);
    expect(read.text.split("\n").map((l) => l.replaceAll(/\s/g, ""))).toEqual(["一二", "三四", "合", "計"]);
  });
});
