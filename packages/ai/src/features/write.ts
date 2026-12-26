import { diffText } from "@freedomscan/core";
import type { BeautifyInput, PolishInput, PolishTone, StyledDocument } from "../client-types.ts";
import { AiInputError } from "../errors.ts";
import { documentBlock, promptLang, systemPrompt, typed, type PromptText } from "../prompt-text.ts";
import { termSet } from "../text.ts";
import { compareFacts } from "./facts.ts";
import { cut } from "./parts.ts";
import { parseStyled, styledToText } from "./styled.ts";
import type { Task, TaskContext } from "./types.ts";

/** 潤色 and 美化: the model writes, we check that no number got lost on the way. */

// ---------------------------------------------------------------------------------------------
// 潤色
// ---------------------------------------------------------------------------------------------

const TONES: Record<PolishTone, PromptText> = {
  neutral: { en: "clear and natural", "zh-Hant": "清楚、自然", "zh-Hans": "清楚、自然" },
  formal: { en: "formal and polite, as in an official letter", "zh-Hant": "正式、有禮，像公文或正式信函", "zh-Hans": "正式、有礼，像公文或正式信函" },
  friendly: { en: "warm and friendly", "zh-Hant": "親切、溫暖", "zh-Hans": "亲切、温暖" },
  concise: { en: "short and to the point; cut repetition and filler", "zh-Hant": "簡潔扼要，刪掉重複和贅字", "zh-Hans": "简洁扼要，删掉重复和赘字" },
  business: { en: "businesslike: clear, polite, says what is wanted", "zh-Hant": "商務：清楚、有禮、直接說明需求", "zh-Hans": "商务：清楚、有礼、直接说明需求" },
  academic: { en: "academic: precise and objective", "zh-Hant": "學術：精確、客觀", "zh-Hans": "学术：精确、客观" },
  simple: { en: "simple words and short sentences that everyone understands", "zh-Hant": "用簡單的詞和短句，人人看得懂", "zh-Hans": "用简单的词和短句，人人看得懂" },
};

function polishPrompt(input: PolishInput, text: string, c: TaskContext): { system: string; user: string } {
  const lang = promptLang(c.locale);
  const tone = TONES[input.tone][lang];
  const wish = typed(input.wish, 500);
  const task = {
    en: [
      `Rewrite the text so that it reads better. Tone: ${tone}.`,
      "- Keep the meaning and every fact: names, numbers, dates, amounts, conditions. Add nothing new.",
      "- Keep the language and script of the text, its paragraphs and its lists.",
      wish && `- The user also wishes: ${wish}`,
      "- Write only the new text: no introduction, no explanation, no quotation marks around it.",
    ],
    "zh-Hant": [
      `改寫這段文字，讓它更好讀。語氣：${tone}。`,
      "- 意思和所有事實都要保留：姓名、數字、日期、金額、條件。不要加入新內容。",
      "- 保持原文的語言和繁簡字體、段落和條列。",
      wish && `- 使用者另外要求：${wish}`,
      "- 只輸出改好的文字，不要開場白、說明或引號。",
    ],
    "zh-Hans": [
      `改写这段文字，让它更好读。语气：${tone}。`,
      "- 意思和所有事实都要保留：姓名、数字、日期、金额、条件。不要加入新内容。",
      "- 保持原文的语言和繁简字体、段落和条列。",
      wish && `- 用户另外要求：${wish}`,
      "- 只输出改好的文字，不要开场白、说明或引号。",
    ],
  }[lang];
  return { system: systemPrompt(c.locale, task.filter((x): x is string => !!x)), user: documentBlock(text) };
}

