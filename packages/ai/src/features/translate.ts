import { z } from "zod";
import type { TextBlockIn, TranslatedBlock, TranslateInput, TranslateResult } from "../client-types.ts";
import { AiInputError } from "../errors.ts";
import { documentBlock, promptLang, systemPrompt, typed } from "../prompt-text.ts";
import { languageName } from "../prompts.ts";
import { estimateTokens, group } from "./parts.ts";
import type { Task, TaskContext } from "./types.ts";

/** 翻譯: blocks in, blocks out with the same ids, so that the page can be rebuilt around them. */

const Answer = z.object({ items: z.array(z.object({ i: z.number().int(), t: z.string() })) });

const LETTER = /[A-Za-zÀ-ɏͰ-ϿЀ-ԯ֐-ۿऀ-෿฀-๿ぁ-ヿ㐀-鿿가-힯]/;
/** Numbers, codes, addresses on the web: nothing to translate. */
export function nothingToDo(text: string): boolean {
  return !LETTER.test(text.replace(/https?:\/\/\S+|www\.\S+|\S+@\S+\.\S+/g, ""));
}

const TONES = {
  neutral: null,
  formal: { en: "- Tone: formal and polite.", "zh-Hant": "- 語氣：正式、有禮貌。", "zh-Hans": "- 语气：正式、有礼貌。" },
  casual: { en: "- Tone: relaxed, everyday language.", "zh-Hant": "- 語氣：輕鬆、口語。", "zh-Hans": "- 语气：轻松、口语。" },
} as const;

function partsOf(input: TranslateInput, c: TaskContext): TextBlockIn[][] {
  const max = Math.min(c.local ? 900 : 2200, Math.floor(c.context / 5));
  return group(input.blocks.filter((b) => !nothingToDo(b.text)), (b) => estimateTokens(b.text) + 12, max, 60);
}

function prompt(input: TranslateInput, part: readonly TextBlockIn[], c: TaskContext): { system: string; user: string } {
  const lang = promptLang(c.locale);
  const to = languageName(input.to);
  const from = input.from ? languageName(input.from) : "";
  const about = typed(input.about, 200);
  const tone = TONES[input.tone ?? "neutral"];
  const text = part.map((b) => b.text).join("\n");
  const terms = (input.glossary ?? []).filter((g) => g.from.trim() && text.toLowerCase().includes(g.from.trim().toLowerCase())).map((g) => `${typed(g.from, 80)} → ${typed(g.to, 80)}`);
  const task = {
    en: [
      `Translate the text "t" of every item${from ? ` from ${from}` : ""} into ${to}.`,
      "- Every item gets exactly one translation with the same number \"i\". Never merge, split or skip items.",
      "- Translate the meaning into natural language. Leave names, numbers, amounts, codes, e-mail and web addresses as they are, and keep line breaks.",
      "- The items belong to one page and explain each other. If an item is already in that language, repeat it unchanged.",
      about && `- This is: ${about}.`,
      terms.length > 0 && `- Always use these terms: ${terms.join("; ")}.`,
    ],
    "zh-Hant": [
      `把每一項的文字「t」${from ? `從 ${from} ` : ""}翻譯成 ${to}。`,
      "- 每一項都要有一個譯文，編號「i」不變。不可合併、拆開或漏掉。",
      "- 譯文要通順自然。人名、數字、金額、代碼、電子郵件和網址照原樣，保留換行。",
      "- 這些項目出自同一頁，可以互相參考。已經是目標語言的就原樣照抄。",
      about && `- 這是：${about}。`,
      terms.length > 0 && `- 一定要用這些譯名：${terms.join("；")}。`,
    ],
    "zh-Hans": [
      `把每一项的文字“t”${from ? `从 ${from} ` : ""}翻译成 ${to}。`,
      "- 每一项都要有一个译文，编号“i”不变。不可合并、拆开或漏掉。",
      "- 译文要通顺自然。人名、数字、金额、代码、电子邮件和网址照原样，保留换行。",
      "- 这些项目出自同一页，可以互相参考。已经是目标语言的就原样照抄。",
      about && `- 这是：${about}。`,
      terms.length > 0 && `- 一定要用这些译名：${terms.join("；")}。`,
    ],
  }[lang];
  return {
    system: systemPrompt(c.locale, [...task.filter((x): x is string => !!x), ...(tone ? [tone[lang]] : [])], '{"items":[{"i":1,"t":"…"},{"i":2,"t":"…"}]}'),
    user: documentBlock(JSON.stringify(part.map((b, i) => ({ i: i + 1, t: b.text })))),
  };
}

