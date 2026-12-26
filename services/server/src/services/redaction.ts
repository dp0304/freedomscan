import { PRIVATE_KINDS, detectPrivate, findAll, toHalfWidth, type FoundText, type OcrLine, type OcrPage, type PrivateKind } from "@freedomscan/core";
import type { ExtractedPage } from "@freedomscan/pdf";
import type { Box, Field } from "@freedomscan/schema";
import type { TextPage } from "./documents.ts";

/**
 * Where on the pages the things stand that somebody wants blacked out (§8.4 塗黑, §8.18.5). A target is
 * the key of a field ("taxpayerId"), a kind of personal data ("ssn", "phone") or the text itself.
 *
 * A place too many is seen at once in the result; one too few is not. So the same value is looked for in
 * every notation, Latin words are taken whole, and what stands on a page without positions is reported.
 */

/** Region, language and day decide how dates and amounts are read. */
export type FindOptions = NonNullable<Parameters<typeof findAll>[2]>;

export interface Region {
  page: number;
  box: Box;
}

/** What to look for. `boxes`: known without looking, from the field itself. */
interface Search {
  target: string;
  values: (string | number)[];
  kinds: PrivateKind[];
  boxes: Region[];
}

export interface Found {
  target: string;
  regions: Region[];
  /** What was found, as it is written there. */
  texts: string[];
  /** Pages it stands on, but the file does not say where. */
  unplaced: number[];
  /** Asked for by what it says: nothing found means something is wrong. A kind of data may just not be there. */
  exact: boolean;
}

const IDS: PrivateKind[] = ["tw_national_id", "cn_resident_id", "us_ssn", "passport_number", "id_number", "mrz"];
const ACCOUNTS: PrivateKind[] = ["bank_account", "iban"];
const KINDS: Record<string, readonly PrivateKind[]> = {
  ...Object.fromEntries(PRIVATE_KINDS.map((k) => [k, [k]])),
  ssn: ["us_ssn"],
  social_security: ["us_ssn"],
  social_security_number: ["us_ssn"],
  id: IDS,
  id_number: IDS,
  national_id: IDS,
  passport: ["passport_number", "mrz"],
  passport_number: ["passport_number", "mrz"],
  card_number: ["credit_card"],
  credit_card_number: ["credit_card"],
  account: ACCOUNTS,
  account_number: ACCOUNTS,
  bank_account: ACCOUNTS,
  bank_account_number: ACCOUNTS,
  dob: ["birth_date"],
  birthday: ["birth_date"],
  birthdate: ["birth_date"],
  date_of_birth: ["birth_date"],
  person: ["name"],
  phone_number: ["phone"],
  telephone: ["phone"],
  email_address: ["email"],
  pii: PRIVATE_KINDS,
  personal_data: PRIVATE_KINDS,
  all: PRIVATE_KINDS,
};

function kindsOf(target: string): PrivateKind[] {
  const key = target
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const known = (k: string): readonly PrivateKind[] | undefined => (Object.hasOwn(KINDS, k) ? KINDS[k] : undefined);
  return [...(known(key) ?? known(key.replace(/(?:es|s)$/, "")) ?? known(key.replace(/s$/, "")) ?? [])];
}

/** Fields that hold what a kind of personal data asks for: they may know what the words around it don't tell. */
const FIELDS_OF: [RegExp, readonly PrivateKind[]][] = [
  [/^(?:name|holder|landlord|tenant|parties|recipient|sender|payer|insured|physician)$/, ["name"]],
  [/birth/i, ["birth_date"]],
  [/address/i, ["address"]],
  [/phone|mobile/i, ["phone"]],
  [/email/i, ["email"]],
  [/account|iban/i, ACCOUNTS],
  [/^(?:idNumber|documentNumber|licenseNumber|passportNumber|taxpayerId|memberId|policyNumber|nationalId)$/, IDS],
];

const valuesOf = (f: Pick<Field, "value">): (string | number)[] => {
  const v = f.value;
  if (typeof v === "number") return [v];
  return (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim());
};

