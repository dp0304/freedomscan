/**
 * ICAO Doc 9303 machine-readable zones: TD3 (passports, MRV-A visas), TD2 (ID cards, MRV-B visas)
 * and TD1 (ID cards). Tolerates common OCR noise: `«` for `<`, spaces inside lines, O↔0, I↔1, S↔5,
 * B↔8, Z↔2, G↔6 confusions (repaired per field type and verified with the check digits), and
 * lines that are a few fillers too short or too long. Two-digit years: birth dates are placed in
 * the past, expiry dates up to 50 years ahead.
 */
import type { MrzResult, OcrPage } from "./types.ts";
import { toDocLines, sameRow, type DocLine } from "./util/ocr.ts";
import { isValidYmd, toIso } from "./util/dates.ts";
import { toHalfWidth } from "./util/text.ts";

const WEIGHTS = [7, 3, 1];

function charValue(c: string): number {
  if (c === "<") return 0;
  const code = c.charCodeAt(0);
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 90) return code - 55;
  return -1;
}

/** ICAO 9303 check digit (weights 7-3-1, `<` = 0, A = 10 … Z = 35). Returns −1 for invalid input. */
export function mrzCheckDigit(s: string): number {
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    const v = charValue(s[i]!);
    if (v < 0) return -1;
    sum += v * WEIGHTS[i % 3]!;
  }
  return sum % 10;
}

const TO_DIGIT: Record<string, string> = { O: "0", Q: "0", D: "0", U: "0", I: "1", L: "1", Z: "2", S: "5", B: "8", G: "6", T: "7" };
const TO_ALPHA: Record<string, string> = { "0": "O", "1": "I", "5": "S", "8": "B", "2": "Z", "6": "G", "4": "A", "7": "T" };

const toDigits = (s: string): string => s.replace(/[A-Z]/g, (c) => TO_DIGIT[c] ?? c);
const toAlpha = (s: string): string => s.replace(/[0-9]/g, (c) => TO_ALPHA[c] ?? c);

/** Uppercase, `«`/`‹`/`≪` → `<`, drop spaces and anything outside [A-Z0-9<]. */
export function normalizeMrzLine(s: string): string {
  return toHalfWidth(s)
    .toUpperCase()
    .replace(/[«‹≪〈《＜]/g, "<")
    .replace(/[^A-Z0-9<]/g, "");
}

function fit(line: string, len: number): string {
  if (line.length === len) return line;
  if (line.length < len) return line + "<".repeat(len - line.length);
  // Too long: drop surplus fillers from the end first.
  let l = line;
  while (l.length > len && l.endsWith("<")) l = l.slice(0, -1);
  return l.length > len ? l.slice(0, len) : l + "<".repeat(len - l.length);
}

function checkOk(field: string, digit: string): boolean {
  const d = toDigits(digit);
  const expected = mrzCheckDigit(field);
  if (expected < 0) return false;
  return d === "<" ? expected === 0 : d === String(expected);
}

/** Try OCR-confusable substitutions until the check digit matches (≤ 2^8 variants). */
function repairAlnum(field: string, digit: string): { value: string; ok: boolean } {
  if (checkOk(field, digit)) return { value: field, ok: true };
  const swaps: Record<string, string> = { O: "0", "0": "O", I: "1", "1": "I", S: "5", "5": "S", B: "8", "8": "B", Z: "2", "2": "Z", G: "6", "6": "G", D: "0", Q: "0" };
  const positions: number[] = [];
  for (let i = 0; i < field.length && positions.length < 8; i++) if (swaps[field[i]!]) positions.push(i);
  const n = positions.length;
  for (let mask = 1; mask < 1 << n; mask++) {
    const chars = field.split("");
    for (let b = 0; b < n; b++) if (mask & (1 << b)) chars[positions[b]!] = swaps[chars[positions[b]!]!]!;
    const candidate = chars.join("");
    if (checkOk(candidate, digit)) return { value: candidate, ok: true };
  }
  return { value: field, ok: false };
}

