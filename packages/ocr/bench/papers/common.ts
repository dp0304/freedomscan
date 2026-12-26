/**
 * Everyday papers with what a person would read out of them. All people, firms and numbers are invented;
 * numbers with a check digit have a right one, in ranges nobody was given (or the published examples).
 */
import type { extractFields } from "@freedomscan/core";
import { FONT, page, type Script } from "../docs/common.ts";

export { cents, esc, money, seal } from "../docs/common.ts";

export type PaperType = Parameters<typeof extractFields>[0]["type"];
export type Country = "TW" | "CN" | "HK" | "US" | "JP" | "DE" | "FR" | "RU" | "UA" | "GR" | "EG" | "SA" | "AE" | "MA" | "IR" | "IN" | "TH" | "BG" | "RS" | "MK" | "BY" | "KZ" | "KG" | "MN" | "NP" | "KR" | "ES" | "MX" | "AR" | "CO" | "PT" | "BR" | "IT";

/**
 * What a field has to say: one value, any of several spellings (an array), or a list that holds all
 * of `all`. Money may name its currency behind the amount: "1286 TWD".
 */
export type Want = string | number | readonly (string | number)[] | { all: readonly string[] };
export type Truth = Readonly<Record<string, Want>>;

export interface Paper {
  id: string;
  type: PaperType;
  /** Other types that would be right as well, with the fields they have. */
  also?: Readonly<Partial<Record<PaperType, Truth>>>;
  country: Country;
  widthMm: number;
  heightMm: number;
  html: string;
  /** Every field of the type that stands on the paper. What the reader finds beyond these is wrong. */
  truth: Truth;
  /** Fields that are neither asked for nor held against the reader (opinions differ, or it is no plain value). */
  open?: readonly string[];
  /** File names that are as good as the one made of the fields above. */
  names?: readonly string[];
  /** Capture mode, where the user would have chosen one. Default: a plain scan. */
  mode?: "customs" | "handwritten_notes" | "exam_paper";
  /** Written before the rules for its language were, and never looked at while they were made: it is counted apart. */
  held?: true;
}

const SCRIPT: Record<Country, Script> = { TW: "zh-Hant", CN: "zh-Hans", HK: "zh-Hant", US: "en", JP: "ja", DE: "de", FR: "de", RU: "ru", UA: "ru", GR: "el", EG: "ar", SA: "ar", AE: "ar", MA: "ar", IR: "ar", IN: "hi", TH: "th", BG: "ru", RS: "ru", MK: "ru", BY: "ru", KZ: "ru", KG: "ru", MN: "ru", NP: "hi", KR: "ko", ES: "de", MX: "de", AR: "de", CO: "de", PT: "de", BR: "de", IT: "de" };

export const SIZE = { a4: [210, 297], a5: [148, 210], a5w: [210, 148], letter: [216, 279], card: [86, 54], slip57: [57, 120], slip80: [80, 160] } as const;
type Size = keyof typeof SIZE | readonly [number, number];

export interface PaperLook {
  size?: Size;
  serif?: boolean;
  /** CSS font size of the body. */
  font?: string;
  padding?: string;
  css?: string;
}

const CSS =
  ".two{display:flex;justify-content:space-between;gap:6mm}.kv{width:auto}.kv td{padding:.6mm 4mm .6mm 0;vertical-align:top}.line td,.line th{border-bottom:1px solid #999}.g td,.g th{border:1px solid #333}" +
  ".s{font-size:.82em}.b{font-weight:700}.big{font-size:1.45em;font-weight:700}hr{border:0;border-top:1px dashed #444;margin:1.5mm 0}.hw{font-family:'Hannotate TC','HanziPen TC',cursive;color:#20346f}.hwc{font-family:'Hannotate SC','HanziPen SC',cursive;color:#20346f}.hwe{font-family:'Bradley Hand','Noteworthy',cursive;color:#20346f}" +
  ".mrz{font-family:'OCR-B','Andale Mono',Menlo,monospace;white-space:pre}.mono{font-family:Menlo,'Andale Mono','Courier New',monospace}";

