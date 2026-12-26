/**
 * Sensitivity defaults (§9.1) and personal-data detection for redaction suggestions (§8.4).
 * Every detector that has a checksum validates it (CN resident ID mod 11-2, TW national ID,
 * Luhn for cards, IBAN mod 97, US SSN invalid ranges); contextual detectors (passport numbers,
 * bank accounts, bare phone numbers) require a nearby label. For blacking out: `private.ts`.
 */
import { SENSITIVE_DOCUMENT_TYPES, type DocumentType, type RegionCode, type Sensitivity } from "@freedomscan/schema";
import type { OcrPage, PiiKind, PiiMatch } from "./types.ts";
import { boxForPageRange, pageText, toDocLines } from "./util/ocr.ts";
import { fold1to1, toHalfWidth } from "./util/text.ts";
import { findDates, isValidYmd } from "./util/dates.ts";
import { findMrz } from "./mrz.ts";

// ---------------------------------------------------------------------------
// Sensitivity
// ---------------------------------------------------------------------------

/**
 * "sensitive" for IDs, passports, licences, tax forms, medical records, bank statements, insurance
 * cards and policies (§6 lists insurance; the schema set lacks insurance_policy), or when the
 * folder is sensitive.
 */
export function defaultSensitivity(type: DocumentType, folderSensitive?: boolean): Sensitivity {
  if (folderSensitive) return "sensitive";
  if (SENSITIVE_DOCUMENT_TYPES.has(type) || type === "insurance_policy") return "sensitive";
  return "normal";
}

/**
 * "A123456789" → "•••••6789": keeps the last `visible` characters (never more than half of the
 * value) and shows at most 5 bullets so the mask does not reveal the length. Spaces, dashes,
 * dots and slashes are ignored.
 */
export function maskValue(value: string, visible = 4): string {
  const chars = Array.from(String(value).replace(/[\s\-–—./]/g, ""));
  if (chars.length === 0) return "";
  const keep = Math.max(0, Math.min(Math.floor(visible), Math.floor(chars.length / 2)));
  const bullets = Math.max(1, Math.min(chars.length - keep, 5));
  return "•".repeat(bullets) + chars.slice(chars.length - keep).join("");
}

// ---------------------------------------------------------------------------
// Validators
// ---------------------------------------------------------------------------

