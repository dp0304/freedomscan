/**
 * File naming (App. B, §8.2.2): "2026-03-14 Receipt Costco 83.20". Dates are always YYYY-MM-DD,
 * amounts use a dot and the currency's minor units, illegal characters are stripped, names are capped
 * at MAX_FILE_NAME_LENGTH and duplicates get " (2)".
 */
import { MAX_FILE_NAME_LENGTH, type DocumentType, type Field, type Locale } from "@freedomscan/schema";
import type { NamingInput } from "./types.ts";
import { formatAmountForName } from "./util/money.ts";
import { fold1to1, graphemes, safeNormalize, squash, utf8Length } from "./util/text.ts";
import { subjectId, subjectName } from "./subjects.ts";
import { bareText, hasOtherLetters } from "./scripts/letters.ts";
import { COMPANY } from "./scripts/words.ts";

type Word = DocumentType | "whiteboard" | "photo" | "artwork" | "scan" | "book" | "customs";

const W = (
  list: string,
): Record<Word, string> => {
  const keys: Word[] = [
    "id_card", "passport", "drivers_license", "id_photo", "receipt", "invoice", "bill", "bank_statement", "pay_stub", "tax_form", "contract",
    "lease", "insurance_policy", "insurance_card", "warranty", "medical_record", "certificate", "business_card", "exam_paper", "mistake",
    "notes", "form", "other", "whiteboard", "photo", "artwork", "scan", "book", "customs",
  ];
  const parts = list.split("|");
  return Object.fromEntries(keys.map((k, i) => [k, parts[i]!])) as Record<Word, string>;
};

/** Localized document-type words used in names, for all 10 locales. */
export const TYPE_WORDS: Record<Locale, Record<Word, string>> = {
  en: W("ID|Passport|Driver's License|ID Photo|Receipt|Invoice|Bill|Statement|Pay Stub|Tax Form|Contract|Lease|Policy|Insurance Card|Warranty|Medical|Certificate|Business Card|Exam|Mistake|Notes|Form|Document|Whiteboard|Photo|Artwork|Scan|Book|Customs Form"),
  "zh-Hant": W("證件|護照|駕照|證件照|收據|發票|帳單|對帳單|薪資單|稅表|合約|租約|保單|保險卡|保固|醫療紀錄|證書|名片|考卷|錯題|筆記|表單|文件|白板|照片|作品|掃描|書|海關單據"),
  "zh-Hans": W("证件|护照|驾照|证件照|收据|发票|账单|对账单|工资单|税表|合同|租约|保单|保险卡|保修|病历|证书|名片|试卷|错题|笔记|表单|文档|白板|照片|作品|扫描|书|海关单据"),
  ja: W("身分証|パスポート|運転免許証|証明写真|領収書|請求書|料金明細|取引明細|給与明細|税務書類|契約書|賃貸契約|保険証券|保険証|保証書|診療記録|証明書|名刺|試験|間違い|ノート|フォーム|書類|ホワイトボード|写真|作品|スキャン|本|税関書類"),
  ko: W("신분증|여권|운전면허증|증명사진|영수증|청구서|고지서|거래내역서|급여명세서|세금서류|계약서|임대차계약서|보험증권|보험증|보증서|진료기록|증명서|명함|시험지|오답|노트|양식|문서|화이트보드|사진|작품|스캔|책|세관 서류"),
  es: W("Identificación|Pasaporte|Licencia de conducir|Foto carnet|Recibo|Factura|Factura de servicios|Extracto|Nómina|Impuestos|Contrato|Arrendamiento|Póliza|Tarjeta de seguro|Garantía|Historial médico|Certificado|Tarjeta de visita|Examen|Error|Apuntes|Formulario|Documento|Pizarra|Foto|Dibujo|Escaneo|Libro|Formulario de aduanas"),
  pt: W("Identidade|Passaporte|Carteira de motorista|Foto de documento|Recibo|Fatura|Conta|Extrato|Holerite|Imposto|Contrato|Locação|Apólice|Carteirinha|Garantia|Prontuário|Certificado|Cartão de visita|Prova|Erro|Anotações|Formulário|Documento|Quadro|Foto|Desenho|Digitalização|Livro|Formulário alfandegário"),
  fr: W("Pièce d'identité|Passeport|Permis de conduire|Photo d'identité|Reçu|Facture|Facture|Relevé bancaire|Fiche de paie|Impôts|Contrat|Bail|Police d'assurance|Carte d'assurance|Garantie|Dossier médical|Certificat|Carte de visite|Examen|Erreur|Notes|Formulaire|Document|Tableau blanc|Photo|Dessin|Scan|Livre|Formulaire douanier"),
  de: W("Ausweis|Reisepass|Führerschein|Passfoto|Beleg|Rechnung|Abrechnung|Kontoauszug|Gehaltsabrechnung|Steuer|Vertrag|Mietvertrag|Versicherungspolice|Versichertenkarte|Garantie|Arztbericht|Zertifikat|Visitenkarte|Prüfung|Fehler|Notizen|Formular|Dokument|Whiteboard|Foto|Kunstwerk|Scan|Buch|Zollformular"),
  it: W("Documento d'identità|Passaporto|Patente|Fototessera|Scontrino|Fattura|Bolletta|Estratto conto|Busta paga|Tasse|Contratto|Locazione|Polizza|Tessera assicurativa|Garanzia|Referto|Certificato|Biglietto da visita|Esame|Errore|Appunti|Modulo|Documento|Lavagna|Foto|Disegno|Scansione|Libro|Modulo doganale"),
};

