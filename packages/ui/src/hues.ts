/** Which hue a folder has: the default folders have a fixed one (IDs teal, money green, study violet…). */
import type { DefaultFolderKey } from "@freedomscan/schema";
import type { HueName } from "./tokens.ts";

const DEFAULT_FOLDERS: Record<DefaultFolderKey, HueName> = {
  inbox: "sky",
  archive: "ink",
  study: "violet",
  handouts: "violet",
  notes: "violet",
  mistakes: "coral",
  work: "cobalt",
  work_contracts: "cobalt",
  work_invoices: "cobalt",
  work_expense_receipts: "emerald",
  ids: "teal",
  finance: "emerald",
  finance_receipts: "emerald",
  finance_bills: "emerald",
  finance_bank_statements: "emerald",
  tax: "amber",
  tax_year: "amber",
  home: "amber",
  insurance: "sky",
  medical: "pink",
  vehicles: "ink",
  warranties: "teal",
  family_shared: "pink",
  family_artwork: "pink",
  id_photos: "sky",
  packets: "coral",
  applicants: "coral",
};
const OWN: readonly HueName[] = ["cobalt", "amber", "emerald", "violet", "pink", "teal", "coral", "sky"];

/** The user's own folders get a hue from their name, always the same one. */
export function folderHue(f: { systemKey?: DefaultFolderKey | null | undefined; name: string }): HueName {
  if (f.systemKey) return DEFAULT_FOLDERS[f.systemKey];
  let h = 0;
  for (const ch of f.name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return OWN[h % OWN.length] as HueName;
}
