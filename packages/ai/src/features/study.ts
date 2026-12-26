import { gradeArithmetic, mergeGrades, solveArithmetic, subjectId, summarizeGrades, type GradeItem, type OcrPage } from "@freedomscan/core";
import type { Box, Locale } from "@freedomscan/schema";
import { z } from "zod";
import type { AiImage, GradeInput, GradeResult, LocalText, PracticeInput, PracticeResult, SolveInput, SolveResult } from "../client-types.ts";
import { AiInputError } from "../errors.ts";
import { documentBlock, promptLang, systemPrompt, typed, writeIn } from "../prompt-text.ts";
import { say } from "../texts.ts";
import { around, boxRequest, boxStyle, toBox } from "./boxes.ts";
import type { Task, TaskContext } from "./types.ts";

// ---------------------------------------------------------------------------------------------
// 搜題
// ---------------------------------------------------------------------------------------------

/** Order matters twice: models think in the order they write, and an unknown word falls to the last choice. */
const Solved = z.object({
  status: z.enum(["retake", "no_question", "solved"]),
  problem: z.enum(["blurry", "dark", "glare", "cut_off", "too_small", "unreadable", "none"]),
  subject: z.string(),
  question: z.string(),
  steps: z.array(z.object({ title: z.string(), text: z.string() })),
  answer: z.string(),
  knowledgePoints: z.array(z.string()),
  sure: z.enum(["high", "medium", "low"]),
  others: z.array(z.object({ number: z.string(), text: z.string() })),
});

const SOLVED_FORM =
  '{"status":"solved","problem":"none","subject":"math","question":"…","steps":[{"title":"…","text":"…"}],"answer":"…","knowledgePoints":["…"],"sure":"high","others":[{"number":"2","text":"…"}]}';

const RETAKE: Record<Exclude<z.infer<typeof Solved>["problem"], "none">, LocalText> = {
  blurry: { en: "The picture is blurry. Hold the phone still and take it again.", "zh-Hant": "照片模糊，請拿穩手機再拍一次。", "zh-Hans": "照片模糊，请拿稳手机再拍一次。" },
  dark: { en: "The picture is too dark. Turn on a light or the flash.", "zh-Hant": "照片太暗，請開燈或打開閃光燈。", "zh-Hans": "照片太暗，请开灯或打开闪光灯。" },
  glare: { en: "Light is reflected on the page. Change the angle a little.", "zh-Hant": "紙面反光，請稍微換個角度。", "zh-Hans": "纸面反光，请稍微换个角度。" },
  cut_off: { en: "Part of the question is missing. Take the whole question.", "zh-Hant": "題目沒拍完整，請把整題拍進去。", "zh-Hans": "题目没拍完整，请把整题拍进去。" },
  too_small: { en: "The writing is too small. Move closer, one question at a time.", "zh-Hant": "字太小，請靠近一點，一次拍一題。", "zh-Hans": "字太小，请靠近一点，一次拍一题。" },
  unreadable: { en: "The question can't be read. Take a sharp picture straight from above.", "zh-Hant": "看不清楚題目，請從正上方拍一張清楚的照片。", "zh-Hans": "看不清题目，请从正上方拍一张清楚的照片。" },
};

