/**
 * AcroForm fields (§8.4 填寫表單, §8.14): list fields with their page/box, fill values (CJK via an
 * injected font), optionally flatten. XFA-only forms are not supported (pdf-lib limitation).
 */
import {
  PDFButton,
  PDFCheckBox,
  PDFDropdown,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFRef,
  PDFSignature,
  PDFTextField,
  type PDFDocument,
  type PDFField,
  type PDFFont,
} from "@cantoo/pdf-lib";
import type { FontSource, FormField, PdfBytes } from "../types.ts";
import { PdfError, invalidArg } from "../errors.ts";
import { loadPdf, savePdf } from "../pdf.ts";
import { isWinAnsiText, resolveFonts } from "../fonts.ts";
import { pageFrame, userRectToBox } from "../geometry.ts";

const PDFNameAcroForm = PDFName.of("AcroForm");

function kindOf(f: PDFField): FormField["kind"] {
  if (f instanceof PDFTextField) return "text";
  if (f instanceof PDFCheckBox) return "checkbox";
  if (f instanceof PDFRadioGroup) return "radio";
  if (f instanceof PDFDropdown || f instanceof PDFOptionList) return "dropdown";
  if (f instanceof PDFSignature) return "signature";
  return "button";
}

function locate(doc: PDFDocument, f: PDFField): Pick<FormField, "page" | "box"> {
  const widget = f.acroField.getWidgets()[0];
  if (!widget) return {};
  const pages = doc.getPages();
  let idx = -1;
  const p = widget.P();
  if (p instanceof PDFRef) idx = pages.findIndex((pg) => pg.ref === p || (pg.ref.objectNumber === p.objectNumber && pg.ref.generationNumber === p.generationNumber));
  if (idx < 0) {
    idx = pages.findIndex((pg) => {
      const annots = pg.node.Annots();
      if (!annots) return false;
      for (let i = 0; i < annots.size(); i++) if (annots.lookup(i) === widget.dict) return true;
      return false;
    });
  }
  if (idx < 0) return {};
  const r = widget.getRectangle();
  const box = userRectToBox(pageFrame(pages[idx]!), { x0: r.x, y0: r.y, x1: r.x + r.width, y1: r.y + r.height });
  return { page: idx + 1, box };
}

function describe(doc: PDFDocument, f: PDFField): FormField {
  const out: FormField = { name: f.getName(), kind: kindOf(f), ...locate(doc, f) };
  try {
    if (f instanceof PDFTextField) {
      const t = f.getText();
      if (t !== undefined) out.value = t;
    } else if (f instanceof PDFCheckBox) out.value = f.isChecked();
    else if (f instanceof PDFRadioGroup) {
      out.options = f.getOptions();
      const v = f.getSelected();
      if (v !== undefined) out.value = v;
    } else if (f instanceof PDFDropdown || f instanceof PDFOptionList) {
      out.options = f.getOptions();
      const v = f.getSelected();
      if (v.length) out.value = v.join(", ");
    }
  } catch {
    // malformed field values: list the field without a value
  }
  return out;
}

export async function listFormFields(pdf: PdfBytes): Promise<FormField[]> {
  const doc = await loadPdf(pdf);
  if (!doc.catalog.has(PDFNameAcroForm)) return [];
  return doc.getForm().getFields().map((f) => describe(doc, f));
}


const TRUE_STRINGS = new Set(["true", "yes", "on", "1", "checked", "x"]);
const FALSE_STRINGS = new Set(["false", "no", "off", "0", "", "unchecked"]);

/** Fill fields by name. Unknown names and wrong value types fail with `invalid_argument`. */
export async function fillForm(
  pdf: PdfBytes,
  values: Record<string, string | boolean>,
  opts: { flatten?: boolean; font?: FontSource } = {},
): Promise<PdfBytes> {
  if (!values || typeof values !== "object") throw invalidArg("values must be an object of field name → value");
  const doc = await loadPdf(pdf);
  if (!doc.catalog.has(PDFNameAcroForm)) throw invalidArg("This PDF has no fillable form fields");
  const form = doc.getForm();
  const unknown = Object.keys(values).filter((n) => !form.getFieldMaybe(n));
  if (unknown.length) throw invalidArg(`Unknown form field${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}`, { unknown });

  const texts = Object.values(values).filter((v): v is string => typeof v === "string");
  let font: PDFFont | undefined;
  const allText = texts.join("\n");
  if (!isWinAnsiText(allText) || opts.font) {
    const set = await resolveFonts(doc, allText, { font: opts.font, purpose: "form" });
    font = set.regular[0]!.pdf;
  }

  for (const [name, value] of Object.entries(values)) {
    const f = form.getField(name);
    const fail = (msg: string) => invalidArg(`Field "${name}": ${msg}`, { field: name });
    if (f instanceof PDFTextField) {
      if (typeof value !== "string") throw fail("expects text");
      const max = f.getMaxLength();
      if (max !== undefined && value.length > max) throw fail(`at most ${max} characters`);
      f.setText(value);
    } else if (f instanceof PDFCheckBox) {
      const s = typeof value === "string" ? value.trim().toLowerCase() : undefined;
      const on = typeof value === "boolean" ? value : TRUE_STRINGS.has(s!) ? true : FALSE_STRINGS.has(s!) ? false : undefined;
      if (on === undefined) throw fail("expects true or false");
      if (on) f.check();
      else f.uncheck();
    } else if (f instanceof PDFRadioGroup) {
      if (typeof value !== "string") throw fail("expects one of the options");
      if (value === "") f.clear();
      else {
        if (!f.getOptions().includes(value)) throw fail(`must be one of: ${f.getOptions().join(", ")}`);
        f.select(value);
      }
    } else if (f instanceof PDFDropdown || f instanceof PDFOptionList) {
      if (typeof value !== "string") throw fail("expects one of the options");
      if (value === "") f.clear();
      else {
        const editable = f instanceof PDFDropdown && f.isEditable();
        if (!editable && !f.getOptions().includes(value)) throw fail(`must be one of: ${f.getOptions().join(", ")}`);
        f.select(value);
      }
    } else if (f instanceof PDFSignature || f instanceof PDFButton) {
      throw new PdfError("unsupported", `Field "${name}" is a ${kindOf(f)} field; use stampImage for signatures`, { field: name });
    } else throw fail("unsupported field type");
  }
  try {
    form.updateFieldAppearances(font);
  } catch (e) {
    if (font) throw e;
    throw new PdfError("font_required", `A form value needs a Unicode font: ${e instanceof Error ? e.message : String(e)}`, undefined, { cause: e });
  }
  if (opts.flatten) form.flatten({ updateFieldAppearances: false });
  return savePdf(doc);
}
