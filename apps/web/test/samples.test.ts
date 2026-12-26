import { describe, expect, it } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Locale } from "@freedomscan/schema";
import { buildSampleDocuments, formerSampleTitles, type SeedDocument } from "../src/data/seed.ts";
import { chineseSpecs, type Script } from "../src/data/seed-zh.ts";
import * as hant from "../src/data/sample-fonts/hant.ts";
import * as hans from "../src/data/sample-fonts/hans.ts";
import { LocalDataSource, type LocalDocRecord } from "../src/data/local-source.ts";
import { MemoryStore } from "../src/data/store.ts";
import { buildMiniPdf } from "../src/lib/miniPdf.ts";

const now = new Date(2026, 11, 25, 9);
const labels = { docType: (type: string) => ({ receipt: "收據", lease: "租約" })[type] ?? type, folderKey: (key: string) => key } as never;
const build = (locale: Locale) => buildSampleDocuments({ now, locale, labels });

async function textOf(pdf: Uint8Array, page: number): Promise<string> {
  const doc = await getDocument({ data: pdf.slice(), useSystemFonts: false, verbosity: 0 }).promise;
  const content = await (await doc.getPage(page)).getTextContent();
  await doc.loadingTask.destroy();
  return content.items.map((i) => ("str" in i ? i.str : "")).join("\n");
}

describe("the sample documents in Chinese", () => {
  it("are the same kinds of papers as the English ones, in the same folders", async () => {
    const of = (list: SeedDocument[]) => list.map((s) => [s.sampleKey, s.type, s.folderKey, s.subfolder, s.sensitive, s.documentDate, s.text.length, s.reminders.map((r) => [r.kind, r.dueDate])]);
    const en = await build("en");
    expect(of(await build("zh-Hant"))).toEqual(of(en));
    expect(of(await build("zh-Hans"))).toEqual(of(en));
  });

  it("have a passport that is good for ten years to the day", async () => {
    const field = (s: SeedDocument, key: string) => String(s.fields.find((f) => f.key === key)!.value);
    for (const locale of ["en", "zh-Hant"] as const) {
      const passport = (await build(locale)).find((s) => s.sampleKey === "passport-wang")!;
      expect(field(passport, "issueDate").replace(/^\d+/, (y) => String(Number(y) + 10))).toBe(field(passport, "expiryDate"));
    }
  });

  it.each(["zh-Hant", "zh-Hans"] as const)("say what their data says, and it can be searched and copied (%s)", async (locale) => {
    for (const s of await build(locale)) {
      expect(s.language).toBe(locale);
      expect(s.title).toMatch(/[\u4e00-\u9fff]/);
      for (const f of s.fields) {
        if (f.page === undefined) continue;
        const [x0, y0, x1, y1] = f.box!;
        expect(x0 >= 0 && y0 >= 0 && x1 <= 1 && y1 <= 1 && x1 > x0 && y1 > y0, `${s.sampleKey} ${f.key}`).toBe(true);
        // Names, numbers and places are on the page as they are in the data.
        if (typeof f.value === "string" && /[\u4e00-\u9fff]|^[A-Z0-9*-]+$/.test(f.value) && !/^\d{4}-\d\d/.test(f.value) && !["category", "petClause", "kind", "subject", "title"].includes(f.key)) {
          expect(s.text[f.page - 1]!.text, `${s.sampleKey} ${f.key}`).toContain(f.value);
        }
      }
    }
    const receipt = (await build(locale)).find((s) => s.type === "receipt")!;
    const read = await textOf(receipt.pdf, 1);
    expect(read).toContain("晴光超市");
    expect(read).toContain(locale === "zh-Hant" ? "NT$1,268" : "¥243.68");
  });

  it("add up", async () => {
    const amounts = (text: string, from: RegExp, to: RegExp) => {
      const lines = text.split("\n");
      const a = lines.findIndex((l) => from.test(l));
      const b = lines.findIndex((l, i) => i > a && to.test(l));
      return lines.slice(a, b).map((l) => Number(/(-?[\d,]+(?:\.\d+)?)$/.exec(l)![1]!.replaceAll(",", ""))).reduce((n, v) => n + v, 0);
    };
    for (const [locale, sums] of [["zh-Hant", [1268, 1437]], ["zh-Hans", [243.68, 142.37]]] as const) {
      const all = await build(locale);
      const page = (type: string) => all.find((s) => s.type === type)!.text[0]!.text;
      expect(amounts(page("receipt"), /^抽/, /^(銷售額|商品合计)/)).toBeCloseTo(sums[0], 2);
      expect(amounts(page("bill"), /^(流動電費|第一档)/, /^合/)).toBeCloseTo(sums[1], 2);
    }
  });

  it("have every character in their fonts, on any day", () => {
    for (const [script, fonts] of [["hant", hant], ["hans", hans]] as [Script, typeof hant][]) {
      for (let month = 0; month < 12; month++) {
        for (const spec of chineseSpecs(new Date(2027, month, 1 + month * 2), script, fonts)) expect(buildMiniPdf(spec.pages, { fonts }).bytes.length).toBeGreaterThan(1000);
      }
    }
  });

  it("take the place of the English ones in a library that was made before", async () => {
    const store = new MemoryStore();
    const open = (at: Date) => new LocalDataSource({ store, locale: "zh-Hant", labels, now: () => at });
    const day = new Date(2026, 11, 20, 9);
    await open(day).init();
    // As revision 3 left it: English pages under titles in Chinese.
    const former = formerSampleTitles({ now: day, locale: "zh-Hant", labels });
    const en = new Map((await buildSampleDocuments({ now: day, locale: "en", labels })).map((s) => [s.sampleKey, s]));
    for (const r of await store.getAll<LocalDocRecord>("documents")) {
      const title = former.get(r.sample!)!;
      const mine = r.sample === "lease-oak" ? "我的租約" : title;
      await store.put("documents", r.id, { ...r, title: mine, language: "en", text: en.get(r.sample!)!.text, reminders: r.reminders.map((x) => ({ ...x, title: mine })) });
    }
    await store.put("meta", "samples:revision", 3);

    const ds = open(now);
    const doc = async (key: string) => ds.getDocument(`sample_${key}`);
    expect((await doc("receipt-costco")).title).toBe("2026-12-08 收據 晴光超市 1,268");
    expect((await store.get<LocalDocRecord>("documents", "sample_receipt-costco"))!.text[0]!.text).toContain("晴光超市");
    expect((await doc("insurance-auto")).reminders[0]!.title).toBe("車險 安順產險");
    // One that has a name of its own stays as it is.
    expect((await doc("lease-oak")).title).toBe("我的租約");
    expect((await store.get<LocalDocRecord>("documents", "sample_lease-oak"))!.text[0]!.text).toContain("RESIDENTIAL LEASE");
  });
});

it("a library opens even when its samples can't be made", async () => {
  const store = new MemoryStore();
  const broken = { docType: () => { throw new Error("a file is missing"); }, folderKey: (key: string) => key } as never;
  const ds = new LocalDataSource({ store, locale: "zh-Hant", labels: broken, now: () => now });
  expect((await ds.listFolders()).length).toBeGreaterThan(3);
  expect((await ds.listDocuments()).items).toEqual([]);
});
