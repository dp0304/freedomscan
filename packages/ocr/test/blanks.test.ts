import { fillFromCard } from "@freedomscan/core";
import { describe, expect, it } from "vitest";
import { findBlanks, type FoundBlank, type PdfField } from "../src/blanks/index.ts";
import type { TextLine } from "../src/types.ts";

/** A page drawn by hand: letters are strokes without a hole, so that nothing but what a test draws can be taken for a box. */
class Paper {
  readonly data: Uint8ClampedArray;
  readonly lines: TextLine[] = [];
  readonly width: number;
  readonly height: number;
  constructor(width = 1131, height = 1600) {
    [this.width, this.height] = [width, height];
    this.data = new Uint8ClampedArray(width * height * 4).fill(255);
  }

  fill(x0: number, y0: number, x1: number, y1: number, v = 30): this {
    for (let y = Math.round(y0); y < Math.round(y1); y++) for (let x = Math.round(x0); x < Math.round(x1); x++) this.data.fill(v, (y * this.width + x) * 4, (y * this.width + x) * 4 + 3);
    return this;
  }

  /** `read: false`: printed, but the recognizer missed it. `low`: so much lower than the letters lies the box they were read in. */
  text(x: number, y: number, words: string, { size = 24, read = true, low = 0 } = {}): this {
    let at = x;
    const spans: number[] = [];
    for (const c of words) {
      const w = /[\u2e80-\uffff]/.test(c) ? size : c === " " ? 0.35 * size : 0.55 * size;
      if (c.trim()) {
        const [l, r] = [at + 0.12 * w, at + 0.88 * w];
        this.fill(l, y - 0.8 * size, l + 2, y).fill(r - 2, y - 0.8 * size, r, y).fill(l, y - 0.42 * size, r, y - 0.42 * size + 2);
      }
      spans.push(at, at + w);
      at += w;
    }
    const [x0, y0, x1, y1] = [x, y - 0.95 * size + low, at, y + 0.15 * size + low];
    if (read) this.lines.push({ text: words, quad: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], bounds: [x0, y0, x1, y1], confidence: 0.98, vertical: false, spans: spans.map((s) => (s - x0) / (x1 - x0)), scores: Array.from(words, () => 1) } as TextLine);
    return this;
  }
  line(x0: number, x1: number, y: number): this {
    return this.fill(x0, y, x1, y + 2);
  }
  box(x0: number, y0: number, x1: number, y1: number): this {
    return this.fill(x0, y0, x1, y0 + 2).fill(x0, y1 - 2, x1, y1).fill(x0, y0, x0 + 2, y1).fill(x1 - 2, y0, x1, y1);
  }
  /** Where a field of a PDF is, from its corners in pixels. */
  at(x0: number, y0: number, x1: number, y1: number, option?: string): NonNullable<PdfField["places"]>[number] {
    return { page: 1, box: [x0 / this.width, y0 / this.height, x1 / this.width, y1 / this.height], ...(option !== undefined ? { option } : {}) };
  }
  find(region?: string, fields?: PdfField[]): FoundBlank[] {
    return findBlanks({ width: this.width, height: this.height, lines: this.lines, pixels: { width: this.width, height: this.height, data: this.data }, ...(fields ? { fields } : {}) }, region ? { region } : {}).blanks;
  }
}
const brief = (list: readonly FoundBlank[]) => list.map((b) => `${b.kind === "text" ? b.look : b.kind}: ${b.question ? `${b.question} / ` : ""}${b.label ?? ""}${b.units ? ` ${b.units.join("-")}` : ""}${b.cells ? ` ×${b.maxLength}` : ""}`);

