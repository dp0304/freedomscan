import { describe, expect, it } from "vitest";
import { asDocument, cropBlock, documentTables, documentText, documentWords, lineWords, mergeDocuments, type RgbaImage, tableGrid, textUnits, toOcrPages, withTexts } from "../src/index.ts";
import { toFieldPages } from "../src/document.ts";
import { docPage, line } from "./helpers.ts";

describe("documents", () => {
  const titles = ["日期", "摘要", "金額"];
  const pages = [
    docPage(["# 對帳單", "範例有限公司　月結", [titles, ["9/1", "進貨", "1,200"], ["9/3", "退貨", "-200"]]], { page: 1, height: 420, languages: ["zh-Hant"] }),
    docPage([[titles, ["9/8", "進貨", "3,000"]], "以上金額如有不符請於七日內通知"], { page: 1, height: 420, languages: ["zh-Hant"] }),
  ];

  it("joins pages; a table that carries on is one table with its titles once", () => {
    const doc = mergeDocuments(pages);
    expect(doc.pages.map((p) => p.page)).toEqual([1, 2]);
    const second = doc.pages[1]!.blocks[0]!;
    expect(second).toMatchObject({ type: "table", id: "p2b1", continues: doc.pages[0]!.blocks[2]!.id });
    const all = documentTables(doc);
    expect(all).toHaveLength(1);
    expect(tableGrid(all[0]!)).toEqual([titles, ["9/1", "進貨", "1,200"], ["9/3", "退貨", "-200"], ["9/8", "進貨", "3,000"]]);
    expect(all[0]!.rowEdges).toHaveLength(all[0]!.rows + 1);
    // Stored pages, a list of documents and one document are all the same to every function.
    expect(documentText(pages)).toBe(documentText(doc));
    expect(asDocument([doc])).toBe(doc);
  });

  it("makes one line of what is broken to fit its cell, and tells the worst character of a word", () => {
    const page = docPage([[["申請日期", "115年12月2日"], ["姓名", "王小明"]]], { languages: ["zh-Hant"] });
    const [table] = page.blocks;
    if (table?.type !== "table") throw new Error("no table");
    // The recognizer sees four lines; the layout has joined them in their cells.
    const [a, b] = [line("申請日", 86, 60), line("期", 86, 86)];
    page.lines.push(a, b);
    table.cells[0]!.lines = [page.lines.length - 2, page.lines.length - 1];
    page.lines[1]!.scores[3] = 0.4;
    const [fields, stored] = [toFieldPages([page])[0]!, toOcrPages([page])[0]!];
    expect(fields.lines.map((l) => l.text)).toEqual(expect.arrayContaining(["申請日期", "115年12月2日", "姓名", "王小明"]));
    expect(fields.lines.find((l) => l.text === "115年12月2日")!.words.map((w) => w.low)).toContain(0.4);
    // What is kept with the document goes without.
    expect(stored.lines.flatMap((l) => l.words).every((w) => w.low === undefined)).toBe(true);
  });

  it("gives every text an id and takes changed texts back", () => {
    const doc = asDocument(pages);
    const units = textUnits(doc);
    const cell = units.find((u) => u.text === "退貨")!;
    expect(cell).toMatchObject({ role: "cell", page: 1 });
    expect(cell.id).toMatch(/^p1b\d+r2c1$/);
    const changed = withTexts(doc, { [cell.id]: "Return", [units[0]!.id]: "Statement" });
    expect(documentText(changed)).toContain("9/3\tReturn\t-200");
    expect(documentText(changed)).toContain("Statement\n");
    expect(documentText(doc)).toContain("退貨"); // the original is untouched
  });

  it("cuts lines into words for the PDF text layer: Latin words, single Chinese characters", () => {
    const words = lineWords(line("總計 USD 12.50", 100, 50));
    expect(words.map((w) => w.text)).toEqual(["總", "計", "USD", "12.50"]);
    words.forEach((w, i) => i && expect(w.bounds[0]).toBeGreaterThanOrEqual(words[i - 1]!.bounds[2] - 0.01));
    const [layer] = documentWords([docPage(["總計 USD 12.50"])]);
    expect(layer!.map((w) => w.text)).toEqual(["總", "計", "USD", "12.50"]);
    for (const v of layer!.flatMap((w) => w.box)) expect(v >= 0 && v <= 1).toBe(true);
    expect(toOcrPages(pages).map((p) => p.lines!.length)).toEqual(pages.map((p) => p.lines.length));
  });

  it("cuts a block out of the picture as it was given", () => {
    // Stored picture 40 × 20, the page is upright after a turn by 90°.
    const img: RgbaImage = { width: 40, height: 20, data: new Uint8ClampedArray(40 * 20 * 4).fill(255) };
    img.data.set([255, 0, 0, 255], (0 * 40 + 0) * 4); // top left of the picture = top right of the page
    const cut = cropBlock(img, { width: 20, height: 40, rotation: 90 }, { type: "figure", box: [10, 0, 20, 10] });
    expect([cut.width, cut.height]).toEqual([10, 10]);
    expect(Array.from(cut.data.subarray(9 * 4, 9 * 4 + 3))).toEqual([255, 0, 0]);
  });

  it("cuts a stamp out without the print under it, and closes its strokes", () => {
    const [w, h] = [200, 200];
    const img: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) };
    const at = (x: number, y: number) => (y * w + x) * 4;
    const ring = (x: number, y: number) => Math.abs(Math.hypot(x - 100, y - 100) - 88) < 5;
    // A dark red title and black print run across a bright red ring; the lower half lies in a shadow.
    const title = (x: number, y: number) => y > 57 && y < 64 && x > 5 && x < 195;
    const black = (x: number) => x > 70 && x < 76;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ink = black(x) ? [30, 30, 30] : title(x, y) ? [128, 20, 20] : ring(x, y) ? [215, 40, 45] : [255, 255, 255];
      img.data.set(ink.map((v) => v * (y > 110 ? 0.72 : 1)), at(x, y));
    }
    const cut = cropBlock(img, { width: w, height: h, rotation: 0 }, { type: "stamp", box: [0, 0, w, h] });
    let print = 0;
    let holes = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const [r, g, , a] = cut.data.subarray(at(x, y), at(x, y) + 4) as unknown as [number, number, number, number];
      const d = Math.abs(Math.hypot(x - 100, y - 100) - 88);
      if (d > 9 && a > 40) print++;
      if (d < 3 && (a < 200 || r < 120 || g > 80)) holes++;
    }
    expect(print).toBe(0);
    expect(holes).toBeLessThan(5); // of about 3300 pixels
  });
});
