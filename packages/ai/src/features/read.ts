import { findAll, sanitizeFileName, type TextPage } from "@freedomscan/core";
import { z } from "zod";
import type { AskInput, AskResult, SuggestNameInput, SummarizeInput, SummarizeResult } from "../client-types.ts";
import { detectNotFound, parseCitationsDetailed } from "../citations.ts";
import { hasPrivateNumber } from "../consent.ts";
import { AiInputError } from "../errors.ts";
import { documentBlock, promptLang, systemPrompt, typed, writeIn } from "../prompt-text.ts";
import { buildPrompt, escapeDocumentText, NOT_FOUND } from "../prompts.ts";
import { selectRelevantPages } from "../selection.ts";
import type { DocContext } from "../types.ts";
import { cut, estimateTokens, group, withText } from "./parts.ts";
import type { Task, TaskContext } from "./types.ts";

/** 摘要, 問文件 and file names. */

// ---------------------------------------------------------------------------------------------
// 摘要
// ---------------------------------------------------------------------------------------------

const Summary = z.object({
  summary: z.string(),
  points: z.array(z.object({ text: z.string(), page: z.number().int().nullable() })),
  todos: z.array(z.object({ text: z.string(), date: z.string().nullable(), page: z.number().int().nullable() })),
});
type RawSummary = z.infer<typeof Summary>;

function summaryParts(input: SummarizeInput, c: TaskContext): TextPage[][] {
  const max = Math.min(c.local ? 4000 : 40_000, Math.floor(c.context / 2));
  const pages = withText(input.pages).filter((p) => p.text.trim()).flatMap((p) => (estimateTokens(p.text) > max ? cut(p.text, max).map((x) => ({ page: p.page, text: x.text })) : [{ page: p.page, text: p.text }]));
  return group(pages, (p) => estimateTokens(p.text) + 5, max);
}

const withMarks = (pages: readonly TextPage[]): string => pages.map((p) => `[p.${p.page}]\n${escapeDocumentText(p.text)}`).join("\n");

function summaryPrompt(input: SummarizeInput, c: TaskContext, part: { n: number; of: number } | "join" | null): string {
  const lang = promptLang(c.locale);
  const long = input.length === "long";
  const task = {
    en: [
      part === "join" ? "These are the summaries of the parts of one document. Make one summary of them." : "Summarise the document.",
      part && part !== "join" && `- This is part ${part.n} of ${part.of}; the parts are put together later.`,
      "- \"summary\": one or two sentences: what it is, from whom, what matters to the reader.",
      `- "points": ${long ? "six to twelve" : "three to five"} short points with the facts that matter (amounts, dates, conditions, duties), each with the number of its page from the mark [p.N].`,
      "- \"todos\": what the reader has to do, with \"date\" as YYYY-MM-DD when the text gives a deadline, else null. None: [].",
      "- Only what the document says. Invent nothing.",
    ],
    "zh-Hant": [
      part === "join" ? "以下是同一份文件各部分的摘要。請合併成一份摘要。" : "替這份文件寫摘要。",
      part && part !== "join" && `- 這是第 ${part.n} 部分，共 ${part.of} 部分，之後會合併。`,
      "- 「summary」：一兩句話說明這是什麼、誰寄的、對讀者重要的是什麼。",
      `- 「points」：${long ? "六到十二" : "三到五"}個重點，寫出重要事實（金額、日期、條件、義務），「page」填 [p.N] 標記的頁碼。`,
      "- 「todos」：讀者要做的事；有期限時「date」寫成 YYYY-MM-DD，沒有就填 null。沒有待辦填 []。",
      "- 只寫文件裡有的內容，不可捏造。",
    ],
    "zh-Hans": [
      part === "join" ? "以下是同一份文件各部分的摘要。请合并成一份摘要。" : "给这份文件写摘要。",
      part && part !== "join" && `- 这是第 ${part.n} 部分，共 ${part.of} 部分，之后会合并。`,
      "- “summary”：一两句话说明这是什么、谁发的、对读者重要的是什么。",
      `- “points”：${long ? "六到十二" : "三到五"}个重点，写出重要事实（金额、日期、条件、义务），“page”填 [p.N] 标记的页码。`,
      "- “todos”：读者要做的事；有期限时“date”写成 YYYY-MM-DD，没有就填 null。没有待办填 []。",
      "- 只写文件里有的内容，不可捏造。",
    ],
  }[lang];
  return systemPrompt(c.locale, [...task.filter((x): x is string => !!x), writeIn(c.locale)], '{"summary":"…","points":[{"text":"…","page":1}],"todos":[{"text":"…","date":"2027-01-31","page":2}]}');
}

