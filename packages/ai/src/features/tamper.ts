import { z } from "zod";
import type { ExplainTamperingInput, ExplainTamperingResult, TamperFinding } from "../client-types.ts";
import { AiInputError } from "../errors.ts";
import { documentBlock, promptLang, systemPrompt, typed, writeIn } from "../prompt-text.ts";
import type { Task } from "./types.ts";

/**
 * Explains what the tamper detector found. Careful by design: compression, a messenger or a second
 * scan leave the same traces as an edit, and nobody can tell from a picture who did something.
 */

const Explained = z.object({
  summary: z.string(),
  points: z.array(z.object({ finding: z.number().int(), text: z.string(), weight: z.enum(["strong", "weak"]) })),
  advice: z.array(z.string()),
});

/** What the codes mean, for the model: those of `inspectTampering` (@freedomscan/imaging) and `inspectPdf` (@freedomscan/pdf). A code that is not here is sent as it is. */
const MEANING: Record<string, string> = {
  compression: "this area does not carry the traces of the earlier compression that the rest has: pasted or drawn in later",
  copied: "the very same print or grain is found at another place of the picture: one may be a copy of the other",
  painted: "no grain at all here, although the rest of the picture has it: filled or painted over",
  text: "this writing is blacker and sharper than all other print on the page: it may have been typed in later",
  covered: "PDF: words lie hidden under an opaque patch",
  changed: "PDF: an earlier version is still in the file and has other words here; filled-in forms do this too",
  mixed: "PDF: the digits of one number come from different fonts or sizes",
  editor: "the file names a program for editing; cropping, merging and compressing leave that name too",
  changed_later: "the file was saved again some time after it was made",
  additions: "PDF: something was added to the finished file, this often; notes, forms and signatures do this too",
  pages_before: "PDF: the version before had this many pages",
  signed: "PDF: it carries a digital signature, which every PDF program can check",
  resaved: "saved as JPEG more than once; every messenger does this",
  traces_lost: "so strongly compressed that earlier changes would hardly show",
};

const percent = (x: number): string => `${Math.round(x * 100)}%`;

function describe(f: TamperFinding, n: number): string {
  const where = [f.page && `page ${f.page}`, f.box && `area x ${percent(f.box[0])}–${percent(f.box[2])}, y ${percent(f.box[1])}–${percent(f.box[3])}`].filter(Boolean).join(", ");
  // Several signs at one place: "compression+copied".
  const codes = f.code.split("+");
  const meaning = codes.map((c) => MEANING[c]).filter(Boolean).join("; ");
  return [`${n}. ${typed(codes.join(", "), 60).replace(/_/g, " ")}`, meaning && `(${meaning})`, where && `at ${where}`, f.score !== undefined && `strength ${percent(f.score)}`, f.note && `note: ${typed(f.note, 200)}`].filter(Boolean).join(" · ");
}

const LEVEL = { none: "nothing conspicuous", look_closer: "worth a closer look", likely_edited: "several signs of editing" } as const;

const findingsText = (input: ExplainTamperingInput): string => [...(input.level ? [`Overall: ${LEVEL[input.level]}`] : []), ...input.findings.map((f, i) => describe(f, i + 1))].join("\n");

export const explainTampering: Task<"explainTampering"> = {
  quality: () => "best",
  check(input) {
    if (input.findings.length === 0 && !input.images?.length) throw new AiInputError("No findings", "no_findings");
  },
  withoutPictures: (input) => input.findings.length > 0,
  plan: (input, c) => ({ text: findingsText(input), images: c.pictures ? input.images! : [], calls: 1 }),
  async run(input, c) {
    const lang = promptLang(c.locale);
    const task = {
      en: [
        "A program has examined a picture of a document for traces of editing. Explain its findings to somebody without technical knowledge.",
        "- \"summary\": two or three careful sentences: what looks unusual and how much weight it has.",
        "- \"points\": one per finding: \"finding\" = its number (0 for something you see in the picture yourself), \"text\" = what it means here in plain words, and a harmless reason if there is one. \"weight\": strong only if several signs meet in one place or it is clearly visible, otherwise weak.",
        "- \"advice\": two to four things to do: ask for the original file or paper, call the issuer, compare with an earlier document…",
        "- Never say that the document is forged or that somebody forged it, never name a culprit: a picture alone cannot prove that. A result without findings proves nothing either.",
      ],
      "zh-Hant": [
        "程式檢查了一張文件圖片有沒有修改的痕跡。請向沒有技術背景的人說明檢查結果。",
        "- 「summary」：兩三句謹慎的話：哪裡看起來不尋常、有多重要。",
        "- 「points」：每個發現一項：「finding」填編號（你自己在圖片裡看到的填 0），「text」用白話說明它代表什麼，若有無害的原因也要寫。「weight」：幾個跡象在同一處，或肉眼清楚可見時才寫 strong，其他寫 weak。",
        "- 「advice」：兩到四個做法：索取原始檔案或正本、打電話向開立單位確認、和以前的文件比對…",
        "- 絕不可說文件是偽造的或有人偽造，也不可指名是誰：只憑圖片無法證明。沒有發現也不代表沒有修改過。",
      ],
      "zh-Hans": [
        "程序检查了一张文件图片有没有修改的痕迹。请向没有技术背景的人说明检查结果。",
        "- “summary”：两三句谨慎的话：哪里看起来不寻常、有多重要。",
        "- “points”：每个发现一项：“finding”填编号（你自己在图片里看到的填 0），“text”用白话说明它代表什么，若有无害的原因也要写。“weight”：几个迹象在同一处，或肉眼清楚可见时才写 strong，其他写 weak。",
        "- “advice”：两到四个做法：索取原始文件或正本、打电话向开具单位确认、和以前的文件比对…",
        "- 绝不可说文件是伪造的或有人伪造，也不可指名是谁：只凭图片无法证明。没有发现也不代表没有修改过。",
      ],
    }[lang];
    const shape = (a: z.infer<typeof Explained>): ExplainTamperingResult => ({
      summary: a.summary.trim(),
      points: a.points
        .filter((p) => p.text.trim())
        .map((p) => {
          const f = input.findings[p.finding - 1];
          return { text: p.text.trim(), weight: p.weight, ...(f?.page ? { page: f.page } : {}), ...(f?.box ? { box: f.box } : {}), ...(f ? { code: f.code } : {}) };
        }),
      advice: a.advice.map((x) => x.trim()).filter(Boolean).slice(0, 5),
    });
    return shape(
      await c.json({
        name: "explanation",
        schema: Explained,
        system: systemPrompt(c.locale, [...task, writeIn(c.locale)], '{"summary":"…","points":[{"finding":1,"text":"…","weight":"weak"}],"advice":["…"]}'),
        user: documentBlock(findingsText(input)),
        images: c.pictures ? input.images : undefined,
        effort: "medium",
        onPartial: (v) => c.emit(shape(v)),
        valid: (v) => v.summary.trim() !== "",
      }),
    );
  },
};
