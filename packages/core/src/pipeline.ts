/**
 * Steps 4–9 of §8.3 in one call: classify → extract → folder → name → reminders → document.json.
 */
import {
  CONFIDENCE,
  DOCUMENT_SCHEMA_VERSION,
  DocumentMeta,
  SENSITIVE_FOLDER_KEYS,
  USE_CASE_FOLDERS,
  type CaptureMode,
  type DefaultFolderKey,
  type DocumentType,
  type Field,
  type Locale,
  type RegionCode,
} from "@freedomscan/schema";
import type { OcrPage, ProcessedCapture } from "./types.ts";
import { classifyDocument } from "./classify.ts";
import { extractFields, missingKeyFields } from "./extract/index.ts";
import { buildDocumentName, buildDocumentTitle } from "./naming.ts";
import { defaultFolderKeyFor } from "./filing.ts";
import { generateReminders } from "./reminders.ts";
import { defaultSensitivity } from "./pii.ts";
import { contentHash, normalizeText, simhash } from "./dedupe.ts";
import { sha256Hex } from "./util/sha256.ts";
import { formatIsoDateTime, isIsoDate, localIsoDate } from "./util/dates.ts";
import { guessLocale } from "./util/place.ts";
import { writingOf } from "./scripts/letters.ts";
import { pageText } from "./util/ocr.ts";
import { newId } from "./ulid.ts";

const FOLDER_KEYS: DefaultFolderKey[] = [
  "inbox", "archive", "study", "handouts", "notes", "mistakes", "work", "work_contracts", "work_invoices", "work_expense_receipts", "ids",
  "finance", "finance_receipts", "finance_bills", "finance_bank_statements", "tax", "tax_year", "home", "insurance", "medical", "vehicles",
  "warranties", "family_shared", "family_artwork", "id_photos", "packets", "applicants",
];

const F = (list: string): Record<DefaultFolderKey, string> => {
  const parts = list.split("|");
  return Object.fromEntries(FOLDER_KEYS.map((k, i) => [k, parts[i]!])) as Record<DefaultFolderKey, string>;
};

/**
 * Built-in folder names used when the caller does not pass `folderPath` (the app normally names
 * folders via @freedomscan/i18n when it creates them). `{year}` folders are named after the year.
 */
