/**
 * What tells who somebody is on papers in Cyrillic, Greek, Arabic, Devanagari and Thai, for blacking it out: the
 * counterpart of the patterns in `../private.ts` and `../people.ts`. A box too many is taken away with a tap, one too few
 * is out in the world once the picture is sent. So a title and something that may be its value are enough here.
 */
import type { RegionCode } from "@freedomscan/schema";
import { isPersonName } from "../extract/names.ts";
import { birthDates, cleanName, dateParser, datesIn, isLabelText, labeled, makeCtx, moneyIn, nextLabelAt, textParser, withoutDetails, withWords, type Ctx, type Parser, type Span } from "../extract/shared.ts";
import type { PrivateKind } from "../private.ts";
import type { OcrPage } from "../types.ts";
import { linesBelow, type DocLine } from "../util/ocr.ts";
import { fold1to1 } from "../util/text.ts";
import { either, words, type Words } from "./find.ts";
import { bareText, hasOtherLetters, placeIn, scriptOfWord, westernDigits, type ScriptId } from "./letters.ts";
import * as W from "./words.ts";

export interface PrivateSpan extends Span {
  kind: PrivateKind;
}

/** Only the words of these scripts: `../private.ts` has those of the others. */
const behind = (list: Words): RegExp => withWords(/(?!)/g, list);

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

/** Behind these stands a piece of a name, so one word is enough. */
const PIECE = either(W.SURNAME, W.GIVEN, W.PATRONYMIC, W.FATHER);
const PEOPLE = behind(
  either(PIECE, W.NAME, W.HOLDER, W.INSURED, W.PATIENT, W.PUPIL, W.PHYSICIAN, W.LANDLORD, W.TENANT, W.PARTY, W.RECIPIENT, W.SENDER, W.PAYEE, words(`
    принято от | получено от | прийнято від | отримано від | одержано від | استلمنا من | استلمت من | وصلنا من | وصلني من | قبضت من | دریافت شد از | ได้รับเงินจาก
    абонент | ф.и.о. абонента | плательщик | ф.и.о. плательщика | потребитель | клиент | собственник | заявитель | владелец | кассир | представитель | контактное лицо | ответственный | получил | сдал | принял | в лице
    платник | споживач | клієнт | власник | заявник | касир | представник | контактна особа | отримав | титуляр | абонат | касиер | благајник | корисник | претплатник | абанент | төлеуші | тұтынушы | төлөөчү | хэрэглэгч
    πελάτης | ονοματεπώνυμο πελάτη | καταναλωτής | συνδρομητής | δικαιούχος | ο αιτών | η αιτούσα | υπεύθυνος | εκπρόσωπος | ο δηλών | η δηλούσα | παραλήπτης | ταμίας
    اسم المشترك | المشترك | اسم العميل | العميل | اسم المستهلك | اسم الزبون | الزبون | صاحب الحساب | اسم صاحب الحساب | مقدم الطلب | الكاشير | أمين الصندوق | المندوب | الموظف | اسم الموظف | الممثل القانوني | اسم الابن | اسم الابنة | اسم الطفل
    نام مشترک | مشترک | نام مشتری | مشتری | صاحب حساب | صندوقدار | نماینده | متقاضی | उपभोक्ता का नाम | उपभोक्ता | ग्राहक का नाम | ग्राहक | खाताधारक | खाताधारक का नाम | कैशियर | प्रतिनिधि | आवेदक | कर्मचारी का नाम | ग्राहकाचे नाव | ग्राहकको नाम
    ชื่อผู้ใช้ไฟฟ้า | ผู้ใช้ไฟฟ้า | ชื่อผู้ใช้น้ำ | ผู้ใช้น้ำ | ชื่อลูกค้า | ลูกค้า | ชื่อบัญชี | เจ้าของบัญชี | ผู้ติดต่อ | แคชเชียร์ | พนักงานขาย | ผู้รับเงิน | ผู้แทน | ผู้ยื่นคำขอ`)),
);
/** A firm, an office, a street, a paper, a job, the head of a column: whatever stands beside such a word is nobody. */
const NOBODY = [W.FIRM, W.ORG, W.CLINIC, W.PAPER, W.STREET, W.JOB, W.STATE, W.SIGN_HERE, W.CLOSING_WORDS, words(`
  уважаем* | шановн* | дорог* | благодар* | спасибо* | дяку* | рубл* | гривен* | гривн* | копе* | тенге | αγαπητ* | αξιότιμ* | ευχαριστ* | ευρώ
  российск* | федерац* | украин* | україн* | республик* | республік* | дырэктар* | выдадзен* | выдан* | видан* | видад* | издаден* | настоящ* | дата | номер | опис | количина | стопа | порез | износ | цена | εργαζόμεν* | εργοδότ* | έτος | τόπος | ημερομηνία | αριθμός
  المعالج | شكرا* | جنيه* | ريال* | درهم* | دينار* | شما | سپاس* | ریال | تومان | جهة | راتب* | تاريخ | رقم | محل | تاریخ | شماره | नमः | अपनी | अपने | अपना | तिथि | संख्या | रुपये | रुपए | मात्र | धन्यवाद | ขอบคุณ* | บาท*`)];
