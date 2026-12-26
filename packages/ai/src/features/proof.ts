import { coeditByRules, hanFold, mergeProof, proofread as proofreadByRules, type ProofEdit, type ProofKind, type ProofResult, type TextEdit, type TextPage } from "@freedomscan/core";
import { z } from "zod";
import type { ProofreadInput } from "../client-types.ts";
import { AiInputError } from "../errors.ts";
import { documentBlock, promptLang, systemPrompt, typed, writeIn } from "../prompt-text.ts";
import { estimateTokens, Finder, group, numbered, rowsOf, withText, type Place, type Row } from "./parts.ts";
import type { Task, TaskContext } from "./types.ts";

/** 糾錯 and 協改: the model names lines and quotes words, we find the exact place in the original. */

const hasText = (pages: readonly TextPage[]): boolean => withText(pages).some((p) => p.text.trim() !== "");

function partsOf(pages: readonly TextPage[], c: TaskContext): Row[][] {
  return group(rowsOf(withText(pages)), (r) => estimateTokens(r.text) + 3, Math.min(c.local ? 1200 : 3500, Math.floor(c.context / 4)));
}

const sendPlan = (pages: readonly TextPage[], c: TaskContext): { text: string; images: []; calls: number } => {
  const parts = partsOf(pages, c);
  return { text: parts.flat().map((r) => r.text).join("\n"), images: [], calls: parts.length };
};

// ---------------------------------------------------------------------------------------------
// 糾錯
// ---------------------------------------------------------------------------------------------

/** The last one is what an unknown word falls back to: a matter of taste, never an "error". */
const KINDS = ["typo", "wrong_char", "grammar", "punctuation", "repeated", "inconsistent", "date", "amount", "style"] as const satisfies readonly ProofKind[];
const Found = z.object({ edits: z.array(z.object({ line: z.number().int(), before: z.string(), after: z.string().nullable(), kind: z.enum(KINDS), reason: z.string() })) });
type RawEdit = z.infer<typeof Found>["edits"][number];

const WEIGHT: Record<(typeof KINDS)[number], [ProofEdit["severity"], number]> = {
  typo: ["error", 0.8],
  wrong_char: ["error", 0.8],
  grammar: ["error", 0.7],
  repeated: ["error", 0.75],
  punctuation: ["warning", 0.7],
  inconsistent: ["warning", 0.7],
  date: ["warning", 0.7],
  amount: ["warning", 0.7],
  style: ["hint", 0.5],
};

