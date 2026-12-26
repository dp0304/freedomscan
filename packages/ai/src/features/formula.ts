import { z } from "zod";
import type { ReadFormulaResult } from "../client-types.ts";
import { AiInputError } from "../errors.ts";
import { promptLang, systemPrompt } from "../prompt-text.ts";
import type { Task } from "./types.ts";

/** Formulas from pictures as LaTeX: what stands there, mistakes included. Nothing is solved or put right. */

const Formulas = z.object({ formulas: z.array(z.object({ picture: z.number().int(), latex: z.string() })) });

/** So many pictures go into one request. */
const TOGETHER = 6;

const PROMPT = {
  en: [
    "The pictures show formulas from a scanned page, printed or written by hand. Write each formula as LaTeX.",
    "- Exactly what stands there: do not solve, simplify, complete or correct it. Keep the letters and signs of the original.",
    "- One entry per formula, in reading order; \"picture\" is the number of its picture. A derivation over several lines is one formula: \\begin{aligned}…\\end{aligned}. Leave out ordinary text and the numbers of equations.",
    "- \"latex\": the formula between $…$, only commands that KaTeX knows. In JSON every backslash is doubled: \"$\\\\frac{1}{2}$\".",
    "- A place that can't be read is \\square. No formula in a picture: no entry.",
  ],
  "zh-Hant": [
    "圖片是掃描頁面上的數學式，可能是印刷或手寫。把每個式子寫成 LaTeX。",
    "- 照原樣抄寫：不要解題、化簡、補完或改正，字母和符號都照原文。",
    "- 每個式子一項，依閱讀順序；「picture」填圖片的編號。跨好幾行的推導算一個式子：\\begin{aligned}…\\end{aligned}。一般文字和式子的編號不要寫。",
    "- 「latex」：式子放在 $…$ 之間，只用 KaTeX 認得的指令。JSON 裡的反斜線要寫兩個：\"$\\\\frac{1}{2}$\"。",
    "- 看不清楚的地方寫 \\square。圖片裡沒有式子就不要列。",
  ],
  "zh-Hans": [
    "图片是扫描页面上的数学式，可能是印刷或手写。把每个式子写成 LaTeX。",
    "- 照原样抄写：不要解题、化简、补全或改正，字母和符号都照原文。",
    "- 每个式子一项，按阅读顺序；“picture”填图片的编号。跨好几行的推导算一个式子：\\begin{aligned}…\\end{aligned}。普通文字和式子的编号不要写。",
    "- “latex”：式子放在 $…$ 之间，只用 KaTeX 认识的命令。JSON 里的反斜杠要写两个：\"$\\\\frac{1}{2}$\"。",
    "- 看不清的地方写 \\square。图片里没有式子就不要列。",
  ],
};

/** LaTeX without what models like to put around it. */
export function bareLatex(raw: string): string {
  let s = raw.trim().replace(/^```\w*\s*|\s*```$/g, "").trim();
  for (const [open, close] of [["$$", "$$"], ["\\[", "\\]"], ["\\(", "\\)"], ["$", "$"]] as const) {
    if (s.length > open.length + close.length && s.startsWith(open) && s.endsWith(close)) s = s.slice(open.length, -close.length).trim();
  }
  return s
    .replace(/^\\begin\{(equation|displaymath|math)\*?\}([\s\S]*)\\end\{\1\*?\}$/, "$2")
    .replace(/\\(?:label|tag\*?)\{[^{}]*\}|\\(?:nonumber|notag)(?![a-zA-Z])/g, "")
    .trim();
}

export const readFormula: Task<"readFormula"> = {
  quality: () => "best",
  check(input) {
    if (input.images.length === 0) throw new AiInputError("No picture", "no_picture");
  },
  plan: (input) => ({ text: "", images: input.images, calls: Math.ceil(input.images.length / TOGETHER) }),
  async run(input, c) {
    const lang = promptLang(c.locale);
    const parts = Array.from({ length: Math.ceil(input.images.length / TOGETHER) }, (_, i) => input.images.slice(i * TOGETHER, (i + 1) * TOGETHER));
    const found: ReadFormulaResult["formulas"][] = parts.map(() => []);
    await c.each(parts, async (images, n) => {
      const shape = (v: z.infer<typeof Formulas>): ReadFormulaResult["formulas"] =>
        v.formulas
          .map((f) => ({ latex: bareLatex(f.latex), image: n * TOGETHER + (f.picture >= 1 && f.picture <= images.length ? f.picture - 1 : 0) }))
          .filter((f) => f.latex !== "");
      const answer = await c.json({
        name: "formulas",
        schema: Formulas,
        system: systemPrompt(c.locale, PROMPT[lang], '{"formulas":[{"picture":1,"latex":"$…$"}]}'),
        user: { en: `${images.length} picture(s).`, "zh-Hant": `共 ${images.length} 張圖片。`, "zh-Hans": `共 ${images.length} 张图片。` }[lang],
        images,
        effort: "low",
      });
      found[n] = shape(answer);
      c.emit({ formulas: found.flat() });
    });
    return { formulas: found.flat() };
  },
};
