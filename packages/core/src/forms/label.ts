/**
 * Reading one label of a form: "Date of birth (DD/MM/YYYY)", 「申請人姓名」, "topmostSubform[0].txtFirstName".
 * It is cut into the phrases of `words.ts`, longest first; what is left over is what nobody understood, and
 * the more of that, the less the label is trusted.
 */
import type { Locale } from "@freedomscan/schema";
import { foldAccents, isCjk, isHangul, isKana, toHalfWidth } from "../util/text.ts";
import type { Asked, DateUnit } from "./types.ts";
import { ASKS, FINE, OFFICE, OTHER, OWN, PEOPLE, PUPIL, THINGS, UNITS } from "./words.ts";

type Meaning =
  | { kind: "ask"; ask: Asked; bare: boolean; locale: Locale }
  | { kind: "own"; weak: boolean; pupil: boolean; person: boolean }
  | { kind: "other"; org: boolean }
  | { kind: "office" }
  | { kind: "thing" }
  | { kind: "unit"; unit: DateUnit }
  | { kind: "fine" };

interface Token {
  text: string;
  cjk: boolean;
  /** What stands before it: nothing, a comma or slash, a bracket, the end of a sentence. */
  gap: 0 | 1 | 2 | 3;
  /** In brackets: which ones. */
  paren: number;
  clause: number;
}

/** "No.", "nº", "Nr.", "number": one word. */
const NUMBER = new Set(["n", "no", "nr", "nro", "num", "number", "numero", "nummer", "numeros", "#"]);
const canon = (w: string): string => (NUMBER.has(w) ? "#" : w === "u" ? "und" : w);