const isNobody = (text: string): boolean => {
  const bare = bareText(fold1to1(text));
  // "Д. С.": initials, not the short words for a house and a village.
  const said = bareText(fold1to1(text.replace(/(?<!\p{L})\p{Lu}\.\s?/gu, " ")));
  const title = W.LABELS.at(bare);
  return W.COMPANY.test(bare) || NOBODY.some((w) => w.test(said)) || (title?.start === 0 && title.end >= 0.5 * text.length);
};
const SHOUTS = /^[^\p{Ll}]*$/u;
/** Words that begin the rest of the sentence behind a name. */
const GOES_ON: Partial<Record<ScriptId, Words>> = {
  arab: words("في | من | إلى | على | عن | أن | قد | هو | هي | الذي | التي | بتاريخ | منذ | رقم | يعمل | تعمل | حامل | مالك | طرف | الطرف | المحترم | المحترمة | به | را | در | با | که | است | محترم | گرامی | دون | بدون | بناء | حسب | وفق | مع | لدى | تحویل | داد | متعهد"),
  deva: words("को | ने | का | की | के | से | में | एवं | और | तथा | जी | यांनी | यांना | यांचे | यांच्या | यांच्याकडून | यांचेकडून | यांस | द्वारा | आणि | ले | लाई | र | स्थायी | निवासी | बस्ने"),
  cyrl: words("и | за | на | от | од | для | до | в | во | у | о | про | по | к | та | і | й"),
  grek: words("για | σε | από | με | στο | στη | στην | στον | και | ο | η | το | τα | οι"),
};

/** So much of a text without capitals is a name: "ธนา รักษาดี ใบอนุญาตเลขที่ …", "محمود السيد إبراهيم في القاهرة". */
function firstWords(text: string, script: ScriptId): string {
  const stop = GOES_ON[script]?.at(bareText(fold1to1(text)));
  const parts = (stop && stop.start > 0 ? text.slice(0, stop.start) : text).replace(/\s+و$/, "").split(/(?<=\S)(?=\s)/);
  const title = script === "thai" && W.HONORIFIC.at(bareText(fold1to1(parts[0]!)));
  return parts.slice(0, script !== "thai" ? 5 : title && title.start === 0 && title.end >= parts[0]!.length - 1 ? 3 : 2).join("").trimEnd();
}

/** "Кассир: Коваль О.": the point belongs to the initial, and so does a second one, "Смирнов О. И." */
const withInitials = (text: string, start: number, end: number): number => (/(?:^|[\s.])\p{Lu}\.?$/u.test(text.slice(start, end)) ? end + /^\.?(?:\s?\p{Lu}\.)?/u.exec(text.slice(end))![0].length : end);

