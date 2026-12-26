/// <reference types="node" />
/** Other words on a page, in real browsers: the old ones are gone, the new ones stand where they stood, everything else is untouched. */
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { chromium, webkit, type Browser } from "playwright-core";
import { afterAll, describe, expect, it } from "vitest";
import type { setWords, WordJob, WordsSet } from "../src/words/index.ts";
import { browsers, type Name } from "./stage/browser.ts";

const names = (Object.keys(browsers) as Name[]).filter((n) => browsers[n]);
const running = new Map<Name, Browser>();
afterAll(async () => {
  for (const b of running.values()) await b.close();
});

/** Texts as they are printed: left end and baseline, in pixels. */
interface Print {
  text: string;
  x: number;
  y: number;
  size: number;
  color: string;
  bold?: boolean;
  serif?: boolean;
}
interface Seen extends WordsSet {
  /** Dark pixels in a box of the page: before, after. */
  dark: Record<string, [number, number]>;
  /** Mean colour of the ink after it. */
  colour: Record<string, [number, number, number]>;
  /** Pixels outside of all jobs that changed. */
  strayed: number;
  progress: number[];
}
type Box = [x: number, y: number, w: number, h: number];

let script: Promise<string> | undefined;
const bundle = (): Promise<string> =>
  (script ??= build({
    stdin: { contents: `import { setWords } from "./index.ts"; globalThis.setWords = setWords;`, resolveDir: fileURLToPath(new URL("../src/words", import.meta.url)), loader: "ts" },
    bundle: true,
    write: false,
    format: "iife",
    target: ["chrome91", "safari16.4"],
    charset: "utf8",
    logLevel: "error",
  }).then((r) => r.outputFiles[0]!.text));

async function set(name: Name, printed: Print[], jobs: WordJob[], language: string, look: Record<string, Box>): Promise<Seen> {
  let b = running.get(name);
  if (!b) running.set(name, (b = name === "webkit" ? await webkit.launch() : await chromium.launch({ channel: "chrome" })));
  const page = await b.newPage();
  try {
    await page.addScriptTag({ content: await bundle() });
    return await page.evaluate(
      async ({ printed, jobs, language, look }) => {
        const c = new OffscreenCanvas(1000, 700);
        const g = c.getContext("2d", { willReadFrequently: true })!;
        g.fillStyle = "#fbf8f0";
        g.fillRect(0, 0, 1000, 700);
        for (const p of printed) {
          g.font = `${p.bold ? 700 : 400} ${p.size}px ${p.serif ? '"Times New Roman", serif' : '"Helvetica Neue", Arial, sans-serif'}`;
          g.fillStyle = p.color;
          g.fillText(p.text, p.x, p.y);
        }
        // A line of the form, which has to stay.
        g.fillStyle = "#303030";
        g.fillRect(60, 640, 880, 2);
        const before = g.getImageData(0, 0, 1000, 700).data.slice();
        const progress: number[] = [];
        const done = await (globalThis as unknown as { setWords: typeof setWords }).setWords(g, jobs, language, { onProgress: (p) => progress.push(p), pause: async () => undefined });
        const after = g.getImageData(0, 0, 1000, 700).data;
        const light = (d: Uint8ClampedArray, i: number) => 0.3 * d[i]! + 0.59 * d[i + 1]! + 0.11 * d[i + 2]!;
        const dark: Seen["dark"] = {}, colour: Seen["colour"] = {};
        for (const [key, [x0, y0, w, h]] of Object.entries(look)) {
          let was = 0, is = 0;
          const sum: [number, number, number] = [0, 0, 0];
          for (let y = y0; y < y0 + h; y++) {
            for (let x = x0; x < x0 + w; x++) {
              const i = 4 * (y * 1000 + x);
              if (light(before, i) < 140) was++;
              if (light(after, i) < 140) (is++, (sum[0] += after[i]!), (sum[1] += after[i + 1]!), (sum[2] += after[i + 2]!));
            }
          }
          dark[key] = [was, is];
          colour[key] = sum.map((v) => Math.round(v / Math.max(1, is))) as [number, number, number];
        }
        let strayed = 0;
        const fields = jobs.map((j) => ({ x0: Math.min(...j.field.map((p) => p[0])) * 1000 - 40, x1: Math.max(...j.field.map((p) => p[0])) * 1000 + 40, y0: Math.min(...j.field.map((p) => p[1])) * 700 - 40, y1: Math.max(...j.field.map((p) => p[1])) * 700 + 40 }));
        for (let y = 0; y < 700; y++) {
          for (let x = 0; x < 1000; x++) {
            const i = 4 * (y * 1000 + x);
            if (before[i] !== after[i] && !fields.some((f) => x >= f.x0 && x <= f.x1 && y >= f.y0 && y <= f.y1)) strayed++;
          }
        }
        return { ...done, dark, colour, strayed, progress };
      },
      { printed, jobs, language, look },
    );
  } finally {
    await page.close();
  }
}