export const summarize: Task<"summarize"> = {
  quality: (input) => (input.length === "long" ? "best" : "fast"),
  check(input) {
    if (!withText(input.pages).some((p) => p.text.trim())) throw new AiInputError("No text to summarise");
  },
  plan(input, c) {
    const parts = summaryParts(input, c);
    return { text: parts.flat().map((p) => p.text).join("\n"), images: [], calls: parts.length > 1 ? parts.length + 1 : 1 };
  },
  async run(input, c) {
    const known = new Set(input.pages.map((p) => p.page));
    // Day and month of every date in the text: a deadline the text does not have is not a deadline.
    const days = new Set(findAll(input.pages, { kind: "date" }).map((d) => d.value.slice(5)));
    const page = (n: number | null): { page?: number } => (n !== null && known.has(n) ? { page: n } : {});
    const shape = (a: RawSummary): SummarizeResult => ({
      summary: a.summary.trim(),
      points: a.points.filter((p) => p.text.trim()).map((p) => ({ text: p.text.trim(), ...page(p.page) })),
      todos: a.todos
        .filter((x) => x.text.trim())
        .map((x) => {
          const date = /^(?:19|20)\d\d-(\d\d-\d\d)$/.exec(x.date?.trim() ?? "");
          return { text: x.text.trim(), ...(date && days.has(date[1]!) ? { date: date[0] } : {}), ...page(x.page) };
        }),
    });
    const call = { name: "summary", schema: Summary, effort: "low" as const, valid: (v: RawSummary) => v.summary.trim() !== "" || v.points.length > 0 };
    const parts = summaryParts(input, c);
    if (parts.length === 1) {
      return shape(await c.json({ ...call, system: summaryPrompt(input, c, null), user: documentBlock(withMarks(parts[0]!)), onPartial: (v) => c.emit(shape(v)) }));
    }
    const found: (SummarizeResult | undefined)[] = [];
    let finished = 0;
    const together = (): SummarizeResult => {
      const all = found.filter((f): f is SummarizeResult => !!f);
      return { summary: all.map((f) => f.summary).join(" "), points: all.flatMap((f) => f.points), todos: all.flatMap((f) => f.todos) };
    };
    await c.each(parts, async (part, n) => {
      found[n] = shape(await c.json({ ...call, system: summaryPrompt(input, c, { n: n + 1, of: parts.length }), user: documentBlock(withMarks(part)) }));
      c.progress(++finished, parts.length + 1);
      c.emit(together());
    });
    const all = together();
    const list = [
      ...found.flatMap((f) => (f ? [f.summary] : [])),
      ...all.points.map((p) => `- ${p.text}${p.page ? ` [p.${p.page}]` : ""}`),
      ...all.todos.map((t) => `- TODO: ${t.text}${t.date ? ` (${t.date})` : ""}${t.page ? ` [p.${t.page}]` : ""}`),
    ].join("\n");
    // One text of the parts; without it the parts still are a result.
    const [joined] = await c.each([list], async (text) => shape(await c.json({ ...call, system: summaryPrompt(input, c, "join"), user: documentBlock(text), onPartial: (v) => c.emit(shape(v)) }))).catch((e: unknown) => {
      if (c.stopped()) throw e;
      c.warn("incomplete");
      return [undefined];
    });
    c.progress(parts.length + 1, parts.length + 1);
    // To-dos are never dropped by the second pass.
    return joined ? { ...joined, todos: joined.todos.length >= all.todos.length ? joined.todos : all.todos } : all;
  },
};

