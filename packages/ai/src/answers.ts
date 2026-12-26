/**
 * The way back for people without a key: the answer of the AI app on the phone to a `buildHandoff`
 * request, brought back through the clipboard. It was written for a person, so it is read leniently,
 * and whatever cannot be found in the text is left out.
 *
 *   const result = readAnswer("coedit", input, await Clipboard.getStringAsync());   // null: no answer to this
 */
import { diffText, toDoc, type ProofEdit, type ProofKind, type TextEdit, type TextPage } from "@freedomscan/core";
import type { AiInputs, AiOutputs, TranslatedBlock } from "./client-types.ts";
import { compareFacts } from "./features/facts.ts";
import { bareLatex } from "./features/formula.ts";
import { fold } from "./features/parts.ts";
import { parseStyled, styledToText } from "./features/styled.ts";
import { plainAnswer } from "./features/write.ts";
import { isRequest, translatable } from "./handoff.ts";

export type AnswerTask = "translate" | "proofread" | "polish" | "coedit" | "beautify" | "readFormula";

export function readAnswer<K extends AnswerTask>(task: K, input: AiInputs[K], answer: string): AiOutputs[K] | null {
  const text = answer.replace(/\r\n?/g, "\n").trim();
  if (!text || isRequest(task, input, text)) return null;
  const read: { [T in AnswerTask]: (input: AiInputs[T]) => AiOutputs[T] | null } = {
    translate(q) {
      const asked = translatable(q);
      const said = pieces(text, asked.map((b) => b.text));
      if (!said) return null;
      return {
        blocks: q.blocks.map((b): TranslatedBlock => {
          const i = asked.indexOf(b);
          const next = i < 0 ? b.text : said.get(i);
          return { id: b.id, source: b.text, text: next ?? b.text, status: next === undefined ? "failed" : next === b.text.trim() || i < 0 ? "kept" : "done" };
        }),
      };
    },
    readFormula(q) {
      const list = formulas(text);
      const one = q.images.length === list.length;
      return list.length > 0 ? { formulas: list.map((latex, i) => ({ latex, image: one ? i : 0 })) } : null;
    },
    polish(q) {
      const next = plainAnswer(text, q.text);
      if (next === q.text.trim() || !related(q.text, next, 0.12)) return null;
      return { text: next, diff: diffText(q.text.trim(), next), facts: compareFacts(q.text, next) };
    },
    beautify(q) {
      const document = parseStyled(plainAnswer(text, q.text), "report");
      if (!related(q.text, styledToText(document), 0.4)) return null;
      return { document, facts: compareFacts(q.text, styledToText(document)) };
    },
    coedit(q) {
      const edits = place(q.pages, changes(text));
      return edits.length > 0 ? { edits: edits.map(({ reason: _, ...e }) => e) } : null;
    },
    proofread(q) {
      const edits = place(q.pages, changes(text));
      return edits.length > 0 ? { edits: edits.map((e): ProofEdit => ({ ...e, kind: kindOf(e.before, e.after ?? ""), severity: "warning", reason: e.reason ?? "" })) } : null;
    },
  };
  return read[task](input);
}

const SET_APART = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|^```(?:latex|tex|math)?[ \t]*\n([\s\S]+?)\n[ \t]*```|(\\begin\{(equation|align|gather|aligned|cases|displaymath)\*?\}[\s\S]+?\\end\{\5\*?\})/gm;
const IN_LINE = /\\\((.+?)\\\)|(?<!\\)\$(?=\S)((?:\\.|[^$\\\n])+?)(?<=\S)\$(?!\d)/g;

