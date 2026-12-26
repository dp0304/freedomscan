/** What the pages say: dates, amounts, wording, and the same content as blocks for Word. */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { documentModel } from "../../src/compose/document/index.ts";
import { amountInFigures, amountInWords } from "../../src/compose/document/words.ts";
import { evidenceCode, exactTime, photosPerPage, sha256Hex } from "../../src/compose/evidence.ts";
import { purposeText } from "../../src/compose/id/copy.ts";
import { formatDate, lunarDate, moment, weekday, type Moment } from "../../src/compose/kit/date.ts";
import { sampleContent, templatesIn } from "../../src/compose/registry/index.ts";
import { resumeModel } from "../../src/compose/resume/index.ts";
import type { DocBlock, DocInline, DocumentId, Lang, ResumeData } from "../../src/compose/types.ts";

const LANGS: readonly Lang[] = ["zh-Hant", "zh-Hans", "en"];
const day = (s: string): Moment => moment(s) as Moment;

describe("dates", () => {
  it("writes them the way each language does", () => {
    expect(formatDate("2027-09-05", "plain", "zh-Hant")).toBe("2027 年 9 月 5 日");
    expect(formatDate("2027-09-05", "formal", "zh-Hans")).toBe("二〇二七年九月五日");
    expect(formatDate("2027-09-05", "plain", "en")).toBe("5 September 2027");
    expect(formatDate("2027-09-05", "dots", "en")).toBe("2027.09.05");
    expect(formatDate("下週六下午", "plain", "zh-Hant")).toBe("下週六下午");
    expect(formatDate(undefined, "plain", "en")).toBe("");
    expect(weekday(day("2027-09-05"), "zh-Hant", "short")).toBe("週日");
    expect(weekday(day("2027-09-05"), "zh-Hans", "short")).toBe("周日");
  });

  it("knows the lunar calendar", () => {
    expect(lunarDate(day("2027-02-06"), "zh-Hant")).toMatchObject({ year: "丁未年", day: "正月初一", animal: "羊" });
    expect(lunarDate(day("2027-09-15"), "zh-Hans")?.day).toBe("八月十五");
    // Leap month.
    expect(lunarDate(day("2028-06-23"), "zh-Hant")?.day).toBe("閏五月初一");
    expect(lunarDate(day("2080-01-01"), "zh-Hant")).toBeNull();
  });
});

describe("amounts", () => {
  it("writes banker's numerals and English words", () => {
    expect(amountInWords(50_000, "TWD", "zh-Hant")).toBe("新臺幣伍萬元整");
    expect(amountInWords(10_050, "CNY", "zh-Hans")).toBe("人民币壹万零伍拾元整");
    expect(amountInWords(1234.5, "CNY", "zh-Hans")).toBe("人民币壹仟贰佰叁拾肆元伍角整");
    expect(amountInWords(200_000_301, "TWD", "zh-Hant")).toBe("新臺幣貳億零參佰零壹元整");
    expect(amountInWords(100.05, "CNY", "zh-Hans")).toBe("人民币壹佰元零伍分");
    expect(amountInWords(2500, "USD", "en")).toBe("Two thousand five hundred US dollars");
    expect(amountInWords(1.01, "USD", "en")).toBe("One US dollar and one cent");
    expect(amountInWords(0.1 + 0.2, "EUR", "en")).toBe("Thirty cents");
  });
  it("writes figures", () => {
    expect(amountInFigures(50_000, "TWD", "zh-Hant")).toBe("NT$50,000");
    expect(amountInFigures(1234567.5, "USD", "en")).toBe("$1,234,567.50");
    expect(amountInFigures(-3, "USD", "en")).toBe("−$3");
  });
});