function solvePrompt(input: SolveInput, c: TaskContext): { system: string; user: string } {
  const lang = promptLang(c.locale);
  const detail = input.detail ?? "steps";
  const hints = detail === "hints";
  const how = {
    en: { answer: "- \"steps\": one or two short steps.", steps: "- \"steps\": every step a pupil needs to follow the solution, each with a short title.", teach: "- \"steps\": first two or three hints that help the pupil find the way alone (title \"Hint 1\"…), then the full solution step by step.", hints: "- \"steps\": two to four hints that help the pupil find the way alone, from gentle to clear (title \"Hint 1\"…). Never give the solution or the result, not even in the last hint: \"answer\" stays \"\"." },
    "zh-Hant": { answer: "- 「steps」：一兩個簡短步驟。", steps: "- 「steps」：寫出學生看得懂的每一步，每步有短標題。", teach: "- 「steps」：先給兩三個提示，引導學生自己想（標題「提示 1」…），再逐步寫出完整解法。", hints: "- 「steps」：給兩到四個由淺入深的提示，引導學生自己想（標題「提示 1」…）。不可說出解法或結果，最後一個提示也不行；「answer」留空 \"\"。" },
    "zh-Hans": { answer: "- “steps”：一两个简短步骤。", steps: "- “steps”：写出学生看得懂的每一步，每步有短标题。", teach: "- “steps”：先给两三个提示，引导学生自己想（标题“提示 1”…），再逐步写出完整解法。", hints: "- “steps”：给两到四个由浅入深的提示，引导学生自己想（标题“提示 1”…）。不可说出解法或结果，最后一个提示也不行；“answer”留空 \"\"。" },
  }[lang][detail];
  const task = {
    en: [
      hints ? "Help a pupil with this exercise without solving it for them." : "Solve the exercise and explain it so that a pupil understands it.",
      "- \"question\": the exercise as text, without what the pupil wrote. Describe a drawing in words if it is needed.",
      how,
      !hints && "- Check the result before you write \"answer\": the final result only, with its unit; for multiple choice the letter and the text.",
      "- Mathematics is LaTeX between $…$. In JSON every backslash is doubled: \"$\\\\frac{1}{2}$\".",
      "- \"subject\": math, physics, chemistry, biology, science, english, japanese, chinese, korean, history, geography, social, computer, music or another word. \"knowledgePoints\": one to four topics.",
      "- \"sure\": high, medium or low. Be honest: low when something is hard to read or there are several possible answers.",
      "- Several exercises: solve the one asked for, otherwise the first complete one, and list the rest in \"others\".",
      "- You cannot read it well enough: \"status\":\"retake\" and \"problem\": blurry, dark, glare, cut_off, too_small or unreadable. Never guess what is written. No exercise at all: \"status\":\"no_question\".",
    ],
    "zh-Hant": [
      hints ? "幫學生想這道題，但不要替學生解出來。" : "解這道題，並且講解到學生看得懂。",
      "- 「question」：題目文字，不含學生寫的內容；需要用到的圖用文字描述。",
      how,
      !hints && "- 先驗算再寫「answer」：只寫最後結果和單位；選擇題寫代號和內容。",
      "- 數學式用 LaTeX，放在 $…$ 之間。JSON 裡的反斜線要寫兩個：\"$\\\\frac{1}{2}$\"。",
      "- 「subject」：math、physics、chemistry、biology、science、english、japanese、chinese、korean、history、geography、social、computer、music 或其他科目名。「knowledgePoints」：一到四個知識點。",
      "- 「sure」：high、medium 或 low。請誠實：有地方看不清楚或答案不只一種時寫 low。",
      "- 有好幾題時：解指定的那題，沒指定就解第一道完整的題目，其他列在「others」。",
      "- 看不清楚：「status」寫 retake，「problem」寫 blurry、dark、glare、cut_off、too_small 或 unreadable，不要猜題目。完全沒有題目：「status」寫 no_question。",
    ],
    "zh-Hans": [
      hints ? "帮学生想这道题，但不要替学生解出来。" : "解这道题，并且讲解到学生看得懂。",
      "- “question”：题目文字，不含学生写的内容；需要用到的图用文字描述。",
      how,
      !hints && "- 先验算再写“answer”：只写最后结果和单位；选择题写代号和内容。",
      "- 数学式用 LaTeX，放在 $…$ 之间。JSON 里的反斜杠要写两个：\"$\\\\frac{1}{2}$\"。",
      "- “subject”：math、physics、chemistry、biology、science、english、japanese、chinese、korean、history、geography、social、computer、music 或其他科目名。“knowledgePoints”：一到四个知识点。",
      "- “sure”：high、medium 或 low。请诚实：有地方看不清或答案不只一种时写 low。",
      "- 有好几题时：解指定的那题，没指定就解第一道完整的题目，其他列在“others”。",
      "- 看不清楚：“status”写 retake，“problem”写 blurry、dark、glare、cut_off、too_small 或 unreadable，不要猜题目。完全没有题目：“status”写 no_question。",
    ],
  }[lang];
  const ask = {
    en: { which: "The one meant", subject: "Subject", level: "Level", go: "The exercise is in the picture.", again: "The pupil has read this explanation and did not understand it. Explain it another way: simpler words, smaller steps, a small example first.", blind: "You only get the recognised text, not the picture. If the exercise needs a drawing that the text does not describe, say so and set \"sure\" to low." },
    "zh-Hant": { which: "要解的是", subject: "科目", level: "程度", go: "題目在圖片裡。", again: "學生看過下面這段講解，但沒有看懂。請換一種方式講：用詞更簡單、步驟更小，先舉一個小例子。", blind: "你只有辨識出的文字，看不到圖片。題目需要圖而文字沒有描述時，請說明，並把「sure」寫成 low。" },
    "zh-Hans": { which: "要解的是", subject: "科目", level: "程度", go: "题目在图片里。", again: "学生看过下面这段讲解，但没有看懂。请换一种方式讲：用词更简单、步骤更小，先举一个小例子。", blind: "你只有识别出的文字，看不到图片。题目需要图而文字没有描述时，请说明，并把“sure”写成 low。" },
  }[lang];
  const colon = lang === "en" ? ": " : "：";
  const facts = [input.which && ask.which + colon + typed(input.which, 200), input.subject && ask.subject + colon + typed(input.subject, 60), input.level && ask.level + colon + typed(input.level, 60)].filter(Boolean);
  return {
    system: systemPrompt(c.locale, [...task.filter((x): x is string => !!x), writeIn(c.locale)], SOLVED_FORM),
    user: [input.text?.trim() ? documentBlock(input.text.trim()) : ask.go, ...(input.images?.length && !c.pictures ? [ask.blind] : []), ...facts, ...(input.again?.trim() ? [`${ask.again}\n${documentBlock(input.again.trim().slice(0, 6000))}`] : [])].join("\n"),
  };
}

