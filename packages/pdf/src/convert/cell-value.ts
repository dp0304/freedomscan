/** Printed cell text → typed spreadsheet value with a number format that shows it as printed. */

export type CellValue = { kind: "text"; text: string } | { kind: "number"; value: number; format: string };

export interface ValueHints {
  /** 1.234,56 instead of 1,234.56. See `usesDecimalComma`. */
  decimalComma?: boolean;
}

const CURRENCY = String.raw`(?:US\$|HK\$|NT\$|MO\$|A\$|C\$|S\$|R\$|RM|RMB|CNY|USD|HKD|TWD|NTD|JPY|EUR|GBP|KRW|SGD|MYR|AUD|CAD|CHF|[$¥￥€£₩₹฿₫₽]|人民[币幣]|新[台臺][币幣]|港[币幣])`;
const UNIT = String.raw`(?:元|圆|圓|円|원|USD|CNY|RMB|EUR|GBP|HKD|TWD|JPY|€|\$|kr|zł)`;
const AMOUNT = new RegExp(String.raw`^([-+−–(（])?\s*(${CURRENCY})?\s*([-+−–])?\s*(\d[\d.,'\s]*|\.\d+)\s*(${UNIT})?\s*(%|％)?\s*([)）])?\s*(-)?$`, "i");

/** Full-width digits and signs → ASCII; OCR and CJK typesetting mix both. */
const half = (s: string): string =>
  s
    .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, " ")
    .trim();

/** Digits with separators → value and decimals; null when the grouping is not one of a number. */
function parseDigits(s: string, comma: boolean): { value: number; decimals: number; grouped: boolean } | null {
  let t = s.trim().replace(/\s+/g, " ");
  const dec = comma ? "," : ".";
  const group = comma ? "." : ",";
  // Exactly one reading for "12,50" and "1.234,56" even when the page is set the other way.
  if (!comma && /^\d{1,3}(?:\.\d{3})+,\d{2}$/.test(t)) return parseDigits(t, true);
  if (!comma && /^\d+,\d{2}$/.test(t) && !/^\d{1,3},\d{3}/.test(t)) return parseDigits(t, true);
  if (comma && /^\d{1,3}(?:,\d{3})+\.\d{2}$/.test(t)) return parseDigits(t, false);
  // A comma read as a point: 1.234.50
  if (!comma && /^\d{1,3}(?:\.\d{3})+\.\d{2}$/.test(t)) t = t.replace(/\.(?=.*\.)/g, ",");
  const g = group === "." ? "\\." : ",";
  const d = dec === "." ? "\\." : ",";
  const m = new RegExp(`^(\\d{1,3}(?:[${g}' ]\\d{3})+|\\d+|)(?:${d}(\\d{1,6}))?$`).exec(t);
  if (!m || (!m[1] && !m[2])) return null;
  const whole = m[1]!.replace(/[^\d]/g, "");
  // 00123 is a code, not a number; so is anything longer than a double can hold.
  if (/^0\d/.test(whole) || whole.length > 15) return null;
  const grouped = whole.length !== m[1]!.length;
  if (!grouped && !m[2] && whole.length > 11) return null;
  return { value: Number(`${whole || "0"}.${m[2] ?? "0"}`), decimals: m[2]?.length ?? 0, grouped };
}

const quote = (s: string): string => `"${s.replace(/"/g, "")}"`;

/** Days since 1899-12-30, Excel's day zero (right from March 1900 on). */
export const excelDate = (y: number, m: number, d: number): number => Math.round(Date.UTC(y, m - 1, d) / 86400000) + 25569;

