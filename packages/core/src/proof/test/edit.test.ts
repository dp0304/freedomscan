import { describe, expect, it } from "vitest";
import {
  amountToWords, applyEdits, applyEditsToPages, coeditByRules, diffText, findAll, isValidCnCreditCode, isValidIsbn, isValidTwBusinessId, mergeProof, parseAmountWords, parseCoeditCommand, planReplace,
} from "../index.ts";
import type { ProofEdit } from "../types.ts";
import { brief, page } from "./helpers.ts";

const DOC = "立約日 2026/3/14（六）\n出租人：王小明\n租期自民國115年3月14日起。\nSigned on March 14, 2026.\n租金每月 NT$12,000（新臺幣壹萬貳仟元整），押金 24,000 元。\n王 小 明 先生\n二〇二六年三月十四日 14.03.2026\n每月應付 12,000 元，約 1.2萬元";

describe("find all and replace", () => {
  it("finds one day in every notation and writes the new one the same way, weekday included", () => {
    const found = findAll(DOC, { kind: "date", value: "2026-03-14" }, { locale: "zh-Hant" });
    expect(found.map((f) => [f.text, f.format])).toEqual([["2026/3/14", "ymd_slash"], ["民國115年3月14日", "roc_cjk"], ["March 14, 2026", "mdy_name"], ["二〇二六年三月十四日", "ymd_han"], ["14.03.2026", "dmy_dot"]]);
    expect(brief(planReplace(found, "2027-01-15", DOC))).toEqual(["2026/3/14→2027/1/15", "六→五", "民國115年3月14日→民國116年1月15日", "March 14, 2026→January 15, 2027", "二〇二六年三月十四日→二〇二七年一月十五日", "14.03.2026→15.01.2027"]);
    // Without the pages only the dates themselves.
    expect(planReplace(found, "2027/1/15")).toHaveLength(5);
  });

  it("reads 03/04/2026 both ways when a day is asked for", () => {
    expect(findAll("Due 03/04/2026", { kind: "date", value: "2026-04-03" }, { locale: "en", region: "intl-us" })).toHaveLength(1);
    const f = findAll("Due 03/04/2026", { kind: "date", value: "2026-04-03" }, { locale: "en", region: "intl-us" });
    expect(brief(planReplace(f, "2026-05-28"))).toEqual(["03/04/2026→28/05/2026"]);
  });

  it("finds an amount in digits, with 萬, and in words", () => {
    const found = findAll(DOC, { kind: "amount", value: 12000 }, { locale: "zh-Hant" });
    expect(brief(planReplace(found, "NT$15,500"))).toEqual(["NT$12,000→NT$15,500", "新臺幣壹萬貳仟元整→新臺幣壹萬伍仟伍佰元整", "12,000 元→15,500 元", "1.2萬元→1.55萬元"]);
    expect(brief(planReplace(findAll("1.234,50 € netto", { kind: "amount", value: 1234.5 }, { locale: "de" }), "20000"))).toEqual(["1.234,50 €→20.000,00 €"]);
    expect(findAll("3 people, 12 months, page 7, $5", { kind: "amount" }).map((f) => f.text)).toEqual(["$5"]);
  });

  it("finds a name with blanks, in capitals and in the other script, but not inside words", () => {
    const text = "陳國華　陳 國 華 陈国华\nANN LEE, Ann  Lee, annual Leeds";
    expect(brief(planReplace(findAll(text, { kind: "name", value: "陳國華" }), "張學東"))).toEqual(["陳國華→張學東", "陳 國 華→張 學 東", "陈国华→张学东"]);
    expect(brief(planReplace(findAll(text, { kind: "name", value: "Ann Lee" }), "Eva Wong"))).toEqual(["ANN LEE→EVA WONG", "Ann  Lee→Eva Wong"]);
    expect(findAll("Ann Leeds", { kind: "name", value: "Ann Lee" })).toEqual([]);
  });

  it("finds a name that OCR split over two lines, with a box", () => {
    const [f] = findAll([page(["Agreement with John", "Miller of London"])], { kind: "name", value: "John Miller" });
    expect(f).toMatchObject({ page: 1, text: "John\nMiller" });
    expect(f!.box).toHaveLength(4);
  });
});