export const DEFAULT_FOLDER_NAMES: Record<Locale, Record<DefaultFolderKey, string>> = {
  en: F("Inbox|Archive|Study|Handouts|Notes|Mistakes|Work|Contracts|Invoices|Expense Receipts|IDs|Finance|Receipts|Bills|Bank Statements|Tax|{year}|Home|Insurance|Medical|Vehicles|Warranties|Family Shared|Artwork|ID Photos|Packets|Applicants"),
  "zh-Hant": F("收件匣|封存|學習|講義|筆記|錯題本|工作|合約|發票|報帳收據|證件|財務|收據|帳單|銀行對帳單|稅務|{year}|住家|保險|醫療|車輛|保固|家庭共享|作品|證件照|申請資料包|申請人"),
  "zh-Hans": F("收件箱|归档|学习|讲义|笔记|错题本|工作|合同|发票|报销收据|证件|财务|收据|账单|银行对账单|税务|{year}|住家|保险|医疗|车辆|保修|家庭共享|作品|证件照|申请资料包|申请人"),
  ja: F("受信箱|アーカイブ|学習|プリント|ノート|間違いノート|仕事|契約書|請求書|経費レシート|身分証|家計|レシート|請求明細|銀行明細|税金|{year}|住まい|保険|医療|車|保証書|家族共有|作品|証明写真|申請書類|申請者"),
  ko: F("받은편지함|보관함|학습|유인물|노트|오답노트|업무|계약서|청구서|경비 영수증|신분증|재무|영수증|고지서|은행 거래내역|세금|{year}|집|보험|의료|차량|보증서|가족 공유|작품|증명사진|신청 서류|신청자"),
  es: F("Bandeja de entrada|Archivo|Estudios|Material|Apuntes|Errores|Trabajo|Contratos|Facturas|Recibos de gastos|Identificaciones|Finanzas|Recibos|Cuentas|Extractos bancarios|Impuestos|{year}|Hogar|Seguros|Salud|Vehículos|Garantías|Familia compartido|Dibujos|Fotos carnet|Paquetes|Solicitantes"),
  pt: F("Caixa de entrada|Arquivo|Estudos|Apostilas|Anotações|Erros|Trabalho|Contratos|Faturas|Recibos de despesas|Documentos|Finanças|Recibos|Contas|Extratos bancários|Impostos|{year}|Casa|Seguros|Saúde|Veículos|Garantias|Família compartilhado|Desenhos|Fotos de documento|Pacotes|Requerentes"),
  fr: F("Boîte de réception|Archives|Études|Polycopiés|Notes|Erreurs|Travail|Contrats|Factures|Notes de frais|Pièces d'identité|Finances|Reçus|Factures à payer|Relevés bancaires|Impôts|{year}|Maison|Assurances|Santé|Véhicules|Garanties|Famille partagé|Dessins|Photos d'identité|Dossiers|Demandeurs"),
  de: F("Eingang|Archiv|Lernen|Arbeitsblätter|Notizen|Fehler|Arbeit|Verträge|Rechnungen|Spesenbelege|Ausweise|Finanzen|Belege|Abrechnungen|Kontoauszüge|Steuern|{year}|Zuhause|Versicherungen|Gesundheit|Fahrzeuge|Garantien|Familie geteilt|Kunstwerke|Passfotos|Mappen|Antragsteller"),
  it: F("Posta in arrivo|Archivio|Studio|Dispense|Appunti|Errori|Lavoro|Contratti|Fatture|Note spese|Documenti d'identità|Finanze|Scontrini|Bollette|Estratti conto|Tasse|{year}|Casa|Assicurazioni|Salute|Veicoli|Garanzie|Famiglia condivisa|Disegni|Fototessere|Pratiche|Richiedenti"),
};

const PARENT = new Map<DefaultFolderKey, DefaultFolderKey>();
for (const spec of Object.values(USE_CASE_FOLDERS).flat()) if (spec.parent) PARENT.set(spec.key, spec.parent);
PARENT.set("family_artwork", "family_shared");

/** Folders that get a per-year subfolder (App. C: "財務/收據/2026"). */
const YEAR_SUBFOLDER = new Set<DefaultFolderKey>(["finance_receipts", "finance_bills", "finance_bank_statements", "work_expense_receipts", "work_invoices"]);

/** "finance_receipts" → "財務/收據/2026" for zh-Hant. */
export function defaultFolderPath(key: DefaultFolderKey | null, opts: { locale: Locale; year?: number }): string {
  const names = DEFAULT_FOLDER_NAMES[opts.locale] ?? DEFAULT_FOLDER_NAMES.en;
  const k = key ?? "inbox";
  const chain: DefaultFolderKey[] = [];
  for (let c: DefaultFolderKey | undefined = k; c && chain.length < 5; c = PARENT.get(c)) chain.unshift(c);
  const year = opts.year ?? new Date().getFullYear();
  const parts = chain.map((c) => names[c].replace("{year}", String(year)));
  if (YEAR_SUBFOLDER.has(k) && opts.year) parts.push(String(opts.year));
  return parts.join("/");
}

const DOC_DATE_KEYS: Partial<Record<DocumentType, string[]>> = {
  receipt: ["date"], invoice: ["issueDate"], bill: ["period", "dueDate"], bank_statement: ["period"], pay_stub: ["payDate", "period"],
  contract: ["effectiveDate"], lease: ["startDate"], insurance_policy: ["period"], warranty: ["purchaseDate"], medical_record: ["date"],
  certificate: ["date"], exam_paper: ["date"], notes: ["date"], form: ["date"], other: ["date"], id_card: ["issueDate"], passport: ["issueDate"],
  drivers_license: ["issueDate"],
};

