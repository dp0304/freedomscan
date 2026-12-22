/**
 * Common tax documents by country, for 報稅季 checklists and the tax_form detector.
 * `typicalMonth` = month the document usually arrives or is due (1–12); omitted when it varies.
 * Not verified against official sources — informational only.
 */
import type { TaxFormType } from "../types.ts";

type Row = readonly [code: string, name: string, typicalMonth?: number, localName?: string];

const ROWS: Readonly<Record<string, readonly Row[]>> = {
  US: [
    ["W-2", "Wage and Tax Statement", 1],
    ["1099-NEC", "Nonemployee compensation", 1],
    ["1099-MISC", "Miscellaneous information", 1],
    ["1099-INT", "Interest income", 1],
    ["1099-DIV", "Dividends and distributions", 2],
    ["1099-B", "Proceeds from broker transactions", 2],
    ["1099-R", "Retirement plan distributions", 1],
    ["1099-G", "Government payments (e.g. unemployment)", 1],
    ["1099-K", "Payment card and third-party network transactions", 1],
    ["1098", "Mortgage interest statement", 1],
    ["1098-T", "Tuition statement", 1],
    ["1098-E", "Student loan interest statement", 1],
    ["1095-A", "Health Insurance Marketplace statement", 1],
    ["SSA-1099", "Social Security benefit statement", 1],
    ["K-1", "Partner's / shareholder's share of income", 3],
    ["1040", "Individual income tax return", 4],
  ],
  GB: [
    ["P60", "End of year certificate", 5],
    ["P45", "Details of employee leaving work"],
    ["P11D", "Expenses and benefits", 7],
    ["SA302", "Tax calculation"],
    ["SA100", "Self Assessment tax return", 1],
  ],
  CA: [
    ["T4", "Statement of remuneration paid", 2],
    ["T4A", "Pension, retirement, annuity and other income", 2],
    ["T5", "Statement of investment income", 2],
    ["T2202", "Tuition and enrolment certificate", 2],
    ["RRSP", "RRSP contribution receipt", 3],
    ["T4E", "Employment insurance benefits", 2],
    ["T5008", "Statement of securities transactions", 2],
    ["NOA", "Notice of Assessment"],
  ],
  AU: [
    ["Income statement", "Income statement (myGov)", 7],
    ["Notice of assessment", "Notice of assessment"],
    ["PHI statement", "Private health insurance statement", 7],
  ],
  JP: [
    ["源泉徴収票", "Withholding tax statement", 1, "源泉徴収票"],
    ["確定申告書", "Final income tax return", 3, "確定申告書"],
    ["支払調書", "Payment record", 1, "支払調書"],
    ["公的年金等の源泉徴収票", "Public pension withholding statement", 1, "公的年金等の源泉徴収票"],
    ["生命保険料控除証明書", "Life insurance premium deduction certificate", 10, "生命保険料控除証明書"],
    ["寄附金受領証明書", "Donation receipt (furusato nozei)", undefined, "寄附金受領証明書"],
  ],
  KR: [
    ["근로소득 원천징수영수증", "Earned income withholding receipt", 3, "근로소득 원천징수영수증"],
    ["연말정산 간소화 자료", "Year-end tax settlement data", 1, "연말정산 간소화 자료"],
    ["종합소득세 신고서", "Global income tax return", 5, "종합소득세 신고서"],
  ],
  TW: [
    ["各類所得扣繳暨免扣繳憑單", "Withholding statement", 2, "各類所得扣繳暨免扣繳憑單"],
    ["綜合所得稅結算申報書", "Individual income tax return", 5, "綜合所得稅結算申報書"],
    ["綜合所得稅各類所得資料清單", "Income data list", 5, "綜合所得稅各類所得資料清單"],
  ],
  CN: [
    ["个人所得税纳税记录", "Individual income tax payment record", undefined, "个人所得税纳税记录"],
    ["个人所得税年度汇算申报表", "Annual IIT reconciliation return", 3, "个人所得税年度汇算申报表"],
    ["专项附加扣除信息", "Special additional deduction information", 12, "专项附加扣除信息"],
  ],
  DE: [
    ["Lohnsteuerbescheinigung", "Annual wage tax certificate", 2, "Lohnsteuerbescheinigung"],
    ["Einkommensteuererklärung", "Income tax return", 7, "Einkommensteuererklärung"],
    ["Einkommensteuerbescheid", "Income tax assessment", undefined, "Einkommensteuerbescheid"],
    ["Jahressteuerbescheinigung", "Annual bank tax certificate", 3, "Jahressteuerbescheinigung"],
    ["Zuwendungsbestätigung", "Donation receipt", undefined, "Zuwendungsbestätigung"],
  ],
  FR: [
    ["2042", "Income tax return", 5, "Déclaration des revenus"],
    ["Avis d'imposition", "Tax notice", 8, "Avis d'imposition"],
    ["IFU", "Annual investment income statement", 3, "Imprimé fiscal unique"],
    ["Attestation fiscale", "Tax certificate (e.g. childcare, home services)", 2, "Attestation fiscale"],
  ],
  ES: [
    ["Certificado de retenciones", "Withholding certificate", 3, "Certificado de retenciones"],
    ["Modelo 100", "Income tax return (IRPF)", 4, "Modelo 100"],
    ["Datos fiscales", "Tax data from the tax agency", 4, "Datos fiscales"],
  ],
  IT: [
    ["CU", "Single certification of income", 3, "Certificazione Unica"],
    ["730", "Simplified income tax return", 5, "Modello 730"],
    ["Redditi PF", "Individual income tax return", undefined, "Modello Redditi PF"],
    ["F24", "Tax payment form", 6, "Modello F24"],
  ],
  PT: [
    ["Declaração de rendimentos", "Annual income statement", 1, "Declaração de rendimentos"],
    ["Modelo 3 IRS", "Income tax return", 4, "Modelo 3 IRS"],
    ["Nota de liquidação", "Tax assessment notice", undefined, "Nota de liquidação"],
  ],
  BR: [
    ["Informe de Rendimentos", "Income statement", 2, "Informe de Rendimentos"],
    ["DIRPF", "Individual income tax return", 3, "Declaração de Imposto de Renda Pessoa Física"],
    ["DARF", "Federal tax payment slip", 5, "Documento de Arrecadação de Receitas Federais"],
  ],
};

export const TAX_FORM_TYPES: readonly TaxFormType[] = Object.entries(ROWS).flatMap(([country, rows]) =>
  rows.map(([code, name, typicalMonth, localName]) => ({
    country,
    code,
    name,
    ...(typicalMonth !== undefined ? { typicalMonth } : {}),
    ...(localName !== undefined ? { localName } : {}),
  })),
);
