/** Résumés: eight designs over the same data, and the data as blocks for Word. */
import { mmPage, paperSize, sheetOf } from "../kit/sheet.ts";
import type { DocBlock, Lang, ResumeData, ResumeId, ResumeOptions, ResumeSectionId, Sheet } from "../types.ts";
import { DESIGNS } from "./designs.ts";
import { modelOf } from "./model.ts";

export function resume(template: ResumeId, data: ResumeData, options: ResumeOptions = {}): Sheet[] {
  const design = DESIGNS[template];
  if (!design) throw new RangeError(`@freedomscan/studio: unknown résumé ${template}`);
  const page = paperSize(options.paper ?? "a4", "portrait");
  const pages = design({ data, lang: options.lang ?? "zh-Hant", page, photo: options.photo ?? null, ...(options.accent ? { accent: options.accent } : {}) });
  return pages.map((paint, i) => {
    const { canvas, ctx } = mmPage(page, options.dpi ?? 200);
    paint(ctx);
    return sheetOf(canvas, page, i, pages.length);
  });
}

export function resumeModel(data: ResumeData, options: { lang?: Lang; photo?: boolean; order?: readonly ResumeSectionId[] } = {}): DocBlock[] {
  return modelOf(data, options.lang ?? "zh-Hant", options.order, options.photo === true);
}
