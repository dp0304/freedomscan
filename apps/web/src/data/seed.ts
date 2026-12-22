import type { Box, DefaultFolderKey, DocumentType, Field, LeadTime, Locale, ReminderKind, VersionAuthor } from "@freedomscan/schema";
import { DEFAULT_REMINDER_LEAD_TIMES } from "@freedomscan/schema";
import { buildMiniPdf, type MiniTextLine } from "../lib/miniPdf.ts";
import { addDays, isoDate } from "../lib/dates.ts";

/**
 * Sample documents for local mode (realistic, matching the design doc's examples §13.3, §13.9,
 * App. B/C). Dates are relative to today so the home screen always has something expiring.
 * Each sample is a real PDF with a selectable text layer; field boxes point at the right line so
 * "click a field → highlight the source" works.
 */

type Words = Record<"carInsurance" | "math" | "biology" | "lectureNotes" | "scanned" | "warranty" | "w2", [string, string, string]>;
const WORDS: Words = {
  carInsurance: ["Car insurance", "車險", "车险"],
  math: ["Math", "數學", "数学"],
  biology: ["Biology", "生物", "生物"],
  lectureNotes: ["Lecture notes", "上課筆記", "课堂笔记"],
  scanned: ["Scanned document", "掃描文件", "扫描文件"],
  warranty: ["Warranty", "保固", "保修"],
  w2: ["W-2", "W-2", "W-2"],
};

export interface SeedLabels {
  docType(type: DocumentType): string;
}

export interface SeedField {
  key: string;
  value: string | number | string[];
  currency?: string;
  confidence: number;
  /** [page (1-based), line index, part]. */
  at?: [number, number, ("left" | "right")?];
  needsReview?: boolean;
}

export interface SeedDocument {
  sampleKey: string;
  type: DocumentType;
  folderKey: DefaultFolderKey;
  /** Extra subfolder below the default folder (e.g. "2026" under Receipts, "Math" under Study). */
  subfolder?: string;
  title: string;
  documentDate: string | null;
  capturedAt: string;
  tags: string[];
  sensitive: boolean;
  typeConfidence: number;
  fields: Field[];
  reminders: { kind: ReminderKind; fieldKey: string; dueDate: string; leadTimes: LeadTime[]; enabled: boolean; title: string }[];
  versions: { author: VersionAuthor; reason: string; label?: string; daysAgo: number }[];
  pdf: Uint8Array;
  text: { page: number; text: string }[];
}

function w(key: keyof Words, locale: Locale): string {
  const [en, hant, hans] = WORDS[key];
  return locale === "zh-Hant" ? hant : locale === "zh-Hans" ? hans : en;
}

interface Spec {
  sampleKey: string;
  type: DocumentType;
  folderKey: DefaultFolderKey;
  subfolder?: string;
  title: (ctx: { d: (offset: number) => string; L: SeedLabels; locale: Locale }) => string;
  docOffset: number | null;
  capturedOffset: number;
  tags?: string[];
  sensitive?: boolean;
  typeConfidence?: number;
  pages: MiniTextLine[][];
  fields: SeedField[];
  reminders?: { kind: ReminderKind; fieldKey: string; offset: number; enabled?: boolean }[];
  versions?: { author: VersionAuthor; reason: string; label?: string; daysAgo: number }[];
}

