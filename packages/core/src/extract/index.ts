/**
 * Field extraction dispatcher (§8.2, App. A). Every returned field carries a calibrated confidence and,
 * when the value came from OCR geometry, its page and box. Fields below `CONFIDENCE.high` are flagged
 * `needsReview` so the confirm sheet (App. C) can highlight them.
 */
import { CONFIDENCE, DOCUMENT_FIELDS, type DocumentType, type Field, type Locale, type RegionCode } from "@freedomscan/schema";
import type { OcrPage } from "../types.ts";
import { makeCtx, type Ctx } from "./shared.ts";
import { extractReceipt } from "./receipt.ts";
import { extractBankStatement, extractBill, extractInvoice, extractPayStub } from "./finance.ts";
import { extractTaxForm } from "./tax.ts";
import { extractDriversLicense, extractIdCard, extractPassport } from "./identity.ts";
import { extractContract, extractLease } from "./agreement.ts";
import { extractInsuranceCard, extractInsurancePolicy } from "./insurance.ts";
import {
  extractBusinessCard,
  extractCertificate,
  extractExamPaper,
  extractForm,
  extractMedicalRecord,
  extractMistake,
  extractNotes,
  extractOther,
  extractWarranty,
} from "./misc.ts";

const EXTRACTORS: Record<DocumentType, (ctx: Ctx) => Field[]> = {
  id_card: extractIdCard,
  passport: extractPassport,
  drivers_license: extractDriversLicense,
  id_photo: () => [],
  receipt: extractReceipt,
  invoice: extractInvoice,
  bill: extractBill,
  bank_statement: extractBankStatement,
  pay_stub: extractPayStub,
  tax_form: extractTaxForm,
  contract: extractContract,
  lease: extractLease,
  insurance_policy: extractInsurancePolicy,
  insurance_card: extractInsuranceCard,
  warranty: extractWarranty,
  medical_record: extractMedicalRecord,
  certificate: extractCertificate,
  business_card: extractBusinessCard,
  exam_paper: extractExamPaper,
  mistake: extractMistake,
  notes: extractNotes,
  form: extractForm,
  other: extractOther,
};

/**
 * Fields whose absence means the capture should be reviewed even when everything found is confident
 * (e.g. a receipt without a total).
 */
export const KEY_FIELDS: Partial<Record<DocumentType, string[]>> = {
  receipt: ["vendor", "date", "total"],
  invoice: ["issuer", "amount"],
  bill: ["institution", "amountDue", "dueDate"],
  bank_statement: ["bank", "period"],
  pay_stub: ["employer", "netPay"],
  tax_form: ["formType", "taxYear"],
  contract: ["parties"],
  lease: ["startDate", "endDate", "monthlyRent"],
  insurance_policy: ["insurer", "policyNumber"],
  insurance_card: ["insurer", "memberId"],
  warranty: ["product"],
  passport: ["name", "passportNumber", "expiryDate"],
  id_card: ["name", "idNumber"],
  drivers_license: ["name", "licenseNumber", "expiryDate"],
  medical_record: ["institution", "date"],
  certificate: ["name"],
  exam_paper: ["subject"],
};

export function missingKeyFields(type: DocumentType, fields: Pick<Field, "key">[]): string[] {
  const have = new Set(fields.map((f) => f.key));
  return (KEY_FIELDS[type] ?? []).filter((k) => !have.has(k));
}

export function extractFields(input: { type: DocumentType; pages: OcrPage[]; locale?: Locale; region?: RegionCode; now?: Date }): Field[] {
  const ctx = makeCtx(input);
  const raw = EXTRACTORS[input.type]?.(ctx) ?? [];
  const order = (DOCUMENT_FIELDS[input.type] ?? []).map((d) => d.key);
  const seen = new Set<string>();
  const out: Field[] = [];
  for (const f of raw) {
    if (seen.has(f.key) || !order.includes(f.key)) continue;
    if (f.value === null || f.value === "" || (Array.isArray(f.value) && f.value.length === 0)) continue;
    if (typeof f.value === "number" && !Number.isFinite(f.value)) continue;
    seen.add(f.key);
    const field: Field = { ...f };
    if (field.currency !== undefined && !/^[A-Z]{3}$/.test(field.currency)) delete field.currency;
    if (field.confidence < CONFIDENCE.high) field.needsReview = true;
    else delete field.needsReview;
    out.push(field);
  }
  out.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  return out;
}
