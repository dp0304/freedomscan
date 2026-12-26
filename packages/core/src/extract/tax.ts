/**
 * Tax forms (App. A): form type (W-2, 1099-x, 1098, 1040, P60, 源泉徴収票, 扣繳憑單, 원천징수영수증,
 * Lohnsteuerbescheinigung, Certificazione Unica, …), tax year (incl. 令和 and ROC years), payer,
 * main amount and the taxpayer id (sensitive).
 */
import type { Field } from "@freedomscan/schema";
import { best, cleanName, COMPANY_SUFFIX, idParser, labeled, labelRe, makeField, moneyIn, moneyParser, textParser, type Ctx, type Found, type Parser } from "./shared.ts";
import { findYears } from "../util/dates.ts";
import { fold1to1, titleCaseIfShouting, toHalfWidth } from "../util/text.ts";
import { isValidCnResidentId, isValidTwNationalId, isValidUsSsn } from "../pii.ts";
import { hkId } from "./identity.ts";
import { bareRe, bareText, placeIn } from "../scripts/letters.ts";
import * as W from "../scripts/words.ts";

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
  { re: /扣繳憑單/, value: "扣繳憑單" },
  { re: /(?:房屋稅|地價稅|(?:使用)?牌照稅|綜合所得稅|營業稅|贈與稅|遺產稅|土地增值稅|契稅)[^\n]{0,4}(?:繳款書|繳納通知書|核定通知書|繳款通知書|稅單)/, value: (m) => m[0] },
  { re: /\bir\s?56\s?([a-hm])\b/, value: (m) => `IR56${m[1]!.toUpperCase()}` },
  { re: /notice of assessment|評稅通知書/, value: "Notice of Assessment" },
  { re: /(?:real estate |property |secured |council )+tax (?:bill|statement|demand notice)/, value: (m) => m[0].replace(/(?:^|\s)[a-z]/g, (c) => c.toUpperCase()) },
  { re: /綜合所得稅[^\n]{0,10}申報/, value: "綜合所得稅結算申報書" },
  { re: /税收完税证明|个人所得税[^\n]{0,6}(?:完税证明|纳税记录|纳税清单)/, value: (m) => m[0] },
  { re: /完税证明|纳税记录/, value: "个人所得税纳税记录" },
  { re: /固定資産税[^\n]{0,16}?納税通知書|(?:市民税|住民税|県民税)[^\n]{0,16}?(?:税額決定|納税)[^\n]{0,4}通知書/, value: (m) => m[0] },
  { re: /원천징수영수증/, value: "원천징수영수증" },
  { re: /연말정산/, value: "연말정산" },
  { re: /lohnsteuerbescheinigung/, value: "Lohnsteuerbescheinigung" },
  { re: /\b[a-z]*steuerbescheid/, value: (m) => m[0][0]!.toUpperCase() + m[0].slice(1) },
  { re: /taxes? (?:fonciere|d'habitation)s?/, value: (m) => (m[0].includes("fonciere") ? "Taxe foncière" : "Taxe d'habitation") },
  { re: /certificazione unica/, value: "Certificazione Unica" },
  { re: /modello 730/, value: "730" },
  { re: /avis d'imposition/, value: "Avis d'imposition" },
  { re: /modelo 100\b/, value: "Modelo 100" },
  { re: /certificado de retenciones/, value: "Certificado de retenciones" },
  { re: /informe de rendimentos|comprovante de rendimentos/, value: "Informe de Rendimentos" },
  { re: /소득금액\s?증명원?/, value: "소득금액증명" },
  { re: /(재산세|자동차세|주민세|종합소득세|부가가치세)[^\n]{0,8}(?:고지서|신고서|납부서|통지서)/, value: (m) => m[1]! },
  { re: /avviso di pagamento (tari|imu)|\b(tari|imu)\b(?= 20\d\d)/, value: (m) => (m[1] ?? m[2])!.toUpperCase() },
  { re: /\b(iptu|ipva)\b/, value: (m) => m[1]!.toUpperCase() },
  { re: /declaracao de irs|modelo 3 de irs/, value: "IRS" },
  { re: /declaracion anual/, value: "Declaración anual" },
];

const ERA: Record<string, number> = { 令和: 2018, 平成: 1988 };

function findFormType(ctx: Ctx): Found<string> | undefined {
  for (const [value, words] of ctx.script ? W.TAX_FORMS : []) {
    for (const line of ctx.body) {
      const at = words.at(line.other);
      // "ภ.ง.ด.90": which of them it is stands behind.
      const no = at && value.startsWith("แบบ") ? /ภ\.?\s?ง\.?\s?ด\.?\s?(\d{1,2})(?!\d)/.exec(line.text)?.[1] : undefined;
      if (at) return { value: no ? `ภ.ง.ด.${no}` : value, conf: 0.9, spans: [{ line, start: at.start, end: at.end }] };
    }
  }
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

/** "за 2026 год", "φορολογικού έτους 2025", "عن سنة 2025", "वित्तीय वर्ष 2025-26", "ปีภาษี 2568". */
const YEARS_SAID = [
  "(?:за|отчетный период|налоговый период|отчетный год|звітний період|звітний рік)[^\\d]{0,24}?(\\d{4})\\s*(?:г|р)",
  "φορολογικ(?:ού|ό) (?:έτους|έτος)\\s*:?\\s*(\\d{4})",
  "(?:السنة|سنة|الفترة) (?:الضريبية|المالية)\\s*:?\\s*(\\d{4})",
  "عن (?:سنة|السنة|عام)\\s+(\\d{4})",
  "(?:سال|عملکرد|عملکرد سال|سال مالی|سال مالیاتی)\\s*:?\\s*(1[34]\\d\\d)(?!\\d)",
  "(?:निर्धारण|वित्तीय|आकलन|वित्त) वर्ष\\s*:?\\s*(\\d{4})",
  "(?:ปีภาษี|ประจำปี|ประจำปีภาษี|สำหรับปี)\\s*(?:พ\\.?\\s?ศ\\.?)?\\s*:?\\s*(\\d{4})",
].map((p) => bareRe(p));

function yearSaid(ctx: Ctx, ok: (y: number) => boolean): Found<number> | undefined {
  for (const re of ctx.script ? YEARS_SAID : []) {
    for (const line of ctx.body) {
      const m = line.other && re.exec(line.other.text);
      if (!m) continue;
      const y = +m[1]!;
      // The Persian year goes on into the next of ours, so this one is shown for a look.
      const [value, conf] = y > 2400 ? [y - 543, 0.92] : y < 1500 ? [y + 621, 0.7] : [y, 0.92];
      if (ok(value)) return { value, conf, spans: [{ line, ...placeIn(line.other!, m.index, m.index + m[0].length) }] };
    }
  }
  return undefined;
}

function findTaxYear(ctx: Ctx, form?: Found<string>): Found<number> | undefined {
  const nowY = ctx.now.getUTCFullYear();
  const ok = (y: number): boolean => y >= nowY - 30 && y <= nowY + 1;
  const said = yearSaid(ctx, ok);
  if (said) return said;
  const patterns: { re: RegExp; year: (m: RegExpExecArray) => number; conf: number }[] = [
    { re: /(令和|平成)\s*(\d{1,2}|元)\s*年分/, year: (m) => ERA[m[1]!]! + (m[2] === "元" ? 1 : +m[2]!), conf: 0.94 },
    { re: /(?:所得年度|年度)\s*[:：]?\s*(\d{2,3})(?!\d)|(?:民國|民国)\s*(\d{2,3})\s*年度|(?<!\d)(\d{3})\s*年度?\s*(?:房屋稅|地價稅|(?:使用)?牌照稅|綜合所得稅)/, year: (m) => 1911 + +(m[1] ?? m[2] ?? m[3])!, conf: 0.9 },
    { re: /(\d{4})\s*년\s*귀속|귀속\s?(?:연도|년도)\s*[:：]?\s*(\d{4})/, year: (m) => +(m[1] ?? m[2])!, conf: 0.93 },
    { re: /relativ[ao] all'anno (\d{4})|redditi (\d{4})(?!\d)|rendimentos (?:de|do ano de) (\d{4})(?!\d)/, year: (m) => +(m[1] ?? m[2] ?? m[3])!, conf: 0.93 },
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

/** American forms print the title at the top of a box: the name stands below it, what is beside it is another box. */
const PAYER_BOXES = labelRe(["employer's name, address, and zip code", "employer's name, address and zip code", "employer's name", "payer's name", "lender's name", "filer's name"]);
const PAYER_LABELS = labelRe([
  "employer name and address", "employer's full name and address", "employer name", "payer name", "payer",
  "name of employer", "僱主名稱", "雇主名称", "氏名又は名称", "支払者", "扣繳單位名稱", "扣繳單位", "扣缴单位", "扣缴义务人", "징수의무자", "법인명", "상호", "arbeitgeber", "datore di lavoro", "denominazione",
  "pagador", "retenedor", "fonte pagadora", "nome empresarial",
  "법인명(상호)", "상호(법인명)", "razon social", "datos de la persona o entidad pagadora", "entidad pagadora", "ragione sociale", "dati relativi al datore di lavoro",
], W.TAX_PAYER);
const AMOUNT_LABELS = labelRe([
  "wages, tips, other compensation", "nonemployee compensation", "interest income", "total ordinary dividends", "gross distribution", "rents", "royalties",
  "other income", "gross amount of payment card", "mortgage interest received", "payments received for qualified tuition", "pay in this employment",
  "total pay", "taxable pay", "pay", "支払金額", "給付總額", "所得總額", "收入额", "收入合计", "총급여", "급여총액", "bruttoarbeitslohn", "redditi di lavoro dipendente",
  "應納稅額", "實繳稅額", "应纳税额合计", "已缴税额合计", "已缴税额", "实缴（退）金额", "实缴金额", "total income", "total tax due", "tax due", "total amount due", "total due", "amount payable", "tax payable",
  "revenu fiscal de reference", "rendimientos integros", "retribuciones dinerarias", "rendimentos tributaveis", "total dos rendimentos",
  "급여 총액", "총 급여", "totale da versare", "importe integro",
], W.INCOME);

const SMALL_FIGURES = labelRe(["小写", "小寫"]);
const SUM_LABELS = labelRe(["합계", "총계", "납부할 세액", "total", "總額", "总额", "總計", "总计", "合計", "合计"]);

/** "Cota única | 10/02/2027 | 1.128,60": the tax of a year paid at once, above its parts. */
const IN_ONE_SUM = labelRe(["cota unica", "rata unica", "unica soluzione", "pago unico", "cuota unica"]);

const SSN_LABELS = labelRe(["employee's social security number", "social security number", "employee's ssn", "recipient's tin", "recipient's identification number", "your social security number"]);

const OWN_TAX_ID = labelRe([], W.TAX_ID);
/** Numbers of the tax office: that of the firm stands before that of the person. In Russia the longer one is a person's. */
function ownTaxId(ctx: Ctx): Found<string> | undefined {
  const all = labeled(ctx, OWN_TAX_ID, (text, _line, from) => {
    const m = /(?<!\d)\d(?:[ -]?\d){8,12}(?!\d)/.exec(text.slice(from));
    return m ? { value: m[0].replace(/[ -]/g, ""), start: from + m.index, end: from + m.index + m[0].length } : null;
  }, { below: 1, conf: 0.88 });
  const own = ctx.tongue === "ru" ? all.filter((f) => f.value.length === 12) : all;
  const last = own.at(-1);
  return last && new Set(own.map((f) => f.value)).size > 1 ? { ...last, conf: Math.min(last.conf, 0.78) } : last;
}

function findTaxpayerId(ctx: Ctx): Found<string> | undefined {
  if (ctx.script) return ownTaxId(ctx);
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
  // A specimen, or a digit read wrong: the number stands behind its title all the same.
  const ssn = best(labeled(ctx, SSN_LABELS, idParser(/\b\d{3}-\d{2}-\d{4}\b/), { below: 1, conf: 0.8 }));
  if (ssn) return ssn;
  const hk = hkId(ctx);
  if (hk) return hk;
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
  const plain = textParser({ max: 80 });
  // "PAYER'S name, street address, city or town, state": the title of the box goes on to the end of the line.
  const payerName: typeof plain = (text, line, from) => (from > 0 && /^['’s\s,]*(?:and )?(?:(?:street )?address|city|country|zip)\b/.test(line.folded.slice(from, text.length)) ? null : plain(text, line, from));
  // "Налоговый агент ООО «Образец Плюс»" at the head, and at the foot "Налоговый агент: Громова Л. А.", who signs for it.
  const firm = ctx.script ? labeled(ctx, PAYER_LABELS, payerName, { below: 1, conf: 0.9 }).find((f) => [W.COMPANY, W.FIRM, W.ORG].some((w) => w.test(bareText(fold1to1(f.value))))) : undefined;
  let payer = firm ?? best(labeled(ctx, PAYER_BOXES, payerName, { below: 1, right: false })) ?? best(labeled(ctx, PAYER_LABELS, payerName, { below: 1, exclude: /identification number|\bein\b|\btin\b|\brtn\b|file no|federal id|番号|編號|编号|支払者\s*(?:の)?\s*(?:住所|所在地)/ }));
  if (payer) payer = { ...payer, value: titleCaseIfShouting(cleanName(payer.value.split(/\s{2,}/)[0]!)) };
  if (!payer) {
    const line = ctx.body.find((l) => COMPANY_SUFFIX.test(l.folded) && !/department|internal revenue|treasury|hm revenue|国税|國稅|税务局|finanzamt|agenzia/.test(l.folded));
    if (line) payer = { value: titleCaseIfShouting(cleanName(line.text)), conf: 0.7, spans: [{ line, start: 0, end: line.text.length }] };
  }
  if (payer) fields.push(makeField("payer", payer));
  // Tax forms are filled in with whole dollars: 「總額 364,000」.
  const wholeSum: Parser<number> = (text, line, from) => {
    const m = moneyIn(ctx, line).find((v) => v.start >= from && v.end <= text.length && v.amount > 0 && (v.decimals === 2 || /\d,\d{3}/.test(v.raw)));
    return m ? { value: m.amount, start: m.start, end: m.end, currency: m.currency ?? ctx.currency } : null;
  };
  // 「合计金额（大写）…（小写）￥120.60」: the sum in figures stands behind the one in words.
  const amount = best(labeled(ctx, SMALL_FIGURES, moneyParser(ctx), { below: 0 })) ?? labeled(ctx, AMOUNT_LABELS, moneyParser(ctx), { below: 1 })[0] ?? labeled(ctx, SUM_LABELS, wholeSum, { below: 0, conf: 0.84, lead: true }).at(-1) ?? (ctx.speech ? labeled(ctx, IN_ONE_SUM, moneyParser(ctx), { below: 1, conf: 0.84 })[0] : undefined);
  if (amount) fields.push(makeField("amount", amount));
  const tin = findTaxpayerId(ctx);
  if (tin) fields.push(makeField("taxpayerId", tin));
  return fields;
}