export function luhnValid(digits: string): boolean {
  if (!/^\d{2,}$/.test(digits)) return false;
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

/** Card network from the IIN prefix and length, or null. */
export function cardBrand(digits: string): string | null {
  const n = digits.length;
  const p2 = +digits.slice(0, 2);
  const p3 = +digits.slice(0, 3);
  const p4 = +digits.slice(0, 4);
  const p6 = +digits.slice(0, 6);
  if (digits[0] === "4" && (n === 13 || n === 16 || n === 19)) return "visa";
  if (((p2 >= 51 && p2 <= 55) || (p4 >= 2221 && p4 <= 2720)) && n === 16) return "mastercard";
  if ((p2 === 34 || p2 === 37) && n === 15) return "amex";
  if ((p4 === 6011 || p2 === 65 || (p3 >= 644 && p3 <= 649) || (p6 >= 622126 && p6 <= 622925)) && n >= 16 && n <= 19) return "discover";
  if (p4 >= 3528 && p4 <= 3589 && n >= 16 && n <= 19) return "jcb";
  if (p2 === 62 && n >= 16 && n <= 19) return "unionpay";
  if ((p2 === 36 || p2 === 38 || p2 === 39 || (p3 >= 300 && p3 <= 305) || p3 === 309) && n >= 14 && n <= 19) return "diners";
  if ((p2 === 50 || (p2 >= 56 && p2 <= 69)) && n >= 12 && n <= 19) return "maestro";
  return null;
}

const CN_ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const CN_ID_CHECK = "10X98765432";
const CN_PROVINCES = new Set([11, 12, 13, 14, 15, 21, 22, 23, 31, 32, 33, 34, 35, 36, 37, 41, 42, 43, 44, 45, 46, 50, 51, 52, 53, 54, 61, 62, 63, 64, 65, 71, 81, 82, 83, 91]);

/** GB 11643-1999 18-character resident identity number (region code, birth date, mod 11-2 check). */
export function isValidCnResidentId(id: string, now: Date = new Date()): boolean {
  const s = id.replace(/\s/g, "").toUpperCase();
  if (!/^\d{17}[\dX]$/.test(s)) return false;
  if (!CN_PROVINCES.has(+s.slice(0, 2))) return false;
  const y = +s.slice(6, 10);
  const m = +s.slice(10, 12);
  const d = +s.slice(12, 14);
  if (!isValidYmd(y, m, d) || y < 1890 || y > now.getUTCFullYear()) return false;
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += (s.charCodeAt(i) - 48) * CN_ID_WEIGHTS[i]!;
  return CN_ID_CHECK[sum % 11] === s[17];
}

/** Birth date and sex encoded in a valid CN resident ID. */
export function cnResidentIdInfo(id: string): { birthDate: string; sex: "M" | "F" } | null {
  const s = id.replace(/\s/g, "").toUpperCase();
  if (!isValidCnResidentId(s)) return null;
  return {
    birthDate: `${s.slice(6, 10)}-${s.slice(10, 12)}-${s.slice(12, 14)}`,
    sex: (s.charCodeAt(16) - 48) % 2 === 1 ? "M" : "F",
  };
}

const TW_LETTERS: Record<string, number> = {
  A: 10, B: 11, C: 12, D: 13, E: 14, F: 15, G: 16, H: 17, I: 34, J: 18, K: 19, L: 20, M: 21,
  N: 22, O: 35, P: 23, Q: 24, R: 25, S: 26, T: 27, U: 28, V: 29, W: 32, X: 30, Y: 31, Z: 33,
};

/** Taiwan national ID (and the 2021 resident-certificate format with 8/9 as second digit). */
export function isValidTwNationalId(id: string): boolean {
  const s = id.trim().toUpperCase();
  if (!/^[A-Z][1289]\d{8}$/.test(s)) return false;
  const n = TW_LETTERS[s[0]!]!;
  let sum = Math.floor(n / 10) + (n % 10) * 9;
  for (let i = 1; i <= 8; i++) sum += (s.charCodeAt(i) - 48) * (9 - i);
  sum += s.charCodeAt(9) - 48;
  return sum % 10 === 0;
}

/** Hong Kong identity card, Z683365(5): one or two letters, six digits and a check digit in brackets. */
export function isValidHkId(id: string): boolean {
  const m = /^([A-Z]{1,2})(\d{6})\(?([0-9A])\)?$/.exec(id.replace(/\s/g, "").toUpperCase());
  if (!m) return false;
  const letters = m[1]!.padStart(2, " ");
  const values = [...letters].map((c) => (c === " " ? 36 : c.charCodeAt(0) - 55)).concat([...m[2]!].map(Number), m[3] === "A" ? 10 : +m[3]!);
  return values.reduce((sum, v, i) => sum + v * (9 - i), 0) % 11 === 0;
}

/** Sex encoded in a TW national ID (second digit 1 = male, 2 = female). */
export function twNationalIdSex(id: string): "M" | "F" | null {
  if (!isValidTwNationalId(id)) return null;
  const d = id.trim()[1];
  return d === "1" ? "M" : d === "2" ? "F" : null;
}

const IBAN_LENGTHS: Record<string, number> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24,
  DE: 22, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28,
  HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20,
  LV: 21, MC: 27, MD: 24, ME: 22, MK: 19, MR: 27, MT: 31, MU: 30, NL: 18, NO: 15, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29,
  RO: 24, RS: 22, SA: 24, SC: 31, SE: 24, SI: 19, SK: 24, SM: 27, ST: 25, SV: 28, TL: 23, TN: 24, TR: 26, UA: 29, VA: 22,
  VG: 24, XK: 20,
};