/** LaTeX in an answer: what is set apart from the text, else what stands inside it, else an answer that is nothing but LaTeX. */
function formulas(text: string): string[] {
  const find = (re: RegExp): string[] => [...text.matchAll(re)].map((m) => bareLatex(m[1] ?? m[2] ?? m[3] ?? m[4] ?? "")).filter(Boolean);
  const list = find(SET_APART);
  if (list.length === 0) list.push(...find(IN_LINE));
  if (list.length === 0 && /\\[a-zA-Z]{2,}|[_^]\{?[\w+-]/.test(text) && !/:\/\/|\p{Script=Han}{4}|(?:[a-z]{2,} ){4}/u.test(text)) list.push(...text.split(/\n\s*\n/).map(bareLatex).filter(Boolean));
  return list;
}

const BRACKETS = /^[ \t>*_#-]*[[［【](\d{1,4})[\]］】][*_]*[ \t:：.、]*/gm;
const NUMBERS = /^[ \t>*_#-]*[（(]?(\d{1,4})[.)）、][*_]*[ \t]*/gm;

/** Translations by the number of their piece, or by their order when the app left the numbers out. */
function pieces(text: string, asked: readonly string[]): Map<number, string> | null {
  const long = (s: string): number => s.replace(/\s+/g, "").length;
  if (asked.length === 1) {
    const next = plainAnswer(text, asked[0]!).replace(/^\s*[[［【]1[\]］】]\s*/, "");
    const k = long(next) / Math.max(4, long(asked[0]!));
    return k > 0.12 && k < 9 && next !== asked[0]!.trim() ? new Map([[0, next]]) : null;
  }
  const numbered = (number: RegExp): Map<number, string> | null => {
    const marks = [...text.matchAll(number)];
    const found = new Map<number, string>();
    marks.forEach((m, k) => {
      const i = Number(m[1]) - 1;
      if (i < 0 || i >= asked.length || found.has(i)) return;
      let own = text.slice(m.index + m[0].length, marks[k + 1]?.index).trim();
      // What an app says at the end is no part of the last piece.
      if (!asked[i]!.includes("\n\n")) own = own.split(/\n\s*\n/)[0]!.trim();
      if (own) found.set(i, own.replace(/\*\*(.+?)\*\*/g, "$1"));
    });
    return found.size >= asked.length / 2 ? found : null;
  };
  const inOrder = (gap: RegExp): Map<number, string> | null => {
    const list = text.split(gap).map((s) => s.trim()).filter(Boolean);
    return list.length === asked.length && list.some((s, i) => s !== asked[i]!.trim()) ? new Map(list.entries()) : null;
  };
  // Lists have numbers of their own, so the order counts more than plain ones.
  return numbered(BRACKETS) ?? inOrder(/\n\s*\n/) ?? numbered(NUMBERS) ?? inOrder(/\n/);
}

/** The clipboard can hold anything: an answer shares pieces of words with the text it is about. */
function related(a: string, b: string, least: number): boolean {
  const pairs = (s: string): Set<string> => {
    const t = fold(s).replace(/[\s\p{P}|]+/gu, "");
    return new Set(Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2)));
  };
  const [x, y] = [pairs(a), pairs(b)];
  if (x.size < 12) return y.size > 0;
  let same = 0;
  for (const p of y) if (x.has(p)) same++;
  return same / Math.min(x.size, Math.max(1, y.size)) >= least;
}

interface Change {
  before: string;
  after: string;
  reason?: string;
}

const ARROW = /\s*(?:→|⟶|➔|➜|⇒|⟹|=>|-{1,2}>|—>)\s*/;
const MARKER = /^\s*(?:>\s*)?(?:[-*•‣·+]\s+|(?:\d{1,3}|[a-z])[.)、．]\s*|[（(]\d{1,3}[)）]\s*|[①-⑳]\s*)?(?:(?:\[p\.\d+\]|第\s*\d+\s*[行處处頁页條条点點]|p(?:age)?\.?\s*\d+|line\s+\d+)\s*[:：,，]?\s*)?/i;
const LABEL = /^(?:原文|原|錯|错|誤|误|舊|旧|before|old|wrong|original)\s*[:：]\s*/i;
const LABEL_NEW = /^(?:新文字|改為|改为|新|對|对|正|after|new|right|corrected)\s*[:：]\s*/i;
const DELETED = /^[（(]?(?:刪除|删除|刪去|删去|刪掉|删掉|deleted?|removed?)[)）]?$/i;
const QUOTES: [string, string][] = [["「", "」"], ["『", "』"], ["“", "”"], ["\"", "\""], ["‘", "’"], ["'", "'"], ["«", "»"], ["„", "“"], ["`", "`"]];

/** Without the quotes and stars an app puts around words; quotes that are part of the text have a partner inside. */
function bare(s: string): string {
  let out = s.trim().replace(/^(\*{1,3}|_{2})(.+)\1$/, "$2").replace(/\*\*(.+?)\*\*/g, "$1").trim();
  for (const [a, b] of QUOTES) if (out.length > 2 && out.startsWith(a) && out.endsWith(b) && !out.slice(1, -1).includes(a)) out = out.slice(1, -1).trim();
  return out;
}