export function documentDateFor(type: DocumentType, fields: Field[]): string | null {
  for (const key of DOC_DATE_KEYS[type] ?? []) {
    const v = fields.find((f) => f.key === key)?.value;
    if (typeof v !== "string") continue;
    const d = v.includes("/") ? (key === "period" && (type === "bill" || type === "bank_statement" || type === "pay_stub") ? v.split("/")[1]! : v.split("/")[0]!) : v;
    if (isIsoDate(d)) return d;
  }
  return null;
}

/** Steps 4–9 of §8.3 in one call: classify → extract → name → folder → reminders → document.json. */
export function processCapture(input: {
  pages: OcrPage[];
  /** Reads the fields once the type is known, for readers that see more than the text (tables, codes). */
  readFields?: (type: DocumentType) => Field[];
  mode?: CaptureMode;
  locale: Locale;
  region: RegionCode;
  device?: string;
  folderPath?: string;
  now?: Date;
  id?: string;
  /** Local time zone of the device as minutes east of UTC (default: the runtime's zone). */
  utcOffsetMinutes?: number;
}): ProcessedCapture {
  const now = input.now ?? new Date();
  const pages = input.pages ?? [];
  const classification = classifyDocument({ pages, mode: input.mode, locale: input.locale, now });
  const type = classification.type;
  const fields = input.readFields?.(type) ?? extractFields({ type, pages, locale: input.locale, region: input.region, now });
  const documentDate = documentDateFor(type, fields);
  const capturedAt = formatIsoDateTime(now, input.utcOffsetMinutes);
  const folderKey = defaultFolderKeyFor({ type, mode: input.mode });
  const taxYear = fields.find((f) => f.key === "taxYear")?.value;
  const year = typeof taxYear === "number" && type === "tax_form" ? taxYear : +(documentDate ?? localIsoDate(now, input.utcOffsetMinutes)).slice(0, 4);
  const folder = input.folderPath ?? defaultFolderPath(folderKey, { locale: input.locale, year });
  const naming = { type, fields, documentDate, mode: input.mode, capturedAt };
  const fileName = buildDocumentName(naming, { locale: input.locale });
  const title = buildDocumentTitle(naming, { locale: input.locale });
  const reminders = generateReminders({ type, fields, documentDate }, { now, utcOffsetMinutes: input.utcOffsetMinutes });
  const texts = pages.map((p) => pageText(p));
  const all = texts.join("\n");
  const languages = [...new Set(pages.flatMap((p) => p.languages ?? []))];
  const meta = DocumentMeta.parse({
    schema: DOCUMENT_SCHEMA_VERSION,
    id: input.id ?? newId(now),
    region: input.region,
    title,
    type,
    ...(all.trim() ? { language: languages[0] ?? writingOf(all).tongue ?? guessLocale(all) } : {}),
    documentDate,
    capturedAt,
    source: { kind: "camera", ...(input.mode ? { mode: input.mode } : {}), ...(input.device ? { device: input.device } : {}) },
    folder,
    tags: [],
    sensitivity: defaultSensitivity(type, folderKey ? SENSITIVE_FOLDER_KEYS.has(folderKey) : false),
    pages: pages.length,
    pageInfo: pages.map((p, i) => ({
      index: i + 1,
      ...(p.languages?.length ? { ocrLanguages: p.languages } : {}),
      textHash: sha256Hex(normalizeText(texts[i] ?? "")),
    })),
    fields,
    reminders,
    version: { number: 1, author: { kind: "user", ...(input.device ? { device: input.device } : {}) }, createdAt: capturedAt },
    contentHash: contentHash(all),
    fingerprint: simhash(all),
    typeConfidence: classification.confidence,
  });
  const needsReview =
    classification.confidence < CONFIDENCE.high ||
    fields.some((f) => f.confidence < CONFIDENCE.high) ||
    missingKeyFields(type, fields).length > 0;
  return { meta, classification, fileName, folderKey, needsReview };
}