export const solve: Task<"solve"> = {
  quality: () => "best",
  check(input) {
    if (!input.text?.trim() && !input.images?.length) throw new AiInputError("No question", "no_question");
  },
  offline(input, { locale }) {
    // "36 ÷ 5 =" with only the answer wanted: exact, at once and for free.
    if (input.images?.length || input.detail !== "answer") return null;
    const sum = solveArithmetic(input.text ?? "", { locale });
    return sum ? { status: "solved", subject: "math", question: sum.question, steps: [], answer: sum.answer, knowledgePoints: [], sure: "high", others: [] } : null;
  },
  withoutPictures: (input) => !!input.text?.trim(),
  plan(input, c) {
    return { text: input.text ?? "", images: c.pictures ? input.images! : [], calls: 1 };
  },
  async run(input, c) {
    const hints = input.detail === "hints";
    const shape = (a: z.infer<typeof Solved>): SolveResult => {
      const status = a.status === "solved" && !a.answer.trim() && a.steps.length === 0 && a.problem !== "none" ? "retake" : a.status;
      const reason = a.problem === "none" ? "unreadable" : a.problem;
      return {
        status,
        subject: subjectId(a.subject) ?? a.subject.trim(),
        question: a.question.trim(),
        steps: a.steps.filter((s) => s.text.trim() || s.title.trim()).map((s) => ({ ...(s.title.trim() ? { title: s.title.trim() } : {}), text: s.text.trim() })),
        // Hints only means hints only, whatever the model wrote.
        answer: hints ? "" : a.answer.trim(),
        knowledgePoints: a.knowledgePoints.map((k) => k.trim()).filter(Boolean).slice(0, 6),
        sure: a.sure,
        ...(status === "retake" ? { retake: { reason, message: say(c.locale, RETAKE[reason]) } } : {}),
        others: a.others.filter((o) => o.text.trim() || o.number.trim()).map((o) => ({ ...(o.number.trim() ? { number: o.number.trim() } : {}), text: o.text.trim() })),
      };
    };
    const answer = await c.json({
      name: "solution",
      schema: Solved,
      ...solvePrompt(input, c),
      images: c.pictures ? input.images : undefined,
      effort: "medium",
      onPartial: (v) => c.emit(shape({ ...v, sure: "low" })),
      // A step without a word is what is left of an answer in another form.
      valid: (v) => v.status !== "solved" || v.steps.some((s) => (s.title + s.text).trim() !== "") || (!hints && v.answer.trim() !== ""),
    });
    const result = shape(answer);
    // A plain sum can be checked exactly. A model that got it wrong is not sure, whatever it says.
    const exact = result.status === "solved" && !hints ? solveArithmetic(result.question, { locale: c.locale }) : null;
    if (exact && !digits(result.answer).includes(digits(exact.answer))) result.sure = "low";
    return result;
  },
};