/** 「錯 → 對（原因）」 per line, or the rows of a table. */
function changes(text: string): Change[] {
  const out: Change[] = [];
  const add = (from: string, to: string, why?: string): void => {
    const before = bare(from.replace(LABEL, ""));
    let after = to.trim().replace(LABEL_NEW, "");
    let reason = why?.trim();
    const tail = /^(.+?)\s*[（(]([^()（）]{2,240})[)）]\s*[。.]?$/.exec(after);
    // A bracket at the end is the reason, unless the old words end with one, too.
    if (tail && !/[)）]$/.test(before)) {
      after = tail[1]!;
      reason ??= tail[2];
    }
    after = DELETED.test(after.trim()) ? "" : bare(after);
    if (before && before !== after) out.push({ before, after, ...(reason ? { reason: bare(reason) } : {}) });
  };
  for (const line of text.split("\n")) {
    if (/^\s*\|.*\|/.test(line)) {
      const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      if (/^\d{0,3}$/.test(cells[0] ?? "") && cells.length > 2) cells.shift();
      const inside = cells.find((c) => ARROW.test(c));
      if (inside) {
        const [a, b] = inside.split(ARROW);
        add(a ?? "", b ?? "", cells.find((c) => c !== inside));
      } else if (cells.length >= 2 && !cells.every((c) => /^:?-+:?$/.test(c))) add(cells[0]!, cells[1]!, cells[2]);
      continue;
    }
    const [a, b, ...more] = line.replace(MARKER, "").split(ARROW);
    if (a && b !== undefined && more.length === 0) add(a, b);
  }
  return out;
}

const wordy = (c: string | undefined): boolean => c !== undefined && /[A-Za-zÀ-ɏ0-9]/.test(c);

/** Every place the old words stand at. Listed once they are meant everywhere, listed several times one after the other. */
function place(pages: readonly TextPage[], list: readonly Change[]): (TextEdit & { reason?: string })[] {
  const texts = pages.map((p) => ({ page: p.page, raw: p.text, folded: fold(p.text) }));
  const doc = toDoc(pages);
  const taken: { page: number; start: number; end: number }[] = [];
  const out: (TextEdit & { reason?: string })[] = [];
  const groups = new Map<string, Change[]>();
  for (const c of list) groups.set(fold(c.before), [...(groups.get(fold(c.before)) ?? []), c]);
  // Longer words first: they say more exactly what is meant.
  for (const [q, same] of [...groups].sort((a, b) => b[0].length - a[0].length)) {
    const found: { page: number; start: number; end: number; raw: string }[] = [];
    for (const t of texts) {
      for (let at = t.folded.indexOf(q); at >= 0; at = t.folded.indexOf(q, at + q.length)) {
        const end = at + q.length;
        if ((wordy(q[0]) && wordy(t.raw[at - 1])) || (wordy(q[q.length - 1]) && wordy(t.raw[end]))) continue;
        if (!taken.some((x) => x.page === t.page && x.start < end && at < x.end)) found.push({ page: t.page, start: at, end, raw: t.raw.slice(at, end) });
      }
    }
    // One or two letters that stand in many places: nobody can tell which one is meant.
    if (same.length === 1 && found.length > 1 && q.length < 3 && !/\d/.test(q)) continue;
    found.forEach((f, i) => {
      const c = same.length === 1 ? same[0]! : same[i];
      if (!c || c.after === f.raw) return;
      taken.push(f);
      const box = doc.box(f.page, f.start, f.end);
      out.push({ id: "", page: f.page, start: f.start, end: f.end, before: f.raw, after: c.after, ...(box ? { box } : {}), source: "ai", confidence: 0.75, ...(c.reason ? { reason: c.reason } : {}) });
    });
  }
  const order = new Map(pages.map((p, i) => [p.page, i]));
  return out.sort((a, b) => order.get(a.page)! - order.get(b.page)! || a.start - b.start).map((e, i) => ({ ...e, id: `h${i + 1}` }));
}

function kindOf(before: string, after: string): ProofKind {
  const letters = (s: string): string => s.replace(/[\s\p{P}]/gu, "");
  if (letters(before) === letters(after)) return "punctuation";
  if (/^[\u3400-\u9fff]+$/.test(before) && before.length === after.length) return "wrong_char";
  return /^\S+$/.test(before) && /^[A-Za-zÀ-ɏ'’-]+$/.test(before) ? "typo" : "grammar";
}