function plan(targets: readonly string[], fields: readonly Field[]): Search[] {
  return [...new Set(targets.map((t) => t.trim()).filter(Boolean))].map((target) => {
    const own = fields.filter((f) => f.key === target);
    const kinds = kindsOf(target);
    const near = kinds.length ? fields.filter((f) => FIELDS_OF.some(([re, k]) => re.test(f.key) && k.some((x) => kinds.includes(x)))) : [];
    const known = [...new Set([...own, ...near])];
    return {
      target,
      kinds,
      values: known.length || kinds.length ? known.flatMap(valuesOf) : [target],
      boxes: known.flatMap((f) => (f.page && f.box ? [{ page: f.page, box: f.box }] : [])),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Places in the text
// ---------------------------------------------------------------------------------------------
interface Range {
  page: number;
  start: number;
  end: number;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const letters = (s: string): string => toHalfWidth(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** 123-45-6789 and "123 45 6789": the same number, set in another way. */
function numberPlaces(pages: readonly TextPage[], value: string): Range[] {
  const needle = letters(value);
  if (needle.length < 5 || !/\d/.test(needle)) return [];
  const out: Range[] = [];
  const digit = (c: string | undefined): boolean => c !== undefined && /\d/.test(c);
  for (const p of pages) {
    const text = toHalfWidth(p.text).toLowerCase();
    if (text.length !== p.text.length) continue;
    let hay = "";
    const at: number[] = [];
    for (let i = 0; i < text.length; i++) {
      if (!/[\p{L}\p{N}]/u.test(text[i]!)) continue;
      hay += text[i];
      at.push(i);
    }
    for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
      const [start, last] = [at[i]!, at[i + needle.length - 1]!];
      // 12345 is not in 9912345, and the parts of one number stand close together.
      if ((digit(needle[0]) && digit(text[start - 1])) || (digit(needle.at(-1)) && digit(text[last + 1]))) continue;
      let close = true;
      for (let k = i + 1; k < i + needle.length; k++) if (at[k]! - at[k - 1]! > 4) close = false;
      if (close) out.push({ page: p.page, start, end: last + 1 });
    }
  }
  return out;
}

const amountIn = (s: string): number | null => (/^[^\d\s]{0,4}\s?\d[\d,]*(?:\.\d{1,2})?$/.test(s) ? Number(s.replace(/[^\d.]/g, "")) : null);

function rangesOf(pages: readonly TextPage[], value: string | number, opts: FindOptions): Range[] {
  const text = String(value).trim();
  const list = [...pages];
  const found: (Range | FoundText)[] = [...findAll(list, { kind: "name", value: text }, opts), ...numberPlaces(list, text)];
  if (ISO_DATE.test(text)) found.push(...findAll(list, { kind: "date", value: text }, opts));
  const amount = typeof value === "number" ? value : amountIn(text);
  if (amount !== null) found.push(...findAll(list, { kind: "amount", value: amount }, opts));
  // Only a part of a longer word: better too much of it than nothing.
  if (!found.length && letters(text).length >= 2) found.push(...findAll(list, { kind: "text", value: text }, opts));
  const seen = new Set<string>();
  return found.flatMap(({ page, start, end }) => {
    const key = `${page}:${start}:${end}`;
    return seen.has(key) ? [] : (seen.add(key), [{ page, start, end }]);
  });
}

// ---------------------------------------------------------------------------------------------
// Places on the paper
// ---------------------------------------------------------------------------------------------
interface Word {
  start: number;
  end: number;
  text: string;
  box: Box;
}

/** The words of a page with their offsets in its text: they come in the same order. */
function wordsOf(page: ExtractedPage): Word[] {
  let at = 0;
  return page.words.flatMap((w) => {
    const start = page.text.indexOf(w.text, at);
    if (start < 0) return [];
    at = start + w.text.length;
    return [{ start, end: at, text: w.text, box: w.box }];
  });
}

/** Lines with words, the shape the detectors read. */
export function toOcrPage(page: ExtractedPage): OcrPage {
  const words = wordsOf(page);
  let at = 0;
  let k = 0;
  const lines = page.text.split("\n").flatMap((text): OcrLine[] => {
    const end = at + text.length;
    const own: Word[] = [];
    while (k < words.length && words[k]!.start < end) own.push(words[k++]!);
    at = end + 1;
    return own.length ? [{ text, box: own.map((w) => w.box).reduce(around), words: own.map((w) => ({ text: w.text, box: w.box })) }] : [];
  });
  return { page: page.page, text: page.text, lines };
}

const around = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

const WIDE = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff01-\uff60\uffe0-\uffe6]/;

/** The part of a word's box that characters `from`..`to` take up. Letters are not equally wide: a Latin word is taken whole. */
function partOf(w: Word, from: number, to: number): Box {
  if (!WIDE.test(w.text)) return w.box;
  while (from > 0 && !WIDE.test(w.text[from]!) && !WIDE.test(w.text[from - 1]!)) from--;
  while (to < w.text.length && !WIDE.test(w.text[to]!) && !WIDE.test(w.text[to - 1]!)) to++;
  const wide = (c: string): number => (WIDE.test(c) ? 1 : 0.55);
  const upTo: number[] = [0];
  for (const c of w.text) for (let i = 0; i < c.length; i++) upTo.push(upTo.at(-1)! + (i === 0 ? wide(c) : 0));
  const all = upTo.at(-1)!;
  // With Latin letters in it the shares are only an estimate.
  const room = [...w.text].every((c) => WIDE.test(c)) ? 0.12 : 0.5;
  const a = Math.max(0, (upTo[from]! - (from > 0 ? room : 0)) / all);
  const b = Math.min(1, (upTo[to]! + (to < w.text.length ? room : 0)) / all);
  const [x0, y0, x1, y1] = w.box;
  const upright = y1 - y0 > 1.5 * (x1 - x0) && w.text.length > 1;
  return upright ? [x0, y0 + a * (y1 - y0), x1, y0 + b * (y1 - y0)] : [x0 + a * (x1 - x0), y0, x0 + b * (x1 - x0), y1];
}

const clamp = (v: number): number => Math.min(1, Math.max(0, v));

/** One box for each line a place runs over, a little larger than the print. */
function boxesFor(words: readonly Word[], r: Range): Box[] {
  const rows: Box[] = [];
  for (const w of words) {
    if (w.end <= r.start || w.start >= r.end) continue;
    const part = partOf(w, Math.max(0, r.start - w.start), Math.min(w.text.length, r.end - w.start));
    const last = rows.at(-1);
    const h = last ? Math.min(last[3] - last[1], part[3] - part[1]) : 0;
    const sameRow = last && Math.min(last[3], part[3]) - Math.max(last[1], part[1]) > 0.5 * h && part[0] >= last[0];
    if (last && sameRow) rows[rows.length - 1] = around(last, part);
    else rows.push(part);
  }
  return rows.map(([x0, y0, x1, y1]) => {
    const dy = 0.1 * (y1 - y0);
    return [clamp(x0 - 0.002), clamp(y0 - dy), clamp(x1 + 0.002), clamp(y1 + dy)];
  });
}

// ---------------------------------------------------------------------------------------------
export interface FindInput {
  /** Text and words of the PDF itself. */
  pages: readonly ExtractedPage[];
  /** What the library knows of the text, also of pages that have none in the PDF. */
  indexed: readonly TextPage[];
  fields: readonly Field[];
  targets: readonly string[];
}

export function findTargets(input: FindInput, opts: FindOptions): Found[] {
  const written = input.pages.filter((p) => p.words.length > 0);
  const words = new Map(written.map((p) => [p.page, wordsOf(p)]));
  const placed: OcrPage[] = written.map(toOcrPage);
  const blind: OcrPage[] = input.indexed.filter((p) => p.text.trim() && !words.has(p.page)).map((p) => ({ page: p.page, text: p.text, lines: [] }));
  const people = input.fields.filter((f) => FIELDS_OF[0]![0].test(f.key)).flatMap(valuesOf).map(String).filter((s) => s.length > 1 && s.length <= 60);
  let known: ReturnType<typeof detectPrivate> | undefined;
  const detected = (): ReturnType<typeof detectPrivate> => (known ??= detectPrivate([...placed, ...blind], { ...(opts.region ? { region: opts.region } : {}), ...(opts.now ? { now: opts.now } : {}), names: people }));

  return plan(input.targets, input.fields).map((s) => {
    const all = [...placed, ...blind];
    const ranges: Range[] = s.values.flatMap((v) => rangesOf(all, v, opts));
    if (s.kinds.length) {
      for (const m of detected().filter((x) => s.kinds.includes(x.kind))) {
        ranges.push({ page: m.page, start: m.start, end: m.end });
        // The same number once more, where nothing beside it tells what it is.
        if (letters(m.text).length >= 5) ranges.push(...rangesOf(all, m.text, opts));
      }
    }
    const regions = [...s.boxes];
    const texts = new Set<string>();
    const unplaced = new Set<number>();
    const done = new Set<string>();
    for (const r of ranges) {
      const key = `${r.page}:${r.start}:${r.end}`;
      if (done.has(key)) continue;
      done.add(key);
      const text = all.find((p) => p.page === r.page)!.text.slice(r.start, r.end).trim();
      if (text) texts.add(text);
      const boxes = boxesFor(words.get(r.page) ?? [], r);
      if (!boxes.length) unplaced.add(r.page);
      for (const box of boxes) regions.push({ page: r.page, box });
    }
    return { target: s.target, regions, texts: [...texts], unplaced: [...unplaced].sort((a, b) => a - b), exact: s.kinds.length === 0 };
  });
}

/** What of `texts` can still be read on the pages. */
export function stillThere(pages: readonly TextPage[], texts: readonly string[], opts: FindOptions): string[] {
  return texts.filter((text) => letters(text).length >= 3 && rangesOf(pages, text, opts).length > 0);
}

/**
 * document.json says a lot of what stands on the pages once more. Fields with what was blacked out go, in
 * whatever notation, and so do tags; from the title only the words themselves.
 */
export function withoutTexts<T extends { title: string; tags: string[]; fields: Field[] }>(meta: T, texts: readonly string[], opts: FindOptions): T {
  const said = [...texts].filter((t) => letters(t).length >= 2);
  const page = (text: string): TextPage[] => [{ page: 1, text }];
  const means = new Set(said.flatMap((t) => [...findAll(page(t), { kind: "date" }, opts), ...findAll(page(t), { kind: "amount" }, opts)].map((f) => f.value)));
  const same = said.map(letters);
  const tells = (v: string | number): boolean => {
    const own = letters(String(v));
    return means.has(String(v)) || (own.length >= 2 && same.some((s) => own === s || (s.length >= 4 && own.includes(s)) || (own.length >= 4 && s.includes(own))));
  };
  let title = meta.title;
  for (const t of [...said].sort((a, b) => b.length - a.length)) {
    for (const r of rangesOf(page(title), t, opts).sort((a, b) => b.start - a.start)) title = `${title.slice(0, r.start)} ${title.slice(r.end)}`;
  }
  if (title !== meta.title) title = title.replace(/[(（[【]\s*[)）\]】]/g, "").replace(/(?:\s*[-–—_·|,，、:：]\s*){2,}/g, " - ").replace(/^[\s\-–—_·|,，、:：]+|[\s\-–—_·|,，、:：]+$/g, "").replace(/\s{2,}/g, " ");
  return { ...meta, title, tags: meta.tags.filter((x) => !tells(x)), fields: meta.fields.filter((f) => !valuesOf(f).some(tells)) };
}
