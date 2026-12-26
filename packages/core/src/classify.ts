/**
 * Document classification (§8.3 step 4): multilingual keyword scoring over the 23 types of App. A,
 * structural signals (MRZ, line items, numbered questions, contact blocks, valid national ID
 * numbers) and the capture mode as a prior (§8.2.2 MODE_DEFAULT_TYPE). Scores are turned into a
 * calibrated probability with a softmax that keeps some mass for "unknown", so weak evidence gives
 * medium/low confidence and the item lands in "To review".
 */
import { MODE_DEFAULT_TYPE, type CaptureMode, type DocumentType, type Locale } from "@freedomscan/schema";
import type { Classification, OcrPage } from "./types.ts";
import { CLASSIFY_LEXICON, FIELD_WORDS, TITLE_KINDS } from "./lexicon.ts";
import { TRAVELLER_WORDS } from "./extract/traveller.ts";
import { findMrz } from "./mrz.ts";
import { sameRow, toDocLines, type DocLine } from "./util/ocr.ts";
import { hanFold, hanKey } from "./util/hanfold.ts";
import { escapeRegExp, fold1to1, hasCjk, hasLetters } from "./util/text.ts";
import { findMoney } from "./util/money.ts";
import { cjkLetters, endingOf, isPaperTitle } from "./util/title.ts";
import { isPersonName } from "./extract/names.ts";
import { isValidCnResidentId, isValidTwNationalId } from "./pii.ts";
import { isOpenForm } from "./forms/open.ts";
import { bareText, OTHER_LETTERS, ownLetters, placeIn, writingOf, type ScriptId } from "./scripts/letters.ts";
import { beginsWith, consistsOf } from "./scripts/find.ts";
import { speechOf } from "./util/speech.ts";
import { kindsIn, type KindWord } from "./scripts/kinds.ts";
import * as W from "./scripts/words.ts";

interface CompiledKeyword {
  /** None for the titles of boxes ({@link FIELD_WORDS}), which only cover shorter words. */
  type: DocumentType | null;
  keyword: string;
  weight: number;
  re: RegExp | null;
  needle: string;
  /** Traditional and simplified characters alike, where both ways of writing say the same type. */
  either?: string;
}

let COMPILED: CompiledKeyword[] | null = null;

function compile(): CompiledKeyword[] {
  if (COMPILED) return COMPILED;
  const out: CompiledKeyword[] = [];
  const add = (type: DocumentType | null, kw: string, weight: number): void => {
    const needle = fold1to1(kw);
    // A dose has its number in front of it (or "mg/dL"); "MG Road" is an address in every Indian town.
    const re = kw === "mg" ? "(?<=\\d ?)mg(?![a-z0-9])|(?<![a-z0-9])mg(?=/)" : `(?<![a-z0-9])${escapeRegExp(needle)}(?![a-z0-9])`;
    out.push({ type, keyword: kw, weight, needle, re: hasCjk(needle) ? null : new RegExp(re, "g") });
  };
  for (const [type, list] of Object.entries(CLASSIFY_LEXICON) as [DocumentType, [string, number][]][]) for (const [kw, weight] of list) add(type, kw, weight);
  for (const kw of FIELD_WORDS) add(null, kw, 0);
  const types = new Map<string, Set<DocumentType | null>>();
  for (const k of out) if (!k.re) types.set(hanFold(k.needle), (types.get(hanFold(k.needle)) ?? new Set()).add(k.type));
  for (const k of out) if (!k.re && types.get(hanFold(k.needle))!.size === 1) k.either = hanFold(k.needle);
  COMPILED = out;
  return out;
}

type Keyword = CompiledKeyword | KindWord;

interface Hit {
  k: Keyword;
  start: number;
  end: number;
}

/**
 * Every place where a keyword stands. A word inside a longer one that says something else does not
 * count: 「帳單」 in 「對帳單」, "passport" in "passport number", "contrato" in "contrato de alquiler".
 */
