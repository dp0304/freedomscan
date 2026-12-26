/** Tax numbers on invoices: which scheme, and whether the check digit is right. */
import type { TaxIdScheme } from "./types.ts";

const USCC = "0123456789ABCDEFGHJKLMNPQRTUWXY";
const digitsOf = (s: string): number[] => Array.from(s, Number);

/** 统一社会信用代码 (GB 32100-2015): 17 characters weighted 3^i mod 31. */
export function isValidUscc(id: string): boolean {
  if (!/^[0-9A-HJ-NPQRTUWXY]{18}$/.test(id)) return false;
  let sum = 0;
  let w = 1;
  for (let i = 0; i < 17; i++) {
    sum += USCC.indexOf(id[i]!) * w;
    w = (w * 3) % 31;
  }
  return USCC[(31 - (sum % 31)) % 31] === id[17];
}

/** 統一編號: since 2023 the weighted digit sum must be a multiple of 5 (it was 10 before). */
export function isValidTwUbn(id: string): boolean {
  if (!/^\d{8}$/.test(id) || id === "00000000") return false;
  const d = digitsOf(id);
  const sum = [1, 2, 1, 2, 1, 2, 4, 1].reduce((s, w, i) => {
    const p = d[i]! * w;
    return s + Math.floor(p / 10) + (p % 10);
  }, 0);
  return sum % 5 === 0 || (d[6] === 7 && (sum + 1) % 5 === 0);
}

/** 適格請求書発行事業者 (T + 法人番号 13 digits). Sole traders get numbers under the same rule. */
export function isValidJpInvoice(id: string): boolean {
  const m = /^T?(\d)(\d{12})$/.exec(id);
  if (!m) return false;
  const d = digitsOf(m[2]!).reverse();
  const sum = d.reduce((s, v, i) => s + v * (i % 2 ? 2 : 1), 0);
  return 9 - (sum % 9) === Number(m[1]);
}

/** 사업자등록번호: ten digits, the last one checks the others. */
export function isValidKrBrn(id: string): boolean {
  if (!/^\d{10}$/.test(id)) return false;
  const sum = weighted(id, [1, 3, 7, 1, 3, 7, 1, 3, 5]) + Math.floor((Number(id[8]) * 5) / 10);
  return (10 - (sum % 10)) % 10 === Number(id[9]);
}