export function isValidIban(iban: string): boolean {
  const s = iban.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  const expected = IBAN_LENGTHS[s.slice(0, 2)];
  if (expected !== undefined && s.length !== expected) return false;
  const rearranged = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const v = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + (d.charCodeAt(0) - 48)) % 97;
  }
  return rem === 1;
}

/** US SSN structural validity (area ≠ 000/666/9xx, group ≠ 00, serial ≠ 0000, not famous samples). */
export function isValidUsSsn(ssn: string): boolean {
  const d = ssn.replace(/[\s-]/g, "");
  if (!/^\d{9}$/.test(d)) return false;
  const area = +d.slice(0, 3);
  const group = +d.slice(3, 5);
  const serial = +d.slice(5);
  if (area === 0 || area === 666 || area >= 900 || group === 0 || serial === 0) return false;
  if (d === "078051120" || d === "219099999" || d === "123456789") return false;
  return true;
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

interface Candidate {
  kind: PiiKind;
  start: number;
  end: number;
  priority: number;
}

const isDigitAt = (s: string, i: number): boolean => i >= 0 && i < s.length && s.charCodeAt(i) >= 48 && s.charCodeAt(i) <= 57;
const isAlnumAt = (s: string, i: number): boolean => i >= 0 && i < s.length && /[A-Za-z0-9]/.test(s[i]!);

function scan(re: RegExp, s: string, fn: (m: RegExpExecArray) => void): void {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  let m: RegExpExecArray | null;
  while ((m = g.exec(s))) {
    fn(m);
    if (m[0].length === 0) g.lastIndex++;
  }
}

/** Like scan(), but only for label matches that start a word (so "hotel" is not "tel"). */
function scanLabel(re: RegExp, folded: string, fn: (m: RegExpExecArray) => void): void {
  scan(re, folded, (m) => {
    if (m.index > 0 && /[a-z]/.test(folded[m.index - 1]!)) return;
    fn(m);
  });
}

const PASSPORT_LABEL =
  /(?:passport\s*(?:no|number|nr|#)?\.?|護照號碼|护照号码|護照號|护照号|旅券番号|여권\s*번호|n[o°º]\.?\s*(?:de\s+)?pasaporte|numero\s+de\s+pasaporte|n[o°º]\s*(?:du\s+)?passeport|numero\s+de\s+passeport|reisepass(?:nummer|-nr\.?)?|pass-?nr\.?|passnummer|numero\s+(?:di\s+|del\s+)?passaporto|numero\s+do\s+passaporte)\s*[:：#.]?\s*/g;
const ACCOUNT_LABEL =
  /(?:account\s*(?:no|number|#)\.?|acct\.?\s*(?:no|#)?\.?|a\/c\s*(?:no)?\.?|帳號|账号|帐号|銀行帳戶|银行账户|收款帳號|口座番号|계좌\s*번호|numero\s+de\s+cuenta|n[o°º]\s*de\s+cuenta|numero\s+de\s+compte|kontonummer|konto-?nr\.?|numero\s+di\s+conto|numero\s+da\s+conta)\s*[:：#.]?\s*/g;
const SSN_LABEL = /(?:ssn|social\s+security(?:\s+(?:no|number|#))?|soc\.?\s*sec\.?)\s*[:：#.]?\s*/g;
const PHONE_LABEL =
  /(?:tel|phone|mobile|cell|fax|電話|电话|手機|手机|携帯|전화|휴대폰|telefono|telephone|telefon|telefone|celular|portable|handy|☎)\.?\s*[:：#.]?\s*/g;

const CARD_LABEL = /(?:信用卡|金融卡|銀行卡|银行卡|簽帳卡)?(?:卡號|卡号)|(?:credit\s+|debit\s+)?card\s*(?:no|number|#)\.?/g;

/** Year, month and day inside a CN resident ID that could be a birthday. */
function hasBirthday(id: string, now: Date): boolean {
  const s = id.replace(/\s/g, "");
  const y = +s.slice(6, 10);
  return y >= 1890 && y <= now.getUTCFullYear() && isValidYmd(y, +s.slice(10, 12), +s.slice(12, 14));
}

function detectInText(text: string, opts: { region?: RegionCode; now: Date; loose?: boolean }): Candidate[] {
  const h = toHalfWidth(text);
  const f = fold1to1(h);
  const out: Candidate[] = [];
  const add = (kind: PiiKind, start: number, end: number, priority: number): void => {
    out.push({ kind, start, end, priority });
  };

  // CN resident ID: 18 chars, optional spaces between the 6-8-4 groups.
  scan(/\d{6}\s?\d{8}\s?\d{3}[\dXx]/g, h, (m) => {
    if (isDigitAt(h, m.index - 1) || isAlnumAt(h, m.index + m[0].length)) return;
    if (isValidCnResidentId(m[0], opts.now) || (opts.loose && hasBirthday(m[0], opts.now))) add("cn_resident_id", m.index, m.index + m[0].length, 1);
  });

  // Payment cards: 13–19 digits, optionally grouped by spaces or dashes.
  scan(/\d(?:[ -]?\d){12,18}/g, h, (m) => {
    if (isDigitAt(h, m.index - 1) || isDigitAt(h, m.index + m[0].length)) return;
    let raw = m[0];
    // Trim a trailing separator group that pulled in an unrelated number.
    const digits = raw.replace(/[ -]/g, "");
    const seps = raw.match(/[ -]/g) ?? [];
    if (seps.length && new Set(seps).size > 1) return;
    if (luhnValid(digits) && cardBrand(digits)) {
      add("credit_card", m.index, m.index + raw.length, 2);
      return;
    }
    // In groups like on the card, or announced as one: a digit was misread.
    if (opts.loose && (/^\d{4}([ -])\d{4}\1\d{4}\1\d{4}(?:\1\d{1,3})?$/.test(raw) || new RegExp(`(?:${CARD_LABEL.source})\\s*[:：#.]?\\s*$`).test(f.slice(Math.max(0, m.index - 24), m.index)))) {
      add("credit_card", m.index, m.index + raw.length, 2.5);
      return;
    }
    // The run may include a following number; try the 16/15-digit prefix.
    for (const len of [16, 15]) {
      if (digits.length > len) {
        let count = 0;
        let i = 0;
        for (; i < raw.length && count < len; i++) if (/\d/.test(raw[i]!)) count++;
        const sub = raw.slice(0, i);
        const d = sub.replace(/[ -]/g, "");
        if (luhnValid(d) && cardBrand(d) && !isDigitAt(raw, i)) {
          raw = sub;
          add("credit_card", m.index, m.index + raw.length, 2);
          return;
        }
      }
    }
  });

  // IBAN: country + check digits, then exactly the country's length of alphanumerics.
  scan(/[A-Z]{2}\d{2}/g, h, (m) => {
    if (isAlnumAt(h, m.index - 1)) return;
    const country = m[0].slice(0, 2);
    const want = IBAN_LENGTHS[country];
    if (!want) return;
    let i = m.index + 4;
    let n = 4;
    let lastSpace = false;
    while (i < h.length && n < want) {
      const c = h[i]!;
      if (/[A-Za-z0-9]/.test(c)) {
        n++;
        lastSpace = false;
      } else if (c === " " && !lastSpace) lastSpace = true;
      else break;
      i++;
    }
    if (n !== want || isAlnumAt(h, i)) return;
    const raw = h.slice(m.index, i);
    if (isValidIban(raw) || opts.loose) add("iban", m.index, i, 3);
  });

  // US SSN: 123-45-6789 / 123 45 6789 (same separator), or 9 digits right after an SSN label.
  scan(/(\d{3})([- ])(\d{2})\2(\d{4})/g, h, (m) => {
    if (isDigitAt(h, m.index - 1) || isDigitAt(h, m.index + m[0].length)) return;
    if (m.index > 0 && h[m.index - 1] === "-" && isDigitAt(h, m.index - 2)) return;
    if (h[m.index + m[0].length] === "-" && isDigitAt(h, m.index + m[0].length + 1)) return;
    if (m[2] === " " && opts.region !== "intl-us" && !/(ssn|social security)/.test(f.slice(Math.max(0, m.index - 30), m.index))) return;
    if (isValidUsSsn(m[0]) || opts.loose) add("us_ssn", m.index, m.index + m[0].length, 4);
  });
  scanLabel(SSN_LABEL, f, (m) => {
    const at = m.index + m[0].length;
    const mm = /^\d{9}(?!\d)/.exec(h.slice(at));
    if (mm && (isValidUsSsn(mm[0]) || opts.loose)) add("us_ssn", at, at + 9, 4);
  });

  // TW national ID.
  scan(/[A-Z][1289]\d{8}/g, h, (m) => {
    if (isAlnumAt(h, m.index - 1) || isAlnumAt(h, m.index + m[0].length)) return;
    if (isValidTwNationalId(m[0]) || opts.loose) add("tw_national_id", m.index, m.index + 10, 5);
  });

  // Passport numbers after a label.
  scanLabel(PASSPORT_LABEL, f, (m) => {
    const at = m.index + m[0].length;
    // ICAO document numbers: up to 9 alphanumerics, mostly digits ("L898902C3", "E12345678", "G1234 5678").
    const mm = /^([A-Z0-9]{1,3}[ -]?[A-Z0-9]{3,9})(?![A-Za-z0-9])/.exec(h.slice(at));
    const compact = mm ? mm[1]!.replace(/[ -]/g, "") : "";
    if (mm && compact.length >= 6 && compact.length <= 10 && (compact.match(/\d/g) ?? []).length >= 5) add("passport_number", at, at + mm[1]!.length, 6);
  });

  // E-mail.
  scan(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, h, (m) => {
    add("email", m.index, m.index + m[0].length, 7);
  });

  // Phones.
  const phoneDigits = (s: string): number => s.replace(/\D/g, "").length;
  const addPhone = (start: number, end: number): void => {
    let e = end;
    while (e > start && /[\s.-]/.test(h[e - 1]!)) e--;
    const n = phoneDigits(h.slice(start, e));
    if (n >= 7 && n <= 15) add("phone", start, e, 8);
  };
  scan(/\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?\d{1,4}(?:[\s.-]?\d{2,4}){1,4}/g, h, (m) => {
    if (isAlnumAt(h, m.index - 1) || isDigitAt(h, m.index + m[0].length)) return;
    addPhone(m.index, m.index + m[0].length);
  });
  scan(/\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/g, h, (m) => {
    if (isDigitAt(h, m.index - 1) || isDigitAt(h, m.index + m[0].length)) return;
    const first = m[0].replace(/\D/g, "")[0];
    if (first === "0" || first === "1") return;
    addPhone(m.index, m.index + m[0].length);
  });
  scan(/1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}/g, h, (m) => {
    if (isDigitAt(h, m.index - 1) || isDigitAt(h, m.index + m[0].length)) return;
    addPhone(m.index, m.index + m[0].length);
  });
  scan(/0\d{1,4}-\d{1,4}-\d{3,4}|09\d{2}[\s-]?\d{3}[\s-]?\d{3}|01[016789]-\d{3,4}-\d{4}/g, h, (m) => {
    if (isDigitAt(h, m.index - 1) || isDigitAt(h, m.index + m[0].length)) return;
    addPhone(m.index, m.index + m[0].length);
  });
  // A line on land without a label: 010-12345678, (02) 2345-6789.
  if (opts.loose)
    scan(/0\d{2,3}-\d{7,8}|\(0\d{1,3}\)\s?\d{3,4}[\s-]?\d{4}/g, h, (m) => {
      if (isDigitAt(h, m.index - 1) || isDigitAt(h, m.index + m[0].length)) return;
      addPhone(m.index, m.index + m[0].length);
    });
  scanLabel(PHONE_LABEL, f, (m) => {
    const at = m.index + m[0].length;
    const mm = /^[+(]?\d[\d\s().-]{5,18}\d/.exec(h.slice(at));
    if (mm) addPhone(at, at + mm[0].length);
  });

  // Bank accounts after a label (masked numbers such as ****1234 are already safe).
  scanLabel(ACCOUNT_LABEL, f, (m) => {
    const at = m.index + m[0].length;
    const mm = /^\d[\d\s-]{4,24}\d/.exec(h.slice(at));
    if (!mm) return;
    // Stop at a double space or the end of the number-ish run.
    const raw = mm[0].split(/\s{2,}/)[0]!;
    const n = raw.replace(/\D/g, "").length;
    if (n >= 6 && n <= 20) add("bank_account", at, at + raw.length, 9);
  });

  // Phone patterns also match dates such as 03-14-2026: drop those.
  const dates = findDates(text, { now: opts.now });
  return out.filter((c) => c.kind !== "phone" || !dates.some((d) => d.start < c.end && c.start < d.end));
}

function resolve(cands: Candidate[]): Candidate[] {
  const sorted = [...cands].sort((a, b) => a.priority - b.priority || b.end - b.start - (a.end - a.start) || a.start - b.start);
  const kept: Candidate[] = [];
  for (const c of sorted) {
    if (kept.some((k) => c.start < k.end && k.start < c.end)) continue;
    kept.push(c);
  }
  return kept.sort((a, b) => a.start - b.start);
}

/**
 * Finds the numbers of people (validates checksums where they exist). `loose` also takes a number
 * whose check digit does not fit when it looks right otherwise: one misread digit is enough for that.
 */
export function detectPii(input: string | OcrPage[], opts: { region?: RegionCode; now?: Date; loose?: boolean } = {}): PiiMatch[] {
  const now = opts.now ?? new Date();
  const pages: OcrPage[] = typeof input === "string" ? [{ page: 1, text: input, lines: [] }] : input;
  const isString = typeof input === "string";
  const docLines = isString ? [] : toDocLines(pages);
  const out: PiiMatch[] = [];
  const mrz = findMrz(pages, { now });
  for (const page of pages) {
    const text = pageText(page);
    const cands = detectInText(text, { region: opts.region, now, loose: opts.loose });
    // Passport/ID numbers read from an MRZ: mark their visible occurrence(s) on this page.
    if (mrz && mrz.documentNumber.length >= 6) {
      let i = text.indexOf(mrz.documentNumber);
      while (i >= 0) {
        cands.push({ kind: "passport_number", start: i, end: i + mrz.documentNumber.length, priority: 6 });
        i = text.indexOf(mrz.documentNumber, i + 1);
      }
    }
    for (const c of resolve(cands)) {
      const m: PiiMatch = { kind: c.kind, text: text.slice(c.start, c.end), start: c.start, end: c.end };
      if (!isString) {
        m.page = page.page;
        const box = boxForPageRange(docLines, page.page, c.start, c.end);
        if (box) m.box = box;
      }
      out.push(m);
    }
  }
  return out;
}

/** Replace detected personal data in `text` with masked values (used for sidecars of sensitive documents). */
export function redactText(text: string, opts: { region?: RegionCode; now?: Date } = {}): string {
  const matches = detectPii(text, opts);
  let out = "";
  let last = 0;
  for (const m of matches) {
    out += text.slice(last, m.start) + maskValue(m.text);
    last = m.end;
  }
  return out + text.slice(last);
}