const digits = (s: string): string => s.replace(/\\(?:d|t)?frac\{(-?\d+)\}\{(\d+)\}/g, "$1/$2").replace(/[^\d./-]+/g, " ").trim();

// ---------------------------------------------------------------------------------------------
// 相似練習
// ---------------------------------------------------------------------------------------------

const Exercises = z.object({ exercises: z.array(z.object({ text: z.string(), hint: z.string(), answer: z.string() })) });

function practicePrompt(input: PracticeInput, count: number, c: TaskContext): { system: string; user: string } {
  const lang = promptLang(c.locale);
  const lines = {
    en: [
      `Write ${count} new exercises for a pupil who wants to practise this one: the same idea, other numbers or another situation, about as hard, the last one a little harder.`,
      "- \"text\": the complete exercise. It must be solvable without a drawing.",
      "- \"hint\": one short hint that does not give the result away.",
      c.solving ? "- \"answer\": work it out and check it first, then write only the final result with its unit." : "- \"answer\": always \"\".",
      "- Mathematics is LaTeX between $…$. In JSON every backslash is doubled: \"$\\\\frac{1}{2}$\".",
    ],
    "zh-Hant": [
      `學生想多練習這種題目，請出 ${count} 題新的：考同樣的概念，換數字或換情境，難度差不多，最後一題稍難。`,
      "- 「text」：完整的題目，不需要圖就能作答。",
      "- 「hint」：一句簡短提示，不透露結果。",
      c.solving ? "- 「answer」：先解出來並驗算，再只寫最後結果和單位。" : "- 「answer」：一律留空 \"\"。",
      "- 數學式用 LaTeX，放在 $…$ 之間。JSON 裡的反斜線要寫兩個：\"$\\\\frac{1}{2}$\"。",
    ],
    "zh-Hans": [
      `学生想多练习这种题目，请出 ${count} 道新的：考同样的概念，换数字或换情境，难度差不多，最后一道稍难。`,
      "- “text”：完整的题目，不需要图就能作答。",
      "- “hint”：一句简短提示，不透露结果。",
      c.solving ? "- “answer”：先解出来并验算，再只写最后结果和单位。" : "- “answer”：一律留空 \"\"。",
      "- 数学式用 LaTeX，放在 $…$ 之间。JSON 里的反斜杠要写两个：\"$\\\\frac{1}{2}$\"。",
    ],
  }[lang];
  const words = { en: ["Subject", "Level", "Topics", ": "], "zh-Hant": ["科目", "程度", "知識點", "："], "zh-Hans": ["科目", "程度", "知识点", "："] }[lang];
  return {
    system: systemPrompt(c.locale, [...lines, writeIn(c.locale)], '{"exercises":[{"text":"…","hint":"…","answer":"…"}]}'),
    user: [
      documentBlock(input.question.trim().slice(0, 4000)),
      ...(input.subject ? [words[0] + words[3]! + typed(input.subject, 60)] : []),
      ...(input.level ? [words[1] + words[3]! + typed(input.level, 60)] : []),
      ...(input.knowledgePoints?.length ? [words[2] + words[3]! + input.knowledgePoints.slice(0, 6).map((k) => typed(k, 60)).join(", ")] : []),
    ].join("\n"),
  };
}