/** CNPJ of Brazil: twelve digits and two that check them. */
export function isValidCnpj(id: string): boolean {
  if (!/^\d{14}$/.test(id)) return false;
  const check = (w: number[]): number => {
    const r = weighted(id, w) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return check([5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) === Number(id[12]) && check([6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) === Number(id[13]);
}

function luhn(s: string): boolean {
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    let v = Number(s[s.length - 1 - i]);
    if (i % 2) v = v * 2 > 9 ? v * 2 - 9 : v * 2;
    sum += v;
  }
  return sum % 10 === 0;
}

const weighted = (s: string, w: number[]): number => w.reduce((n, x, i) => n + x * Number(s[i]), 0);

/** EU (and UK) VAT number rules: format, and a check where the country's rule is public. */
const EU: Record<string, { re: RegExp; ok?: (s: string) => boolean }> = {
  AT: {
    re: /^U\d{8}$/,
    ok: (s) => {
      const d = digitsOf(s.slice(1));
      const sum = d.slice(0, 7).reduce((n, v, i) => n + (i % 2 ? Math.floor((v * 2) / 10) + ((v * 2) % 10) : v), 0);
      return (10 - ((sum + 4) % 10)) % 10 === d[7];
    },
  },
  BE: { re: /^[01]\d{9}$/, ok: (s) => 97 - (Number(s.slice(0, 8)) % 97) === Number(s.slice(8)) },
  BG: { re: /^\d{9,10}$/ },
  CY: { re: /^\d{8}[A-Z]$/ },
  CZ: { re: /^\d{8,10}$/ },
  DE: {
    re: /^\d{9}$/,
    ok: (s) => {
      let p = 10;
      for (let i = 0; i < 8; i++) {
        let v = (Number(s[i]) + p) % 10;
        if (v === 0) v = 10;
        p = (2 * v) % 11;
      }
      return (11 - p) % 10 === Number(s[8]);
    },
  },
  DK: { re: /^\d{8}$/, ok: (s) => weighted(s, [2, 7, 6, 5, 4, 3, 2, 1]) % 11 === 0 },
  EE: { re: /^\d{9}$/, ok: (s) => (10 - (weighted(s, [3, 7, 1, 3, 7, 1, 3, 7]) % 10)) % 10 === Number(s[8]) },
  EL: { re: /^\d{9}$/, ok: (s) => (weighted(s, [256, 128, 64, 32, 16, 8, 4, 2]) % 11) % 10 === Number(s[8]) },
  ES: { re: /^[A-Z0-9]\d{7}[A-Z0-9]$/ },
  FI: {
    re: /^\d{8}$/,
    ok: (s) => {
      const r = weighted(s, [7, 9, 10, 5, 8, 4, 2]) % 11;
      return r !== 1 && (r === 0 ? 0 : 11 - r) === Number(s[7]);
    },
  },
  FR: { re: /^[A-HJ-NP-Z0-9]{2}\d{9}$/, ok: (s) => !/^\d{2}/.test(s) || (12 + 3 * (Number(s.slice(2)) % 97)) % 97 === Number(s.slice(0, 2)) },
  GB: {
    re: /^(?:\d{9}|\d{12}|GD\d{3}|HA\d{3})$/,
    ok: (s) => {
      if (!/^\d{9}/.test(s)) return true;
      const r = weighted(s, [8, 7, 6, 5, 4, 3, 2]) + Number(s.slice(7, 9));
      return r % 97 === 0 || (r + 55) % 97 === 0;
    },
  },
  HR: { re: /^\d{11}$/ },
  HU: { re: /^\d{8}$/, ok: (s) => weighted(s, [9, 7, 3, 1, 9, 7, 3, 1]) % 10 === 0 },
  IE: { re: /^\d[A-Z0-9+*]\d{5}[A-Z]{1,2}$/ },
  IT: { re: /^\d{11}$/, ok: luhn },
  LT: { re: /^(?:\d{9}|\d{12})$/ },
  LU: { re: /^\d{8}$/, ok: (s) => Number(s.slice(0, 6)) % 89 === Number(s.slice(6)) },
  LV: { re: /^\d{11}$/ },
  MT: { re: /^\d{8}$/, ok: (s) => 37 - (weighted(s, [3, 4, 6, 7, 8, 9]) % 37) === Number(s.slice(6)) },
  NL: { re: /^\d{9}B\d{2}$/ },
  PL: { re: /^\d{10}$/, ok: (s) => weighted(s, [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11 === Number(s[9]) },
  PT: { re: /^\d{9}$/, ok: (s) => {
    const r = 11 - (weighted(s, [9, 8, 7, 6, 5, 4, 3, 2]) % 11);
    return (r > 9 ? 0 : r) === Number(s[8]);
  } },
  RO: { re: /^\d{2,10}$/ },
  SE: { re: /^\d{12}$/, ok: (s) => luhn(s.slice(0, 10)) },
  SI: { re: /^\d{8}$/ },
  SK: { re: /^\d{10}$/, ok: (s) => Number(s) % 11 === 0 },
};

/** Capitals, no separators, full-width letters and digits made half-width. */
export function normalizeTaxId(id: string): string {
  return id
    .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\s.\-–—·]|(?<=\d{3})\/(?=\d{4}-?\d{2}$)/g, "")
    .toUpperCase();
}

/**
 * Which kind of tax number this is and whether its check digit is right. `valid` is undefined when
 * the scheme has no check digit (US EIN, 15-digit Chinese numbers, some countries).
 */
export function checkTaxId(id: string, country?: string): { scheme: TaxIdScheme; valid?: boolean; id: string } {
  const s = normalizeTaxId(id);
  if (/^[0-9A-Z]{18}$/.test(s)) return { scheme: "cn_uscc", valid: isValidUscc(s), id: s };
  if (/^T\d{13}$/.test(s) || (country === "JP" && /^\d{13}$/.test(s))) return { scheme: "jp_invoice", valid: isValidJpInvoice(s), id: s };
  const eu = /^([A-Z]{2})([A-Z0-9+*]{2,13})$/.exec(s);
  const cc = eu?.[1] === "GR" ? "EL" : eu?.[1];
  if (eu && cc && EU[cc]?.re.test(eu[2]!)) return { scheme: "eu_vat", ...(EU[cc].ok ? { valid: EU[cc].ok(eu[2]!) } : {}), id: s };
  if (/^\d{8}$/.test(s) && (country === undefined || country === "TW")) return { scheme: "tw_ubn", valid: isValidTwUbn(s), id: s };
  if (/^\d{15}$/.test(s)) return { scheme: "cn_tax15", id: s };
  if (/^\d{9}$/.test(s) && country === "US") return { scheme: "us_ein", id: s };
  if (/^\d{10}$/.test(s) && country === "KR") return { scheme: "kr_brn", valid: isValidKrBrn(s), id: s };
  if (/^\d{14}$/.test(s) && country === "BR") return { scheme: "br_cnpj", valid: isValidCnpj(s), id: s };
  return { scheme: "other", id: s };
}
