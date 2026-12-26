/**
 * Building blocks for field extraction: an extraction context, multilingual label matching on
 * folded text, value parsers (money, dates, ids, text) and "where is the value" search on the same
 * line, the same row to the right, or the line below (aligned with the label).
 */
import type { Box, Field, FieldValue, Locale, RegionCode } from "@freedomscan/schema";
import type { OcrPage } from "../types.ts";
import {
  boxForRange,
  centerDistanceX,
  leftNeighbors,
  linesBelow,
  rightNeighbors,
  toDocLines,
  unionBoxes,
  wordConfidence,
  worstCharacter,
  type DocLine,
} from "../util/ocr.ts";
import { findDates, isValidYmd, paperDateOrder, type DateMatch, type DateOrder } from "../util/dates.ts";
import { findMoney, inferCurrency, isCurrencyGuessed, isYenOrYuanOpen, isZeroDecimalCurrency, type MoneyMatch } from "../util/money.ts";
import { escapeRegExp, fold1to1, hasCjk, scriptCounts, squash } from "../util/text.ts";
import { hanKey, hanVariants, isTraditionalOnly } from "../util/hanfold.ts";
import { speechOf, type Speech } from "../util/speech.ts";
import { bareText, hasOtherLetters, OTHER_LETTERS, ownLetters, persianLetters, placeIn, withOwnLetters, writingOf, type ScriptId } from "../scripts/letters.ts";
import { beginsWith, words, type Words } from "../scripts/find.ts";
import { calendarOf, type Calendar } from "../scripts/calendar.ts";
import { AFTER_NAME, BIRTH, COMPANY, ISSUER, LABELS, ORG, RECIPIENT, STREET } from "../scripts/words.ts";
import { joinLines, joinedSpans } from "./joined.ts";

export interface Ctx {
  pages: OcrPage[];
  lines: DocLine[];
  /** Non-empty lines in reading order, without the title bar of a window (a photo or picture of a screen). */
  body: DocLine[];
  text: string;
  folded: string;
  locale?: Locale;
  region?: RegionCode;
  now: Date;
  order: DateOrder;
  /** The paper settles the order of its numeric dates, see {@link paperDateOrder}. */
  orderSure: boolean;
  roc: boolean;
  currency: string;
  /** The paper does not say whose money it is. */
  currencyGuessed: boolean;
  /** … and there is no usual answer either: amounts are shown with a question. */
  currencyAsked: boolean;
  /** The paper is in Cyrillic, Greek, Arabic, Devanagari or Thai, and in this language. */
  script?: ScriptId;
  tongue?: string;
  /** It counts the years as Persians or Thais do. */
  calendar?: Calendar;
  /** The paper is in Korean, Spanish, Portuguese or Italian. */
  speech?: Speech;
  moneyCache: Map<DocLine, MoneyMatch[]>;
  dateCache: Map<string, DateMatch[]>;
}

/** "contract.pdf - Reader", "合同样本.pdf": the program that shows the paper wrote this over it, the paper itself did not. */
const isWindowTitle = (text: string): boolean => text.length <= 80 && /^[^:：]*[^\s/\\:：]\.(?:pdf|docx?|xlsx?|pptx?|odt|rtf|txt|md|html?|jpe?g|png|heic|tiff?)(?![\p{L}\d])/iu.test(text);

export function makeCtx(input: { pages: OcrPage[]; locale?: Locale; region?: RegionCode; now?: Date }): Ctx {
  const read = toDocLines(input.pages ?? []);
  const lines = writingOf(read.map((l) => l.text).join("\n")).tongue === "fa" ? read.map((l) => ({ ...l, text: persianLetters(l.text) })) : read;
  const all = joinWrappedTitles(joinWrappedLabels(lines.filter((l) => l.text.trim().length > 0)));
  const body = all.length > 6 ? all.filter((l, i) => i > 2 || !isWindowTitle(l.text.trim())) : all;
  const text = body.map((l) => l.text).join("\n");
  let trad = 0;
  for (const ch of text) if (isTraditionalOnly(ch.codePointAt(0)!)) trad++;
  const sc = scriptCounts(text);
  const currency = inferCurrency(text, { region: input.region, locale: input.locale });
  const roc = input.locale === "zh-Hant" || /民國|民国|中華民國/.test(text) || (trad >= 3 && sc.kana === 0);
  const now = input.now ?? new Date();
  const dates = paperDateOrder(text, { region: input.region, locale: input.locale, now });
  const writing = writingOf(text);
  const calendar = writing.main && calendarOf(text);
  const currencyGuessed = isCurrencyGuessed(text, { region: input.region, locale: input.locale });
  const speech = writing.main ? undefined : speechOf(text);
  return {
    pages: input.pages ?? [],
    lines,
    body,
    text,
    folded: body.map((l) => l.folded).join("\n"),
    locale: input.locale,
    region: input.region,
    now,
    // Nothing known about the reader: a paper in dollars writes the month first.
    order: !dates.sure && !input.region && !input.locale && currency === "USD" ? "MDY" : dates.order,
    orderSure: dates.sure,
    roc,
    currency,
    currencyGuessed,
    currencyAsked: currencyGuessed && (writing.main !== undefined || isYenOrYuanOpen(text)),
    ...(writing.main ? { script: writing.main, tongue: writing.tongue! } : {}),
    ...(calendar ? { calendar } : {}),
    ...(speech ? { speech } : {}),
    moneyCache: new Map(),
    dateCache: new Map(),
  };
}

// ---------------------------------------------------------------------------
// Values in a line
// ---------------------------------------------------------------------------