function fold(text: string): string {
  return foldAccents(toHalfWidth(text))
    .replace(/[’`´]/g, "'")
    // "d.o.b.", "m.i.", "c.a.p."
    .replace(/\b(?:[a-z]\.){2,}(?![a-z])/g, (m) => `${m.replace(/\./g, "")} `)
    .replace(/n\s?[°º]/g, " # ")
    .replace(/#/g, " # ")
    // "prénom(s)", "Vorname(n)", "alumno/a": the ending in brackets belongs to the word.
    .replace(/([a-z])\((s|n|e|a|en|es|in)\)/g, "$1 $2");
}

function tokens(text: string): Token[] {
  const out: Token[] = [];
  let gap: Token["gap"] = 0;
  let paren = 0;
  let parens = 0;
  let clause = 0;
  const raise = (g: Token["gap"]) => void (gap = Math.max(gap, g) as Token["gap"]);
  const push = (t: string, cjk: boolean) => {
    if (gap === 3 && out.length) clause++;
    out.push({ text: t, cjk, gap: out.length ? gap : 0, paren, clause });
    gap = 0;
  };
  const s = fold(text);
  for (let i = 0; i < s.length; ) {
    const cp = s.codePointAt(i)!;
    const c = String.fromCodePoint(cp);
    if (isCjk(cp) || c === "〒") {
      push(c, true);
      i += c.length;
    } else if (/[a-z0-9]/.test(c) || (cp >= 0xc0 && cp < 0x250)) {
      let e = i + 1;
      while (e < s.length && /[a-z0-9\u00c0-\u024f]/.test(s[e]!)) e++;
      push(canon(s.slice(i, e)), false);
      i = e;
    } else {
      if (/[([{「『【〔]/.test(c)) {
        raise(2);
        paren = ++parens;
      } else if (/[)\]}」』】〕]/.test(c)) {
        raise(2);
        paren = 0;
      } else if (/[,/、・|&+]/.test(c)) raise(1);
      else if (/[;:?!。；：？！\n]/.test(c)) raise(3);
      // A full stop ends a sentence, but not an abbreviation ("Tel. No.", "Geb. am") or a number.
      else if (c === "." && /\s/.test(s[i + 1] ?? "") && (out.at(-1)?.text.length ?? 0) > 4) raise(3);
      else if (c === "#") push("#", false);
      i += c.length;
    }
  }
  return out;
}

const dictionary = new Map<string, Meaning[]>();
/** Lengths of the phrases that start with a word, longest first. */
const starts = new Map<string, number[]>();

const hasSame = (list: readonly Meaning[], m: Meaning): boolean => list.some((x) => JSON.stringify(x) === JSON.stringify(m));

function learn(phrases: string, meaning: (phrase: string, tokens: readonly Token[]) => Meaning): void {
  for (const p of phrases.split("|")) {
    const list = tokens(p.replace(/[?~@]/g, ""));
    if (!list.length) continue;
    const key = list.map((t) => t.text).join(" ");
    const m = meaning(p, list);
    const known = dictionary.get(key);
    if (known) {
      if (!hasSame(known, m)) known.push(m);
    } else dictionary.set(key, [m]);
    const lengths = starts.get(list[0]!.text) ?? [];
    if (!lengths.includes(list.length)) starts.set(list[0]!.text, [...lengths, list.length].sort((a, b) => b - a));
  }
}

/** Built with the first form: nobody pays for it who has none. */
function build(): void {
  if (dictionary.size) return;
  for (const [locale, asks] of Object.entries(ASKS)) {
    for (const [ask, phrases] of Object.entries(asks)) {
      // One character ("市", "인") says as little as a bare word.
      learn(phrases, (p, t) => ({ kind: "ask", ask: ask as Asked, bare: p.endsWith("?") || (t.length === 1 && t[0]!.cjk && !"姓名".includes(t[0]!.text)), locale: locale as Locale }));
    }
  }
  const pupils = new Set(PUPIL.split("|"));
  const people = new Set(PEOPLE.split("|"));
  learn(OWN, (p) => ({ kind: "own", weak: p.startsWith("~"), pupil: pupils.has(p), person: people.has(p.replace("~", "")) }));
  learn(OTHER, (p) => ({ kind: "other", org: p.startsWith("@") }));
  learn("@work", () => ({ kind: "other", org: true }));
  learn(OFFICE, () => ({ kind: "office" }));
  learn(THINGS, () => ({ kind: "thing" }));
  for (const [unit, words] of Object.entries(UNITS)) learn(words, () => ({ kind: "unit", unit: unit as DateUnit }));
  learn(FINE, () => ({ kind: "fine" }));
}

interface Piece {
  /** Empty: nobody knows this word. */
  meanings: readonly Meaning[];
  tokens: readonly Token[];
}

/** A phrase may run over a comma in Latin script ("City, State, ZIP"), over brackets in every script (「電話（公）」). */
function fits(list: readonly Token[], from: number, n: number): boolean {
  for (let i = from + 1; i < from + n; i++) {
    const t = list[i]!;
    if (t.gap === 3 || (t.gap === 1 && t.cjk) || t.cjk !== list[from]!.cjk) return false;
  }
  return true;
}

function pieces(text: string): Piece[] {
  build();
  const list = tokens(text);
  const out: Piece[] = [];
  for (let i = 0; i < list.length; ) {
    let n = 0;
    let meanings: readonly Meaning[] = [];
    for (const len of starts.get(list[i]!.text) ?? []) {
      if (i + len > list.length || !fits(list, i, len)) continue;
      const found = dictionary.get(list.slice(i, i + len).map((t) => t.text).join(" "));
      if (!found) continue;
      [n, meanings] = [len, found];
      break;
    }
    out.push({ meanings, tokens: list.slice(i, i + Math.max(1, n)) });
    i += Math.max(1, n);
  }
  return out;
}

export interface FormLanguage {
  /** Of the labels in Chinese, Japanese or Korean, if there are any. */
  cjk: Locale | null;
  latin: Locale;
}

const isAsian = (l: Locale): boolean => l === "zh-Hant" || l === "zh-Hans" || l === "ja" || l === "ko";

/** Small words that give a language away where the words for things are shared ("firma": a company in German, a signature in Italian). */
const TELLTALE: Partial<Record<Locale, RegExp>> = {
  en: /^(?:the|of|and|your|applicant|please|if|for)$/,
  de: /^(?:der|die|das|des|dem|den|und|oder|ihr|ihre|vom|zum|zur|bei|antragstellers?|antragstellerin)$/,
  fr: /^(?:le|la|les|du|des|et|ou|votre|vos|au|aux|demandeur|demandeuse|soussigne)$/,
  es: /^(?:el|los|las|del|y|su|sus|con|solicitante|paciente|alumno|interesado|declarante)$/,
  it: /^(?:il|lo|gli|di|della|dello|del|e|richiedente|sottoscritto|dichiarante|dati)$/,
  pt: /^(?:o|os|do|da|dos|das|e|em|requerente|aluno|utente|dados)$/,
};

/** The languages the labels of a form are written in, one for each script. */
export function formLanguage(labels: readonly string[], fallback?: Locale): FormLanguage {
  const score = new Map<Locale, number>();
  let kana = 0;
  let hangul = 0;
  for (const label of labels) {
    for (const c of label) {
      const cp = c.codePointAt(0)!;
      if (isKana(cp)) kana++;
      else if (isHangul(cp)) hangul++;
    }
    for (const p of pieces(label)) {
      const own = new Set(p.meanings.flatMap((m) => (m.kind === "ask" ? [m.locale] : [])));
      // A phrase of one language says more than one that five share.
      for (const l of own) score.set(l, (score.get(l) ?? 0) + (p.tokens.length + 1) / own.size);
      for (const t of p.tokens) if (!t.cjk) for (const l of Object.keys(TELLTALE) as Locale[]) if (TELLTALE[l]!.test(t.text)) score.set(l, (score.get(l) ?? 0) + 0.4);
    }
  }
  if (kana > 1) score.set("ja", (score.get("ja") ?? 0) + 1000);
  if (hangul > 1) score.set("ko", (score.get("ko") ?? 0) + 1000);
  const best = (asian: boolean): Locale | null => {
    const list = [...score].filter(([l]) => isAsian(l) === asian);
    const top = Math.max(0, ...list.map(([, n]) => n));
    const even = list.filter(([, n]) => n >= top - 1e-6).map(([l]) => l);
    return !top ? null : fallback && even.includes(fallback) ? fallback : even[0]!;
  };
  return { cjk: best(true), latin: best(false) ?? (fallback && !isAsian(fallback) ? fallback : "en") };
}

export interface FoundAsk {
  ask: Asked;
  bare: boolean;
  /** Words of the same script nobody understood. */
  unknown: number;
  cjk: boolean;
  /** Where it starts, to tell "Name, address" from "Address, name". */
  at: number;
}

export interface LabelRead {
  asks: FoundAsk[];
  own: "sure" | "maybe" | null;
  pupil: boolean;
  /** The label is a person and nothing else: 「申請人」. */
  person: boolean;
  /** Somebody else; `org`: only a company or an office is named. */
  other: "person" | "org" | null;
  office: boolean;
  /** "name", "date" or "number" of something that is no person. */
  thing: boolean;
  units: DateUnit[];
  cjk: boolean;
  latin: boolean;
}

/** Which of its meanings a phrase has in a form of this language. */
function meaningIn(p: Piece, lang: FormLanguage): Meaning | undefined {
  const cjk = p.tokens[0]!.cjk;
  const wanted = cjk ? lang.cjk : lang.latin;
  const asks = p.meanings.filter((m) => m.kind === "ask");
  const rest = p.meanings.find((m) => m.kind !== "ask" && m.kind !== "fine") ?? p.meanings.find((m) => m.kind === "fine");
  const own = asks.find((m) => m.locale === wanted);
  if (own) {
    // "Firma" is an employer in German and a signature in Italian, "pupil" words are never an ask.
    return own;
  }
  if (rest && rest.kind !== "fine") return rest;
  // Traditional and simplified forms borrow from each other, English words stand in forms of every language.
  const near = asks.find((m) => (cjk ? wanted !== "ko" && m.locale.startsWith("zh") : m.locale === "en"));
  if (near) return near;
  if (rest) return rest;
  // Any other language: only what is long enough not to be a word of this one by chance.
  const letters = p.tokens.reduce((n, t) => n + t.text.length, 0);
  return asks[0] && (cjk || letters >= 7) ? asks[0] : undefined;
}

/** `inside`: text in brackets longer than this explains, it doesn't change what is asked. */
const SHORT = 4;

export function readLabel(text: string, lang: FormLanguage): LabelRead {
  const list = pieces(text).map((p) => ({ ...p, meaning: meaningIn(p, lang) }));
  const out: LabelRead = { asks: [], own: null, pupil: false, person: false, other: null, office: false, thing: false, units: [], cjk: false, latin: false };
  let person = false;
  let more = false;
  const size = new Map<number, number>();
  const clauseSize = new Map<number, number>();
  for (const p of list) {
    const t = p.tokens[0]!;
    size.set(t.paren, (size.get(t.paren) ?? 0) + p.tokens.length);
    clauseSize.set(t.clause, (clauseSize.get(t.clause) ?? 0) + p.tokens.length);
    if (t.cjk) out.cjk = true;
    else if (/[a-z]{2}/.test(t.text)) out.latin = true;
  }
  const first = list.find((p) => p.meaning?.kind === "ask");
  const main = first?.tokens[0]!.clause ?? 0;
  const unknown = { cjk: 0, latin: 0 };
  let at = 0;
  for (const [i, p] of list.entries()) {
    const t = p.tokens[0]!;
    at++;
    const aside = t.paren > 0 && size.get(t.paren)! > SHORT;
    // What stands before says whom it is about; a long text behind it is an explanation.
    const later = t.clause > main && clauseSize.get(t.clause)! > SHORT;
    const m = p.meaning;
    if (m?.kind === "unit") out.units.push(m.unit);
    if (aside || later) continue;
    if (!m) {
      // 「一、姓名」, "2a. Name"
      if (/^[一二三四五六七八九十甲乙丙丁]$/.test(t.text) && (list[i + 1]?.tokens[0]!.gap ?? 0) > 0) continue;
      more = true;
      if (t.clause === main && (t.cjk || t.text.length > 1) && !/^[a-z]?\d+[a-z]?$/.test(t.text)) unknown[t.cjk ? "cjk" : "latin"]++;
    } else if (m.kind === "ask") {
      // In Chinese, Japanese and Korean what comes before says whose or what for: 「寵物姓名」 is no name of a person.
      if (t.clause === main && !out.asks.some((a) => a.ask === m.ask && a.cjk === t.cjk)) out.asks.push({ ask: m.ask, bare: m.bare || (t.cjk && unknown.cjk > 0), unknown: 0, cjk: t.cjk, at });
    } else if (m.kind === "own") {
      if (!(out.own === "sure")) out.own = m.weak ? "maybe" : "sure";
      out.pupil ||= m.pupil;
      if (m.person) person = true;
    } else if (m.kind === "other") {
      if (out.other !== "person") out.other = m.org ? "org" : "person";
    } else if (m.kind === "office") out.office = true;
    else if (m.kind === "thing" && t.clause === main) out.thing = true;
  }
  out.person = person && !more && !out.asks.length && !out.other && !out.office && !out.thing;
  for (const a of out.asks) a.unknown = a.cjk ? Math.ceil(unknown.cjk / 2) : unknown.latin;
  return out;
}

/** Parts of a path that every program writes. */
const PROGRAM = /^(?:topmostsubform|form\d*|#?subform\d*|page\d*|table\d*|row\d*|cell\d*|section\d*|body|root|data|undefined|text\d*|field\d*|untitled\d*|fill)$/i;

/** "form1[0].Page1[0].EmergencyContact.txtFirstName_2[0]" → "Emergency Contact First Name". */
export function wordsOfName(name: string): string {
  return name
    .split(".")
    .map((s) => s.replace(/\[\d+\]/g, "").replace(/[_\s]\d+$/, (m, at: number, all: string) => (/(?:addr|address|line)$/i.test(all.slice(0, at)) && !m.startsWith("_") ? m : "")))
    .filter((s) => s && !PROGRAM.test(s))
    .map((s) =>
      s
        .replace(/[_-]+/g, " ")
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
        .replace(/([A-Za-z])(\d)/g, "$1 $2")
        .replace(/(\d)([A-Za-z])/g, "$1 $2"),
    )
    .join(" ")
    .trim();
}