const CJK_LOCALES = new Set<Locale>(["zh-Hant", "zh-Hans", "ja", "ko"]);

/** Default pattern per type (App. B). `{exp}` renders "exp2031" in Latin locales and "2031" in CJK ones. */
const PATTERNS: Record<DocumentType, string> = {
  id_card: "{date} {type} {name}",
  passport: "{type} {name} {exp}",
  drivers_license: "{type} {name} {exp}",
  id_photo: "{type} {spec} {date}",
  receipt: "{date} {type} {vendor} {amount}",
  invoice: "{date} {type} {issuer} {amount}",
  bill: "{month} {institution} {type}",
  bank_statement: "{month} {bank} {type}",
  pay_stub: "{date} {type} {employer}",
  tax_form: "{taxYear} {formType} {payer}",
  contract: "{date} {type} {counterparty}",
  lease: "{date} {type} {landlord}",
  insurance_policy: "{date} {type} {insurer}",
  insurance_card: "{type} {insurer} {insured}",
  warranty: "{date} {type} {brand} {product}",
  medical_record: "{date} {type} {institution}",
  certificate: "{date} {type} {certName}",
  business_card: "{type} {name} {company}",
  exam_paper: "{date} {subject} {type}",
  mistake: "{date} {subject} {type}",
  notes: "{date} {subject} {type}",
  form: "{date} {type} {formName}",
  other: "{date} {title}",
};

/** Placeholder aliases (Chinese template words from §8.2.2 / App. B). */
const ALIASES: Record<string, string> = {
  日期: "date", 月份: "month", 年: "year", 類型: "type", 类型: "type", 種類: "type", 商家: "vendor", 店家: "vendor", 金額: "amount", 金额: "amount",
  姓名: "name", 名字: "name", 到期年: "expYear", 期間: "period", 期间: "period", 機構: "institution", 机构: "institution", 對方: "counterparty",
  对方: "counterparty", 年度: "taxYear", 表單: "formType", 表单: "formType", 付款方: "payer", 科目: "subject", 規格: "spec", 规格: "spec",
  產品: "product", 产品: "product", 保險公司: "insurer", 保险公司: "insurer", 標題: "title", 标题: "title", 小孩: "child", 孩子: "child",
  品牌: "brand", 銀行: "bank", 银行: "bank", 雇主: "employer", 房東: "landlord", 房东: "landlord",
};

