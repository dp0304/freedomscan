/** Compares what the app makes of a paper (type, name, fields, reminders) with what a person reads on it. */
import { buildDocumentName, documentDateFor, processCapture, subjectId } from "@freedomscan/core";
import { toOcrPages } from "../../src/document.ts";
import { type DocumentField, readDocumentFields } from "../../src/finance/fields.ts";
import type { DocPage } from "../../src/types.ts";
import type { Country, Paper, PaperType, Truth, Want } from "../papers/common.ts";
import { similarity } from "./alike.ts";

type Capture = Parameters<typeof processCapture>[0];
type Locale = Capture["locale"];

/** "Today" for all papers. */
export const NOW = new Date("2026-12-20T04:00:00Z");
/** The app asks below this (`CONFIDENCE.high`). */
const SURE = 0.85;

/** The language of the phone (the app has none of its own for the other scripts yet); its region is "intl-us" in every edition but the Chinese one. */
export const HOME: Record<Country, Locale> = { TW: "zh-Hant", CN: "zh-Hans", HK: "zh-Hant", US: "en", JP: "ja", DE: "de", FR: "fr", RU: "en", UA: "en", GR: "en", EG: "en", SA: "en", AE: "en", MA: "fr", IR: "en", IN: "en", TH: "en", BG: "en", RS: "en", MK: "en", BY: "en", KZ: "en", KG: "en", MN: "en", NP: "en", KR: "ko", ES: "es", MX: "es", AR: "es", CO: "es", PT: "pt", BR: "pt", IT: "it" };

/**
 * slip: the right place, with a character misread or a word too many; only for texts, never for
 * amounts, dates and numbers. extra: a value for something that does not stand on the paper.
 */
export type Mark = "right" | "slip" | "wrong" | "missing" | "extra";

export interface FieldMark {
  key: string;
  mark: Mark;
  /** The app takes the value without asking. */
  sure: boolean;
  confidence?: number;
  want?: string;
  got?: string;
}

export interface PaperMark {
  type: { got: PaperType; right: boolean; confidence: number };
  name: { got: string; want: string; mark: "right" | "slip" | "wrong" };
  /** The app shows no question at all for this paper. */
  silent: boolean;
  fields: FieldMark[];
  /** Reminders on a day that is not on the paper. */
  wrongReminders: string[];
}

const NUMBERS = new Set(["idNumber", "passportNumber", "licenseNumber", "accountNumber", "accountLast4", "cardLast4", "policyNumber", "memberId", "invoiceNumber", "formNumber", "serialNumber", "model", "phone", "email", "website", "taxpayerId", "flight"]);
const NEVER = new Set(["category", "fields"]);

const bare = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
const isDate = (s: string): boolean => /^\d{4}-\d{2}(?:-\d{2})?(?:\/|$)/.test(s);
const MONEY = /^(-?\d+(?:\.\d+)?) ([A-Z]{3})$/;

function compare(key: string, want: string | number, f: DocumentField): "right" | "slip" | "wrong" {
  const got = f.value;
  if (typeof want === "number") return Number(got) === want ? "right" : "wrong";
  const money = MONEY.exec(want);
  if (money) return typeof got === "number" && Math.abs(got - +money[1]!) < 0.005 && (!f.currency || f.currency === money[2]) ? "right" : "wrong";
  const text = Array.isArray(got) ? got.join(", ") : String(got);
  if (key === "subject") return subjectId(text) === want ? "right" : "wrong";
  const [a, b] = [bare(text), bare(want)];
  if (a === b) return "right";
  if (isDate(want) || NUMBERS.has(key) || typeof got === "number") return "wrong";
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return similarity(a, b) >= 0.75 || (short.length >= 2 && long.includes(short) && short.length >= 0.55 * long.length) ? "slip" : "wrong";
}

const RANK = { right: 0, slip: 1, wrong: 2 } as const;
const choices = (w: Want): readonly (string | number)[] => (Array.isArray(w) ? w : typeof w === "object" ? (w as { all: readonly string[] }).all : [w as string | number]);

function gradeField(key: string, want: Want, f: DocumentField): "right" | "slip" | "wrong" {
  if (typeof want === "object" && !Array.isArray(want)) {
    const list = Array.isArray(f.value) ? f.value : [String(f.value)];
    const marks = (want as { all: readonly string[] }).all.map((w) => list.map((v) => compare(key, w, { ...f, value: v })).reduce<"right" | "slip" | "wrong">((a, b) => (RANK[b] < RANK[a] ? b : a), "wrong"));
    const worst = marks.reduce<"right" | "slip" | "wrong">((a, b) => (RANK[b] > RANK[a] ? b : a), "right");
    return worst === "right" && list.length > marks.length ? "slip" : worst;
  }
  return choices(want).map((w) => compare(key, w, f)).reduce<"right" | "slip" | "wrong">((a, b) => (RANK[b] < RANK[a] ? b : a), "wrong");
}