describe("blanks of a form", () => {
  it("lines behind their label, the signature and the date among them", () => {
    const p = new Paper().text(400, 120, "入會申請書", { size: 40 }).text(100, 300, "姓名：").line(180, 520, 304).text(560, 300, "電話：").line(640, 1000, 304).text(100, 400, "申請人簽章：").line(250, 600, 404).text(640, 400, "日期：").line(720, 1000, 404);
    expect(brief(p.find("TW"))).toEqual(["line: 姓名", "line: 電話", "signature: 申請人簽章", "line: 日期"]);
    const [name] = p.find("TW");
    // On the line, in shares of the page.
    expect(name!.box[0] * 1131).toBeCloseTo(180, -1);
    expect(name!.parts[0]!.base * 1600).toBeCloseTo(303, -1);
  });

  it("labels below their lines", () => {
    const p = new Paper(1236, 1600).text(100, 120, "Employment application", { size: 36 }).line(100, 500, 300).text(100, 328, "Last Name", { size: 18 }).line(540, 1000, 300).text(540, 328, "First Name", { size: 18 });
    for (let i = 0; i < 4; i++) p.text(100, 500 + 40 * i, "Please print clearly in ink and answer all questions", { size: 24 });
    expect(brief(p.find("US"))).toEqual(["line: Last Name", "line: First Name"]);
  });

  it("labels below their lines on a page that is mostly small print", () => {
    const p = new Paper(1236, 1600).text(100, 120, "Employment application", { size: 36 });
    // The label stands a little lower than its own size asks for.
    p.line(100, 500, 300).text(100, 326, "Last Name", { size: 14 }).line(540, 1000, 300).text(540, 326, "First Name", { size: 14 });
    for (let i = 0; i < 8; i++) p.text(100, 500 + 30 * i, "Please print clearly in ink and answer all questions of this page", { size: 14 });
    expect(brief(p.find("US"))).toEqual(["line: Last Name", "line: First Name"]);
  });

  it("a date with room for its parts, also when the recognizer misses one of its characters", () => {
    const row = (p: Paper, y: number, all: boolean) => p.text(100, y, "申請日期：").text(330, y, "年", { read: all }).text(430, y, "月").text(530, y, "日");
    const p = row(row(new Paper(), 300, true), 420, false).text(100, 700, "以下資料僅供本次申請使用");
    expect(brief(p.find("TW"))).toEqual(["room: 申請日期 year-month-day", "room: 申請日期 year-month-day"]);
    expect(p.find("TW")[1]!.parts.map((x) => x.unit)).toEqual(["year", "month", "day"]);
  });

  it("a table: empty cells take the name beside them, filled ones are none", () => {
    const p = new Paper().text(400, 120, "病患基本資料表", { size: 36 });
    const xs = [100, 300, 600, 800, 1030];
    [["姓名", "", "性別", "□男 □女"], ["出生日期", "", "電話", ""], ["病歷號碼", "A-1024", "科別", "內科"]].forEach((r, i) => {
      const y = 300 + 70 * i;
      r.forEach((c, n) => {
        p.box(xs[n]!, y, xs[n + 1]! + 2, y + 72);
        if (c.startsWith("□")) for (const [k, w] of ["男", "女"].entries()) p.box(xs[n]! + 20 + 90 * k, y + 26, xs[n]! + 42 + 90 * k, y + 48).text(xs[n]! + 50 + 90 * k, y + 48, w);
        else if (c) p.text(xs[n]! + 20, y + 48, c);
      });
    });
    expect(brief(p.find("TW"))).toEqual(["cell: 姓名", "checkbox: 性別 / 男", "checkbox: 性別 / 女", "cell: 出生日期", "cell: 電話"]);
    const boxes = p.find("TW").filter((b) => b.kind === "checkbox");
    expect(new Set(boxes.map((b) => b.group)).size).toBe(1);
  });

  it("words stand in the middle of a cell of one row, at the top of a high one", () => {
    /** How far below the top of a cell of that height the letters stand. */
    const feet = (h: number) => Math.round(new Paper().box(100, 300, 300, 300 + h).box(300, 300, 700, 300 + h).text(120, 300 + h / 2 + 9, "姓名").text(100, 200, "請以正楷填寫以下各欄").find("TW")[0]!.parts[0]!.base * 1600 - 300);
    expect([feet(60), feet(70), feet(200)]).toEqual([37, 42, 28]);
  });
  it("a cell for each character, and the postal code before the address", () => {
    const p = new Paper().text(400, 120, "開戶申請書", { size: 36 }).box(100, 300, 300, 372).text(120, 348, "身分證字號").box(298, 300, 1030, 372).box(100, 370, 300, 442).text(120, 418, "戶籍地址").box(298, 370, 1030, 442);
    for (let i = 0; i < 10; i++) p.box(310 + 32 * i, 316, 344 + 32 * i, 356);
    for (let i = 0; i < 3; i++) p.box(310 + 32 * i, 386, 344 + 32 * i, 426);
    expect(brief(p.find("TW"))).toEqual(["cells: 身分證字號 ×10", "cells: 郵遞區號 ×3", "cell: 戶籍地址"]);
    const values = fillFromCard(p.find("TW"), { relation: "self", values: [{ key: "idNumber", value: "A123456789" }, { key: "address", value: "106臺北市大安區和平東路一段10號5樓" }] }, { region: "TW", locale: "zh-Hant", today: "2026-12-24" });
    expect(values.map((v) => v.value)).toEqual(["A123456789", "106", "臺北市大安區和平東路一段10號5樓"]);
  });

  it("the address below the cells of its postal code, when only the cell at the left says what it is", () => {
    const p = new Paper().text(400, 120, "入会申込書", { size: 36 }).box(100, 300, 300, 442).text(120, 380, "ご住所").box(298, 300, 1030, 442).text(310, 342, "〒");
    for (let i = 0; i < 7; i++) p.box(344 + 28 * i + (i > 2 ? 24 : 0), 314, 374 + 28 * i + (i > 2 ? 24 : 0), 350);
    p.fill(431, 331, 443, 333);
    const list = p.find("JP");
    expect(brief(list)).toEqual(["cells: 〒 ×7", "cell: ご住所"]);
    const card = { relation: "self" as const, values: [{ key: "address" as const, value: "〒150-0002 東京都渋谷区渋谷1-2-3" }] };
    expect(fillFromCard(list, card, { region: "JP", locale: "ja" }).map((v) => v.value)).toEqual(["1500002", "東京都渋谷区渋谷1-2-3"]);
  });

  it("rows that are open at the sides, with their question in small print at the top, as on American forms", () => {
    const p = new Paper(1236, 1600).text(400, 100, "Request for a transcript", { size: 30 });
    for (const y of [300, 360, 420, 480]) p.line(80, 1160, y);
    p.fill(620, 300, 622, 360).text(90, 316, "1a. Name shown on tax return. If a joint return, enter the name shown first.", { size: 12 }).text(630, 316, "b. Date of birth", { size: 12 }).text(90, 376, "2. Address (including apt., room, or suite no.)", { size: 12 }).text(90, 436, "Requests are processed within ten days.", { size: 12 });
    for (let i = 0; i < 12; i++) p.text(100, 700 + 20 * i, "Please print clearly in ink and answer all questions of this page", { size: 12 });
    expect(brief(p.find("US"))).toEqual(["cell: Name shown on tax return", "cell: b. Date of birth", "cell: Address (including apt., room, or suite no.)"]);
  });

  it("the place to sign when its words stand in two rows, and the date behind it", () => {
    const p = new Paper(1236, 1600).text(400, 100, "Request for a number", { size: 30 }).line(80, 1160, 900).line(80, 1160, 942).fill(140, 900, 142, 942).text(90, 918, "Sign", { size: 14 }).text(90, 936, "Here", { size: 14 }).text(150, 918, "Signature of", { size: 14 }).text(150, 936, "U.S. person", { size: 14 }).text(780, 936, "Date", { size: 14 })
      .line(80, 1160, 300).text(90, 296, "Part I", { size: 14 }).text(200, 296, "Social security number", { size: 14 })
      // The same title in the instructions, over a rule of its own.
      .text(90, 340, "Part II. Social security number", { size: 14 }).line(330, 700, 344);
    for (let i = 0; i < 12; i++) p.text(100, 400 + 20 * i, "Under penalties of perjury I certify that the number shown is mine", { size: 14 });
    expect(brief(p.find("US"))).toEqual(["signature: Signature of U.S. person", "line: Date"]);
  });

  it("lines below each other are one long answer", () => {
    const p = new Paper().text(400, 120, "家長意見調查", { size: 36 }).text(100, 300, "您的建議：");
    for (let i = 0; i < 4; i++) p.line(100, 1030, 360 + 56 * i);
    const [b, ...more] = p.find("TW");
    expect(more).toEqual([]);
    expect(b).toMatchObject({ label: "您的建議", multiline: true });
    expect(b!.parts).toHaveLength(4);
  });

  it("the few words before a line at the start of a row stand at the end of the row above", () => {
    const p = new Paper().text(100, 300, "本人因故無法親自辦理，茲委託先生全權代為處理一切事宜，特委託").line(100, 400, 362).text(410, 358, "代為辦理");
    expect(brief(p.find("TW"))).toEqual(["line: 特委託"]);
  });
});