const DATE_KEYS: Partial<Record<DocumentType, string[]>> = {
  receipt: ["date"], invoice: ["issueDate", "dueDate"], pay_stub: ["payDate"], contract: ["effectiveDate"], lease: ["startDate"],
  insurance_policy: ["period", "renewalDate"], warranty: ["purchaseDate"], medical_record: ["date"], certificate: ["date"],
  exam_paper: ["date"], notes: ["date"], other: ["date"], id_card: ["issueDate"], bill: ["period", "dueDate"], bank_statement: ["period"],
};

function fieldValue(fields: Field[], key: string): Field["value"] | undefined {
  return fields.find((f) => f.key === key)?.value;
}

function str(v: Field["value"] | undefined): string {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
}

function dayOf(v: string): string {
  const s = v.includes("/") ? v.split("/")[0]! : v;
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : "";
}

function monthOf(v: string): string {
  const s = v.includes("/") ? v.split("/")[1]! : v;
  return /^\d{4}-\d{2}/.test(s) ? s.slice(0, 7) : "";
}

/** Contracts write out what everybody shortens, and a list would show nothing but that of the name. */
const LONG_FORMS: [RegExp, string][] = [
  [/общество с ограниченной ответственностью/iu, "ООО"], [/публичное акционерное общество/iu, "ПАО"], [/(?:непубличное |закрытое )?акционерное общество/iu, "АО"], [/индивидуальный предприниматель/iu, "ИП"],
  [/товариство з обмеженою відповідальністю/iu, "ТОВ"], [/приватне акціонерне товариство/iu, "ПрАТ"], [/(?:публічне )?акціонерне товариство/iu, "АТ"], [/фізична особа\s?[-–]\s?підприємець/iu, "ФОП"],
  [/ห้างหุ้นส่วนจำกัด/u, "หจก."],
];

/** Shorten a party/company name for a file name ("Acme Inc." → "Acme Inc", "Общество с ограниченной ответственностью «Ветер»" → "ООО «Ветер»"). */
function party(s: string): string {
  const short = !hasOtherLetters(s) ? s : LONG_FORMS.reduce((t, [long, form]) => t.replace(long, form), s);
  return squash(short.replace(/[.,]+$/g, "").replace(/,/g, ""));
}

