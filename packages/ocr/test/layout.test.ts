import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { type Bounds, type DocBlock, type DocPage, documentText, layoutPage, type RgbaImage, type TableBlock, tableGrid, type TextLine, textWidth } from "../src/index.ts";
import { quadOf } from "../src/geometry.ts";
import { analyse, type Analysis } from "../src/layout/pixels.ts";
import { findRules } from "../src/layout/rules.ts";
import * as helpers from "./helpers.ts";

const text = (p: DocPage) => p.blocks.flatMap((b) => (b.type === "text" ? [[b.role, b.text]] : []));
const tableOf = (p: DocPage): TableBlock => {
  const t = p.blocks.find((b): b is TableBlock => b.type === "table");
  if (!t) throw new Error(`no table in ${JSON.stringify(p.blocks.map((b: DocBlock) => b.type))}`);
  return t;
};
const layout = (lines: TextLine[], width = 1240, height = 1754, pixels?: RgbaImage): DocPage => layoutPage({ page: 1, width, height, lines, ...(pixels ? { pixels } : {}) });

/** A line as the detector gives it: the box is a third higher than the type. */
function line(content: string, x: number, y: number, size = 24): TextLine {
  const l = helpers.line(content, x, y, size);
  const [x0, y0, x1, y1] = l.bounds;
  const bounds: TextLine["bounds"] = [x0, y0 - 0.15 * size, x1, y1 + 0.15 * size];
  return { ...l, bounds, quad: quadOf(bounds) };
}

/** Lines of one paragraph below each other. */
const wrapped = (rows: string[], x: number, y: number, size = 24, pitch = 1.5): TextLine[] => rows.map((t, i) => line(t, x, y + i * size * pitch, size));

/** Sets a text in lines of the given width. */
function set(content: string, x: number, y: number, width: number, size = 24): TextLine[] {
  const rows = [""];
  for (const word of content.split(" ")) {
    const longer = `${rows[rows.length - 1]} ${word}`.trim();
    if (textWidth(longer, { family: "sans", bold: false }) * size > width) rows.push(word);
    else rows[rows.length - 1] = longer;
  }
  return wrapped(rows, x, y, size);
}

