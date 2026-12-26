import type { Box } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { compareDocuments, type Change } from "../src/compare/index.ts";
import { alignWords } from "../src/compare/align.ts";
import { looksAlike } from "../src/compare/alike.ts";
import { numberKey, paperOf } from "../src/compare/tokens.ts";
import type { OcrPage } from "../src/types.ts";

/** Pages of lines set one below the other, `|` between the words of a line as a reader gives them. */
function pages(...texts: string[]): OcrPage[] {
  return texts.map((text, i) => {
    const rows = text.split("\n");
    return {
      page: i + 1,
      text: text.replaceAll("|", ""),
      lines: rows.map((row, n) => {
        const y = rows.length === 1 ? 0.3 : 0.05 + (0.9 * n) / (rows.length - 1);
        const parts = row.split("|");
        const all = parts.join("").length || 1;
        let at = 0;
        const words = parts.map((t) => {
          const box: Box = [0.1 + (0.8 * at) / all, y, 0.1 + (0.8 * (at + t.length)) / all, y + 0.02];
          at += t.length;
          return { text: t, box };
        });
        return { text: parts.join(""), box: [0.1, y, 0.9, y + 0.02] as Box, words };
      }),
    };
  });
}
const told = (list: readonly Change[]): string[] => list.map((c) => `${c.kind} ${c.of}: ${c.a.text} → ${c.b.text}`);
const between = (a: string, b: string): string[] => told(compareDocuments(pages(a), pages(b)).changes);

describe("words", () => {
  it("reads numbers without their notation", () => {
    expect([numberKey("1,200.00"), numberKey("1200"), numberKey("1.200,00"), numberKey("１，２００")]).toEqual(["1200", "1200", "1200", "1200"]);
    expect([numberKey("12.50"), numberKey("12,5"), numberKey("125")]).toEqual(["12.5", "12.5", "125"]);
    expect([numberKey("2026/01/05"), numberKey("2026-1-5"), numberKey("2026.01.05")]).toEqual(["2026-1-5", "2026-1-5", "2026-1-5"]);
    expect([numberKey("02-2345-6789"), numberKey("0223456789")]).toEqual(["0223456789", "0223456789"]);
  });
  it("keeps what belongs together", () => {
    const words = (s: string): string[] => paperOf(pages(s)).tokens.map((t) => t.key);
    expect(words("租金 NT$28,000.00 元，每月5日前")).toEqual(["租", "金", "NT$", "28000", "元", "每", "月", "5", "日", "前"]);
    expect(words("Don't pay YB-2026-0001 at 10:30, 5% off")).toEqual(["don't", "pay", "yb20260001", "at", "10:30", "5", "%", "off"]);
    expect(words("USD 1,200 and EUR men")).toEqual(["USD", "1200", "and", "eur", "men"]);
    expect(words("☑ 是 ☐ 否")).toEqual(["■", "是", "□", "否"]);
  });
  it("puts a word together that a line cuts in two", () => {
    expect(paperOf(pages("This agree-\nment ends")).tokens.map((t) => [t.key, t.at.length])).toEqual([["this", 1], ["agreement", 2], ["ends", 1]]);
  });
  it("leaves out page numbers and what stands on every page", () => {
    const p = paperOf(pages("技術服務合約\n第一條\n第 1 頁／共 3 頁", "技術服務合約\n第二條\n第 2 頁／共 3 頁", "技術服務合約\n第三條\n第 3 頁／共 3 頁"));
    expect(p.text).toBe("技術服務合約第一條第二條第三條");
  });
});