function proofPrompt(input: ProofreadInput, part: readonly Row[], c: TaskContext): { system: string; user: string } {
  const lang = promptLang(c.locale);
  const style = input.scope === "style";
  const text = part.map((r) => r.text).join("\n");
  const right = (input.ignore ?? []).map((w) => typed(w, 60)).filter((w) => w && text.includes(w));
  const task = {
    en: [
      "Find the mistakes in the text. Every line starts with its number and \"|\".",
      "- Report what is certainly wrong: spelling, wrong characters, grammar, punctuation, doubled words, and names, dates or amounts that contradict each other.",
      style ? "- Also report clumsy or unclear wording (kind \"style\") with a better one." : "- Leave style, dialect and old-fashioned wording alone.",
      "- \"line\": number of the line. \"before\": the wrong words exactly as they stand there, as few as possible. \"after\": the same words corrected.",
      "- Names, dates and amounts that contradict each other: \"after\" is null; say in \"reason\" what does not fit. Never decide which number is right.",
      "- Keep the language and the script. The text was recognised from paper: ignore odd line breaks.",
      "- \"kind\": typo, wrong_char, grammar, punctuation, repeated, inconsistent, date, amount or style. \"reason\": a few words.",
      "- No mistakes: {\"edits\":[]}.",
      right.length > 0 && `- These are right: ${right.join(", ")}.`,
    ],
    "zh-Hant": [
      "找出文字裡的錯誤。每行開頭是行號和「|」。",
      "- 只列確定有錯的地方：錯字、別字、語法、標點、重複的字詞，以及前後矛盾的姓名、日期、金額。",
      style ? "- 也列出不通順或不清楚的句子（kind 寫 style），並給出更好的寫法。" : "- 不要改文風、方言和舊式用語。",
      "- 「line」：行號。「before」：照抄原文中錯的詞語，越短越好。「after」：同一段詞語改正後的樣子。",
      "- 姓名、日期、金額前後矛盾時，「after」填 null，在「reason」說明哪裡對不上，不要自己決定哪個數字才對。",
      "- 保持原文的語言和繁簡字體。文字是從紙本辨識來的，不用管奇怪的換行。",
      "- 「kind」：typo、wrong_char（錯別字）、grammar、punctuation、repeated、inconsistent、date、amount 或 style。「reason」：幾個字說明原因。",
      "- 沒有錯誤就回答 {\"edits\":[]}。",
      right.length > 0 && `- 這些寫法是對的：${right.join("、")}。`,
    ],
    "zh-Hans": [
      "找出文字里的错误。每行开头是行号和“|”。",
      "- 只列确定有错的地方：错字、别字、语法、标点、重复的字词，以及前后矛盾的姓名、日期、金额。",
      style ? "- 也列出不通顺或不清楚的句子（kind 写 style），并给出更好的写法。" : "- 不要改文风、方言和旧式用语。",
      "- “line”：行号。“before”：照抄原文中错的词语，越短越好。“after”：同一段词语改正后的样子。",
      "- 姓名、日期、金额前后矛盾时，“after”填 null，在“reason”说明哪里对不上，不要自己决定哪个数字才对。",
      "- 保持原文的语言和繁简字体。文字是从纸本识别来的，不用管奇怪的换行。",
      "- “kind”：typo、wrong_char（错别字）、grammar、punctuation、repeated、inconsistent、date、amount 或 style。“reason”：几个字说明原因。",
      "- 没有错误就回答 {\"edits\":[]}。",
      right.length > 0 && `- 这些写法是对的：${right.join("、")}。`,
    ],
  }[lang];
  const sample = { en: ["recieve", "receive", "typo", "spelling"], "zh-Hant": ["以經", "已經", "wrong_char", "「已」誤寫成「以」"], "zh-Hans": ["以经", "已经", "wrong_char", "“已”误写成“以”"] }[lang];
  return {
    system: systemPrompt(c.locale, [...task.filter((x): x is string => !!x), writeIn(c.locale)], { edits: [{ line: 3, before: sample[0], after: sample[1], kind: sample[2], reason: sample[3] }] }),
    user: documentBlock(numbered(part)),
  };
}