describe("photo record", () => {
  it("computes SHA-256 like everyone else", () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 1000, 100_001]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 255);
      expect(sha256Hex(bytes), `${n} bytes`).toBe(createHash("sha256").update(bytes).digest("hex"));
    }
  });

  it("always says which zone a time is in", () => {
    expect(exactTime("2026-12-22T14:03:11+08:00")).toBe("2026-12-22 14:03:11 UTC+08:00");
    expect(exactTime("2026-12-22T06:03:11Z", "Asia/Taipei")).toBe("2026-12-22 14:03:11 UTC+08:00");
    expect(exactTime(Date.UTC(2026, 5, 1, 12), "America/New_York")).toBe("2026-06-01 08:00:00 UTC-04:00");
    expect(exactTime(undefined)).toBe("");
  });

  it("puts into the code what `shasum -c` reads", () => {
    const sha256 = "A".repeat(64);
    expect(evidenceCode({ sha256, fileName: "IMG_0001.jpg" })).toBe(`${"a".repeat(64)}  IMG_0001.jpg`);
  });

  it("puts one photo on a page of its own and several two by two", () => {
    expect([photosPerPage(1), photosPerPage(5), photosPerPage(5, 4), photosPerPage(5, 1)]).toEqual([1, 2, 4, 1]);
  });
});

describe("purpose of a copy", () => {
  it("makes a sentence of a word and leaves sentences alone", () => {
    expect(purposeText("租屋申請", "zh-Hant")).toBe("僅供辦理租屋申請使用");
    expect(purposeText("银行开户", "zh-Hans")).toBe("仅供办理银行开户使用");
    expect(purposeText("僅供 A 公司核對身分使用。", "zh-Hant")).toBe("僅供 A 公司核對身分使用");
    expect(purposeText("flat rental", "en")).toBe("For flat rental only");
    expect(purposeText(" ", "en")).toBe("");
  });
});

// ---------------------------------------------------------------------------------------------

const text = (i: readonly DocInline[]): string => i.map((x) => x.text).join("");
const words = (b: DocBlock): string[] =>
  b.kind === "heading" || b.kind === "paragraph" ? [text(b.inlines)] : b.kind === "list" ? b.items.map((i) => text(i.inlines)) : b.kind === "table" ? [...b.header, ...b.rows.flat()].map(text) : [];
const junk = /undefined|null|NaN|\[object/;
const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);
const bare = (s: string): string => s.replace(/[\s\u00a0]/g, "");

describe("blocks for Word", () => {
  it("hold everything a résumé says", () => {
    for (const t of templatesIn("resume")) {
      for (const lang of LANGS) {
        const data = sampleContent<ResumeData>(t.id, lang);
        const blocks = resumeModel(data, { lang });
        const all = bare(blocks.flatMap(words).join("\n"));
        expect(all, t.id).not.toMatch(junk);
        expect(blocks.find((b) => b.kind === "heading" && b.level === 1)).toMatchObject({ inlines: [{ text: data.name }] });
        for (const list of [data.experience, data.education, data.projects]) for (const e of list ?? []) for (const s of [e.title, e.org ?? "", ...(e.points ?? [])]) expect(all, `${t.id} ${lang}`).toContain(bare(s));
      }
    }
  });

  it("hold everything a document says, filled in or not", () => {
    for (const t of templatesIn("document")) {
      for (const lang of LANGS) {
        const content = sampleContent(t.id, lang);
        const blocks = documentModel(t.id as DocumentId, content, { lang });
        const all = bare(blocks.flatMap(words).join("\n"));
        expect(all, t.id).not.toMatch(junk);
        expect(blocks.some((b) => b.kind === "heading" && b.level === 1), `${t.id} ${lang}`).toBe(true);
        // Names, places, sentences: whatever isn't a date, a choice or a number is there word for word.
        const free = new Set(t.slots.filter((s) => ["text", "lines"].includes(s.kind)).map((s) => s.key));
        for (const [k, v] of Object.entries(content)) if (free.has(k)) for (const s of strings(v)) for (const p of s.split("\n")) expect(all, `${t.id}.${k} ${lang}`).toContain(bare(p));
        const empty = documentModel(t.id as DocumentId, {}, { lang });
        expect(empty.flatMap(words).join("\n"), `${t.id} empty`).not.toMatch(junk);
      }
    }
  });

  it("can count years the Taiwanese way", () => {
    const c = sampleContent("doc-power-of-attorney", "zh-Hant");
    const ad = documentModel("doc-power-of-attorney", c, { lang: "zh-Hant" }).flatMap(words).join("\n");
    const roc = documentModel("doc-power-of-attorney", c, { lang: "zh-Hant", era: "roc" }).flatMap(words).join("\n");
    expect(ad).not.toMatch(/民國/);
    expect(roc).toMatch(/中華民國 ?11[5-9] ?年|民國 ?11[5-9] ?年/);
  });
});