describe("order", () => {
  it("finds the fewest changes", () => {
    const at = (a: string, b: string): string => alignWords([...a], [...b]).map((m) => a.slice(m.a, m.a + m.n)).join("|");
    expect(at("abcabba", "cbabac").replace(/\|/g, "").length).toBe(4);
    expect(at("abcdef", "abXdef")).toBe("ab|def");
    expect(at("", "abc")).toBe("");
    expect(at("same", "same")).toBe("same");
  });
  it("is right on many random texts: the same words on both sides, and never less than half of the best", () => {
    let seed = 7;
    const rnd = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 300; round++) {
      const a = Array.from({ length: rnd(40) }, () => String(rnd(6)));
      const b = a.flatMap((x) => (rnd(5) === 0 ? [] : rnd(6) === 0 ? [x, String(rnd(6))] : [x]));
      const m = alignWords(a, b);
      let [x, y] = [0, 0];
      for (const s of m) {
        expect(s.a).toBeGreaterThanOrEqual(x);
        expect(s.b).toBeGreaterThanOrEqual(y);
        for (let i = 0; i < s.n; i++) expect(a[s.a + i]).toBe(b[s.b + i]);
        x = s.a + s.n;
        y = s.b + s.n;
      }
      // The longest common row, worked out the slow way.
      const best = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
      for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) best[i]![j] = a[i - 1] === b[j - 1] ? best[i - 1]![j - 1]! + 1 : Math.max(best[i - 1]![j]!, best[i]![j - 1]!);
      expect(m.reduce((n, s) => n + s.n, 0)).toBe(best[a.length]![b.length]!);
    }
  });
});

