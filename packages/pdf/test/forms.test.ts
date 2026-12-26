import { describe, expect, it } from "vitest";
import { PDFDocument, PDFHexString, PDFName } from "@cantoo/pdf-lib";
import { encode } from "fast-png";
import { extractText, fillForm, isPdfError, listFormFields } from "../src/index.ts";
import type { TextPainter } from "../src/index.ts";
import { testFont } from "./helpers/fixtures.ts";

/** A PNG of one black pixel. */
const PIXEL = { mimeType: "image/png" as const, bytes: encode({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]), channels: 4 }) };

async function formPdf(printed?: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  if (printed) page.drawText(printed, { x: 60, y: 740, size: 12 });
  const form = doc.getForm();
  form.createTextField("name").addToPage(page, { x: 60, y: 700, width: 300, height: 24 });
  form.createCheckBox("agree").addToPage(page, { x: 60, y: 650, width: 16, height: 16 });
  const plan = form.createRadioGroup("plan");
  plan.addOptionToPage("basic", page, { x: 60, y: 600, width: 16, height: 16 });
  plan.addOptionToPage("pro", page, { x: 120, y: 600, width: 16, height: 16 });
  const country = form.createDropdown("country");
  country.addOptions(["TW", "JP", "US"]);
  country.addToPage(page, { x: 60, y: 540, width: 120, height: 24 });
  return doc.save();
}