function keywordHits(text: string, script?: ScriptId): Hit[] {
  const all: Hit[] = [];
  // Russian, Greek, Arabic, Hindi, Thai: words with borders of their own.
  const bare = script && bareText(ownLetters(text, script));
  if (bare) for (const [k, places] of kindsIn(bare)) for (const p of places.slice(0, 12)) all.push({ k, ...placeIn(bare, p.start, p.end) });
  /** By place and word, and the keyword that stands for a word. */
  const said = new Map<string, CompiledKeyword>();
  for (const k of compile()) {
    // Most of the 1,500 words are not on the paper, and this says so faster than their patterns do.
    if (!text.includes(k.needle)) continue;
    let n = 0;
    if (k.re) {
      k.re.lastIndex = 0;
      for (let m = k.re.exec(text); m && n < 12; m = k.re.exec(text), n++) all.push({ k, start: m.index, end: m.index + m[0].length });
    } else for (let i = text.indexOf(k.needle); i >= 0 && n < 12; i = text.indexOf(k.needle, i + k.needle.length), n++) {
      all.push({ k, start: i, end: i + k.needle.length });
      if (k.either) said.set(`${i} ${k.either}`, k).set(k.either, k);
    }
  }
  // 「稅缴款書」, 「请款單」: the recognizer mixes the two ways of writing within a word.
  const plain = hanFold(text);
  if (plain.length === text.length) for (const k of compile()) {
    if (!k.either) continue;
    for (let i = plain.indexOf(k.either), n = 0; i >= 0 && n < 12; i = plain.indexOf(k.either, i + k.either.length), n++) {
      if (said.has(`${i} ${k.either}`)) continue;
      const known = said.get(k.either) ?? k;
      all.push({ k: known, start: i, end: i + k.either.length });
      said.set(`${i} ${k.either}`, known).set(k.either, known);
    }
  }
  all.sort((a, b) => a.start - b.start || b.end - a.end);
  return all.filter((h, i) => {
    if (!h.k.type) return false;
    const covers = (o: Hit): boolean => o.k.type !== h.k.type && o.start <= h.start && o.end >= h.end && o.end - o.start > h.end - h.start;
    for (let j = i - 1; j >= 0 && h.start - all[j]!.start < 48; j--) if (covers(all[j]!)) return false;
    for (let j = i + 1; j < all.length && all[j]!.start === h.start; j++) if (covers(all[j]!)) return false;
    return true;
  });
}