describe("change requests in words", () => {
  const say = (s: string): string | null => {
    const r = coeditByRules(DOC, s, { locale: "zh-Hant" });
    return r && (brief(r.edits).join(" ") || `(${r.note})`);
  };
  it("understands one change in many languages", () => {
    expect(parseCoeditCommand("把王小明都改成王大明")).toEqual({ find: { kind: "name", value: "王小明" }, replace: "王大明" });
    for (const s of ["把所有日期改成 2027-01-15", "all dates to 2027-01-15", "Please change all dates to January 15, 2027.", "すべての日付を2027年1月15日に変更してください", "모든 날짜를 2027년 1월 15일로 바꿔 주세요", "cambia todas las fechas a 15/01/2027", "remplacer toutes les dates par le 15 janvier 2027", "ändere alle Daten in 15.01.2027", "altere todas as datas para 15/01/2027", "cambia tutte le date in 15/01/2027"]) {
      expect(parseCoeditCommand(s, { locale: "zh-Hant" }), s).toEqual({ find: { kind: "date" }, replace: "2027-01-15" });
    }
    expect(parseCoeditCommand("把文档里所有日期改成 2027-01-15", { locale: "zh-Hans" })).toEqual({ find: { kind: "date" }, replace: "2027-01-15" });
    expect(parseCoeditCommand("2026/3/14 → 2027/1/15")).toEqual({ find: { kind: "date", value: "2026-03-14" }, replace: "2027-01-15" });
    expect(parseCoeditCommand('replace "rent" with "fee"')).toEqual({ find: { kind: "text", value: "rent" }, replace: "fee" });
  });

  it("does it, or says why there is nothing to do", () => {
    expect(say("把王小明都改成王大明")).toBe("王小明→王大明 王 小 明→王 大 明");
    expect(say("把林志明改成林志文")).toBe("(文件裡沒有「林志明」。)");
  });

  it("changes the value behind a label, and tells about the same value elsewhere", () => {
    const r = coeditByRules(DOC, "把租金改成 15,000", { locale: "zh-Hant" })!;
    expect(brief(r.edits)).toEqual(["NT$12,000→NT$15,000", "新臺幣壹萬貳仟元整→新臺幣壹萬伍仟元整"]);
    expect(r.note).toMatch(/^另外 2 處也寫著/);
  });

  it("leaves everything else to the model", () => {
    for (const s of ["把語氣改成正式一點", "make it shorter", "把所有的金額都加上千分位", "幫我把第三條刪掉", "change all dates to ISO format", "把到期日改成 2027-12-31"]) expect(coeditByRules(DOC, s, { locale: "zh-Hant" }), s).toBeNull();
  });
});

describe("applying and merging", () => {
  const edit = (o: Partial<ProofEdit>): ProofEdit => ({ id: "x", page: 1, start: 0, end: 1, before: "a", after: "b", kind: "typo", severity: "warning", reason: "", source: "ai", confidence: 0.8, ...o });
  it("uses the original offsets, skips open questions, overlaps and text that has changed", () => {
    const text = "one two three";
    expect(applyEdits(text, [edit({ start: 8, end: 13, before: "three", after: "3" }), edit({ start: 0, end: 3, before: "one", after: "1" })])).toBe("1 two 3");
    expect(applyEdits(text, [edit({ start: 4, end: 7, before: "two", after: null })])).toBe(text);
    expect(applyEdits(text, [edit({ start: 4, end: 7, before: "TWO", after: "2" })])).toBe(text);
    expect(applyEdits(text, [edit({ start: 0, end: 7, before: "one two", after: "12" }), edit({ start: 4, end: 7, before: "two", after: "2" })])).toBe("12 three");
    expect(applyEditsToPages([{ page: 1, text }, { page: 2, text }], [edit({ page: 2, start: 0, end: 3, before: "one", after: "1" })])).toEqual([{ page: 1, text }, { page: 2, text: "1 two three" }]);
  });

  it("keeps one entry per place: sure rules win, open ones take the model's proposal", () => {
    const rules = { edits: [edit({ id: "r1", start: 0, end: 4, before: "amtA", after: null, source: "rules", options: ["amtB"], confidence: 0.9 }), edit({ id: "r2", start: 10, end: 12, before: "teh", after: "the", source: "rules", confidence: 0.93 })] };
    const ai = { edits: [edit({ id: "r1", start: 0, end: 4, before: "amtA", after: "amtC" }), edit({ id: "a2", start: 10, end: 12, before: "teh", after: "tea" }), edit({ id: "a3", start: 6, end: 8, before: "xx", after: "yy" })] };
    const m = mergeProof(rules, ai).edits;
    expect(m.map((e) => [e.id, e.after, e.source])).toEqual([["r1", null, "rules"], ["a3", "yy", "ai"], ["r2", "the", "rules"]]);
    expect(m[0]!.options).toEqual(["amtC", "amtB"]);
    // Ids that both sides use stay unique.
    const twice = mergeProof({ edits: [edit({ id: "1" })] }, { edits: [edit({ id: "1", start: 5, end: 6 })] }).edits;
    expect(new Set(twice.map((e) => e.id)).size).toBe(2);
  });
});