export function paper(id: string, type: PaperType, country: Country, look: PaperLook, body: string, truth: Truth, more: Pick<Paper, "also" | "open" | "names" | "mode" | "held"> = {}): Paper {
  const size = look.size ?? "a4";
  const [widthMm, heightMm] = typeof size === "string" ? SIZE[size] : size;
  const narrow = widthMm < 100;
  return {
    id, type, country, widthMm, heightMm, truth, ...more,
    html: page(SCRIPT[country], body, CSS + (narrow ? "h1{font-size:13pt;margin:0 0 1mm}p{margin:.3mm 0}td{padding:.3mm 0}" : "") + (look.css ?? ""), { serif: look.serif ?? false, size: look.font ?? (narrow ? "8.5pt" : "10.5pt"), padding: look.padding ?? (narrow ? "4mm 4mm" : "16mm 17mm"), rtl: SCRIPT[country] === "ar" }),
  };
}

/** For cards and passports, where every line counts. */
export const TIGHT = "body{line-height:1.25}p{margin:0 0 .5mm}td{padding:.1mm 0;line-height:1.25}.kv td{padding:.1mm 3mm .1mm 0;white-space:nowrap}";

export const ps = (...lines: string[]): string => lines.map((l) => `<p>${l}</p>`).join("");
/** Labels and values side by side, without printed lines unless `cls` says so. */
export const kv = (rows: readonly (readonly [string, string | number])[], cls = ""): string => `<table class="kv ${cls}">${rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join("")}</table>`;
/** A table; columns whose title starts with ">" are set to the right. */
export function grid(head: readonly string[], rows: readonly (readonly (string | number)[])[], cls = "g"): string {
  const right = head.map((h) => h.startsWith(">"));
  const cell = (tag: string) => (c: string | number, i: number) => `<${tag}${right[i] ? ' class="r"' : ""}>${c}</${tag}>`;
  return `<table class="${cls}">${head.some((h) => h.replace(">", "")) ? `<tr>${head.map((h) => h.replace(/^>/, "")).map(cell("th")).join("")}</tr>` : ""}${rows.map((r) => `<tr>${r.map(cell("td")).join("")}</tr>`).join("")}</table>`;
}
export const two = (a: string, b: string): string => `<div class="two"><div>${a}</div><div>${b}</div></div>`;
export const c = (s: string): string => `<p class="c">${s}</p>`;
export const serifOf = (country: Country): string => FONT[SCRIPT[country]].serif;

// ---------------------------------------------------------------------------
// Numbers with check digits
// ---------------------------------------------------------------------------

/** ICAO 9303: weights 7 3 1. */
function check(s: string): string {
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    sum += (ch === "<" ? 0 : /\d/.test(ch) ? Number(ch) : ch.charCodeAt(0) - 55) * [7, 3, 1][i % 3]!;
  }
  return String(sum % 10);
}

const fill = (s: string, n: number): string => s.padEnd(n, "<").slice(0, n);
const short = (iso: string): string => iso.slice(2).replace(/-/g, "");

export interface Traveller {
  country: string;
  nationality?: string;
  surname: string;
  given: string;
  number: string;
  birth: string;
  sex: "M" | "F";
  expiry: string;
  personal?: string;
}