function yymmdd(s: string, kind: "birth" | "expiry", now: Date): string | null {
  const d = toDigits(s);
  if (!/^\d{6}$/.test(d)) return null;
  const yy = +d.slice(0, 2);
  const mm = +d.slice(2, 4);
  const dd = +d.slice(4, 6);
  const nowY = now.getUTCFullYear();
  let y: number;
  if (kind === "birth") {
    y = 2000 + yy;
    const iso = isValidYmd(y, mm, dd) ? toIso(y, mm, dd) : null;
    const today = toIso(nowY, now.getUTCMonth() + 1, now.getUTCDate());
    if (y > nowY || (iso !== null && iso > today)) y = 1900 + yy;
  } else {
    y = 2000 + yy;
    if (y > nowY + 50) y = 1900 + yy;
  }
  return isValidYmd(y, mm, dd) ? toIso(y, mm, dd) : null;
}

function parseName(field: string): { surname: string; givenNames: string } {
  let f = toAlpha(field);
  const filler = f.search(/<{3,}/);
  if (filler > 0) {
    // Keep a "<<" separator that is immediately followed by the filler zone ("SURNAME<<<<<").
    f = f.slice(0, filler);
  }
  const sep = f.indexOf("<<");
  const clean = (s: string): string => s.replace(/<+/g, " ").trim();
  if (sep < 0) return { surname: clean(f), givenNames: "" };
  return { surname: clean(f.slice(0, sep)), givenNames: clean(f.slice(sep + 2)) };
}

function sexOf(c: string | undefined): "M" | "F" | "X" {
  if (c === "M" || c === "H") return "M"; // H: Hombre/Homme, also an OCR confusion of M
  if (c === "F") return "F";
  return "X";
}

const trimFiller = (s: string): string => s.replace(/<+$/g, "").replace(/</g, " ").trim();

function code(s: string): string {
  return toAlpha(s).replace(/<+$/g, "").replace(/</g, "");
}

function parseTD3(l1: string, l2: string, now: Date): MrzResult {
  l1 = fit(l1, 44);
  l2 = fit(l2, 44);
  const docCode = code(l1.slice(0, 2));
  const isVisa = docCode.startsWith("V");
  const num = repairAlnum(l2.slice(0, 9), l2[9]!);
  const birthRaw = toDigits(l2.slice(13, 19));
  const expiryRaw = toDigits(l2.slice(21, 27));
  const personalRaw = l2.slice(28, 42);
  const checks: Record<string, boolean> = {
    documentNumber: num.ok,
    birthDate: checkOk(birthRaw, l2[19]!),
    expiryDate: checkOk(expiryRaw, l2[27]!),
  };
  if (!isVisa) {
    checks.personalNumber = checkOk(personalRaw, l2[42]!);
    const composite = num.value + toDigits(l2[9]!) + birthRaw + toDigits(l2[19]!) + expiryRaw + toDigits(l2[27]!) + personalRaw + toDigits(l2[42]!);
    checks.composite = checkOk(composite, l2[43]!);
  }
  const { surname, givenNames } = parseName(l1.slice(5));
  const personal = trimFiller(personalRaw);
  return {
    format: "TD3",
    documentCode: docCode,
    issuingCountry: code(l1.slice(2, 5)),
    surname,
    givenNames,
    documentNumber: trimFiller(num.value).replace(/ /g, ""),
    nationality: code(l2.slice(10, 13)),
    birthDate: yymmdd(birthRaw, "birth", now),
    sex: sexOf(l2[20]),
    expiryDate: yymmdd(expiryRaw, "expiry", now),
    ...(personal && !isVisa ? { personalNumber: personal } : {}),
    valid: Object.values(checks).every(Boolean),
    checks,
  };
}