interface Title {
  type: DocumentType;
  title: string;
  weight: number;
}
let TITLES: Map<string, Title> | null = null;
/** 「請攜帶學生證」, 「寄借據」, 「您的授權書」: the paper is somewhere else. */
const ELSEWHERE = /^(?:請|请|攜帶|携带|帶|带|檢附|检附|附上|記得|记得|寄|買|买|拿|領取|领取|補|补|繳交|缴交|出示|提供|辦理|办理|申辦|申办|遺失|遗失|忘記|忘记)|的/;
/** 「晴光診所 轉診單」: the kind of paper that a heading names, nothing else in the line but who wrote it. */
function kindOfHeading(line: DocLine): Title | undefined {
  if (!hasCjk(line.folded) || /[:：,，。、；;]|^\s*[(（]?\d/.test(line.text) || ELSEWHERE.test(line.text.trim())) return undefined;
  TITLES ??= new Map(TITLE_KINDS.flatMap(([type, words, weight = 4]) => words.split(" ").map(hanKey).map((title) => [title, { type, title, weight: weight * 1.3 }] as const)));
  return TITLES.get(endingOf(TITLES, hanKey(cjkLetters(line.folded)), 14) ?? "");
}

/** Weight of the capture mode's default type; strong enough to win when the text is silent. */
const MODE_PRIOR = 5.5;
/** A customs form quotes contract and invoice numbers; only a passport or an ID card is something else. */
const CUSTOMS_PRIOR = 8;
const OTHER_BASELINE = 1;
/** What the words of an empty form are taken for. */
const EMPTY_ONES = new Set<DocumentType>(["medical_record", "bank_statement", "exam_paper", "contract", "certificate", "other"]);
/** These ask for what stands on a card. It takes a title to tell them from one whose numbers could not be read. */
const CARDS = new Set<DocumentType>(["id_card", "drivers_license", "insurance_card"]);
const FORM_TITLE = /(?:表格?|單|单|票|書|书|用紙|신청서|\bform|registration|application|questionnaire|record|antrag|formular|fiche|ficha|modulo|solicitud)\s*$/;
const TEMPERATURE = 1.5;
/** Pseudo-score of "something we do not know about" in the softmax denominator. */
const UNKNOWN_SCORE = 2;

/** The title of the column with the running balance, and of the one with the days. */
const BALANCE_COLUMN = /^(?:(?:running |account |closing |current )?balance|saldo|solde|kontostand|(?:帳戶|账户|賬戶|可用|結餘|结余)?(?:餘額|余额|結餘|结余|結存|结存)(?:金額|金额)?|(?:差引|お預り|お取引後)?残高|잔액|거래후\s?잔액)\s*(?:[（(][^()（）]*[)）])?$/;
/** "Balance 結餘": in Hong Kong every title is there twice. */
const isBalanceTitle = (title: string): boolean => BALANCE_COLUMN.test(title) || title.split(/(?<=[a-z)])\s*[/|]?\s*(?=[\u3040-\u9fff])|(?<=[\u3040-\u9fff])\s*[/|]?\s*(?=[a-z(])/).some((part) => BALANCE_COLUMN.test(part.trim()));
const DAY_COLUMN = /(?:^|[^a-z])(?:date|datum|fecha|data|buchungstag|buchung|valuta|jour)(?![a-z])|日期|日付|年月日|取引日|交易日|記帳日|记账日|날짜|거래일/;
const DAY_CELL = /^\s*(?:\d{1,4}[./-]\d{1,2}(?:[./-]\d{0,4})?|[01]?\d{2}[01]\d[0-3]\d|20\d{2}[01]\d[0-3]\d|\d{1,2}\s?月\s?\d{1,2}\s?日|\d{1,2}\.?\s?(?:jan|feb|mar|apr|may|mai|jun|jul|aug|sep|oct|okt|nov|dec|dez|dic|ene|abr|ago|set|out|fev|avr|juil|aou)[a-z]*\.?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s?\d{1,2})(?![\d.])/;

/**
 * The rows of a list of bookings: a column of days, one with the balance, three days or more. It is a
 * bank's list whatever it calls itself, and what was paid (「電費」, "Rent") says nothing about the paper.
 */
function bookingRows(lines: DocLine[]): Set<DocLine> | undefined {
  const bare = (l: DocLine): string => l.folded.trim();
  const head = lines.find((l) => {
    if (isBalanceTitle(bare(l)) || consistsOf(l, W.BALANCE)) return lines.some((o) => sameRow(o, l) && (DAY_COLUMN.test(o.folded) || W.DATE.test(o.other)));
    // Without places a row is one line: "Date Description Withdrawals Deposits Balance".
    return !l.box && DAY_COLUMN.test(l.folded) && BALANCE_COLUMN.test(bare(l).split(/\s+/).at(-1) ?? "");
  });
  if (!head) return undefined;
  const days = lines.filter((l) => l.seq > 0 && DAY_CELL.test(l.folded) && (!l.box || !head.box || l.page !== head.page || l.box[1] > head.box[1]));
  if (days.length < 3) return undefined;
  return new Set(lines.filter((l) => days.includes(l) || days.some((d) => sameRow(d, l))));
}

const PAID_WITH = /^\s*(?:visa|tunai|master\s?card|amex|american express|discover|debit|credit|card|cc[. ]|cash|unionpay|apple pay|google pay|octopus|paypal|girocard|ec-?karte|bar|gegeben|carte bancaire|cb|especes|efectivo|contanti|現金|现金|微信支付|支付宝|悠遊卡|一卡通|信用卡|八達通|現計|お預り)(?![a-z])/;
/** The same in Korean, Spanish, Portuguese and Italian. */
const PAID_HERE = /^\s*(?:tarjeta|efectivo|entregado|carta di|carta credito|bancomat|pagamento (?:contant|elettronic|cart)|contanti|numerario|cartao|multibanco|mb ?way|dinheiro|pix\b|신용카드|체크카드|카드|현금|카카오페이|네이버페이|삼성페이|토스페이)/;
/** Who an invoice is for. */
const MADE_OUT_TO = /^\s*(?:cliente|datos del cliente|dados do cliente|nome do cliente|dati cliente|destinatari[oa]|adquirente|cessionario|exm[oa]s?\b|ex\.m|spett|facturar a|facturado a|faturar a|intestat|titular|공급\s?받는|받는\s?자)/;
const TOTAL_LINE = /^\s*(?:total|grand total|amount|fuel sale|summe|gesamt|zu zahlen|importe|totale|總計|总计|合計|合计|實付|实付|應付|应付)(?![a-z])/;

/** What the shop gave back: only a slip from a till says that. */
const CHANGE_BACK = /^\s*(?:changed?|change due|cash change|kembal\s?i(?:an)?|找零|找續|找续|找贖|找赎|お?釣り?銭?|お?つり|거스름돈|wechselgeld|ruckgeld|rendu|monnaie rendue|cambio|troco)\s*[:：]?(?![a-z])/;
/** "25.000", "Rp.118.000": money that has no cents, alone on its line or at the end of it. */
const WHOLE_THOUSANDS = /(?:^|\s)[^\d\s]{0,4}\d{1,3}(?:\s?[.,]\s?\d{3})+\s*$/;
/** Lists with prices that nobody has paid yet, or that go to a customer. */
const OFFER = /unit price|單價|单价|客戶|客户|cheque|due date|payment terms|quot(?:e|ation)|報價|报价|估價|估价|見積|견적|angebot|kostenvoranschlag|devis|preventivo|presupuesto|orcamento|proforma|purchase order|訂購單|订购单|采购单|採購單|注文書|price list|價目|价目|菜單|菜单|\bmenu\b|speisekarte/;
/** A price is no question, though "25.000" begins like one. */
const ONLY_A_NUMBER = /^[^\p{L}\d]*\d[\d.,\s]*[^\p{L}\d]*$/u;

const OTHER_WORD = new RegExp(`[${OTHER_LETTERS}]{2,}`);

const QUESTION_RE = /^\s*(?:\d{1,2}\s*[.、)．]|\(\d{1,2}\)|（\d{1,2}）|第\s*[\d一二三四五六七八九十]+\s*[題题問问]|問\s*\d+|Q\s*\d+[.:)]|문\s*\d+)/;
const OPTION_RE = /(?:^|\s)(?:\(?[A-Da-d]\)|（[A-D]）|[A-D][.．、])\s*\S/g;

