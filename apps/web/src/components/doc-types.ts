import type { DocumentType } from "@freedomscan/schema";
import type { HueName } from "@freedomscan/ui/tokens";
import type { IconArt } from "./Art.tsx";

const FACES: Partial<Record<DocumentType, readonly [art: IconArt, hue: HueName]>> = {
  receipt: ["receipt", "amber"],
  invoice: ["invoice", "coral"],
  bill: ["invoice", "coral"],
  bank_statement: ["statement", "emerald"],
  pay_stub: ["statement", "emerald"],
  tax_form: ["fill_form", "teal"],
  form: ["fill_form", "teal"],
  id_card: ["id_card", "teal"],
  drivers_license: ["id_card", "teal"],
  insurance_card: ["wallet", "teal"],
  business_card: ["student_card", "sky"],
  passport: ["customs", "sky"],
  id_photo: ["id_photo", "sky"],
  contract: ["sign", "emerald"],
  lease: ["sign", "emerald"],
  // (a padlock would say that it is locked)
  insurance_policy: ["evidence", "sky"],
  warranty: ["grade", "ink"],
  certificate: ["greeting", "pink"],
  medical_record: ["proofread", "coral"],
  exam_paper: ["exam", "pink"],
  mistake: ["mistakes", "amber"],
  notes: ["handwriting_pad", "violet"],
};

/** The picture and colour of a kind of document, the same everywhere in the app. */
export function docTypeFace(type: DocumentType): { art: IconArt; hue: HueName } {
  const [art, hue] = FACES[type] ?? (["scan", "cobalt"] as const);
  return { art, hue };
}