export const practice: Task<"practice"> = {
  quality: () => "best",
  check(input) {
    if (!input.question.trim()) throw new AiInputError("No question", "no_question");
  },
  plan: (input) => ({ text: input.question, images: [], calls: 1 }),
  async run(input, c) {
    const count = Math.min(6, Math.max(1, Math.round(input.count ?? 3)));
    const shape = (v: z.infer<typeof Exercises>): PracticeResult => ({
      exercises: v.exercises
        .filter((e) => e.text.trim())
        .slice(0, count)
        .map((e) => {
          // A plain sum is worked out here: models slip on them.
          const exact = c.solving ? solveArithmetic(e.text, { locale: c.locale }) : null;
          return { text: e.text.trim(), hint: e.hint.trim(), answer: c.solving ? (exact?.answer ?? e.answer.trim()) : "" };
        }),
    });
    return shape(
      await c.json({
        name: "exercises",
        schema: Exercises,
        ...practicePrompt(input, count, c),
        effort: "medium",
        onPartial: (v, complete) => c.emit(shape(complete ? v : { exercises: v.exercises.slice(0, -1) })),
        valid: (v) => v.exercises.some((e) => e.text.trim() !== ""),
      }),
    );
  },
};

// ---------------------------------------------------------------------------------------------
// 批改
// ---------------------------------------------------------------------------------------------

const common = {
  number: z.string(),
  question: z.string(),
  answer: z.string().nullable(),
  correct: z.string(),
  verdict: z.enum(["right", "wrong", "unsure"]),
  why: z.string(),
  sure: z.enum(["high", "medium", "low"]),
};
const ByLine = z.object({ items: z.array(z.object({ ...common, lines: z.array(z.number().int()) })) });
const ByBox = z.object({ items: z.array(z.object({ ...common, box: z.array(z.number()) })) });
type Marked = Omit<z.infer<typeof ByLine>["items"][number], "lines"> & { lines?: number[]; box?: number[] };