const CLOCK = /(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?![\d])/;

export function classifyDocument(input: { pages: OcrPage[]; mode?: CaptureMode; locale?: Locale; now?: Date }): Classification {
  const lines = toDocLines(input.pages ?? []);
  const nonEmpty = lines.filter((l) => l.text.trim().length > 0);
  const bookings = bookingRows(nonEmpty);
  const said = bookings ? nonEmpty.filter((l) => !bookings.has(l)) : nonEmpty;
  const folded = said.map((l) => l.folded).join("\n");
  const script = writingOf(folded).main;
  const headEnd = said.slice(0, 5).reduce((n, l) => n + l.folded.length + 1, 0);
  const scores = new Map<DocumentType, number>();
  const hits = new Map<DocumentType, { kw: string; w: number; own?: KindWord }[]>();
  const signals: string[] = [];
  const add = (t: DocumentType, w: number): void => {
    scores.set(t, (scores.get(t) ?? 0) + w);
  };

  // 1) Keywords: the first three places of each, more for those in the head.
  const found = new Map<Keyword, { count: number; first: number }>();
  const places = keywordHits(folded, script);
  for (const { k, start } of places) {
    const f = found.get(k);
    if (f) f.count++;
    else found.set(k, { count: 1, first: start });
  }
  for (const [k, { count, first }] of found) {
    const type = k.type!;
    const w = k.weight * (1 + 0.25 * (Math.min(3, count) - 1)) * (first < headEnd ? 1.3 : 1);
    add(type, w);
    const arr = hits.get(type) ?? [];
    arr.push({ kw: k.keyword, w, ...("needle" in k ? {} : { own: k }) });
    hits.set(type, arr);
  }

  // … and a heading that none of them stands in.
  let at = 0;
  for (const line of said.slice(0, 4)) {
    const [from, to] = [at, (at += line.folded.length + 1)];
    const named = kindOfHeading(line);
    // 「診斷」 in the line says more than 「證明書」 at its end, 「出生」 in 「出生届」 nothing; a form stays one whatever it asks about (「病患基本資料表」).
    const other = named && named.type !== "form" && places.some((p) => p.start >= from && p.start < to && p.k.type !== named.type && hasCjk(folded.slice(p.start, p.end)) && !named.title.includes(hanKey(folded.slice(p.start, p.end))));
    if (!named || other) continue;
    add(named.type, named.weight);
    signals.push(`title:${named.type}:${named.title}`);
    break;
  }

  // 2) Structure.
  const mrz = findMrz(input.pages ?? [], { now: input.now });
  if (mrz) {
    const t: DocumentType = mrz.format === "TD3" || mrz.documentCode.startsWith("P") || mrz.documentCode.startsWith("V") ? "passport" : "id_card";
    add(t, mrz.valid ? 10 : 6);
    signals.push(`mrz:${mrz.format}${mrz.valid ? "" : ":unverified"}`);
  }
  if (bookings) {
    add("bank_statement", 6);
    signals.push("structure:bookings");
  }
  // It asks for the passport's number, the nationality and the birth date, as a passport shows them.
  if (!mrz && TRAVELLER_WORDS.test(nonEmpty.slice(0, 8).map((l) => l.folded).join(" "))) {
    add("form", 10);
    signals.push("structure:traveller");
  }
  const text = nonEmpty.map((l) => l.text).join("\n");
  const shortDoc = nonEmpty.length <= 25;
  // On the card the number stands alone or behind its title; a letter mentions it in a sentence.
  const numbered = nonEmpty.filter((l) => l.text.trim().length <= 34 && !/[，。；]/.test(l.text)).map((l) => l.text).join("\n");
  for (const m of numbered.matchAll(/\d{17}[\dXx]/g)) {
    if (isValidCnResidentId(m[0], input.now)) {
      add("id_card", shortDoc ? 4 : 1.5);
      signals.push("id:cn_resident_id");
      break;
    }
  }
  for (const m of numbered.matchAll(/\b[A-Z][12]\d{8}\b/g)) {
    if (isValidTwNationalId(m[0])) {
      add("id_card", shortDoc ? 3 : 1);
      signals.push("id:tw_national_id");
      break;
    }
  }
  const lineItems = nonEmpty.filter((l) => /\d[.,]\d{2}\s*[A-Z*]{0,2}\s*$/.test(l.text) && (/[A-Za-z\u3040-\u9fff\uac00-\ud7af]{2,}/.test(l.text) || (l.other && OTHER_WORD.test(l.text)))).length;
  if (lineItems >= 3) {
    add("receipt", Math.min(3, lineItems * 0.4));
    add("invoice", Math.min(1.5, lineItems * 0.2));
    signals.push("structure:line_items");
  }
  const speech = script ? undefined : speechOf(text);
  // A total, and how it was paid: no bill and no invoice says the second.
  const row = (l: DocLine): DocLine[] => [l, ...nonEmpty.filter((o) => sameRow(o, l))];
  const amountBeside = (l: DocLine): boolean => row(l).some((o) => WHOLE_THOUSANDS.test(o.text) || findMoney(o.text).some((m) => m.explicit || m.decimals === 2));
  const isTotal = (l: DocLine): boolean => TOTAL_LINE.test(l.folded) || beginsWith(l, W.TOTAL);
  if (nonEmpty.length <= 60 && nonEmpty.some((l) => isTotal(l) && amountBeside(l))) {
    const paid = nonEmpty.some((l) => (PAID_WITH.test(l.folded) || (speech !== undefined && PAID_HERE.test(l.folded)) || beginsWith(l, W.CASH) || beginsWith(l, W.CARD)) && amountBeside(l));
    const change = nonEmpty.some((l) => (CHANGE_BACK.test(l.folded) || beginsWith(l, W.CHANGE)) && row(l).some((o) => /\d/.test(o.text)));
    if (paid || change) {
      add("receipt", (paid ? 2 : 0) + (change ? 2 : 0));
      signals.push("structure:paid");
      // Every slip from a till is headed "فاتورة ضريبية TAX INVOICE" in the Gulf, and "Fatura-Recibo" in Portugal: paid, with the time, and made out to nobody.
      if ((script || speech) && nonEmpty.some((l) => CLOCK.test(l.text)) && !nonEmpty.some((l) => beginsWith(l, W.RECIPIENT) || (speech !== undefined && MADE_OUT_TO.test(l.folded)))) {
        add("receipt", 5);
        add("invoice", -3);
      }
    } else if ([...scores].every(([t, s]) => t === "receipt" || s < 1.5) && nonEmpty.filter((l) => !isTotal(l) && hasLetters(l.text) && amountBeside(l)).length >= 2 && !OFFER.test(folded)) {
      // Prices with a total under them, and no word that says what it is: a slip from a till.
      add("receipt", 1.5);
      signals.push("structure:prices");
    }
  }
  // 「買 方：遠山設計股份有限公司」 and the tax on a line of its own: Taiwanese shops make this one out to firms.
  if (/買\s{0,4}方\s*[:：]\s*[\u4e00-\u9fff]{4,}/.test(text) && /營業稅/.test(text)) {
    add("invoice", 3);
    signals.push("structure:buyer");
  }
  const questions = nonEmpty.filter((l) => QUESTION_RE.test(l.text) && !ONLY_A_NUMBER.test(l.text)).length;
  const options = [...text.matchAll(OPTION_RE)].length;
  if (questions >= 3 && options >= 4) {
    add("exam_paper", 3 + Math.min(2, questions * 0.2));
    signals.push("structure:questions");
  } else if (questions >= 5) {
    add("exam_paper", 1.5);
  }
  const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/.test(text);
  const phone = /(?:\+\d{1,3}[\s.-]?)?\(?\d{2,4}\)?[\s.-]\d{3,4}[\s.-]\d{3,4}/.test(text);
  const web = /\bwww\.|https?:\/\//i.test(text);
  const amounts = findMoney(text).filter((m) => m.explicit || m.decimals === 2).length;
  // A short letter ends with whom to call as well, but its sentences fill the lines; on a card none does.
  const sentences = nonEmpty.filter((l) => [...l.text].reduce((n, c) => n + (hasCjk(c) ? 2 : 1), 0) > 56).length;
  // The sign of a pharmacy has its telephone number on it, too: there a card needs a person, a job or an address for mail.
  const someone = !script || email || nonEmpty.some((l) => W.JOB.test(l.other) || W.HONORIFIC.test(l.other) || isPersonName(l.text));
  if (nonEmpty.length > 0 && nonEmpty.length <= 14 && sentences < 2 && (email || phone) && someone && amounts === 0) {
    add("business_card", 2 + (email ? 1 : 0) + (phone ? 0.5 : 0) + (web ? 0.5 : 0));
    signals.push("structure:contact_block");
  }
  const blanks = (text.match(/_{4,}|☐|□|\[\s\]/g) ?? []).length;
  if (blanks >= 3) {
    add("form", Math.min(3, 1 + blanks * 0.2));
    signals.push("structure:blanks");
  }
  if (/^\s*(dear|estimad[oa]s?|cher|chère|sehr geehrte|gentile|prezad[oa])\b/im.test(text)) add("other", 1.5);

  // One word in the middle of a sentence ("去手写/试卷模式" on a whiteboard) says nothing about the paper.
  for (const [type, list] of hits) {
    const [only] = list;
    if (list.length !== 1 || !only || scores.get(type) !== only.w) continue;
    const { own } = only;
    const at = (l: DocLine): string | undefined => {
      if (!own) return l.folded.includes(fold1to1(only.kw)) ? fold1to1(only.kw) : undefined;
      const place = l.other && kindsIn(l.other).get(own)?.[0];
      return place && l.other!.text.slice(place.start, place.end);
    };
    const lines = nonEmpty.filter((l) => at(l) !== undefined);
    if (!lines.length) continue;
    const needle = at(lines[0]!)!;
    const bare = (s: string): string => s.replace(/[\s\p{P}\p{N}]/gu, "");
    const [before, after] = (own ? lines[0]!.other!.text : lines[0]!.folded).split(needle);
    // 「明海市图书馆读者证申请表」 at the top is a title, and its last word says what it is. A Thai licence says it once more in English.
    // 「初診病歷表」 is one word, too; in 「護照申請表」 the end is a title by itself and says that it is a form.
    const rest = bare(after ?? "");
    const ends = rest === "" || (hasCjk(needle) && rest.length <= 4 && isPaperTitle(needle + rest) && !isPaperTitle(rest));
    const title = ends && nonEmpty.indexOf(lines[0]!) < 4 && (own !== undefined || hasCjk(needle) || (script !== undefined && only.w >= 4));
    const loose = lines.length === 1 && !title && bare(before ?? "") !== "" && !/^\s*[:：]/.test(after ?? "") && bare(needle).length < 0.5 * bare(lines[0]!.folded).length;
    if (loose) scores.set(type, Math.min(only.w, OTHER_BASELINE * 0.9));
  }

  // 「身份证号」 in a form to fill in, with boxes to tick or the word itself in its title: 「護照申請表」.
  if (!mrz && ((scores.get("form") ?? 0) >= 4 || blanks >= 3)) for (const t of ["id_card", "drivers_license", "passport"] as const) if (scores.has(t)) scores.set(t, scores.get(t)! * 0.4);
  // A licence says all that an ID card says, and what may be driven besides: 「准驾车型」, "driving license".
  if (!mrz && scores.has("id_card") && hits.get("drivers_license")?.some((h) => h.w >= 4)) scores.set("id_card", scores.get("id_card")! * 0.4);
  // A card has few lines. On a long page 「身份证」, "date of birth" and the like are boxes to fill in.
  if (nonEmpty.length > 26 && !mrz) for (const t of ["id_card", "drivers_license"] as const) if (scores.has(t)) scores.set(t, scores.get(t)! * 0.4);
  // 「임대차 계약 갱신 안내」 is a letter about a lease: the lease itself has its articles.
  if (speech === "ko" && said.slice(0, 4).some((l) => /(?:안내|통지|알림)\s*$/.test(l.text)) && !/제\s?1\s?조/.test(text)) for (const t of ["lease", "contract"] as const) if (scores.has(t)) scores.set(t, scores.get(t)! * 0.2);
  // A lease is a contract: 「甲方」, "agreement", "termination" speak for it, not against it.
  const [lease, contract] = [scores.get("lease") ?? 0, scores.get("contract") ?? 0];
  if (lease >= 5 && contract > 0) {
    scores.set("lease", lease + 0.5 * contract);
    scores.set("contract", 0.5 * contract);
  }

  // 3) Capture mode prior.
  const modeType = input.mode ? MODE_DEFAULT_TYPE[input.mode] : null;
  if (modeType) {
    add(modeType, input.mode === "customs" ? CUSTOMS_PRIOR : MODE_PRIOR);
    signals.unshift(`mode:${input.mode}`);
  }
  add("other", OTHER_BASELINE);

  // The empty form of a clinic, a bank or a school says 「病歷」 or "account" as its papers do, but nothing of anybody stands in it yet.
  const [first, lead] = [...scores].reduce((a, b) => (b[1] > a[1] ? b : a));
  const leader = lead <= OTHER_BASELINE + 0.01 ? "other" : first;
  const mayBeEmpty = EMPTY_ONES.has(leader) || (CARDS.has(leader) && nonEmpty.slice(0, 4).some((l) => FORM_TITLE.test(l.folded)));
  if (!modeType && !mrz && mayBeEmpty && !(leader === "contract" && lead >= 5) && !(leader === "exam_paper" && questions >= 3) && (text.match(/\d/g)?.length ?? 0) < 0.1 * text.length && isOpenForm(text)) {
    scores.set("form", lead + 2);
    signals.push("structure:open_form");
  }

  // 4) Calibrate.
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1] || (a[0] === "other" ? 1 : b[0] === "other" ? -1 : 0));
  let [bestType, bestScore] = ranked[0]!;
  // Require more than the "other" baseline before naming a type.
  if (bestType !== "other" && bestScore <= OTHER_BASELINE + 0.01) {
    bestType = "other";
    bestScore = scores.get("other")!;
  }
  const exp = (s: number): number => Math.exp(s / TEMPERATURE);
  const denom = ranked.reduce((n, [, s]) => n + exp(s), 0) + exp(UNKNOWN_SCORE);
  const prob = (s: number): number => Math.round(Math.min(0.99, Math.max(0.01, exp(s) / denom)) * 100) / 100;
  const confidence = prob(bestScore);
  const alternatives = ranked
    .filter(([t]) => t !== bestType)
    .map(([type, s]) => ({ type, confidence: prob(s) }))
    .filter((a) => a.confidence >= 0.02)
    .slice(0, 3);

  const top = (hits.get(bestType) ?? []).sort((a, b) => b.w - a.w).slice(0, 6);
  for (const h of top) signals.push(`keyword:${bestType}:${h.kw}`);
  if (top.length === 0 && !modeType && bestType === "other") signals.push("fallback:other");

  return { type: bestType, confidence, alternatives, signals };
}