/** The two lines at the foot of a passport's data page. */
export function mrz(t: Traveller): string {
  const name = (s: string) => s.toUpperCase().replace(/[\s-]+/g, "<").replace(/'/g, "");
  const number = fill(t.number, 9);
  const personal = fill(t.personal ?? "", 14);
  const a = number + check(number);
  const b = short(t.birth) + check(short(t.birth));
  const e = short(t.expiry) + check(short(t.expiry));
  const p = personal + (t.personal ? check(personal) : "<");
  const line1 = fill(`P<${fill(t.country, 3)}${name(t.surname)}<<${name(t.given)}`, 44);
  const line2 = `${a}${fill(t.nationality ?? t.country, 3)}${b}${t.sex}${e}${p}${check(a + b + e + p)}`;
  return `<p class="mrz">${line1.replace(/</g, "&lt;")}<br>${line2.replace(/</g, "&lt;")}</p>`;
}

/** 18-character identity number of the mainland; `area` 110105 and 440524 are those of the standard's examples. */
export function cnId(area: string, birth: string, serial: string): string {
  const s = area + birth.replace(/-/g, "") + serial;
  const w = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  return s + "10X98765432"[w.reduce((n, x, i) => n + x * Number(s[i]), 0) % 11];
}

/** 統一社會信用代碼 of a place that does not exist (000000). */
export function uscc(body: string): string {
  const abc = "0123456789ABCDEFGHJKLMNPQRTUWXY";
  const s = `91000000${body}`;
  let sum = 0;
  let w = 1;
  for (const ch of s) {
    sum += abc.indexOf(ch) * w;
    w = (w * 3) % 31;
  }
  return s + abc[(31 - (sum % 31)) % 31];
}

/** 統一編號 that starts with zeros, which none in use does. */
export function ubn(n: number): string {
  for (let i = n; ; i++) {
    const s = String(i).padStart(8, "0");
    const sum = [1, 2, 1, 2, 1, 2, 4, 1].reduce((t, w, k) => {
      const p = Number(s[k]) * w;
      return t + Math.floor(p / 10) + (p % 10);
    }, 0);
    if (sum % 5 === 0) return s;
  }
}

// ---------------------------------------------------------------------------
// Korea, Spain, Portugal, Brazil and Italy
// ---------------------------------------------------------------------------

/** 사업자등록번호 of a tax office that does not exist (000); `n`: the four digits in front of the one that checks. */
export function krFirm(n: string, middle = "12"): string {
  const s = `000${middle}${n}`;
  const w = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  const sum = w.reduce((t, x, i) => t + x * Number(s[i]), 0) + Math.floor((5 * Number(s[8])) / 10);
  return `000-${middle}-${n}${(10 - (sum % 10)) % 10}`;
}

/** 주민등록번호 with a place of registration (97) that was never given out. `sex`: 1, 2 for those born before 2000. */
export function krPerson(birth: string, sex: "1" | "2", serial = "00"): string {
  const s = `${birth}${sex}97${serial}1`;
  const w = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
  return `${birth}-${s.slice(6)}${(11 - (w.reduce((t, x, i) => t + x * Number(s[i]), 0) % 11)) % 10}`;
}

/** NIF of a Spanish firm: B and seven digits (province 00, which there is none of) with the one that checks them. */
export function esFirm(letter: "A" | "B", n: string): string {
  const s = `00${n}`.slice(0, 7);
  const odd = [0, 2, 4, 6].reduce((t, i) => { const d = Number(s[i]) * 2; return t + Math.floor(d / 10) + (d % 10); }, 0);
  const even = [1, 3, 5].reduce((t, i) => t + Number(s[i]), 0);
  return `${letter}${s}${(10 - ((odd + even) % 10)) % 10}`;
}

/** Partita IVA of a province (000) that does not exist. */
export function itFirm(n: string): string {
  const s = `${n}000`;
  const sum = Array.from(s, Number).reduce((t, d, i) => { const v = i % 2 ? 2 * d : d; return t + (v > 9 ? v - 9 : v); }, 0);
  return `${s}${(10 - (sum % 10)) % 10}`;
}

/** Codice fiscale with a place of birth (Z999) that does not exist. `body`: "BNCGLI90A41". */
export function itPerson(body: string): string {
  const s = `${body}Z999`;
  const odd = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23];
  const at = (c: string): number => (/\d/.test(c) ? Number(c) : c.charCodeAt(0) - 65);
  return s + String.fromCharCode(65 + (Array.from(s).reduce((t, c, i) => t + (i % 2 ? at(c) : odd[at(c)]!), 0) % 26));
}