function specs(now: Date): Spec[] {
  const d = (offset: number) => isoDate(addDays(now, offset));
  const us = (offset: number) => {
    const x = addDays(now, offset);
    return `${String(x.getMonth() + 1).padStart(2, "0")}/${String(x.getDate()).padStart(2, "0")}/${x.getFullYear()}`;
  };
  const year = now.getFullYear();
  return [
    {
      sampleKey: "receipt-costco",
      type: "receipt",
      folderKey: "finance_receipts",
      subfolder: String(year),
      title: ({ L }) => `${d(-12)} ${L.docType("receipt")} Costco 83.20`,
      docOffset: -12,
      capturedOffset: -12,
      tags: ["groceries"],
      typeConfidence: 0.97,
      pages: [
        [
          { text: "COSTCO WHOLESALE", size: 18, bold: true },
          { text: "Store #482 · 1600 Middle Rd, Mountain View, CA", size: 10 },
          { text: `${us(-12)} 18:22   Member 1110 8462 0198`, size: 10 },
          { text: "KS PAPER TOWELS 12PK", right: "23.99", gap: 10 },
          { text: "ORGANIC BANANAS 3LB", right: "4.49" },
          { text: "ROTISSERIE CHICKEN", right: "4.99" },
          { text: "KS OLIVE OIL 2L", right: "17.99" },
          { text: "SPARKLING WATER 35CT", right: "11.69" },
          { text: "MIXED NUTS 2.5LB", right: "13.95" },
          { text: "SUBTOTAL", right: "77.10", gap: 8 },
          { text: "TAX", right: "6.10" },
          { text: "TOTAL", right: "83.20", bold: true, size: 13 },
          { text: "VISA ending 4821   APPROVED", gap: 6 },
          { text: "Returns accepted within 90 days with receipt.", size: 9, gap: 10 },
          { text: "Thank you for shopping at Costco.", size: 9 },
        ],
      ],
      fields: [
        { key: "vendor", value: "Costco", confidence: 0.98, at: [1, 0, "left"] },
        { key: "date", value: d(-12), confidence: 0.95, at: [1, 2, "left"] },
        { key: "total", value: 83.2, currency: "USD", confidence: 0.96, at: [1, 11, "right"] },
        { key: "tax", value: 6.1, currency: "USD", confidence: 0.71, at: [1, 10, "right"], needsReview: true },
        { key: "currency", value: "USD", confidence: 0.9 },
        { key: "paymentMethod", value: "Visa", confidence: 0.9, at: [1, 12, "left"] },
        { key: "cardLast4", value: "4821", confidence: 0.93, at: [1, 12, "left"] },
        { key: "category", value: "Groceries", confidence: 0.8 },
      ],
    },
    {
      sampleKey: "lease-oak",
      type: "lease",
      folderKey: "home",
      title: ({ L }) => `${L.docType("lease")} 12 Oak St`,
      docOffset: -320,
      capturedOffset: -318,
      tags: ["rent"],
      typeConfidence: 0.94,
      pages: [
        [
          { text: "RESIDENTIAL LEASE AGREEMENT", size: 16, bold: true },
          { text: `This Lease is made on ${us(-320)} between Oak Props LLC ("Landlord")`, gap: 10 },
          { text: 'and Wang Ming and Lin Mei ("Tenant") for the premises at' },
          { text: "12 Oak St, Apt 3B, Springfield, IL 62704." },
          { text: "1. TERM", bold: true, gap: 10 },
          { text: `The term begins on ${us(-325)} and ends on ${us(40)}.` },
          { text: "2. RENT", bold: true, gap: 10 },
          { text: "Tenant shall pay monthly rent of $2,400.00 on the first day of each month." },
          { text: "3. SECURITY DEPOSIT", bold: true, gap: 10 },
          { text: "Tenant has paid a security deposit of $3,600.00." },
        ],
        [
          { text: "4. NOTICE PERIOD", bold: true },
          { text: "Either party may end this Lease at the end of the term by giving written" },
          { text: "notice at least 60 days before the end date. Without notice, the Lease" },
          { text: "renews month-to-month at the same rent." },
          { text: "5. PETS", bold: true, gap: 10 },
          { text: "One cat or one dog under 30 lb is allowed with a $300 pet deposit." },
          { text: "6. MAINTENANCE", bold: true, gap: 10 },
          { text: "Tenant keeps the premises clean and reports repairs within 7 days." },
        ],
        [
          { text: "SIGNATURES", bold: true },
          { text: "Landlord: Oak Props LLC, by Daniel Reyes, Property Manager", gap: 12 },
          { text: "Tenant: Wang Ming", gap: 8 },
          { text: "Tenant: Lin Mei", gap: 8 },
        ],
      ],
      fields: [
        { key: "landlord", value: "Oak Props LLC", confidence: 0.97, at: [1, 1, "left"] },
        { key: "address", value: "12 Oak St, Apt 3B, Springfield, IL 62704", confidence: 0.93, at: [1, 3, "left"] },
        { key: "startDate", value: d(-325), confidence: 0.95, at: [1, 5, "left"] },
        { key: "endDate", value: d(40), confidence: 0.95, at: [1, 5, "left"] },
        { key: "monthlyRent", value: 2400, currency: "USD", confidence: 0.97, at: [1, 7, "left"] },
        { key: "deposit", value: 3600, currency: "USD", confidence: 0.92, at: [1, 9, "left"] },
        { key: "noticePeriodDays", value: 60, confidence: 0.9, at: [2, 2, "left"] },
        { key: "noticeDeadline", value: d(-20), confidence: 0.88, at: [2, 2, "left"] },
        { key: "petClause", value: "One cat or one dog under 30 lb", confidence: 0.75, at: [2, 5, "left"] },
      ],
      reminders: [{ kind: "contract_notice", fieldKey: "noticeDeadline", offset: -20, enabled: true }],
      versions: [
        { author: { kind: "ai", name: "Claude", aiClientId: "claude" }, reason: "Added the tag “rent”", daysAgo: 200 },
        { author: { kind: "user", device: "Web" }, reason: "Rotated page 3", daysAgo: 30 },
      ],
    },
    {
      sampleKey: "passport-wang",
      type: "passport",
      folderKey: "ids",
      title: ({ L }) => `${L.docType("passport")} Wang Ming ${isoDate(addDays(now, 255)).slice(0, 4)}`,
      docOffset: -3398,
      capturedOffset: -60,
      sensitive: true,
      typeConfidence: 0.99,
      pages: [
        [
          { text: "PASSPORT", size: 18, bold: true },
          { text: "Type P   Code USA   Passport No. X12345678", gap: 8 },
          { text: "Surname: WANG", gap: 6 },
          { text: "Given names: MING" },
          { text: "Nationality: UNITED STATES OF AMERICA" },
          { text: "Date of birth: 14 MAR 1990" },
          { text: "Sex: M" },
          { text: `Date of issue: ${us(-3398)}` },
          { text: `Date of expiration: ${us(255)}` },
          { text: "Authority: United States Department of State" },
          { text: "P<USAWANG<<MING<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<", size: 10, gap: 14 },
          { text: "X123456784USA9003141M3709022<<<<<<<<<<<<<<04", size: 10 },
        ],
      ],
      fields: [
        { key: "name", value: "Wang Ming", confidence: 0.99, at: [1, 2, "left"] },
        { key: "passportNumber", value: "X12345678", confidence: 0.99, at: [1, 1, "left"] },
        { key: "nationality", value: "USA", confidence: 0.99, at: [1, 4, "left"] },
        { key: "birthDate", value: "1990-03-14", confidence: 0.98, at: [1, 5, "left"] },
        { key: "sex", value: "M", confidence: 0.99, at: [1, 6, "left"] },
        { key: "issueDate", value: d(-3398), confidence: 0.97, at: [1, 7, "left"] },
        { key: "expiryDate", value: d(255), confidence: 0.99, at: [1, 8, "left"] },
        { key: "issuingCountry", value: "USA", confidence: 0.99, at: [1, 1, "left"] },
      ],
      reminders: [{ kind: "passport_expiry", fieldKey: "expiryDate", offset: 255 }],
    },
    {
      sampleKey: "exam-math",
      type: "exam_paper",
      folderKey: "study",
      subfolder: "math",
      title: ({ L, locale }) => `${d(-3)} ${w("math", locale)} ${L.docType("exam_paper")}`,
      docOffset: -3,
      capturedOffset: -3,
      tags: ["midterm"],
      typeConfidence: 0.93,
      pages: [
        [
          { text: "Grade 11 Mathematics — Unit 4 Test", size: 15, bold: true },
          { text: "Name: Lin Xiao        Class: 11-3        Score: 86 / 100", gap: 8 },
          { text: "1. Solve for x: 2x + 7 = 19.", gap: 14 },
          { text: "   x = 6", indent: 12 },
          { text: "2. Factor completely: x^2 - 5x + 6.", gap: 10 },
          { text: "   (x - 2)(x - 3)", indent: 12 },
          { text: "3. Find the vertex of y = x^2 - 4x + 1.", gap: 10 },
          { text: "   (2, -3)", indent: 12 },
          { text: "4. Solve the system: x + y = 10, x - y = 2.", gap: 10 },
          { text: "   x = 6, y = 4", indent: 12 },
          { text: "5. A rectangle has perimeter 30 and area 56. Find its sides.", gap: 10 },
          { text: "   7 and 8", indent: 12 },
        ],
      ],
      fields: [
        { key: "subject", value: "Math", confidence: 0.92, at: [1, 0, "left"] },
        { key: "date", value: d(-3), confidence: 0.6, needsReview: true },
        { key: "score", value: 86, confidence: 0.9, at: [1, 1, "left"] },
        { key: "questionCount", value: 5, confidence: 0.85 },
      ],
      versions: [{ author: { kind: "device", device: "Web" }, reason: "Removed handwriting", label: "Blank", daysAgo: 2 }],
    },
    {
      sampleKey: "w2-acme",
      type: "tax_form",
      folderKey: "tax_year",
      title: () => `${year} W-2 Acme Inc`,
      docOffset: -5,
      capturedOffset: -4,
      tags: ["taxes"],
      sensitive: true,
      typeConfidence: 0.98,
      pages: [
        [
          { text: `Form W-2 Wage and Tax Statement ${year}`, size: 15, bold: true },
          { text: "a  Employee's social security number   ***-**-6789", gap: 10 },
          { text: "b  Employer identification number   94-1234567" },
          { text: "c  Employer: Acme Inc, 500 Market St, San Francisco, CA 94105" },
          { text: "e  Employee: Wang Ming" },
          { text: "1  Wages, tips, other compensation", right: "84,250.00", gap: 8 },
          { text: "2  Federal income tax withheld", right: "11,820.00" },
          { text: "3  Social security wages", right: "84,250.00" },
          { text: "4  Social security tax withheld", right: "5,223.50" },
          { text: "5  Medicare wages and tips", right: "84,250.00" },
          { text: "6  Medicare tax withheld", right: "1,221.63" },
        ],
      ],
      fields: [
        { key: "formType", value: "W-2", confidence: 0.99, at: [1, 0, "left"] },
        { key: "taxYear", value: year, confidence: 0.98, at: [1, 0, "left"] },
        { key: "payer", value: "Acme Inc", confidence: 0.97, at: [1, 3, "left"] },
        { key: "amount", value: 84250, currency: "USD", confidence: 0.96, at: [1, 5, "right"] },
        { key: "taxpayerId", value: "***-**-6789", confidence: 0.9, at: [1, 1, "left"] },
      ],
    },
    {
      sampleKey: "insurance-auto",
      type: "insurance_policy",
      folderKey: "insurance",
      title: ({ locale }) => `${w("carInsurance", locale)} Acme Mutual`,
      docOffset: -340,
      capturedOffset: -330,
      sensitive: true,
      typeConfidence: 0.91,
      pages: [
        [
          { text: "ACME MUTUAL — Auto Insurance Declarations", size: 15, bold: true },
          { text: "Policy number: AM-4471-2290-83", gap: 8 },
          { text: "Named insured: Wang Ming" },
          { text: `Policy period: ${us(-340)} to ${us(25)}` },
          { text: "Vehicle: 2021 Toyota RAV4, VIN 2T3P1RFV8MC123456" },
          { text: "Coverage", bold: true, gap: 10 },
          { text: "Bodily injury liability", right: "$100,000 / $300,000" },
          { text: "Property damage liability", right: "$100,000" },
          { text: "Collision deductible", right: "$500" },
          { text: "Total annual premium", right: "$1,284.00", bold: true, gap: 6 },
          { text: `Renewal date: ${us(25)}`, gap: 10 },
        ],
      ],
      fields: [
        { key: "insurer", value: "Acme Mutual", confidence: 0.97, at: [1, 0, "left"] },
        { key: "policyNumber", value: "AM-4471-2290-83", confidence: 0.96, at: [1, 1, "left"] },
        { key: "kind", value: "Auto", confidence: 0.9 },
        { key: "insured", value: "Wang Ming", confidence: 0.95, at: [1, 2, "left"] },
        { key: "premium", value: 1284, currency: "USD", confidence: 0.94, at: [1, 9, "right"] },
        { key: "renewalDate", value: d(25), confidence: 0.95, at: [1, 10, "left"] },
      ],
      reminders: [{ kind: "insurance_renewal", fieldKey: "renewalDate", offset: 25 }],
    },
    {
      sampleKey: "bill-pge",
      type: "bill",
      folderKey: "finance_bills",
      title: ({ L }) => `${d(-20).slice(0, 7)} PG&E ${L.docType("bill")}`,
      docOffset: -20,
      capturedOffset: -6,
      typeConfidence: 0.78,
      pages: [
        [
          { text: "PG&E Energy Statement", size: 15, bold: true },
          { text: "Account No. 4410 2290 58-3", gap: 8 },
          { text: `Statement date: ${us(-20)}` },
          { text: "Service: 12 Oak St, Apt 3B" },
          { text: "Electric delivery charges", right: "$61.20", gap: 10 },
          { text: "Electric generation charges", right: "$48.75" },
          { text: "Gas charges", right: "$32.42" },
          { text: "Amount due", right: "$142.37", bold: true, gap: 6 },
          { text: `Due date: ${us(7)}`, gap: 4 },
        ],
      ],
      fields: [
        { key: "institution", value: "PG&E", confidence: 0.82, at: [1, 0, "left"] },
        { key: "accountNumber", value: "4410229058-3", confidence: 0.9, at: [1, 1, "left"] },
        { key: "period", value: d(-50).slice(0, 7), confidence: 0.55, needsReview: true },
        { key: "amountDue", value: 142.37, currency: "USD", confidence: 0.93, at: [1, 7, "right"] },
        { key: "dueDate", value: d(7), confidence: 0.66, at: [1, 8, "left"], needsReview: true },
      ],
      reminders: [{ kind: "payment_due", fieldKey: "dueDate", offset: 7 }],
    },
    {
      sampleKey: "inbox-unknown",
      type: "other",
      folderKey: "inbox",
      title: ({ locale }) => `${d(-1)} ${w("scanned", locale)}`,
      docOffset: null,
      capturedOffset: -1,
      typeConfidence: 0.42,
      pages: [
        [
          { text: "Springfield Public Library", size: 14, bold: true },
          { text: "Notice of items checked out", gap: 6 },
          { text: "The Hidden Life of Trees — due back in 2 weeks", gap: 10 },
          { text: "Cosmos — due back in 2 weeks" },
          { text: "Renew online or call 217-555-0144.", gap: 10 },
        ],
      ],
      fields: [
        { key: "title", value: "Library checkout notice", confidence: 0.45, at: [1, 1, "left"] },
        { key: "sender", value: "Springfield Public Library", confidence: 0.62, at: [1, 0, "left"] },
      ],
    },
    {
      sampleKey: "warranty-dyson",
      type: "warranty",
      folderKey: "warranties",
      title: ({ locale }) => `${w("warranty", locale)} Dyson V15`,
      docOffset: -400,
      capturedOffset: -398,
      typeConfidence: 0.9,
      pages: [
        [
          { text: "Dyson Limited Warranty", size: 15, bold: true },
          { text: "Product: Dyson V15 Detect cordless vacuum", gap: 8 },
          { text: "Model: SV47   Serial: X4R-US-PKA1234A" },
          { text: `Purchased: ${us(-400)} at Best Buy` },
          { text: `Warranty valid until: ${us(330)}` },
          { text: "Keep this document and your receipt for warranty service.", size: 9, gap: 10 },
        ],
      ],
      fields: [
        { key: "product", value: "Dyson V15 Detect", confidence: 0.95, at: [1, 1, "left"] },
        { key: "brand", value: "Dyson", confidence: 0.98, at: [1, 0, "left"] },
        { key: "model", value: "SV47", confidence: 0.92, at: [1, 2, "left"] },
        { key: "serialNumber", value: "X4R-US-PKA1234A", confidence: 0.9, at: [1, 2, "left"] },
        { key: "purchaseDate", value: d(-400), confidence: 0.93, at: [1, 3, "left"] },
        { key: "warrantyExpiry", value: d(330), confidence: 0.94, at: [1, 4, "left"] },
        { key: "purchasePlace", value: "Best Buy", confidence: 0.9, at: [1, 3, "left"] },
      ],
      reminders: [{ kind: "warranty_expiry", fieldKey: "warrantyExpiry", offset: 330 }],
    },
    {
      sampleKey: "notes-biology",
      type: "notes",
      folderKey: "notes",
      title: ({ locale }) => `${d(-4)} ${w("biology", locale)} ${w("lectureNotes", locale)}`,
      docOffset: -4,
      capturedOffset: -4,
      tags: ["biology"],
      typeConfidence: 0.86,
      pages: [
        [
          { text: "Biology — Cell respiration", size: 15, bold: true },
          { text: "Glycolysis happens in the cytoplasm and makes 2 ATP per glucose.", gap: 10 },
          { text: "The Krebs cycle runs in the mitochondrial matrix." },
          { text: "The electron transport chain produces most of the ATP (about 34)." },
          { text: "Oxygen is the final electron acceptor; without it, cells ferment.", gap: 8 },
          { text: "Review: compare aerobic and anaerobic respiration for the quiz.", gap: 8 },
        ],
      ],
      fields: [
        { key: "title", value: "Cell respiration", confidence: 0.88, at: [1, 0, "left"] },
        { key: "date", value: d(-4), confidence: 0.7 },
        { key: "subject", value: "Biology", confidence: 0.9, at: [1, 0, "left"] },
      ],
    },
  ];
}