function placeholderValues(input: NamingInput, locale: Locale): Record<string, string> {
  const f = input.fields;
  const get = (k: string) => str(fieldValue(f, k));
  const type = input.type;
  let date = input.documentDate ? dayOf(input.documentDate) : "";
  for (const k of DATE_KEYS[type] ?? []) {
    if (date) break;
    date = dayOf(get(k));
  }
  if (!date && input.capturedAt) date = dayOf(input.capturedAt);
  let month = "";
  for (const k of ["period", "dueDate", "date"]) {
    if (month) break;
    // A tax or a fee for a whole year is not one of December.
    month = /^(\d{4})-01-01\/\1-12-31$/.exec(get(k))?.[1] ?? monthOf(get(k));
  }
  if (!month) month = date.slice(0, 7);
  const amountKey = ({ receipt: "total", invoice: "amount", bill: "amountDue", pay_stub: "netPay", contract: "amount", insurance_policy: "premium" } as Partial<Record<DocumentType, string>>)[type];
  const amountField = amountKey ? f.find((x) => x.key === amountKey) : undefined;
  const amount = amountField && typeof amountField.value === "number" ? formatAmountForName(amountField.value, amountField.currency) : "";
  const expiry = get("expiryDate") || get("validUntil") || get("warrantyExpiry");
  const expYear = /^\d{4}/.test(expiry) ? expiry.slice(0, 4) : "";
  const parties = fieldValue(f, "parties");
  const partyList = Array.isArray(parties) ? parties : [];
  const counterparty =
    get("landlord") ||
    partyList.find((p) => /\b(?:inc|llc|ltd|corp|co|gmbh|company|properties|group|bank)\b|株式会社|有限公司|公司/i.test(p) || COMPANY.test(bareText(fold1to1(p)))) ||
    partyList[0] ||
    get("issuer") ||
    get("vendor");
  const subject = get("subject");
  const sid = subject ? subjectId(subject) : undefined;
  const words = TYPE_WORDS[locale] ?? TYPE_WORDS.en;
  const typeWord = words[modeWord(input) ?? type];
  return {
    date,
    month,
    year: get("taxYear") || date.slice(0, 4),
    type: typeWord,
    vendor: party(get("vendor")),
    amount,
    name: get("name"),
    exp: expYear ? (CJK_LOCALES.has(locale) ? expYear : `exp${expYear}`) : "",
    expYear,
    period: get("period"),
    institution: party(get("institution")),
    issuer: party(get("issuer")),
    bank: party(get("bank")),
    employer: party(get("employer")),
    counterparty: party(counterparty),
    landlord: party(get("landlord")),
    taxYear: get("taxYear") || date.slice(0, 4),
    formType: get("formType"),
    payer: party(get("payer")),
    subject: sid ? subjectName(sid, locale) ?? subject : subject,
    spec: get("spec"),
    product: get("product"),
    brand: get("brand"),
    insurer: party(get("insurer")),
    insured: get("insured"),
    company: party(get("company")),
    certName: get("name"),
    formName: get("formName"),
    title: input.title ?? get("title"),
    child: get("child"),
  };
}

/** What a form calls itself ("出口货物报关单", "入會申請表") says more than any word for its kind. */
const formTitle = (input: NamingInput): Field | undefined => input.fields.find((f) => f.key === "formName" && f.confidence >= 0.75);

function modeWord(input: NamingInput): Word | undefined {
  if (input.mode === "customs" && (input.type === "form" || input.type === "other")) return "customs";
  if (input.type !== "other") return undefined;
  switch (input.mode) {
    case "whiteboard":
      return "whiteboard";
    case "old_photo":
      return "photo";
    case "kids_art":
      return "artwork";
    case "book":
      return "book";
    default:
      return undefined;
  }
}

function modePattern(input: NamingInput): string | undefined {
  if (input.type === "form" && formTitle(input)) return "{date} {formName}";
  if (input.mode === "customs" && (input.type === "form" || input.type === "other")) return "{date} {type}";
  if (input.type !== "other") return undefined;
  switch (input.mode) {
    case "whiteboard":
    case "old_photo":
      return "{date} {type}";
    case "kids_art":
      return "{child} {date} {type}";
    case "book":
      return "{date} {type} {title}";
    default:
      return undefined;
  }
}

function render(template: string, values: Record<string, string>, fields: Field[]): string {
  return template.replace(/\{([^{}]+)\}/g, (_m, raw: string) => {
    const key = raw.trim();
    const k = ALIASES[key] ?? key;
    if (k in values) return values[k]!;
    if (k.startsWith("field:")) return str(fieldValue(fields, k.slice(6)));
    return str(fieldValue(fields, k));
  });
}

/** e.g. "2026-03-14 Receipt Costco 83.20" (no extension). Localized words for all 10 locales. */
export function buildDocumentName(input: NamingInput, opts: { locale: Locale; template?: string }): string {
  const locale = opts.locale in TYPE_WORDS ? opts.locale : "en";
  const values = placeholderValues(input, locale);
  const template = opts.template ?? modePattern(input) ?? PATTERNS[input.type] ?? "{date} {type}";
  let name = squash(render(template, values, input.fields).replace(/\s*\(\s*\)/g, " "));
  name = name.replace(/^[\s\-–—_,]+|[\s\-–—_,]+$/g, "");
  // "Certificate Certificate of Completion" → "Certificate of Completion".
  name = name.split(" ").filter((w, i, all) => i === 0 || w.toLowerCase() !== all[i - 1]!.toLowerCase()).join(" ");
  if (!name || name === values.date) name = squash(`${values.date} ${values.type}`);
  return sanitizeFileName(name);
}