export function gradeFields(paper: Paper, truth: Truth, got: readonly DocumentField[]): FieldMark[] {
  const out: FieldMark[] = [];
  const show = (v: unknown): string => (Array.isArray(v) ? v.join(" + ") : String(v));
  for (const [key, want] of Object.entries(truth)) {
    if (paper.open?.includes(key)) continue;
    const f = got.find((x) => x.key === key);
    const wanted = choices(want).map(String).join(" | ");
    if (!f) out.push({ key, mark: "missing", sure: false, want: wanted });
    else out.push({ key, mark: gradeField(key, want, f), sure: f.confidence >= SURE, confidence: f.confidence, want: wanted, got: show(f.value) + (f.currency ? ` ${f.currency}` : "") });
  }
  for (const f of got) {
    if (f.key in truth || NEVER.has(f.key) || paper.open?.includes(f.key)) continue;
    out.push({ key: f.key, mark: "extra", sure: f.confidence >= SURE, confidence: f.confidence, got: show(f.value) });
  }
  return out;
}

/** The names the app would give when it had read everything right. */
function names(paper: Paper, type: PaperType, truth: Truth, locale: Locale): string[] {
  const field = (key: string, v: string | number): DocumentField => {
    const m = typeof v === "string" ? MONEY.exec(v) : null;
    if (m) return { key, value: +m[1]!, currency: m[2]!, confidence: 1 };
    return { key, value: v, confidence: 1 };
  };
  let sets: DocumentField[][] = [[]];
  for (const [key, want] of Object.entries(truth)) {
    if (key === "currency" || key === "status") continue;
    const list = key === "parties" ? choices(want).map((v) => ({ key, value: [String(v)], confidence: 1 })) : choices(want).map((v) => field(key, v));
    sets = sets.flatMap((s) => list.map((f) => [...s, f])).slice(0, 400);
  }
  return [...new Set(sets.map((fields) => buildDocumentName({ type, fields, documentDate: documentDateFor(type, fields), capturedAt: NOW.toISOString(), ...(paper.mode ? { mode: paper.mode } : {}) }, { locale })))];
}

function gradeName(got: string, wanted: readonly string[]): { want: string; mark: "right" | "slip" | "wrong" } {
  const digits = (s: string) => (s.match(/\d/g) ?? []).join("");
  let best: { want: string; mark: "right" | "slip" | "wrong"; like: number } = { want: wanted[0] ?? "", mark: "wrong", like: 0 };
  for (const want of wanted) {
    const like = similarity(bare(got), bare(want));
    const mark = bare(got) === bare(want) ? "right" : like >= 0.75 && digits(got) === digits(want) ? "slip" : "wrong";
    if (RANK[mark] < RANK[best.mark] || (mark === best.mark && like > best.like)) best = { want, mark, like };
  }
  return best;
}

/** `locale`: the language of the phone, when it is not that of the paper's country. */
export function gradePaper(paper: Paper, page: DocPage, locale: Locale = HOME[paper.country]): PaperMark {
  const layouts = [page];
  const pages = toOcrPages(layouts);
  const request = { locale, region: "intl-us", now: NOW } as const;
  const read = (type: PaperType) => readDocumentFields({ doc: layouts, type, ...request }).fields;
  const app = processCapture({ pages, ...request, ...(paper.mode ? { mode: paper.mode } : {}), utcOffsetMinutes: 480, readFields: read });
  const got = app.classification.type;
  const truth = got === paper.type ? paper.truth : paper.also?.[got];
  // The user puts a wrong type right with one tap and the fields are read again: they are graded for the right type.
  const type = truth ? got : paper.type;
  const fields = gradeFields(paper, truth ?? paper.truth, truth ? app.meta.fields : read(paper.type));
  const wanted = [...[[paper.type, paper.truth] as const, ...(Object.entries(paper.also ?? {}) as [PaperType, Truth][])].flatMap(([t, w]) => names(paper, t, w, locale)), ...(paper.names ?? [])];
  const dates = new Set(Object.values(truth ?? {}).flatMap((w) => choices(w)).flatMap((v) => String(v).split("/")));
  return {
    type: { got, right: type === got, confidence: app.classification.confidence },
    name: { got: app.fileName, ...gradeName(app.fileName, wanted) },
    silent: !app.needsReview,
    fields,
    wrongReminders: app.meta.reminders.filter((r) => !dates.has(r.dueDate) && !paper.open?.includes(r.fieldKey ?? "")).map((r) => `${r.fieldKey} ${r.dueDate}`),
  };
}