/** Folders the samples live in (plus inbox/archive), so seeding always has a home for them. */
export const SAMPLE_FOLDER_KEYS: DefaultFolderKey[] = [
  "inbox",
  "archive",
  "study",
  "notes",
  "mistakes",
  "ids",
  "finance",
  "finance_receipts",
  "finance_bills",
  "tax",
  "tax_year",
  "home",
  "insurance",
  "warranties",
];

export function subfolderLabel(sub: string, locale: Locale): string {
  if (sub === "math") return w("math", locale);
  return sub;
}

export function buildSampleDocuments(opts: { now: Date; locale: Locale; labels: SeedLabels }): SeedDocument[] {
  const { now, locale, labels } = opts;
  const d = (offset: number) => isoDate(addDays(now, offset));
  return specs(now).map((spec) => {
    const pdf = buildMiniPdf(spec.pages.map((lines) => ({ lines })), { title: spec.sampleKey });
    const boxOf = (at: SeedField["at"]): Box | undefined => {
      if (!at) return undefined;
      const [page, line, part] = at;
      return part === "right" ? (pdf.rightBoxes[page - 1]?.[line] ?? undefined) : pdf.lineBoxes[page - 1]?.[line];
    };
    const fields: Field[] = spec.fields.map((f) => ({
      key: f.key,
      value: f.value,
      ...(f.currency ? { currency: f.currency } : {}),
      confidence: f.confidence,
      ...(f.at ? { page: f.at[0], box: boxOf(f.at) } : {}),
      ...(f.needsReview || f.confidence < 0.85 ? { needsReview: true } : {}),
    }));
    const captured = addDays(now, spec.capturedOffset);
    captured.setHours(9 + (Math.abs(spec.capturedOffset) % 9), 12 + (Math.abs(spec.capturedOffset) % 40), 0, 0);
    return {
      sampleKey: spec.sampleKey,
      type: spec.type,
      folderKey: spec.folderKey,
      subfolder: spec.subfolder,
      title: spec.title({ d, L: labels, locale }),
      documentDate: spec.docOffset === null ? null : d(spec.docOffset),
      capturedAt: captured.toISOString(),
      tags: spec.tags ?? [],
      sensitive: spec.sensitive ?? false,
      typeConfidence: spec.typeConfidence ?? 0.9,
      fields,
      reminders: (spec.reminders ?? []).map((r) => ({
        kind: r.kind,
        fieldKey: r.fieldKey,
        dueDate: d(r.offset),
        leadTimes: DEFAULT_REMINDER_LEAD_TIMES[r.kind],
        enabled: r.enabled ?? true,
        title: spec.title({ d, L: labels, locale }),
      })),
      versions: spec.versions ?? [],
      pdf: pdf.bytes,
      text: spec.pages.map((lines, i) => ({
        page: i + 1,
        text: lines.map((l) => (l.right ? `${l.text} ${l.right}` : l.text)).join("\n"),
      })),
    };
  });
}