describe("differences", () => {
  const text = (d: ReturnType<typeof diffText>, op: "ins" | "del"): string => d.filter((p) => p.op !== op).map((p) => p.text).join("");
  it("rebuilds both texts and reads well", () => {
    const [a, b] = ["本公司將於下周一開會。", "本公司訂於下週一召開會議。"];
    const d = diffText(a, b);
    expect([text(d, "ins"), text(d, "del")]).toEqual([a, b]);
    expect(diffText("The rent is $1,200.00 a month.", "The rent is $1,300.00 a month.")).toEqual([{ op: "same", text: "The rent is " }, { op: "del", text: "$1,200.00".slice(1) }, { op: "ins", text: "$1,300.00".slice(1) }, { op: "same", text: " a month." }].map((p, i) => (i === 0 ? { ...p, text: "The rent is $" } : p)));
    expect(diffText("", "")).toEqual([]);
    expect(diffText("x", "")).toEqual([{ op: "del", text: "x" }]);
  });

  it("holds for random texts and stays quick on long ones", () => {
    let seed = 7;
    const rnd = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    const chars = "甲乙丙丁 ab,.\n";
    const make = (): string => Array.from({ length: rnd(40) }, () => chars[rnd(chars.length)]).join("");
    for (let i = 0; i < 1500; i++) {
      const [a, b] = [make(), make()];
      const d = diffText(a, b);
      expect([text(d, "ins"), text(d, "del")]).toEqual([a, b]);
      for (let k = 1; k < d.length; k++) expect(d[k]!.op).not.toBe(d[k - 1]!.op);
    }
    const long = Array.from({ length: 3000 }, (_, i) => `第${i}條 內容${i * 7}。`).join("\n");
    const t = Date.now();
    diffText(long, long.replace(/7/g, "八"));
    expect(Date.now() - t).toBeLessThan(2000);
  });
});

describe("amounts in words and check digits", () => {
  it("reads what it writes", () => {
    for (const locale of ["zh-Hant", "zh-Hans", "en"] as const) {
      for (const v of [1, 10, 105, 1000, 1005, 10500, 100500, 120000, 1000001, 12345.67, 500.05, 20.3, 0.5, 100010000, 9999999999]) {
        for (const currency of [undefined, locale === "zh-Hans" ? "CNY" : locale === "en" ? "USD" : "TWD"]) {
          const words = amountToWords(v, { locale, ...(currency ? { currency } : {}) });
          expect(parseAmountWords(words)?.value, words).toBe(v);
        }
      }
    }
    expect(amountToWords(12000, { locale: "zh-Hant" })).toBe("壹萬貳仟元整");
    expect(amountToWords(12345.67, { locale: "zh-Hans", currency: "CNY" })).toBe("人民币壹万贰仟叁佰肆拾伍元陆角柒分");
    expect(amountToWords(1205, { locale: "en" })).toBe("One thousand two hundred five and 00/100");
  });

  it("reads forms as people fill them in", () => {
    expect(parseAmountWords("新台幣 壹 拾 貳 萬 參 仟 肆 佰 零 拾 零 元整")).toMatchObject({ value: 123400, currency: "TWD" });
    expect(parseAmountWords("金壱百弐拾参万円也")).toMatchObject({ value: 1230000, currency: "JPY" });
    expect(parseAmountWords("금 일백이십만원정")).toMatchObject({ value: 1200000, currency: "KRW" });
    for (const s of ["三天", "第一條", "二〇二六年", "two pages", "佰 拾 萬 仟 佰 拾 元整", "1.2萬元"]) expect(parseAmountWords(s), s).toBeNull();
  });

  it("checks business numbers, credit codes and ISBNs", () => {
    expect(["04595257", "22099131", "10458575", "12345678", "00000000"].map(isValidTwBusinessId)).toEqual([true, true, true, false, false]);
    expect(isValidIsbn("978-0-306-40615-7")).toBe(true);
    expect(isValidIsbn("0-306-40615-2")).toBe(true);
    expect(isValidIsbn("978-0-306-40615-8")).toBe(false);
    // Built from the definition: digits and weights 3^i mod 31.
    const set = "0123456789ABCDEFGHJKLMNPQRTUWXY";
    const body = "91110108TEST00001".replace(/[IOSVZ]/g, "A");
    let sum = 0;
    [...body].forEach((c, i) => (sum += set.indexOf(c) * (3 ** i % 31)));
    const good = body + set[(31 - (sum % 31)) % 31];
    expect(isValidCnCreditCode(good)).toBe(true);
    expect(isValidCnCreditCode(good.slice(0, -1) + (good.endsWith("0") ? "1" : "0"))).toBe(false);
  });
});