function parseTD2(l1: string, l2: string, now: Date): MrzResult {
  l1 = fit(l1, 36);
  l2 = fit(l2, 36);
  const docCode = code(l1.slice(0, 2));
  const isVisa = docCode.startsWith("V");
  const num = l2[9] === "<" ? { value: l2.slice(0, 9), ok: false } : repairAlnum(l2.slice(0, 9), l2[9]!);
  const birthRaw = toDigits(l2.slice(13, 19));
  const expiryRaw = toDigits(l2.slice(21, 27));
  const optional = l2.slice(28, 35);
  const checks: Record<string, boolean> = {
    documentNumber: num.ok,
    birthDate: checkOk(birthRaw, l2[19]!),
    expiryDate: checkOk(expiryRaw, l2[27]!),
  };
  let documentNumber = num.value;
  // Long document numbers continue in the optional field ("<" in the check position).
  if (l2[9] === "<" && /^[A-Z0-9]+/.test(optional)) {
    const rest = /^([A-Z0-9]+)</.exec(optional + "<")![1]!;
    documentNumber = l2.slice(0, 9) + rest.slice(0, -1);
    checks.documentNumber = checkOk(documentNumber, rest.slice(-1));
  }
  if (!isVisa) {
    const composite = num.value + l2[9]! + birthRaw + toDigits(l2[19]!) + expiryRaw + toDigits(l2[27]!) + optional;
    checks.composite = checkOk(composite, l2[35]!);
  }
  const { surname, givenNames } = parseName(l1.slice(5));
  const personal = trimFiller(optional);
  return {
    format: "TD2",
    documentCode: docCode,
    issuingCountry: code(l1.slice(2, 5)),
    surname,
    givenNames,
    documentNumber: trimFiller(documentNumber).replace(/ /g, ""),
    nationality: code(l2.slice(10, 13)),
    birthDate: yymmdd(birthRaw, "birth", now),
    sex: sexOf(l2[20]),
    expiryDate: yymmdd(expiryRaw, "expiry", now),
    ...(personal && !isVisa && l2[9] !== "<" ? { personalNumber: personal } : {}),
    valid: Object.values(checks).every(Boolean),
    checks,
  };
}

function parseTD1(l1: string, l2: string, l3: string, now: Date): MrzResult {
  l1 = fit(l1, 30);
  l2 = fit(l2, 30);
  l3 = fit(l3, 30);
  const docCode = code(l1.slice(0, 2));
  const optional1 = l1.slice(15, 30);
  let documentNumber: string;
  let docOk: boolean;
  if (l1[14] === "<" && /^[A-Z0-9]{2,}/.test(optional1)) {
    const rest = /^([A-Z0-9]+)</.exec(optional1 + "<")![1]!;
    documentNumber = l1.slice(5, 14) + rest.slice(0, -1);
    docOk = checkOk(documentNumber, rest.slice(-1));
  } else {
    const r = repairAlnum(l1.slice(5, 14), l1[14]!);
    documentNumber = r.value;
    docOk = r.ok;
  }
  const birthRaw = toDigits(l2.slice(0, 6));
  const expiryRaw = toDigits(l2.slice(8, 14));
  const optional2 = l2.slice(18, 29);
  const checks: Record<string, boolean> = {
    documentNumber: docOk,
    birthDate: checkOk(birthRaw, l2[6]!),
    expiryDate: checkOk(expiryRaw, l2[14]!),
  };
  const composite = l1.slice(5, 30) + birthRaw + toDigits(l2[6]!) + expiryRaw + toDigits(l2[14]!) + optional2;
  checks.composite = checkOk(composite, l2[29]!);
  const { surname, givenNames } = parseName(l3);
  const personal = l1[14] === "<" ? trimFiller(optional2) : trimFiller(optional1) || trimFiller(optional2);
  return {
    format: "TD1",
    documentCode: docCode,
    issuingCountry: code(l1.slice(2, 5)),
    surname,
    givenNames,
    documentNumber: trimFiller(documentNumber).replace(/ /g, ""),
    nationality: code(l2.slice(15, 18)),
    birthDate: yymmdd(birthRaw, "birth", now),
    sex: sexOf(l2[7]),
    expiryDate: yymmdd(expiryRaw, "expiry", now),
    ...(personal ? { personalNumber: personal } : {}),
    valid: Object.values(checks).every(Boolean),
    checks,
  };
}