const validDate = (y: number, m: number, d: number): boolean => {
  if (y < 1901 || y > 2199 || m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function parseDate(s: string): CellValue | null {
  const make = (y: number, m: number, d: number, format: string, rest = ""): CellValue | null => {
    if (!validDate(y, m, d)) return null;
    const t = /^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(rest);
    if (rest.trim() && !t) return null;
    const time = t ? (Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3] ?? 0)) / 86400 : 0;
    if (time >= 1) return null;
    return { kind: "number", value: excelDate(y, m, d) + time, format: t ? `${format} hh:mm${t[3] ? ":ss" : ""}` : format };
  };
  let m = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(\s+[\d:]+)?$/.exec(s);
  if (m) {
    const sep = m[2] === "/" ? "/" : m[2] === "." ? "." : "-";
    const two = m[3]!.length === 2 && m[4]!.length === 2;
    return make(+m[1]!, +m[3]!, +m[4]!, two ? `yyyy${sep}mm${sep}dd` : `yyyy${sep}m${sep}d`, m[5]);
  }
  m = /^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日(\s*[\d:]+)?$/.exec(s);
  if (m) {
    const two = m[2]!.length === 2 && m[3]!.length === 2;
    return make(+m[1]!, +m[2]!, +m[3]!, two ? 'yyyy"年"mm"月"dd"日"' : 'yyyy"年"m"月"d"日"', m[4]);
  }
  m = /^(\d{1,2})[\s-]([A-Za-z]{3,9})\.?,?[\s-](\d{4})$/.exec(s);
  const month = (x: string) => MONTHS.indexOf(x.slice(0, 3).toLowerCase()) + 1;
  if (m && month(m[2]!)) return make(+m[3]!, month(m[2]!), +m[1]!, m[2]!.length > 3 ? "d mmmm yyyy" : "d mmm yyyy");
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (m && month(m[1]!)) return make(+m[3]!, month(m[1]!), +m[2]!, m[1]!.length > 3 ? "mmmm d, yyyy" : "mmm d, yyyy");
  // 03/04/2026 is April in Europe and March in the US: only a day above 12 tells.
  m = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/.exec(s);
  if (m) {
    const [a, b] = [+m[1]!, +m[3]!];
    const sep = m[2]!;
    if (a > 12 && b <= 12) return make(+m[4]!, b, a, `dd${sep}mm${sep}yyyy`);
    if (b > 12 && a <= 12) return make(+m[4]!, a, b, `mm${sep}dd${sep}yyyy`);
  }
  return null;
}

export function cellValue(text: string, hints: ValueHints = {}): CellValue {
  const plain: CellValue = { kind: "text", text };
  const s = half(text);
  if (!s || s.length > 40 || !/\d/.test(s)) return plain;
  const date = parseDate(s);
  if (date) return date;
  const time = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(s);
  if (time) return { kind: "number", value: (+time[1]! * 3600 + +time[2]! * 60 + +(time[3] ?? 0)) / 86400, format: `${time[1]!.length === 2 ? "hh" : "h"}:mm${time[3] ? ":ss" : ""}` };
  const m = AMOUNT.exec(s);
  if (!m) return plain;
  const [, open, currency, sign, digits, unit, percent, shut, trailing] = m;
  const parens = open === "(" || open === "（";
  if (parens !== !!shut) return plain;
  const n = parseDigits(digits!, hints.decimalComma ?? false);
  if (!n) return plain;
  const minus = parens || /[-−–]/.test(`${open ?? ""}${sign ?? ""}`) || !!trailing;
  const plus = open === "+" || sign === "+";
  const places = n.decimals ? `.${"0".repeat(n.decimals)}` : "";
  const value = (minus ? -1 : 1) * n.value;
  if (percent) return { kind: "number", value: Number((value / 100).toPrecision(15)), format: `0${places}%` };
  if (!n.grouped && !n.decimals && !currency && !unit && !parens && !plus) return { kind: "number", value, format: "" };
  const body = `${n.grouped || currency || unit ? "#,##0" : "0"}${places}`;
  const full = `${currency ? quote(/^[A-Z]{3}$/i.test(currency) ? `${currency} ` : currency) : ""}${body}${unit ? quote(/^[A-Z]{3}$/i.test(unit) ? ` ${unit}` : unit) : ""}`;
  return { kind: "number", value, format: parens ? `${full}_);(${full})` : plus ? `+${full};-${full};${full}` : full };
}

/** Does this table write 1.234,56? Decided by the cells that can only be read one way. */
export function usesDecimalComma(cells: Iterable<string>): boolean {
  let comma = 0;
  let point = 0;
  for (const c of cells) {
    const s = half(c);
    if (/(?:^|[^\d.,])\d{1,3}(?:\.\d{3})*,\d{1,2}(?:$|[^\d.,])/.test(s)) comma++;
    else if (/(?:^|[^\d.,])\d{1,3}(?:,\d{3})*\.\d{1,2}(?:$|[^\d.,])/.test(s)) point++;
  }
  return comma > point;
}
