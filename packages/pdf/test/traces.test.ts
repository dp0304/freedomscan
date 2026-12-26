import { BlendMode, degrees, PDFDocument, rgb, StandardFonts } from "@cantoo/pdf-lib";
import { describe, expect, it } from "vitest";
import { textToPdf } from "../src/index.ts";
import { inspectPdf } from "../src/traces.ts";

const white = rgb(1, 1, 1);

async function invoice() {
  const doc = await PDFDocument.create();
  const sans = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText("Example Trading Ltd.", { x: 60, y: 760, size: 20, font: sans });
  page.drawText("Invoice INV-2026-0042", { x: 60, y: 720, size: 12, font: sans });
  page.drawText("Total due", { x: 60, y: 600, size: 12, font: sans });
  page.drawText("NT$ 12,000", { x: 400, y: 600, size: 12, font: sans });
  return { doc, page, sans };
}
const kinds = async (pdf: Uint8Array) => (await inspectPdf(pdf)).signs.map((s) => [s.kind, s.before, s.after]);

describe("traces of changes in a PDF", () => {
  it("finds nothing in files nobody touched", async () => {
    expect(await inspectPdf(await (await invoice()).doc.save())).toMatchObject({ signs: [], scans: [], additions: 0, signed: false });
    const table = await textToPdf({ title: "Prices", markdown: "# Prices\n\n| Item | Qty | Price |\n|---|---|---|\n| Apples | 3 | 4.50 |\n| Pears | 12 | 1,900.00 |" });
    expect(await kinds(table)).toEqual([]);
  });

  it("reads the words under a patch", async () => {
    const { doc, page, sans } = await invoice();
    page.drawRectangle({ x: 424, y: 596, width: 54, height: 16, color: white });
    page.drawText("92,000", { x: 426, y: 600, size: 12, font: sans });
    const r = await inspectPdf(await doc.save());
    expect(r.signs).toMatchObject([{ kind: "covered", page: 0, before: "12,000", after: "92,000" }]);
    const [x0, y0, x1, y1] = r.signs[0]!.box;
    expect([x0 * 595, x1 * 595].map(Math.round)).toEqual([expect.closeTo(426, -1), expect.closeTo(463, -1)]);
    expect(y0).toBeLessThan(1 - 600 / 842);
    expect(y1).toBeGreaterThan(1 - 600 / 842);
  });

  it("leaves alone what covers nothing on purpose", async () => {
    // A highlighter, a see-through box, the same words again, a background, and a cell that cuts off its neighbour.
    const { doc, page, sans } = await invoice();
    page.drawRectangle({ x: 396, y: 596, width: 80, height: 16, color: rgb(1, 1, 0), blendMode: BlendMode.Multiply });
    page.drawRectangle({ x: 56, y: 596, width: 80, height: 16, color: rgb(0, 0, 1), opacity: 0.2 });
    page.drawRectangle({ x: 56, y: 716, width: 200, height: 16, color: white });
    page.drawText("Invoice INV-2026-0042", { x: 60, y: 720, size: 12, font: sans });
    page.drawText("Maintenance of the heating system", { x: 60, y: 560, size: 12, font: sans });
    page.drawRectangle({ x: 150, y: 556, width: 90, height: 16, color: white });
    page.drawText("880.00", { x: 160, y: 560, size: 12, font: sans });
    expect(await kinds(await doc.save())).toEqual([]);
    const other = await PDFDocument.create();
    const p = other.addPage([595, 842]);
    p.drawText("Draft", { x: 60, y: 60, size: 12 });
    p.drawRectangle({ x: 0, y: 0, width: 595, height: 842, color: white });
    expect(await kinds(await other.save())).toEqual([]);
  });

  it("sees a number made of two kinds of type, but not raised cents", async () => {
    const { doc, page, sans } = await invoice();
    const serif = await doc.embedFont(StandardFonts.TimesRoman);
    page.drawText("9", { x: 400, y: 500, size: 12, font: serif });
    page.drawText("2,000", { x: 406, y: 500, size: 12, font: sans });
    page.drawText("19", { x: 400, y: 460, size: 24, font: sans });
    page.drawText("99", { x: 427, y: 470, size: 12, font: sans });
    expect(await kinds(await doc.save())).toEqual([["mixed", "", "92,000"]]);
  });

  it("says where the picture of a scanned page lies, and how it was turned", async () => {
    const doc = await PDFDocument.create();
    // One grey pixel is enough: only its place on the page counts.
    const png = await doc.embedPng("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==");
    doc.addPage([600, 800]).drawImage(png, { x: 0, y: 0, width: 600, height: 800 });
    const aside = doc.addPage([800, 600]);
    aside.drawImage(png, { x: 0, y: 0, width: 800, height: 600 });
    aside.setRotation(degrees(90));
    doc.addPage([600, 800]).drawImage(png, { x: 600, y: 760, width: 600, height: 760, rotate: degrees(180) });
    doc.addPage([600, 800]).drawImage(png, { x: 40, y: 40, width: 200, height: 200 });
    const { scans } = await inspectPdf(await doc.save());
    expect(scans.map((s) => [s.page, s.turn])).toEqual([[0, 0], [1, 90], [2, 180]]);
    expect(scans.map((s) => s.box.map((v) => Math.round(v * 100) + 0))).toEqual([[0, 0, 100, 100], [0, 0, 100, 100], [0, 5, 100, 100]]);
  });

  it("compares the versions that are in one file", async () => {
    const { doc, sans } = await invoice();
    const first = await doc.save({ useObjectStreams: false });
    // Somebody adds a line with a program that appends its changes.
    const again = await PDFDocument.load(first, { forIncrementalUpdate: true });
    const page = again.getPage(0);
    page.drawText("Paid on 2026-12-01", { x: 60, y: 560, size: 12, font: await again.embedFont(StandardFonts.Helvetica) });
    again.setProducer("iLovePDF");
    const second = await again.commit();
    expect(second.length).toBeGreaterThan(first.length);
    const r = await inspectPdf(second);
    expect(r).toMatchObject({ additions: 1, editor: "iLovePDF", signs: [{ kind: "changed", before: "", after: "Paid on 2026-12-01" }] });
    expect(sans).toBeDefined();
  });

  it("compares what people see, not what lies under the patch", async () => {
    const { doc } = await invoice();
    const again = await PDFDocument.load(await doc.save({ useObjectStreams: false }), { forIncrementalUpdate: true });
    const page = again.getPage(0);
    page.drawRectangle({ x: 424, y: 596, width: 54, height: 16, color: white });
    page.drawText("92,000", { x: 426, y: 600, size: 12, font: await again.embedFont(StandardFonts.Helvetica) });
    expect(await kinds(await again.commit())).toEqual([["covered", "12,000", "92,000"], ["changed", "12,000", "92,000"]]);
  });

  it("tells which part of a line is another one", async () => {
    // The page gets another content stream: "NT$ 12,000" is now "NT$ 92,000".
    const make = async (amount: string) => {
      const doc = await PDFDocument.create({ updateMetadata: false });
      const font = await doc.embedFont(StandardFonts.Helvetica);
      doc.addPage([595, 842]).drawText(`Total due NT$ ${amount} by 31 December`, { x: 60, y: 600, size: 12, font });
      return doc.save({ useObjectStreams: false });
    };
    const [was, is] = [await make("12,000"), await make("92,000")];
    const text = (b: Uint8Array) => Array.from(b, (v) => String.fromCharCode(v)).join("");
    // The same objects once more, behind the first file: that is what an update is.
    const body = text(is).slice(text(is).indexOf("1 0 obj"), text(is).lastIndexOf("xref"));
    const both = text(was) + "\n" + body;
    const offsets = [...both.matchAll(/(?:^|\n)(\d+) 0 obj/g)].filter((m) => m.index! >= was.length).map((m) => [Number(m[1]), m.index! + m[0].indexOf(m[1]!)] as const);
    const table = offsets.map(([n, at]) => `${n} 1\n${String(at).padStart(10, "0")} 00000 n \n`).join("");
    const root = /\/Root (\d+ 0 R)/.exec(text(was))![1]!;
    const prev = /startxref\s+(\d+)/.exec(text(was))![1]!;
    const pdf = `${both}\nxref\n${table}trailer\n<< /Size ${Math.max(...offsets.map((o) => o[0])) + 1} /Root ${root} /Prev ${prev} >>\nstartxref\n${both.length + 1}\n%%EOF\n`;
    const r = await inspectPdf(Uint8Array.from(pdf, (ch) => ch.charCodeAt(0)));
    expect(r.signs).toMatchObject([{ kind: "changed", before: "12,000", after: "92,000" }]);
    expect(r.signs[0]!.box[0]).toBeGreaterThan(0.2);
    expect(r.signs[0]!.box[2]).toBeLessThan(0.36);
  });
});