/** Display title: the name without leading/trailing dates ("收據 Costco 83.20", App. C). */
export function buildDocumentTitle(input: NamingInput, opts: { locale: Locale; template?: string }): string {
  const name = buildDocumentName(input, opts);
  const t = squash(name.replace(/^\d{4}-\d{2}(?:-\d{2})?\s+/, "").replace(/\s+\d{4}-\d{2}-\d{2}$/, ""));
  return t || name;
}

// ---------------------------------------------------------------------------
// Sanitizing & uniqueness
// ---------------------------------------------------------------------------

const RESERVED = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;
const MAX_BYTES = 240;

/** Strip characters illegal on Windows/macOS/Android/drives, collapse spaces, cap length (default 120). */
export function sanitizeFileName(name: string, maxLength: number = MAX_FILE_NAME_LENGTH): string {
  let s = safeNormalize(String(name ?? ""), "NFC");
  s = s.replace(/[\t\n\r\u000b\u000c\u0085\u2028\u2029]/g, " ");
  s = s.replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "");
  s = s.replace(/"/g, "'").replace(/[\\/:|]/g, "-").replace(/[*?<>]/g, "");
  s = s.replace(/\s+/g, " ").trim();
  s = s.replace(/^[.\s]+/, "").replace(/[.\s]+$/, "");
  const { base, ext } = splitExt(s);
  let b = base;
  if (RESERVED.test(b.split(".")[0]!.trim())) b = `${b}_`;
  s = b + ext;
  const limit = Math.max(1, Math.floor(maxLength));
  if (s.length > limit || utf8Length(s) > MAX_BYTES) {
    const keepExt = ext.length > 0 && ext.length < limit / 2 ? ext : "";
    const room = limit - keepExt.length;
    let out = "";
    for (const g of graphemes(keepExt ? b : s)) {
      if (out.length + g.length > room || utf8Length(out + g + keepExt) > MAX_BYTES) break;
      out += g;
    }
    s = out.replace(/[.\s]+$/, "") + keepExt;
  }
  s = s.replace(/[.\s]+$/, "");
  return s || "Untitled";
}

function splitExt(name: string): { base: string; ext: string } {
  // An extension has a letter ("pdf", "mp3", "7z"); "Costco 83.20" has none.
  const m = /^(.+?)(\.(?=[A-Za-z0-9]{0,7}[A-Za-z])[A-Za-z0-9]{1,8})$/.exec(name);
  return m ? { base: m[1]!, ext: m[2]! } : { base: name, ext: "" };
}

const key = (s: string) => safeNormalize(s, "NFC").toLowerCase();

/** "x.pdf" → "x (2).pdf" when taken (§App. B). Comparison is case-insensitive (macOS/Windows). */
export function uniqueFileName(name: string, taken: Iterable<string>): string {
  const used = new Set<string>();
  for (const t of taken) used.add(key(t));
  if (!used.has(key(name))) return name;
  const { base, ext } = splitExt(name);
  const root = base.replace(/ \((\d+)\)$/, "");
  for (let n = 2; n < 100_000; n++) {
    const suffix = ` (${n})`;
    let b = root;
    if (b.length + suffix.length + ext.length > MAX_FILE_NAME_LENGTH) {
      let cut = "";
      for (const g of graphemes(b)) {
        if (cut.length + g.length + suffix.length + ext.length > MAX_FILE_NAME_LENGTH) break;
        cut += g;
      }
      b = cut.trimEnd();
    }
    const candidate = `${b}${suffix}${ext}`;
    if (!used.has(key(candidate))) return candidate;
  }
  return `${root} (${Date.now()})${ext}`;
}
