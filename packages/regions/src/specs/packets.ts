/**
 * Packet templates (§8.10, App. D). Data licensed CC BY-SA 4.0.
 *
 * `label` is an English literal; UI uses i18n `packetItem.<requirement id>` and
 * `packetTemplate.<template id>` (+ `.desc`).
 *
 * anyOfGroup convention — value is "group" or "group/option":
 *   • requirements sharing a group are alternatives; the group is met when ONE option is met;
 *   • requirements with the same "group/option" form one option and must ALL be met;
 *   • a plain "group" makes each requirement its own option.
 * I-9: List A = "i9/a"; List B and List C = "i9/bc" → A alone, or B and C together.
 */
import type { PacketRequirement, PacketTemplate } from "@freedomscan/schema";

type Req = Omit<PacketRequirement, "minCount"> & { minCount?: number };
const req = (r: Req): PacketRequirement => ({ ...r, minCount: r.minCount ?? 1 });

const CHECKED = "2026-12-21";

export const PACKET_TEMPLATES: readonly PacketTemplate[] = [
  {
    id: "us-rental-application",
    edition: "intl",
    country: "US",
    title: "US rental application",
    description: "What landlords usually ask for. The landlord's own list wins.",
    requirements: [
      req({ id: "photo_id_front_back", label: "Photo ID (front and back)", docTypes: ["drivers_license", "id_card", "passport"], required: true, suggestedMode: "id_card" }),
      req({
        id: "recent_pay_stubs",
        label: "Recent pay stubs",
        docTypes: ["pay_stub"],
        minCount: 2,
        maxAgeDays: 90,
        ageField: "payDate",
        required: true,
        anyOfGroup: "income",
        suggestedMode: "document",
      }),
      req({
        id: "employment_letter",
        label: "Employment verification letter",
        docTypes: ["other", "contract"],
        required: true,
        anyOfGroup: "income",
        notes: "Alternative to pay stubs (new job or no stubs yet).",
      }),
      req({ id: "bank_statements_2_months", label: "Bank statements (last 2 months)", docTypes: ["bank_statement"], minCount: 2, maxAgeDays: 90, required: true }),
      req({ id: "landlord_reference", label: "Previous landlord reference", docTypes: ["other"], required: false }),
    ],
    destinationPresetId: "generic-rental-portal",
    source: { url: null, checkedAt: null, note: "Common landlord requirements (App. D); no official source — requirements vary by landlord and state." },
  },
  {
    id: "us-i9-employment",
    edition: "intl",
    country: "US",
    title: "New job (Form I-9)",
    description: "One List A document, or one List B plus one List C document.",
    requirements: [
      req({
        id: "i9_list_a",
        label: "List A document (identity and work authorization)",
        docTypes: ["passport", "id_card"],
        required: true,
        anyOfGroup: "i9/a",
        suggestedMode: "passport",
        notes:
          "US passport or passport card; Permanent Resident Card (I-551); foreign passport with temporary I-551 stamp; Employment Authorization Document (I-766); foreign passport with Form I-94 and endorsement. Must be unexpired.",
      }),
      req({
        id: "i9_list_b",
        label: "List B document (identity)",
        docTypes: ["drivers_license", "id_card"],
        required: true,
        anyOfGroup: "i9/bc",
        suggestedMode: "id_card",
        notes: "State driver's license or ID card, government ID card, school ID with photo, voter registration card, US military card, among others.",
      }),
      req({
        id: "i9_list_c",
        label: "List C document (employment authorization)",
        docTypes: ["id_card", "certificate", "other"],
        required: true,
        anyOfGroup: "i9/bc",
        notes:
          "Unrestricted Social Security card; birth abroad certification (FS-545, DS-1350, FS-240); certified US birth certificate; Native American tribal document; Form I-197, among others.",
      }),
    ],
    source: { url: "https://www.uscis.gov/i-9-central/form-i-9-acceptable-documents", checkedAt: CHECKED },
  },
  {
    id: "us-tax-season",
    edition: "intl",
    country: "US",
    title: "Tax season",
    description: "Forms and receipts to gather before filing or meeting a tax preparer.",
    requirements: [
      req({ id: "w2_forms", label: "All W-2 forms", docTypes: ["tax_form"], required: true, notes: "One per employer; employers send them by January 31." }),
      req({ id: "forms_1099", label: "1099 forms", docTypes: ["tax_form"], required: false }),
      req({ id: "forms_1098", label: "1098 forms (mortgage interest, tuition)", docTypes: ["tax_form"], required: false }),
      req({ id: "deductible_receipts", label: "Receipts for possible deductions", docTypes: ["receipt", "invoice"], required: false, suggestedMode: "receipt" }),
      req({ id: "last_year_return", label: "Last year's tax return", docTypes: ["tax_form"], required: false }),
    ],
    source: { url: null, checkedAt: null, note: "Checklist from App. D; not an IRS list — verify." },
  },
  {
    id: "us-passport-renewal",
    edition: "intl",
    country: "US",
    title: "US passport renewal",
    description: "Adult renewal by mail (Form DS-82). Check eligibility first.",
    requirements: [
      req({ id: "current_passport", label: "Most recent passport", docTypes: ["passport"], required: true, suggestedMode: "passport" }),
      req({ id: "passport_photo", label: "Passport photo", docTypes: ["id_photo"], required: true, suggestedMode: "id_photo" }),
      req({ id: "ds82_form", label: "Completed and signed DS-82", docTypes: ["form"], required: true, suggestedMode: "form" }),
      req({ id: "name_change_document", label: "Name change document (if your name changed)", docTypes: ["certificate"], required: false }),
    ],
    source: {
      url: "https://travel.state.gov/content/travel/en/passports/have-passport/renew.html",
      checkedAt: null,
      note: "travel.state.gov refused automated access on 2026-12-21 — verify manually.",
    },
  },
  {
    id: "uk-standard-visitor-visa",
    edition: "intl",
    country: "GB",
    title: "UK visitor visa",
    description: "Standard Visitor visa. Documents not in English or Welsh need a full certified translation.",
    requirements: [
      req({ id: "valid_passport", label: "Valid passport", docTypes: ["passport"], required: true, suggestedMode: "passport", notes: "Must be valid for the whole stay." }),
      req({
        id: "proof_of_funds",
        label: "Proof you can pay for the trip",
        docTypes: ["bank_statement", "pay_stub"],
        required: false,
        notes: "Recommended, e.g. bank statements.",
      }),
      req({
        id: "home_ties",
        label: "Evidence of your circumstances at home",
        docTypes: ["contract", "pay_stub", "certificate", "other"],
        required: false,
        notes: "Recommended: job, studies or family ties.",
      }),
    ],
    destinationPresetId: "uk-visa-document-upload",
    source: {
      url: "https://www.gov.uk/government/publications/visitor-visa-guide-to-supporting-documents/guide-to-supporting-documents-visiting-the-uk",
      checkedAt: CHECKED,
      note: "GOV.UK (updated 8 Oct 2026): do not send hotel or flight bookings (unless transiting), travel insurance or credit card statements as evidence. App. D's 'bookings' item was dropped for this reason.",
    },
  },
  {
    id: "generic-travel",
    edition: "intl",
    country: "generic",
    title: "Travel abroad",
    description: "Check passport validity and the destination's entry rules.",
    requirements: [
      req({
        id: "passport_validity",
        label: "Passport (check validity)",
        docTypes: ["passport"],
        required: true,
        suggestedMode: "passport",
        notes: "Many countries require validity beyond the end of the stay, often 3–6 months.",
      }),
      req({ id: "visa", label: "Visa or travel authorization", docTypes: ["other", "certificate"], required: false }),
      req({ id: "travel_insurance", label: "Travel insurance", docTypes: ["insurance_policy", "insurance_card"], required: false }),
      req({ id: "bookings", label: "Flight and hotel confirmations", docTypes: ["receipt", "invoice", "other"], required: false }),
    ],
    source: { url: null, checkedAt: null, note: "Generic checklist; the destination's official entry requirements win." },
  },
  {
    id: "cn-rental",
    edition: "cn",
    country: "CN",
    title: "Renting a home",
    description: "Follow the landlord's or platform's requirements.",
    requirements: [
      req({ id: "cn_id_card", label: "Resident ID card (front and back)", docTypes: ["id_card"], required: true, suggestedMode: "id_card" }),
      req({ id: "cn_income_proof", label: "Employment or income certificate", docTypes: ["certificate", "pay_stub", "other"], required: false }),
    ],
    source: { url: null, checkedAt: null, note: "Common practice (App. D); no official source." },
  },
  {
    id: "cn-onboarding",
    edition: "cn",
    country: "CN",
    title: "Starting a new job",
    description: "Follow the employer's requirements.",
    requirements: [
      req({ id: "cn_id_card", label: "Resident ID card (front and back)", docTypes: ["id_card"], required: true, suggestedMode: "id_card" }),
      req({ id: "cn_diploma_degree", label: "Diploma and degree certificates", docTypes: ["certificate"], required: true, suggestedMode: "certificate" }),
      req({ id: "cn_separation_certificate", label: "Separation certificate from previous employer", docTypes: ["certificate", "other"], required: false }),
      req({ id: "cn_bank_card", label: "Bank card for salary", docTypes: ["other"], required: true }),
      req({ id: "id_photo", label: "ID photo", docTypes: ["id_photo"], required: false, suggestedMode: "id_photo" }),
    ],
    source: { url: null, checkedAt: null, note: "Common practice (App. D); no official source." },
  },
  {
    id: "cn-visa-materials",
    edition: "cn",
    country: "CN",
    title: "Visa application documents",
    description: "Follow the embassy's or consulate's requirements.",
    requirements: [
      req({ id: "passport", label: "Passport", docTypes: ["passport"], required: true, suggestedMode: "passport" }),
      req({ id: "id_photo_destination", label: "ID photo (destination's spec)", docTypes: ["id_photo"], required: true, suggestedMode: "id_photo" }),
      req({ id: "cn_id_card", label: "Resident ID card (front and back)", docTypes: ["id_card"], required: false, suggestedMode: "id_card" }),
      req({ id: "cn_employment_certificate", label: "Employment certificate", docTypes: ["certificate", "other"], required: false }),
      req({
        id: "cn_bank_flow",
        label: "Bank statements",
        docTypes: ["bank_statement"],
        required: false,
        notes: "Consulates often ask for several months of statements; check the requested period.",
      }),
      req({ id: "itinerary", label: "Itinerary", docTypes: ["other"], required: false }),
    ],
    source: { url: null, checkedAt: null, note: "Common consular requirements (App. D); each consulate's list wins." },
  },
];