const quad = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0 / 1000, y0 / 700], [x1 / 1000, y0 / 700], [x1 / 1000, y1 / 700], [x0 / 1000, y1 / 700]];
const plain = { align: "left", indent: 0, middle: false, vertical: false, title: false } as const;

describe.skipIf(names.length === 0).each(names)("other words on a page in %s", (name) => {
  it("take the place of the printed ones, in their colour", { timeout: 60_000 }, async () => {
    const printed: Print[] = [
      { text: "Rental agreement", x: 80, y: 130, size: 52, color: "#0b3c8c", bold: true },
      { text: "The rent is due on the first day of every month", x: 80, y: 250, size: 30, color: "#202020" },
      { text: "and is paid to the account of the landlord.", x: 80, y: 294, size: 30, color: "#202020" },
    ];
    const jobs: WordJob[] = [
      { ...plain, id: "title", title: true, lines: [{ quad: quad(78, 86, 510, 146), text: printed[0]!.text }], text: "租賃契約", field: quad(78, 86, 920, 146) },
      { ...plain, id: "body", lines: [{ quad: quad(78, 222, 730, 260), text: printed[1]!.text }, { quad: quad(78, 266, 660, 304), text: printed[2]!.text }], text: "租金應於每月一日支付，並匯入出租人的帳戶。", field: quad(78, 222, 920, 330) },
    ];
    const seen = await set(name, printed, jobs, "zh-Hant", { title: [70, 80, 460, 76], titleEnd: [330, 80, 200, 76], body: [70, 216, 700, 120], rule: [60, 640, 880, 2] });
    expect(seen.failed).toEqual([]);
    expect(seen.places.map((p) => p.id)).toEqual(["title", "body"]);
    expect(seen.places.map((p) => p.lines.map((l) => l.text).join(""))).toEqual(["租賃契約", "租金應於每月一日支付，並匯入出租人的帳戶。"]);
    // Four signs of the same size take half the room of "Rental agreement": behind them the paper is empty again.
    expect(seen.dark.titleEnd![0]).toBeGreaterThan(1500);
    expect(seen.dark.titleEnd![1]).toBeLessThan(20);
    expect(seen.dark.title![1]).toBeGreaterThan(1500);
    const [r, , b] = seen.colour.title!;
    expect(b - r, `blue as it was: ${seen.colour.title}`).toBeGreaterThan(60);
    expect(seen.dark.body![1]).toBeGreaterThan(1500);
    expect(Math.max(...seen.colour.body!) - Math.min(...seen.colour.body!), `black as it was: ${seen.colour.body}`).toBeLessThan(16);
    // The first letter stands where the first letter stood.
    expect(seen.places[1]!.lines[0]!.quad[0]![0] * 1000).toBeCloseTo(80, -1);
    // What was printed around them did not move.
    expect(seen.strayed).toBe(0);
    expect(seen.dark.rule).toEqual([1760, 1760]);
    expect(seen.progress.at(-1)).toBe(1);
    expect(seen.progress).toEqual([...seen.progress].sort((x, y) => x - y));
  });

  it("become smaller, or run on, where they need more room", { timeout: 60_000 }, async () => {
    const printed: Print[] = [
      { text: "姓名", x: 100, y: 200, size: 32, color: "#202020" },
      { text: "金額", x: 100, y: 400, size: 32, color: "#202020" },
    ];
    const jobs: WordJob[] = [
      // Blank paper up to the next label.
      { ...plain, id: "free", lines: [{ quad: quad(98, 170, 166, 210), text: "姓名" }], text: "Name of the applicant", field: quad(98, 170, 700, 210) },
      // A cell as wide as the word.
      { ...plain, id: "cell", middle: true, table: "t", column: "t/0", lines: [{ quad: quad(98, 370, 166, 410), text: "金額" }], text: "Amount payable", field: quad(90, 350, 190, 430), clip: quad(90, 350, 190, 430) },
    ];
    const seen = await set(name, printed, jobs, "en", {});
    const [free, cell] = seen.places;
    const high = (p: (typeof seen.places)[number]) => (p.lines[0]!.quad[3]![1] - p.lines[0]!.quad[0]![1]) * 700;
    // With their blanks: the lines become the searchable text of the PDF.
    expect(free!.lines.map((l) => l.text)).toEqual(["Name of the applicant"]);
    expect(cell!.lines.map((l) => l.text).join(" ")).toBe("Amount payable");
    expect(free!.quad[1]![0] * 1000).toBeGreaterThan(300);
    expect(cell!.lines.length).toBeGreaterThan(1);
    expect(high(cell!)).toBeLessThan(high(free!));
    for (const l of cell!.lines) expect(l.quad[1]![0] * 1000).toBeLessThan(192);
  });

  it("take a second line below a sentence before they become small, and keep a label in one", { timeout: 60_000 }, async () => {
    const printed: Print[] = [
      { text: "租金應於每月一日支付並匯入出租人的帳戶不得拖延", x: 80, y: 250, size: 30, color: "#202020" },
      { text: "乙方簽名", x: 80, y: 450, size: 24, color: "#202020" },
    ];
    // (`piecesOf` gives a line the paper below it, 1.6 times its height.)
    const jobs: WordJob[] = [
      { ...plain, id: "sentence", lines: [{ quad: quad(78, 222, 772, 260), text: printed[0]!.text }], text: "The rent is due on the first day of every month and is paid to the landlord.", field: quad(78, 222, 772, 320) },
      { ...plain, id: "label", lines: [{ quad: quad(78, 428, 178, 458), text: printed[1]!.text }], text: "Signature of the second party", field: quad(78, 428, 325, 506) },
    ];
    const [sentence, label] = (await set(name, printed, jobs, "en", {})).places;
    const high = (p: typeof sentence): number => (p!.lines[0]!.quad[3]![1] - p!.lines[0]!.quad[0]![1]) * 700;
    expect(sentence!.lines.map((l) => l.text).join(" ")).toBe(jobs[0]!.text);
    expect(sentence!.lines).toHaveLength(2);
    // As large as they were printed, on the paper that is blank below them.
    expect(high(sentence)).toBeGreaterThan(27);
    expect(sentence!.quad[2]![1] * 700).toBeLessThan(322);
    expect(label!.lines.map((l) => l.text)).toEqual([jobs[1]!.text]);
    expect(high(label), "smaller than it was printed").toBeLessThan(21);
  });

  it("keep one typeface for titles of one kind, however short they are", { timeout: 60_000 }, async () => {
    const body = ["Never put the kettle or its base into water, and keep", "the cable away from children and from hot surfaces.", "Fill it with fresh water, let it boil and pour it away."];
    const printed: Print[] = [
      { text: "1. Safety", x: 80, y: 100, size: 40, color: "#0b3c8c", bold: true },
      { text: body[0]!, x: 80, y: 170, size: 30, color: "#202020", serif: true },
      { text: body[1]!, x: 80, y: 250, size: 30, color: "#202020", serif: true },
      { text: "2. Before the first use", x: 80, y: 360, size: 40, color: "#0b3c8c", bold: true },
      { text: body[2]!, x: 80, y: 430, size: 30, color: "#202020", serif: true },
    ];
    const jobs = printed.map((p, i): WordJob => {
      const box = quad(p.x - 2, p.y - 0.8 * p.size, p.x + 0.5 * p.size * p.text.length, p.y + 0.24 * p.size);
      return { ...plain, id: String(i), title: p.bold === true, lines: [{ quad: box, text: p.text }], text: p.bold ? "Sicherheit" : "Der Wasserkocher ist kein Spielzeug", field: quad(p.x - 2, p.y - 0.8 * p.size, 940, p.y + 0.24 * p.size) };
    });
    const { places } = await set(name, printed, jobs, "de", {});
    const wide = (id: number): number => (places[id]!.quad[1]![0] - places[id]!.quad[0]![0]) * 1000;
    // The same word in the same size is as wide in one title as in the other, and narrower in a serif typeface.
    expect(Math.abs(wide(0) / wide(3) - 1), `${wide(0)} and ${wide(3)}`).toBeLessThan(0.02);
  });

  it("wear serifs where whoever read the page saw them, though they were lost in a small photo", { timeout: 60_000 }, async () => {
    const printed: Print[] = ["租賃標的位於示範路五號四樓", "租賃期間自民國一百一十六年一月起"].map((text, i) => ({ text, x: 80, y: 200 + 60 * i, size: 30, color: "#202020" }));
    const wide = async (hint: { serif?: boolean }): Promise<number> => {
      const jobs = printed.map((p, i): WordJob => ({ ...plain, ...hint, id: String(i), lines: [{ quad: quad(78, p.y - 28, 80 + 30 * p.text.length, p.y + 10), text: p.text }], text: "The lease begins in January", field: quad(78, p.y - 28, 930, p.y + 10) }));
      const { places } = await set(name, printed, jobs, "en", {});
      return (places[1]!.quad[1]![0] - places[1]!.quad[0]![0]) * 1000;
    };
    const [plainly, serif] = [await wide({ serif: false }), await wide({ serif: true })];
    // The same words in Times are narrower than in Helvetica.
    expect(serif / plainly, `${serif} and ${plainly}`).toBeLessThan(0.97);
    expect(await wide({})).toBeCloseTo(plainly, 0);
  });

  it("set the clauses of a contract in one size, though only the long ones need smaller letters", { timeout: 60_000 }, async () => {
    const clauses: [string, string][] = [
      ["一、甲方將座落於示範路五號之房屋出租予乙方居住使用。", "1. Party A lets the house at No. 5 Demonstration Road to Party B, who will live in it and use it."],
      ["二、租賃期間共十二個月，自一月一日起算。", "2. The lease runs for twelve months from 1 January."],
      ["三、每月租金三千五百元，按季支付。", "3. The rent is 3,500 a month, paid every quarter."],
      ["四、乙方於簽約時支付押金，期滿後無息返還乙方。", "4. Party B pays a deposit at signing, which is returned without interest at the end."],
      ["五、未經甲方同意，乙方不得轉租或飼養寵物。", "5. Without consent Party B may not sublet or keep pets."],
    ];
    const printed: Print[] = clauses.map(([text], i) => ({ text, x: 80, y: 120 + 62 * i, size: 30, color: "#202020" }));
    const jobs = clauses.map(([text, said], i): WordJob => ({ ...plain, id: String(i), lines: [{ quad: quad(78, 92 + 62 * i, 80 + 30 * text.length, 130 + 62 * i), text }], text: said, field: quad(78, 92 + 62 * i, 930, 150 + 62 * i) }));
    const { places } = await set(name, printed, jobs, "en", {});
    const high = places.map((p) => (p.lines[0]!.quad[3]![1] - p.lines[0]!.quad[0]![1]) * 700);
    expect(places.map((p) => p.lines.map((l) => l.text).join(" "))).toEqual(clauses.map(([, said]) => said));
    expect(Math.min(...high) / Math.max(...high), high.map((h) => h.toFixed(1)).join(" ")).toBeGreaterThan(0.88);
    expect(Math.min(...high)).toBeGreaterThan(0.68 * 30);
  });

  it("leave nothing of letters whose feet touch each other, and a printed line below the words", { timeout: 60_000 }, async () => {
    const printed: Print[] = [
      { text: "THE TERM: MINIMUM HILLTOP 7TH 1777 mmmnnnihhkxx", x: 80, y: 250, size: 31, color: "#101010", serif: true },
      { text: "Signature of the landlord HILLTOP", x: 80, y: 635, size: 31, color: "#101010", serif: true },
    ];
    const jobs: WordJob[] = [
      { ...plain, id: "term", lines: [{ quad: quad(78, 222, 960, 260), text: printed[0]!.text }], text: "租期", field: quad(78, 222, 960, 260) },
      { ...plain, id: "sign", lines: [{ quad: quad(78, 607, 620, 645), text: printed[1]!.text }], text: "出租人", field: quad(78, 607, 620, 645) },
    ];
    const { dark } = await set(name, printed, jobs, "zh-Hant", { behind: [160, 215, 800, 55], sign: [190, 600, 500, 39], rule: [60, 640, 880, 2] });
    expect(dark.behind![0]).toBeGreaterThan(1000);
    expect([dark.behind![1], dark.sign![1]]).toEqual([0, 0]);
    expect(dark.rule).toEqual([1760, 1760]);
  });
  it("are not cut off by the line below, whose place reaches into theirs on a bent page", { timeout: 60_000 }, async () => {
    const printed: Print[] = [
      { text: "The lease begins on the first of January and ends on the last of December.", x: 80, y: 250, size: 26, color: "#202020" },
      { text: "The tenant pays the rent every month.", x: 80, y: 300, size: 26, color: "#202020" },
    ];
    const jobs: WordJob[] = [
      { ...plain, id: "above", lines: [{ quad: quad(78, 226, 930, 258), text: printed[0]!.text }], text: "租約自一月一日開始，至十二月三十一日結束，期滿得續約。", field: quad(78, 226, 930, 258) },
      { ...plain, id: "below", lines: [{ quad: quad(78, 238, 540, 308), text: printed[1]!.text }], text: "承租人每月支付租金。", field: quad(78, 238, 930, 308) },
    ];
    const band: Box = [70, 222, 860, 38];
    const alone = await set(name, [printed[0]!], [jobs[0]!], "zh-Hant", { band });
    const both = await set(name, printed, jobs, "zh-Hant", { band });
    expect(both.dark.band![1]).toBeGreaterThan(0.95 * alone.dark.band![1]);
  });
  it("begin a little further to the left at the edge of the page rather than become tiny, but not on the words beside them", { timeout: 60_000 }, async () => {
    const printed: Print[] = [
      { text: "電號：07-31-4402", x: 720, y: 200, size: 26, color: "#202020" },
      { text: "用戶類別：表燈", x: 720, y: 250, size: 26, color: "#202020" },
      { text: "台北市中正區示範路一段", x: 80, y: 250, size: 26, color: "#202020" },
    ];
    const at = (p: Print, wide: number, from: number, to: number) => ({ lines: [{ quad: quad(p.x - 2, p.y - 24, p.x + wide, p.y + 7), text: p.text }], field: quad(from, p.y - 24, to, p.y + 7) });
    const jobs: WordJob[] = [
      { ...plain, id: "number", ...at(printed[0]!, 210, 480, 940), text: "Electricity number: 07-31-4402" },
      { ...plain, id: "kind", ...at(printed[1]!, 186, 480, 940), text: "Kind of customer: lights, no business" },
      { ...plain, id: "address", ...at(printed[2]!, 290, 78, 700), text: "Section 1, Demonstration Road, Zhongzheng District, Taipei" },
    ];
    const { places } = await set(name, printed, jobs, "en", {});
    const box = (id: string): [number, number, number] => ((q) => [Math.min(...q.map((p) => p[0])) * 1000, Math.max(...q.map((p) => p[0])) * 1000, (Math.max(...q.map((p) => p[1])) - Math.min(...q.map((p) => p[1]))) * 700])(places.find((p) => p.id === id)!.quad);
    const [number, kind, address] = [box("number"), box("kind"), box("address")];
    expect(number[0]).toBeLessThan(700);
    expect(number[1]).toBeLessThanOrEqual(942);
    // As high as the address, which has room enough.
    expect(number[2]).toBeGreaterThan(0.8 * address[2]);
    expect(kind[0]).toBeGreaterThan(address[1]);
  });
  it("two characters with many strokes are not bold alone in their column", { timeout: 60_000 }, async () => {
    const goods = ["冷氣", "洗衣機", "書桌", "雙人床", "衣櫃", "椅子"];
    const printed: Print[] = [
      ...goods.map((text, i) => ({ text, x: 80, y: 260 + 60 * i, size: 30, color: "#202020" })),
      { text: "以下為附屬設備清單，乙方於點交時應當場清點確認數量及狀況無誤，並於清單上簽名。", x: 60, y: 120, size: 21, color: "#202020" },
    ];
    const jobs = printed.map((p, i): WordJob => {
      const cell = i < goods.length;
      const box = quad(p.x - 2, p.y - 0.9 * p.size, p.x + p.size * p.text.length + 2, p.y + 0.24 * p.size);
      return { ...plain, id: String(i), ...(cell ? { table: "t", column: "t/0" } : {}), lines: [{ quad: box, text: p.text }], text: cell ? "Furniture" : "The list of the furniture follows. Party B counts it when the house is handed over.", field: quad(p.x - 2, p.y - 0.9 * p.size, cell ? 400 : 940, p.y + 0.24 * p.size) };
    });
    const { places } = await set(name, printed, jobs, "en", {});
    const wide = places.slice(0, goods.length).map((p) => (p.quad[1]![0] - p.quad[0]![0]) * 1000);
    expect(Math.max(...wide) / Math.min(...wide), wide.map((w) => w.toFixed(0)).join(" ")).toBeLessThan(1.02);
  });
});