const INTRO = /^(?:here(?:'s| is| are)|sure|certainly|of course|okay|ok\b|below|以下|這是|这是|好的|當然|当然|沒問題|没问题|改寫後|改写后|潤色|润色|潤飾|修改後|修改后)[^\n]{0,80}[:：!！。.]\s*\n+/i;

/** Only the text: without fences, tags, "Here is the new text:" and quotation marks around everything. */
export function plainAnswer(answer: string, original: string): string {
  let s = answer.replace(/<\/?document>/gi, "").trim();
  const fence = /^```[\w-]*\s*\n([\s\S]*?)(?:\n```\s*)?$/.exec(s);
  if (fence && !original.includes("```")) s = fence[1]!.trim();
  if (!INTRO.test(`${original}\n`)) s = s.replace(INTRO, "");
  const pairs: [string, string][] = [['"', '"'], ["“", "”"], ["「", "」"]];
  for (const [open, close] of pairs) {
    if (s.length > 1 && s.startsWith(open) && s.endsWith(close) && !original.trim().startsWith(open) && !s.slice(1, -1).includes(open)) s = s.slice(1, -1).trim();
  }
  return s.trim();
}

const textParts = (text: string, c: TaskContext): { text: string; gap: string }[] => cut(text.trim(), Math.min(c.local ? 1000 : 3000, Math.floor(c.context / 4)));

/** The parts that are there without a hole before them, so that the text only ever grows. */
function soFar(parts: readonly { gap: string }[], texts: readonly string[], done: readonly boolean[]): string {
  let out = "";
  for (let i = 0; i < parts.length; i++) {
    out += texts[i] ?? "";
    if (!done[i]) break;
    out += parts[i]!.gap;
  }
  return out;
}

export const polish: Task<"polish"> = {
  quality: () => "best",
  check(input) {
    if (!input.text.trim()) throw new AiInputError("No text to rewrite");
  },
  plan(input, c) {
    return { text: input.text.trim() + (input.wish ? `\n${input.wish}` : ""), images: [], calls: textParts(input.text, c).length };
  },
  async run(input, c) {
    const parts = textParts(input.text, c);
    const texts: string[] = [];
    const done = parts.map(() => false);
    await c.each(parts, async (part, n) => {
      if (part.text.trim()) {
        const answer = await c.text({
          ...polishPrompt(input, part.text, c),
          effort: "low",
          onPartial(text) {
            texts[n] = plainAnswer(text, part.text);
            c.emit({ text: soFar(parts, texts, done), diff: [], facts: { missing: [], added: [] } });
          },
        });
        texts[n] = plainAnswer(answer, part.text);
      }
      done[n] = true;
      c.progress(done.filter(Boolean).length, parts.length);
    });
    // A part that failed stays as it was.
    const text = parts.map((p, i) => (done[i] ? (texts[i] ?? "") : p.text) + p.gap).join("");
    const facts = compareFacts(input.text, text);
    if (facts.missing.length + facts.added.length > 0) c.warn("facts_changed");
    return { text, diff: diffText(input.text.trim(), text), facts };
  },
};

// ---------------------------------------------------------------------------------------------
// 美化
// ---------------------------------------------------------------------------------------------

const SHAPES: Record<StyledDocument["template"], PromptText> = {
  letter: {
    en: "Letter: place and date with @right, the recipient, the subject as title, salutation, body, closing, @sign.",
    "zh-Hant": "信件：地點和日期用 @right，收件人，主旨當標題，稱呼，正文，結尾敬語，@sign。",
    "zh-Hans": "信件：地点和日期用 @right，收件人，主题当标题，称呼，正文，结尾敬语，@sign。",
  },
  notice: {
    en: "Notice: title, what it is about, when / where / who as label lines, the issuer and the date with @right at the end.",
    "zh-Hant": "公告：標題，事由，時間、地點、對象用標籤行，最後用 @right 寫發布單位和日期。",
    "zh-Hans": "通知：标题，事由，时间、地点、对象用标签行，最后用 @right 写发布单位和日期。",
  },
  minutes: {
    en: "Minutes: date, place, chair and participants as label lines, one section per topic, decisions as a list, tasks as a table (task, who, until when).",
    "zh-Hant": "會議紀錄：日期、地點、主席、出席者用標籤行，每個議題一節，決議用清單，待辦用表格（事項、負責人、期限）。",
    "zh-Hans": "会议纪要：日期、地点、主持人、出席者用标签行，每个议题一节，决议用列表，待办用表格（事项、负责人、期限）。",
  },
  contract: {
    en: "Contract: the parties as label lines, every numbered clause as a \"##\" heading with its text, place and date, one @sign line per party.",
    "zh-Hant": "合約：立約人用標籤行，每一條用「##」標題加條文，簽約地點和日期，每位立約人一行 @sign。",
    "zh-Hans": "合同：各方用标签行，每一条用“##”标题加条文，签订地点和日期，每一方一行 @sign。",
  },
  resume: {
    en: "Résumé: the name as title, contact as label lines, sections (experience, education, skills…), every post as \"###\" with its period and a list.",
    "zh-Hant": "履歷：姓名當標題，聯絡方式用標籤行，分節（經歷、學歷、技能…），每份工作用「###」加上期間和清單。",
    "zh-Hans": "简历：姓名当标题，联系方式用标签行，分节（经历、学历、技能…），每份工作用“###”加上时间和列表。",
  },
  report: {
    en: "Report: author and date as label lines, sections with headings, figures as tables.",
    "zh-Hant": "報告：作者和日期用標籤行，分節加標題，數據用表格。",
    "zh-Hans": "报告：作者和日期用标签行，分节加标题，数据用表格。",
  },
};
const TEMPLATE_IDS = Object.keys(SHAPES) as StyledDocument["template"][];

function beautifyPrompt(input: BeautifyInput, part: string, n: number, of: number, c: TaskContext): { system: string; user: string } {
  const lang = promptLang(c.locale);
  const auto = input.template === "auto";
  const shapes = auto ? TEMPLATE_IDS.map((t) => `  ${t} = ${SHAPES[t][lang]}`) : [`  ${SHAPES[input.template as StyledDocument["template"]][lang]}`];
  const task = {
    en: [
      "Typeset the text: turn it into a well-structured document in Markdown.",
      "- Keep all the information and the wording. Correct only obvious reading errors, join lines that were broken by the page width, leave out page numbers and repeated page headers.",
      "- Invent nothing. What is missing stays missing.",
      n === 0 ? "- \"# \" is the title (one only). \"## \" and \"### \" are sections." : `- This is part ${n + 1} of ${of}: go on without a title and repeat nothing. \"## \" and \"### \" are sections.`,
      "- \"- \" or \"1. \" for lists, Markdown tables with a header row, facts as label lines: \"**Date:** 3 May\".",
      "- \"@right text\" puts a line on the right, \"@center text\" in the middle, \"@sign role | name | date\" is a signature; leave empty what the text does not say.",
      auto && n === 0 ? "- The very first line is \"@template \" and the kind that fits best:" : "- Kind of document:",
      ...shapes,
      "- Write only the document, in the language of the text.",
    ],
    "zh-Hant": [
      "替這段文字排版：整理成結構清楚的 Markdown 文件。",
      "- 所有資訊和用語都要保留。只改明顯的辨識錯誤，把因版面寬度斷開的行接起來，去掉頁碼和重複的頁首。",
      "- 不可捏造。原文沒有的就不要寫。",
      n === 0 ? "- 「# 」是標題（只有一個），「## 」和「### 」是小節。" : `- 這是第 ${n + 1} 部分，共 ${of} 部分：接著寫，不要標題，也不要重複前文。「## 」和「### 」是小節。`,
      "- 清單用「- 」或「1. 」，表格用有表頭的 Markdown 表格，資料用標籤行：「**日期：** 5 月 3 日」。",
      "- 「@right 文字」靠右，「@center 文字」置中，「@sign 身分 | 姓名 | 日期」是簽名欄；原文沒寫的留空。",
      auto && n === 0 ? "- 第一行寫「@template 」加上最合適的種類：" : "- 文件種類：",
      ...shapes,
      "- 只輸出文件本身，用原文的語言。",
    ],
    "zh-Hans": [
      "给这段文字排版：整理成结构清楚的 Markdown 文档。",
      "- 所有信息和用语都要保留。只改明显的识别错误，把因版面宽度断开的行接起来，去掉页码和重复的页眉。",
      "- 不可捏造。原文没有的就不要写。",
      n === 0 ? "- “# ”是标题（只有一个），“## ”和“### ”是小节。" : `- 这是第 ${n + 1} 部分，共 ${of} 部分：接着写，不要标题，也不要重复前文。“## ”和“### ”是小节。`,
      "- 列表用“- ”或“1. ”，表格用有表头的 Markdown 表格，资料用标签行：“**日期：** 5 月 3 日”。",
      "- “@right 文字”靠右，“@center 文字”居中，“@sign 身份 | 姓名 | 日期”是签名栏；原文没写的留空。",
      auto && n === 0 ? "- 第一行写“@template ”加上最合适的种类：" : "- 文档种类：",
      ...shapes,
      "- 只输出文档本身，用原文的语言。",
    ],
  }[lang];
  return { system: systemPrompt(c.locale, task), user: documentBlock(part) };
}

/** Share of the original's words that are still there. */
function coverage(before: string, after: string): number {
  const a = termSet(before);
  if (a.size === 0) return 1;
  const b = termSet(after);
  let hit = 0;
  for (const t of a) if (b.has(t)) hit++;
  return hit / a.size;
}

export const beautify: Task<"beautify"> = {
  quality: () => "best",
  check(input) {
    if (!input.text.trim()) throw new AiInputError("No text to typeset");
  },
  plan(input, c) {
    return { text: input.text.trim(), images: [], calls: textParts(input.text, c).length };
  },
  async run(input, c) {
    const parts = textParts(input.text, c).filter((p) => p.text.trim());
    const fallback = input.template === "auto" ? "report" : input.template;
    const texts: string[] = [];
    const done = parts.map(() => false);
    const joined = parts.map(() => ({ gap: "\n\n" }));
    await c.each(parts, async (part, n) => {
      texts[n] = await c.text({
        ...beautifyPrompt(input, part.text, n, parts.length, c),
        effort: "low",
        onPartial(text) {
          texts[n] = text;
          c.emit({ document: parseStyled(soFar(joined, texts, done), fallback), facts: { missing: [], added: [] } });
        },
      });
      done[n] = true;
      c.progress(done.filter(Boolean).length, parts.length);
    });
    const document = parseStyled(parts.map((p, i) => (done[i] ? texts[i]! : p.text)).join("\n\n"), fallback);
    if (input.template !== "auto") document.template = input.template;
    const text = styledToText(document);
    const facts = compareFacts(input.text, text);
    if (facts.missing.length + facts.added.length > 0) c.warn("facts_changed");
    if (coverage(input.text, text) < 0.7) c.warn("incomplete");
    return { document, facts };
  },
};