// ---------------------------------------------------------------------------------------------
// 問文件
// ---------------------------------------------------------------------------------------------

/** What fits: the pages most relevant to the question, and short ids that a small model can copy. */
function reading(input: AskInput, c: TaskContext): { docs: DocContext[]; ids: Map<string, string>; partly: boolean } {
  const all = input.documents.map((d, i) => ({ ...d, id: `d${i + 1}`, pages: d.pages.filter((p) => p.text.trim()) })).filter((d) => d.pages.length > 0);
  const ids = new Map(input.documents.map((d, i) => [`d${i + 1}`, d.id]));
  const text = all.flatMap((d) => d.pages.map((p) => p.text)).join("\n");
  const tokens = estimateTokens(text);
  const history = estimateTokens(turns(input).map((h) => h.question + h.answer).join(""));
  const room = Math.max(1000, Math.min(c.local ? 5000 : 100_000, Math.floor(c.context * 0.6)) - history);
  const maxChars = tokens > room ? Math.floor((text.length * room) / tokens) : text.length + 1;
  const picked = selectRelevantPages({ kind: "ask", question: input.question, documents: all }, { maxPages: c.local ? 12 : 80, maxChars, fallbackPages: c.local ? 3 : 10 });
  const size = (docs: readonly DocContext[]): number => docs.reduce((n, d) => n + d.pages.reduce((m, p) => m + p.text.length, 0), 0);
  return { docs: picked.documents, ids, partly: size(picked.documents) < size(all) };
}

const turns = (input: AskInput): { question: string; answer: string }[] => (input.history ?? []).slice(-6);

function askPrompt(input: AskInput, docs: DocContext[], c: TaskContext): { system: string; user: string } {
  const p = buildPrompt({ kind: "ask", question: input.question, documents: docs, locale: c.locale }, { solving: c.solving });
  return { system: p.system, user: p.messages[0]!.content };
}

export const ask: Task<"ask"> = {
  quality: () => "best",
  check(input) {
    if (!input.question.trim()) throw new AiInputError("No question", "no_question");
    if (!input.documents.some((d) => d.pages.some((p) => p.text.trim()))) throw new AiInputError("No text to read");
  },
  plan(input, c) {
    const { docs, ids } = reading(input, c);
    const text = [...docs.flatMap((d) => d.pages.map((p) => p.text)), ...turns(input).flatMap((h) => [h.question, h.answer]), input.question].join("\n");
    return { text, images: [], calls: 1, documentIds: docs.map((d) => ids.get(d.id) ?? d.id) };
  },
  async run(input, c) {
    const { docs, ids, partly } = reading(input, c);
    if (partly) c.warn("partly_read");
    const shape = (raw: string): AskResult => {
      const { notFound, text } = detectNotFound(raw);
      const p = parseCitationsDetailed(text, docs);
      return { text: p.text.trim(), citations: p.citations.map((x) => ({ ...x, documentId: ids.get(x.documentId) ?? x.documentId })), notFound };
    };
    const answer = await c.text({
      ...askPrompt(input, docs, c),
      history: turns(input),
      effort: "low",
      onPartial(text) {
        // Not a half source, and not the first letters of the "not found" mark.
        const whole = text.replace(/\[(?:\[[^\]]*\]?)?$/, "");
        if (NOT_FOUND.startsWith(whole.trim())) return;
        c.emit(shape(whole));
      },
    });
    const result = shape(answer);
    if (!result.notFound && result.citations.length === 0) c.warn("no_citations");
    return result;
  },
};