const WORD = /[A-Za-zÀ-ɏЀ-ӿ0-9'’-]/;

/** A model that rewrites a whole sentence for one wrong letter: only the words that differ. */
export function narrow(place: Pick<Place, "start" | "text">, after: string): { start: number; before: string; after: string } {
  const before = place.text;
  if (before.length <= 12) return { start: place.start, before, after };
  let a = 0;
  while (a < before.length && a < after.length && before[a] === after[a]) a++;
  let z = 0;
  while (z < before.length - a && z < after.length - a && before[before.length - 1 - z] === after[after.length - 1 - z]) z++;
  // Whole words, and never less than a character: an edit without a "before" could not be shown.
  while (a > 0 && WORD.test(before[a - 1]!) && (WORD.test(before[a] ?? "") || WORD.test(after[a] ?? ""))) a--;
  while (z > 0 && WORD.test(before[before.length - z]!) && (WORD.test(before[before.length - z - 1] ?? "") || WORD.test(after[after.length - z - 1] ?? ""))) z--;
  if (before.length - a - z < 1) {
    if (a > 0) a--;
    else z--;
  }
  // Not through the middle of a character that takes two units.
  if (/[\uD800-\uDBFF]/.test(before[a - 1] ?? "")) a--;
  if (/[\uDC00-\uDFFF]/.test(before[before.length - z] ?? "")) z--;
  return { start: place.start + a, before: before.slice(a, before.length - z), after: after.slice(a, after.length - z) };
}

const noDigits = (s: string): string => s.replace(/[0-9０-９]/g, "");
const onlyDigits = (s: string): string => s.replace(/[^0-9０-９]/g, "");

function toProofEdit(raw: RawEdit, place: Place, id: string): ProofEdit | null {
  const [severity, confidence] = WEIGHT[raw.kind];
  const base = { id, page: place.page, kind: raw.kind, severity, reason: raw.reason.trim(), source: "ai" as const, confidence, ...(place.box ? { box: place.box } : {}) };
  const after = raw.after === null ? null : raw.after.trim();
  const whole = { start: place.start, end: place.end, before: place.text };
  // Nothing to put there: something is wrong here, the user looks. (Doubled words may simply go.)
  if (after === null || (after === "" && raw.kind !== "repeated" && raw.kind !== "punctuation")) return { ...base, ...whole, after: null };
  if (after === place.text) return null;
  // Traditional to Simplified, full width to half: not a mistake, and never asked for.
  if (hanFold(after) === hanFold(place.text)) return null;
  // The model cannot know which number is right.
  if (noDigits(after) === noDigits(place.text) && onlyDigits(after) !== onlyDigits(place.text)) return { ...base, ...whole, after: null, options: [after] };
  const n = narrow(place, after);
  return { ...base, start: n.start, end: n.start + n.before.length, before: n.before, after: n.after };
}

/** Without the edits that would change a word the user said is right. */
function respect(result: ProofResult, ignore: readonly string[], pages: readonly TextPage[]): ProofResult {
  const words = ignore.map((w) => w.trim()).filter(Boolean);
  if (words.length === 0) return result;
  const text = new Map(pages.map((p) => [p.page, p.text]));
  return {
    edits: result.edits.filter(
      (e) =>
        !words.some((w) => {
          if (e.after?.includes(w)) return false;
          const from = Math.max(0, e.start - w.length + 1);
          const at = (text.get(e.page) ?? "").indexOf(w, from);
          return at >= 0 && at < Math.max(e.end, e.start + 1);
        }),
    ),
  };
}

export const proofread: Task<"proofread"> = {
  quality: () => "fast",
  check(input) {
    if (!hasText(input.pages)) throw new AiInputError("No text to check");
  },
  plan: (input, c) => sendPlan(input.pages, c),
  async run(input, c) {
    const pages = withText(input.pages);
    const rules = proofreadByRules(pages, { locale: c.locale });
    const parts = partsOf(pages, c);
    const finder = new Finder(pages, parts.flat());
    const found: ProofEdit[][] = parts.map(() => []);
    const result = (): ProofResult => respect(mergeProof(rules, { edits: found.flat() }), input.ignore ?? [], pages);
    c.emit(result());
    let finished = 0;
    await c.each(parts, async (part, n) => {
      const take = (edits: readonly RawEdit[]): number => {
        const places = finder.locate(edits.map((e) => ({ quote: e.before, line: e.line })));
        found[n] = edits.flatMap((e, i) => (places[i] ? (toProofEdit(e, places[i]!, `a${n + 1}-${i + 1}`) ?? []) : []));
        return places.filter((p) => !p).length;
      };
      const answer = await c.json({
        name: "corrections",
        schema: Found,
        ...proofPrompt(input, part, c),
        effort: "low",
        onPartial(v, complete) {
          take(complete ? v.edits : v.edits.slice(0, -1));
          c.emit(result());
        },
      });
      // Words that are not in the text cannot be shown: say so when it is more than a slip.
      if (take(answer.edits) > Math.max(1, answer.edits.length / 2)) c.warn("incomplete");
      c.progress(++finished, parts.length);
    });
    return result();
  },
};

// ---------------------------------------------------------------------------------------------
// 協改
// ---------------------------------------------------------------------------------------------

const Changes = z.object({ edits: z.array(z.object({ line: z.number().int(), before: z.string(), after: z.string().nullable() })), note: z.string() });

function coeditPrompt(instruction: string, part: readonly Row[], c: TaskContext): { system: string; user: string } {
  const lang = promptLang(c.locale);
  const task = {
    en: [
      "Change the text as the user wishes. Every line starts with its number and \"|\".",
      "- List every place that has to change, each one separately, also when the same words come again.",
      "- \"line\": number of the line. \"before\": the words exactly as they stand there, as few as possible. \"after\": what goes there instead, in the notation of that place (date format, currency, language). \"after\": \"\" deletes them.",
      "- Change nothing the user did not ask for.",
      "- \"note\": one short sentence when something is unclear or nothing fits, otherwise \"\".",
    ],
    "zh-Hant": [
      "照使用者的要求修改文字。每行開頭是行號和「|」。",
      "- 列出每一個要改的地方；相同的詞語再出現時也要分別列出。",
      "- 「line」：行號。「before」：照抄那裡的原文，越短越好。「after」：改成什麼，沿用該處的寫法（日期格式、貨幣、語言）。要刪除時「after」填 \"\"。",
      "- 使用者沒要求的地方一律不動。",
      "- 「note」：要求不清楚或找不到要改的地方時，用一句話說明，否則填 \"\"。",
    ],
    "zh-Hans": [
      "照用户的要求修改文字。每行开头是行号和“|”。",
      "- 列出每一个要改的地方；相同的词语再出现时也要分别列出。",
      "- “line”：行号。“before”：照抄那里的原文，越短越好。“after”：改成什么，沿用该处的写法（日期格式、货币、语言）。要删除时“after”填 \"\"。",
      "- 用户没要求的地方一律不动。",
      "- “note”：要求不清楚或找不到要改的地方时，用一句话说明，否则填 \"\"。",
    ],
  }[lang];
  const wish = { en: "The user wishes", "zh-Hant": "使用者的要求", "zh-Hans": "用户的要求" }[lang];
  return {
    system: systemPrompt(c.locale, [...task, writeIn(c.locale)], '{"edits":[{"line":3,"before":"…","after":"…"}],"note":""}'),
    user: `${documentBlock(numbered(part))}\n${wish}: ${typed(instruction, 2000)}`,
  };
}

export const coedit: Task<"coedit"> = {
  quality: () => "best",
  check(input) {
    if (!hasText(input.pages)) throw new AiInputError("No text to change");
    if (!input.instruction.trim()) throw new AiInputError("No instruction", "no_instruction");
  },
  // "Change all dates to …": exact, and nothing leaves the device.
  offline: (input, { locale }) => coeditByRules(input.pages, input.instruction, { locale }),
  plan: (input, c) => {
    const p = sendPlan(input.pages, c);
    return { ...p, text: `${p.text}\n${input.instruction}` };
  },
  async run(input, c) {
    const pages = withText(input.pages);
    const parts = partsOf(pages, c);
    const finder = new Finder(pages, parts.flat());
    const found: TextEdit[][] = parts.map(() => []);
    const notes: string[] = parts.map(() => "");
    const result = (): { edits: TextEdit[]; note?: string } => {
      const edits = found.flat().sort((a, b) => a.page - b.page || a.start - b.start);
      // "Nothing fits" from one part means nothing when another part had something.
      const note = edits.length > 0 && parts.length > 1 ? "" : (notes.find(Boolean) ?? "");
      return { edits, ...(note ? { note } : {}) };
    };
    let finished = 0;
    await c.each(parts, async (part, n) => {
      const take = (edits: z.infer<typeof Changes>["edits"]): number => {
        const places = finder.locate(edits.map((e) => ({ quote: e.before, line: e.line })));
        found[n] = edits.flatMap((e, i) => {
          const p = places[i];
          if (!p || e.after === null || e.after === p.text) return [];
          return [{ id: `a${n + 1}-${i + 1}`, page: p.page, start: p.start, end: p.end, before: p.text, after: e.after, ...(p.box ? { box: p.box } : {}), source: "ai" as const, confidence: 0.8 }];
        });
        return places.filter((p) => !p).length;
      };
      const answer = await c.json({
        name: "changes",
        schema: Changes,
        ...coeditPrompt(input.instruction, part, c),
        effort: "low",
        onPartial(v, complete) {
          take(complete ? v.edits : v.edits.slice(0, -1));
          c.emit(result());
        },
      });
      // Here every place counts: the user believes that all of them were changed.
      if (take(answer.edits) > 0) c.warn("incomplete");
      notes[n] = answer.note.trim();
      c.progress(++finished, parts.length);
    });
    return result();
  },
};
