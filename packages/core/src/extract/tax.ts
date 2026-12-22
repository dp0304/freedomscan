/**
 * Tax forms (App. A): form type (W-2, 1099-x, 1098, 1040, P60, 源泉徴収票, 扣繳憑單, 원천징수영수증,
 * Lohnsteuerbescheinigung, Certificazione Unica, …), tax year (incl. 令和 and ROC years), payer,
 * main amount and the taxpayer id (sensitive).
 */
import type { Field } from "@freedomscan/schema";
import { best, cleanName, COMPANY_SUFFIX, labeled, labelRe, makeField, moneyParser, textParser, type Ctx, type Found } from "./shared.ts";
import { findYears } from "../util/dates.ts";
import { titleCaseIfShouting, toHalfWidth } from "../util/text.ts";
import { isValidCnResidentId, isValidTwNationalId, isValidUsSsn } from "../pii.ts";

const FORMS: { re: RegExp; value: string | ((m: RegExpExecArray) => string) }[] = [
  { re: /\bform\s*w-?2c\b|\bw-2c\b/, value: "W-2c" },
  { re: /\bform\s*w-?2\b|\bw-2\b|wage and tax statement/, value: "W-2" },
  { re: /\b1099-(nec|misc|int|div|b|r|g|k|s|sa|q|c|oid|patr|ltc|da)\b/, value: (m) => `1099-${m[1]!.toUpperCase()}` },
  { re: /\bform\s*1099\b/, value: "1099" },
  { re: /\b1098-(t|e|c|ma|q)\b/, value: (m) => `1098-${m[1]!.toUpperCase()}` },
  { re: /\bform\s*1098\b|mortgage interest statement/, value: "1098" },
  { re: /\bform\s*1040(-sr|-nr|-x)?\b|u\.?s\.? individual income tax return/, value: (m) => `1040${(m[1] ?? "").toUpperCase()}` },
  { re: /\bform\s*w-?9\b|request for taxpayer identification/, value: "W-9" },
  { re: /\bform\s*w-?4\b|employee'?s withholding certificate/, value: "W-4" },
  { re: /\bp60\b/, value: "P60" },
  { re: /\bp45\b/, value: "P45" },
  { re: /\bp11d\b/, value: "P11D" },
  { re: /\bsa302\b/, value: "SA302" },
  { re: /源泉徴収票|源泉徵收票/, value: "源泉徴収票" },
  { re: /確定申告書/, value: "確定申告書" },
  { re: /各類所得扣繳暫繳憑單|扣繳憑單/, value: "扣繳憑單" },
  { re: /綜合所得稅[^\n]{0,10}申報/, value: "綜合所得稅結算申報書" },
  { re: /完税证明|纳税记录/, value: "个人所得税纳税记录" },
  { re: /원천징수영수증/, value: "원천징수영수증" },
  { re: /연말정산/, value: "연말정산" },
  { re: /lohnsteuerbescheinigung/, value: "Lohnsteuerbescheinigung" },
  { re: /steuerbescheid/, value: "Steuerbescheid" },
  { re: /certificazione unica/, value: "Certificazione Unica" },
  { re: /modello 730/, value: "730" },
  { re: /avis d'imposition/, value: "Avis d'imposition" },
  { re: /modelo 100\b/, value: "Modelo 100" },
  { re: /certificado de retenciones/, value: "Certificado de retenciones" },
  { re: /informe de rendimentos|comprovante de rendimentos/, value: "Informe de Rendimentos" },
];

const ERA: Record<string, number> = { 令和: 2018, 平成: 1988 };

function findFormType(ctx: Ctx): Found<string> | undefined {
  for (const f of FORMS) {
    for (const line of ctx.body) {
      const m = f.re.exec(line.folded);
      if (m) {
        const value = typeof f.value === "string" ? f.value : f.value(m);
        return { value, conf: /form|statement|票|憑單|영수증|bescheinigung|certificazione/.test(m[0]) ? 0.95 : 0.9, spans: [{ line, start: m.index, end: m.index + m[0].length }] };
      }
    }
  }
  return undefined;
}

function findTaxYear(ctx: Ctx, form?: Found<string>): Found<number> | undefined {
  const nowY = ctx.now.getUTCFullYear();
  const ok = (y: number): boolean => y >= nowY - 30 && y <= nowY + 1;
  const patterns: { re: RegExp; year: (m: RegExpExecArray) => number; conf: number }[] = [
    { re: /(令和|平成)\s*(\d{1,2}|元)\s*年分/, year: (m) => ERA[m[1]!]! + (m[2] === "元" ? 1 : +m[2]!), conf: 0.94 },
    { re: /(?:所得年度|年度)\s*[:：]?\s*(\d{2,3})(?!\d)|(?:民國|民国)\s*(\d{2,3})\s*年度/, year: (m) => 1911 + +(m[1] ?? m[2])!, conf: 0.9 },
    { re: /(\d{4})\s*년\s*귀속/, year: (m) => +m[1]!, conf: 0.93 },
    { re: /tax year (?:to|ending)\s+(?:\d{1,2}\s+)?(?:april|apr)\s+(?:\d{1,2}\s+)?(\d{4})/, year: (m) => +m[1]!, conf: 0.92 },
    { re: /(?:tax|calendar|fiscal)\s+year\s*[:：]?\s*(\d{4})(?!\d)|for (?:the )?(?:tax |calendar )?year\s+(\d{4})/, year: (m) => +(m[1] ?? m[2])!, conf: 0.93 },
    { re: /(?:anno|periodo) d'imposta\s+(\d{4})|steuerjahr\s+(\d{4})|kalenderjahr\s+(\d{4})|veranlagungszeitraum\s+(\d{4})|ejercicio\s+(\d{4})|revenus (?:de |de l'annee )?(\d{4})|ano-?calendario\s+(?:de\s+)?(\d{4})|纳税年度\s*[:：]?\s*(\d{4})|(\d{4})\s*年度|(\d{4})\s*年分/, year: (m) => +m.slice(1).find((g) => g !== undefined)!, conf: 0.92 },
  ];
  for (const p of patterns) {
    for (const line of ctx.body) {
      const m = p.re.exec(toHalfWidth(line.folded));
      if (m) {
        const y = p.year(m);
        if (ok(y)) return { value: y, conf: p.conf, spans: [{ line, start: m.index, end: m.index + m[0].length }] };
      }
    }
  }
  // A year printed next to the form title ("Form W-2 Wage and Tax Statement 2025").
  if (form) {
    const line = form.spans[0]!.line;
    const years = findYears(line.text).filter((y) => ok(y.year));
    if (years.length) return { value: years[0]!.year, conf: 0.92, spans: [{ line, start: years[0]!.start, end: years[0]!.end }] };
  }
  // Most frequent plausible year.
  const counts = new Map<number, { n: number; line: (typeof ctx.body)[number]; start: number; end: number }>();
  for (const line of ctx.body) {
    for (const y of findYears(line.text)) {
      if (!ok(y.year) || y.year > nowY) continue;
      const c = counts.get(y.year);
      if (c) c.n++;
      else counts.set(y.year, { n: 1, line, start: y.start, end: y.end });
    }
  }
  const top = [...counts.entries()].sort((a, b) => b[1].n - a[1].n || b[0] - a[0])[0];
  if (!top) return undefined;
  return { value: top[0], conf: 0.7, spans: [{ line: top[1].line, start: top[1].start, end: top[1].end }] };
}

const PAYER_LABELS = labelRe([
  "employer's name, address, and zip code", "employer's name, address and zip code", "employer's name", "employer name and address",
  "employer's full name and address", "employer name", "payer's name", "payer name", "payer", "lender's name", "filer's name",
  "氏名又は名称", "支払者", "扣繳單位名稱", "扣繳單位", "扣缴单位", "扣缴义务人", "징수의무자", "법인명", "상호", "arbeitgeber", "datore di lavoro", "denominazione",
  "pagador", "retenedor", "fonte pagadora", "nome empresarial",
]);
const AMOUNT_LABELS = labelRe([
  "wages, tips, other compensation", "nonemployee compensation", "interest income", "total ordinary dividends", "gross distribution", "rents", "royalties",
  "other income", "gross amount of payment card", "mortgage interest received", "payments received for qualified tuition", "pay in this employment",
  "total pay", "taxable pay", "pay", "支払金額", "給付總額", "所得總額", "收入额", "收入合计", "총급여", "급여총액", "bruttoarbeitslohn", "redditi di lavoro dipendente",
  "revenu fiscal de reference", "rendimientos integros", "retribuciones dinerarias", "rendimentos tributaveis", "total dos rendimentos",
]);

function findTaxpayerId(ctx: Ctx): Found<string> | undefined {
  const tests: { re: RegExp; ok?: (s: string) => boolean; conf: number }[] = [
    { re: /\b\d{3}-\d{2}-\d{4}\b/, ok: isValidUsSsn, conf: 0.93 },
    { re: /\b[X*]{3}-[X*]{2}-\d{4}\b/i, conf: 0.85 },
    { re: /\b\d{17}[\dXx]\b/, ok: (s) => isValidCnResidentId(s, ctx.now), conf: 0.95 },
    { re: /\b[A-Z][12]\d{8}\b/, ok: isValidTwNationalId, conf: 0.93 },
    { re: /\b[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/, conf: 0.9 },
    { re: /\b\d{6}-[1-4]\d{6}\b/, conf: 0.88 },
    { re: /\b[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]\b/, conf: 0.9 },
    { re: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/, conf: 0.88 },
  ];
  for (const t of tests) {
    for (const line of ctx.body) {
      // The employer's EIN (12-3456789) is not the taxpayer id.
      const m = t.re.exec(line.text);
      if (m && (!t.ok || t.ok(m[0]))) return { value: m[0], conf: t.conf, spans: [{ line, start: m.index, end: m.index + m[0].length }] };
    }
  }
  const labeledId = best(labeled(ctx, labelRe(["個人番号", "マイナンバー", "steuerliche identifikationsnummer", "identifikationsnummer", "steuer-id", "codice fiscale", "numero fiscal", "nif"]), (text, _l, from) => {
    const m = /[A-Z0-9][A-Z0-9 ]{7,18}[A-Z0-9]/.exec(text.slice(from));
    return m && /\d{6}/.test(m[0].replace(/ /g, "")) ? { value: m[0], start: from + m.index, end: from + m.index + m[0].length } : null;
  }));
  return labeledId ? { ...labeledId, conf: 0.85 } : undefined;
}

export function extractTaxForm(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const form = findFormType(ctx);
  if (form) fields.push(makeField("formType", form));
  const year = findTaxYear(ctx, form);
  if (year) fields.push(makeField("taxYear", year));
  let payer = best(labeled(ctx, PAYER_LABELS, textParser({ max: 80 }), { below: 1, exclude: /identification number|\bein\b|\btin\b|federal id|番号|編號|编号/ }));
  if (payer) payer = { ...payer, value: titleCaseIfShouting(cleanName(payer.value.split(/\s{2,}/)[0]!)) };
  if (!payer) {
    const line = ctx.body.find((l) => COMPANY_SUFFIX.test(l.folded) && !/department|internal revenue|treasury|hm revenue|国税|國稅|税务局|finanzamt|agenzia/.test(l.folded));
    if (line) payer = { value: titleCaseIfShouting(cleanName(line.text)), conf: 0.7, spans: [{ line, start: 0, end: line.text.length }] };
  }
  if (payer) fields.push(makeField("payer", payer));
  const amount = labeled(ctx, AMOUNT_LABELS, moneyParser(ctx), { below: 1 })[0];
  if (amount) fields.push(makeField("amount", amount));
  const tin = findTaxpayerId(ctx);
  if (tin) fields.push(makeField("taxpayerId", tin));
  return fields;
}
