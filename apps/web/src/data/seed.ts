import type { Box, DefaultFolderKey, DocumentType, Field, LeadTime, Locale, ReminderKind, VersionAuthor } from "@freedomscan/schema";
import { DEFAULT_REMINDER_LEAD_TIMES } from "@freedomscan/schema";
import { buildMiniPdf, textWidth, type MiniFonts, type MiniPathStep, type MiniShape, type MiniTextPage } from "../lib/miniPdf.ts";
import { addDays, isoDate } from "../lib/dates.ts";
import { barcode, checkMark, cross, diamond, INK, issuedTenYearsBefore, MONTHS, passportPage, Sheet, signature, wrap, type PassportWords } from "./seed-kit.ts";

/**
 * Sample documents for local mode (realistic, matching the design doc's examples §13.3, §13.9,
 * App. B/C). Dates are relative to today so the home screen always has something expiring.
 * Each sample is a real PDF with a selectable text layer, laid out like the real document; field
 * boxes point at the right text so "click a field → highlight the source" works.
 * Whoever changes them raises `SAMPLE_REVISION` in local-source.ts.
 */

export type Localized = [en: string, zhHant: string, zhHans: string];
type WordKey =
  | "carInsurance"
  | "math"
  | "biology"
  | "lectureNotes"
  | "scanned"
  | "warranty"
  | "w2"
  | "versionOriginal"
  | "versionBlank"
  | "reasonTagRent"
  | "reasonRotated"
  | "reasonHandwriting";
export const WORDS: Record<WordKey, Localized> = {
  carInsurance: ["Car insurance", "車險", "车险"],
  math: ["Math", "數學", "数学"],
  biology: ["Biology", "生物", "生物"],
  lectureNotes: ["Lecture notes", "上課筆記", "课堂笔记"],
  scanned: ["Scanned document", "掃描文件", "扫描文件"],
  warranty: ["Warranty", "保固", "保修"],
  w2: ["W-2", "W-2", "W-2"],
  versionOriginal: ["Original", "原始版", "原始版"],
  versionBlank: ["Blank", "空白版", "空白版"],
  reasonTagRent: ["Added the tag “rent”", "加上標籤「房租」", "添加了标签“房租”"],
  reasonRotated: ["Rotated page 3", "旋轉了第 3 頁", "旋转了第 3 页"],
  reasonHandwriting: ["Removed handwriting", "移除了手寫筆跡", "移除了手写笔迹"],
};

/** Sample tags, localized like everything else a person sees (no English tags in a Chinese UI). */
type TagKey = "groceries" | "rent" | "midterm" | "taxes" | "biology";
const TAGS: Record<TagKey, Localized> = {
  groceries: ["groceries", "日用品", "日用品"],
  rent: ["rent", "房租", "房租"],
  midterm: ["midterm", "期中考", "期中考"],
  taxes: ["taxes", "報稅", "报税"],
  biology: ["biology", "生物", "生物"],
};

/** Every spelling a sample tag has had, for refreshing libraries seeded in another language. */
export const SAMPLE_TAG_SPELLINGS: ReadonlySet<string> = new Set(Object.values(TAGS).flat());

export interface SeedLabels {
  docType(type: DocumentType): string;
}

export interface SeedField {
  key: string;
  /** `{ words }`: a label the app derived (category, subject…), shown in the library's language. */
  value: string | number | string[] | { words: Localized };
  currency?: string;
  confidence: number;
  /** [page (1-based), line index or line id, part]. */
  at?: [number, number | string, ("left" | "right")?];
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
  /** Label of version 1 (exam papers keep an "Original", §8.6). */
  originalLabel?: string;
  pdf: Uint8Array;
  text: { page: number; text: string }[];
  /** What the page is written in. */
  language: string;
  fileName: string;
}

function pick([en, hant, hans]: Localized, locale: Locale): string {
  return locale === "zh-Hant" ? hant : locale === "zh-Hans" ? hans : en;
}

function w(key: WordKey, locale: Locale): string {
  return pick(WORDS[key], locale);
}

export interface Spec {
  sampleKey: string;
  type: DocumentType;
  folderKey: DefaultFolderKey;
  subfolder?: string;
  title: (ctx: { d: (offset: number) => string; L: SeedLabels; locale: Locale }) => string;
  docOffset: number | null;
  capturedOffset: number;
  tags?: TagKey[];
  sensitive?: boolean;
  typeConfidence?: number;
  pages: MiniTextPage[];
  fields: SeedField[];
  reminders?: { kind: ReminderKind; fieldKey: string; offset: number; enabled?: boolean }[];
  versions?: { author: VersionAuthor; reason: WordKey; label?: WordKey; daysAgo: number }[];
}

/** Of the country that specimens of passports come from: no real one. */
const PASSPORT: PassportWords = {
  title: "PASSPORT",
  code: "UTO",
  country: "UTOPIA",
  nationality: "UTOPIAN",
  surname: "WANG",
  given: "MING",
  birthPlace: "SPRINGFIELD",
  authority: "Utopia Passport Office",
  labels: ["Type", "Code", "Passport No.", "Surname", "Given Names", "Nationality", "Date of birth", "Sex", "Place of birth", "Date of issue", "Authority", "Date of expiration", "Signature"],
};