describe("layoutPage", () => {
  it("joins wrapped lines: hyphenated words, Latin with a blank, Chinese without", () => {
    const p = layout([
      ...wrapped(["The agreement begins on the first day of the month and is con-", "tinued by either party until notice is given in writing by one of", "them."], 120, 200),
      ...wrapped(["甲方應於本合約簽訂後三十日內將款項全數匯入乙方指定之帳", "戶，逾期者每日加計千分之一之違約金。"], 120, 420),
    ]);
    expect(text(p)).toEqual([
      ["paragraph", "The agreement begins on the first day of the month and is continued by either party until notice is given in writing by one of them."],
      ["paragraph", "甲方應於本合約簽訂後三十日內將款項全數匯入乙方指定之帳戶，逾期者每日加計千分之一之違約金。"],
    ]);
    expect(p.languages).toEqual(expect.arrayContaining(["en", "zh-Hant"]));
  });

  it("reads columns one after the other below a common title", () => {
    const left = "Rain fell on the harbour all night and the boats stayed in. In the morning the wind turned and the first of them left before anybody was awake on the quay.";
    const right = "Prices at the market rose by a tenth in the same week. Fishmongers said that the supply would be back to normal once the weather had settled down for the season.";
    const p = layout([line("The Harbour Gazette", 380, 90, 52), ...set(left, 120, 240, 460), ...set(right, 660, 240, 460)]);
    expect(text(p).map(([role]) => role)).toEqual(["title", "paragraph", "paragraph"]);
    expect(text(p)[1]![1]).toBe(left);
    expect(text(p)[2]![1]).toBe(right);
    expect(p.blocks.slice(1).map((b) => (b.type === "text" ? [b.place.column, b.place.columns] : []))).toEqual([[0, 2], [1, 2]]);
  });

  it("keeps the wide labels of an identity card whole, and its lines apart", () => {
    // One line of the recognizer, its pieces set apart.
    const row = (y: number, pieces: [string, number][], size = 24): TextLine => {
      const at = pieces.flatMap(([t, x]) => Array.from(t).map((ch, i): [string, number, number] => [ch, x + i * size, x + (i + 1) * size]));
      const [x0, x1] = [at[0]![1], at[at.length - 1]![2]];
      const bounds: TextLine["bounds"] = [x0, y - 0.15 * size, x1, y + 1.15 * size];
      return { ...line("字", x0, y, size), text: at.map(([ch]) => ch).join(""), bounds, quad: quadOf(bounds), spans: at.flatMap(([, a, b]) => [(a - x0) / (x1 - x0), (b - x0) / (x1 - x0)]), scores: at.map(() => 0.99) };
    };
    const p = layout([row(100, [["性", 100], ["别", 140], ["男", 190], ["民", 250], ["族", 290], ["汉", 330]]), row(150, [["出", 100], ["生", 140], ["一九四九年十二月", 190]]), row(200, [["住", 100], ["址", 140], ["北京市东城区范例路十二号", 190]])]);
    expect(p.blocks.map((b) => b.type)).not.toContain("table");
    expect(documentText([p]).replace(/[ \t]/g, "").split(/\n+/)).toEqual(["性别男民族汉", "出生一九四九年十二月", "住址北京市东城区范例路十二号"]);
  });

  it("tells lists, page numbers and headings from text", () => {
    const p = layout([
      line("Safety", 120, 150, 34),
      ...wrapped(["Everybody who uses the workshop has read these rules before the first", "visit and keeps to them."], 120, 230),
      line("1. Wear glasses and closed shoes.", 120, 340, 24),
      line("2. Switch machines off after use.", 120, 380, 24),
      line("3. Report damage at once.", 120, 420, 24),
      line("3 / 12", 590, 1690, 20),
    ]);
    expect(text(p).map(([role]) => role)).toEqual([expect.stringMatching(/title|heading/), "paragraph", "list", "list", "list", "pageNumber"]);
    expect(p.blocks[3]).toMatchObject({ marker: "2.", text: "2. Switch machines off after use." });
    expect(documentText([p], { headersAndFooters: false })).not.toContain("3 / 12");
  });

  it("keeps the lines of a form and the clauses of a contract apart, though they all seem to reach the edge", () => {
    // None of these lines was wrapped: the paper goes on at their right.
    const form = ["Bailleur : M. Henri Modèle, 8 rue du Lac, Annecy", "Locataire : Mme Camille Dupont", "Adresse du logement : 14 bis rue de l'Exemple, Paris", "Date de prise d'effet : 01/02/2027", "Le locataire peut donner congé avec trois mois.", "Fait à Paris, le 10/12/2026"];
    expect(text(layout(wrapped(form, 100, 300, 24, 1.8))).map(([, t]) => t)).toEqual(form);
    const clauses = ["§ 1 Mietsache: Vermietet wird die Wohnung Musterallee 17, zweites Obergeschoss links, in Beispielhausen.", "§ 2 Mietzeit: Das Mietverhältnis beginnt am 01.02.2027.", "§ 3 Miete: Die Grundmiete beträgt monatlich 780,00 €, die Vorauszahlung auf die Nebenkosten 150,00 €."];
    expect(text(layout(wrapped(clauses, 100, 300, 24, 1.8))).map(([, t]) => t)).toEqual(clauses);
  });

  it("tells paragraphs by their distance, and keeps text that is set wide in one", () => {
    const first = ["Either party may end this Agreement by giving the other two months’ notice.", "The deposit is returned to the Tenant within fourteen days of the last day.", "Rent is due on the first day of every month, and a late fee of two percent of", "the rent is added after the fifth day.", "Pets need the consent of the Landlord."];
    const at = [0, 45, 90, 122, 167];
    const lines = first.map((t, i) => line(t, 100, 300 + at[i]!, 24));
    expect(text(layout(lines)).map(([, t]) => t)).toEqual([first[0], first[1], `${first[2]} ${first[3]}`, first[4]]);
    // A letterhead in close lines, and below it a text in wide ones.
    const wide = set("The garden behind the house may be used by everybody who lives here, as long as the gate is closed at night and the tools are back in the shed. Whoever sees that something is broken tells the caretaker, who has it mended in the same week.", 100, 520, 900);
    const spread = wide.map((l, i) => line(l.text, 100, 520 + 52 * i));
    const p = layout([line("Lakeside House", 100, 300), line("12 Sample Lane", 100, 332), line("Springfield", 100, 364), ...spread]);
    expect(text(p).at(-1)![1]).toBe(wide.map((l) => l.text).join(" "));
  });

  it("gives an address, a telephone number and a slogan on a receipt lines of their own", () => {
    const middle = (t: string, y: number) => line(t, 240 - (textWidth(t, { family: "sans", bold: false }) * 22) / 2, y, 22);
    const p = layout([middle("GREENLEAF MARKET #0417", 40), middle("1200 Demo Ave, Springfield, IL 62701", 70), middle("(217) 555-0142", 100), middle("THANK YOU FOR SHOPPING WITH US", 400), middle("Returns accepted within 30 days with receipt", 430)], 480, 700);
    expect(text(p).map(([, t]) => t)).toEqual(["GREENLEAF MARKET #0417", "1200 Demo Ave, Springfield, IL 62701", "(217) 555-0142", "THANK YOU FOR SHOPPING WITH US", "Returns accepted within 30 days with receipt"]);
  });

  it("knows a title in the middle of the page, however short the lines below it are", () => {
    const wide = (t: string, size: number) => textWidth(t, { family: "sans", bold: false }) * size;
    const middle = (t: string, y: number, size: number) => line(t, (1240 - wide(t, size)) / 2, y, size);
    const align = (p: DocPage) => p.blocks.flatMap((b) => (b.type === "text" && b.role !== "paragraph" ? [[b.role, b.align]] : []));
    const short = wrapped(["Bailleur : M. Henri Modèle", "Durée du bail : 3 ans", "Loyer mensuel : 690,00 €", "Charges mensuelles : 45,00 €"], 100, 420, 24, 2.4);
    expect(align(layout([middle("CONTRAT DE LOCATION", 200, 48), middle("Logement vide à usage d'habitation", 300, 34), ...short]))).toEqual([["title", "center"], ["heading", "center"]]);
    // One that begins where the text begins is not, though it ends as far from the edge.
    const long = "Logement vide à usage d'habitation et ses dépendances";
    expect(align(layout([line(long, 100, 200, 1040 / wide(long, 1)), ...short]))).toEqual([["title", "left"]]);
  });

  it("makes no heading of a letterhead, an address, an amount or whom the bill is for", () => {
    const body = wrapped(["Labour and material for the repair of the kitchen sink, with a warranty", "of one year on the parts that were replaced during the visit in November."], 120, 640);
    const p = layout([
      line("Riverbend Plumbing LLC", 120, 90, 32), line("INVOICE", 820, 90, 44), line("Invoice Number: RP-2026-0417", 820, 170, 30),
      line("Bill To", 120, 240, 30), line("Mr. Marcus Target", 120, 330, 30), line("45 Orchard Street", 120, 366, 30), line("Cedar Falls, IA 50613", 120, 402, 30),
      line("Work done", 120, 560, 32), ...body, line("Total due: $1,286.50", 120, 800, 36),
    ]);
    expect(text(p).filter(([role]) => role === "title" || role === "heading").map(([, t]) => t)).toEqual(["INVOICE", "Work done"]);
    // They keep their size.
    expect(p.blocks.find((b) => b.type === "text" && b.text.startsWith("Total due"))).toMatchObject({ role: "paragraph" });
  });

  it("finds a table without lines from its columns, and keeps amounts in their rows", () => {
    const rows = [["Item", "Qty", "Price", "Amount"], ["Oak chair", "12", "480.00", "5,760.00"], ["Folding table", "1", "1,250.00", "1,250.00"], ["Delivery", "1", "300.00", "300.00"], ["Cushion, blue", "24", "35.50", "852.00"]];
    const right = [0, 620, 820, 1080];
    const lines = rows.flatMap((r, i) => r.map((t, c) => {
      const l = line(t, 0, 300 + i * 44, 24);
      return c ? line(t, right[c]! - l.bounds[2], 300 + i * 44, 24) : line(t, 140, 300 + i * 44, 24);
    }));
    const t = tableOf(layout(lines));
    expect(tableGrid(t)).toEqual(rows);
    expect(t).toMatchObject({ rows: 5, columns: 4, ruling: "none", headerRows: 1 });
    expect(t.cells.filter((c) => c.column === 3 && c.row).map((c) => c.align)).toEqual(["right", "right", "right", "right"]);
  });

  it("builds a ruled table from its printed lines: merged cells, empty cells, two lines in one cell", () => {
    const [xs, ys] = [[100, 300, 600, 900, 1140], [200, 260, 320, 420]];
    const page = blank(1240, 900);
    const has = (x0: number, y0: number, x1: number, y1: number) => fillRect(page, x0, y0, x1, y1, [20, 20, 20]);
    ys.forEach((y) => has(xs[0]!, y, xs[4]! + 3, y + 3));
    // The first row is one cell over columns 2 to 4; in the last row the first cell carries on from above.
    has(100, 200, 103, 423), has(1140, 200, 1143, 423), has(300, 200, 303, 423), has(600, 260, 603, 423), has(900, 260, 903, 423);
    const lines = [line("姓名", 120, 216, 26), line("課程與成績", 640, 216, 26), line("測試甲", 120, 276, 26), line("數學", 320, 276, 26), line("物理", 620, 276, 26), line("95", 920, 276, 26), line("備註", 120, 356, 26), line("第一行說明文字", 320, 332, 26), line("第二行", 320, 372, 26)];
    lines.forEach((l) => ink(page, l));
    const t = tableOf(layout(lines, 1240, 900, page));
    expect([t.rows, t.columns, t.ruling]).toEqual([3, 4, "full"]);
    expect(t.cells.find((c) => c.text === "課程與成績")).toMatchObject({ row: 0, column: 1, columnSpan: 3, align: "center" });
    expect(tableGrid(t)).toEqual([["姓名", "課程與成績", "", ""], ["測試甲", "數學", "物理", "95"], ["備註", expect.stringMatching(/^第一行說明文字\n?第二行$/), "", ""]]);
    // Every position is covered exactly once.
    expect(t.cells.reduce((n, c) => n + c.rowSpan * c.columnSpan, 0)).toBe(12);
    // Edges are where the lines are.
    t.columnEdges.forEach((x, i) => expect(Math.abs(x - xs[i]! - 1.5)).toBeLessThan(3));
    t.rowEdges.forEach((y, i) => expect(Math.abs(y - ys[i]! - 1.5)).toBeLessThan(3));
  });

  it("gives each of the goods its row in a form whose boxes are parted elsewhere, and no border runs through a number", () => {
    const h = (y: number, x0 = 60, x1 = 1180) => ({ x0, y0: y, x1, y1: y, width: 2 });
    const v = (x: number, y0: number, y1: number) => ({ x0: x, y0, x1: x, y1, width: 2 });
    const unit = helpers.line("项套箱", 0, 0);
    const p = layoutPage({
      page: 1, width: 1240, height: 1754,
      rules: [
        h(200), h(300), h(350), h(560), h(610), v(60, 200, 610), v(1180, 200, 610),
        // The box above is parted at 120 and 700, the goods below at 500, 600, 700, 900.
        v(120, 200, 300), v(700, 200, 300), ...[500, 600, 700, 900].map((x) => v(x, 300, 560)),
        // The rim of a stamp goes on where the last border ends.
        v(900, 556, 606),
      ],
      lines: [
        line("买方", 66, 236), line("名称：样本测试有限公司", 140, 236), line("备注", 710, 236),
        line("货物名称", 80, 312), line("单位", 510, 312), line("数量", 610, 312), line("金额", 710, 312), line("税额", 910, 312),
        line("扫描系统运维", 80, 370), line("文档识别模块", 80, 430), line("测试用复印纸", 80, 490),
        { ...unit, vertical: true, bounds: [530, 366, 554, 518], quad: quadOf([530, 366, 554, 518]), spans: [0, 0.18, 0.4, 0.58, 0.8, 1] },
        ...["1", "2", "12"].map((t, i) => line(t, 610, 370 + 60 * i)), ...["60000.00", "30000.00", "2160.00"].map((t, i) => line(t, 710, 370 + 60 * i)), ...["3600.00", "3900.00", "280.80"].map((t, i) => line(t, 910, 370 + 60 * i)),
        line("价税合计", 80, 572), line("¥99940.80", 850, 572),
      ],
    });
    expect(tableGrid(tableOf(p)).map((r) => r.filter(Boolean))).toEqual([
      ["买方", "名称：样本测试有限公司", "备注"], ["货物名称", "单位", "数量", "金额", "税额"],
      ["扫描系统运维", "项", "1", "60000.00", "3600.00"], ["文档识别模块", "套", "2", "30000.00", "3900.00"], ["测试用复印纸", "箱", "12", "2160.00", "280.80"],
      ["价税合计 ¥99940.80"],
    ]);
  });

  it("measures the type size although the feet of letters line up like a printed line", () => {
    const page = blank(1240, 900);
    const l = line("離開座位超過三十分鐘的請帶走個人物品", 120, 300, 30);
    // Heads of some letters and feet of others make chains with small holes, as in 座位超過.
    Array.from(l.text).forEach((_, i) => {
      const [x, y] = [120 + i * 30, 301];
      const bar = i > 2 && i < 10 ? y + 25 : i >= 10 && i < 17 ? y : y + 8 + (i % 3) * 5;
      fillRect(page, x + 2, bar, x + 29, bar + 3, [20, 20, 20]);
      fillRect(page, x + 14, y, x + 17, y + 28, [20, 20, 20]);
    });
    const [b] = layout([l], 1240, 900, page).blocks;
    expect(b).toMatchObject({ type: "text", text: l.text });
    expect(b!.type === "text" && b!.style.size).toBeGreaterThan(28.5);
    expect(b!.type === "text" && b!.style.size).toBeLessThan(31.5);
  });

  it("does not take the feet of Thai letters for a printed line", () => {
    // One line of a letter, 510 × 32 px in eight greys. Its first strokes lean, and far from them the row they begin is out of the text.
    const gray = Uint8Array.from(inflateRawSync(Buffer.from(THAI_LINE, "base64")), (v) => Math.round((v * 255) / 7));
    const strip: Analysis = { width: 510, height: 32, k: 1, gray, rgba: new Uint8ClampedArray(), colorWidth: 0, colorHeight: 0, paper: new Uint8Array(3 * 23).fill(255), tilesX: 23, tilesY: 3, onWhite: null };
    const rows = (text: Bounds[]) => findRules(strip, 28, text).h.length;
    expect(rows([[15, 0, 504, 24]])).toBe(0);
    expect(rows([])).toBeGreaterThan(0);
  });

  it("does not keep a dotted line that is only as long as the letters it runs through", () => {
    const l = line("依據第八次區分所有權人會議決議辦理", 120, 300, 30);
    const kept = (y: number, x1: number) => {
      const page = blank(1240, 900);
      for (let x = 160; x < x1; x += 12) fillRect(page, x, y - 1, x + 7, y + 1, [20, 20, 20]);
      return layoutPage({ page: 1, width: 1240, height: 900, lines: [l], rules: [{ x0: 160, y0: y, x1, y1: y, width: 2 }], pixels: page }).rules;
    };
    expect(kept(299, 460)).toBeUndefined();
    expect(kept(299, 1100)).toMatchObject([{ dashed: true }]);
    expect(kept(342, 460)).toMatchObject([{ dashed: true }]);
  });

  it("keeps text that nobody here reads as a picture, and draws no lines through it", () => {
    const page = blank(1240, 900);
    // Three lines of letters with feet, a rule above them, and a number beside them that was read.
    const rows: Bounds[] = [300, 350, 400].map((y): Bounds => [120, y, 700, y + 30]);
    for (const [x0, y0, x1, y1] of rows) for (let x = x0; x < x1 - 8; x += 12) {
      fillRect(page, x, y0 + 4, x + 3, y1 - 3, [20, 20, 20]);
      fillRect(page, x, y1 - 5, x + 10, y1 - 2, [20, 20, 20]);
    }
    fillRect(page, 120, 280, 1100, 282, [20, 20, 20]);
    const price = line("5,960", 900, 352, 26);
    ink(page, price);
    const read = (unread?: Bounds[]) => layoutPage({ page: 1, width: 1240, height: 900, lines: [price], pixels: page, ...(unread ? { unread } : {}) });
    expect(read().rules!.length).toBeGreaterThan(1);
    const p = read(rows);
    expect(p.rules).toMatchObject([{ x0: expect.closeTo(120, -1), x1: expect.closeTo(1100, -1) }]);
    expect(p.blocks.map((b) => [b.type, b.box.map(Math.round), b.type === "text" ? b.text : ""])).toEqual([["figure", [120, 300, 700, 430], ""], ["text", expect.anything(), "5,960"]]);
    expect(layoutPage({ page: 1, width: 1240, height: 900, lines: [price], unread: rows }).blocks.map((b) => b.type)).toEqual(["text"]);
  });

  it("keeps a paragraph together when one of its lines measures bold or stretched, and a bold title apart", () => {
    const styled = (l: TextLine, size: number, bold: boolean): TextLine => ({ ...l, style: { size, bold, family: "serif" } });
    const rows = wrapped(["市場負責人介紹，這次改造共投入資金三百二十萬元，其中一半來自街道的專", "項經費，所有攤位統一安裝了電子秤，稱重資料即時顯示在螢幕上，顧客可", "以隨時核對。"], 120, 260);
    const p = layout([styled(line("市場重新開業", 120, 200), 24, true), styled(rows[0]!, 24, false), styled(rows[1]!, 27.5, true), styled(rows[2]!, 24, false)]);
    expect(text(p).map(([, t]) => t)).toEqual(["市場重新開業", rows.map((l) => l.text).join("")]);
  });

  it("finds the short borders between cells of one low row", () => {
    const page = blank(1240, 900);
    const has = (x0: number, y0: number, x1: number, y1: number) => fillRect(page, x0, y0, x1, y1, [60, 60, 60]);
    [200, 248, 296].forEach((y) => has(100, y, 1002, y + 2));
    [100, 250, 1000].forEach((x) => has(x, 200, x + 2, 298));
    // Only the first row has these two, and its text starts right behind them.
    [480, 640].forEach((x) => has(x, 200, x + 2, 250));
    const lines = [...["申請人", "範例員工", "員工編號", "E10234"].map((t, i) => line(t, [106, 256, 486, 646][i]!, 212, 25)), line("事由", 106, 260, 25), line("家庭旅遊", 256, 260, 25)];
    lines.forEach((l) => ink(page, l));
    expect(tableGrid(tableOf(layout(lines, 1240, 900, page)))).toEqual([["申請人", "範例員工", "員工編號", "E10234"], ["事由", "家庭旅遊", "", ""]]);
  });

  it("keeps two texts of one row in two cells although the box of the first reaches over the edge", () => {
    const rows = [["2026-05-06", "4,878.66", "消費"], ["2026-05-04", "3,944.26", "轉帳"], ["2026-05-03", "4,837.24", "消費"], ["2026-05-02", "4,925.92", "工資"]];
    const lines = rows.flatMap(([date, balance, kind], i) => {
      const y = 300 + i * 60;
      const number = line(balance!, 600 - textWidth(balance!, { family: "sans", bold: false }) * 24, y);
      if (i === 2) {
        const [x0, y0, , y1] = number.bounds;
        number.bounds = [x0, y0, 626, y1];
        number.quad = quadOf(number.bounds);
      }
      return [line(date!, 120, y), number, line(kind!, 622, y)];
    });
    expect(tableGrid(tableOf(layout(lines)))).toEqual(rows);
  });

  it("puts a misread comma right when the rest of the column shows what it was", () => {
    const column = [["項目", "長度", "金額"], ["甲", "0.125", "12,400"], ["乙", "0.250", "3,150"], ["丙", "1.500", "88.318"], ["丁", "2.125", "1,075"], ["戊", "0.750", "26,900"]];
    const lines = column.flatMap((row, i) => row.map((t, c) => line(t, c === 2 ? 900 - textWidth(t, { family: "sans", bold: false }) * 24 : [120, 480][c]!, 300 + i * 60)));
    const t = tableOf(layout(lines));
    expect(tableGrid(t).map((r) => r[2])).toEqual(["金額", "12,400", "3,150", "88,318", "1,075", "26,900"]);
    expect(tableGrid(t).map((r) => r[1])).toEqual(column.map((r) => r[1]));
    expect(t.cells.find((c) => c.text === "88,318")!.confidence).toBeLessThanOrEqual(0.75);
    // The text of a PDF is exact, whatever it says.
    const exact = tableOf(layout(lines.map((l) => ({ ...l, style: { size: 24, bold: false, family: "sans" as const } }))));
    expect(tableGrid(exact).map((r) => r[2])).toContain("88.318");
  });

  it("keeps a red stamp out of the text it covers", () => {
    const page = blank(1240, 900);
    const lines = [...wrapped(["本證明書由範例股份有限公司開立，僅供申請補助使用，影本無效，", "如有疑義請洽承辦人員。"], 120, 200), line("範例公司", 800, 460, 34)];
    lines.slice(0, 2).forEach((l) => ink(page, l));
    ring(page, 870, 477, 120, [205, 30, 30]);
    ink(page, lines[2]!, [205, 30, 30]);
    const p = layout(lines, 1240, 900, page);
    const stamp = p.blocks.find((b) => b.type === "stamp");
    expect(stamp).toMatchObject({ shape: "round", text: "範例公司" });
    expect(text(p).map(([, t]) => t).join("")).not.toContain("範例公司");
  });

  it("leaves the name around a seal to the seal, also where it was read without a doubt", () => {
    const bounds: Bounds = [700, 880, 940, 1000];
    const around: TextLine = { ...line("示範科技公司", 700, 900, 40), bounds, quad: quadOf(bounds), confidence: 1 };
    const p = layoutPage({ page: 1, width: 1240, height: 1754, lines: [line("茲證明王小明在本公司任職。", 120, 400, 40), around, line("2026年12月1日", 700, 1010, 40)], stamps: [{ box: [690, 870, 1010, 1190], color: [210, 40, 40], shape: "round" }] });
    expect(p.blocks.find((b) => b.type === "stamp")).toMatchObject({ text: "示範科技公司" });
    expect(text(p).map(([, t]) => t)).toEqual(["茲證明王小明在本公司任職。", "2026年12月1日"]);
  });

  it("finds a worn stamp whose ring has gaps, and takes no solid spot for one", () => {
    const page = blank(1240, 900);
    const lines = [...wrapped(["雙方各執一份，自蓋章之日起生效，未盡事宜由雙方協商解決。"], 120, 200), line("範例公司", 800, 460, 34)];
    ink(page, lines[0]!);
    // Pale ink that took on two thirds of the ring only.
    ring(page, 870, 477, 120, [226, 190, 186], (a) => a % 24 < 15);
    ink(page, lines[1]!, [214, 120, 116]);
    const stamps = () => layout(lines, 1240, 900, page).blocks.filter((b) => b.type === "stamp");
    expect(stamps()).toMatchObject([{ shape: "round", text: "範例公司" }]);
    // The tip of a finger, with its nail.
    const within = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1;
    for (let y = 600; y < 840; y++) for (let x = 200; x < 340; x++) if (within(x, y, 270, 720, 70, 120) && !within(x, y, 270, 690, 30, 38)) page.data.set([214, 120, 96, 255], (y * page.width + x) * 4);
    expect(stamps()).toHaveLength(1);
  });

  it("gives cells and headings the colour that is printed, not that of the paper or the lamp", () => {
    const head = [205, 218, 240];
    const [xs, ys] = [[100, 420, 780, 1140], [300, 360, 420, 480, 540]];
    const rows = [["品名", "數量", "金額"], ["掃描紙", "12", "2,160"], ["文件夾", "3", "480"], ["標籤", "40", "120"]];
    const make = (light: (u: number, v: number) => number[]) => {
      const page = blank(1240, 900);
      fillRect(page, xs[0]!, ys[0]!, xs[3]!, ys[1]!, head);
      ys.forEach((y) => fillRect(page, xs[0]!, y, xs[3]! + 2, y + 2, [40, 40, 40]));
      xs.forEach((x) => fillRect(page, x, ys[0]!, x + 2, ys[4]! + 2, [40, 40, 40]));
      const title = line("出貨單", 120, 120, 40);
      const lines = [title, ...rows.flatMap((r, i) => r.map((t, c) => line(t, xs[c]! + 20, ys[i]! + 16, 26)))];
      lines.forEach((l) => ink(page, l));
      for (let y = 0, o = 0; y < 900; y++) for (let x = 0; x < 1240; x++, o += 4) {
        const c = light(x / 1240, y / 900);
        for (let k = 0; k < 3; k++) page.data[o + k] = page.data[o + k]! * c[k]!;
      }
      const p = layout(lines, 1240, 900, page);
      return { cells: tableOf(p).cells, title: p.blocks.find((b) => b.type === "text")! };
    };
    for (const [name, light] of Object.entries({
      "white paper": () => [1, 1, 1],
      "pink paper": () => [0.97, 0.8, 0.82],
      "a warm lamp": (u: number, v: number) => [0.95 - 0.25 * u, 0.88 - 0.27 * u, 0.7 - 0.3 * u - 0.1 * v],
      "a window on the left, a lamp on the right": (u: number) => [0.72 + 0.23 * u, 0.8 + 0.02 * u, 0.95 - 0.35 * u],
    } satisfies Record<string, (u: number, v: number) => number[]>)) {
      const { cells, title } = make(light);
      expect(cells, name).toHaveLength(12);
      for (const c of cells) {
        if (c.row) expect(c.fill, `${name}: ${c.text}`).toBeUndefined();
        else c.fill!.forEach((v, k) => expect(Math.abs(v - head[k]!), `${name}: ${c.text} ${c.fill}`).toBeLessThan(9));
      }
      expect(title, name).not.toHaveProperty("fill");
    }
  });

  it("takes a blue frame inside a picture for a part of it, outside for a stamp", () => {
    const page = blank(1240, 1000);
    const lines = wrapped(["The chart shows how many boats left the harbour in each month of", "the year, and how many of them came back on the same day."], 120, 160);
    lines.forEach((l) => ink(page, l));
    for (let y = 320; y < 720; y++) for (let x = 200; x < 1000; x++) page.data.set([110 + ((x * 7 + y * 3) % 90), 130 + ((x + y * 5) % 70), 120 + ((x * 3 + y) % 80), 255], (y * page.width + x) * 4);
    const frame = (x: number, y: number) => {
      fillRect(page, x, y, x + 150, y + 70, [255, 255, 255]);
      for (const [x0, y0, x1, y1] of [[x, y, x + 150, y + 4], [x, y + 66, x + 150, y + 70], [x, y, x + 4, y + 70], [x + 146, y, x + 150, y + 70]] as const) fillRect(page, x0, y0, x1, y1, [40, 60, 200]);
    };
    frame(500, 480);
    const types = () => layout(lines, 1240, 1000, page).blocks.map((b) => b.type).filter((t) => t !== "text");
    expect(types()).toEqual(["figure"]);
    frame(900, 820);
    expect(types()).toEqual(["figure", "stamp"]);
  });

  it("takes the colour of a line from the part no stamp lies over", () => {
    const page = blank(1240, 900);
    const lines = [...wrapped(["雙方各執一份，自蓋章之日起生效，未盡事宜由雙方協商解決。"], 120, 200), line("甲方：範例設備租賃有限公司", 500, 460), line("乙方：樣本文化傳播有限公司", 120, 700)];
    lines.forEach((l) => ink(page, l, l === lines[2] ? [30, 60, 170] : undefined));
    // The seal covers most of the first party's name: its ink over the print is a very dark red.
    const seal = { x: 740, y: 474, r: 110 };
    for (let y = seal.y - 120; y < seal.y + 120; y++) for (let x = seal.x - 120; x < seal.x + 120; x++) {
      const d = Math.hypot(x - seal.x, y - seal.y);
      const o = (y * page.width + x) * 4;
      if (d < 50 || Math.abs(d - seal.r) < 6) page.data.set(page.data[o]! < 100 ? [105, 8, 8, 255] : [205, 30, 30, 255], o);
    }
    const p = layout(lines, 1240, 900, page);
    expect(p.blocks.some((b) => b.type === "stamp")).toBe(true);
    const colour = (t: string) => p.blocks.flatMap((b) => (b.type === "text" && b.text.includes(t) ? [b.style.color] : []));
    expect(colour("甲方")).toEqual([undefined]);
    expect(colour("乙方")[0]![2]).toBeGreaterThan(140);
  });

  /** A page with a ruled table of nine goods: its picture and its lines. */
  const goods = [["品名", "數量", "單價", "金額"], ...["變頻冷氣機", "電冰箱", "洗衣機", "除濕機", "吸塵器", "電熱水瓶", "微波爐", "檯燈"].map((name, i) => [name, String(i + 1), `${i + 2},400`, `${(i + 1) * (i + 2)},400`])];
  const priceList = (): { page: RgbaImage; lines: TextLine[] } => {
    const page = blank(1240, 1000);
    const xs = [100, 480, 640, 860, 1140];
    goods.forEach((_, i) => fillRect(page, xs[0]!, 240 + i * 60, xs[4]! + 2, 242 + i * 60, [30, 30, 30]));
    fillRect(page, xs[0]!, 240 + goods.length * 60, xs[4]! + 2, 242 + goods.length * 60, [30, 30, 30]);
    xs.forEach((x) => fillRect(page, x, 240, x + 2, 242 + goods.length * 60, [30, 30, 30]));
    const lines = [line("晴風家電股份有限公司 價目表", 330, 100, 40), ...goods.flatMap((r, i) => r.map((t, c) => line(t, xs[c]! + 16, 256 + i * 60, 26))), line("以上價格含稅，有效期限至本月底止，運費另計。", 100, 860, 26)];
    lines.forEach((l) => ink(page, l));
    return { page, lines };
  };

  it("bends the curl of the paper back: a table whose lines rise and fall stays one table", () => {
    const { page, lines } = priceList();
    // Lying on a table, a sheet from a pocket: up to 9 px (2 mm) from flat.
    const rise = (x: number) => 9 * Math.sin((2 * Math.PI * x) / 1240);
    const curled = blank(page.width, page.height);
    for (let x = 0; x < page.width; x++) for (let y = 0; y < page.height; y++) {
      const from = Math.min(page.height - 1, Math.max(0, Math.round(y - rise(x))));
      for (let c = 0; c < 3; c++) curled.data[(y * page.width + x) * 4 + c] = page.data[(from * page.width + x) * 4 + c]!;
    }
    const moved = lines.map((l): TextLine => {
      const quad = l.quad.map((p) => ({ x: p.x, y: p.y + rise(p.x) })) as unknown as TextLine["quad"];
      const ys = quad.map((p) => p.y);
      return { ...l, quad, bounds: [l.bounds[0], Math.min(...ys), l.bounds[2], Math.max(...ys)] };
    });
    const p = layout(moved, page.width, page.height, curled);
    expect(p.blocks.map((b) => b.type)).toEqual(["text", "table", "text"]);
    expect(tableGrid(tableOf(p))).toEqual(goods);
  });

  it("keeps the angle of a flat page whose rows stand at equal distances", () => {
    const { page } = priceList();
    const { frame } = analyse(page, page, false, 0);
    expect(Math.abs((frame.angle * 180) / Math.PI)).toBeLessThan(0.05);
    // Nothing to bend back.
    expect(frame.from({ x: 700, y: 500 }).y).toBeCloseTo(500, 0);
    expect(frame.from({ x: 200, y: 500 }).y).toBeCloseTo(500, 0);
  });

  it("puts a blank where one is printed, but none into the address of a site", () => {
    const page = blank(1240, 700);
    /** The letters from `at` on stand a little further to the right. */
    const apart = (content: string, y: number, at: number): TextLine => {
      const l = line(content, 120, y, 34);
      const [x0, y0, x1, y1] = l.bounds;
      const [wide, gap] = [x1 - x0, 15];
      const bounds: Bounds = [x0, y0, x1 + gap, y1];
      const moved = { ...l, bounds, quad: quadOf(bounds), spans: l.spans.map((s, i) => (s * wide + (i >= 2 * at ? gap : 0)) / (wide + gap)) };
      ink(page, moved);
      return moved;
    };
    const p = layout([apart("Thegarden behind the house", 120, 3), apart("www.demo-power.example", 400, 18)], 1240, 700, page);
    expect(text(p).map(([, t]) => t)).toEqual(["The garden behind the house", "www.demo-power.example"]);
  });

  it("does not run lines together that stand apart in one cell", () => {
    // A letterhead over two columns without printed lines.
    const p = layout([line("Granite State Bank", 120, 200), line("100 Example Plaza", 120, 236), line("Customer service", 120, 330), line("Statement", 760, 200), line("November 2026", 760, 236), line("Page 1 of 2", 760, 330), ...[0, 1, 2, 3].flatMap((i) => [line(`Deposit no. ${i + 1}`, 120, 420 + i * 40), line(`${i + 1},200.00`, 760, 420 + i * 40)])]);
    expect(documentText([p]).split(/[\n\t]+/)).toEqual(expect.arrayContaining(["Granite State Bank", "Customer service", "Statement"]));
  });

  it("sets vertical columns from right to left", () => {
    const column = (t: string, x: number, y: number, size = 40): TextLine => {
      const n = Array.from(t).length;
      const bounds: TextLine["bounds"] = [x - 0.15 * size, y, x + 1.15 * size, y + n * size];
      return { text: t, quad: quadOf(bounds), bounds, confidence: 0.98, vertical: true, spans: Array.from({ length: n }, (_, i) => [i / n, (i + 1) / n]).flat(), scores: new Array<number>(n).fill(0.98) };
    };
    const p = layout([column("夜裡下了一場大雨路上沒有行人只有遠處的燈還亮著他把", 600, 100), column("門關上然後坐下來寫信。", 530, 100), column("第一章", 740, 100, 56)], 900, 1300);
    expect(p.vertical).toBe(true);
    expect(text(p).map(([, t]) => t)).toEqual(["第一章", "夜裡下了一場大雨路上沒有行人只有遠處的燈還亮著他把門關上然後坐下來寫信。"]);
  });
});

