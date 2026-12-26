/** What the QR codes printed on Chinese and Taiwanese invoices say. */
import type { InvoiceQr } from "./types.ts";

const isoOf = (s: string | undefined): string | undefined => {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(s ?? "");
  if (!m || +m[2]! < 1 || +m[2]! > 12 || +m[3]! < 1 || +m[3]! > 31) return undefined;
  return `${m[1]}-${m[2]}-${m[3]}`;
};

/**
 * Mainland China: `01,<type>,<code>,<number>,<amount>,<yyyymmdd>,<check code>,<crc>`. Fully digital
 * invoices (types 31, 32 …) have no code and carry the amount with tax.
 */
function parseCn(s: string): InvoiceQr | null {
  const f = s.split(",").map((v) => v.trim());
  if (f.length < 6 || !/^\d{2}$/.test(f[0]!) || !/^\d{2}$/.test(f[1]!)) return null;
  const digital = /^\d{20}$/.test(f[3]!);
  if (!digital && !(/^\d{10,12}$/.test(f[2]!) && /^\d{8}$/.test(f[3]!))) return null;
  const amount = Number(f[4]);
  const date = isoOf(f[5]);
  return {
    format: digital ? "cn_digital" : "cn_vat",
    ...(f[2] ? { code: f[2] } : {}),
    number: f[3]!,
    ...(date ? { date } : {}),
    ...(f[4] && Number.isFinite(amount) ? { amount, amountIncludesTax: digital } : {}),
    ...(f[6] ? { checkCode: f[6] } : {}),
  };
}

/** Base64 without `atob` (not on every worker runtime). */
function base64Utf8(s: string): string | null {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const bytes: number[] = [];
  let bits = 0;
  let n = 0;
  for (const c of s.replace(/=+$/, "")) {
    const v = abc.indexOf(c);
    if (v < 0) return null;
    bits = (bits << 6) | v;
    n += 6;
    if (n >= 8) {
      n -= 8;
      bytes.push((bits >> n) & 255);
    }
  }
  try {
    return decodeURIComponent(bytes.map((b) => `%${b.toString(16).padStart(2, "0")}`).join(""));
  } catch {
    return null;
  }
}

/**
 * Taiwan 電子發票證明聯, left code: 77 fixed characters (number 10, ROC date 7, random code 4,
 * untaxed and total amount as 8 hex digits each, buyer 8, seller 8, signature 24), then
 * `:<own use>:<items here>:<items in all>:<encoding>:name:quantity:price:…`.
 */
function parseTw(s: string): InvoiceQr | null {
  const m = /^([A-Z]{2}\d{8})(\d{3})(\d{2})(\d{2})(\d{4})([0-9A-Fa-f]{8})([0-9A-Fa-f]{8})(\d{8})(\d{8})(.{24})/.exec(s);
  if (!m) return null;
  const date = isoOf(`${1911 + Number(m[2])}${m[3]}${m[4]}`);
  const buyer = m[8]!;
  const out: InvoiceQr = {
    format: "tw_einvoice",
    number: m[1]!,
    ...(date ? { date } : {}),
    checkCode: m[5]!,
    amount: parseInt(m[7]!, 16),
    amountIncludesTax: true,
    sellerTaxId: m[9]!,
    ...(buyer !== "00000000" ? { buyerTaxId: buyer } : {}),
  };
  const rest = s.slice(77).split(":").slice(1);
  if (rest.length > 4) {
    let list = rest.slice(4);
    if (rest[3] === "2") list = (base64Utf8(list.join(":")) ?? "").split(":");
    out.items = readTwItems(list);
  }
  return out;
}

function readTwItems(f: string[]): NonNullable<InvoiceQr["items"]> {
  const items: NonNullable<InvoiceQr["items"]> = [];
  for (let i = 0; i + 2 < f.length + 1; i += 3) {
    const [name, quantity, unitPrice] = [f[i], Number(f[i + 1]), Number(f[i + 2])];
    if (!name?.trim() || !Number.isFinite(quantity) || !Number.isFinite(unitPrice)) continue;
    items.push({ name: name.trim(), quantity, unitPrice });
  }
  return items;
}

/** Goods on the right-hand code of a Taiwan e-invoice (it starts with "**"), [] when it is left blank; null: something else. */
export function readRightQr(text: string): NonNullable<InvoiceQr["items"]> | null {
  const s = text.trim();
  if (!s.startsWith("**")) return null;
  const rest = s.slice(2).replace(/^:/, "").trim();
  if (rest === "") return [];
  const plain = readTwItems(rest.split(":"));
  if (plain.length > 0) return plain;
  const coded = readTwItems((base64Utf8(rest) ?? "").split(":"));
  return coded.length > 0 ? coded : null;
}

/** How many goods the left-hand code leaves to the right-hand one; null when it doesn't say. */
export function goodsOnTheRight(left: string): number | null {
  const s = left.trim();
  const own = parseTw(s);
  // The goods in both codes together, then those of the whole invoice (long ones don't fit).
  const [, , both, all] = s.slice(77).split(":").map(Number);
  if (!own || !Number.isInteger(both) || !Number.isInteger(all)) return null;
  const n = own.items?.length ?? 0;
  return Math.max(0, (both! > n ? both! : all!) - n);
}

/**
 * Reads the text of an invoice QR code: mainland VAT and fully digital invoices, Taiwan e-invoices
 * (pass the left code, or both joined: the right one starts with "**" and carries more goods).
 */
export function parseInvoiceQr(payload: string | readonly string[]): InvoiceQr | null {
  const all = (typeof payload === "string" ? [payload] : payload).map((s) => s.trim());
  for (const s of all) {
    const r = parseCn(s) ?? parseTw(s);
    if (!r) continue;
    const right = r.format === "tw_einvoice" ? all.map(readRightQr).find((x) => x !== null) : undefined;
    if (right?.length) r.items = [...(r.items ?? []), ...right];
    return r;
  }
  return null;
}