function specs(now: Date): Spec[] {
  const d = (offset: number) => isoDate(addDays(now, offset));
  const at = (offset: number) => addDays(now, offset);
  const issued = issuedTenYearsBefore(now, 255);
  const us = (offset: number) => {
    const x = at(offset);
    return `${String(x.getMonth() + 1).padStart(2, "0")}/${String(x.getDate()).padStart(2, "0")}/${x.getFullYear()}`;
  };
  /** "December 21, 2026" (letters). */
  const long = (offset: number) => {
    const x = at(offset);
    return `${MONTHS[x.getMonth()]} ${x.getDate()}, ${x.getFullYear()}`;
  };
  const year = now.getFullYear();
  return [
    {
      sampleKey: "receipt-costco",
      type: "receipt",
      folderKey: "finance_receipts",
      subfolder: String(year),
      title: ({ L }) => `${d(-12)} ${L.docType("receipt")} Sunlight Market 83.20`,
      docOffset: -12,
      capturedOffset: -12,
      tags: ["groceries"],
      typeConfidence: 0.97,
      pages: [receiptPage(us(-12))],
      fields: [
        { key: "vendor", value: "Sunlight Market", confidence: 0.98, at: [1, "vendor"] },
        { key: "date", value: d(-12), confidence: 0.95, at: [1, "date"] },
        { key: "total", value: 83.2, currency: "USD", confidence: 0.96, at: [1, "total", "right"] },
        { key: "tax", value: 6.1, currency: "USD", confidence: 0.71, at: [1, "tax", "right"], needsReview: true },
        { key: "currency", value: "USD", confidence: 0.9 },
        { key: "paymentMethod", value: "Visa", confidence: 0.9, at: [1, "card"] },
        { key: "cardLast4", value: "4821", confidence: 0.93, at: [1, "card"] },
        { key: "category", value: { words: ["Groceries", "生活雜貨", "日用杂货"] }, confidence: 0.8 },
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
      pages: leasePages({ made: us(-320), start: us(-325), end: us(40) }),
      fields: [
        { key: "landlord", value: "Oak Props LLC", confidence: 0.97, at: [1, "landlord"] },
        { key: "address", value: "12 Oak St, Apt 3B, Springfield, IL 62704", confidence: 0.93, at: [1, "address"] },
        { key: "startDate", value: d(-325), confidence: 0.95, at: [1, "term"] },
        { key: "endDate", value: d(40), confidence: 0.95, at: [1, "term"] },
        { key: "monthlyRent", value: 2400, currency: "USD", confidence: 0.97, at: [1, "rent"] },
        { key: "deposit", value: 3600, currency: "USD", confidence: 0.92, at: [1, "deposit"] },
        { key: "noticePeriodDays", value: 60, confidence: 0.9, at: [2, "notice"] },
        { key: "noticeDeadline", value: d(-20), confidence: 0.88, at: [2, "notice"] },
        { key: "petClause", value: "One cat or one dog under 30 lb", confidence: 0.91, at: [2, "pets"] },
      ],
      reminders: [{ kind: "contract_notice", fieldKey: "noticeDeadline", offset: -20, enabled: true }],
      versions: [
        { author: { kind: "ai", name: "Claude", aiClientId: "claude" }, reason: "reasonTagRent", daysAgo: 200 },
        { author: { kind: "user", device: "Web" }, reason: "reasonRotated", daysAgo: 30 },
      ],
    },
    {
      sampleKey: "passport-wang",
      type: "passport",
      folderKey: "ids",
      title: ({ L }) => `${L.docType("passport")} Wang Ming ${isoDate(addDays(now, 255)).slice(0, 4)}`,
      docOffset: issued,
      capturedOffset: -60,
      sensitive: true,
      typeConfidence: 0.99,
      pages: [passportPage({ issued: at(issued), expires: at(255), words: PASSPORT })],
      fields: [
        { key: "name", value: "Wang Ming", confidence: 0.99, at: [1, "surname"] },
        { key: "passportNumber", value: "X12345678", confidence: 0.99, at: [1, "number"] },
        { key: "nationality", value: "UTO", confidence: 0.99, at: [1, "nationality"] },
        { key: "birthDate", value: "1990-03-14", confidence: 0.98, at: [1, "birth"] },
        { key: "sex", value: "M", confidence: 0.99, at: [1, "sex"] },
        { key: "issueDate", value: d(issued), confidence: 0.97, at: [1, "issued"] },
        { key: "expiryDate", value: d(255), confidence: 0.99, at: [1, "expires"] },
        { key: "issuingCountry", value: "UTO", confidence: 0.99, at: [1, "code"] },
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
      pages: [examPage()],
      fields: [
        { key: "subject", value: { words: WORDS.math }, confidence: 0.92, at: [1, "subject"] },
        { key: "date", value: d(-3), confidence: 0.92 },
        { key: "score", value: 86, confidence: 0.9, at: [1, "score"] },
        { key: "questionCount", value: 5, confidence: 0.85 },
      ],
      versions: [{ author: { kind: "device", device: "Web" }, reason: "reasonHandwriting", label: "versionBlank", daysAgo: 2 }],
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
      pages: [w2Page(year)],
      fields: [
        { key: "formType", value: "W-2", confidence: 0.99, at: [1, "form"] },
        { key: "taxYear", value: year, confidence: 0.98, at: [1, "year"] },
        { key: "payer", value: "Acme Inc", confidence: 0.97, at: [1, "payer"] },
        { key: "amount", value: 84250, currency: "USD", confidence: 0.96, at: [1, "wages"] },
        { key: "taxpayerId", value: "***-**-6789", confidence: 0.9, at: [1, "ssn"] },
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
      pages: [insurancePage({ from: us(-340), to: us(25) })],
      fields: [
        { key: "insurer", value: "Acme Mutual", confidence: 0.97, at: [1, "insurer"] },
        { key: "policyNumber", value: "AM-4471-2290-83", confidence: 0.96, at: [1, "policy"] },
        { key: "kind", value: { words: ["Auto", "汽車", "汽车"] }, confidence: 0.9 },
        { key: "insured", value: "Wang Ming", confidence: 0.95, at: [1, "insured"] },
        { key: "premium", value: 1284, currency: "USD", confidence: 0.94, at: [1, "premium", "right"] },
        { key: "renewalDate", value: d(25), confidence: 0.95, at: [1, "renewal"] },
      ],
      reminders: [{ kind: "insurance_renewal", fieldKey: "renewalDate", offset: 25 }],
    },
    {
      sampleKey: "bill-pge",
      type: "bill",
      folderKey: "finance_bills",
      title: ({ L }) => `${d(-20).slice(0, 7)} Clear River Energy ${L.docType("bill")}`,
      docOffset: -20,
      capturedOffset: -14,
      typeConfidence: 0.78,
      pages: [billPage({ statement: us(-20), due: us(7), month: at(-20).getMonth() })],
      fields: [
        { key: "institution", value: "Clear River Energy", confidence: 0.82, at: [1, "institution"] },
        { key: "accountNumber", value: "4410229058-3", confidence: 0.9, at: [1, "account"] },
        { key: "period", value: d(-50).slice(0, 7), confidence: 0.55, needsReview: true },
        { key: "amountDue", value: 142.37, currency: "USD", confidence: 0.93, at: [1, "amountDue"] },
        { key: "dueDate", value: d(7), confidence: 0.66, at: [1, "dueDate"], needsReview: true },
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
      pages: [letterPage({ date: long(-1), due: us(13) })],
      fields: [
        { key: "title", value: { words: ["Library checkout notice", "圖書館借閱通知", "图书馆借阅通知"] }, confidence: 0.45, at: [1, "subject"] },
        { key: "sender", value: "Springfield Public Library", confidence: 0.62, at: [1, "sender"] },
      ],
    },
    {
      sampleKey: "warranty-dyson",
      type: "warranty",
      folderKey: "warranties",
      title: ({ locale }) => `${w("warranty", locale)} Breeze V15`,
      docOffset: -400,
      capturedOffset: -398,
      typeConfidence: 0.9,
      pages: [warrantyPage({ purchased: us(-400), until: us(330) })],
      fields: [
        { key: "product", value: "Breeze V15", confidence: 0.95, at: [1, "product"] },
        { key: "brand", value: "Breeze", confidence: 0.98, at: [1, "brand"] },
        { key: "model", value: "BZ-V15", confidence: 0.92, at: [1, "model"] },
        { key: "serialNumber", value: "BZ15-0412-1234A", confidence: 0.9, at: [1, "serial"] },
        { key: "purchaseDate", value: d(-400), confidence: 0.93, at: [1, "purchased"] },
        { key: "warrantyExpiry", value: d(330), confidence: 0.94, at: [1, "until"] },
        { key: "purchasePlace", value: "Sunlight Electronics", confidence: 0.9, at: [1, "retailer"] },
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
      pages: [notesPage(`${MONTHS[at(-4).getMonth()]!.slice(0, 3)} ${at(-4).getDate()}`)],
      fields: [
        { key: "title", value: { words: ["Cell respiration", "細胞呼吸", "细胞呼吸"] }, confidence: 0.88, at: [1, "title"] },
        { key: "date", value: d(-4), confidence: 0.9 },
        { key: "subject", value: { words: WORDS.biology }, confidence: 0.9, at: [1, "title"] },
      ],
    },
  ];
}

/** A thermal till receipt: narrow, monospaced, dashed rules, barcode. */
function receiptPage(date: string): MiniTextPage {
  const ink = "#2A2A2A";
  const s = new Sheet(226, 0, 16, 10);
  const mono = { mono: true, size: 8, color: ink } as const;
  const dashed = (gap = 7) => {
    s.space(gap);
    s.rule(s.y, { stroke: "#7A7A7A", lineWidth: 0.7, dash: [2.4, 1.8] });
    s.space(1);
  };
  s.line("SUNLIGHT", { size: 26, bold: true, align: "center", color: ink, tracking: 0.5, id: "vendor" });
  s.line("MARKET", { size: 8.5, bold: true, align: "center", color: ink, tracking: 3.2, leading: 1.3 });
  s.line("Store 482 · 16 Middle Rd", { size: 7.5, align: "center", color: ink, gap: 6 });
  s.line("Springfield, IL 62704", { size: 7.5, align: "center", color: ink });
  dashed();
  s.line(`${date}  18:22`, { ...mono, align: "center", id: "date" });
  s.line("Member 1110 8462 0198", { ...mono, align: "center" });
  dashed();
  const items: [string, string][] = [
    ["1093442 PAPER TOWELS 12PK", "23.99"],
    ["  30669 ORGANIC BANANAS 3LB", "4.49"],
    ["  87745 ROTISSERIE CHICKEN", "4.99"],
    ["1155011 OLIVE OIL 2L", "17.99"],
    ["1426783 SPARKLING WATER 35CT", "11.69"],
    ["1032268 MIXED NUTS 2.5LB", "13.95"],
  ];
  items.forEach(([item, price], i) => s.line(item, { ...mono, right: price, gap: i === 0 ? 3 : 0 }));
  dashed();
  s.line("SUBTOTAL", { ...mono, right: "77.10", gap: 2 });
  s.line("TAX", { ...mono, right: "6.10", id: "tax" });
  s.line("**** TOTAL", { ...mono, size: 10.5, bold: true, right: "83.20", id: "total", gap: 2 });
  s.line("VISA ending 4821   APPROVED", { ...mono, size: 7.5, gap: 8, id: "card" });
  s.line("AUTH 0049A2   CHIP READ", { ...mono, size: 7.5 });
  dashed();
  s.line("TOTAL NUMBER OF ITEMS SOLD = 6", { ...mono, size: 7.5, align: "center", gap: 2 });
  s.line("Returns accepted within 90 days with receipt.", { size: 6.8, align: "center", color: ink, gap: 4 });
  s.line("Thank you for your visit.", { size: 7.5, bold: true, align: "center", color: ink });
  s.space(12);
  s.draw(...barcode(113, s.y, 150, 28, 482, ink));
  s.space(28);
  s.line("21048200912262218", { ...mono, size: 6.5, align: "center", leading: 1.6 });
  return s.page({ height: Math.ceil(s.y + 22) });
}

/** A three-page residential lease: basic terms, numbered clauses, initials, signatures. */
function leasePages(dates: { made: string; start: string; end: string }): MiniTextPage[] {
  const body = { size: 10.5, color: INK.text, leading: 1.5 } as const;
  const heading = (s: Sheet, text: string) => s.line(text, { size: 10.5, bold: true, color: INK.text, gap: 11 });
  const footer = (s: Sheet, n: number, initials: boolean) => {
    s.rule(738, { stroke: INK.rule, lineWidth: 0.6 });
    s.text(72, 756, "Residential Lease · 12 Oak St, Apt 3B", { size: 8, color: INK.faint });
    s.text(306, 756, `Page ${n} of 3`, { size: 8, color: INK.faint, align: "center" });
    if (initials) {
      s.text(450, 756, "Initials", { size: 8, color: INK.faint });
      s.rule(758, { stroke: INK.faint, lineWidth: 0.5 }, 484, 508).rule(758, { stroke: INK.faint, lineWidth: 0.5 }, 516, 540);
      s.text(487, 754, "WM", { size: 10, color: INK.pen }).text(520, 754, "LM", { size: 10, color: INK.pen });
    }
  };

  const p1 = new Sheet(612, 792, 72, 58);
  p1.line("RESIDENTIAL LEASE AGREEMENT", { size: 18, bold: true, align: "center", color: INK.text, tracking: 0.6 });
  p1.rule(p1.y + 10, { stroke: INK.text, lineWidth: 1.4 }).rule(p1.y + 13.5, { stroke: INK.text, lineWidth: 0.5 });
  p1.line("State of Illinois · Standard Form RL-1", { size: 8.5, align: "center", color: INK.muted, gap: 16 });
  p1.line(`This Lease is made on ${dates.made} between Oak Props LLC ("Landlord")`, { ...body, gap: 16, id: "landlord" });
  p1.line('and Wang Ming and Lin Mei ("Tenant") for the premises at', body);
  p1.line("12 Oak St, Apt 3B, Springfield, IL 62704.", { ...body, id: "address" });
  // Basic terms.
  const terms: [string, string][] = [
    ["Premises", "12 Oak St, Apt 3B, Springfield, IL 62704"],
    ["Term", `${dates.start} to ${dates.end}`],
    ["Monthly rent", "$2,400.00, due on the 1st"],
    ["Security deposit", "$3,600.00"],
  ];
  const top = p1.y + 14;
  p1.draw({ kind: "rect", x: 72, y: top, w: 132, h: terms.length * 22, fill: "#EEF0F3" });
  p1.draw({ kind: "rect", x: 72, y: top, w: 468, h: terms.length * 22, stroke: "#9AA1AB", lineWidth: 0.7 });
  terms.forEach(([what, value], i) => {
    if (i > 0) p1.rule(top + i * 22, { stroke: "#C3C8CF", lineWidth: 0.6 }, 72, 540);
    p1.text(82, top + i * 22 + 15, what, { size: 9, bold: true, color: INK.text });
    p1.text(214, top + i * 22 + 15, value, { size: 9.5, color: INK.text });
  });
  p1.y = top + terms.length * 22 + 4;
  heading(p1, "1. TERM");
  p1.line(`The term begins on ${dates.start} and ends on ${dates.end}.`, { ...body, id: "term" });
  p1.paragraph("Subletting or assigning this Lease requires the Landlord's written consent, which will not be unreasonably withheld.", body);
  heading(p1, "2. RENT");
  p1.line("Tenant shall pay monthly rent of $2,400.00 on the first day of each month.", { ...body, id: "rent" });
  p1.paragraph(
    "Rent is paid by bank transfer to the account the Landlord names in writing. A late fee of $75.00 applies to rent received after the fifth day of the month. Returned payments incur a $35.00 charge.",
    body,
  );
  heading(p1, "3. SECURITY DEPOSIT");
  p1.line("Tenant has paid a security deposit of $3,600.00.", { ...body, id: "deposit" });
  p1.paragraph(
    "The deposit is held in a separate account and returned within 30 days after the Tenant moves out, less the reasonable cost of repairing damage beyond normal wear and tear, with an itemized statement of any deductions.",
    body,
  );
  heading(p1, "4. USE OF PREMISES");
  p1.paragraph(
    "The Premises may be used only as a private residence. The Tenant follows the building rules, keeps noise to a reasonable level between 10 pm and 7 am, and does not run a business that brings customers to the Premises.",
    body,
  );
  heading(p1, "5. OCCUPANTS");
  p1.paragraph("Only the Tenant and the Tenant's immediate family may live at the Premises. Guests may stay up to 14 days in any six-month period.", body);
  footer(p1, 1, true);

  const p2 = new Sheet(612, 792, 72, 58);
  heading(p2, "6. NOTICE PERIOD");
  p2.line("Either party may end this Lease at the end of the term by giving written", body);
  p2.line("notice at least 60 days before the end date. Without notice, the Lease", { ...body, id: "notice" });
  p2.line("renews month-to-month at the same rent.", body);
  heading(p2, "7. PETS");
  p2.line("One cat or one dog under 30 lb is allowed with a $300 pet deposit.", { ...body, id: "pets" });
  p2.paragraph("Tenant is responsible for any damage caused by the pet and keeps it from disturbing other residents.", body);
  heading(p2, "8. MAINTENANCE");
  p2.line("Tenant keeps the premises clean and reports repairs within 7 days.", body);
  p2.paragraph(
    "The Landlord keeps the building, heating, plumbing and electrical systems in good repair. The Tenant replaces light bulbs and smoke detector batteries and keeps drains clear.",
    body,
  );
  heading(p2, "9. ENTRY BY LANDLORD");
  p2.paragraph(
    "The Landlord may enter the Premises at reasonable times to inspect, make repairs or show the Premises to prospective tenants, after giving at least 24 hours' notice, except in an emergency.",
    body,
  );
  heading(p2, "10. ALTERATIONS");
  p2.paragraph(
    "The Tenant makes no alterations, painting or installations without the Landlord's written consent. Approved changes become part of the Premises unless agreed otherwise.",
    body,
  );
  heading(p2, "11. UTILITIES");
  p2.paragraph("The Tenant pays for electricity, gas, internet and telephone. The Landlord pays for water, sewer and trash collection.", body);
  heading(p2, "12. INSURANCE");
  p2.paragraph(
    "The Landlord insures the building. The Tenant is encouraged to carry renter's insurance for personal property and liability, as the Landlord's policy does not cover the Tenant's belongings.",
    body,
  );
  heading(p2, "13. QUIET ENJOYMENT");
  p2.paragraph(
    "As long as the Tenant pays rent and keeps the promises in this Lease, the Tenant may occupy the Premises without interference from the Landlord.",
    body,
  );
  footer(p2, 2, true);

  const p3 = new Sheet(612, 792, 72, 58);
  heading(p3, "14. ENTIRE AGREEMENT");
  p3.paragraph(
    "This Lease is the entire agreement between the parties. Any change must be in writing and signed by both parties. If any part of this Lease is invalid, the rest remains in effect.",
    body,
  );
  heading(p3, "SIGNATURES");
  p3.paragraph("By signing below, the parties agree to all the terms of this Lease.", body);
  const signer = (name: string, y: number, seed: number) => {
    p3.draw(signature(84, y - 4, 150, seed));
    p3.rule(y, { stroke: INK.text, lineWidth: 0.7 }, 72, 300).rule(y, { stroke: INK.text, lineWidth: 0.7 }, 360, 540);
    p3.text(72, y + 13, name, { size: 9, color: INK.text });
    p3.text(360, y - 5, dates.made, { size: 10, color: INK.pen });
    p3.text(360, y + 13, "Date", { size: 9, color: INK.muted });
  };
  p3.y += 14;
  p3.line("Landlord: Oak Props LLC, by Daniel Reyes, Property Manager", { ...body, gap: 10 });
  signer("Daniel Reyes, Property Manager", p3.y + 44, 11);
  p3.y += 66;
  p3.line("Tenant: Wang Ming", body);
  signer("Wang Ming", p3.y + 44, 23);
  p3.y += 66;
  p3.line("Tenant: Lin Mei", body);
  signer("Lin Mei", p3.y + 44, 37);
  footer(p3, 3, false);
  return [p1.page(), p2.page(), p3.page()];
}

/** A marked maths test: score box circled in red, handwritten answers, ticks and a cross. */
function examPage(): MiniTextPage {
  const s = new Sheet(612, 792, 56);
  const hand = { size: 13, color: INK.pen } as const;
  s.text(56, 50, "Springfield High School · Mathematics Department", { size: 8.5, color: INK.muted });
  s.text(556, 50, "Unit 4 · Quadratics", { size: 8.5, color: INK.muted, align: "right" });
  s.rule(58, { stroke: INK.rule, lineWidth: 0.8 });
  s.text(56, 96, "Grade 11 Mathematics — Unit 4 Test", { size: 17, bold: true, color: INK.text, id: "subject" });
  s.text(56, 128, "Name:", { size: 10, color: INK.muted });
  s.text(94, 126, "Lin Xiao", hand);
  s.rule(131, { stroke: INK.faint, lineWidth: 0.5 }, 90, 228);
  s.text(244, 128, "Class:", { size: 10, color: INK.muted });
  s.text(280, 126, "11-3", hand);
  s.rule(131, { stroke: INK.faint, lineWidth: 0.5 }, 276, 336);
  // Score box.
  s.draw({ kind: "rect", x: 440, y: 70, w: 116, h: 66, radius: 6, stroke: INK.text, lineWidth: 1 });
  s.text(452, 86, "Score", { size: 8.5, color: INK.muted });
  s.text(498, 122, "86 / 100", { size: 22, bold: true, color: INK.red, align: "center", id: "score" });
  s.draw({ kind: "ellipse", cx: 498, cy: 114, rx: 50, ry: 18, stroke: INK.red, lineWidth: 1.6, over: true });
  s.draw({ kind: "rect", x: 56, y: 150, w: 500, h: 26, radius: 4, fill: "#F1F2F4" });
  s.text(68, 167, "Show all your work. Calculators are not allowed. Time: 45 minutes.", { size: 9, color: INK.muted });
  const questions: { q: string; a: string; work?: string; mark: "ok" | "wrong"; note?: string; fix?: string }[] = [
    { q: "Solve for x: 2x + 7 = 19.", a: "x = 6", work: "2x = 12", mark: "ok" },
    { q: "Factor completely: x^2 - 5x + 6.", a: "(x - 2)(x - 3)", mark: "ok" },
    { q: "Find the vertex of y = x^2 - 4x + 1.", a: "(2, 5)", work: "x = -b/2a = 2", mark: "wrong", note: "-10", fix: "(2, -3)" },
    { q: "Solve the system: x + y = 10, x - y = 2.", a: "x = 6, y = 4", work: "2x = 12", mark: "ok" },
    { q: "A rectangle has perimeter 30 and area 56. Find its sides.", a: "7 and 8", mark: "ok", note: "-4 show work" },
  ];
  questions.forEach((item, i) => {
    const y = 212 + i * 104;
    s.text(56, y, `${i + 1}.`, { size: 11, bold: true, color: INK.text });
    s.text(76, y, item.q, { size: 11, color: INK.text });
    s.text(100, y + 30, item.a, hand);
    s.rule(y + 35, { stroke: INK.rule, lineWidth: 0.6 }, 92, 380);
    if (item.work) s.text(100, y + 56, item.work, { ...hand, size: 11, color: "#4A5F9E" });
    if (item.mark === "ok") s.draw(checkMark(404, y + 26));
    else s.draw(...cross(404, y + 26));
    if (item.note) s.text(436, y + 30, item.note, { size: 11, bold: true, color: INK.red });
    if (item.fix) s.text(480, y + 30, item.fix, { size: 12, color: INK.red });
  });
  s.text(306, 760, "Page 1 of 1", { size: 8, color: INK.faint, align: "center" });
  return s.page();
}

/** Form W-2, copy B: box grid with typed amounts, then the notice to the employee. */
function w2Page(year: number): MiniTextPage {
  const s = new Sheet(612, 792, 36);
  const L = 36;
  const R = 576;
  const M = 306;
  const C = 441;
  const grid = { stroke: "#222222", lineWidth: 0.85 } as const;
  const label = { size: 5.8, color: "#333333" } as const;
  const typed = { mono: true, bold: true, size: 9.5, color: "#111111" } as const;
  const hline = (y: number, x1 = L, x2 = R) => s.draw({ kind: "line", x1, y1: y, x2, y2: y, ...grid });
  const vline = (x: number, y1: number, y2: number) => s.draw({ kind: "line", x1: x, y1, x2: x, y2, ...grid });
  // Outer frame and main divisions.
  s.draw({ kind: "rect", x: L, y: 40, w: R - L, h: 262, stroke: "#222222", lineWidth: 1.6 });
  s.draw({ kind: "rect", x: M, y: 211, w: C - M, h: 29.5, fill: "#E4E4E4" });
  hline(66);
  vline(M, 40, 270);
  // Left column.
  for (const y of [92, 158, 184, 218]) hline(y, L, M);
  s.text(40, 48, "a  Employee's social security number", label);
  s.text(48, 61, "***-**-6789", { ...typed, id: "ssn" });
  s.text(M + 6, 48, "OMB No. 1545-0008", label);
  s.text(40, 74, "b  Employer identification number (EIN)", label);
  s.text(48, 87, "94-1234567", typed);
  s.text(40, 100, "c  Employer's name, address, and ZIP code", label);
  s.text(48, 115, "Acme Inc", { ...typed, id: "payer" });
  s.text(48, 127, "500 Market St", typed);
  s.text(48, 139, "San Francisco, CA 94105", typed);
  s.text(40, 166, "d  Control number", label);
  s.text(48, 179, "A-0117", typed);
  s.text(40, 192, "e  Employee's first name and initial      Last name", label);
  s.text(48, 208, "Wang Ming", typed);
  s.text(40, 226, "f  Employee's address and ZIP code", label);
  s.text(48, 242, "12 Oak St, Apt 3B", typed);
  s.text(48, 254, "Springfield, IL 62704", typed);
  // Right column: numbered boxes.
  const rowH = 204 / 7;
  const boxes: [string, string, string | null, string | null, string?][] = [
    ["1  Wages, tips, other compensation", "84250.00", "2  Federal income tax withheld", "11820.00", "wages"],
    ["3  Social security wages", "84250.00", "4  Social security tax withheld", "5223.50"],
    ["5  Medicare wages and tips", "84250.00", "6  Medicare tax withheld", "1221.63"],
    ["7  Social security tips", "", "8  Allocated tips", ""],
    ["9", "", "10  Dependent care benefits", ""],
    ["11  Nonqualified plans", "", "12a  See instructions for box 12", "D    6000.00"],
    ["13", "", "14  Other", ""],
  ];
  boxes.forEach(([l1, v1, l2, v2, id], i) => {
    const top = 66 + i * rowH;
    if (i > 0) hline(top, M, R);
    s.text(M + 4, top + 8, l1, label);
    if (v1) s.text(M + 10, top + 23, v1, { ...typed, ...(id ? { id } : {}) });
    if (l2) s.text(C + 4, top + 8, l2, label);
    if (v2) s.text(C + 10, top + 23, v2, typed);
  });
  vline(C, 66, 211);
  vline(C, 240, 270);
  // Box 13 check boxes, retirement plan ticked.
  const box13 = 66 + 6 * rowH;
  for (const [x, first, second, ticked] of [
    [322, "Statutory", "employee", false],
    [364, "Retirement", "plan", true],
    [404, "Third-party", "sick pay", false],
  ] as const) {
    s.text(x, box13 + 7.5, first, { size: 4.8, color: "#333333" }).text(x, box13 + 12.5, second, { size: 4.8, color: "#333333" });
    s.draw({ kind: "rect", x, y: box13 + 16, w: 9, h: 9, stroke: "#222222", lineWidth: 0.6 });
    if (ticked) s.text(x + 1.4, box13 + 23.6, "X", { mono: true, bold: true, size: 9, color: "#111111" });
  }
  // State row.
  hline(270);
  const state: [number, string, string][] = [
    [L, "15  State   Employer's state ID number", "CA  123-4567-8"],
    [176, "16  State wages, tips, etc.", "84250.00"],
    [276, "17  State income tax", "5410.00"],
    [366, "18  Local wages, tips, etc.", ""],
    [448, "19  Local income tax", ""],
    [516, "20  Locality name", ""],
  ];
  state.forEach(([x, l, v], i) => {
    if (i > 0) vline(x, 270, 302);
    s.text(x + 4, 278, l, label);
    if (v) s.text(x + 8, 294, v, typed);
  });
  // Form title.
  s.text(L, 336, "Form", { size: 7, color: "#222222" });
  s.text(56, 340, "W-2", { size: 30, bold: true, color: "#111111", id: "form" });
  s.text(122, 326, "Wage and Tax", { size: 11, bold: true, color: "#111111" });
  s.text(122, 340, "Statement", { size: 11, bold: true, color: "#111111" });
  s.text(306, 340, String(year), { size: 28, bold: true, color: "#111111", align: "center", id: "year" });
  s.text(R, 326, "Department of the Treasury—Internal Revenue Service", { size: 7, color: "#222222", align: "right" });
  s.text(L, 360, "Copy B—To Be Filed With Employee's FEDERAL Tax Return.", { size: 7.5, bold: true, color: "#222222" });
  s.text(L, 370, "This information is being furnished to the Internal Revenue Service.", { size: 6.8, color: "#333333" });
  // Cut line and notice.
  s.rule(398, { stroke: "#8A8A8A", lineWidth: 0.7, dash: [4, 3] }, L, R);
  // Two columns of small print: the notice, and the box 12 codes.
  const small = { size: 7.6, color: "#3A3A3A" } as const;
  const column = (x: number, title: string, paragraphs: string[]) => {
    s.text(x, 428, title, { size: 11, bold: true, color: "#111111" });
    let y = 446;
    for (const para of paragraphs) {
      for (const text of wrap(para, 252, small.size)) {
        s.text(x, y, text, small);
        y += 10.6;
      }
      y += 5;
    }
  };
  column(L, "Notice to Employee", [
    "Do you have to file? Refer to the instructions for your federal tax return to see whether you must file. Even if you do not have to file a tax return, you may be eligible for a refund if box 2 shows an amount or if you are eligible for any credit.",
    "Earned income credit (EIC). You may be able to take the EIC for this year if your adjusted gross income is below a certain amount. Any EIC that is more than your tax liability is refunded to you, but only if you file a tax return.",
    "Corrections. If your name, social security number, or address is incorrect, correct boxes a, e, and f with your employer and contact the Social Security Administration to update your record.",
    "Credit for excess taxes. If you had more than one employer and more than the maximum social security tax was withheld, you may be able to claim a credit for the excess against your federal income tax.",
    "Clergy and religious workers. If you are not subject to social security and Medicare taxes, see the instructions for your tax return.",
  ]);
  column(316, "Instructions for Employee", [
    "Box 1. Enter this amount on the wages line of your tax return.",
    "Box 2. Enter this amount on the federal income tax withheld line of your tax return.",
    "Box 12. The following list explains the codes shown in box 12.",
    "A — Uncollected social security or RRTA tax on tips",
    "C — Taxable cost of group-term life insurance over $50,000",
    "D — Elective deferrals to a section 401(k) cash or deferred arrangement",
    "E — Elective deferrals under a section 403(b) salary reduction agreement",
    "W — Employer contributions to your health savings account",
    "DD — Cost of employer-sponsored health coverage. The amount reported is not taxable.",
    "Box 13. If the Retirement plan box is checked, special limits may apply to the amount of traditional IRA contributions you may deduct.",
    "Box 14. Employers may use this box to report information such as state disability insurance taxes withheld or union dues.",
  ]);
  return s.page();
}

/** An auto policy declarations page: brand band, summary panel, coverage table, renewal callout. */
function insurancePage(period: { from: string; to: string }): MiniTextPage {
  const s = new Sheet(612, 792, 48);
  const band = "#17435E";
  const gold = "#E0A526";
  s.draw({ kind: "rect", x: 0, y: 0, w: 612, h: 96, fill: band }, { kind: "rect", x: 0, y: 96, w: 612, h: 4, fill: gold });
  s.draw({ kind: "rect", x: 48, y: 26, w: 44, h: 44, radius: 10, fill: "#FFFFFF" });
  s.text(70, 54, "AM", { size: 16, bold: true, color: band, align: "center" });
  s.text(106, 50, "ACME MUTUAL", { size: 21, bold: true, color: "#FFFFFF", tracking: 1, id: "insurer" });
  s.text(106, 68, "Auto Insurance Declarations", { size: 11, color: "#CFE0EC" });
  s.text(564, 50, "Policy Declarations", { size: 9, color: "#CFE0EC", align: "right" });
  s.text(564, 64, "Page 1 of 1", { size: 9, color: "#CFE0EC", align: "right" });
  s.draw({ kind: "rect", x: 48, y: 124, w: 516, h: 122, radius: 8, fill: "#F1F5F8" });
  const label = { size: 8, color: "#5B6B7A" } as const;
  const value = { size: 11, color: "#14212B" } as const;
  s.text(68, 148, "Policy number", label).text(68, 163, "AM-4471-2290-83", { ...value, bold: true, id: "policy" });
  s.text(68, 186, "Named insured", label).text(68, 201, "Wang Ming", { ...value, id: "insured" });
  s.text(68, 222, "Address", label).text(68, 236, "12 Oak St, Apt 3B, Springfield, IL 62704", { ...value, size: 9.5 });
  s.text(330, 148, "Policy period", label).text(330, 163, `${period.from} to ${period.to}`, value);
  s.text(330, 186, "Vehicle", label).text(330, 201, "2021 Toyota RAV4", value);
  s.text(330, 222, "VIN", label).text(330, 236, "2T3P1RFV8MC123456", { ...value, size: 9.5 });
  s.text(48, 280, "Coverage", { size: 13, bold: true, color: "#14212B" });
  s.draw({ kind: "rect", x: 48, y: 292, w: 516, h: 24, fill: band });
  const head = { size: 8, bold: true, color: "#FFFFFF", tracking: 0.8 } as const;
  s.text(60, 308, "COVERAGE", head).text(300, 308, "LIMITS", head).text(552, 308, "PREMIUM", { ...head, align: "right" });
  const rows: [string, string, string][] = [
    ["Bodily injury liability", "$100,000 / $300,000", "$412.00"],
    ["Property damage liability", "$100,000", "$268.00"],
    ["Collision", "$500 deductible", "$356.00"],
    ["Comprehensive", "$250 deductible", "$148.00"],
    ["Uninsured motorist", "$100,000 / $300,000", "$100.00"],
  ];
  rows.forEach(([what, limit, premium], i) => {
    const top = 316 + i * 26;
    if (i % 2 === 1) s.draw({ kind: "rect", x: 48, y: top, w: 516, h: 26, fill: "#F7F9FB" });
    s.rule(top + 26, { stroke: "#D6DEE5", lineWidth: 0.6 }, 48, 564);
    s.text(60, top + 17, what, { size: 10, color: "#14212B" });
    s.text(300, top + 17, limit, { size: 10, color: "#14212B" });
    s.text(552, top + 17, premium, { size: 10, color: "#14212B", align: "right" });
  });
  s.draw({ kind: "rect", x: 48, y: 446, w: 516, h: 30, fill: "#E6EDF2" });
  s.rule(446, { stroke: band, lineWidth: 1.2 }, 48, 564);
  s.text(60, 466, "Total annual premium", { size: 11, bold: true, color: "#14212B", right: "$1,284.00", rightEdge: 552, id: "premium" });
  s.draw({ kind: "rect", x: 48, y: 500, w: 516, h: 54, radius: 8, fill: "#FFF7E6", stroke: gold, lineWidth: 1.2 });
  s.text(66, 522, `Renewal date: ${period.to}`, { size: 11.5, bold: true, color: "#14212B", id: "renewal" });
  s.text(66, 540, "Your policy renews automatically unless you tell us otherwise before this date.", { size: 9, color: "#5B6B7A" });
  s.y = 576;
  s.paragraph(
    "This declarations page is part of your policy. It replaces any earlier declarations page for the same policy period. Please read your policy and endorsements carefully: they describe what is covered and what is not. Coverage applies only to the vehicles and drivers listed. Tell us about any change of address, vehicle or driver within 30 days.",
    { size: 8.5, color: "#5B6B7A", leading: 1.6 },
  );
  s.rule(742, { stroke: band, lineWidth: 0.8 });
  s.text(306, 760, "Acme Mutual Insurance Company · 1-800-555-0199 · Claims 24/7", { size: 8, color: "#5B6B7A", align: "center" });
  return s.page();
}

/** A utility bill: header stripes, amount-due box, usage chart, charges, payment stub. */
function billPage(o: { statement: string; due: string; month: number }): MiniTextPage {
  const s = new Sheet(612, 792, 48);
  const blue = "#1F4E96";
  const orange = "#F2A541";
  s.text(48, 76, "Clear River Energy", { size: 23, bold: true, color: blue, id: "institution" });
  s.text(48 + textWidth("Clear River Energy", 23, true) + 12, 76, "Statement", { size: 13, color: "#4A5568" });
  s.text(564, 56, "Account No. 4410 2290 58-3", { size: 9.5, color: INK.text, align: "right", id: "account" });
  s.text(564, 70, `Statement date: ${o.statement}`, { size: 9.5, color: INK.text, align: "right" });
  s.text(564, 84, "Service: 12 Oak St, Apt 3B", { size: 9.5, color: INK.text, align: "right" });
  s.draw({ kind: "rect", x: 48, y: 98, w: 516, h: 5, fill: blue }, { kind: "rect", x: 48, y: 103, w: 516, h: 2.5, fill: orange });
  // Account summary.
  s.text(48, 142, "Your Account Summary", { size: 12, bold: true, color: INK.text });
  const summary: [string, string][] = [
    ["Amount due on previous statement", "$128.90"],
    ["Payment received — thank you", "-$128.90"],
    ["Current electric charges", "$109.95"],
    ["Current gas charges", "$32.42"],
  ];
  summary.forEach(([what, amount], i) => {
    const y = 166 + i * 20;
    s.text(48, y, what, { size: 9.5, color: INK.text, right: amount, rightEdge: 330 });
    s.rule(y + 6, { stroke: "#DDE3EA", lineWidth: 0.6 }, 48, 330);
  });
  s.text(48, 252, "Total amount due", { size: 10.5, bold: true, color: INK.text, right: "$142.37", rightEdge: 330 });
  // Amount due box.
  s.draw({ kind: "rect", x: 360, y: 122, w: 204, h: 120, radius: 8, fill: "#EAF1FB", stroke: blue, lineWidth: 1 });
  s.text(378, 148, "Amount Due", { size: 10, bold: true, color: blue });
  s.text(378, 190, "$142.37", { size: 32, bold: true, color: "#0F2E5C", id: "amountDue" });
  s.text(378, 214, `Due date: ${o.due}`, { size: 10.5, bold: true, color: INK.text, id: "dueDate" });
  s.text(378, 230, "Autopay is off", { size: 8.5, color: INK.muted });
  // Usage chart.
  s.text(48, 292, "Your Monthly Electric Usage (kWh)", { size: 11, bold: true, color: INK.text });
  const usage = [310, 280, 262, 236, 244, 302, 384, 412, 356, 274, 262, 290];
  const letters = "JFMAMJJASOND";
  const base = 412;
  s.rule(base, { stroke: "#9AA5B1", lineWidth: 0.6 }, 48, 330);
  usage.forEach((v, i) => {
    const h = (v / 412) * 90;
    const x = 54 + i * 23;
    s.draw({ kind: "rect", x, y: base - h, w: 15, h, fill: i === 11 ? blue : "#AFC6E9" });
    s.text(x + 7.5, base + 11, letters[(o.month + 1 + i) % 12]!, { size: 6.5, color: INK.muted, align: "center" });
  });
  s.text(360, 316, "Usage comparison", { size: 9.5, bold: true, color: INK.text });
  const compare: [string, string][] = [
    ["This period", "290 kWh"],
    ["Same period last year", "305 kWh"],
    ["Daily average", "9.7 kWh"],
  ];
  compare.forEach(([what, amount], i) => s.text(360, 336 + i * 18, what, { size: 9, color: INK.text, right: amount, rightEdge: 564 }));
  // Current charges.
  s.text(48, 462, "Details of Current Charges", { size: 11, bold: true, color: INK.text });
  const charges: [string, string][] = [
    ["Electric delivery charges", "$61.20"],
    ["Electric generation charges", "$48.75"],
    ["Gas charges", "$32.42"],
  ];
  charges.forEach(([what, amount], i) => {
    const y = 486 + i * 20;
    s.text(48, y, what, { size: 9.5, color: INK.text, right: amount, rightEdge: 564 });
    s.rule(y + 6, { stroke: "#DDE3EA", lineWidth: 0.6 }, 48, 564);
  });
  s.text(48, 548, "Total current charges", { size: 10, bold: true, color: INK.text, right: "$142.37", rightEdge: 564 });
  // Payment stub.
  s.text(306, 590, "Please detach and return this portion with your payment.", { size: 7.5, color: INK.muted, align: "center" });
  s.rule(600, { stroke: "#8895A7", lineWidth: 0.8, dash: [4, 3] }, 0, 612);
  s.text(48, 640, "Clear River Energy", { size: 18, bold: true, color: blue });
  s.text(48, 658, "Account No. 4410 2290 58-3", { size: 9, color: INK.text });
  s.text(48, 680, "Wang Ming", { size: 9, color: INK.text });
  s.text(48, 692, "12 Oak St, Apt 3B", { size: 9, color: INK.text });
  s.text(48, 704, "Springfield, IL 62704", { size: 9, color: INK.text });
  const stub: [string, string][] = [
    ["Amount Due", "$142.37"],
    ["Amount Enclosed", "$"],
    ["Due Date", o.due],
  ];
  stub.forEach(([what, v], i) => {
    const y = 622 + i * 32;
    s.draw({ kind: "rect", x: 360, y, w: 204, h: 26, stroke: blue, lineWidth: 0.8 });
    s.text(368, y + 16, what, { size: 8, color: INK.muted, right: v, rightEdge: 554 });
  });
  s.text(48, 752, "4410229058300014237 0000014237 2", { mono: true, size: 11, color: INK.text });
  return s.page();
}

/** A posted letter, scanned: off-white paper, letterhead, address block, a short table. */
function letterPage(o: { date: string; due: string }): MiniTextPage {
  const s = new Sheet(612, 792, 64);
  const green = "#2F6B4F";
  s.draw({ kind: "rect", x: 0, y: 0, w: 7, h: 792, fill: "#E9E6DE" }, { kind: "rect", x: 7, y: 0, w: 5, h: 792, fill: "#F2F0EA" });
  s.draw(
    { kind: "rect", x: 64, y: 50, w: 36, h: 36, radius: 8, fill: green },
    { kind: "path", d: [["M", 71, 61], ["C", 75, 58, 79, 58, 82, 61], ["L", 82, 77], ["C", 79, 75, 75, 75, 71, 77], ["Z"]], fill: "#FFFFFF" },
    { kind: "path", d: [["M", 93, 61], ["C", 89, 58, 85, 58, 82, 61], ["L", 82, 77], ["C", 85, 75, 89, 75, 93, 77], ["Z"]], fill: "#E3EFE8" },
  );
  s.text(112, 66, "Springfield Public Library", { size: 16, bold: true, color: green, id: "sender" });
  s.text(112, 81, "100 Library Plaza · Springfield, IL 62701 · 217-555-0144", { size: 8.5, color: "#5F6F66" });
  s.rule(104, { stroke: green, lineWidth: 1.2 });
  s.text(548, 138, o.date, { size: 10, color: INK.text, align: "right" });
  s.y = 150;
  for (const text of ["Wang Ming", "12 Oak St, Apt 3B", "Springfield, IL 62704"]) s.line(text, { size: 10, color: INK.text });
  s.line("Notice of items checked out", { size: 12, bold: true, color: INK.text, gap: 22, id: "subject" });
  s.line("Dear Wang Ming,", { size: 10, color: INK.text, gap: 12 });
  s.paragraph(
    "The following items are checked out on your library card ending in 3317. Please return or renew them by the due date to avoid late fees.",
    { size: 10, color: INK.text, gap: 6, leading: 1.6 },
  );
  const top = s.y + 16;
  s.draw({ kind: "rect", x: 64, y: top, w: 484, h: 22, fill: "#E5EEE8" });
  const head = { size: 8.5, bold: true, color: green } as const;
  s.text(74, top + 14, "Title", head).text(330, top + 14, "Barcode", head).text(538, top + 14, "Due date", { ...head, align: "right" });
  const items: [string, string][] = [
    ["The Hidden Life of Trees", "31122 0045 7781"],
    ["Cosmos", "31122 0039 2210"],
  ];
  items.forEach(([title, code], i) => {
    const y = top + 22 + i * 24;
    s.text(74, y + 16, title, { size: 10, color: INK.text });
    s.text(330, y + 16, code, { size: 10, color: INK.text });
    s.text(538, y + 16, o.due, { size: 10, color: INK.text, align: "right" });
    s.rule(y + 24, { stroke: "#D3DCD6", lineWidth: 0.6 }, 64, 548);
  });
  s.y = top + 22 + items.length * 24 + 8;
  s.line("Renew online or call 217-555-0144.", { size: 10, color: INK.text, gap: 10 });
  s.paragraph("Each item can be renewed up to two times unless another patron has placed a hold on it. Thank you for using the library.", {
    size: 10,
    color: INK.text,
    leading: 1.6,
  });
  s.line("Sincerely,", { size: 10, color: INK.text, gap: 18 });
  s.line("Circulation Desk", { size: 10, bold: true, color: INK.text, gap: 18 });
  s.line("Springfield Public Library", { size: 10, color: INK.text });
  s.rule(736, { stroke: "#CFC9BC", lineWidth: 0.6 });
  s.text(306, 754, "Library hours: Mon–Thu 9–8 · Fri–Sat 9–5 · Sun 1–5", { size: 8, color: "#7A7466", align: "center" });
  return s.page({ background: "#FAF8F3" });
}

/** A warranty certificate: double frame, centred title, details panel, gold seal, signature. */
function warrantyPage(o: { purchased: string; until: string }): MiniTextPage {
  const s = new Sheet(612, 792, 72);
  const navy = "#22304A";
  const gold = "#B48A3C";
  s.draw({ kind: "rect", x: 24, y: 24, w: 564, h: 744, stroke: navy, lineWidth: 5 });
  s.draw({ kind: "rect", x: 36, y: 36, w: 540, h: 720, stroke: gold, lineWidth: 1.2 });
  for (const [x, y] of [[36, 36], [576, 36], [36, 756], [576, 756]] as const) s.draw(diamond(x, y, 6, gold));
  s.text(306, 110, "CERTIFICATE OF WARRANTY", { size: 10, bold: true, color: "#9A7533", align: "center", tracking: 3 });
  s.text(306, 150, "Breeze Limited Warranty", { size: 28, bold: true, color: navy, align: "center", id: "brand" });
  s.rule(170, { stroke: gold, lineWidth: 0.8 }, 196, 292).rule(170, { stroke: gold, lineWidth: 0.8 }, 320, 416).draw(diamond(306, 170, 5, gold));
  s.text(306, 198, "This certifies that the product below is covered by a two-year limited warranty", { size: 10.5, color: "#4A5468", align: "center" });
  s.text(306, 214, "against defects in materials and workmanship from the date of purchase.", { size: 10.5, color: "#4A5468", align: "center" });
  s.draw({ kind: "rect", x: 118, y: 236, w: 376, h: 196, radius: 6, fill: "#FBF7EE", stroke: "#E6D9B8", lineWidth: 0.8 });
  const rows: [string, string, string][] = [
    ["Product", "Breeze V15 cordless vacuum", "product"],
    ["Model", "BZ-V15", "model"],
    ["Serial number", "BZ15-0412-1234A", "serial"],
    ["Purchased", o.purchased, "purchased"],
    ["Retailer", "Sunlight Electronics", "retailer"],
    ["Valid until", o.until, "until"],
  ];
  rows.forEach(([what, v, id], i) => {
    const y = 262 + i * 30;
    s.text(138, y, what, { size: 9, color: "#7A6A45" });
    s.text(236, y, v, { size: 10.5, bold: true, color: navy, id });
    if (i < rows.length - 1) s.rule(y + 11, { stroke: "#EADFC4", lineWidth: 0.6 }, 132, 480);
  });
  // Seal.
  const star: MiniPathStep[] = [];
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    const r = i % 2 === 0 ? 54 : 47;
    star.push([i === 0 ? "M" : "L", 306 + Math.cos(a) * r, 532 + Math.sin(a) * r] as MiniPathStep);
  }
  star.push(["Z"]);
  s.draw(
    { kind: "path", d: [["M", 284, 572], ["L", 270, 628], ["L", 284, 618], ["L", 296, 632], ["L", 304, 578], ["Z"]], fill: navy },
    { kind: "path", d: [["M", 328, 572], ["L", 342, 628], ["L", 328, 618], ["L", 316, 632], ["L", 308, 578], ["Z"]], fill: navy },
    { kind: "path", d: star, fill: "#C9A548" },
    { kind: "ellipse", cx: 306, cy: 532, rx: 40, ry: 40, fill: "#DDBF6A", stroke: "#A8842F", lineWidth: 1 },
    { kind: "ellipse", cx: 306, cy: 532, rx: 33, ry: 33, stroke: "#A8842F", lineWidth: 0.7 },
  );
  s.text(306, 532, "2 YEAR", { size: 13, bold: true, color: navy, align: "center" });
  s.text(306, 546, "WARRANTY", { size: 7, bold: true, color: navy, align: "center", tracking: 1.4 });
  // Signature and date.
  s.draw(signature(100, 656, 130, 5, navy));
  s.rule(664, { stroke: navy, lineWidth: 0.8 }, 88, 260).rule(664, { stroke: navy, lineWidth: 0.8 }, 352, 524);
  s.text(88, 678, "Authorized signature", { size: 8, color: INK.muted });
  s.text(360, 656, o.purchased, { size: 10.5, color: navy });
  s.text(352, 678, "Date of issue", { size: 8, color: INK.muted });
  s.text(306, 716, "Keep this document and your receipt for warranty service.", { size: 8.5, color: INK.muted, align: "center" });
  return s.page();
}

/** Lecture notes on lined, hole-punched paper: blue handwriting, a highlight, a cell diagram. */
function notesPage(date: string): MiniTextPage {
  const s = new Sheet(612, 792, 104);
  const pen = INK.pen;
  for (let y = 108; y <= 768; y += 24) s.draw({ kind: "line", x1: 0, y1: y, x2: 612, y2: y, stroke: "#C2D6EE", lineWidth: 0.6 });
  s.draw({ kind: "line", x1: 92, y1: 0, x2: 92, y2: 792, stroke: "#E59A9A", lineWidth: 0.9 });
  for (const y of [126, 396, 666]) s.draw({ kind: "ellipse", cx: 36, cy: y, rx: 9.5, ry: 9.5, fill: "#E6E7EA", stroke: "#D2D4D8", lineWidth: 0.6 });
  s.text(570, 76, date, { size: 11, color: pen, align: "right" });
  s.text(104, 102, "Biology — Cell respiration", { size: 17, bold: true, color: pen, id: "title" });
  s.draw({ kind: "path", d: [["M", 104, 112], ["C", 180, 110, 260, 114, 318, 111]], stroke: pen, lineWidth: 1.3, round: true });
  const hand = { size: 11.5, color: pen } as const;
  const notes = [
    "• Glycolysis happens in the cytoplasm and makes 2 ATP per glucose.",
    "• The Krebs cycle runs in the mitochondrial matrix.",
    "• The electron transport chain produces most of the ATP (about 34).",
    "• Oxygen is the final electron acceptor; without it, cells ferment.",
  ];
  notes.forEach((text, i) => {
    const base = 132 + i * 24 - 4;
    if (i === 2) s.draw({ kind: "rect", x: 100, y: base - 11, w: textWidth(text, 11.5) + 10, h: 15, fill: "#FFEFA1" });
    s.text(104, base, text, hand);
  });
  const formula = "C6H12O6 + 6 O2 -> 6 CO2 + 6 H2O + ATP";
  s.text(124, 248, formula, hand);
  s.draw({ kind: "rect", x: 114, y: 234, w: textWidth(formula, 11.5) + 20, h: 20, radius: 5, stroke: pen, lineWidth: 0.9 });
  s.text(104, 296, "Diagram: animal cell", { ...hand, bold: true });
  // Cell diagram.
  s.draw(
    { kind: "ellipse", cx: 316, cy: 404, rx: 148, ry: 88, stroke: pen, lineWidth: 1.5 },
    { kind: "ellipse", cx: 280, cy: 398, rx: 40, ry: 30, fill: "#E2E9F7", stroke: pen, lineWidth: 1.2 },
    { kind: "ellipse", cx: 274, cy: 394, rx: 10, ry: 8, fill: pen },
    { kind: "ellipse", cx: 382, cy: 366, rx: 30, ry: 13, stroke: pen, lineWidth: 1.1 },
    { kind: "path", d: [["M", 358, 366], ["C", 363, 356, 367, 376, 372, 366], ["C", 377, 356, 381, 376, 386, 366], ["C", 391, 356, 395, 376, 404, 366]], stroke: pen, lineWidth: 0.8 },
    { kind: "ellipse", cx: 378, cy: 444, rx: 26, ry: 11, stroke: pen, lineWidth: 1.1 },
    { kind: "path", d: [["M", 358, 444], ["C", 362, 435, 366, 453, 370, 444], ["C", 374, 435, 378, 453, 382, 444], ["C", 386, 435, 390, 453, 398, 444]], stroke: pen, lineWidth: 0.8 },
  );
  const labelText = { size: 10.5, color: pen } as const;
  const leader = (x1: number, y1: number, x2: number, y2: number): MiniShape => ({ kind: "line", x1, y1, x2, y2, stroke: pen, lineWidth: 0.8 });
  s.text(104, 352, "nucleus", labelText).draw(leader(144, 354, 244, 388));
  s.text(486, 342, "mitochondrion", labelText).draw(leader(484, 340, 410, 360));
  s.text(486, 474, "cell membrane", labelText).draw(leader(484, 470, 452, 446));
  s.text(104, 474, "cytoplasm", labelText).draw(leader(156, 470, 226, 440));
  const review = "Review: compare aerobic and anaerobic respiration for the quiz.";
  s.text(104, 536, review, { ...hand, bold: true });
  s.draw({ kind: "rect", x: 96, y: 520, w: textWidth(review, 11.5, true) + 16, h: 22, radius: 5, stroke: INK.red, lineWidth: 1.3, over: true });
  s.text(116, 560, "- aerobic: needs O2, about 36-38 ATP per glucose", hand);
  s.text(116, 584, "- anaerobic: no O2, only 2 ATP, makes lactate or ethanol", hand);
  return s.page();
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

/** People who read Chinese get papers in Chinese; those and their fonts are only loaded for them. */
async function specsFor(now: Date, locale: Locale): Promise<{ list: Spec[]; fonts?: MiniFonts; language: string }> {
  if (locale !== "zh-Hant" && locale !== "zh-Hans") return { list: specs(now), language: "en" };
  const hant = locale === "zh-Hant";
  const [{ chineseSpecs }, fonts] = await Promise.all([import("./seed-zh.ts"), hant ? import("./sample-fonts/hant.ts") : import("./sample-fonts/hans.ts")]);
  return { list: chineseSpecs(now, hant ? "hant" : "hans", fonts), fonts, language: locale };
}

/** What the samples were called when every library got the English papers (up to revision 3). */
export function formerSampleTitles(opts: { now: Date; locale: Locale; labels: SeedLabels }): Map<string, string> {
  const d = (offset: number) => isoDate(addDays(opts.now, offset));
  return new Map(specs(opts.now).map((s) => [s.sampleKey, s.title({ d, L: opts.labels, locale: opts.locale })]));
}

export async function buildSampleDocuments(opts: { now: Date; locale: Locale; labels: SeedLabels }): Promise<SeedDocument[]> {
  const { now, locale, labels } = opts;
  const d = (offset: number) => isoDate(addDays(now, offset));
  const { list, fonts, language } = await specsFor(now, locale);
  return list.map((spec) => {
    const title = spec.title({ d, L: labels, locale });
    const pdf = buildMiniPdf(spec.pages, { title, ...(fonts ? { fonts } : {}) });
    const boxOf = (at: SeedField["at"]): Box | undefined => {
      if (!at) return undefined;
      const [page, ref, part] = at;
      const line = typeof ref === "number" ? ref : (spec.pages[page - 1]?.lines.findIndex((l) => l.id === ref) ?? -1);
      if (line < 0) throw new Error(`Sample ${spec.sampleKey}: no line “${String(ref)}” on page ${page}`);
      return part === "right" ? (pdf.rightBoxes[page - 1]?.[line] ?? undefined) : pdf.lineBoxes[page - 1]?.[line];
    };
    const fields: Field[] = spec.fields.map((f) => ({
      key: f.key,
      value: typeof f.value === "object" && !Array.isArray(f.value) ? pick(f.value.words, locale) : f.value,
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
      title,
      documentDate: spec.docOffset === null ? null : d(spec.docOffset),
      capturedAt: captured.toISOString(),
      tags: (spec.tags ?? []).map((tag) => pick(TAGS[tag], locale)),
      sensitive: spec.sensitive ?? false,
      typeConfidence: spec.typeConfidence ?? 0.9,
      fields,
      reminders: (spec.reminders ?? []).map((r) => ({
        kind: r.kind,
        fieldKey: r.fieldKey,
        dueDate: d(r.offset),
        leadTimes: DEFAULT_REMINDER_LEAD_TIMES[r.kind],
        enabled: r.enabled ?? true,
        title,
      })),
      versions: (spec.versions ?? []).map((v) => ({
        author: v.author,
        reason: w(v.reason, locale),
        ...(v.label ? { label: w(v.label, locale) } : {}),
        daysAgo: v.daysAgo,
      })),
      ...(spec.type === "exam_paper" ? { originalLabel: w("versionOriginal", locale) } : {}),
      pdf: pdf.bytes,
      text: spec.pages.map((page, i) => ({
        page: i + 1,
        text: page.lines.map((l) => (l.right ? `${l.text} ${l.right}` : l.text)).join("\n"),
      })),
      language,
      fileName: `${language === "en" ? spec.sampleKey : title}.pdf`,
    };
  });
}