describe("changes", () => {
  it("says nothing about two papers that say the same", () => {
    const a = "甲方應於每月五日前支付租金新臺幣28,000元。\n租期自2026年1月5日起。";
    const b = "甲方應於每月五日前支付\n租金新台币 28000 元；租期自 2026/01/05 起";
    const r = compareDocuments(pages(a), pages(b));
    expect(told(r.changes)).toEqual([]);
    expect(r.alike).toBeGreaterThan(0.8);
  });
  it("shows amounts, days and numbers whole", () => {
    expect(between("租金每月 NT$28,000 元，押金兩個月。", "租金每月 NT$82,000 元，押金兩個月。")).toEqual(["changed amount: NT$28,000 元 → NT$82,000 元"]);
    expect(between("本約自2026年1月5日起生效。", "本約自2026年1月15日起生效。")).toEqual(["changed date: 2026年1月5日 → 2026年1月15日"]);
    expect(between("服務期滿前三十日內通知。", "服務期滿前四十五日內通知。")).toEqual(["changed number: 三十 → 四十五"]);
    expect(between("違約金為總額百分之 5%。", "違約金為總額百分之 15%。")).toEqual(["changed number: 5 → 15"]);
    expect(between("The rent is $1,200.00 a month.", "The rent is $1,300.00 a month.")).toEqual(["changed amount: $1,200.00 → $1,300.00"]);
    expect(between("due on January 5, 2026 at noon", "due on March 5, 2026 at noon")).toEqual(["changed date: January 5, 2026 → March 5, 2026"]);
    expect(between("簽約日：中華民國 115 年 1 月 5 日", "簽約日：中華民國 115 年 12 月 5 日")).toEqual(["changed date: 中華民國 115 年 1 月 5 日 → 中華民國 115 年 12 月 5 日"]);
  });
  it("shows words that are new, gone or others", () => {
    expect(between("乙方得隨時終止本合約。", "乙方不得隨時終止本合約。")).toEqual(["added text:  → 不"]);
    expect(between("逾期未付者，應另付利息。甲方得解除契約。", "甲方得解除契約。")).toEqual(["removed text: 逾期未付者，應另付利息 → "]);
    expect(between("Party A shall pay the fee.", "Party B shall pay the fee.")).toEqual(["changed text: A → B"]);
    expect(between("☑ 含稅 ☐ 未稅", "☐ 含稅 ☑ 未稅")).toEqual(["changed tick: ☑ → ☐", "changed tick: ☐ → ☑"]);
  });
  it("a vowel sign makes another word, an accent or a dot that a photo loses doesn't", () => {
    expect(between("किराया दो माह का", "किराया दे माह का")).toEqual(["changed text: दो → दे"]);
    expect(between("मासिक किराया बीस हज़ार", "मासिक किराया बीस हजार")).toEqual([]);
    expect(between("الإيجَار الشَّهري", "الإيجار الشهري")).toEqual([]);
    expect(between("Café réservé", "Cafe reserve")).toEqual([]);
    expect(between("ไม้", "ไม่")).toHaveLength(1);
  });
  it("tells where, on both papers", () => {
    const r = compareDocuments(pages("第一條\n租金|每月|28,000|元|付清"), pages("第一條\n租金|每月|82,000|元|付清"));
    const [c] = r.changes;
    expect(c!.a.places).toHaveLength(1);
    expect(c!.a.places[0]!.page).toBe(1);
    // The amount alone (4 characters in, 7 long, of 13), not the whole line.
    expect(c!.a.places[0]!.box[0]).toBeCloseTo(0.1 + (0.8 * 4) / 13, 2);
    expect(c!.a.places[0]!.box[2]).toBeCloseTo(0.1 + (0.8 * 11) / 13, 2);
    expect(c!.b.before.endsWith("租金每月")).toBe(true);
    expect(c!.b.after).toBe("付清");
  });
  it("doesn't mix it with the heading above, the next clause or the row below", () => {
    const line = (text: string, x0: number, y: number, x1: number) => ({ text, box: [x0, y, x1, y + 0.02] as Box, words: [] });
    const lease = (rent: string, chairs: string): OcrPage[] => [
      {
        page: 1,
        text: "",
        lines: [
          line("房屋租賃契約書", 0.35, 0.05, 0.65),
          line(`每月租金 ${rent} 元，乙方應於每月五日以前匯入甲方`, 0.1, 0.1, 0.9),
          line("指定之帳戶", 0.1, 0.13, 0.26),
          line("2. 押金為兩個月租金", 0.1, 0.16, 0.5),
          line("桌子", 0.1, 0.3, 0.16),
          line("2", 0.5, 0.3, 0.52),
          line("1,500", 0.8, 0.3, 0.9),
          line("椅子", 0.1, 0.34, 0.16),
          line(chairs, 0.5, 0.34, 0.52),
          line("900", 0.84, 0.34, 0.9),
          line("合計", 0.1, 0.38, 0.16),
        ],
      },
    ];
    const [rent, chairs] = compareDocuments(lease("25,000", "4"), lease("26,500", "6")).changes;
    expect([rent!.b.before, rent!.b.after]).toEqual(["每月租金 ", "，乙方應於每月五日以前匯入甲方指定之帳戶"]);
    expect([chairs!.b.before, chairs!.b.text, chairs!.b.after]).toEqual(["椅子\u3000", "6", "\u3000900"]);
  });
  it("follows words that go on in the next line", () => {
    const line = (text: string, y: number, x1: number) => ({ text, box: [0.1, y, x1, y + 0.02] as Box, words: [] });
    const page = (days: string): OcrPage[] => [{ page: 1, text: "", lines: [line("The tenant shall give written notice of at least", 0.1, 0.84), line(`${days} days before moving out`, 0.13, 0.55), line("Signed in Taipei", 0.16, 0.4)] }];
    const [c] = compareDocuments(page("thirty"), page("sixty")).changes;
    expect([c!.b.before, c!.b.after]).toEqual(["…notice of at least ", " days before moving out"]);
  });
  it("marks the place where words are missing", () => {
    const r = compareDocuments(pages("乙方得終止"), pages("乙方不得終止"));
    const [c] = r.changes;
    expect(c!.kind).toBe("added");
    expect(c!.a.text).toBe("");
    const [x0, , x1] = c!.a.places[0]!.box;
    expect(x1 - x0).toBeLessThan(0.01);
    expect(x0).toBeCloseTo(0.1 + (0.8 * 2) / 5, 2);
  });
  it("tells a paragraph that moved once, and what else changed in it", () => {
    const [one, two, three] = ["第一條 乙方應於收到通知後十日內完成修改並交付最終版本。", "第二條 雙方應對本合約內容及因履行所知悉之資訊保密。", "第三條 本合約未盡事宜由雙方另行協商以書面補充之。"];
    const r = compareDocuments(pages([one, two, three].join("\n")), pages([one, three, two].join("\n")));
    expect(told(r.changes)).toEqual([`moved text: ${three.slice(0, -1)} → ${three.slice(0, -1)}`]);
    const other = compareDocuments(pages([one, two, three].join("\n")), pages([one, three.replace("書面", "電子郵件"), two].join("\n")));
    expect(told(other.changes).filter((t) => t.startsWith("moved"))).toHaveLength(1);
    expect(other.changes.length).toBeLessThanOrEqual(3);
  });
  it("a clause that was taken out is one change, and the numbers of the ones that follow are told apart", () => {
    const lease = (rows: string[]): OcrPage[] => pages(rows.join("\n"));
    const all = ["第五條　水電費由乙方負擔。", "第六條　乙方得提前一個月終止租約。", "第七條　房屋不得轉租或出借他人。", "第八條　修繕由甲方負責。"];
    const less = ["第五條　水電費由乙方負擔。", "第六條　房屋不得轉租或出借他人。", "第七條　修繕由甲方負責。"];
    const gone = compareDocuments(lease(all), lease(less)).changes;
    expect(told(gone)).toEqual(["removed text: 第六條　乙方得提前一個月終止租約 → ", "changed number: 七 → 六", "changed number: 八 → 七"]);
    expect(gone.map((c) => c.numbering === true)).toEqual([false, true, true]);
    // It is missing behind the whole sentence before, not in front of its full stop.
    expect(gone[0]!.b).toMatchObject({ before: "第五條　水電費由乙方負擔。", after: "" });
    expect(gone[0]!.b.places[0]!.box[0]).toBeCloseTo(0.9, 5);
    expect(told(compareDocuments(lease(less), lease(all)).changes)).toEqual([" → 第六條　乙方得提前一個月終止租約", "六 → 七", "七 → 八"].map((t, i) => `${i ? "changed number" : "added text"}: ${t}`));
    const numbered = compareDocuments(lease(["1. Rent is due monthly.", "2. Pets are allowed.", "3. Keys stay with the tenant."]), lease(["1. Rent is due monthly.", "2. Keys stay with the tenant."])).changes;
    expect(told(numbered)).toEqual(["removed text: 2. Pets are allowed → ", "changed number: 3 → 2"]);
    // A clause that is meant by its number in a sentence is no numbering.
    const meant = compareDocuments(lease(["依第八條之規定辦理。"]), lease(["依第七條之規定辦理。"])).changes;
    expect(meant.map((c) => [c.a.text, c.numbering])).toEqual([["八", undefined]]);
    // Nor is an amount or a day at the beginning of a line.
    expect(compareDocuments(lease(["3 months of notice"]), lease(["2 months of notice"])).changes[0]!.numbering).toBeUndefined();
  });
  it("a day at the beginning of a line that goes on with a sentence is the number of no clause", () => {
    const rent = (day: number): string => `Der Mieter zahlt die Miete monatlich im Voraus auf das Konto, und zwar bis zum\n${day}. eines jeden Monats.`;
    expect(told(compareDocuments(pages(rent(15)), pages(rent(10))).changes.filter((c) => !c.numbering))).toEqual(["changed number: 15 → 10"]);
    const court = (n: string): string => `乙方如有違約之情事，除應賠償甲方所受之一切損害外，並應依本契約\n第${n}條之約定給付懲罰性違約金。`;
    expect(told(compareDocuments(pages(court("五")), pages(court("六"))).changes.filter((c) => !c.numbering))).toEqual(["changed number: 五 → 六"]);
  });
  it("the number of a clause changes as a whole: 第十一條 → 第十條", () => {
    const clauses = ["租金每月一萬元", "押金兩個月", "水電由乙方付", "不得養寵物", "不得轉租", "修繕由甲方做", "鑰匙兩把", "通知用書面", "提前終止", "返還房屋", "管轄法院", "一式兩份"];
    const paper = (rows: readonly string[]) => pages(rows.map((c, i) => `第${["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"][i]}條　${c}。`).join("\n"));
    const { changes } = compareDocuments(paper(clauses), paper(clauses.filter((_, i) => i !== 3)));
    expect(told(changes.filter((c) => !c.numbering))).toEqual(["removed text: 第四條　不得養寵物 → "]);
    expect(changes.filter((c) => c.numbering).map((c) => `${c.a.text} → ${c.b.text}`)).toEqual(["五 → 四", "六 → 五", "七 → 六", "八 → 七", "九 → 八", "十 → 九", "十一 → 十", "十二 → 十一"]);
  });
  it("knows the numbers of clauses within clauses, though nothing stands behind them", () => {
    const clauses = ["1. Term.", "1.1 The lease begins on 1 January 2027 and ends on 31 December 2028.", "1.2 It is renewed only in writing.", "2. Rent.", "2.1 The monthly rent is 24,000 and is due on the fifth day of each month.", "2.2 Late payments bear interest of five percent a year.", "3. Repairs.", "3.1 The landlord repairs the roof, the walls and the pipes.", "3.2 Small repairs up to 2,000 are paid by the tenant.", "4. Notice.", "4.1 Either party may end this lease with sixty days of notice.", "4.2 The notice must be in writing."];
    const less = clauses.filter((r) => !r.startsWith("2")).map((r) => (Number(r[0]) > 2 ? `${Number(r[0]) - 1}${r.slice(1)}` : r));
    const { changes } = compareDocuments(pages(clauses.join("\n")), pages(less.join("\n")));
    expect(told(changes.filter((c) => !c.numbering))).toEqual([expect.stringMatching(/^removed text: 2\. Rent\. 2\.1 .* five percent a year\.? → $/)]);
    expect(changes.filter((c) => c.numbering).map((c) => `${c.a.text} → ${c.b.text}`)).toEqual(["3 → 2", "3.1 → 2.1", "3.2 → 2.2", "4 → 3", "4.1 → 3.1", "4.2 → 3.2"]);
    // An amount at the beginning of a line is a number like any other.
    expect(told(compareDocuments(pages("Water\n3.5 cubic metres were used."), pages("Water\n4.5 cubic metres were used.")).changes.filter((c) => !c.numbering))).toEqual(["changed number: 3.5 → 4.5"]);
  });

  it("tells exactly the clause that was taken out or put in, also where the clauses begin alike", () => {
    const real = (x: OcrPage[], y: OcrPage[]): string[] => told(compareDocuments(x, y).changes.filter((c) => !c.numbering));
    const each = (rows: readonly string[], number: (i: number) => string): void =>
      rows.forEach((row, gone) => {
        const paper = (list: readonly string[]): OcrPage[] => pages(list.map((r, i) => `${number(i)}${r}.`).join("\n"));
        const [all, less] = [paper(rows), paper(rows.filter((_, i) => i !== gone))];
        const clause = `${number(gone)}${row}`.replace(/^§ /, "");
        expect(real(all, less)).toEqual([`removed text: ${clause} → `]);
        expect(real(less, all)).toEqual([`added text:  → ${clause}`]);
      });
    each(["乙方應按月支付租金", "乙方應負擔水電費用", "乙方不得於屋內飼養寵物", "乙方不得將房屋轉租他人", "甲方應負責房屋之修繕", "甲方得於通知後進入屋內查看"], (i) => `第${"一二三四五六"[i]}條　`);
    each(["The tenant shall pay the rent every month", "The tenant shall pay for water and power", "The tenant shall not keep any pets", "The landlord shall keep the flat in good repair", "The landlord shall give notice before a visit"], (i) => `${i + 1}. `);
    each(["Der Mieter zahlt die Miete monatlich", "Der Mieter trägt die Nebenkosten", "Der Mieter darf keine Tiere halten", "Der Vermieter hält die Wohnung instand"], (i) => `§ ${i + 1} `);
  });
  it("a clause that moved is one change, though it has another number now", () => {
    const rows = ["租金每月新臺幣二萬元，於每月五日前支付", "押金為兩個月租金，於簽約時一次付清", "水電費由承租人負擔，管理費由出租人負擔", "不得飼養寵物，亦不得於屋內從事營業行為", "租期屆滿時應將房屋清空並返還鑰匙"];
    const paper = (order: readonly number[]): OcrPage[] => pages(order.map((k, i) => `第${"一二三四五"[i]}條　${rows[k]}。`).join("\n"));
    const { changes } = compareDocuments(paper([0, 1, 2, 3, 4]), paper([0, 2, 3, 1, 4]));
    expect(told(changes.filter((c) => !c.numbering))).toEqual([`moved text: 第二條　${rows[1]} → 第四條　${rows[1]}`]);
    expect(changes.filter((c) => c.numbering)).toHaveLength(2);
  });
  it("a number that stands apart from its clause still belongs to it", () => {
    const hanging = (rows: [string, string][]): OcrPage[] => [
      {
        page: 1,
        text: "",
        lines: rows.flatMap(([number, text], n) => [
          { text: number, box: [0.1, 0.1 + 0.05 * n, 0.16, 0.115 + 0.05 * n] as Box, words: [] },
          { text, box: [0.18, 0.1 + 0.05 * n, 0.18 + 0.02 * text.length, 0.115 + 0.05 * n] as Box, words: [] },
        ]),
      },
    ];
    const a = hanging([["第五條", "水電費由乙方負擔。"], ["第六條", "乙方得提前一個月終止租約。"], ["第七條", "房屋不得轉租或出借他人。"]]);
    const b = hanging([["第五條", "水電費由乙方負擔。"], ["第六條", "房屋不得轉租或出借他人。"]]);
    expect(told(compareDocuments(a, b).changes)).toEqual(["removed text: 第六條　乙方得提前一個月終止租約 → ", "changed number: 七 → 六"]);
  });
  it("what ends one paragraph and what begins the next are two changes", () => {
    const [a, b] = [["乙方不得轉租或出借。", "第八條　由甲方負責修繕。"], ["乙方不得轉租或出借，亦不得飼養寵物。", "第七條　由甲方負責修繕。"]];
    expect(between(a.join("\n"), b.join("\n"))).toEqual(["added text:  → 亦不得飼養寵物", "changed number: 八 → 七"]);
  });
  it("cells of a table are changes of their own", () => {
    const table = (rows: string[][]): OcrPage[] => [
      {
        page: 1,
        text: "",
        lines: rows.flatMap((row, n) => row.map((text, i) => ({ text, box: [0.1 + 0.28 * i, 0.2 + 0.03 * n, 0.1 + 0.28 * i + 0.014 * text.length, 0.215 + 0.03 * n] as Box, words: [] }))),
      },
    ];
    const list = (washer: string, desks: string, each: string): OcrPage[] => table([["冷氣", "2", "36,000"], ["洗衣機", "1", washer], ["書桌", desks, each], ["雙人床", "1", "18,000"]]);
    expect(told(compareDocuments(list("12,800", "2", "4,500"), list("15,800", "3", "5,200")).changes)).toEqual(["12,800 → 15,800", "2 → 3", "4,500 → 5,200"].map((t) => `changed number: ${t}`));
  });
  it("shows where one cell ends and the next begins, whether a row is one line or several", () => {
    // "書桌 [2 → 3] 4,500" would read like 34,500.
    const cells = (row: readonly string[]) => {
      let x = 0.1;
      return row.map((text) => {
        const box: Box = [x, 0.2, x + 0.014 * text.length, 0.215];
        x = box[2] + 0.05;
        return { text, box };
      });
    };
    const page = (lines: OcrPage["lines"]): OcrPage[] => [{ page: 1, text: "", lines }];
    const apart = (row: readonly string[]): OcrPage[] => page(cells(row).map((c) => ({ ...c, words: [c] })));
    const joined = (row: readonly string[]): OcrPage[] => page([{ text: row.join(" "), box: [0.1, 0.2, 0.9, 0.215], words: cells(row) }]);
    const around = (x: OcrPage[], y: OcrPage[]): string[] => compareDocuments(x, y).changes.map(({ b }) => `${b.before}[${b.text}]${b.after}`);
    for (const row of [apart, joined]) {
      expect(around(row(["書桌", "2", "4,500"]), row(["書桌", "3", "4,500"]))).toEqual(["書桌\u3000[3]\u30004,500"]);
      expect(around(row(["Desk", "2", "4,500"]), row(["Desk", "2", "4,800"]))).toEqual(["Desk\u30002\u3000[4,800]"]);
    }
    // One way of reading the row or the other is no difference.
    expect(around(apart(["書桌", "2", "4,500"]), joined(["書桌", "2", "4,500"]))).toEqual([]);
    // The boxes of a form for a day, wide as they are, hold one day; an ordinary blank stays one.
    expect(paperOf(joined(["12", "/", "12", "/", "2026"])).tokens.map((t) => t.key)).toEqual(["12-12-2026"]);
    const close = page([{ text: "Desk 2", box: [0.1, 0.2, 0.2, 0.215], words: [{ text: "Desk", box: [0.1, 0.2, 0.16, 0.215] }, { text: "2", box: [0.165, 0.2, 0.175, 0.215] }] }]);
    expect(paperOf(close).text).toBe("Desk 2");
  });
  it("is quick with a hundred pages, and finds the three places", () => {
    let seed = 3;
    const rnd = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const signs = "的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严";
    const long = Array.from({ length: 100 }, () => Array.from({ length: 24 }, () => Array.from({ length: 30 }, () => signs[rnd(signs.length)]!).join("")).join("\n"));
    const other = [...long];
    other[3] = other[3]!.replace(/^(.{40})./s, "$1龘");
    other[50] = `${other[50]}\n补充条款另行约定`;
    other[98] = other[98]!.slice(12);
    const t0 = Date.now();
    const r = compareDocuments(pages(...long), pages(...other));
    expect(Date.now() - t0).toBeLessThan(6000);
    expect(r.changes).toHaveLength(3);
    expect(r.beside.get(51)).toBe(51);
  });
  it("two papers that have nothing in common are told apart, not taken to pieces", () => {
    const r = compareDocuments(pages("Invoice 4711 for the delivery of twelve oak tables"), pages("甲方應於每月五日前支付租金"));
    expect(r.alike).toBe(0);
    expect(r.changes).toHaveLength(1);
  });
  it("two days with a dash between them stay two days, 45/50 and 45 / 50 are the same, № is no.", () => {
    expect(between("2026/01/05–2026/02/05", "2026/01/05–2026/02/15")).toEqual(["changed date: 2026/02/05 → 2026/02/15"]);
    expect(between("Score 45/50", "Score 45 / 50")).toEqual([]);
    expect(between("Contract № 17", "Contract No 17")).toEqual([]);
    expect(between("12 / 12 / 2026", "12/12/2026")).toEqual([]);
  });
  it("columns read in another order are no difference, a word that is really gone still is", () => {
    // The same form: once read row by row, once column by column.
    const cells = [["姓名", "王小明"], ["電話", "0912345678"], ["地址", "臺北市中山路一號"], ["職業", "工程師"], ["備註", "無"], ["日期", "2026/01/05"]];
    const at = (row: number, col: number): Box => [0.1 + 0.4 * col, 0.1 + 0.08 * row, 0.4 + 0.4 * col, 0.13 + 0.08 * row];
    const line = (row: number, col: number, text = cells[row]![col]!) => ({ text, box: at(row, col), words: [{ text, box: at(row, col) }] });
    const page = (lines: ReturnType<typeof line>[]): OcrPage[] => [{ page: 1, text: "", lines }];
    const rows = page(cells.flatMap((_, r) => [line(r, 0), line(r, 1)]));
    const columns = page([0, 1].flatMap((c) => cells.map((_, r) => line(r, c))));
    expect(told(compareDocuments(rows, columns).changes)).toEqual([]);
    const other = page([0, 1].flatMap((c) => cells.map((_, r) => (r === 3 && c === 1 ? line(r, c, "會計師") : line(r, c)))));
    const found = compareDocuments(rows, other).changes;
    expect(found.map((c) => c.a.text + c.b.text).join()).toContain("會計");
    expect(found.map((c) => c.a.text + c.b.text).join()).not.toContain("王");
  });
  it("two words of one line that changed places are a change, near as they are to where they stood", () => {
    const swapped = (one: string, two: string): string[] => between(`工程承攬契約書\n${one}\n其餘條款不變`, `工程承攬契約書\n${two}\n其餘條款不變`);
    const day = (d: string): string => `驗收合格後，尾款應於民國一一四年${d}前以匯款方式付清，逾期者每日另計千分之一之利息，並應賠償因此所生之損失。`;
    expect(swapped(day("三月二日"), day("二月三日"))).toEqual(["changed date: 民國一一四年三月二日 → 民國一一四年二月三日"]);
    const share = (n: string): string => `本合夥事業每年度結算之盈餘，於提列公積後，由甲乙雙方按 ${n} 之比例分配之，虧損之分擔亦同，不得異議。`;
    expect(swapped(share("3：7"), share("7：3"))).toEqual(["changed number: 3：7 → 7：3"]);
    const freight = (w: string): string => `貨物自工廠運送至工地所需之運費及保險費用，概由${w}，雙方不得以任何理由拒絕，亦不得要求變更本條之約定。`;
    expect(swapped(freight("甲付乙收"), freight("乙付甲收"))).toEqual(["changed text: 甲付乙 → 乙付甲"]);
  });
  it("shows a changed day whole, also when a sign in the middle of it stands where it stood", () => {
    const day = (d: string): string => `本契約經雙方簽章後，自中華民國一一${d}起生效，至工程全部完成並經甲方驗收合格之日止，期滿後不再續約。`;
    expect(between(day("二年二月三日"), day("三年三月二日"))).toEqual(["changed date: 中華民國一一二年二月三日 → 中華民國一一三年三月二日"]);
  });
  it("lays the pages over each other, whatever words were taken for others", () => {
    const rows = "甲方應於每月五日前支付租金\n押金為兩個月租金之總額\n租期自簽約日起算共十二個月\n雙方同意以書面通知對方\n未盡事宜依民法規定辦理\n乙方不得擅自轉租他人使用";
    const a = pages(rows);
    // The second photo shows a little more table around the paper, and one line of it is another one.
    const b = pages(rows.replace("雙方同意以書面通知對方", "本約一式兩份由各方收執"));
    const k = (box: Box): Box => [0.92 * box[0] + 0.05, 0.96 * box[1] + 0.01, 0.92 * box[2] + 0.05, 0.96 * box[3] + 0.01];
    for (const l of b[0]!.lines) {
      l.box = k(l.box!);
      for (const w of l.words!) w.box = k(w.box!);
    }
    const [fit, ...more] = compareDocuments(a, b).over;
    expect(more).toEqual([]);
    expect([fit!.a, fit!.b]).toEqual([1, 1]);
    expect(fit!.x[0]).toBeCloseTo(0.92, 2);
    expect(fit!.x[1]).toBeCloseTo(0.05, 2);
    expect(fit!.y[0]).toBeCloseTo(0.96, 2);
    expect(fit!.y[1]).toBeCloseTo(0.01, 2);
    expect(compareDocuments(pages("只有"), pages("只有")).over).toEqual([]);
  });
  it("takes empty papers", () => {
    expect(compareDocuments([], [])).toMatchObject({ changes: [], alike: 1, over: [] });
    expect(told(compareDocuments(pages("abc"), []).changes)).toEqual(["removed text: abc → "]);
  });
});

