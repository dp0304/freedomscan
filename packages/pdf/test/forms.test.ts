import { describe, expect, it } from "vitest";
import { PDFDocument } from "@cantoo/pdf-lib";
import { extractText, fillForm, isPdfError, listFormFields } from "../src/index.ts";
import { testFont } from "./helpers/fixtures.ts";

async function formPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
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

  it("rejects unknown fields, bad values and missing fonts", async () => {
    const pdf = await formPdf();
    await expect(fillForm(pdf, { nope: "x" })).rejects.toSatisfy((e: unknown) => isPdfError(e, "invalid_argument"));
    await expect(fillForm(pdf, { plan: "gold" })).rejects.toSatisfy((e: unknown) => isPdfError(e, "invalid_argument"));
    await expect(fillForm(pdf, { name: true })).rejects.toSatisfy((e: unknown) => isPdfError(e, "invalid_argument"));
    await expect(fillForm(pdf, { name: "王" })).rejects.toSatisfy((e: unknown) => isPdfError(e, "font_required"));
  });
});