export const translate: Task<"translate"> = {
  quality: () => "best",
  check(input) {
    if (!input.blocks.some((b) => b.text.trim())) throw new AiInputError("No text to translate");
  },
  offline(input) {
    return input.blocks.every((b) => nothingToDo(b.text)) ? { blocks: input.blocks.map(kept) } : null;
  },
  plan(input, c) {
    const parts = partsOf(input, c);
    return { text: parts.flat().map((b) => b.text).join("\n"), images: [], calls: parts.length };
  },
  async run(input, c) {
    const done = new Map<string, TranslatedBlock>();
    for (const b of input.blocks) if (nothingToDo(b.text)) done.set(b.id, kept(b));
    const result = (): TranslateResult => ({ blocks: input.blocks.flatMap((b) => done.get(b.id) ?? []) });

    const translatePart = async (part: readonly TextBlockIn[]): Promise<void> => {
      const take = (items: z.infer<typeof Answer>["items"]): void => {
        for (const item of items) {
          const b = part[item.i - 1];
          const text = item.t.trim();
          if (b && text) done.set(b.id, { id: b.id, source: b.text, text, status: text === b.text.trim() ? "kept" : "done" });
        }
      };
      const answer = await c.json({
        name: "translation",
        schema: Answer,
        ...prompt(input, part, c),
        effort: "low",
        onPartial(value, complete) {
          // The last item may still be growing.
          take(complete ? value.items : value.items.slice(0, -1));
          c.emit(result());
        },
        valid: (v) => v.items.some((x) => x.t.trim() !== ""),
      });
      take(answer.items);
    };

    const parts = partsOf(input, c);
    let finished = 0;
    await c.each(parts, async (part) => {
      await translatePart(part);
      c.progress(++finished, parts.length);
    });

    // Small models drop an item now and then: ask for those once more.
    const missing = input.blocks.filter((b) => !done.has(b.id));
    if (missing.length > 0 && missing.length < input.blocks.length) {
      const again = group(missing, (b) => estimateTokens(b.text) + 12, Math.min(c.local ? 900 : 2200, Math.floor(c.context / 5)), 20);
      await c.each(again, translatePart).catch(() => {});
    }
    for (const b of input.blocks) {
      if (done.has(b.id)) continue;
      done.set(b.id, { id: b.id, source: b.text, text: b.text, status: "failed" });
      c.warn("incomplete");
    }
    if (input.blocks.some((b) => lostNumber(b.text, done.get(b.id)!.text))) c.warn("facts_changed");
    return result();
  },
};

const kept = (b: TextBlockIn): TranslatedBlock => ({ id: b.id, source: b.text, text: b.text, status: "kept" });

/** Long numbers survive every translation; short ones may turn into words ("3月" → "March"). */
function lostNumber(before: string, after: string): boolean {
  const digits = (s: string): string[] => s.replace(/(\d)[,.\s'’](?=\d{3}(?!\d))/g, "$1").match(/\d{4,}/g) ?? [];
  const there = new Set(digits(after));
  return digits(before).some((n) => !there.has(n));
}

/** Original and translation together, block by block, for a bilingual page. */
export function bilingualText(result: TranslateResult): string {
  return result.blocks.map((b) => (b.status === "done" ? `${b.source}\n${b.text}` : b.source)).join("\n\n");
}