/** The name in what stands behind a title: up to a comma, a bracket or a number, and without what is told about its owner. */
function nameIn(line: DocLine, from: number, to: number, piece: boolean): Span | undefined {
  const raw = line.text.slice(from, to);
  // "أولا: السيد / محمود السيد إبراهيم"
  const lead = /^(?:[^\s:]{1,8}:)?[\s:./_–—-]*/.exec(raw)![0].length;
  let name = withoutDetails(raw.slice(lead).split(/[,،;()\d_\t«»"“”]|\s{2}|\s[–—-]\s/)[0]!).trimEnd();
  const capitals = !line.other || line.other.script === "cyrl" || line.other.script === "grek" || !hasOtherLetters(name);
  // "ΠΑΠΑΔΑΚΗΣ ΝΙΚΟΛΑΟΣ Αριθμός παροχής": the name ends where the capitals do.
  name = capitals ? name.replace(/^((?:\p{Lu}{2,}[\s.]+)+)\p{Lu}\p{Ll}.*$/u, "$1").trimEnd() : firstWords(name, line.other!.script);
  const count = name.split(/\s+/).length;
  if (name.replace(/\P{L}/gu, "").length < 2 || count > 6 || /^\p{M}/u.test(name) || isLabelText(name) || isNobody(name)) return undefined;
  if (line.other && GOES_ON[line.other.script]?.at(bareText(fold1to1(name)))?.start === 0) return undefined;
  // Where there are no capitals, two words behind "patient" are taken for a name.
  if (!piece && !isPersonName(name) && (capitals || count < 2)) return undefined;
  return { line, start: from + lead, end: withInitials(line.text, from + lead, from + lead + name.length) };
}

interface Token {
  /** Without accents and in small letters. */
  word: string;
  start: number;
  end: number;
  capital: boolean;
}
const tokens = (text: string): Token[] => [...text.matchAll(/[\p{L}\p{M}’'ʼ]+(?:-[\p{L}\p{M}]+)*/gu)].map((m) => ({ word: fold1to1(m[0]), start: m.index, end: m.index + m[0].length, capital: /^\p{Lu}/u.test(m[0]) }));

/** The name of the father in Russian, Ukrainian and Belarusian in all cases, that of the Kazakhs and Kyrgyz: "Сергеевна", "Игоревича", "Василівни", "Ильинична" (not "электрична"), "Серікұлы". */
const FATHERS_NAME = /.{2}(?:(?:[оеіиа]вич|[аеоі]віч|[ьмктвл]ич|лліч)(?:а|у|ем|ом|ам|е|і|еві|ові)?|(?:[оеіи]вн|[аеі]ун|(?:[ьомк]ин|кит|вв)[иі]чн)(?:а|ы|и|і|е|у|ои|ою|аи|еи)|[ұу]лы|[қк]ызы)$/;
/** How family names end: "Петров", "Петровой", "Петровска", "Петровић", "Бондаренко", "Παπαδάκη", "Κωνσταντίνου". */
const FAMILY: Partial<Record<ScriptId, RegExp>> = {
  cyrl: /.{2}(?:(?:ов|ев|ин)(?:а|у|ым|ои|е|ом)?|ск(?:и|а|ии|ая|ого|ому|ои|ую|им)|енко|[чщ]ук|ић(?:а|у|ем)?)$/,
  grek: /.{2}(?:οπουλο[ςσυ]|οπουλου|ιδη[ςσ]?|ιδου|ακη[ςσ]?|αδη[ςσ]?|αδου|ουδη[ςσ]?|ογλου|ακο[ςσυ]|ελλη[ςσ]?|ιου|ινου)$/,
};
const CHILD_OF = new Set(["του", "оглы", "кызы", "қызы", "уулу"]);
const SIR = words("г-н | г-жа | господин | госпожа | гражданин | гражданка | пан | пані | громадянин | громадянка | господар* | κ. | κα | κος | κύριος | κυρία | κύριο | κυρίου | κυρίας | κ.κ.");

/** People in a sentence, on a list or beside a signature, by what their names look like and by what stands in front of them. */
function peopleIn(line: DocLine): [number, number][] {
  const { text, other } = line;
  if (!other) return [];
  const out: [number, number][] = [];
  const add = (start: number, end: number): void => {
    if (!isNobody(text.slice(start, end)) && !isLabelText(text.slice(start, end))) out.push([start, withInitials(text, start, end)]);
  };
  if (other.script === "cyrl" || other.script === "grek") {
    const all = tokens(text);
    const joined = (i: number): boolean => i > 0 && /^[^\S\t]+$/.test(text.slice(all[i - 1]!.end, all[i]!.start));
    /** The words with a capital around this one, three at most: "генерального директора Смирнова Олега Игоревича". */
    const around = (i: number): [number, number] => {
      let [a, b] = [i, i];
      while (joined(a) && all[a - 1]!.capital && b - a < 2 && !isNobody(text.slice(all[a - 1]!.start, all[a - 1]!.end)) && !isLabelText(text.slice(all[a - 1]!.start, all[a - 1]!.end))) a--;
      while (b + 1 < all.length && joined(b + 1) && all[b + 1]!.capital && b - a < 2 && !isNobody(text.slice(all[b + 1]!.start, all[b + 1]!.end))) b++;
      return [a, b];
    };
    all.forEach(({ word, capital }, i) => {
      const shouts = SHOUTS.test(text);
      if (CHILD_OF.has(word) && joined(i) && all[i - 1]!.capital) {
        const [a] = around(i - 1);
        const b = word === "του" && all[i + 1]?.capital && joined(i + 1) ? i + 1 : i;
        if (i - 1 - a >= 1) add(all[a]!.start, all[b]!.end);
      } else if (capital && ((other.script === "cyrl" && FATHERS_NAME.test(word)) || (!shouts && FAMILY[other.script]!.test(word)))) {
        const [a, b] = around(i);
        if (b > a) add(all[a]!.start, all[b]!.end);
      }
    });
    // "Смирнов О. И.", "О. И. Смирнов", in letters also "О. Коваль". In a line of capitals one letter with a point is a town.
    for (const re of [/(?<![\p{L}.])\p{Lu}[\p{L}’'ʼ-]{2,}\s+\p{Lu}\.\s?\p{Lu}\.?(?!\p{L})/gu, /(?<![\p{L}.])\p{Lu}\.\s?\p{Lu}\.\s?\p{Lu}[\p{L}’'ʼ-]{2,}/gu, /(?<![\p{L}.]|\p{L}\.\s)\p{Lu}\.\s?\p{Lu}\p{Ll}[\p{L}’'ʼ-]+/gu])
      // "Петрова А. С. Смена № 14": the initials belong to who stands in front of them.
      for (const m of text.matchAll(re)) if (!out.some(([start, end]) => start < m.index && m.index < end)) add(m.index, m.index + m[0].length);
    for (const at of SIR.in(other)) {
      const { end } = placeIn(other, at.start, at.end);
      const name = /^[.\s]*((?:\p{Lu}[\p{L}’'ʼ-]*\.?\s?){1,3})/u.exec(text.slice(end));
      if (name) add(end + name[0].length - name[1]!.length, end + name[0].trimEnd().length);
    }
    return out;
  }
  // "رضا احمدی فرزند حسن": on Iranian papers the father's name stands behind every name.
  for (const m of text.matchAll(/(?:\p{L}[\p{L}\p{M}\u200c]*\s+){2,3}فرزند\s+\p{L}[\p{L}\p{M}\u200c]*/gu)) add(m.index, m.index + m[0].length);
  // "السيد محمود السيد إبراهيم": the second one is his father's name, unless there is an "and" or a comma in front of it.
  const titles = W.HONORIFIC.in(other).map((p) => placeIn(other, p.start, p.end)).filter((p, i) => i === 0 || text.slice(p.start, p.end) !== "السيد" || /[,،;:(/]\s*$/.test(text.slice(0, p.start)));
  titles.forEach(({ start, end }, i) => {
    // "นายจ้าง" is an employer, "คุณภาพ" quality.
    if (other.script === "thai" && ((start > 0 && /\p{L}|\p{M}/u.test(text[start - 1]!)) || /^(?:จ้าง|หน้า|ทะเบียน|ก(?:สมาคม|เทศมนตรี|รัฐมนตรี)|ภาพ|สมบัติ|ลักษณะ|แบบ)/.test(text.slice(end)))) return;
    const from = end + /^[. /:]*/.exec(text.slice(end))![0].length;
    const next = titles.slice(i + 1).find((t) => t.start > from);
    const said = firstWords(withoutDetails(text.slice(from, Math.min(next?.start ?? text.length, from + 60)).split(/[,،;:().\d_\t]|\s{2}|\s[–—-]\s/)[0]!), other.script);
    if (said.replace(/\P{L}/gu, "").length >= 2 && GOES_ON[other.script]?.at(bareText(fold1to1(said)))?.start !== 0) add(from, from + said.length);
  });
  return out;
}

/** "Name Miss Somying", "Last name Jaidee": the English half of a card has no colons. */
const NAME_IN_ENGLISH = /^\s*(?:(?:first|last|given|family|full)\s+)?(?:sur)?names?\s*[:.]?\s+(?=[A-Z])/i;
/** "Ім'я/Name" at the end of its line. */
const ENGLISH_TITLE = /\/\s*(?:(?:sur|given |first |last |full |father's )?names?|noms?|prénoms?)\s*$/i;

/** The people on the lines of a paper. `known` are names that stand on it for sure. */
function people(ctx: Ctx, known: readonly string[] = []): Span[] {
  const out: Span[] = [];
  /** "БОНДАР" and "BONDAR", "रमेश कुमार शर्मा" and "Ramesh Kumar Sharma जन्म तिथि" stand one below the other on a card. */
  const alsoInLatin = (line: DocLine): void => {
    const [next] = linesBelow(ctx.body, line, 1);
    const from = NAME_IN_ENGLISH.exec(next?.text ?? "")?.[0].length ?? 0;
    const said = /^\s*(?:[A-Z][A-Za-z'’.-]*(?:\s+|$)){1,5}/.exec(next?.text.slice(from) ?? "")?.[0];
    if (!said || isLabelText(said.trim())) return;
    const end = from + said.length;
    if (end === next!.text.length || (/\S\s+\S/.test(said) && hasOtherLetters(next!.text.slice(end, end + 2)))) out.push({ line: next!, start: end - said.trimStart().length, end: from + said.trimEnd().length });
  };
  for (const { spans } of labeled(ctx, PEOPLE, textParser({ max: 90 }), { below: 1 })) {
    const [title, { line, start, end }] = [spans[0]!, spans.at(-1)!];
    const said = title.line.text.slice(title.start, title.end);
    // "Результаты от …", "العنوان من …": a "from" within a sentence announces nobody.
    if (said.trim().length <= 4 && title.start > 0 && !/^\s*:/.test(title.line.text.slice(title.end))) continue;
    const piece = PIECE.at(bareText(fold1to1(said)));
    const name = nameIn(line, start, end, !!piece && piece.end - piece.start >= said.trim().length - 1);
    if (!name) continue;
    out.push(name);
    alsoInLatin(line);
  }
  // "Ім'я/Name" / "ОЛЕНА" / "OLENA": the English half of a title is there also when the other one was read badly.
  for (const title of ctx.body) {
    if (!ENGLISH_TITLE.test(title.text)) continue;
    for (const line of linesBelow(ctx.body, title, 2)) {
      if (!/^\s*\p{Lu}[\p{L}\p{M}\s'’ʼ.-]*$/u.test(line.text) || isLabelText(line.text)) break;
      out.push({ line, start: 0, end: line.text.length });
    }
  }
  const names = known.filter(hasOtherLetters).map(fold1to1);
  for (const line of ctx.body) {
    if (line.other && names.some((n) => line.folded.includes(n))) alsoInLatin(line);
    for (const [start, end] of peopleIn(line)) out.push({ line, start, end });
    const latin = line.other ? null : NAME_IN_ENGLISH.exec(line.text);
    if (latin && /^[A-Z][\p{L}\s'’.-]{1,49}$/u.test(line.text.slice(latin[0].length))) out.push({ line, start: latin[0].length, end: line.text.length });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Numbers, days, addresses
// ---------------------------------------------------------------------------

/** Also a piece of the title does, when a day follows it: "КУНИДАТА РОЖДЕНИЯ". */
const BIRTH = behind(either(W.BIRTH, words("рождения | народження | нараджэння | раждане | рођења | раѓање | туған | туулган | γέννησης | الميلاد | ولادة | تولد | जन्म | เกิด")));
const PASSPORT = behind(W.PASSPORT_NO);
const NUMBERS = behind(
  either(W.ID_NO, W.LICENSE_NO, W.POLICY_NO, W.MEMBER_NO, words(`
    снилс | страховой номер | № медицинской карты | номер медицинской карты | медицинская карта № | карта № | № амбулаторной карты | история болезни № | номер истории болезни | табельный номер | запис № | унзр | єдрн | α.μ.κ.α. | αμκα | αριθμός μητρώου
    رقم الملف | رقم الملف الطبي | رقم المريض | رقم التأمين الاجتماعي | رقم التأشيرة | شماره پرونده | شماره بیمه | شماره دانشجویی | मरीज संख्या | रोगी संख्या | यूएचआईडी | रोल नंबर | अनुक्रमांक | मतदाता पहचान पत्र | เลขประจำตัวผู้ป่วย | รหัสนักศึกษา | รหัสนักเรียน | เลขที่บัตร`)),
);
/** Those of taxes belong to firms as well. A person's has 12 digits in Russia and 10 in Ukraine; elsewhere it stands beside a name. */
const TAX = behind(words("инн | рнокпп | іпн | ипн | α.φ.μ. | पैन | पैन नंबर | पैन नं. | स्थायी खाता संख्या"));
const ACCOUNTS = behind(either(W.ACCOUNT, words("р/с | р/сч | расчетный счет | расч. счет | счет получателя | номер счета | номер карты | п/р | п/рахунок | رقم الحساب البنكي | شماره کارت | شماره شبا | बैंक खाता संख्या")));
const PHONES = behind(W.PHONE);
const POLICY = words("полис | поліс | полица | полиса осигурања | ασφαλιστήριο* | وثيقة تأمين | بوليصة* | بیمه نامه | बीमा पॉलिसी | กรมธรรม์*");
/** "00 00 004417", "٢٨٨٠٨٠٩٠٠٠٤١٧٠", "АВ 000417", "0-0000-00000-00-0". */
const NUMBER = /(?:\p{Lu}{1,4}[ -]?)?\d[\d\p{Lu}]*(?:[ ./\\–-]{1,2}\d[\d\p{Lu}]*|[ -]\p{Lu}{1,2}[ -]?\d+)*/u;
const PHONE = /[+(]?\d[\d\s().–-]{5,18}\d/;
/** Numbers with a form of their own: of insurance in Russia, the cards of Egypt, the Emirates, India (Aadhaar and tax) and Thailand. */
const SHAPED: Partial<Record<ScriptId, RegExp>> = {
  cyrl: /(?<![\d-])\d{3}-\d{3}-\d{3}[ -]\d{2}(?![\d-])/g,
  arab: /(?<![\d-])(?:[23] ?\d{6} ?\d{2} ?\d{4} ?\d|784-?\d{4}-?\d{7}-?\d)(?![\d-])/g,
  deva: /(?<![\d-])\d{4} \d{4} \d{4}(?![\d-]| \d{4})|(?<![\p{L}\d])[A-Z]{5}\d{4}[A-Z](?![\p{L}\d])/gu,
  thai: /(?<![\d-])\d[ -]\d{4}[ -]\d{5}[ -]\d{2}[ -]\d(?![\d-])/g,
};
const shapedIn = (ctx: Ctx, text: string): RegExpExecArray[] => (SHAPED[ctx.script!] ? [...text.matchAll(SHAPED[ctx.script!]!)] : []);
/** Russian telephones begin with an 8 at home. */
const AT_HOME = /(?<!\d)8[\s-]?\(?\d{3,5}\)?[\s-]?\d{1,3}[\s-]?\d{2}[\s-]?\d{2}(?!\d)/g;

const digits = (s: string): number => s.replace(/\D/g, "").length;
/** The number behind a title, in the digits of the script or in ours. */
const numberParser = (re: RegExp, least: number): Parser<string> => (_text, line, from) => {
  const m = re.exec(westernDigits(line.text).slice(from, from + 60));
  return m && m.index <= 24 && digits(m[0]) >= least ? { value: m[0], start: from + m.index, end: from + m.index + m[0].length } : null;
};

const birthDays = (ctx: Ctx): Set<string> => new Set([...birthDates(ctx), ...labeled(ctx, BIRTH, dateParser(ctx, { past: true }), { below: 1 }).map((f) => f.value)]);

/** Everything that is found, line by line. */
function spansOf(ctx: Ctx, known: readonly string[]): PrivateSpan[] {
  const out: PrivateSpan[] = people(ctx, known).map((s) => ({ kind: "name", ...s }));
  const births = birthDays(ctx);
  const named = new Set(out.map((s) => s.line.seq));
  const take = (kind: PrivateKind, re: RegExp, parse: Parser<string>, wanted: (value: string, title: Span) => boolean = () => true): void => {
    for (const f of labeled(ctx, re, parse, { below: 1 })) if (wanted(f.value, f.spans[0]!) && (kind === "birth_date" || !datesIn(ctx, f.value).length)) out.push({ kind, ...f.spans.at(-1)! });
  };
  /** "الرقم الضريبي", "เลขประจำตัวผู้เสียภาษี": the number of a firm, although "الرقم" alone is that of a card. */
  const ofFirm = ({ line, start, end }: Span): boolean => W.TAX_ID.in(line.other!).map((p) => placeIn(line.other!, p.start, p.end)).some((p) => p.start <= start && end <= p.end && p.end - p.start > end - start);
  take("birth_date", BIRTH, dateParser(ctx, { past: true }));
  take("passport_number", PASSPORT, numberParser(NUMBER, 4));
  take("id_number", NUMBERS, numberParser(NUMBER, 4), (_, title) => !ofFirm(title));
  take("id_number", TAX, numberParser(NUMBER, 4), (n, { line }) => (ctx.script === "cyrl" ? digits(n) === (ctx.tongue === "ru" ? 12 : 10) : births.size > 0 || [-1, 0, 1].some((k) => named.has(line.seq + k))));
  take("bank_account", ACCOUNTS, numberParser(NUMBER, 5));
  take("phone", PHONES, numberParser(PHONE, 6));
  for (const line of ctx.body) {
    for (const d of datesIn(ctx, line.text)) if (births.has(d.iso)) out.push({ kind: "birth_date", line, start: d.start, end: d.end });
    const text = westernDigits(line.text);
    for (const m of shapedIn(ctx, text)) out.push({ kind: "id_number", line, start: m.index, end: m.index + m[0].length });
    if (ctx.script === "cyrl") for (const m of text.matchAll(AT_HOME)) if (digits(m[0]) === 11) out.push({ kind: "phone", line, start: m.index, end: m.index + m[0].length });
    // On a card or in a passport the number stands somewhere by itself.
    if (births.size && /^\s*(?:(?:\p{L}+\s+)?(?:№|No\.?)\s*)?(?:\p{L}{1,3}\s?)?\d[\d\s.-]*\d\s*$/u.test(text) && digits(text) >= 6 && !/^\s*[1-9]\d{0,2}(?:[ .]\d{3})+\s*$/.test(text) && !datesIn(ctx, line.text).length && !moneyIn(ctx, line).some((m) => m.explicit)) out.push({ kind: "id_number", line, start: 0, end: line.text.length });
  }
  for (const { line, start, end } of addresses(ctx)) out.push({ kind: "address", line, start, end });
  // "ПОЛІС" / "№ EP-000000417": the number below the title of a policy has no other name.
  const head = ctx.body.slice(0, 10);
  const titled = head.findIndex((l) => POLICY.test(l.other));
  if (titled >= 0) for (const line of head.slice(titled)) {
    const m = /^\s*(?:№|No\.?)\s*((?:\p{Lu}{1,4}[ -]?)?\d[\d\p{Lu}/-]{4,})\s*$/u.exec(westernDigits(line.text));
    if (m) out.push({ kind: "id_number", line, start: m[0].indexOf(m[1]!), end: m[0].trimEnd().length });
  }
  return out;
}

const STREET = either(W.STREET, words("οδο"));
/** "2026 г." is a year, "г. Примерск" a town; "80 м²", "54,3 кв. м" and "площадь: 54,3 м²" are how large it is; "УК «Примерный дом»" is no house. */
const isPlace = (text: string, start: number, end: number): boolean => {
  const [before, said, behind] = [text.slice(0, start), text.slice(start, end), text.slice(end)];
  const metres = /^м\.?$/i.test(said) && (/(?:\d|кв\.?|куб\.?)\s?$/i.test(before) || /^[23](?!\d)/.test(behind));
  return !(/\d{2}\s?$/.test(before) && /^[гр]/i.test(said)) && !metres && !(/\d$/.test(before) && /^\d/.test(behind)) && !/^[²³×»”"]/.test(behind) && !(/^кв/i.test(said) && /^\.?\s*м(?!\p{L}{3})/iu.test(behind)) && !(/^площ/i.test(said) && /^[^,]{0,20}\d[\d.,]*\s*(?:м|кв)/i.test(behind));
};
/** "…, проживающая по адресу: Липовая 3, Примерск": not a title, but as good as one. */
const SITUATED = words(`
  по адресу | за адресою | на адреси | на адрес | на адресі | по адресата | на адреса | по месту жительства | мекенжайда | мекенжайы бойынша | дареги боюнча | хаягт | στη διεύθυνση | επί της οδού
  بالعنوان | بعنوان | به نشانی | به آدرس | ساکن | यह पता | ตั้งอยู่ที่ | ตั้งอยู่เลขที่ | อยู่บ้านเลขที่`);

const ADDRESSES = behind(either(W.ADDRESS, SITUATED));

/** A piece between two commas: with a word for a street, a house or a town in it (`places`), or short enough to go with one that has. */
interface Piece {
  start: number;
  end: number;
  places: { start: number; end: number }[];
  /** "000000", "12-үй", "Прикладськ", "الدقي". */
  short: boolean;
  number: boolean;
}

const FIRM_NUMBER = either(W.TAX_ID, words("инн | кпп | огрн | унп | єдрпоу | едрпоу | еик | пиб | бсн | бин | γ.ε.μη."));
const isTitled = (said: string): boolean => {
  const bare = bareText(fold1to1(said));
  return [W.LABELS, FIRM_NUMBER].some((w) => w.at(bare)?.start === 0) && W.ADDRESS.at(bare)?.start !== 0;
};

function piecesOf(line: DocLine, from = 0): Piece[] {
  const { text, folded, other } = line;
  const places = (other ? STREET.in(other) : []).map((p) => placeIn(other!, p.start, p.end)).filter((p) => isPlace(text, p.start, p.end));
  const capitals = other?.script === "cyrl" || other?.script === "grek";
  return [...text.slice(from).matchAll(/[^,،;·|\t]+/g)].flatMap((m) => {
    const said = m[0].trim();
    if (!said) return [];
    const start = from + m.index + m[0].indexOf(said);
    const end = start + said.length;
    const number = /\d/.test(folded.slice(start, end));
    const count = said.split(/\s+/).length;
    // "ИНН 0000000000, 000000, г. Примерск": a title with its value is none of it.
    const short = count <= (number ? 3 : 2) && (!capitals || /^[«"]?[\p{Lu}\d]/u.test(said)) && !/[:_]|\d[./]\d{1,2}[./]\d{2,4}/.test(folded.slice(start, end)) && !isLabelText(said) && !isTitled(said);
    return [{ start, end, places: places.filter((p) => p.start >= start && p.end <= end), short, number }];
  });
}

const wordsIn = (text: string): number => text.trim().split(/\s+/).length;
/** The last of the pieces that go with the one at `i`: all with such a word, and three without at most. */
function lastOf(pieces: readonly Piece[], i: number): number {
  for (let loose = 0; i + 1 < pieces.length && (pieces[i + 1]!.places.length > 0 || (pieces[i + 1]!.short && loose < 3)); i++) loose = pieces[i + 1]!.places.length ? 0 : loose + 1;
  return i;
}
/** Where an address that begins at `start` ends within its last piece. */
function endOf(ctx: Ctx, { text, other }: DocLine, start: number, last: Piece): number {
  const behind = last.places.at(-1)?.end ?? last.end;
  let { end } = last;
  if (wordsIn(text.slice(behind, end)) > 4) end = behind + /^[.\s]*(?:\S+\s*){0,3}/.exec(text.slice(behind, end))![0].trimEnd().length;
  const stops = [
    // "кв. 9. Орендна плата …", "الجيزة (طرف أول)", "14 ถนนตัวอย่าง ซึ่งต่อไปใน…"
    ...[...text.matchAll(/(?:\d|\p{L}{3})(\.)\s+(?=\p{Lu})|\s\(|\s(?=ซึ่ง|โดย)/gu)].map((m) => m.index + Math.max(0, m[0].indexOf("."))).filter((n) => n >= behind),
    // "г. Примерск 15 января 2027 г.", "อำเภอเมือง โทร. 02-…"
    ...datesIn(ctx, text).map((d) => d.start).filter((n) => n >= behind),
    ...(other ? W.PHONE.in(other).map((p) => placeIn(other, p.start, p.end).start).filter((n) => n > start) : []),
  ];
  return start + text.slice(start, Math.min(end, ...stops)).trimEnd().length;
}

interface Address extends Span {
  /** Two such words, or one and a number: nothing else looks like that. */
  sure: boolean;
  /** It begins with the line, and it ends with it. */
  first: boolean;
  last: boolean;
}

/** "г. Примерск, ул. Образцовая, д. 12, кв. 5", "99/9 หมู่ 4 ตำบลตัวอย่าง", "الشقة رقم ٤ بالعقار رقم ٧ شارع الزهور، الدقي، الجيزة". */
function addressesIn(ctx: Ctx, line: DocLine): Address[] {
  const { text, folded, other } = line;
  const pieces = piecesOf(line);
  const situated = other ? SITUATED.in(other).map((p) => placeIn(other, p.start, p.end).end) : [];
  const out: Address[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i]!;
    if (!piece.places.length) continue;
    let a = i;
    const at = piece.places[0]!.start;
    const title = situated.filter((n) => n > piece.start && n <= at).at(-1);
    let start = piece.start;
    if (title !== undefined) start = title + /^[\s:]*/.exec(text.slice(title))![0].length;
    // In a sentence it begins with the first of its words, or with the number or the name in front of it ("Садовая улица").
    else if (wordsIn(text.slice(start, at)) > 2 || text.slice(start, at).includes(":")) start = at - /(?:(?:บ้านเลขที่\s*)?\d[\d/-]*,?\s+|\p{Lu}[\p{L}-]+\s+)?$/u.exec(text.slice(start, at))![0].length;
    else {
      // A code or the number of the house in front of it, and one word: the town.
      const oneWord = (p: Piece): boolean => !text.slice(p.start, p.end).includes(" ");
      while (a > 0 && pieces[a - 1]!.short && i - a < 2 && (pieces[a - 1]!.number || oneWord(pieces[a - 1]!) || (pieces[a - 2]?.short && pieces[a - 2]!.number))) a--;
      start = pieces[a]!.start;
      // "8. ПРИМЕРСКАЯ ОБЛ.": the number of the line.
      if (start <= 2) start += /^\d{1,2}[.)]\s+(?=\p{L})/u.exec(text.slice(start))?.[0].length ?? 0;
    }
    const b = lastOf(pieces, i);
    const end = endOf(ctx, line, start, pieces[b]!);
    const places = pieces.slice(a, b + 1).flatMap((p) => p.places);
    // Thai has no spaces: "อาคาร" is a building in any sentence, so the number has to stand right beside it.
    const numbered = other?.script === "thai" ? places.some((p) => /\d\s*$/.test(folded.slice(0, p.start)) || /^\s*(?:(?!\S*วัน)\S{1,14}\s)?\d/.test(folded.slice(p.end))) : /\d/.test(folded.slice(start, end));
    // "РАЧУН бр. 117/2026": a "No." alone is no house.
    const real = places.some((p) => !/^бр/i.test(text.slice(p.start, p.end)));
    out.push({ line, start, end, sure: real && (places.length > 1 || numbered), first: a === 0 && start <= 4, last: end >= text.trimEnd().length - 1 });
    i = b;
  }
  return out;
}

/** What stands behind a title for one, as long as it looks like one: "Адреса и подписи сторон" does not, and "المدينة" is the next empty box. */
function addressBehind(ctx: Ctx, title: Span, { line, start }: Span): Span | undefined {
  const { text, other } = line;
  const pieces = piecesOf(line, start);
  const [first] = pieces;
  if (!first || /^\s*[,،;.]/.test(text.slice(start)) || (other && GOES_ON[other.script]?.at(bareText(fold1to1(text.slice(start))))?.start === 0)) return undefined;
  const said = text.slice(first.start, first.end);
  if (pieces.length === 1 && first.places.length === 1 && first.places[0]!.end - first.places[0]!.start >= said.length) return undefined;
  // "आदर्श अपार्टमेंट निवासी समिति": a club of residents.
  if (!first.places.length && !first.number && isNobody(said)) return undefined;
  const named = W.ADDRESS.test(bareText(fold1to1(title.line.text.slice(title.start, title.end))));
  if (!first.places.length && !first.short && !(named && wordsIn(said) <= 5 && (!/\p{Lu}|\p{Ll}/u.test(said) || /^[\p{Lu}\d]/u.test(said)) && !isTitled(said))) return undefined;
  return { line, start: first.start, end: endOf(ctx, line, first.start, pieces[lastOf(pieces, 0)]!) };
}

/** All of them, also those that go on in the line below. */
function addresses(ctx: Ctx): Span[] {
  const out: Span[] = [];
  const found = new Map(ctx.body.map((line) => [line, addressesIn(ctx, line)]));
  // A card: there the lines of an address follow each other without a comma.
  const isCard = birthDays(ctx).size > 0 || ctx.body.some((l) => shapedIn(ctx, westernDigits(l.text)).length > 0);
  /** Behind a comma, a "д." without its number, and in Russian and Greek behind the code of the town. */
  const unfinished = (line: DocLine): boolean => /[,،-]\s*$/.test(line.text) || (/\d{3}\s?\d{2,3}\s*$/.test(line.folded) && /cyrl|grek/.test(ctx.script!)) || piecesOf(line).at(-1)?.places.at(-1)?.end === line.text.trimEnd().length && /\.\s*$/.test(line.text);
  const onward = (line: DocLine): void => {
    const [next] = linesBelow(ctx.body, line, 1);
    // What is written in capitals below an address that is not is the title of the paper.
    if (!next || /[:_]/.test(next.text) || (SHOUTS.test(next.text) && /\p{L}{4}/u.test(next.text) && !SHOUTS.test(line.text)) || nextLabelAt(next.text) >= 0 || isLabelText(next.text) || datesIn(ctx, next.text).length) return;
    const more = found.get(next)!.find((x) => x.first);
    const [piece] = piecesOf(next);
    if (more) out.push(more);
    // "ул. Садовая," / "Примерск", and on a card "٧ شارع الزهور" / "الدقي - الجيزة".
    else if (piece && ((unfinished(line) && piece.short) || (isCard && next.other && !/\d/.test(next.folded) && next.text.split(/\s+/).length <= 4 && !isNobody(next.text)))) out.push({ line: next, start: piece.start, end: piece.short ? piece.end : next.text.length });
  };
  for (const line of ctx.body) {
    for (const x of found.get(line)!) {
      // "नमूना जिला अस्पताल" is a hospital, though its street stands in the line below.
      const below = x.last && !x.sure && ![W.FIRM, W.ORG, W.CLINIC].some((w) => w.test(line.other)) ? linesBelow(ctx.body, line, 1).flatMap((l) => found.get(l)!.filter((y) => y.first)) : [];
      if (!x.sure && !below.length) continue;
      out.push(x);
      if (x.last) onward(line);
    }
    // "Марија Јовановић, Липова 3, 00000 Примерград", "Ελιάς 14, 000 00 Πάτρα": without any of the words, but a house has a number and a town a code.
    if (line.other?.script === "cyrl" || line.other?.script === "grek") for (const m of line.text.matchAll(/(?<=^|[,:]\s*)\p{Lu}[\p{L}.-]+(?:\s+[\p{L}.-]+)?\s+\d{1,4}(?:[/-]\d+)?\p{L}?,?\s+(?:\d{3}\s?\d{2}\s+)?\p{Lu}\p{L}{2,}(?:[ -]\p{Lu}\p{L}+)?/gu)) if (/\d{3}\s?\d{2}\s/.test(m[0]) || peopleIn(line).some(([, end]) => end <= m.index && m.index - end <= 3)) out.push({ line, start: m.index, end: m.index + m[0].length });
  }
  for (const f of labeled(ctx, ADDRESSES, textParser({ max: 160 }), { below: 1 })) {
    const x = addressBehind(ctx, f.spans[0]!, f.spans.at(-1)!);
    if (!x) continue;
    out.push(x);
    if (x.end >= x.line.text.trimEnd().length - 1) onward(x.line);
  }
  return out;
}

const contextOf = (pages: OcrPage[], opts: { region?: RegionCode; now?: Date }): Ctx | undefined => {
  if (!pages.some((p) => hasOtherLetters(p.text || p.lines.map((l) => l.text).join("\n")))) return undefined;
  const ctx = makeCtx({ pages, ...opts });
  return ctx.script ? ctx : undefined;
};

/** What `../private.ts` has no words for, on a paper in one of these scripts. */
export function privateInScripts(pages: OcrPage[], opts: { region?: RegionCode; now?: Date; names?: readonly string[] } = {}): PrivateSpan[] {
  const ctx = contextOf(pages, opts);
  return ctx ? spansOf(ctx, opts.names ?? []) : [];
}

/** The people a text in one of these scripts names, each once. */
export function namesInScripts(text: string): string[] {
  // In a row of Arabic the title is the last cell, and without boxes a value is looked for behind its title.
  const rows = scriptOfWord(text) === "arab" ? text.split("\n").map((row) => row.split("\t").reverse().join("\t")).join("\n") : text;
  const ctx = contextOf([{ page: 1, text: rows, lines: [] }], {});
  const out: Span[] = [];
  // Behind a title stands the name alone: "رضا احمدی" out of "موجر: رضا احمدی فرزند حسن".
  for (const s of ctx ? people(ctx) : []) if (!out.some((o) => o.line === s.line && o.start < s.end && s.start < o.end)) out.push(s);
  out.sort((a, b) => a.line.seq - b.line.seq || a.start - b.start);
  return [...new Set(out.map((s) => cleanName(s.line.text.slice(s.start, s.end))))];
}

/** A firm or the title of a paper, which stands among the names of a document as well. */
export const isNoPerson = (name: string): boolean => hasOtherLetters(name) && (scriptOfWord(name) !== "thai" || !isPersonName(name)) && [W.COMPANY, W.FIRM, W.ORG, W.CLINIC, W.PAPER].some((w) => w.test(bareText(fold1to1(name))));