function gradePrompt(input: GradeInput, image: AiImage, ocr: OcrPage | undefined, c: TaskContext): { system: string; user: string } {
  const lang = promptLang(c.locale);
  const where = {
    en: ocr ? "- \"lines\": the numbers of the recognised lines (below) this question and its answer stand in." : `- "box": where question and answer are in the picture, ${boxRequest(boxStyle(c.model), image)}.`,
    "zh-Hant": ocr ? "- 「lines」：這一題和作答所在的辨識行號（見下方）。" : `- 「box」：題目和作答在圖片中的位置，${boxRequest(boxStyle(c.model), image)}。`,
    "zh-Hans": ocr ? "- “lines”：这一题和作答所在的识别行号（见下方）。" : `- “box”：题目和作答在图片中的位置，${boxRequest(boxStyle(c.model), image)}。`,
  }[lang];
  const task = {
    en: [
      c.pictures ? "The picture is a worksheet that a pupil has filled in. Mark every question, in reading order." : "This is the recognised text of a worksheet that a pupil has filled in. Mark every question, in reading order.",
      "- \"question\": the printed question. \"answer\": what the pupil wrote, null when nothing was written.",
      "- Work out \"correct\" yourself before you decide on \"verdict\": right, wrong or unsure. Accept other correct ways to write the same answer.",
      c.pictures ? "- Look at the picture for the handwriting: the recognised text can be wrong. If you can't read it or there are several good answers, write unsure. Never guess." : "- You cannot see the page and the recognised handwriting can be wrong: if an answer looks misread or there are several good answers, write unsure. Never guess.",
      "- \"why\": one short, friendly sentence when it is wrong, otherwise \"\".",
      where,
    ],
    "zh-Hant": [
      c.pictures ? "圖片是學生寫完的練習卷。依閱讀順序批改每一題。" : "這是學生寫完的練習卷辨識出的文字。依閱讀順序批改每一題。",
      "- 「question」：印刷的題目。「answer」：學生寫的答案，沒寫就填 null。",
      "- 先自己算出「correct」，再決定「verdict」：right、wrong 或 unsure。寫法不同但意思正確的也算對。",
      c.pictures ? "- 手寫內容以圖片為準，辨識文字可能有錯。看不清楚，或正確答案不只一種時寫 unsure，不要猜。" : "- 你看不到紙面，手寫字可能辨識錯：答案像是讀錯，或正確答案不只一種時寫 unsure，不要猜。",
      "- 「why」：答錯時用一句簡短、友善的話說明，其他情況填 \"\"。",
      where,
    ],
    "zh-Hans": [
      c.pictures ? "图片是学生写完的练习卷。按阅读顺序批改每一题。" : "这是学生写完的练习卷识别出的文字。按阅读顺序批改每一题。",
      "- “question”：印刷的题目。“answer”：学生写的答案，没写就填 null。",
      "- 先自己算出“correct”，再决定“verdict”：right、wrong 或 unsure。写法不同但意思正确的也算对。",
      c.pictures ? "- 手写内容以图片为准，识别文字可能有错。看不清，或正确答案不只一种时写 unsure，不要猜。" : "- 你看不到纸面，手写字可能识别错：答案像是读错，或正确答案不只一种时写 unsure，不要猜。",
      "- “why”：答错时用一句简短、友善的话说明，其他情况填 \"\"。",
      where,
    ],
  }[lang];
  const words = { en: ["Answer key", "Subject", "Level", "Recognised lines", "Mark this page."], "zh-Hant": ["標準答案", "科目", "程度", "辨識出的文字", "批改這一頁。"], "zh-Hans": ["标准答案", "科目", "程度", "识别出的文字", "批改这一页。"] }[lang];
  const last = ocr ? '"lines":[3]' : '"box":[…]';
  return {
    system: systemPrompt(c.locale, [...task, writeIn(c.locale)], `{"items":[{"number":"1","question":"…","answer":"…","correct":"…","verdict":"wrong","why":"…","sure":"high",${last}}]}`),
    user: [
      ...(input.answers?.trim() ? [`${words[0]}:\n${documentBlock(input.answers.trim().slice(0, 8000))}`] : []),
      ...(input.subject ? [`${words[1]}: ${typed(input.subject, 60)}`] : []),
      ...(input.level ? [`${words[2]}: ${typed(input.level, 60)}`] : []),
      ...(ocr ? [`${words[3]}:\n${documentBlock(ocr.lines.map((l, i) => `${i + 1}|${l.text}`).join("\n"))}`] : []),
      words[4]!,
    ].join("\n"),
  };
}

const SURE = { high: 0.9, medium: 0.7, low: 0.4 } as const;