const near = (n: number, target: number, tol = 2): boolean => Math.abs(n - target) <= tol;

/** Parse ICAO 9303 machine-readable zone lines (passports TD3, ID cards TD1/TD2). */
export function parseMrz(lines: string | string[], opts: { now?: Date } = {}): MrzResult | null {
  const now = opts.now ?? new Date();
  const raw = typeof lines === "string" ? lines.split(/\r?\n/) : lines;
  let ls = raw.map(normalizeMrzLine).filter((l) => l.length >= 10);
  // A whole MRZ OCR'd as one line.
  if (ls.length === 1) {
    const one = ls[0]!;
    if (near(one.length, 88, 3)) ls = [one.slice(0, 44), one.slice(44)];
    else if (near(one.length, 90, 3)) ls = [one.slice(0, 30), one.slice(30, 60), one.slice(60)];
    else if (near(one.length, 72, 3)) ls = [one.slice(0, 36), one.slice(36)];
  }
  if (ls.length >= 3 && ls.slice(-3).every((l) => near(l.length, 30))) {
    const [a, b, c] = ls.slice(-3) as [string, string, string];
    if (/^[ACI]/.test(a)) return parseTD1(a, b, c, now);
  }
  if (ls.length >= 2) {
    const [a, b] = ls.slice(-2) as [string, string];
    if (near(a.length, 44, 3) && near(b.length, 44, 3) && /^[PV]/.test(a)) return parseTD3(a, b, now);
    if (near(a.length, 36, 2) && near(b.length, 36, 2) && /^[ACIPV]/.test(a)) return parseTD2(a, b, now);
    if (near(a.length, 44, 3) && near(b.length, 44, 3)) return parseTD3(a, b, now);
  }
  return null;
}

/** One line of the machine-readable zone, or most of one. */
export function looksLikeMrz(text: string): boolean {
  const n = normalizeMrzLine(text);
  if (n.length < 25) return false;
  const visible = text.replace(/\s/g, "");
  const fillers = (text.match(/[<«‹＜]/g) ?? []).length;
  const lower = (text.match(/[a-z]/g) ?? []).length;
  return fillers >= 1 && lower <= 2 && n.length >= visible.length * 0.85;
}

/** Find and parse an MRZ anywhere in OCR output (valid results win over ones with bad check digits). */
export function findMrz(pages: OcrPage[], opts: { now?: Date } = {}): MrzResult | null {
  const all = toDocLines(pages);
  let best: MrzResult | null = null;
  const byPage = new Map<number, DocLine[]>();
  for (const l of all) {
    if (!looksLikeMrz(l.text)) continue;
    const arr = byPage.get(l.page) ?? [];
    arr.push(l);
    byPage.set(l.page, arr);
  }
  for (const lines of byPage.values()) {
    // Merge fragments OCR split on one row (left to right).
    const rows: string[] = [];
    const used = new Set<DocLine>();
    for (const l of lines) {
      if (used.has(l)) continue;
      const row = lines.filter((o) => o === l || (!used.has(o) && sameRow(l, o)));
      row.sort((p, q) => (p.box?.[0] ?? 0) - (q.box?.[0] ?? 0));
      row.forEach((o) => used.add(o));
      rows.push(row.map((o) => normalizeMrzLine(o.text)).join(""));
    }
    for (let i = 0; i < rows.length; i++) {
      for (const take of [3, 2, 1]) {
        if (i + take > rows.length) continue;
        const r = parseMrz(rows.slice(i, i + take), opts);
        if (!r) continue;
        if (!best || (r.valid && !best.valid) || (r.valid === best.valid && score(r) > score(best))) best = r;
      }
    }
  }
  return best;
}

function score(r: MrzResult): number {
  return Object.values(r.checks).filter(Boolean).length;
}
