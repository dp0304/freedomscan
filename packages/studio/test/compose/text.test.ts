/** Line breaks and page flow. Node has no fonts: a Han character is one em, a letter 0.55 em. */
import { describe, expect, it } from "vitest";
import { type Column, fillColumns, type Item, paragraph, settle } from "../../src/compose/kit/flow.ts";
import { rich } from "../../src/compose/kit/rich.ts";
import { type TypeBlock, typeFit } from "../../src/compose/kit/type.ts";
import type { Ctx, Lang } from "../../src/compose/types.ts";

/** The runs of a line leave out the spaces between words. */
const linesOf = (b: TypeBlock): string[] => b.layout.lines.map((l) => l.runs.map((r) => r.text).join(" ").replace(/ ?([^\x00-\xff]) ?/g, "$1"));
const fit = (text: string, lang: Lang, maxWidth: number, o: Partial<Parameters<typeof typeFit>[1]> = {}): TypeBlock => typeFit(text, { face: "serif", size: 10, lang, maxWidth, ...o });

/** Lines a rich block draws, without fonts or pixels. */
function painted(b: ReturnType<typeof rich>): string[] {
  const rows = new Map<number, string>();
  let y = 0;
  const calls: Record<string, (...a: never[]) => void> = {
    translate: (_x: number, to: number) => void (y = to),
    fillText: (s: string) => void rows.set(y, (rows.get(y) ?? "") + s),
  };
  const ctx = new Proxy({}, { get: (_t, k) => calls[k as string] ?? (() => undefined), set: () => true }) as unknown as Ctx;
  b.paint(ctx, 0, 0);
  return [...rows.entries()].sort((a, z) => a[0] - z[0]).map(([, s]) => s);
}

describe("titles and short texts", () => {
  it("breaks where one would pause, never before a mark", () => {
    const lines = linesOf(fit("但願人長久，千里共嬋娟。", "zh-Hant", 80));
    expect(lines).toEqual(["但願人長久，", "千里共嬋娟。"]);
    for (const text of ["祝你生日快樂，天天開心！願每一天都有好事發生。", "谢谢您一直以来的照顾（特别是上个月），请收下这份心意。"]) {
      for (let w = 60; w <= 200; w += 7) {
        for (const line of linesOf(fit(text, "zh-Hans", w))) {
          expect(line, `${w}`).not.toMatch(/^[，。！？、；：）」』]/);
          expect(line, `${w}`).not.toMatch(/[（「『]$/);
        }
      }
    }
  });

  it("sets a long word smaller instead of breaking it", () => {
    for (const title of ["Congratulations", "Happy Valentine's Day", "Father's Day"]) {
      const words = title.split(" ");
      for (let w = 48; w <= 120; w += 6) {
        const b = fit(title, "en", w, { maxLines: 3 });
        const longest = Math.max(...words.map((x) => x.length)) * 5.5;
        if (longest * 0.55 > w) continue;
        expect(linesOf(b).join(" ").split(/\s+/), `${title} ${w}`).toEqual(words);
        expect(b.w).toBeLessThanOrEqual(w + 0.01);
      }
    }
  });

  it("cuts only what does not fit at the smallest size, and says so", () => {
    const long = "這是一段很長很長的文字，".repeat(30);
    const b = fit(long, "zh-Hant", 100, { maxHeight: 40, min: 6 });
    expect(b.cut).toBe(true);
    expect(b.size).toBeCloseTo(6);
    expect(b.h).toBeLessThanOrEqual(40.01);
    expect(linesOf(b).join("")).toMatch(/…$/);
    const short = fit("短文字", "zh-Hant", 100, { maxHeight: 40 });
    expect(short.cut).toBe(false);
    expect(short.size).toBe(10);
  });

  it("keeps a vertical title inside its column", () => {
    const b = fit("恭賀新禧萬事如意", "zh-Hant", 60, { vertical: true, maxLines: 2 });
    expect(b.h).toBeLessThanOrEqual(60 + b.size * 0.3);
    expect(b.cut).toBe(false);
  });
});