export function moneyIn(ctx: Ctx, line: DocLine): MoneyMatch[] {
  let m = ctx.moneyCache.get(line);
  if (!m) {
    // "余额：18,234.56" is an amount, "12:36" is not: a colon behind a word only parts label and value.
    // "1 912.40" by itself on a paper in euros is "1 912,40", the comma read as a point.
    const text = line.text.replace(/([^\d\s])[:：](?=\s?[-+(¥￥$€£]?\d)/g, "$1 ").replace(/^(\s*\d{1,3}(?: \d{3})+)\.(?=\d{2}\s*(?:€|EUR)?\s*$)/, ctx.currency === "EUR" ? "$1," : "$&");
    m = findMoney(text, { region: ctx.region, locale: ctx.locale, text: ctx.text });
    ctx.moneyCache.set(line, m);
  }
  return m;
}

/** A money match that is plausibly an amount (not a box number, quantity or year). */
export function isPlausibleAmount(ctx: Ctx, line: DocLine, m: MoneyMatch): boolean {
  // Nothing in Persia costs 792 rials or 9.09: noughts were lost on the way.
  if (ctx.tongue === "fa" && /^IR[RT]$/.test(m.currency ?? ctx.currency) && (m.decimals > 0 || Math.abs(m.amount) < 1000)) return false;
  // "القيمة الإيجارية . . • 1 جنيه": Arabic noughts are points, and what is left of 6500 is no amount.
  if (ctx.script === "arab" && m.decimals === 0 && Math.abs(m.amount) < 1000 && /(?:^|[^.•·\s])\s*(?:[.•·]\s*){2,5}$/.test(line.text.slice(0, m.start))) return false;
  if (m.explicit || m.decimals === 2) return true;
  // "4.250 euros": only the word says that it is money.
  if (ctx.speech && m.amount > 0 && /^\s*(?:\([^()]{3,60}\)\s*)?(?:euros?|reais|pesos|dolares)\b/.test(line.folded.slice(m.end))) return true;
  if (m.decimals === 1) return false;
  const cur = m.currency ?? ctx.currency;
  if (!isZeroDecimalCurrency(cur)) return false;
  // Integers in JPY/KRW/TWD documents: must not be followed by words on the line ("2 Federal …").
  const after = line.text.slice(m.end);
  if (/[A-Za-z\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]{2,}/.test(after) && !/^[\s]*(?:元|円|圓|원|-)/.test(after)) return false;
  // 「인원 : 3명」, 「테이블 : 7번」, 「16세」, 「42.5 ㎡」
  if (!m.explicit && /^\s?(?:[명개번호층회일월년시분매건권장대인차세주박석점병잔통]|㎡|%)(?![가-힣])/.test(after)) return false;
  // "۱۴۰۵" is a year in Persia, and "2 عدد" a number of pieces.
  if (ctx.script && !m.explicit && !/[,.]/.test(m.raw) && ((ctx.calendar === "solar" && m.amount >= 1300 && m.amount <= 1500) || Math.abs(m.amount) < 1000 || hasOtherLetters(after))) return false;
  if (Math.abs(m.amount) >= 1900 && Math.abs(m.amount) <= 2100 && !/[,.]/.test(m.raw) && !m.explicit) return false; // a year
  // 「統一編號 00012343」, 「電話：25550417」
  if (/(?:[编編][号號]|[号號][码碼]|[统統][编編]|[帐帳账賬卡单單票][号號]|[电電][话話]|手[机機]|番号|번호)\s*[:：]?\s*$/.test(line.text.slice(0, m.start))) return false;
  return Math.abs(m.amount) >= 1;
}

export function datesIn(ctx: Ctx, text: string, monthPrecision = false): DateMatch[] {
  const key = (monthPrecision ? "m:" : "d:") + text;
  let d = ctx.dateCache.get(key);
  if (!d) {
    // "09 08 1988" on a Ukrainian card.
    if (ctx.tongue === "uk" || (ctx.speech && ctx.speech !== "ko" && /^\D*\d\d \d\d (?:19|20)\d\d\D*(?:\d\d \d\d (?:19|20)\d\d\D*)?$/.test(text))) text = text.replace(/(?<!\d ?)(\d\d) (\d\d) ((?:19|20)\d\d)(?! ?\d)/g, "$1.$2.$3");
    const closed = ctx.speech && ctx.speech !== "ko" ? /^\D*(?<!\d)(\d\d) ?(\d\d) ?((?:19|20)\d\d)\D*$/.exec(text) : null;
    d = findDates(text, { order: ctx.order, sure: ctx.orderSure, roc: ctx.roc, now: ctx.now, monthPrecision, ...(ctx.calendar ? { calendar: ctx.calendar } : {}) });
    // "1503 2031" on a Spanish card: a blank was not read.
    if (closed && !d.length && isValidYmd(+closed[3]!, +closed[2]!, +closed[1]!)) {
      const start = text.indexOf(closed[1]!);
      const raw = /\d[\d ]*\d/.exec(text.slice(start))![0];
      d = [{ iso: `${closed[3]}-${closed[2]}-${closed[1]}`, precision: "day", start, end: start + raw.length, raw }];
    }
    ctx.dateCache.set(key, d);
  }
  return d;
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

export type Label = string | RegExp;

/** Every label any of the readers looks for, folded, without spaces: the title of one box is never the value of another. */
// Those that the readers look for with a pattern (not inside 被保險人) are named here.
// Chinese ones are kept in simplified characters.
const KNOWN = new Set<string>(["保险人", "保险人名称", "保険者"]);
const HAN_RUN = /[\u3005-\u3007\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/g;

/** `s` is a chain of known labels: 「合計金額」, "date of birth sex". */
function isChain(s: string, more?: ReadonlySet<string>): boolean {
  const known = (part: string): boolean => KNOWN.has(part) || more?.has(part) === true;
  if (known(s)) return true;
  for (let n = s.length - 1; n > 1; n--) if (known(s.slice(0, n)) && isChain(s.slice(n), more)) return true;
  return false;
}

/**
 * The text is the title of a box and nothing else, also in two languages ("姓 Family Name", "護照號碼 Passport No.")
 * and with what is said in brackets ("金額（元）"). `more`: titles that count for this question only.
 */
export function isLabelText(text: string, more?: ReadonlySet<string>): boolean {
  const all = fold1to1(text);
  const bare = all.replace(/\([^()]*\)|（[^（）]*）/g, " ");
  const f = /[^\s:：]/.test(bare) ? bare : all.replace(/[()（）]/g, " ");
  if (/\d{2}/.test(f)) return false;
  if (hasOtherLetters(f)) return isOtherLabel(f);
  const han = hanKey(f.match(HAN_RUN)?.join("") ?? "");
  const latin = f.replace(HAN_RUN, " ").replace(/[^a-z]+/g, "");
  if ((han === "" && latin === "") || (han !== "" && !isChain(han, more))) return false;
  return latin === "" || isChain(latin, more) || (han !== "" && latin.length <= 24 && !/\d/.test(f));
}

/** What is left of a text in one of the other scripts when every known title is taken away: nothing, or its translation. */
function isOtherLabel(f: string): boolean {
  const bare = bareText(f)!;
  const titles = bare.text.length <= 80 ? LABELS.in(bare) : [];
  if (!titles.length) return false;
  let rest = "";
  let from = 0;
  for (const { start, end } of titles) {
    rest += `${bare.text.slice(from, start)} `;
    from = end;
  }
  rest += bare.text.slice(from);
  return !hasOtherLetters(rest) && !/\d/.test(rest) && rest.replace(/[^a-z]+/g, "").length <= 24;
}

/** The words of the other scripts that belong to a pattern, see {@link withWords}. */
const OTHER_WORDS = new WeakMap<RegExp, Words>();

/** A pattern for the ten languages of the app, and the words that say the same in Cyrillic, Greek, Arabic, Devanagari and Thai. */
export function withWords(re: RegExp, other: Words): RegExp {
  const own = new RegExp(re.source, re.flags);
  OTHER_WORDS.set(own, other);
  return own;
}

/** The pattern, or one of the words that belong to it, is in the line. */
export function says(line: DocLine, re: RegExp): boolean {
  re.lastIndex = 0;
  return re.test(line.folded) || (line.other !== undefined && OTHER_WORDS.get(re)?.test(line.other) === true);
}

/** Compile labels into one regex on folded text. Group 1 = Latin label, group 2 = CJK/regex label; `other`: see {@link withWords}. */
export function labelRe(labels: Label[], other?: Words): RegExp {
  for (const l of labels) if (typeof l === "string") KNOWN.add(hanKey(fold1to1(l)).replace(/[^a-z\u3005-\u3007\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/g, ""));
  // Each with its own length: the longest label comes first (「出生年月日」 before 「出生」).
  const latin: { src: string; len: number }[] = [];
  const han: { src: string; len: number }[] = [];
  for (const l of labels) {
    if (l instanceof RegExp) han.push({ src: l.source, len: l.source.length });
    else {
      const f = fold1to1(l);
      const len = [...f].length;
      // Forms set short labels wide apart: 「姓　名」, 「住　　址」, 「金　額」.
      const wide = hasCjk(f) && len <= 3 && !f.includes(" ");
      // The recognizer mixes traditional and simplified characters within a word: 「缴費期限」.
      const each = [...f].map((c) => (hanVariants(c).length > 1 ? `[${hanVariants(c)}]` : c === " " ? "\\s*" : escapeRegExp(c)));
      (hasCjk(f) ? han : latin).push({ src: each.join(wide ? "[ \\t]{0,4}" : ""), len });
    }
  }
  const anyOf = (list: { src: string; len: number }[]) =>
    list
      .sort((a, b) => b.len - a.len)
      .map((x) => x.src)
      .join("|");
  const parts: string[] = [];
  parts.push(latin.length ? `(?:^|[^a-z0-9])(${anyOf(latin)})(?![a-z0-9])` : "(?!)");
  parts.push(han.length ? `(${anyOf(han)})` : "(?!)");
  const re = new RegExp(parts.join("|"), "g");
  if (other) OTHER_WORDS.set(re, other);
  return re;
}

/** The heads of columns are no values either: beside 「扣缴义务人」 stands 「备注」, the payer stands below it. */
labelRe([
  "備註", "备注", "備考", "摘要", "項次", "项次", "項目", "项目", "序號", "序号", "編號", "编号", "品名", "規格", "规格", "型號", "型号", "數量", "数量", "單位", "单位", "單價", "单价", "金額", "金额", "小計", "小计", "合計", "合计", "總計", "总计", "說明", "说明",
  "支出", "收入", "存入", "提出", "餘額", "余额", "結存", "结存", "借方", "貸方", "贷方", "借方發生額", "借方发生额", "贷方发生额", "對方戶名", "对方户名", "交易金額", "交易金额", "稅率", "税率", "稅額", "税额", "結果", "结果", "參考範圍", "参考范围", "參考值", "参考值",
  "数量", "単価", "内訳", "適用", "区分", "품목", "수량", "단가", "금액", "비고",
  "description", "item", "qty", "quantity", "unit price", "price", "rate", "amount", "balance", "debit", "credit", "withdrawals", "deposits", "remarks", "notes", "reference", "ref", "hours", "result", "units", "reference range", "flag",
]);
/** Boxes and columns of Korean, Spanish, Portuguese and Italian papers that no reader asks for: what stands beside or under another title is no value either. */
labelRe([
  "등록번호", "사업자등록번호", "사업자번호", "종사업장번호", "법인번호", "법인등록번호", "법인명", "사업장", "사업장주소", "업태", "종목", "대표자", "대표자명", "대표이사", "이메일", "품명", "상품명", "메뉴", "규격", "공급가액", "공급가", "비고", "현금", "수표", "어음", "외상미수금", "적요", "내용", "출금액", "입금액", "거래일시", "거래점", "취급점", "거래유형",
  "주소", "전화", "전화번호", "팩스", "팩스번호", "연락처", "휴대폰", "담당자", "담당부서", "소속", "부서", "직위", "직급", "직책", "사번", "용도", "면적", "소재지", "구조", "건물", "토지", "잔금", "중도금", "계약금", "면허종류", "면허번호", "교부번호", "연번호", "병명", "질병분류번호", "질병분류기호", "발병 연월일", "진단 연월일", "차량번호", "위반일시", "위반장소", "수신", "제목", "참조",
  "지급항목", "공제항목", "국민연금", "건강보험", "고용보험", "장기요양보험", "소득세", "지방소득세", "주민세", "식대", "담보종목", "보상한도", "재직기간", "근무처", "담당업무", "입사일", "퇴사일",
  "concepto", "cantidad", "precio", "precio unitario", "unidad", "valor unitario", "descripcion", "p. unit", "p. unitario", "fecha valor", "fecha operacion", "cargos", "abonos", "debe", "haber", "trabajador", "trabajadora", "trabajador/a", "empleado", "empleada", "puesto", "categoria", "antiguedad", "receptor", "uso cfdi", "domicilio fiscal", "regimen fiscal", "lugar de expedicion", "unidad de medida", "clave", "cups", "nif", "cif", "dni", "nie", "rfc", "curp", "sexo", "nacionalidad", "emision", "validez", "seccion", "vigencia", "clave de elector", "tratamiento", "nhc",
  "artigo", "descricao", "quantidade", "qtd", "preco", "preco unit", "preco unitario", "valor", "referencia", "vencimentos", "descontos", "abonos", "totais", "historico", "documento", "debito", "credito", "data valor", "data mov", "categoria", "codigo", "cnpj", "cpf", "nipc", "uf", "municipio", "ncm", "carteira", "especie", "nosso numero", "aceite", "moeda", "condicoes de pagamento", "morada", "atividade", "leitura anterior", "leitura atual", "sexo sex", "altura", "filiacao", "local", "doc. identidade", "orgao emissor", "cat. hab.",
  "pessoa juridica", "pessoa fisica", "fonte pagadora pessoa juridica", "agencia", "agencia / codigo do beneficiario", "no do documento", "data do documento", "data do processamento", "especie doc", "local de pagamento", "beneficiario", "pagador", "instrucoes", "nome completo", "nome empresarial", "base de calculo do icms", "natureza da operacao", "inscricao estadual", "endereco",
  "descrizione", "quantita", "prezzo", "prezzo unitario", "prezzo totale", "aliquota", "importo", "valuta", "dare", "avere", "causale", "voce", "competenze", "trattenute", "qualifica", "livello", "sesso", "statura", "cittadinanza", "emissione", "comune", "comune di", "provincia", "luogo di nascita", "codice fiscale", "partita iva", "codice destinatario", "tipologia documento", "regime fiscale", "massimale", "garanzie", "veicolo", "targa",
]);
/** What Hong Kong and others print in Chinese behind an English label. Nobody looks for these words, but none of them is a value. */
labelRe([
  "牌子", "產品", "产品", "客戶", "客户", "顧客", "顾客", "經銷商", "经销商", "受保人", "受保居所", "受保地點", "業主", "业主", "租客", "物業", "物业", "租期", "租金", "按金", "保養期", "保养期", "保費", "保费", "保單", "保单", "病人", "醫生", "医生", "僱主", "雇主", "僱員", "雇员", "會員", "会员", "計劃", "计划",
  "dealer", "customer", "tenant", "landlord", "premises", "deposit", "rent", "insured", "premium", "patient", "doctor", "employer", "employee", "member", "plan", "brand", "product", "model",
]);

/** The titles of the boxes on a card are broken: "Member" over "ID", "Effective" over "Date". What is a label only together is put together. */
function joinWrappedLabels(lines: DocLine[]): DocLine[] {
  const word = (l: DocLine): boolean => l.box !== undefined && /^[a-z][a-z.' ]{1,18}$/.test(l.folded.trim());
  const gone = new Set<DocLine>();
  const out = lines.map((line) => {
    if (gone.has(line) || !word(line)) return line;
    const h = line.box![3] - line.box![1];
    const next = lines.find((l) => l !== line && l.page === line.page && word(l) && Math.abs(l.box![0] - line.box![0]) < 0.5 * h && l.box![1] - line.box![3] > -0.3 * h && l.box![1] - line.box![3] < 0.7 * h);
    if (!next) return line;
    const text = `${line.text.trim()} ${next.text.trim()}`;
    const folded = fold1to1(text);
    if (!KNOWN.has(folded.replace(/[^a-z]+/g, ""))) return line;
    // "Name" over "Address" are two boxes when something stands beside the lower one.
    if (rightNeighbors(lines, next).some((r) => r.box![0] - next.box![2] < 0.3 && !word(r))) return line;
    gone.add(next);
    const { words: _w, wordOffsets: _o, ...rest } = line;
    return { ...rest, text, folded, box: unionBoxes([line.box, next.box])! };
  });
  return gone.size ? out.filter((l) => !gone.has(l)) : lines;
}

/** "Серийный" over "номер:", "تاريخ انتهاء" over "الضمان": the same for the other scripts, when one title runs across both lines. "ΣΤΟΙΧΕΙΑ" and "ΠΕΛΑΤΗ", a blank apart in one row, are one as well. */
function joinWrappedTitles(lines: DocLine[]): DocLine[] {
  const short = (l: DocLine): boolean => l.box !== undefined && l.other !== undefined && l.text.length <= 28 && !/\d/.test(l.text);
  const gone = new Set<DocLine>();
  const out = lines.map((line) => {
    if (!short(line) || gone.has(line) || /[:：]\s*$/.test(line.text)) return line;
    const [box, edge] = [line.box!, line.other!.script === "arab" ? 2 : 0];
    const h = box[3] - box[1];
    const near = lines.filter((l) => l !== line && !gone.has(l) && l.page === line.page && short(l));
    const blank = (l: DocLine): number => (edge ? box[0] - l.box![2] : l.box![0] - box[2]);
    const beside = near.find((l) => Math.abs(l.box![1] - box[1]) < 0.4 * h && blank(l) > -0.2 * h && blank(l) < 1.2 * h);
    const next = beside ?? near.find((l) => Math.abs(l.box![edge] - box[edge]) < 0.5 * h && l.box![1] - box[3] > -0.3 * h && l.box![1] - box[3] < 0.7 * h);
    if (!next) return line;
    const upper = line.text.trim();
    const text = `${upper} ${next.text.trim()}`;
    const folded = fold1to1(text);
    const other = bareText(ownLetters(folded, line.other!.script));
    const runs = other && LABELS.in(other).map((t) => placeIn(other, t.start, t.end)).some((t) => t.start <= 2 && t.end > upper.length + 1 && /^[^\p{L}]*$/u.test(folded.slice(t.end)));
    if (!runs) return line;
    // Two boxes, each with a value of its own, are no title in two lines. A colon behind the lower one alone says it is.
    const has = (l: DocLine): boolean => (edge ? leftNeighbors(lines, l) : rightNeighbors(lines, l)).length > 0;
    if (!beside && has(line) && has(next) && !/[:：]\s*$/.test(next.text)) return line;
    gone.add(next);
    const { words: _w, wordOffsets: _o, ...rest } = line;
    return { ...rest, text, folded, other, box: unionBoxes([box, next.box])! };
  });
  return gone.size ? out.filter((l) => !gone.has(l)) : lines;
}

export interface LabelHit {
  start: number;
  end: number;
}

/**
 * Where the value may begin when the label is given once more in another language: 「姓名Name 李小雨」,
 * "Name 姓名 王小明", 「准驾车型Class C1」.
 */
function pastTranslation(line: DocLine, from: number): number {
  const { folded } = line;
  const rest = folded.slice(from);
  const before = folded.slice(Math.max(0, from - 1), from);
  const latin = hasCjk(before) || hasOtherLetters(before);
  const m = latin ? /^\s*[/·|(（]?\s*([a-z][a-z.'’ ]{1,40})/.exec(rest) : /^\s*[/·|(（]?\s*([\u3005-\u3007\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]{2,12})/.exec(rest);
  if (!m) return line.other ? pastOtherTranslation(line, from) : from;
  const at = m[0].length - m[1]!.length;
  if (!latin) {
    for (let n = m[1]!.length; n > 1; n--) if (KNOWN.has(hanKey(m[1]!.slice(0, n)))) return from + at + n;
    return from;
  }
  let end = from;
  for (const w of m[1]!.matchAll(/[a-z.'’]+/g)) {
    const n = w.index + w[0].length;
    // "เลขที่ INV6911-0417": the letters belong to the number.
    if (KNOWN.has(m[1]!.slice(0, n).replace(/[^a-z]+/g, "")) && !/^\d/.test(rest.slice(at + n))) end = from + at + n;
  }
  return end;
}

/** "Name الاسم: خالد", "Date of birth วันเกิด 14 ก.พ. 2533", "Дата / Date": the same for the other scripts. */
function pastOtherTranslation(line: DocLine, from: number): number {
  for (const title of LABELS.in(line.other!)) {
    const { start, end } = placeIn(line.other!, title.start, title.end);
    if (start < from) continue;
    // Only right behind the first title, and written in the other script than that one.
    return /^\s*[/·|(（]?\s*$/.test(line.folded.slice(from, start)) && /[a-z)）.]\s*$/.test(line.folded.slice(0, from)) ? end : from;
  }
  return from;
}

/** All label occurrences in a line (offsets in line text). */
export function labelHits(line: DocLine, re: RegExp): LabelHit[] {
  const out: LabelHit[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line.folded))) {
    const g = m[1] ?? m[2] ?? m[0];
    const end = m.index + m[0].length;
    out.push({ start: end - g.length, end });
    if (m[0].length === 0) re.lastIndex++;
  }
  const { other } = line;
  const own = other && OTHER_WORDS.get(re)?.in(other);
  if (!own?.length) return out;
  for (const { start, end } of own) {
    // "ชื่อ" in "ชื่อบัญชี", "дата" in "дата рождения": the longer title says something else.
    if (LABELS.in(other!).some((t) => t.start <= start && t.end >= end && t.end - t.start > end - start)) continue;
    const at = placeIn(other!, start, end);
    // "الاسم" is a name, "اسم اللقاح" that of something.
    if (other!.script === "arab" && /^\s*اسم$/.test(line.text.slice(at.start, at.end)) && /^\s+\p{L}/u.test(line.text.slice(at.end))) continue;
    out.push(at);
  }
  return out.sort((a, b) => a.start - b.start);
}

export const hasLabel = says;

// ---------------------------------------------------------------------------
// Results → Field
// ---------------------------------------------------------------------------

export interface Span {
  line: DocLine;
  start: number;
  end: number;
}

export interface Found<T extends FieldValue = FieldValue> {
  value: T;
  conf: number;
  spans: Span[];
  currency?: string;
}

export function spanBox(spans: Span[]): Box | undefined {
  return unionBoxes(spans.map((s) => boxForRange(s.line, s.start, s.end)));
}

/** A character with a score below this is a guess of the reader: a letter, or a digit, which nothing around it can put right … */
const GUESSED = { letter: 0.6, digit: 0.7 };
/** … and a value with one in it is shown for the user to confirm, however clear its label is. */
const TO_CONFIRM = 0.8;

export function makeField(key: string, found: Found, extra: Partial<Field> = {}): Field {
  let conf = found.conf;
  const wcs = found.spans.map((s) => wordConfidence(s.line, s.start, s.end)).filter((n): n is number => n !== undefined);
  if (wcs.length) conf *= 0.7 + 0.3 * (wcs.reduce((a, b) => a + b, 0) / wcs.length);
  const guessed = /\d/.test(String(found.value)) ? GUESSED.digit : GUESSED.letter;
  if (found.spans.some((s) => (worstCharacter(s.line, s.start, s.end) ?? 1) < guessed)) conf = Math.min(conf, TO_CONFIRM);
  conf = Math.round(Math.max(0, Math.min(0.99, conf)) * 100) / 100;
  const field: Field = { key, value: found.value, confidence: conf };
  if (found.currency) field.currency = found.currency;
  const first = found.spans[0];
  if (first) {
    field.page = first.line.page;
    const box = spanBox(found.spans.filter((s) => s.line.page === first.line.page));
    if (box) field.box = box;
  }
  return { ...field, ...extra };
}

// ---------------------------------------------------------------------------
// Labeled value search
// ---------------------------------------------------------------------------

export interface Parsed<T extends FieldValue> {
  value: T;
  start: number;
  end: number;
  currency?: string;
  /** Below 1 when the text can be read in more than one way; the confidence is multiplied by it. */
  trust?: number;
}
export type Parser<T extends FieldValue> = (text: string, line: DocLine, from: number) => Parsed<T> | null;

export interface LabeledOptions {
  /** Skip lines whose folded text matches. */
  exclude?: RegExp;
  /** Search the same row to the right (default true). */
  right?: boolean;
  /** How many lines below to search (default 1; 0 = none). */
  below?: number;
  /** Confidence for a same-line hit (default 0.92). */
  conf?: number;
  /** The label is an everyday word ("warrants this product to be free from"): it counts at the beginning of a line or of a column, and before a colon. */
  lead?: boolean;
}

const isLead = (line: DocLine, h: LabelHit): boolean => /^[^\p{L}]*$/u.test(line.folded.slice(0, h.start)) || /[\t|]\s*$|\s{2}$/.test(line.folded.slice(0, h.start)) || /^\s*[:：]/.test(line.folded.slice(h.end));

/** Where the value of a title stands in the same row: to the right of it, to the left where Arabic letters run. */
export function beside(ctx: Ctx, line: DocLine): DocLine[] {
  const right = rightNeighbors(ctx.body, line);
  if (line.other?.script !== "arab") return right;
  const left = leftNeighbors(ctx.body, line);
  return left.length ? left : right;
}

/** "اسم المؤجر ord's NameاLand": what a camera made of the English title behind the other one, with the value in the box beside it. */
function isHalfTranslated(ctx: Ctx, line: DocLine, from: number): boolean {
  const rest = line.text.slice(from);
  if (!ctx.script || !line.other || rest.length > 32 || /[\d:]/.test(rest)) return false;
  const [latin, all] = [rest.match(/[A-Za-z]/g)?.length ?? 0, rest.match(/\p{L}/gu)?.length ?? 0];
  return latin >= 4 && latin > 0.75 * all && beside(ctx, line).some((r) => !isLabelText(r.text));
}

/**
 * Every place where one of `labels` is followed by a value: same line after the label, then the same
 * row to the right, then the line(s) below — choosing the value horizontally aligned with the label.
 */
export function labeled<T extends FieldValue>(ctx: Ctx, re: RegExp, parse: Parser<T>, opts: LabeledOptions = {}): Found<T>[] {
  const out: Found<T>[] = [];
  const base = opts.conf ?? 0.92;
  for (const line of ctx.body) {
    if (opts.exclude && says(line, opts.exclude)) continue;
    const hits = opts.lead ? labelHits(line, re).filter((h) => isLead(line, h)) : labelHits(line, re);
    if (!hits.length) continue;
    const hit = hits[0]!;
    // Value after a label, up to the next label on the same line: 「服務報酬：總價新臺幣…」 has it behind the second.
    let same: Found<T> | undefined;
    for (const h of isHalfTranslated(ctx, line, hits.at(-1)!.end) ? [] : hits) {
      if (same || h.start < hit.start) break;
      const segEnd = hits.find((n) => n.start >= h.end)?.start ?? line.text.length;
      const v = parse(line.text.slice(0, segEnd), line, Math.min(segEnd, pastTranslation(line, h.end)));
      if (v) same = { value: v.value, conf: base * (v.trust ?? 1), spans: [{ line, start: h.start, end: h.end }, { line, start: v.start, end: v.end }], currency: v.currency };
    }
    if (same) {
      out.push(same);
      continue;
    }
    if (opts.right !== false) {
      let got = false;
      // The amount next to the label cannot be read ("82.199.50"): the one behind it may be of another column.
      let passed = 1;
      for (const r of beside(ctx, line)) {
        const v = parse(r.text, r, 0);
        if (!v && /^\W{0,2}\d[\d.,\s]*[.,]\s?\d{2}\W{0,2}$/.test(r.folded)) passed = 0.85;
        // An empty box: what stands behind the next title belongs to that one. (The same title in another language goes on.)
        if (!v && isLabelText(r.text) && !hasLabel(r, re)) break;
        if (v) {
          out.push({ value: v.value, conf: (base - 0.04) * (v.trust ?? 1) * passed, spans: [{ line, start: hit.start, end: hit.end }, { line: r, start: v.start, end: v.end }], currency: v.currency });
          got = true;
          break;
        }
      }
      if (got) continue;
    }
    const below = opts.below ?? 1;
    if (below > 0) {
      const labelBox = boxForRange(line, hit.start, hit.end);
      for (const b of linesBelow(ctx.body, line, below)) {
        const cands: (Parsed<T> & { dist: number })[] = [];
        let from = 0;
        for (let guard = 0; guard < 8; guard++) {
          const v = parse(b.text, b, from);
          if (!v) break;
          // 「出生日期 70/03/12」 over 「就診日期 115/12/08」: the lower date has a title of its own.
          const own = /^(\S.*?)\s*[:：]?\s*$/.exec(b.text.slice(0, v.start))?.[1];
          if (own && isLabelText(own) && !hasLabel(b, re)) break;
          const vb = boxForRange(b, v.start, v.end);
          const dist = labelBox && vb && b.words ? centerDistanceX(labelBox, vb) : Math.abs(v.start - hit.start) / 100;
          cands.push({ ...v, dist });
          if (v.end <= from) break;
          from = v.end;
        }
        if (cands.length) {
          cands.sort((p, q) => p.dist - q.dist);
          const v = cands[0]!;
          out.push({ value: v.value, conf: (base - 0.1) * (v.trust ?? 1), spans: [{ line, start: hit.start, end: hit.end }, { line: b, start: v.start, end: v.end }], currency: v.currency });
          break;
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

export function moneyParser(ctx: Ctx, opts: { allowNegative?: boolean; whole?: boolean } = {}): Parser<number> {
  return (text, line, from) => {
    for (const m of moneyIn(ctx, line)) {
      if (m.start < from || m.end > text.length) continue;
      // "К оплате: | 1044": a café writes its sums without kopecks. Only a number that has the place to itself, and it is asked about.
      const whole = opts.whole && ctx.script && m.decimals === 0 && m.amount >= 1 && m.amount < 1e7 && !/[^\s:=]/.test(text.slice(from, m.start) + text.slice(m.end));
      if (!isPlausibleAmount(ctx, line, m) && !whole) continue;
      if (m.amount < 0 && !opts.allowNegative) continue;
      if (whole && !m.explicit) return { value: m.amount, start: m.start, end: m.end, currency: m.currency ?? ctx.currency, trust: 0.86 };
      const print = printOf(ctx, line, m);
      return { value: print.amount, start: m.start, end: m.end, currency: m.currency ?? ctx.currency, trust: (ctx.currencyAsked ? 0.86 : ctx.currencyGuessed ? 0.92 : 1) * print.trust };
    }
    return null;
  };
}

/** What the amounts of a paper look like: those with a sign in front as printed ("96.31"), and how many show cents. */
interface AmountStyle {
  signed: Set<string>;
  bare: number;
  cents: number;
  round: number;
}
const STYLES = new WeakMap<Ctx, AmountStyle>();
const digitsOf = (m: MoneyMatch): string => /\d[\d.,]*/.exec(m.raw)?.[0] ?? "";

function amountStyle(ctx: Ctx): AmountStyle {
  let style = STYLES.get(ctx);
  if (!style) {
    style = { signed: new Set(), bare: 0, cents: 0, round: 0 };
    for (const line of ctx.body) {
      for (const m of moneyIn(ctx, line)) {
        if (/^[^\d\s]*[$€£¥￥]/.test(m.raw)) style.signed.add(digitsOf(m));
        else if (m.decimals === 2) style.bare++;
        if (m.decimals === 2) style.cents++;
        else if (m.explicit) style.round++;
      }
    }
    STYLES.set(ctx, style);
  }
  return style;
}

/**
 * An amount against the others of the paper: a "$" read as a digit ("$96.31" → "596.31"), a digit or the
 * cents lost on the way. What the label says is as clear as ever, so nothing else would make the user look.
 */
function printOf(ctx: Ctx, line: DocLine, m: MoneyMatch): { amount: number; trust: number } {
  const style = amountStyle(ctx);
  const digits = digitsOf(m);
  const signLike = !m.explicit && m.decimals === 2 && /^[3589]\d/.test(digits);
  const rest = digits.slice(1).replace(/^[.,]/, "");
  if (signLike && style.signed.has(rest)) return { amount: findMoney(rest)[0]?.amount ?? m.amount, trust: 0.85 };
  const lost =
    m.gap || // "$74 99"
    (signLike && style.signed.size > style.bare) || // the others have their sign
    /^0\d/.test(digits) || // "065.00"
    m.decimals === 1 ||
    (m.decimals === 0 && !isZeroDecimalCurrency(m.currency ?? ctx.currency) && style.cents >= 3 && style.cents > 3 * style.round) || // "$74" among "$89.99"
    (m.decimals === 2 && /(?:^|[^\d.,])\d{1,3} $/.test(line.text.slice(0, m.start)) && /^\d{3}[.,]/.test(digits)) || // "1 912.40"
    (ctx.script === "arab" && /(?:^|\s)[\d.,،•…]+\s*$/.test(line.text.slice(0, m.start))); // ". 0، 344": some of the digits were not read
  return { amount: m.amount, trust: lost ? 0.88 : 1 };
}

/** A day and month nobody can tell apart: the user is asked. */
const UNSETTLED = 0.8;

/**
 * Which of the two readings of 05/12/2026 to show. Something that has happened (`past`: a purchase, a
 * visit) did not happen in the future, and papers are scanned soon after they are printed.
 */
export function settleDate(ctx: Ctx, d: DateMatch, past = false): { iso: string; trust: number } {
  if (!d.other) return { iso: d.iso, trust: 1 };
  if (!past) return { iso: d.iso, trust: UNSETTLED };
  const latest = addDaysIso(ctx.now.toISOString().slice(0, 10), 2);
  const [a, b] = [d.iso <= latest, d.other <= latest];
  if (a !== b) return { iso: a ? d.iso : d.other, trust: 1 };
  return { iso: a && d.other > d.iso ? d.other : d.iso, trust: UNSETTLED };
}

export function dateParser(ctx: Ctx, opts: { past?: boolean } = {}): Parser<string> {
  return (text, _line, from) => {
    for (const d of datesIn(ctx, text)) {
      if (d.start < from || d.precision !== "day") continue;
      const { iso, trust } = settleDate(ctx, d, opts.past);
      return { value: iso, start: d.start, end: d.end, trust };
    }
    return null;
  };
}

/** What may stand between a label and its colon without making it the label of something else: 「醫師姓名：」 but not 「醫師囑言：」. */
const SAME_LABEL = /^\s*(?:(?:公司|單位|单位|機構|机构)?名[稱称]|姓名|全名|氏名|名|성\s?명|이\s?름|명칭|상호|중문|中文|英文|[簽签][名字章]|[蓋盖]章|name|full name|names|signature|no|nr|number)?\s*(?:\([^()]*\)|（[^（）]*）)?\s*[:：]/;
const LONGER_LABEL = /^(?:\s?[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]{1,8}|\s+[a-z][a-z' ]{1,24})\s*[:：]/;
/** The same in the other scripts: "Дата | рождения ребенка:", "วันที่ | ออกบัตร :". */
const LONGER_OTHER = new RegExp(`^\\s?[${OTHER_LETTERS}]{1,16}(?: [${OTHER_LETTERS}]{1,16}){0,3}\\s*:`);
const SAME_OTHER = words("номер | № | название | наименование | назва | ф.и.о. | фио | піб | полностью | подпись | печать | επωνυμία | ονοματεπώνυμο | στοιχεία | الاسم | الكامل | نام | کامل | नाम | का नाम | ชื่อ");

const NUMBER_LABEL = /^\s*(?:(?:no|nr|num|number|id|#)\b\.?|[編编][號号]|[號号][碼码]|代[號号]|番号)(?!\s*[:：]?\s*[a-z]{3})/;

/** Where the next label begins in "王小明　電話：0912…", "Acme Inc. Invoice No: 17"; −1 when there is none. */
export function nextLabelAt(text: string): number {
  for (const m of text.matchAll(/[^\s\d][)）]?\s*[:：](?!\/\/)/g)) {
    const before = text.slice(0, m.index + 1);
    // Known titles first, the longest; else the last word is one that nobody has thought of.
    for (let i = Math.max(0, before.length - 28); i < before.length - 1; i++) {
      const joint = i === 0 || /\s/.test(before[i - 1]!) || (hasCjk(before[i]!) && !/[A-Za-z]/.test(before[i]!));
      if (joint && !/\s/.test(before[i]!) && isLabelText(before.slice(i))) return i;
    }
    const word = /\s(\S+)$/.exec(before);
    if (word) return word.index + 1;
  }
  return -1;
}

/**
 * Rest of the segment after the label as text (separators trimmed); `null` when empty, numeric only or the title of another box.
 * `parted`: something has to stand between label and value, because the label is an everyday word (「產品」 in 「產品保固卡」).
 */
export function textParser(opts: { max?: number; allowDigitsOnly?: boolean; parted?: boolean } = {}): Parser<string> {
  return (text, line, from) => {
    const behind = line.folded.slice(from, text.length);
    if (opts.parted && from > 0 && /^[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(behind) && hasCjk(line.folded[from - 1]!)) return null;
    if (from > 0 && LONGER_LABEL.test(behind) && !SAME_LABEL.test(behind)) return null;
    // "Прізвище/Surname", whatever the reader made of the English word: the value stands beside it or below.
    if (from > 0 && line.other && /^\s*\/\s*[^\s\d]+\s*$/.test(behind)) return null;
    if (from > 0 && line.other && LONGER_OTHER.test(behind)) {
      const more = bareText(behind.slice(0, behind.indexOf(":")));
      if (more && !SAME_OTHER.test(more)) return null;
      from += behind.indexOf(":");
    }
    // "Member No. 88120" is the label of a number, not a member called "No".
    if (from > 0 && !opts.allowDigitsOnly && NUMBER_LABEL.test(behind)) return null;
    let s = from;
    if (from > 0 && SAME_LABEL.test(behind)) s += SAME_LABEL.exec(behind)![0].length;
    while (s < text.length && /[\s:：#.\-–—=|]/.test(text[s]!)) s++;
    let e = text.length;
    const cut = nextLabelAt(text.slice(s));
    if (cut >= 0) e = s + cut;
    while (e > s && /[\s:：.,;|]/.test(text[e - 1]!)) e--;
    if (e <= s) return null;
    const value = squash(text.slice(s, e));
    // "Class: ____  Date: ____": an empty blank, and then the next label.
    if (/^[\s.,;|]*[:：]/.test(text.slice(e)) && value.length <= 16 && !/\d/.test(value)) return null;
    if (!value || (!opts.allowDigitsOnly && !/[A-Za-z\u00c0-\u024f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(value) && !hasOtherLetters(value))) return null;
    if (value.length > (opts.max ?? 120) || isLabelText(value) || /^[\[(][a-z][\])]$/i.test(value)) return null;
    return { value, start: s, end: e };
  };
}

/** Which of these headings is the next one above a line: "ΣΤΟΙΧΕΙΑ ΠΕΛΑΤΗ", "مشخصات فروشنده", "Покупатель". `wide`: a table as wide as the page stands below each of them. */
export function headingOver(ctx: Ctx, line: DocLine, headings: Words[], wide = false): number | undefined {
  const at = ctx.body.indexOf(line);
  let owner: number | undefined;
  let nearest = 0.14;
  ctx.body.forEach((l, i) => {
    if (l === line || l.page !== line.page || !l.other) return;
    const far = l.box && line.box ? (l.box[3] > line.box[1] + 0.005 || (!wide && Math.min(l.box[2], line.box[2]) < Math.max(l.box[0], line.box[0])) ? 1 : line.box[1] - l.box[3]) : i < at ? (at - i) * 0.03 : 1;
    if (far >= nearest) return;
    const own = headings.flatMap((h, k) => (beginsWith(l, h) ? [k] : []));
    if (own.length !== 1) return;
    nearest = far;
    owner = own[0];
  });
  return owner;
}
/** Whose box a line stands in. */
export const boxOwner = (ctx: Ctx, line: DocLine): "issuer" | "recipient" | undefined => (["issuer", "recipient"] as const)[headingOver(ctx, line, [ISSUER, RECIPIENT]) ?? 2];

const BIRTH_LABELS = labelRe([
  "date of birth", "birth date", "birthdate", "birthday", "dob", "born", "出生日期", "出生年月日", "出生", "生日", "生年月日", "생년월일", "fecha de nacimiento", "nacimiento",
  "date de naissance", "ne le", "nee le", "geburtsdatum", "geboren am", "geb", "data di nascita", "nato il", "nata il", "data de nascimento", "data nascimento", "f. nacimiento", "f. nac", "luogo e data di nascita", "nato/a il",
], BIRTH);
const BIRTHS = new WeakMap<Ctx, Set<string>>();

/** Birth dates on the paper: 「出生日期 70/03/12」, 「民國90年5月6日生」. No paper is dated by them. */
export function birthDates(ctx: Ctx): Set<string> {
  let births = BIRTHS.get(ctx);
  if (!births) {
    births = new Set(labeled(ctx, BIRTH_LABELS, dateParser(ctx, { past: true })).map((f) => f.value));
    for (const line of ctx.body) {
      for (const d of datesIn(ctx, line.text)) if (/^\s*(?:出?生(?![活產产效])|born\b)/i.test(line.text.slice(d.end)) || /(?:\bborn(?: on)?|\bgeb\.|\bne[e(]*e?\)? le|\bnat[oa] (?:a|ad|in) [^\d]{2,40}? il|\bnacid[oa] (?:en [^\d]{2,40}? )?el(?: dia)?|\bnascid[oa] (?:em [^\d]{2,40}? )?(?:a|em))\s*$/i.test(line.folded.slice(0, d.start))) births.add(d.iso);
      if (line.other) for (const d of datesIn(ctx, line.text)) if (/^\s*(?:г(?:ода|\.)?\s?р(?:ождения|\.)|року народження|р\.\s?н\.)/i.test(line.text.slice(d.end))) births.add(d.iso);
    }
    BIRTHS.set(ctx, births);
  }
  return births;
}

/** First match of `re` (on the raw text) after the label. */
export function idParser(re: RegExp, opts: { group?: number; normalize?: (s: string) => string } = {}): Parser<string> {
  return (text, _line, from) => {
    const g = new RegExp(re.source, re.flags.replace("g", "") + "g");
    g.lastIndex = from;
    const m = g.exec(text);
    if (!m) return null;
    const raw = m[opts.group ?? 0] ?? m[0];
    const start = m.index + m[0].indexOf(raw);
    return { value: opts.normalize ? opts.normalize(raw) : raw, start, end: start + raw.length };
  };
}

// ---------------------------------------------------------------------------
// Picking & helpers
// ---------------------------------------------------------------------------

export function best<T extends FieldValue>(list: Found<T>[]): Found<T> | undefined {
  let b: Found<T> | undefined;
  for (const f of list) if (!b || f.conf > b.conf) b = f;
  return b;
}

export function firstFound<T extends FieldValue>(list: Found<T>[]): Found<T> | undefined {
  return list[0];
}

export function spanOfLine(line: DocLine): Span {
  return { line, start: 0, end: line.text.length };
}

/** The day a paper is from, as far as its dates tell: the latest that is over, else today. */
export function paperDay(ctx: Ctx): string {
  const today = ctx.now.toISOString().slice(0, 10);
  const births = birthDates(ctx);
  let day = "";
  for (const line of ctx.body) for (const d of datesIn(ctx, line.text)) if (d.precision === "day" && !births.has(d.iso) && d.iso <= today && d.iso > day) day = d.iso;
  return day || today;
}

/** "Villaejemplo, a 9 de diciembre de 2026", "São Paulo, 10 de dezembro de 2026", "Torino, lì 9 dicembre 2026": where and when somebody signed. */
export function signedOn(ctx: Ctx): Found<string> | undefined {
  const last = addDaysIso(ctx.now.toISOString().slice(0, 10), 2);
  const births = birthDates(ctx);
  const all = ctx.body.flatMap((line) => {
    const m = /^\s*(?:(?:en|em|in|dado en|dado em|fatto a)\s+)?\p{Lu}[\p{L}.'’ -]{2,40}(?:\s?\([A-Z]{2}\))?,\s*(?:(?:a|en|em|li|l[iì]|il|al?i)\s+)?/iu.exec(line.text);
    const [d] = m ? datesIn(ctx, line.text) : [];
    return m && d && d.precision === "day" && d.start - m[0].length <= 1 && line.text.length - d.end <= 3 && d.iso <= last && !births.has(d.iso) ? [{ value: d.iso, conf: 0.9, spans: [{ line, start: d.start, end: d.end }] }] : [];
  });
  return all.at(-1) ?? issuedIn(ctx, last, births);
}
/** "… expido el presente certificado en Valencia, a 9 de | diciembre de 2026.": the end of a sentence, and often of a line in the middle of the date. */
function issuedIn(ctx: Ctx, last: string, births: ReadonlySet<string>): Found<string> | undefined {
  const j = joinLines(ctx.body);
  const d = datesIn(ctx, j.text).filter((m) => m.precision === "day" && m.iso <= last && !births.has(m.iso) && /\b(?:expid|firm|certific|emit|emess|lavr|rilasci|present|declara|dado|dada|fatto)\w*\b[^.;]{0,90}\b(?:en|em|in|a)\s+[\p{L}][^,;:.]{2,40},?\s*(?:(?:a|en|em|li|il|al?|dia|el|los)\s+)*(?:dia\s+)?$/u.test(j.folded.slice(Math.max(0, m.start - 170), m.start))).at(-1);
  return d && { value: d.iso, conf: 0.86, spans: joinedSpans(j, d.start, d.end) };
}

/** First date anywhere in the document within a plausible window around `now`. */
export function firstDate(ctx: Ctx, opts: { notFuture?: boolean; minYear?: number; skip?: RegExp } = {}): Found<string> | undefined {
  const all: { iso: string; trust: number; d: DateMatch; line: DocLine }[] = [];
  const births = birthDates(ctx);
  for (const line of ctx.body) {
    if (opts.skip && says(line, opts.skip)) continue;
    for (const d of datesIn(ctx, line.text)) if (d.precision === "day" && !births.has(d.iso)) all.push({ ...settleDate(ctx, d, opts.notFuture), d, line });
  }
  const nowIso = ctx.now.toISOString().slice(0, 10);
  const plausible = all.filter(({ iso }) => {
    if (opts.notFuture && iso > addDaysIso(nowIso, 2)) return false;
    if (opts.minYear && +iso.slice(0, 4) < opts.minYear) return false;
    return true;
  });
  const first = plausible[0];
  if (!first) return undefined;
  const distinct = new Set(plausible.map((p) => p.iso)).size;
  const conf = (distinct === 1 ? 0.88 : 0.76) * first.trust;
  return { value: first.iso, conf, spans: [{ line: first.line, start: first.d.start, end: first.d.end }] };
}

function addDaysIso(iso: string, n: number): string {
  const t = Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

const LETTER = new RegExp(`[A-Za-z\\u00c0-\\u024f\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af${OTHER_LETTERS}]`, "g");
/** Lines that look like a heading/title (not dates, not amounts, not mostly digits). */
export function isTextual(s: string): boolean {
  const t = s.trim();
  if (t.length < 2) return false;
  const letters = (t.match(LETTER) ?? []).length;
  const digits = (t.match(/\d/g) ?? []).length;
  return letters >= 2 && letters >= digits;
}

/** "नमूना मोबाइल": with no number behind it the word for a telephone is what the firm is called. */
const CALLS = /^(?:मोबाइल|फोन|телефон|هاتف|موبایل|تلفن)\s*$/i;
/** "ООО «Образец», ИНН 0000000417, г. Примерск" → "ООО «Образец»", "السيد محمود إبراهيم بطاقة رقم 0417" → "السيد محمود إبراهيم". */
export function withoutDetails(name: string): string {
  if (!hasOtherLetters(name)) return name;
  let end = name.length;
  for (const m of name.matchAll(/[,،;(]\s*|\s+(?=\S)/g)) {
    const at = m.index + m[0].length;
    if (at < 3) continue;
    const comma = /^[,،;]/.test(m[0]);
    const rest = bareText(fold1to1(name.slice(at)));
    // Behind a comma stand the numbers and the address, never more of the name.
    const detail = AFTER_NAME.at(rest);
    // "आदर्श अपार्टमेंट निवासी समिति" is a club of residents, not somebody resident in a place called "समिति".
    const goesOn = !!detail && (ORG.at(bareText(fold1to1(name.slice(at + detail.end).trimStart())))?.start === 0 || CALLS.test(name.slice(at)));
    if (rest ? (detail?.start === 0 && !goesOn) || (comma && STREET.at(rest)?.start === 0) : comma && /^\W*\d/.test(name.slice(at))) {
      end = m.index;
      break;
    }
  }
  return name.slice(0, end).replace(/[\s,،;:(–—-]+$/, "");
}

/** The same for names in the other scripts: "ООО «Ромашка»" keeps its quotes and "Δείγμα Α.Ε." its last point. */
/** "Исполнитель ООО «Пример»": the colon between the part and the firm was not read. */
const PART_OF_FIRM = words("исполнитель | поставщик | продавец | получатель | получатель платежа | организация | работодатель | страховщик | арендодатель | заказчик | покупатель | постачальник | продавець | виконавець | отримувач | організація | роботодавець | страховик | орендодавець | доставчик | продавач | изпълнител | получател | работодател | застраховател | наемодател | добављач | пружалац услуге | послодавац | осигуравач | закуподавац | πωλητής | εκδότης | προμηθευτής | εργοδότης | المورد | البائع | مقدم الخدمة | صاحب العمل | المؤجر | فروشنده | موجر | विक्रेता | सेवा प्रदाता | नियोक्ता | ผู้ขาย | ผู้ให้บริการ | นายจ้าง | жеткізуші | сатушы | орындаушы | сатуучу | аткаруучу");

function cleanOtherName(s: string): string {
  // "Белова Елена Николаевна ____________": the line to sign on is no part of the name.
  const bare = squash(s).replace(/^[\s_:]+/, "").replace(/\s*_{2,}.*$/, "");
  let t = withoutDetails(withOwnLetters(bare)).replace(/^[\s:\-–—=|,.،؛]+/, "").replace(/[\s:\-–—=|,;،؛]+$/, "");
  if (!/(?:^|[.\s])\p{L}\p{M}*\.$|\p{L}\.\p{L}+\.$/u.test(t)) t = t.replace(/\.+$/, "");
  const whole = /^(["“”«„'‘])([^"“”«»„]*)["”“»'’]$/.exec(t);
  if (whole) t = whole[2]!;
  // One of a pair of quotes, or the blank in front of it, is easily lost: "Α.Ε.»", "ООО «Пример", "ПРАТ«Зразок»".
  else if (/»/.test(t) !== /«/.test(t)) t = /^«|[^«]»$/.test(t) ? t.replace(/^«|»$/, "") : /«[^«]+$/.test(t) ? `${t}»` : t;
  t = t.replace(/(\p{L})«(?=\p{L})/gu, "$1 «");
  // "Лечащий врач: Орлов Д. П.": the point belongs to the initial, not to the sentence.
  if (/(?:^|\s)\p{Lu}\.\s?\p{Lu}$/u.test(t)) t += ".";
  // "السيدة / سارة أحمد": with a stroke behind it the form of address is one of the paper, not of the name.
  t = squash(t).replace(/^(?:السيدة?|الآنسة|الأستاذة?|المهندسة?)\s*\/\s*(?=\p{L}{2})/u, "");
  const part = PART_OF_FIRM.at(bareText(fold1to1(t)));
  if (part?.start === 0 && part.end < t.length - 4 && COMPANY.test(bareText(fold1to1(t.slice(part.end))))) t = t.slice(part.end).trim();
  // "В ООО «Пример Сервис»" stands on a form as whom it goes to.
  return /^(?:В|До|У)\s/.test(t) && COMPANY.at(bareText(fold1to1(t.replace(/^\S+\s+/, ""))))?.start === 0 ? t.replace(/^\S+\s+/, "") : t;
}

/** "Condomínio Amostra - CNPJ 11.222…", "Ejemplo, S.L. · NIF B0000…": the number of the tax office and all behind it. */
const TAX_NO_BEHIND = /[\s,·|(–—-]+(?:C\.?N\.?P\.?J|C\.?P\.?F|N\.?I\.?F|N\.?I\.?P\.?C|C\.?I\.?F|D\.?N\.?I|N\.?I\.?T|R\.?F\.?C|C\.?U\.?I\.?T|R\.?U\.?[CT]|P\.?\s?IVA|Partita IVA|C\.?\s?F|Cod\. ?Fisc)\b\.?\s*(?:n[º°.]*\s*)?[:.]?\s*[A-Z]{0,4}-?\d.*$/i;

/** Strip label-like prefixes and trailing punctuation from a captured name. */
export function cleanName(s: string): string {
  if (hasOtherLetters(s)) return cleanOtherName(s);
  // (The last letter of "S.r.l." is read as a capital I.)
  let t = s.replace(TAX_NO_BEHIND, "").replace(/(?<=\bS\.\s?r\.\s?)[I1|](?=[\s.,]|$)/g, "l").replace(/^[\s:：\-–—=|,.]+/, "").replace(/[\s:：\-–—=|,;.]+$/, "").replace(/^["“'‘]+|["”'’]+$/g, "");
  // The last point of "S.L." and "S.p.A." belongs to them.
  if (/(?<![\p{L}.])(?:\p{L}\.\s?){1,4}\p{L}$/u.test(t) && s.includes(`${t}.`)) t += ".";
  t = t.replace(/^[(（]([^()（）]*)[)）]$/, "$1");
  // "Report (draft)" keeps its brackets; one without its other half goes, with what was cut off behind it.
  if (!/[(（]/.test(t)) t = t.replace(/[)）]+$/, "");
  else if (!/[)）]/.test(t)) t = t.replace(/^[(（]+/, "").replace(/(?<=\S{2})\s*[(（][^(（]*$/, "");
  return squash(t);
}

export const COMPANY_SUFFIX =
  /\b(inc|llc|ltd|ltda|lda|limited|corp|corporation|co\.?|company|gmbh|ag|kg|s\.?a\.?|s\.?l\.?|s\.?r\.?l\.?|s\.?p\.?a\.?|sarl|sas|bv|nv|plc|pty)\b\.?|株式会社|有限会社|合同会社|\(株\)|㈱|有限公司|股份有限公司|公司|集团|集團|商店|商行|주식회사|\(주\)|㈜/;