// ---------------------------------------------------------------------------------------------
// File names
// ---------------------------------------------------------------------------------------------

const Names = z.object({ names: z.array(z.string()) });
const NAME_MAX = 60;

const nameText = (input: SuggestNameInput): string => (input.text ?? "").trim().slice(0, 2500);

export const suggestName: Task<"suggestName"> = {
  quality: () => "fast",
  check(input) {
    if (!input.text?.trim() && !input.images?.length) throw new AiInputError("Nothing to name");
  },
  withoutPictures: (input) => !!input.text?.trim(),
  plan: (input, c) => ({ text: nameText(input), images: c.pictures ? input.images!.slice(0, 1) : [], calls: 1 }),
  async run(input, c) {
    const lang = promptLang(c.locale);
    const task = {
      en: [
        "Suggest three file names for this document, the best one first.",
        "- What it is, from or for whom, and its date as YYYY-MM-DD if it has one. Example: \"Water bill City Works 2026-03-14\".",
        "- At most 50 characters, no file extension, none of / \\ : * ? \" < > |.",
        "- Only what the document says. No ID, card or account numbers in the name.",
      ],
      "zh-Hant": [
        "替這份文件取三個檔名，最合適的放第一個。",
        "- 寫出這是什麼、誰寄的或給誰的；有日期就寫成 YYYY-MM-DD。例如「自來水公司 水費單 2026-03-14」。",
        "- 最多 25 個字，不要副檔名，不要用 / \\ : * ? \" < > |。",
        "- 只用文件裡有的資訊。檔名不可出現證件、卡片或帳戶號碼。",
      ],
      "zh-Hans": [
        "给这份文件取三个文件名，最合适的放第一个。",
        "- 写出这是什么、谁发的或给谁的；有日期就写成 YYYY-MM-DD。例如“自来水公司 水费单 2026-03-14”。",
        "- 最多 25 个字，不要扩展名，不要用 / \\ : * ? \" < > |。",
        "- 只用文件里有的信息。文件名不可出现证件、卡片或账户号码。",
      ],
    }[lang];
    const facts = [
      nameText(input) && documentBlock(nameText(input)),
      input.type && input.type !== "other" && `${{ en: "Kind", "zh-Hant": "種類", "zh-Hans": "种类" }[lang]}: ${input.type}`,
      input.current && `${{ en: "Name so far", "zh-Hant": "目前的檔名", "zh-Hans": "目前的文件名" }[lang]}: ${typed(input.current, 120)}`,
      !nameText(input) && { en: "The document is in the picture.", "zh-Hant": "文件在圖片裡。", "zh-Hans": "文件在图片里。" }[lang],
    ].filter(Boolean);
    const clean = (names: readonly string[]): string[] => {
      const out: string[] = [];
      for (const n of names) {
        const name = sanitizeFileName(n.replace(/^\s*(?:\d[.)、]\s+)?["'「“]?|["'」”]?\s*$/g, "").replace(/\.(?:pdf|jpe?g|png|docx?|txt|webp|heic)$/i, ""), NAME_MAX);
        // A file name is seen by everybody who gets the file.
        if (name && !out.includes(name) && !hasPrivateNumber(name)) out.push(name);
      }
      return out.slice(0, 3);
    };
    const answer = await c.json({
      name: "names",
      schema: Names,
      system: systemPrompt(c.locale, [...task, writeIn(c.locale)], '{"names":["…","…","…"]}'),
      user: facts.join("\n"),
      images: c.pictures ? input.images!.slice(0, 1) : undefined,
      effort: "low",
      onPartial: (v, complete) => c.emit({ names: clean(complete ? v.names : v.names.slice(0, -1)) }),
      valid: (v) => clean(v.names).length > 0,
    });
    return { names: clean(answer.names) };
  },
};