describe("running text", () => {
  const spec = { face: "serif", size: 10, color: "#000", maxWidth: 200, align: "justify" } as const;

  it("keeps marks, numbers and their units together", () => {
    const text = "本人王小明因出國期間不便親自辦理，特委託陳小美代為辦理臺北市信義區松仁路 100 號 12 樓之租賃事宜，期間自 2027 年 3 月 1 日起至 2027 年 12 月 31 日止，所生之一切權利義務均由本人承擔。";
    for (let w = 90; w <= 260; w += 10) {
      const lines = painted(rich(text, { ...spec, lang: "zh-Hant", maxWidth: w, indent: 2 }));
      expect(lines.join("").replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
      for (const l of lines) expect(l, `${w}`).not.toMatch(/^[，。、）年月日號樓]/);
    }
  });

  it("never leaves one character or one short word alone on the last line", () => {
    for (let n = 20; n <= 44; n++) {
      const lines = painted(rich("這份文件的內容經過仔細核對以後才印出來給各位參考使用請大家多多指教並且保存好原始檔案謝謝".slice(0, n), { ...spec, lang: "zh-Hant" }));
      if (lines.length > 1) expect([...(lines[lines.length - 1] as string)].length, `${n}`).toBeGreaterThan(1);
    }
  });

  it("breaks an address that is longer than the line instead of running over the edge", () => {
    const b = rich("https://example.com/a/very/long/address/without/any/space/at/all?and=parameters", { ...spec, lang: "en", maxWidth: 120 });
    expect(b.w).toBeLessThanOrEqual(120.01);
    expect(b.lines).toBeGreaterThan(2);
  });

  it("cuts at the wanted number of lines", () => {
    const b = rich("很長的說明文字，".repeat(40), { ...spec, lang: "zh-Hant", maxLines: 3 });
    expect([b.lines, b.cut]).toEqual([3, true]);
    expect(painted(b)[2]).toMatch(/…$/);
  });
});

describe("page flow", () => {
  const item = (h: number, before = 4, o: Partial<Item> = {}): Item => ({ h, before, paint: () => undefined, ...o });
  const room = (c: Column): number => Math.max(0, ...c.items.map((p) => p.y + p.item.h));

  it("fills pages without going over and keeps headings with their text", () => {
    const heading = item(8, 10, { keep: true });
    const items = Array.from({ length: 12 }, () => [heading, item(33), item(21)]).flat();
    const pages = fillColumns(items, () => 100);
    expect(pages.flatMap((p) => p.items)).toHaveLength(items.length);
    for (const p of pages) {
      expect(room(p)).toBeLessThanOrEqual(100.001);
      expect(p.items[p.items.length - 1]?.item.keep).not.toBe(true);
      expect(p.items[0]?.y).toBe(0);
    }
  });

  it("splits a paragraph with two lines at least on each side", () => {
    const text = rich("流動的段落會接到下一頁繼續。".repeat(20), { face: "serif", size: 10, color: "#000", maxWidth: 200, lang: "zh-Hant", lineHeight: 1.6 });
    const pages = fillColumns([item(60), paragraph(text)], () => 100);
    expect(pages.length).toBeGreaterThan(1);
    const two = 16 + 10;
    for (const p of pages) for (const q of p.items) expect(q.item.h).toBeGreaterThanOrEqual(two - 0.01);
    // Every line is there once.
    const drawn = pages.flatMap((p) => p.items.slice(p === pages[0] ? 1 : 0)).reduce((n, q) => n + (q.item.h + 6) / 16, 0);
    expect(drawn).toBeCloseTo(text.lines, 5);
  });

  it("does not hang on something taller than a page", () => {
    const pages = fillColumns([item(20), item(500), item(20)], () => 100);
    expect(pages.flatMap((p) => p.items)).toHaveLength(3);
  });

  it("pulls a few leftover lines back onto the page before", () => {
    const make = (k: number): Item[] => Array.from({ length: 11 }, () => item(9 * k, 1));
    expect(fillColumns(make(1), () => 100).length).toBe(2);
    const { columns, k } = settle(make, () => 100);
    expect(columns).toHaveLength(1);
    expect(k).toBeGreaterThanOrEqual(0.9);
    // Half a page of text stays a page.
    expect(settle((s) => Array.from({ length: 16 }, () => item(9 * s, 1)), () => 100).columns).toHaveLength(2);
  });
});