describe("forms", () => {
  it("lists fields with kind, options, page and box", async () => {
    const fields = await listFormFields(await formPdf());
    expect(fields.map((f) => [f.name, f.kind])).toEqual([
      ["name", "text"],
      ["agree", "checkbox"],
      ["plan", "radio"],
      ["country", "dropdown"],
    ]);
    const name = fields[0]!;
    expect(name.page).toBe(1);
    expect(name.box![0]).toBeCloseTo(0.1, 2);
    expect(name.box![1]).toBeCloseTo(1 - 724 / 800, 2);
    expect(fields[3]!.options).toEqual(["TW", "JP", "US"]);
  });

  it("says where each character has a cell of its own", async () => {
    const doc = await PDFDocument.load(await formPdf());
    const id = doc.getForm().createTextField("id");
    id.setMaxLength(10);
    id.enableCombing();
    id.addToPage(doc.getPage(0), { x: 60, y: 500, width: 200, height: 20 });
    const fields = await listFormFields(await doc.save());
    expect(fields.find((f) => f.name === "id")).toMatchObject({ maxLength: 10, cells: true });
    expect(fields.find((f) => f.name === "name")).not.toHaveProperty("cells");
  });

  it("fills values (CJK with a font) and flattens", async () => {
    const pdf = await formPdf();
    const values = { name: "王小明 Wang", agree: true, plan: "pro", country: "JP" };
    const filled = await fillForm(pdf, values, { font: testFont("王小明") });
    const fields = await listFormFields(filled);
    expect(Object.fromEntries(fields.map((f) => [f.name, f.value]))).toEqual(values);

    const flat = await fillForm(pdf, values, { flatten: true, font: testFont("王小明") });
    expect(await listFormFields(flat)).toEqual([]);
    const [page] = await extractText(flat);
    expect(page!.text).toContain("王小明");
    expect(page!.text).toContain("JP");
  });

  it("finds what stands in the fields of a form that can still be changed", async () => {
    const filled = await fillForm(await formPdf("Registration"), { name: "Anna Miller", country: "JP" });
    const [page] = await extractText(filled);
    expect(page!.text).toBe("Registration\nAnna Miller\nJP");
    const word = page!.words.find((w) => w.text === "Anna Miller")!;
    expect(word.box[0]).toBeCloseTo(0.1, 2);
    expect(word.box[1]).toBeCloseTo(1 - 724 / 800, 2);
    expect((await extractText(filled, { fields: false }))[0]!.text).toBe("Registration");
    // A scan with fields on it has no text of its own: it still has to be read as a picture.
    expect((await extractText(await fillForm(await formPdf(), { name: "Anna Miller" })))[0]!.words).toEqual([]);
  });

  it("shows values no font covers as pictures, and keeps them as text", async () => {
    const asked: string[] = [];
    const paint: TextPainter = async (text) => {
      asked.push(text);
      return { ...PIXEL, width: 1, height: 1, em: 1 };
    };
    const values = { name: "王小明\u3000先生", country: "US" };
    const filled = await fillForm(await formPdf(), values, { paint });
    expect(asked).toEqual([values.name]);
    expect(Object.fromEntries((await listFormFields(filled)).map((f) => [f.name, f.value]))).toMatchObject(values);

    const flat = await fillForm(await formPdf(), values, { paint, flatten: true });
    expect(await listFormFields(flat)).toEqual([]);
    const text = (await extractText(flat)).map((p) => p.text).join("\n");
    expect(text).toContain("王小明");
    expect(text).toContain("US");
  });

  it("writes a line in a size people write in when the field leaves it open", async () => {
    const open = await PDFDocument.load(await formPdf());
    open.getForm().getTextField("name").acroField.setDefaultAppearance("/Helv 0 Tf 0 0 1 rg");
    const size = async (name: string) => {
      const doc = await PDFDocument.load(await fillForm(await open.save({ updateFieldAppearances: false }), { name }));
      const field = doc.getForm().getTextField("name").acroField;
      return Number(/([\d.]+) Tf/.exec(field.getWidgets()[0]!.getDefaultAppearance() ?? field.getDefaultAppearance()!)![1]);
    };
    expect(await size("Wang")).toBe(14);
    expect(await size("A name that is much too long for its field and has to be written smaller")).toBeLessThan(12);
  });

  it("writes several lines smaller until all of them fit, whatever size a program put there", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    const notes = doc.getForm().createTextField("notes");
    notes.enableMultiline();
    notes.addToPage(page, { x: 60, y: 500, width: 300, height: 80 });
    const pdf = await doc.save();
    const size = async (value: string) => {
      const field = (await PDFDocument.load(await fillForm(pdf, { notes: value }))).getForm().getTextField("notes").acroField;
      return Number(/([\d.]+) Tf/.exec(field.getWidgets()[0]!.getDefaultAppearance() ?? field.getDefaultAppearance()!)![1]);
    };
    expect(await size("Call in the afternoon.")).toBe(12);
    const long = await size("Please call in the afternoon, or write a few lines. ".repeat(8));
    expect(long).toBeLessThan(11);
    expect(long).toBeGreaterThan(5);

    const widths: number[] = [];
    const paint: TextPainter = async (text, { maxWidth = Infinity } = {}) => {
      widths.push(maxWidth);
      return { ...PIXEL, width: Math.min(maxWidth, text.length), height: 1.3 * Math.ceil(text.length / Math.floor(maxWidth)), em: 1 };
    };
    await fillForm(pdf, { notes: "請於下午聯絡，謝謝。" }, { paint });
    expect(widths).toHaveLength(1);
    await fillForm(pdf, { notes: "請於下午聯絡，謝謝。".repeat(20) }, { paint });
    expect(widths.length).toBeGreaterThan(2);
    expect(widths.at(-1)).toBeGreaterThan(widths[0]!);
  });

  it("knows every place of a field and what it is called for people", async () => {
    const doc = await PDFDocument.load(await formPdf());
    const form = doc.getForm();
    form.getTextField("name").acroField.dict.set(PDFName.of("TU"), PDFHexString.fromText("姓名"));
    form.getTextField("name").setMaxLength(40);
    form.getCheckBox("agree").enableRequired();
    const [name, agree, plan] = await listFormFields(await doc.save());
    expect(name).toMatchObject({ label: "姓名", maxLength: 40, places: [{ page: 1 }] });
    expect(agree).toMatchObject({ required: true });
    expect(plan!.places!.map((p) => [p.option, Math.round(p.box[0] * 600)])).toEqual([
      ["basic", 60],
      ["pro", 120],
    ]);
  });

  it("rejects unknown fields, bad values and missing fonts", async () => {
    const pdf = await formPdf();
    await expect(fillForm(pdf, { nope: "x" })).rejects.toSatisfy((e: unknown) => isPdfError(e, "invalid_argument"));
    await expect(fillForm(pdf, { plan: "gold" })).rejects.toSatisfy((e: unknown) => isPdfError(e, "invalid_argument"));
    await expect(fillForm(pdf, { name: true })).rejects.toSatisfy((e: unknown) => isPdfError(e, "invalid_argument"));
    await expect(fillForm(pdf, { name: "王" })).rejects.toSatisfy((e: unknown) => isPdfError(e, "font_required"));
  });
});
