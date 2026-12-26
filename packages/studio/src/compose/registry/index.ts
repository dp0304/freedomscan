/**
 * Everything the app can offer, as data: names, tile shapes, form slots, sample content.
 * No canvas code is imported here, so the list can be used in React Native; the pictures come from
 * `renderSample(id, …)` in the engine.
 */
import type { Lang, TemplateGroup, TemplateInfo } from "../types.ts";
import { CARD_TEMPLATES } from "./cards.ts";
import { DOCUMENT_TEMPLATES } from "./documents.ts";
import { BARCODE_TEMPLATES, COLLAGE_TEMPLATES, EVIDENCE_TEMPLATES, ID_TEMPLATES, LONG_TEMPLATES, QR_TEMPLATES } from "./pages.ts";
import { RESUME_TEMPLATES } from "./resumes.ts";
import { STAMP_TEMPLATES } from "./stamps.ts";

export const TEMPLATES: readonly TemplateInfo[] = [
  ...COLLAGE_TEMPLATES,
  ...LONG_TEMPLATES,
  ...STAMP_TEMPLATES,
  ...EVIDENCE_TEMPLATES,
  ...CARD_TEMPLATES,
  ...RESUME_TEMPLATES,
  ...DOCUMENT_TEMPLATES,
  ...ID_TEMPLATES,
  ...QR_TEMPLATES,
  ...BARCODE_TEMPLATES,
];

const byId = new Map(TEMPLATES.map((t) => [t.id, t]));

export const templatesIn = (group: TemplateGroup): readonly TemplateInfo[] => TEMPLATES.filter((t) => t.group === group);

export function templateInfo(id: string): TemplateInfo {
  const t = byId.get(id);
  if (!t) throw new RangeError(`@freedomscan/studio: unknown template ${id}`);
  return t;
}

/** Fresh sample content of a template. The caller knows the shape from the group (see README). */
export const sampleContent = <T = Record<string, unknown>>(id: string, lang: Lang): T => templateInfo(id).sample(lang) as T;

export { LEAVE_KINDS } from "./documents.ts";
export { L, pick } from "./slots.ts";
export { RESUME_SLOTS } from "./resumes.ts";