// ── anyOfGroup helpers ───────────────────────────────────────────────────────────────────────

export interface AnyOfGroup {
  id: string;
  options: { id: string; requirements: PacketRequirement[] }[];
}

/** "i9/bc" → { group: "i9", option: "bc" }; "income" → { group: "income", option: undefined }. */
export function parseAnyOfGroup(value: string): { group: string; option: string | undefined } {
  const slash = value.indexOf("/");
  return slash < 0 ? { group: value, option: undefined } : { group: value.slice(0, slash), option: value.slice(slash + 1) };
}

/** Splits requirements into standalone ones and alternative groups (see the convention above). */
export function groupPacketRequirements(requirements: readonly PacketRequirement[]): {
  standalone: PacketRequirement[];
  groups: AnyOfGroup[];
} {
  const standalone: PacketRequirement[] = [];
  const groups = new Map<string, Map<string, PacketRequirement[]>>();
  for (const r of requirements) {
    if (!r.anyOfGroup) {
      standalone.push(r);
      continue;
    }
    const { group, option } = parseAnyOfGroup(r.anyOfGroup);
    const options = groups.get(group) ?? new Map<string, PacketRequirement[]>();
    groups.set(group, options);
    const optionId = option ?? r.id;
    options.set(optionId, [...(options.get(optionId) ?? []), r]);
  }
  return {
    standalone,
    groups: [...groups].map(([id, options]) => ({ id, options: [...options].map(([oid, reqs]) => ({ id: oid, requirements: reqs })) })),
  };
}

/**
 * True when every required standalone requirement is met and, for each group that contains a
 * required requirement, at least one option has all its required requirements met.
 */
export function isPacketComplete(requirements: readonly PacketRequirement[], isMet: (requirement: PacketRequirement) => boolean): boolean {
  const { standalone, groups } = groupPacketRequirements(requirements);
  if (!standalone.every((r) => !r.required || isMet(r))) return false;
  return groups.every(
    (g) =>
      !g.options.some((o) => o.requirements.some((r) => r.required)) ||
      g.options.some((o) => o.requirements.every((r) => !r.required || isMet(r))),
  );
}
