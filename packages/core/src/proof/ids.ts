/** Check digits that `pii.ts` does not have yet, and the search for numbers whose check digit is wrong. */
import { isValidCnResidentId, isValidIban, isValidTwNationalId, luhnValid, cardBrand } from "../pii.ts";
import { toHalfWidth } from "../util/text.ts";
import { each } from "./pages.ts";

/** Taiwan business number (統一編號), with the rule of April 2023 (divisible by 5). */
export function isValidTwBusinessId(id: string): boolean {
  const s = id.replace(/[\s-]/g, "");
  if (!/^\d{8}$/.test(s) || s === "00000000") return false;
  const w = [1, 2, 1, 2, 1, 2, 4, 1];
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    const p = (s.charCodeAt(i) - 48) * w[i]!;
    sum += Math.floor(p / 10) + (p % 10);
  }
  // With a 7 in seventh place 7 × 4 = 28 → 10 counts as 1 or 0.
  return sum % 5 === 0 || (s[6] === "7" && (sum + 1) % 5 === 0);
}

const CREDIT = "0123456789ABCDEFGHJKLMNPQRTUWXY";
/** 统一社会信用代码 (GB 32100-2015), 18 characters. */
export function isValidCnCreditCode(code: string): boolean {
  const s = code.replace(/\s/g, "").toUpperCase();
  if (!/^[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}$/.test(s)) return false;
  let sum = 0;
  let w = 1;
  for (let i = 0; i < 17; i++) {
    sum += CREDIT.indexOf(s[i]!) * w;
    w = (w * 3) % 31;
  }
  return CREDIT[(31 - (sum % 31)) % 31] === s[17];
}

/** ISBN-10 or ISBN-13, dashes and spaces allowed. */
export function isValidIsbn(isbn: string): boolean {
  const s = isbn.replace(/[\s-‐‑–]/g, "").toUpperCase();
  if (/^\d{9}[\dX]$/.test(s)) {
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += (s[i] === "X" ? 10 : s.charCodeAt(i) - 48) * (10 - i);
    return sum % 11 === 0;
  }
  if (/^97[89]\d{10}$/.test(s)) {
    let sum = 0;
    for (let i = 0; i < 13; i++) sum += (s.charCodeAt(i) - 48) * (i % 2 ? 3 : 1);
    return sum % 10 === 0;
  }
  return false;
}

export type IdKind = "tw_id" | "cn_id" | "tw_business" | "cn_credit" | "iban" | "card" | "isbn";

export interface BadId {
  kind: IdKind;
  start: number;
  end: number;
  /** The valid number that differs in one easily misread character, when there is just one. */
  options: string[];
}

const LOOKALIKE: Record<string, string> = {
  "0": "OQD689", O: "0", Q: "0", D: "0", "1": "I7L4", I: "1", L: "1", "2": "Z7", Z: "2", "3": "85", "4": "9A1", A: "4", "5": "S63", S: "5", "6": "0G58", G: "6", "7": "12T9", T: "7", "8": "B360", B: "8", "9": "4g07",
};

function near(s: string, ok: (x: string) => boolean): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    for (const c of LOOKALIKE[s[i]!.toUpperCase()] ?? "") {
      const v = s.slice(0, i) + c.toUpperCase() + s.slice(i + 1);
      if (ok(v) && !out.includes(v)) out.push(v);
    }
  }
  // Several candidates: naming one would be guessing at somebody's ID.
  return out.length === 1 ? out : [];
}

/** Numbers that say what they are (by a label or their form) and fail their own check. */
export function findBadIds(text: string): BadId[] {
  const h = toHalfWidth(text);
  const out: BadId[] = [];
  const push = (kind: IdKind, start: number, raw: string, ok: (x: string) => boolean): void => {
    if (out.some((o) => start < o.end && o.start < start + raw.length)) return;
    out.push({ kind, start, end: start + raw.length, options: near(raw, ok) });
  };
  const alnum = (i: number): boolean => /[A-Za-z0-9]/.test(h[i] ?? "");

  // 18 characters with a birth date in the middle can hardly be anything else.
  each(/\d{6}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]/g, h, (m) => {
    if (alnum(m.index - 1) || alnum(m.index + 18)) return;
    const ok = (x: string): boolean => /^\d{17}[\dX]$/i.test(x) && isValidCnResidentId(x);
    if (!ok(m[0]) && /^(?:[1-6]\d|71|8[1-3])/.test(m[0])) push("cn_id", m.index, m[0], ok);
  });
  each(/(?:統一社會信用代碼|统一社会信用代码|社会信用代码|纳税人识别号|納稅人識別號|信用代码|税号)\s*[:]?\s*([0-9A-Za-z]{18})(?![0-9A-Za-z])/g, h, (m) => {
    if (!isValidCnCreditCode(m[1]!)) push("cn_credit", m.index + m[0].length - 18, m[1]!, isValidCnCreditCode);
  });
  each(/(?:身[分份][證证](?:字?[號号]碼?码?|统一编号|統一編號)?|(?:national\s+)?id\s*(?:no|number|card)?)\s*[.:#]?\s*([A-Za-z][1289]\d{8})(?!\d)/gi, h, (m) => {
    if (!isValidTwNationalId(m[1]!)) push("tw_id", m.index + m[0].length - 10, m[1]!, isValidTwNationalId);
  });
  each(/(?:(?:公司|營利事業)?統一編號|統編|買方|賣方|tax\s*id|ubn|gui\s*(?:no|number))\s*[.:#]?\s*(\d{8})(?!\d)/gi, h, (m) => {
    if (!isValidTwBusinessId(m[1]!)) push("tw_business", m.index + m[0].length - 8, m[1]!, isValidTwBusinessId);
  });
  each(/iban\s*[.:#]?\s*([A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){10,30})/gi, h, (m) => {
    const raw = m[1]!;
    // The run may have swallowed the next word ("… 32 BIC"): any valid beginning will do.
    for (let e = raw.length; e >= 15; e--) if (isValidIban(raw.slice(0, e))) return;
    const groups = raw.split(" ");
    while (groups.length > 1 && !/\d/.test(groups[groups.length - 1]!)) groups.pop();
    push("iban", m.index + m[0].length - raw.length, groups.join(" "), isValidIban);
  });
  each(/\d{4}([ -])\d{4}\1\d{4}\1\d{4}(?!\d)/g, h, (m) => {
    const ok = (x: string): boolean => /^[\d -]+$/.test(x) && luhnValid(x.replace(/\D/g, ""));
    if (!alnum(m.index - 1) && cardBrand(m[0].replace(/\D/g, "")) && !ok(m[0])) push("card", m.index, m[0], ok);
  });
  each(/(?:信用卡(?:卡?[號号]碼?码?)?|銀行卡[號号]?|银行卡[号]?|卡[號号]|card\s*(?:no|number)?)\s*[.:#]?\s*(\d{13,19})(?!\d)/gi, h, (m) => {
    if (cardBrand(m[1]!) && !luhnValid(m[1]!)) push("card", m.index + m[0].length - m[1]!.length, m[1]!, luhnOnly);
  });
  each(/isbn(?:-?1[03])?\s*[.:#]?\s*((?:97[89][- ]?)?\d(?:[- ]?\d){8}[- ]?[\dXx]|\d(?:[- ]?\d){12})(?![\d])/gi, h, (m) => {
    if (!isValidIsbn(m[1]!)) push("isbn", m.index + m[0].length - m[1]!.length, m[1]!, isValidIsbn);
  });
  return out.sort((a, b) => a.start - b.start);
}

const luhnOnly = (x: string): boolean => /^\d+$/.test(x) && luhnValid(x);