describe("room that is none", () => {
  it("between a question and its boxes", () => {
    const p = new Paper().text(400, 120, "Anmeldung", { size: 40 }).text(100, 300, "Geschlecht:").box(300, 278, 322, 300).text(330, 300, "männlich").box(500, 278, 522, 300).text(530, 300, "weiblich");
    expect(brief(p.find("DE"))).toEqual(["checkbox: Geschlecht / männlich", "checkbox: Geschlecht / weiblich"]);
  });

  it("between the letters of a label that is set wide", () => {
    const p = new Paper().text(400, 120, "初診資料表", { size: 40 });
    ["姓　名*", "電　話", "地　址"].forEach((l, i) => p.box(100, 300 + 70 * i, 300, 372 + 70 * i).box(298, 300 + 70 * i, 1030, 372 + 70 * i).text(130, 348 + 70 * i, l));
    p.box(100, 510, 1030, 582).text(120, 558, "出　生　日　期").text(400, 558, "年").text(500, 558, "月").text(600, 558, "日");
    expect(brief(p.find("TW"))).toEqual(["cell: 姓 名", "cell: 電 話", "cell: 地 址", "room: 出生日期 year-month-day"]);
  });
});

describe("papers that ask nothing", () => {
  it("the heads of letters whose box lies too low, as in the text layer of a PDF", () => {
    const p = new Paper().box(100, 270, 260, 330).box(260, 270, 560, 330).text(112, 312, "出生日期", { size: 30, low: 9 });
    // 「出生日期」: every one of them has a stroke at its top.
    for (let i = 0; i < 4; i++) p.fill(113 + 30 * i, 288, 141 + 30 * i, 291);
    expect(brief(p.find("TW"))).toEqual(["cell: 出生日期"]);
    // A line with its caption close below is one to write on.
    expect(brief(new Paper().text(100, 200, "以上資料皆屬實").line(100, 420, 400).text(110, 428, "申請人簽名及日期及姓名").find("TW"))).toEqual(["signature: 申請人簽名及日期及姓名"]);
  });
  it("rules under headings and between rows", () => {
    const p = new Paper().text(100, 200, "Annual report", { size: 40 }).line(100, 1030, 214).text(100, 300, "1. Loans", { size: 30 }).line(100, 1030, 310).text(100, 360, "The number of loans rose by four per cent this year.").text(100, 520, "2. Events", { size: 30 }).line(100, 1030, 530).text(100, 580, "There were more visitors than in the year before.");
    expect(brief(p.find("GB"))).toEqual([]);
  });

  it("the empty cells of an invoice", () => {
    const p = new Paper().text(400, 120, "Invoice 2026-118", { size: 36 });
    const xs = [100, 480, 640, 830, 1030];
    [["Description", "Qty", "Price", "Amount"], ["Desk lamp", "2", "19.00", "38.00"], ["Delivery", "", "", "6.50"], ["Total", "", "", "44.50"]].forEach((r, i) => r.forEach((c, n) => { p.box(xs[n]!, 300 + 60 * i, xs[n + 1]! + 2, 362 + 60 * i); if (c) p.text(xs[n]! + 14, 340 + 60 * i, c); }));
    expect(brief(p.find("GB"))).toEqual([]);
  });

  it("the room between the columns of a list", () => {
    const p = new Paper().text(400, 120, "Acceptable documents", { size: 36 }).box(100, 200, 500, 900).box(500, 200, 540, 900).box(540, 200, 940, 900);
    ["Passport", "Residence card", "Identity card", "Birth certificate"].forEach((w, i) => p.text(120, 300 + 60 * i, w).text(560, 300 + 60 * i, w));
    expect(brief(p.find("US")).filter((l) => /Passport$/.test(l))).toEqual([]);
  });

  it("a menu: dots lead from the dish to its price", () => {
    const p = new Paper().text(450, 120, "Carte", { size: 40 });
    ["Soupe", "Salade", "Quiche", "Tarte"].forEach((d, i) => { p.text(100, 300 + 70 * i, d).text(960, 300 + 70 * i, "8,50 €"); for (let x = 200; x < 940; x += 9) p.fill(x, 297 + 70 * i, x + 3, 300 + 70 * i); });
    expect(brief(p.find("FR"))).toEqual([]);
  });
});