function toItem(m: Marked, id: string, page: number, image: AiImage, ocr: OcrPage | undefined, c: TaskContext): GradeItem | null {
  const question = m.question.trim();
  const answer = m.answer?.trim() || null;
  if (!question && !answer) return null;
  const box: Box | undefined = ocr ? around((m.lines ?? []).flatMap((n) => (ocr.lines[n - 1] ? [ocr.lines[n - 1]!.box] : []))) : toBox(m.box ?? [], boxStyle(c.model), image);
  const item: GradeItem = {
    id,
    page,
    ...(box ? { box } : {}),
    ...(m.number.trim() ? { number: m.number.trim() } : {}),
    question,
    answer,
    verdict: answer === null ? "unsure" : m.verdict,
    ...(m.correct.trim() ? { correct: m.correct.trim() } : {}),
    ...(m.why.trim() && m.verdict !== "right" ? { explanation: m.why.trim() } : {}),
    source: "ai",
    confidence: answer === null ? Math.max(SURE[m.sure], 0.7) : m.verdict === "unsure" ? 0.4 : SURE[m.sure],
  };
  return checkSum(item, c.locale);
}

/** Models still slip on sums. Where it is one, the exact calculation decides. */
function checkSum(item: GradeItem, locale: Locale): GradeItem {
  if (item.answer === null) return item;
  const q = item.question.trim();
  const text = /[=＝]\s*$/.test(q) ? `${q} ${item.answer}` : /[=＝]/.test(q) ? "" : `${q} = ${item.answer}`;
  const exact = text ? gradeArithmetic(text, { locale }).items : [];
  const e = exact.length === 1 ? exact[0]! : undefined;
  if (!e || e.answer === null || e.verdict === "unsure") return item;
  return {
    ...item,
    verdict: e.verdict,
    ...(e.correct ? { correct: e.correct } : {}),
    // The model's reason only fits the model's verdict.
    explanation: e.verdict === "wrong" ? (item.verdict === "wrong" ? (item.explanation ?? e.explanation) : e.explanation) : undefined,
    confidence: Math.max(item.confidence, 0.85),
    ...(e.kind ? { kind: e.kind } : {}),
  };
}

const pageOf = (input: GradeInput, i: number): number => input.images[i]!.page ?? input.pages?.[i]?.page ?? i + 1;

/** Recognised lines of the page that picture `i` shows. */
function ocrOf(input: GradeInput, i: number): OcrPage | undefined {
  const page = pageOf(input, i);
  const known = input.pages?.find((p) => p.page === page);
  return known && known.lines.length > 0 ? known : undefined;
}

export const grade: Task<"grade"> = {
  quality: () => "best",
  check(input) {
    if (input.images.length === 0) throw new AiInputError("No picture", "no_picture");
  },
  withoutPictures: (input) => input.images.every((_, i) => !!ocrOf(input, i)),
  plan(input, c) {
    return { text: [input.answers ?? "", ...(input.pages ?? []).map((p) => p.text)].filter(Boolean).join("\n"), images: c.pictures ? input.images : [], calls: input.images.length };
  },
  async run(input, c) {
    const sums = input.sums ? [...input.sums] : input.pages ? gradeArithmetic(input.pages, { locale: c.locale }).items : [];
    const rules: GradeResult = { items: sums, summary: summarizeGrades(sums) };
    const found: GradeItem[][] = input.images.map(() => []);
    const result = (): GradeResult => mergeGrades(rules, { items: found.flat(), summary: summarizeGrades(found.flat()) }, { locale: c.locale });
    if (rules.items.length > 0) c.emit(rules);
    let finished = 0;
    await c.each(input.images, async (image, i) => {
      const page = pageOf(input, i);
      const ocr = ocrOf(input, i);
      const take = (items: readonly Marked[]): void => {
        found[i] = items.flatMap((m, k) => toItem(m, `a${page}-${k + 1}`, page, image, ocr, c) ?? []);
      };
      const call = { name: "marks", ...gradePrompt(input, image, ocr, c), images: c.pictures ? [image] : undefined, effort: "medium" as const };
      const onPartial = (v: { items: Marked[] }, complete: boolean): void => {
        take(complete ? v.items : v.items.slice(0, -1));
        c.emit(result());
      };
      take((ocr ? await c.json({ ...call, schema: ByLine, onPartial }) : await c.json({ ...call, schema: ByBox, onPartial })).items);
      c.progress(++finished, input.images.length);
    });
    return result();
  },
};
