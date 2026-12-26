/**
 * AcroForm fields (§8.4 填寫表單, §8.14): list fields with their page/box, fill values (CJK via an
 * injected font, or as pictures), optionally flatten. XFA-only forms are not supported (pdf-lib limitation).
 */
import {
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  rotateInPlace,
  TextAlignment,
  PDFDict,
  PDFHexString,
  PDFString,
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
import type { FontSource, FormField, PdfBytes, TextPainter } from "../types.ts";
import { PdfError, invalidArg } from "../errors.ts";
import { loadPdf, savePdf } from "../pdf.ts";
import { isWinAnsiText, resolveFonts } from "../fonts.ts";
import { pageFrame, userRectToBox, type Rect } from "../geometry.ts";
import { embedImage } from "../image/pdf-image.ts";
import { TextLayerWriter, type PlacedWord } from "../textlayer.ts";

const PDFNameAcroForm = PDFName.of("AcroForm");

function kindOf(f: PDFField): FormField["kind"] {
  if (f instanceof PDFTextField) return "text";
  if (f instanceof PDFCheckBox) return "checkbox";
  if (f instanceof PDFRadioGroup) return "radio";
  if (f instanceof PDFDropdown || f instanceof PDFOptionList) return "dropdown";
  if (f instanceof PDFSignature) return "signature";
  return "button";
}

type Place = NonNullable<FormField["places"]>[number];

function placesOf(doc: PDFDocument, f: PDFField): Place[] {
  const pages = doc.getPages();
  return f.acroField.getWidgets().flatMap((widget): Place[] => {
    const p = widget.P();
    let at = p instanceof PDFRef ? pages.findIndex((pg) => pg.ref === p || (pg.ref.objectNumber === p.objectNumber && pg.ref.generationNumber === p.generationNumber)) : -1;
    if (at < 0) {
      at = pages.findIndex((pg) => {
        const annots = pg.node.Annots();
        if (!annots) return false;
        for (let i = 0; i < annots.size(); i++) if (annots.lookup(i) === widget.dict) return true;
        return false;
      });
    }
    if (at < 0) return [];
    const r = widget.getRectangle();
    return [{ page: at + 1, box: userRectToBox(pageFrame(pages[at]!), { x0: r.x, y0: r.y, x1: r.x + r.width, y1: r.y + r.height }) }];
  });
}

function describe(doc: PDFDocument, f: PDFField): FormField {
  const places = placesOf(doc, f);
  const out: FormField = { name: f.getName(), kind: kindOf(f), ...(places[0] ? { page: places[0].page, box: places[0].box, places } : {}) };
  try {
    const label = f.acroField.dict.lookup(PDFName.of("TU"));
    if (label instanceof PDFString || label instanceof PDFHexString) out.label = label.decodeText().trim() || undefined;
    if (f.isRequired()) out.required = true;
    if (f.isReadOnly()) out.readOnly = true;
    if (f instanceof PDFTextField) {
      const t = f.getText();
      if (t !== undefined) out.value = t;
      if (f.isMultiline()) out.multiline = true;
      const max = f.getMaxLength();
      if (max !== undefined) {
        out.maxLength = max;
        if (f.isCombed()) out.cells = true;
      }
    } else if (f instanceof PDFCheckBox) out.value = f.isChecked();
    else if (f instanceof PDFRadioGroup) {
      const options = f.getOptions();
      out.options = options;
      const v = f.getSelected();
      if (v !== undefined) out.value = v;
      if (places.length === options.length) places.forEach((p, i) => (p.option = options[i]));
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

/** Largest letters in a field that leaves their size to the program. */
const AUTO_SIZE = 14;
/** The same in a field of several lines, where a size above the second is no wish but the height of the field. */
const TEXT_SIZE = 12;
const TEXT_LIMIT = 24;
/** pdf-lib's distance between lines, in heights of the letters. */
const LEADING = 1.2;

type TextLike = PDFTextField | PDFDropdown;
type Widget = ReturnType<TextLike["acroField"]["getWidgets"]>[number];

/** The font size a field asks for; 0: whatever fits. */
function wantedSize(f: TextLike, w?: Widget): number {
  const da = w?.getDefaultAppearance() ?? f.acroField.getDefaultAppearance() ?? "";
  return Number(/(\d*\.?\d+)\s+Tf\b/.exec(da)?.[1] ?? 0);
}

/** Without a size of its own a single line gets one people would write in, not one that fills a tall field. */
function autoSize(height: number): number {
  return Math.min(AUTO_SIZE, height / 1.4);
}

/** In several lines the letters start at what the field asks for and get smaller until all of it fits. */
function textSize(asked: number): number {
  return asked > 0 && asked <= TEXT_LIMIT ? asked : TEXT_SIZE;
}

function setSize(f: PDFTextField, w: Widget, size: number): void {
  const da = w.getDefaultAppearance() ?? f.acroField.getDefaultAppearance() ?? "/Helv 0 Tf 0 g";
  w.setDefaultAppearance(/\bTf\b/.test(da) ? da.replace(/\d*\.?\d+(?=\s+Tf\b)/, size.toFixed(1)) : `/Helv ${size.toFixed(1)} Tf ${da}`);
}

/** How many lines `value` takes at `size`. */
function lineCount(value: string, font: PDFFont, size: number, room: number): number {
  let n = 0;
  for (const paragraph of value.split(/\r\n?|\n/)) {
    n++;
    let line = "";
    for (const word of paragraph.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(next, size) > room) {
        n++;
        line = word;
      } else line = next;
    }
  }
  return n;
}

/** pdf-lib makes text that has no size as tall as its field. */
function fitText(f: PDFTextField, value: string, font: PDFFont): void {
  for (const w of f.acroField.getWidgets()) {
    const { width, height } = w.getRectangle();
    if ((w.getAppearanceCharacteristics()?.getRotation() ?? 0) % 180) continue;
    const asked = wantedSize(f, w);
    if (f.isMultiline()) {
      let size = textSize(asked);
      while (size > 5 && lineCount(value, font, size, width - 6) * font.heightAtSize(size) * LEADING > height - 6) size -= 0.5;
      setSize(f, w, size);
    } else if (!asked) {
      const size = autoSize(height);
      if (font.widthOfTextAtSize(value, size) <= width - 6) setSize(f, w, size);
    }
  }
}

/** The lines of a value over the picture of them; where they really break doesn't matter for search. */
function placeLines(value: string, r: Rect): PlacedWord[] {
  const lines = value.split(/\r\n?|\n/).filter((l) => l.trim());
  const step = (r.y1 - r.y0) / lines.length;
  return lines.map((text, i) => ({ text, x0: r.x0, x1: r.x1, y0: r.y1 - (i + 1) * step, y1: r.y1 - i * step }));
}

/** Shows `value` as a picture (and as text nobody sees, for search and copying) inside the frame the field was given. */
async function paintValue(doc: PDFDocument, f: TextLike, value: string, paint: TextPainter, writer: TextLayerWriter): Promise<void> {
  const { context } = doc;
  const multiline = f instanceof PDFTextField && f.isMultiline();
  const align = f instanceof PDFTextField ? f.getAlignment() : TextAlignment.Left;
  for (const w of f.acroField.getWidgets()) {
    const r = w.getRectangle();
    const turn = (((w.getAppearanceCharacteristics()?.getRotation() ?? 0) % 360) + 360) % 360;
    const [width, height] = turn % 180 ? [r.height, r.width] : [r.width, r.height];
    const edge = (w.getBorderStyle()?.getWidth() ?? 0) + 2;
    const room = { width: Math.max(1, width - 2 * edge), height: Math.max(1, height - 2 * edge) };
    const asked = wantedSize(f, w);
    let size = multiline ? textSize(asked) : asked || autoSize(height);
    let picture = await paint(value, multiline ? { maxWidth: room.width / size } : {});
    for (let i = 0; multiline && i < 6 && size > 5; i++) {
      const tall = (picture.height * size) / picture.em / room.height;
      if (tall <= 1) break;
      size = Math.max(5, size * Math.min(0.96, 1 / Math.sqrt(tall)));
      picture = await paint(value, { maxWidth: room.width / size });
    }
    const scale = Math.min(size / picture.em, room.width / picture.width, (multiline ? room.height : height) / picture.height);
    const [dw, dh] = [picture.width * scale, picture.height * scale];
    const x = align === TextAlignment.Center ? (width - dw) / 2 : align === TextAlignment.Right ? width - edge - dw : edge;
    const y = multiline ? height - edge - dh : (height - dh) / 2;

    const xobjects = context.obj({}) as PDFDict;
    const frame = w.dict.lookupMaybe(PDFName.of("AP"), PDFDict)?.get(PDFName.of("N"));
    if (frame) xobjects.set(PDFName.of("Frame"), frame);
    xobjects.set(PDFName.of("Value"), (await embedImage(doc, picture)).ref);
    const words = writer.form(placeLines(value, { x0: x, y0: y, x1: x + dw, y1: y + dh }), { x0: 0, y0: 0, x1: width, y1: height });
    if (words) xobjects.set(PDFName.of("Words"), words);
    const form = context.formXObject(
      [
        ...(frame ? [pushGraphicsState(), drawObject("Frame"), popGraphicsState()] : []),
        pushGraphicsState(),
        ...rotateInPlace({ width: r.width, height: r.height, rotation: turn as 0 | 90 | 180 | 270 }),
        ...(words ? [drawObject("Words")] : []),
        concatTransformationMatrix(dw, 0, 0, dh, x, y),
        drawObject("Value"),
        popGraphicsState(),
      ],
      { Resources: { XObject: xobjects }, BBox: context.obj([0, 0, r.width, r.height]) },
    );
    w.setNormalAppearance(context.register(form));
  }
  f.acroField.dict.set(PDFName.of("V"), PDFHexString.fromText(value));
}

const TRUE_STRINGS = new Set(["true", "yes", "on", "1", "checked", "x"]);
const FALSE_STRINGS = new Set(["false", "no", "off", "0", "", "unchecked"]);

/** Fill fields by name. Unknown names and wrong value types fail with `invalid_argument`. */
export async function fillForm(
  pdf: PdfBytes,
  values: Record<string, string | boolean>,
  opts: {
    flatten?: boolean;
    font?: FontSource;
    /** Without a font: values it would need are shown as pictures instead of failing with `font_required`. */
    paint?: TextPainter;
  } = {},
): Promise<PdfBytes> {
  if (!values || typeof values !== "object") throw invalidArg("values must be an object of field name → value");
  const doc = await loadPdf(pdf);
  if (!doc.catalog.has(PDFNameAcroForm)) throw invalidArg("This PDF has no fillable form fields");
  const form = doc.getForm();
  const unknown = Object.keys(values).filter((n) => !form.getFieldMaybe(n));
  if (unknown.length) throw invalidArg(`Unknown form field${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}`, { unknown });

  const { paint } = opts;
  const painted: [TextLike, string][] = [];
  const texts = Object.values(values).filter((v): v is string => typeof v === "string" && !(paint && !opts.font && !isWinAnsiText(v)));
  let font: PDFFont | undefined;
  const allText = texts.join("\n");
  if (!isWinAnsiText(allText) || opts.font) {
    const set = await resolveFonts(doc, allText, { font: opts.font, purpose: "form" });
    font = set.regular[0]!.pdf;
  }

  for (const [name, value] of Object.entries(values)) {
    const f = form.getField(name);
    const fail = (msg: string) => invalidArg(`Field "${name}": ${msg}`, { field: name });
    const picture = paint && !opts.font && typeof value === "string" && !isWinAnsiText(value);
    if (f instanceof PDFTextField) {
      if (typeof value !== "string") throw fail("expects text");
      const max = f.getMaxLength();
      if (max !== undefined && value.length > max) throw fail(`at most ${max} characters`);
      if (picture) painted.push([f, value]);
      f.setText(picture ? "" : value);
      if (!picture && value && !f.isCombed()) fitText(f, value, font ?? form.getDefaultFont());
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
        if (picture && f instanceof PDFDropdown) {
          painted.push([f, value]);
          f.clear();
        } else f.select(value);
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
  if (paint && painted.length) {
    const writer = new TextLayerWriter(doc);
    for (const [f, value] of painted) await paintValue(doc, f, value, paint, writer);
    writer.finish();
  }
  if (opts.flatten) form.flatten({ updateFieldAppearances: false });
  return savePdf(doc);
}