describe("fields of a PDF", () => {
  const form = () => new Paper().text(400, 120, "Registration", { size: 40 }).text(100, 300, "Last name").text(100, 380, "First name").text(600, 380, "Phone");

  it("take their names from the print beside them, and the page keeps what the file has no field for", () => {
    const p = form().text(100, 700, "Signature:").line(240, 700, 704);
    const fields: PdfField[] = [
      { name: "f1_01[0]", kind: "text", places: [p.at(250, 275, 560, 310)] },
      { name: "f1_02[0]", kind: "text", label: "Text2", maxLength: 30, places: [p.at(250, 355, 560, 390)] },
      { name: "f1_03[0]", kind: "text", places: [p.at(690, 355, 1000, 390)] },
    ];
    const list = p.find("US", fields);
    expect(brief(list)).toEqual(["cell: Last name", "cell: First name", "cell: Phone", "signature: Signature"]);
    expect(list.map((b) => b.name)).toEqual(["p1x1", "p1x2", "p1x3", "p1f4"]);
    expect(list.map((b) => b.field)).toEqual(["f1_01[0]", "f1_02[0]", "f1_03[0]", undefined]);
    expect(list[1]!.maxLength).toBe(30);
    const card = { relation: "self" as const, values: [{ key: "fullName" as const, value: "Anna Miller" }, { key: "phone" as const, value: "415 555 0134" }] };
    expect(fillFromCard(list, card, { region: "US", locale: "en" }).map((f) => f.value)).toEqual(["Miller", "Anna", "415 555 0134", null]);
  });

  it("what stands in a field already is its answer, not a word of the form", () => {
    const p = form().text(100, 460, "Employer").text(256, 460, "Blue Harbor Health");
    const list = p.find("US", [{ name: "f1_31[0]", kind: "text", value: "Blue Harbor Health", places: [p.at(250, 435, 700, 470)] }, { name: "f1_32[0]", kind: "text", places: [p.at(250, 480, 700, 515)] }]);
    expect(brief(list).slice(0, 1)).toEqual(["cell: Employer"]);
    expect(list[1]!.label ?? "").not.toContain("Blue Harbor");
  });

  it("print above a field, and a file that says more than the page", () => {
    const p = new Paper().text(400, 100, "Leave of absence", { size: 40 }).text(100, 300, "Name").text(600, 300, "Name");
    const list = p.find("US", [
      { name: "a", kind: "text", label: "Your name", places: [p.at(100, 310, 500, 345)] },
      { name: "b", kind: "text", label: "Name of your emergency contact", places: [p.at(600, 310, 1000, 345)] },
    ]);
    expect(list.map((b) => b.label)).toEqual(["Name", "Name of your emergency contact"]);
    expect(fillFromCard(list, { relation: "self", values: [{ key: "fullName", value: "Anna Miller" }] }, { region: "US", locale: "en" }).map((f) => f.value)).toEqual(["Anna Miller", null]);
  });

  it("the year, the month and the day of a date in a field each", () => {
    const p = new Paper().text(400, 120, "入會申請書", { size: 40 }).text(100, 300, "出生日期：").text(330, 300, "年").text(430, 300, "月").text(530, 300, "日");
    const list = p.find("TW", [
      { name: "y", kind: "text", places: [p.at(230, 275, 325, 305)] },
      { name: "m", kind: "text", places: [p.at(360, 275, 425, 305)] },
      { name: "d", kind: "text", places: [p.at(460, 275, 525, 305)] },
    ]);
    expect(list.map((b) => b.label)).toEqual(["出生日期 年", "出生日期 月", "出生日期 日"]);
    expect(fillFromCard(list, { relation: "self", values: [{ key: "birthDate", value: "1990-05-07" }] }, { region: "TW", locale: "zh-Hant" }).map((f) => f.value)).toEqual(["1990", "5", "7"]);
  });

  it("the buttons of one question are boxes of one group", () => {
    const p = new Paper().text(400, 120, "Anmeldung", { size: 40 }).text(100, 300, "Geschlecht:").box(300, 278, 322, 300).text(330, 300, "männlich").box(500, 278, 522, 300).text(530, 300, "weiblich");
    const list = p.find("DE", [{ name: "Gruppe1", kind: "radio", options: ["0", "1"], places: [p.at(300, 278, 322, 300, "0"), p.at(500, 278, 522, 300, "1")] }]);
    expect(brief(list)).toEqual(["checkbox: Geschlecht / männlich", "checkbox: Geschlecht / weiblich"]);
    expect(list.map((b) => [b.field, b.option, b.group])).toEqual([["Gruppe1", "0", "p1x1"], ["Gruppe1", "1", "p1x1"]]);
    expect(fillFromCard(list, { relation: "self", values: [{ key: "sex", value: "F" }] }, { region: "DE", locale: "de" }).map((f) => f.value)).toEqual([null, true]);
  });

  it("lists keep their options, repeated fields are known as such, locked ones are left out with the line under them", () => {
    const p = form().text(100, 460, "Total:").line(240, 560, 464);
    const list = p.find("US", [
      { name: "Name", kind: "text", places: [p.at(250, 275, 560, 310), p.at(700, 100, 1000, 130)] },
      { name: "State", kind: "dropdown", options: ["CA", "NY"], places: [p.at(250, 355, 560, 390)] },
      { name: "Sum", kind: "text", readOnly: true, places: [p.at(240, 435, 560, 466)] },
      { name: "Send", kind: "button", places: [p.at(100, 900, 300, 940)] },
    ]);
    expect(list.map((b) => [b.name, b.kind, b.again ?? false])).toEqual([["p1x1-1", "text", true], ["p1x1", "text", false], ["p1x2", "dropdown", false]]);
    expect(list[2]!.options).toEqual(["CA", "NY"]);
  });

  it("a page nobody can read still has its fields, by the names the file gives them", () => {
    const p = new Paper();
    const list = p.find("US", [{ name: "x", kind: "text", label: "Date of birth", places: [p.at(250, 275, 560, 310)] }, { name: "id", kind: "text", maxLength: 8, cells: true, places: [p.at(250, 400, 560, 440)] }]);
    expect(list.map((b) => b.label)).toEqual(["Date of birth", undefined]);
    expect(list[1]).toMatchObject({ look: "cells", cells: true, maxLength: 8 });
    expect(list[1]!.parts[0]!.cells).toBe(8);
  });
  it("a file with fields has one for every blank: beside them only the place to sign is left, with its date", () => {
    const p = form().text(100, 700, "Signature:").line(240, 700, 704).text(740, 700, "Date:").line(820, 1030, 704).text(100, 800, "Step 3:").line(200, 700, 804).text(100, 900, "Date received:").line(300, 700, 904).box(100, 960, 122, 982).text(130, 982, "Yes");
    const fields = ["a", "b", "c"].map((name, i): PdfField => ({ name, kind: "text", places: [[p.at(250, 275, 560, 310)], [p.at(250, 355, 560, 390)], [p.at(690, 355, 1000, 390)]][i]! }));
    expect(brief(p.find("US", fields))).toEqual(["cell: Last name", "cell: First name", "cell: Phone", "signature: Signature", "line: Date"]);
    // A sentence about signing is no place to do it.
    const q = form().text(100, 700, "Generally it can be signed by").line(470, 900, 704);
    expect(brief(q.find("US", fields))).toEqual(["cell: Last name", "cell: First name", "cell: Phone"]);
    // One or two of them (somebody added a place to sign) say nothing about the rest.
    expect(brief(p.find("US", fields.slice(0, 1)))).toContain("line: Date received");
  });

  it("the pages behind it are read as instructions, unless another form was put there", () => {
    const elsewhere = ["a", "b", "c"].map((name): PdfField => ({ name, kind: "text", places: [{ page: 2, box: [0.1, 0.1, 0.3, 0.12] }] }));
    const text = new Paper().text(400, 120, "Instructions", { size: 40 }).text(100, 300, "Name of your employer:").line(390, 900, 304).text(100, 380, "Address:").line(230, 900, 384);
    expect(brief(text.find("US"))).toHaveLength(2);
    expect(brief(text.find("US", elsewhere))).toEqual([]);
    const other = new Paper().text(400, 120, "Registration", { size: 40 });
    ["Last name", "First name", "Date of birth", "Phone", "Address"].forEach((w, i) => other.text(100, 300 + 80 * i, `${w}:`).line(115 + 14 * w.length, 900, 304 + 80 * i));
    expect(brief(other.find("US", elsewhere))).toHaveLength(5);
  });

  it("print above a field that runs over several lines asks with its first sentence", () => {
    const p = new Paper().text(400, 100, "Request", { size: 30 })
      .text(100, 300, "1  Name of entity/individual. An entry is required. (For a sole proprietor, enter the owner's name on line 1, and the", { size: 14 }).text(118, 318, "entity's name on line 2.)", { size: 14 })
      .text(100, 420, "2a. Current address (number, street, and apt. or suite no.). See instructions.", { size: 14 })
      .text(100, 520, "Your details", { size: 14 }).text(100, 540, "Phone", { size: 14 });
    for (let i = 0; i < 6; i++) p.text(100, 900 + 24 * i, "Please print clearly in ink and answer all questions of this page", { size: 14 });
    const list = p.find("US", [324, 426, 546].map((y, i) => ({ name: `f1_0${i}[0]`, kind: "text", places: [p.at(100, y, 1000, y + 28)] })));
    expect(list.map((b) => b.label)).toEqual(["Name of entity/individual", "Current address (number, street, and apt. or suite no.)", "Phone"]);
  });

  it("words that lead to several fields or run on in the next line are the label of none of them", () => {
    const p = new Paper().text(400, 100, "Request", { size: 40 }).box(80, 280, 230, 520).text(100, 390, "Sign").text(100, 420, "Here");
    [["Phone number", 360], ["Title", 440], ["Printed name", 520]].forEach(([w, y]) => p.text(250, Number(y) - 50, String(w), { size: 18 }));
    const list = p.find("US", [310, 390, 470].map((y, i) => ({ name: `f${i}`, kind: "text", ...(i === 0 ? { label: "Sign Here. Phone number of the taxpayer" } : {}), places: [p.at(250, y + 6, 1000, y + 32)] })));
    expect(list.map((b) => [b.kind, b.label])).toEqual([["text", "Phone number"], ["text", "Title"], ["text", "Printed name"]]);

    const t = new Paper().text(400, 100, "Request", { size: 40 }).text(130, 512, "Sign", { size: 16 }).text(130, 530, "Here", { size: 16 }).text(180, 538, "Title (if the taxpayer on line 1a is a corporation, a partnership, an estate, or a trust)", { size: 14 });
    expect(t.find("US", [{ name: "f", kind: "text", places: [t.at(180, 490, 1000, 520)] }]).map((b) => [b.kind, b.label])).toEqual([["text", "Title (if the taxpayer on line 1a is a corporation, a partnership, an estate, or a trust)"]]);

    // What stands below the line for the signature is said of that line, not of the field under it.
    const u = new Paper().text(400, 100, "Request", { size: 40 }).line(180, 640, 480).text(180, 500, "Signature (see instructions)", { size: 14 }).line(680, 1000, 480).text(680, 500, "Date", { size: 14 }).text(180, 550, "Title", { size: 14 });
    for (let i = 0; i < 6; i++) u.text(100, 900 + 24 * i, "Please print clearly in ink and answer all questions of this page", { size: 14 });
    expect(u.find("US", [{ name: "f", kind: "text", places: [u.at(180, 506, 1000, 532)] }]).filter((b) => b.field).map((b) => [b.kind, b.label])).toEqual([["text", "Title"]]);

    const h = new Paper().text(400, 100, "Request", { size: 40 }).text(130, 512, "Sign", { size: 16 });
    expect(h.find("US", [{ name: "f", kind: "text", label: "Title (if the taxpayer is an estate or trust)", places: [h.at(180, 490, 1000, 520)] }]).map((b) => [b.kind, b.label])).toEqual([["text", "Title (if the taxpayer is an estate or trust)"]]);

    const q = new Paper().text(400, 100, "Request", { size: 40 });
    ["If the account is in more than one name read this. See also What Name and", "Number To Give the Requester for more on whose number you have to enter"].forEach((w, i) => q.text(60, 300 + 20 * i, w, { size: 16 }));
    q.text(720, 270, "Employer identification number", { size: 16 });
    expect(q.find("US", [{ name: "f1_14[0]", kind: "text", places: [q.at(720, 280, 1000, 312)] }])[0]!.label).toBe("Employer identification number");
  });

  it("a remark in brackets and the middle of a sentence are no headings", () => {
    const p = new Paper().text(400, 100, "Request", { size: 40 }).text(100, 240, "About you").text(100, 270, "(Applies to accounts maintained", { size: 20 }).text(100, 380, "or", { size: 20 });
    const list = p.text(100, 330, "Phone").text(100, 460, "Address").find("US", [{ name: "a", kind: "text", places: [p.at(250, 305, 560, 335)] }, { name: "b", kind: "text", places: [p.at(250, 435, 560, 465)] }]);
    expect(list.map((b) => b.section)).toEqual(["About you", "About you"]);
  });

  it("fields without a word beside them or for them go by their own name, if a person gave it", () => {
    const names = ["form.given_name[0]", "topmostSubform[0].Page1[0].txtLastName[0]", "Text12", "f1_02[0]", "undefined_3", "電話"];
    const p = new Paper().text(400, 120, "Registration", { size: 40 });
    const list = p.find("US", names.map((name, i) => ({ name, kind: "text", places: [p.at(250, 275 + 120 * i, 560, 310 + 120 * i)] })));
    expect(list.map((b) => b.label ?? null)).toEqual(["given name", "Last Name", null, null, null, "電話"]);
  });
});