describe("doubt", () => {
  it("other digits are never the reader's mistake alone, letters that look like digits may be", () => {
    expect([looksAlike("28000", "23000"), looksAlike("28000", "2800o"), looksAlike("未", "末"), looksAlike("bill", "bi11"), looksAlike("未", "来")]).toEqual([false, true, true, true, false]);
  });
  it("goes by the reader's own sureness", () => {
    const low = pages("租金|每月|28,000|元");
    low[0]!.lines[0]!.words[2]!.low = 0.41;
    const [c] = compareDocuments(low, pages("租金|每月|23,000|元")).changes;
    expect([c!.of, c!.doubt]).toEqual(["amount", true]);
    expect(compareDocuments(low, pages("租金|每月|23,000|元"), { exact: { a: true, b: true } }).changes[0]!.doubt).toBe(false);
  });
  it("a box the reader overlooked may be there, one that is ticked now is a change", () => {
    const missing = compareDocuments(pages("☑ 含稅 ☐ 未稅"), pages("☑ 含稅 未稅"));
    expect(missing.changes.map((c) => [c.of, c.kind, c.doubt])).toEqual([["tick", "removed", true]]);
    // The file itself has no reader that could overlook something.
    expect(compareDocuments(pages("☑ 含稅 ☐ 未稅"), pages("☑ 含稅 未稅"), { exact: { b: true } }).changes[0]!.doubt).toBe(false);
    expect(compareDocuments(pages("☐ 同意"), pages("☑ 同意")).changes[0]).toMatchObject({ of: "tick", kind: "changed", doubt: false });
  });
  it("tells a seal only one of them has, and is silent about one that was read in another way", () => {
    const text = "本合約一式兩份雙方各執一份\n甲方代表簽章";
    const sealed = (words: string, y = 0.7): OcrPage[] => {
      const p = pages(text);
      p[0]!.lines.push({ text: words, box: [0.6, y, 0.8, y + 0.12], words: [], stamp: true } as never);
      return p;
    };
    const [c, ...more] = compareDocuments(pages(text), sealed("晴光科技有限公司")).changes;
    expect(more).toEqual([]);
    expect(c).toMatchObject({ of: "stamp", kind: "added", doubt: false, b: { text: "晴光科技有限公司" } });
    // Where it would be on the paper without it.
    expect(c!.a.places[0]!.box[0]).toBeCloseTo(0.6, 2);
    expect(compareDocuments(sealed("晴光科技有限公司"), sealed("限公司晴光技有", 0.72)).changes).toEqual([]);
  });
});
