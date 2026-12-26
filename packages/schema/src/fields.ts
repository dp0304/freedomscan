/**
 * What every kind of document can say of itself, without zod: a bundle that only shows documents (the first load of the
 * web app) takes these tables and leaves the schemas out, as with values.ts.
 */
import type { DocumentType, ReminderKind } from "./document.ts";

/** Changes within 1.x only add something (docs/specs/file-format.md, section 8). */
export const DOCUMENT_SCHEMA_VERSION = "freedomscan.document/1.0" as const;

/** The kinds of documents (App. A). */
export const DOCUMENT_TYPES = [
  "id_card",
  "passport",
  "drivers_license",
  "id_photo",
  "receipt",
  "invoice",
  "bill",
  "bank_statement",
  "pay_stub",
  "tax_form",
  "contract",
  "lease",
  "insurance_policy",
  "insurance_card",
  "warranty",
  "medical_record",
  "certificate",
  "business_card",
  "exam_paper",
  "mistake",
  "notes",
  "form",
  "other",
] as const;

export type FieldValueKind = "text" | "date" | "money" | "number" | "id" | "enum" | "list" | "period";

export interface FieldDef {
  key: string;
  kind: FieldValueKind;
  /** Masked in UI (e.g. "•••• 1234"), hidden from AI unless granted. */
  sensitive?: boolean;
  /** Fields that can create reminders (§8.15). */
  reminder?: ReminderKind;
}

const f = (key: string, kind: FieldValueKind, extra: Partial<FieldDef> = {}): FieldDef => ({ key, kind, ...extra });

/** Field catalog per document type (App. A). Keys are stable API identifiers. */
export const DOCUMENT_FIELDS: Record<DocumentType, FieldDef[]> = {
  id_card: [
    f("name", "text"),
    f("idNumber", "id", { sensitive: true }),
    f("birthDate", "date"),
    f("sex", "enum"),
    f("address", "text"),
    f("expiryDate", "date", { reminder: "id_expiry" }),
    f("issuer", "text"),
    f("country", "text"),
  ],
  passport: [
    f("name", "text"),
    f("passportNumber", "id", { sensitive: true }),
    f("nationality", "text"),
    f("birthDate", "date"),
    f("sex", "enum"),
    f("issueDate", "date"),
    f("expiryDate", "date", { reminder: "passport_expiry" }),
    f("issuingCountry", "text"),
  ],
  drivers_license: [
    f("name", "text"),
    f("licenseNumber", "id", { sensitive: true }),
    f("birthDate", "date"),
    f("expiryDate", "date", { reminder: "id_expiry" }),
    f("region", "text"),
    f("class", "text"),
  ],
  id_photo: [f("spec", "text"), f("size", "text"), f("background", "enum"), f("checks", "list")],
  receipt: [
    f("vendor", "text"),
    f("date", "date"),
    f("total", "money"),
    f("tax", "money"),
    f("currency", "text"),
    f("paymentMethod", "text"),
    f("cardLast4", "text"),
    f("category", "text"),
    f("returnBy", "date", { reminder: "return_by" }),
  ],
  invoice: [
    f("invoiceNumber", "text"),
    f("issuer", "text"),
    f("recipient", "text"),
    f("issueDate", "date"),
    f("dueDate", "date", { reminder: "payment_due" }),
    f("amount", "money"),
    f("currency", "text"),
    f("status", "enum"),
  ],
  bill: [
    f("institution", "text"),
    f("accountNumber", "id", { sensitive: true }),
    f("period", "period"),
    f("amountDue", "money"),
    f("dueDate", "date", { reminder: "payment_due" }),
  ],
  bank_statement: [
    f("bank", "text"),
    f("accountLast4", "text"),
    f("period", "period"),
    f("openingBalance", "money"),
    f("closingBalance", "money"),
  ],
  pay_stub: [
    f("employer", "text"),
    f("period", "period"),
    f("payDate", "date"),
    f("grossPay", "money"),
    f("netPay", "money"),
  ],
  tax_form: [
    f("formType", "text"),
    f("taxYear", "number"),
    f("payer", "text"),
    f("amount", "money"),
    f("taxpayerId", "id", { sensitive: true }),
  ],
  contract: [
    f("parties", "list"),
    f("title", "text"),
    f("effectiveDate", "date"),
    f("expiryDate", "date", { reminder: "contract_expiry" }),
    f("renewal", "text"),
    f("noticePeriodDays", "number"),
    f("noticeDeadline", "date", { reminder: "contract_notice" }),
    f("amount", "money"),
  ],
  lease: [
    f("landlord", "text"),
    f("address", "text"),
    f("startDate", "date"),
    f("endDate", "date", { reminder: "contract_expiry" }),
    f("monthlyRent", "money"),
    f("deposit", "money"),
    f("noticePeriodDays", "number"),
    f("noticeDeadline", "date", { reminder: "contract_notice" }),
    f("petClause", "text"),
  ],
  insurance_policy: [
    f("insurer", "text"),
    f("policyNumber", "id", { sensitive: true }),
    f("kind", "text"),
    f("insured", "text"),
    f("period", "period"),
    f("premium", "money"),
    f("renewalDate", "date", { reminder: "insurance_renewal" }),
  ],
  insurance_card: [
    f("insurer", "text"),
    f("memberId", "id", { sensitive: true }),
    f("insured", "text"),
    f("validUntil", "date", { reminder: "id_expiry" }),
  ],
  warranty: [
    f("product", "text"),
    f("brand", "text"),
    f("model", "text"),
    f("serialNumber", "text"),
    f("purchaseDate", "date"),
    f("warrantyExpiry", "date", { reminder: "warranty_expiry" }),
    f("purchasePlace", "text"),
  ],
  medical_record: [f("institution", "text"), f("date", "date"), f("kind", "text"), f("physician", "text")],
  certificate: [f("name", "text"), f("issuer", "text"), f("date", "date"), f("holder", "text")],
  business_card: [
    f("name", "text"),
    f("title", "text"),
    f("company", "text"),
    f("phone", "text"),
    f("email", "text"),
    f("address", "text"),
    f("website", "text"),
  ],
  exam_paper: [f("subject", "text"), f("date", "date"), f("score", "number"), f("questionCount", "number")],
  mistake: [
    f("subject", "text"),
    f("knowledgePoint", "text"),
    f("cause", "enum"),
    f("difficulty", "number"),
    f("reviewStatus", "enum"),
    f("nextReviewDate", "date", { reminder: "mistake_review" }),
  ],
  notes: [f("title", "text"), f("date", "date"), f("subject", "text")],
  form: [
    f("formName", "text"),
    f("issuer", "text"),
    f("formNumber", "text"),
    // A traveller's arrival card or customs declaration.
    f("name", "text"),
    f("passportNumber", "id", { sensitive: true }),
    f("nationality", "text"),
    f("birthDate", "date"),
    f("flight", "text"),
    f("date", "date"),
    f("sender", "text"),
    f("recipient", "text"),
    f("fields", "list"),
  ],
  other: [f("title", "text"), f("date", "date"), f("sender", "text")],
};

/** Types that default to "sensitive" (§9.1): IDs, passports, medical, tax, bank statements, insurance cards. */
export const SENSITIVE_DOCUMENT_TYPES: ReadonlySet<DocumentType> = new Set<DocumentType>([
  "id_card",
  "passport",
  "drivers_license",
  "tax_form",
  "medical_record",
  "bank_statement",
  "insurance_card",
  // Filed into the sensitive "insurance" folder by default (App. A); stays sensitive if moved.
  "insurance_policy",
]);