function blank(width: number, height: number): RgbaImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
}

function fillRect(img: RgbaImage, x0: number, y0: number, x1: number, y1: number, [r, g, b]: number[]): void {
  for (let y = Math.round(y0); y < y1; y++) for (let x = Math.round(x0); x < x1; x++) img.data.set([r!, g!, b!, 255], (y * img.width + x) * 4);
}

/** Strokes in the place of a line's characters: something printed is there. */
function ink(img: RgbaImage, l: TextLine, color = [25, 25, 25]): void {
  const [x0, y0, x1, y1] = l.bounds;
  Array.from(l.text).forEach((_, i) => {
    const [a, b] = [x0 + l.spans[2 * i]! * (x1 - x0), x0 + l.spans[2 * i + 1]! * (x1 - x0)];
    const w = b - a;
    for (const f of [0.2, 0.7]) fillRect(img, a + f * w, y0 + 2, a + f * w + 3, y1 - 2, color);
    for (const f of [0.15, 0.5, 0.85]) fillRect(img, a + 0.12 * w, y0 + f * (y1 - y0), b - 0.12 * w, y0 + f * (y1 - y0) + 2, color);
  });
}

function ring(img: RgbaImage, cx: number, cy: number, radius: number, color: number[], there: (degrees: number) => boolean = () => true): void {
  for (let a = 0; a < 3600; a++) {
    if (!there(a / 10)) continue;
    const [s, c] = [Math.sin((a * Math.PI) / 1800), Math.cos((a * Math.PI) / 1800)];
    fillRect(img, cx + radius * c - 3, cy + radius * s - 3, cx + radius * c + 3, cy + radius * s + 3, color);
  }
}

const THAI_LINE = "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";
